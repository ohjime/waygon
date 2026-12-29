package rides

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/ohjime/waygon/src/server/src/core"
	"time"
)

// A version protects against stale decisions. A request ID protects against
// uncertain results (for example, a successful save followed by a lost reply).
type Revision struct {
	RequestID string `json:"requestId" pattern:"^[A-Za-z0-9_-]{16,80}$"`
	Version   int    `json:"version" minimum:"1" maximum:"2147483646"`
}

// DrivingEstimate is a measurement for this write, never a client-supplied
// price. The server still selects the tariff and computes all charges.
type DrivingEstimate struct {
	Source          string `json:"source" enum:"google,local"`
	DistanceMeters  int    `json:"distanceMeters" minimum:"1" maximum:"9999999"`
	DurationMinutes int    `json:"durationMinutes" minimum:"1" maximum:"10080"`
}

type CreateRide struct {
	RouteEstimate    *DrivingEstimate `json:"routeEstimate,omitempty" doc:"Automatic driving estimate. Explicit trip measurements take priority."`
	AllowPendingFare bool             `json:"allowPendingFare,omitempty" doc:"If a required route estimate is missing, reserve the trip for Dispatch fare review."`
	PlacePoints      []PlacePoint     `json:"placePoints,omitempty" nullable:"false" maxItems:"10"`
	IntakeID         string           `json:"intakeId,omitempty" maxLength:"36"`
	RequestID        string           `json:"requestId" pattern:"^[A-Za-z0-9_-]{16,80}$"`
	Booking          Booking          `json:"booking"`
	DriverID         string           `json:"driverId,omitempty" maxLength:"36"`
}
type UpdateRide struct {
	RouteEstimate    *DrivingEstimate `json:"routeEstimate,omitempty" doc:"Automatic driving estimate. Explicit trip measurements take priority."`
	AllowPendingFare bool             `json:"allowPendingFare,omitempty" doc:"If a required route estimate is missing, reserve the trip for Dispatch fare review."`
	Revision
	PlacePoints []PlacePoint `json:"placePoints,omitempty" nullable:"false" maxItems:"10"`
	Booking     Booking      `json:"booking"`
	DriverID    string       `json:"driverId,omitempty" maxLength:"36"`
}
type CancelRide struct {
	Revision
	Confirm bool `json:"confirm"`
	Archive bool `json:"archive,omitempty" doc:"Move to Archived in the same transaction as cancellation."`
}

// ExpectedDriverID guards against a cookie changing underneath a shift.
// It can only reject a request. The authenticated subject determines ownership.
type DriverRevision struct {
	Revision
	ExpectedDriverID string `json:"expectedDriverId,omitempty" maxLength:"36"`
}
type AdvanceRide struct {
	Revision
	ExpectedDriverID string    `json:"expectedDriverId,omitempty" maxLength:"36"`
	Progress         string    `json:"progress" enum:"en_route,arrived,in_progress,completed"`
	OccurredAt       time.Time `json:"occurredAt"`
}

type command struct {
	RouteEstimate    *DrivingEstimate `json:",omitempty"`
	AllowPendingFare bool             `json:",omitempty"`
	PlacePoints      []PlacePoint     `json:",omitempty"`
	IntakeID         string           `json:",omitempty"`
	Adjustments      core.Adjustments `json:",omitempty"`
	Confirm          bool             `json:",omitempty"`
	Edit             *ChangeTrip      `json:",omitempty"`
	Revision
	ID, Action, Driver string
	ExpectedDriverID   string `json:",omitempty"`
	Booking            *Booking
	OccurredAt         time.Time
}

func (s *service) book(ctx context.Context, in *struct{ Body CreateRide }) (*response[Changed], error) {
	b := in.Body
	return s.apply(ctx, command{Revision: Revision{RequestID: b.RequestID}, Action: "booked", IntakeID: b.IntakeID, Booking: &b.Booking, Driver: b.DriverID, PlacePoints: b.PlacePoints, RouteEstimate: b.RouteEstimate, AllowPendingFare: b.AllowPendingFare})
}
func (s *service) update(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body UpdateRide
}) (*response[Changed], error) {
	return s.apply(ctx, command{Revision: in.Body.Revision, ID: in.ID, Action: "updated", Booking: &in.Body.Booking, Driver: in.Body.DriverID, PlacePoints: in.Body.PlacePoints, RouteEstimate: in.Body.RouteEstimate, AllowPendingFare: in.Body.AllowPendingFare})
}
func (s *service) cancel(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body CancelRide
}) (*response[Changed], error) {
	if !in.Body.Confirm {
		return nil, invalid("Confirm cancellation before continuing.")
	}
	action := "canceled"
	if in.Body.Archive {
		action = "deleted"
	}
	return s.apply(ctx, command{Revision: in.Body.Revision, ID: in.ID, Action: action})
}

type driverChange struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body DriverRevision
}

