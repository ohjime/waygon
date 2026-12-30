package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"log"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Google place IDs belong to the booking. Coordinates returned by Places
// have a separate lifetime and must never become permanent zone/pricing pins.
type PlacePoint struct {
	PlaceID string `json:"placeId" minLength:"1" maxLength:"255" pattern:"^[A-Za-z0-9_-]+$"`
	core.Point
	FetchedAt time.Time `json:"fetchedAt" doc:"When Google returned this position. Copying a trip does not extend its lifetime."`
}

func (b Booking) placeIDs() []string {
	return linkedPlaces(b.PickupPlaceID, b.Stops, b.Destination, b.DestinationPlaceID)
}

func linkedPlaces(pickup string, stops []core.Stop, destination, dropoff string) []string {
	ids := make([]string, 0, len(stops)+2)
	if pickup != "" {
		ids = append(ids, pickup)
	}
	for _, stop := range stops {
		if stop.PlaceID != "" {
			ids = append(ids, stop.PlaceID)
		}
	}
	if destination != "" && dropoff != "" {
		ids = append(ids, dropoff)
	}
	return ids
}

func savePlacePoints(ctx context.Context, tx *sql.Tx, ride string, b Booking, points []PlacePoint) error {
	ids := b.placeIDs()
	linked := make(map[string]bool, len(ids))
	for _, id := range ids {
		linked[id] = true
	}
	for _, p := range points {
		if !linked[p.PlaceID] || p.FetchedAt.IsZero() || p.FetchedAt.After(time.Now().Add(5*time.Minute)) {
			return invalid("Check the selected map locations.")
		}
		delete(linked, p.PlaceID)
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM ride_place_points WHERE ride_id=$1 AND NOT (place_id = ANY($2::text[]))", ride, ids); err != nil {
		return unavailable()
	}
	if len(points) == 0 {
		return nil
	}
	// Bulk upsert, one round trip even with eight intermediate stops.
	raw, err := json.Marshal(points)
	if err != nil {
		return invalid("Invalid coordinates.")
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO ride_place_points(ride_id,place_id,latitude,longitude,fetched_at)
	SELECT $1, "placeId", latitude, longitude, least("fetchedAt",now())
	FROM jsonb_to_recordset($2) AS p("placeId" text,latitude float8, longitude float8, "fetchedAt" timestamptz)
	WHERE "fetchedAt">now()-interval '672 hours'
	ON CONFLICT (ride_id,place_id) DO UPDATE SET latitude=excluded.latitude, longitude=excluded.longitude, fetched_at=excluded.fetched_at
	WHERE ride_place_points.fetched_at<excluded.fetched_at`, ride, raw)
	if err != nil {
		return unavailable()
	}
	return nil
}

func (r *Reservation) readPlacePoints(ctx context.Context, tx *sql.Tx) error {
	var q placePointQuery
	q.add(r.ID, r.Booking.placeIDs(), &r.PlacePoints)
	return q.read(ctx, tx)
}

// Only request (ride, place) pairs from the authorized snapshot. A place can
// occur on multiple trips with different fetch times, or twice on one trip.
type placePointQuery struct {
	rides, places []string
	results       map[string]*[]PlacePoint
}

func (q *placePointQuery) add(ride string, ids []string, out *[]PlacePoint) {
	if len(ids) == 0 {
		return
	}
	if q.results == nil {
		q.results = make(map[string]*[]PlacePoint)
	}
	q.results[ride] = out
	for _, id := range ids {
		q.rides = append(q.rides, ride)
		q.places = append(q.places, id)
	}
}

func (q *placePointQuery) read(ctx context.Context, tx *sql.Tx) error {
	if len(q.rides) == 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT ride_id,place_id,latitude,longitude,fetched_at FROM ride_place_points
	WHERE (ride_id,place_id) IN (SELECT * FROM unnest($1::text[], $2::text[]))
	AND fetched_at>now()-interval '672 hours' ORDER BY ride_id,place_id`, q.rides, q.places)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var ride string
		var p PlacePoint
		if err = rows.Scan(&ride, &p.PlaceID, &p.Latitude, &p.Longitude, &p.FetchedAt); err != nil {
			return err
		}
		out := q.results[ride]
		*out = append(*out, p)
	}
	return rows.Err()
}

// Purge after 28 days, allowing a margin before the 30-day retention limit.
// Run at startup too. Reads independently exclude expired rows.
func ExpirePlacePoints(ctx context.Context, db *sql.DB) {
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		if _, err := db.ExecContext(ctx, "DELETE FROM ride_place_points WHERE fetched_at <= now()-interval '672 hours'"); err != nil && ctx.Err() == nil {
			log.Print("Could not clean up expired trip coordinates.")
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
