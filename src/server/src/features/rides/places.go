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
	ids := make([]string, 0, len(b.Stops)+2)
	if b.PickupPlaceID != "" {
		ids = append(ids, b.PickupPlaceID)
	}
	for _, stop := range b.Stops {
		if stop.PlaceID != "" {
			ids = append(ids, stop.PlaceID)
		}
	}
	if b.Destination != "" && b.DestinationPlaceID != "" {
		ids = append(ids, b.DestinationPlaceID)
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
	ids := r.Booking.placeIDs()
	if len(ids) == 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT place_id,latitude,longitude,fetched_at FROM ride_place_points
	WHERE ride_id=$1 AND place_id=ANY($2::text[]) AND fetched_at>now()-interval '672 hours' ORDER BY place_id`, r.ID, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var p PlacePoint
		if err = rows.Scan(&p.PlaceID, &p.Latitude, &p.Longitude, &p.FetchedAt); err != nil {
			return err
		}
		r.PlacePoints = append(r.PlacePoints, p)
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

// These are independent, local civic matches for display only. Keep them
// outside the booking so a note edit cannot change route pricing.
func (s *service) localPins(pickup string, a *core.Point, stops []core.Stop, destination string, b *core.Point) []LocalPin {
	if s.LocalPoint == nil {
		return nil
	}
	var pins []LocalPin
	add := func(i int, address string, point *core.Point) {
		if point == nil && address != "" {
			if p := s.LocalPoint(address); p != nil {
				pins = append(pins, LocalPin{Index: i, Point: *p})
			}
		}
	}
	add(0, pickup, a)
	for i, stop := range stops {
		add(i+1, stop.Address, stop.Point)
	}
	add(len(stops)+1, destination, b)
	return pins
}
