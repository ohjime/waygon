package fleet

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type DriverRating struct {
	RideID  string    `json:"rideId"`
	Stars   int       `json:"stars"`
	Comment string    `json:"comment"`
	At      time.Time `json:"at"`
}

type DriverRatings struct {
	Count   int            `json:"count"`
	Average float64        `json:"average"`
	Items   []DriverRating `json:"items" nullable:"false"`
}

func validDriver(ctx context.Context, tx *sql.Tx, id string) error {
	var ok bool
	err := tx.QueryRowContext(ctx, "SELECT true FROM fleet_members WHERE id::text=$1 AND role='driver'", id).Scan(&ok)
	if errors.Is(err, sql.ErrNoRows) {
		return huma.Error404NotFound("Driver not found.")
	}
	if err != nil {
		return core.Unavailable()
	}
	return nil
}

func (s service) ratings(ctx context.Context, in *struct {
	ID     string `path:"id" maxLength:"36"`
	Offset int    `query:"offset" minimum:"0" maximum:"2147483647"`
}) (*core.Response[DriverRatings], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	if err := validDriver(ctx, tx, in.ID); err != nil {
		return nil, err
	}
	out := DriverRatings{Items: []DriverRating{}}
	// Ratings written by a driver are about the rider and stay out of this view.
	const source = ` FROM ride_ratings a WHERE a.driver_id=$1 AND NOT a.by_driver`
	if tx.QueryRowContext(ctx, "SELECT count(*),coalesce(avg(a.stars),0)"+source, in.ID).Scan(&out.Count, &out.Average) != nil {
		return nil, core.Unavailable()
	}
	rows, err := tx.QueryContext(ctx, `SELECT a.ride_id,a.stars,a.comment,a.created_at`+source+` ORDER BY a.created_at DESC,a.ride_id LIMIT 25 OFFSET $2`, in.ID, in.Offset)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var rating DriverRating
		if rows.Scan(&rating.RideID, &rating.Stars, &rating.Comment, &rating.At) != nil {
			return nil, core.Unavailable()
		}
		out.Items = append(out.Items, rating)
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

type HistoryRide struct {
	RideID     string    `json:"rideId"`
	PickupAt   time.Time `json:"pickupAt"`
	Service    string    `json:"service"`
	Status     string    `json:"status"`
	Billed     int       `json:"billed"`
	Commission *int      `json:"commission,omitempty"`
}

type OnlineInterval struct {
	Start time.Time `json:"start"`
	End   time.Time `json:"end"`
}

type DriverHistory struct {
	Zone   string           `json:"zone"`
	Rides  []HistoryRide    `json:"rides" nullable:"false"`
	Online []OnlineInterval `json:"online" nullable:"false"`
}

func (s service) driverHistory(ctx context.Context, in *struct {
	ID   string `path:"id" maxLength:"36"`
	Kind string `query:"kind" required:"true" enum:"rides,online"`
	From string `query:"from" required:"true" maxLength:"10"`
	To   string `query:"to" required:"true" maxLength:"10"`
}) (*core.Response[DriverHistory], error) {
	start, a := time.Parse(time.DateOnly, in.From)
	end, b := time.Parse(time.DateOnly, in.To)
	if a != nil || b != nil || start.After(end) || end.Sub(start) > 365*24*time.Hour || start.Year() < 2000 || end.Year() > 2100 {
		return nil, core.Invalid("Choose a date range of up to 366 days.")
	}
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	if err := validDriver(ctx, tx, in.ID); err != nil {
		return nil, err
	}
	cfg, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	out := DriverHistory{Zone: cfg.ReportZone, Rides: []HistoryRide{}, Online: []OnlineInterval{}}
	// Convert each local midnight separately so 23 and 25 hour days are exact.
	query := `SELECT r.id,r.pickup_at,r.booking->>'service',r.progress,coalesce((l.charges->>'total')::int,0),
      CASE WHEN l.driver_id=r.driver_id THEN l.commission END
    FROM rides r LEFT JOIN ledger l ON l.ride_id=r.id
    WHERE r.driver_id=$1 AND r.pickup_at>=($2::date::timestamp AT TIME ZONE $4)
    AND r.pickup_at<(($3::date+1)::timestamp AT TIME ZONE $4) ORDER BY r.pickup_at,r.id`
	if in.Kind == "online" {
		query = `WITH intervals AS (
   SELECT greatest(started_at,($2::date::timestamp AT TIME ZONE $4)) AS first,
     least(coalesce(ended_at,d.last_seen+interval '45 seconds'),now(),(($3::date+1)::timestamp AT TIME ZONE $4)) AS last
   FROM driver_shifts s JOIN ride_drivers d ON d.id=s.driver_id
   WHERE s.driver_id=$1 AND started_at<(($3::date+1)::timestamp AT TIME ZONE $4)
     AND (ended_at IS NULL OR ended_at>($2::date::timestamp AT TIME ZONE $4)))
   SELECT first,last FROM intervals WHERE last>first ORDER BY first`
	}
	rows, err := tx.QueryContext(ctx, query, in.ID, in.From, in.To, out.Zone)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		if in.Kind == "rides" {
			var r HistoryRide
			if rows.Scan(&r.RideID, &r.PickupAt, &r.Service, &r.Status, &r.Billed, &r.Commission) != nil {
				return nil, core.Unavailable()
			}
			out.Rides = append(out.Rides, r)
		} else {
			var shift OnlineInterval
			if rows.Scan(&shift.Start, &shift.End) != nil {
				return nil, core.Unavailable()
			}
			out.Online = append(out.Online, shift)
		}
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}
