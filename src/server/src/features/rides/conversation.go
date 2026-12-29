package rides

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

type Message struct {
	ID         int64     `json:"id"`
	DriverID   string    `json:"driverId"`
	FromDriver bool      `json:"fromDriver"`
	Body       string    `json:"body"`
	At         time.Time `json:"at"`
}
type Rating struct {
	ByDriver bool      `json:"byDriver"`
	Stars    int       `json:"stars"`
	Comment  string    `json:"comment"`
	At       time.Time `json:"at"`
}
type Thread struct {
	Messages []Message `json:"messages" nullable:"false"`
	Ratings  []Rating  `json:"ratings" nullable:"false"`
}

// Conversations are scoped to a specific assignment. Dispatch retains the
// old thread after reassignment. A replacement driver cannot see it.
func threadOwner(ctx context.Context, tx *sql.Tx, id string, write bool) (string, string, error) {
	actor := current(ctx)
	query := `SELECT coalesce(r.driver_id::text,''),r.billing FROM rides r WHERE id=$1`
	if actor.Driver {
		if write {
			if _, err := (command{}).online(ctx, tx); err != nil {
				return "", "", err
			}
		} else {
			var active bool
			err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ride_drivers d WHERE d.subject=$1 AND `+isOnline+`)`, actor.Subject).Scan(&active)
			if err != nil {
				return "", "", unavailable()
			}
			if !active {
				return "", "", offline()
			}
		}
		query += ` AND ` + driverVisible + ` AND EXISTS(SELECT 1 FROM ride_drivers d WHERE d.id=r.driver_id AND d.subject=$2)`
	}
	if write {
		query += ` AND ` + driverVisible + ` FOR SHARE`
	}
	args := []any{id}
	if actor.Driver {
		args = append(args, actor.Subject)
	}
	var driver, billing string
	err := tx.QueryRowContext(ctx, query, args...).Scan(&driver, &billing)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", notFound()
	}
	if err != nil {
		return "", "", unavailable()
	}
	return driver, billing, nil
}

func (s *service) thread(ctx context.Context, in *ridePath) (*response[Thread], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	owner, billing, err := threadOwner(ctx, tx, in.ID, false)
	if err != nil {
		return nil, err
	}
	mobile := current(ctx).Driver
	if mobile && billing != "open" {
		return nil, notFound()
	}
	out := Thread{Messages: []Message{}, Ratings: []Rating{}}
	rows, err := tx.QueryContext(ctx, `SELECT id,driver_id,from_driver,body,created_at FROM ride_messages WHERE ride_id=$1 AND (NOT $2 OR driver_id::text=$3) ORDER BY id DESC LIMIT 250`, in.ID, mobile, owner)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var r Message
		if rows.Scan(&r.ID, &r.DriverID, &r.FromDriver, &r.Body, &r.At) != nil {
			return nil, unavailable()
		}
		out.Messages = append(out.Messages, r)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	ratings, err := tx.QueryContext(ctx, `SELECT by_driver,stars,comment,created_at FROM ride_ratings WHERE ride_id=$1 AND (NOT $2 OR driver_id::text=$3) ORDER BY created_at`, in.ID, mobile, owner)
	if err != nil {
		return nil, unavailable()
	}
	defer ratings.Close()
	for ratings.Next() {
		var r Rating
		if ratings.Scan(&r.ByDriver, &r.Stars, &r.Comment, &r.At) != nil {
			return nil, unavailable()
		}
		out.Ratings = append(out.Ratings, r)
	}
	if ratings.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}

type PostMessage struct {
	core.Request
	DriverID string `json:"driverId" minLength:"1" maxLength:"36"`
	Body     string `json:"body" minLength:"1" maxLength:"1000"`
}

func (s *service) send(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body PostMessage
}) (*core.Response[core.Saved], error) {
	b := in.Body
	b.Body = strings.TrimSpace(b.Body)
	if b.Body == "" {
		return nil, invalid("Enter a message.")
	}
	return core.Write(ctx, s.store(), "chat."+in.ID, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		owner, billing, err := threadOwner(ctx, tx, in.ID, true)
		if err != nil {
			return out, err
		}
		if owner != b.DriverID || billing != "open" {
			return out, conflict()
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO ride_messages(ride_id,driver_id,from_driver,body) VALUES ($1,$2,$3,$4) RETURNING id::text,1`, in.ID, owner, current(ctx).Driver, b.Body).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, unavailable()
		}
		if !current(ctx).Driver {
			if s.Wake(ctx, tx, in.ID, owner, "message", out.ID) != nil {
				return out, unavailable()
			}
		}
		return out, nil
	})
}