func (s *service) claim(ctx context.Context, in *driverChange) (*response[Changed], error) {
	return s.apply(ctx, command{Revision: in.Body.Revision, ID: in.ID, Action: "claimed", ExpectedDriverID: in.Body.ExpectedDriverID})
}
func (s *service) progress(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body AdvanceRide
}) (*response[Changed], error) {
	return s.apply(ctx, command{Revision: in.Body.Revision, ID: in.ID, Action: in.Body.Progress, ExpectedDriverID: in.Body.ExpectedDriverID, OccurredAt: in.Body.OccurredAt})
}

type change struct {
	Changed
	previous, assigned string
	fields             []string
	historical         bool
}

func (s *service) apply(ctx context.Context, c command) (*response[Changed], error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	out, err := s.run(ctx, tx, c)
	if err != nil {
		return nil, err
	}
	if tx.Commit() != nil {
		s.changes.publish() // The database may have committed before the connection dropped.
		return nil, unavailable()
	}
	s.changes.publish()
	return out, nil
}

func (s *service) run(ctx context.Context, tx *sql.Tx, c command) (*response[Changed], error) {
	actor := current(ctx)
	// Limit serialization to one actor/key pair. Once its first transaction
	// commits, retries return the original receipt even if the ride has moved on.
	raw, _ := json.Marshal(c)
	fingerprint := sha256.Sum256(raw)
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, actor.Subject+":"+c.RequestID); err != nil {
		return nil, unavailable()
	}
	var saved Changed
	var digest []byte
	err := tx.QueryRowContext(ctx, `SELECT ride_id,version,fingerprint FROM ride_events
  WHERE actor=$1 AND request_id=$2`, actor.Subject, c.RequestID).Scan(&saved.ID, &saved.Version, &digest)
	switch {
	case err == nil:
		if !bytes.Equal(fingerprint[:], digest) {
			return nil, conflict()
		}
		return result(saved), nil
	case !errors.Is(err, sql.ErrNoRows):
		return nil, unavailable()
	}
	var applied change
	switch c.Action {
	case "booked", "updated":
		applied, err = c.saveBooking(ctx, tx, s.Dependencies)
	case "canceled", "deleted":
		applied, err = c.cancelRide(ctx, tx)
	case "archived", "restored":
		applied, err = c.archiveRide(ctx, tx)
	default:
		applied, err = c.tripAction(ctx, tx, s.Dependencies)
	}
	if err != nil {
		return nil, err
	}
	if c.Action == "booked" && c.IntakeID != "" {
		if err := c.acceptRequest(ctx, tx, applied.ID); err != nil {
			return nil, err
		}
	}
	if c.Action == "canceled" || c.Action == "deleted" || c.Action == "driver_canceled" {
		if err := s.cancellationFee(ctx, tx, c.ID); err != nil {
			return nil, err
		}
	}
	if c.OccurredAt.IsZero() {
		c.OccurredAt = time.Now().UTC()
	}
	role := "Dispatch"
	if actor.Driver {
		role = "Driver"
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO ride_events(ride_id,version,actor,request_id,fingerprint,action,occurred_at,author,actor_role,changed_fields)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10::text[],'{}'))`, applied.ID, applied.Version, actor.Subject, c.RequestID, fingerprint[:], c.Action, c.OccurredAt, actor.Name, role, applied.fields); err != nil {
		return nil, unavailable()
	}
	if err := s.record(ctx, tx, c.Action, applied); err != nil {
		return nil, unavailable()
	}
	return result(applied.Changed), nil
}

func (s *service) record(ctx context.Context, tx *sql.Tx, action string, a change) error {
	if action == "updated" || action == "canceled" || action == "deleted" {
		var visible bool
		if err := tx.QueryRowContext(ctx, `SELECT `+driverVisible+` FROM rides r WHERE id=$1`, a.ID).Scan(&visible); err != nil || !visible {
			return err
		}
	}
	notify := func(driver, kind string) error {
		var source string
		err := tx.QueryRowContext(ctx, `INSERT INTO ride_notices(ride_id,version,driver_id,kind) VALUES($1,$2,$3,$4) RETURNING id`, a.ID, a.Version, driver, kind).Scan(&source)
		if err != nil {
			return err
		}
		return s.Wake(ctx, tx, a.ID, driver, "assignment", source)
	}
	switch action {
	case "external_closed", "cash_closed", "invoice_closed":
		_, err := tx.ExecContext(ctx, `INSERT INTO ride_closures(ride_id,version,driver_id) VALUES($1,$2,$3)`, a.ID, a.Version, a.assigned)
		return err
	case "canceled", "deleted":
		if a.assigned != "" {
			return notify(a.assigned, "canceled")
		}
	case "booked", "updated":
		if a.historical {
			return nil
		}
		if err := s.NotifyBooking(ctx, tx, a.ID, action == "booked", a.assigned != "" && a.previous != a.assigned); err != nil {
			return err
		}
		if a.previous != "" && a.previous != a.assigned {
			if err := notify(a.previous, "removed"); err != nil {
				return err
			}
		}
		if a.assigned != "" {
			if a.assigned == a.previous {
				return notify(a.assigned, "updated")
			}
			return notify(a.assigned, "assigned")
		}
	}
	return nil
}