type PostRating struct {
	core.Request
	DriverID string `json:"driverId" minLength:"1" maxLength:"36"`
	Stars    int    `json:"stars" minimum:"1" maximum:"5"`
	Comment  string `json:"comment,omitempty" maxLength:"500"`
}

func (s *service) rate(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body PostRating
}) (*core.Response[core.Saved], error) {
	b := in.Body
	return core.Write(ctx, s.store(), "rating."+in.ID, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		a := current(ctx)
		err := tx.QueryRowContext(ctx, `INSERT INTO ride_ratings(ride_id,driver_id,by_driver,stars,comment)
   SELECT r.id,d.id,$2,$3,$4 FROM rides r JOIN ride_drivers d ON d.id=r.driver_id WHERE r.id=$1 AND r.progress='completed'
   AND d.id::text=$5 AND (NOT $2 OR (d.subject=$6 AND `+driverVisible+`)) RETURNING ride_id,1`, in.ID, a.Driver, b.Stars, strings.TrimSpace(b.Comment), b.DriverID, a.Subject).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, core.WriteError(err)
		}
		return out, nil
	})
}

type PastRide struct {
	ID         string    `json:"id"`
	PickupAt   time.Time `json:"pickupAt"`
	Progress   string    `json:"progress"`
	Service    string    `json:"service"`
	Method     string    `json:"method"`
	Total      *int      `json:"total,omitempty"`
	Commission *int      `json:"commission,omitempty"`
	Rated      bool      `json:"rated"`
	Stars      *int      `json:"stars,omitempty"`
	Comment    string    `json:"comment"`
}
type History struct {
	Rides []PastRide `json:"rides" nullable:"false"`
	More  bool       `json:"more"`
}

func (s *service) history(ctx context.Context, in *struct {
	Offset int `query:"offset" minimum:"0" maximum:"2147483647"`
}) (*response[History], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	settings, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	p := settings.Permissions
	rows, err := tx.QueryContext(ctx, `SELECT r.id,r.pickup_at,r.progress,r.booking->>'service',r.booking->>'payment',
 CASE WHEN $2 THEN coalesce((l.charges->>'total')::int,
   CASE WHEN r.import_data IS NOT NULL AND r.progress='completed' THEN (r.fare#>>'{charges,total}')::int END)
 END,CASE WHEN $3 AND l.driver_id=r.driver_id THEN l.commission END,
 EXISTS(SELECT 1 FROM ride_ratings WHERE ride_id=r.id AND by_driver),a.stars,coalesce(a.comment,'')
 FROM rides r JOIN ride_drivers d ON d.id=r.driver_id LEFT JOIN ledger l ON l.ride_id=r.id AND l.method!='Cancellation'
 LEFT JOIN ride_ratings a ON a.ride_id=r.id AND a.driver_id=d.id AND NOT a.by_driver
 WHERE d.subject=$1 AND r.billing IN ('closed','void') AND `+driverVisible+` ORDER BY r.pickup_at DESC,r.id DESC LIMIT 26 OFFSET $4`,
		current(ctx).Subject, p.ViewPricing, p.ViewPricing && p.ViewCommission, in.Offset)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	out := History{Rides: []PastRide{}}
	for rows.Next() {
		if len(out.Rides) == 25 {
			out.More = true
			break
		}
		var r PastRide
		if rows.Scan(&r.ID, &r.PickupAt, &r.Progress, &r.Service, &r.Method, &r.Total, &r.Commission, &r.Rated, &r.Stars, &r.Comment) != nil {
			return nil, unavailable()
		}
		r.PickupAt = r.PickupAt.In(fleetTime)
		out.Rides = append(out.Rides, r)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}
