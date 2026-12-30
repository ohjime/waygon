package rides

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

var nextStage = map[string]string{
	"scheduled":   "en_route",
	"en_route":    "arrived",
	"arrived":     "in_progress",
	"in_progress": "completed",
}

func (c command) online(ctx context.Context, tx *sql.Tx) (change, error) {
	var a change
	var online bool
	err := tx.QueryRowContext(ctx, `SELECT d.id,`+isOnline+` FROM ride_drivers d JOIN fleet_members m ON m.id=d.id WHERE d.subject=$1 AND NOT m.disabled FOR SHARE`, current(ctx).Subject).Scan(&a.assigned, &online)
	if errors.Is(err, sql.ErrNoRows) {
		return a, huma.Error403Forbidden("Go online before changing a ride.")
	}
	if err != nil {
		return a, unavailable()
	}
	if c.ExpectedDriverID != "" && c.ExpectedDriverID != a.assigned {
		return a, huma.Error403Forbidden("The driver account changed.")
	}
	// Only an authenticated, matching account may retain cached work when
	// a missed heartbeat expires. Other denials clear the phone's shift.
	if !online {
		return a, offline()
	}
	return a, nil
}

func offline() error {
	return &huma.ErrorModel{
		Status: 403, Type: "urn:waygon:driver-offline", Title: "Driver offline",
		Detail: "Go online before changing a ride.",
	}
}

func (c *command) tripAction(ctx context.Context, tx *sql.Tx, deps Dependencies) (change, error) {
	var a change
	var err error
	mobile := current(ctx).Driver
	if mobile {
		a, err = c.online(ctx, tx)
		if err != nil {
			return a, err
		}
	}
	settings, err := core.Settings(ctx, tx)
	if err != nil {
		return a, err
	}
	p := settings.Permissions
	if c.Action == "claimed" {
		if !p.ViewJobs || !p.AcceptJobs {
			return a, invalid("This fleet does not allow claims.")
		}
		// PostgreSQL rechecks the predicate after a concurrent UPDATE commits.
		err = tx.QueryRowContext(ctx, `UPDATE rides r SET driver_id=$1,version=version+1,changed_at=now()
   WHERE id=$4 AND version=$5 AND `+eligible+` RETURNING id,version`, a.assigned, p.WindowHours, p.RadiusKm, c.ID, c.Version).Scan(&a.ID, &a.Version)
		if errors.Is(err, sql.ErrNoRows) {
			return a, huma.Error409Conflict("This job is no longer available.")
		}
		if err != nil {
			return a, unavailable()
		}
		return a, nil
	}
	l, err := c.lock(ctx, tx, a.assigned)
	if err != nil {
		return a, err
	}
	if l.driver == "" {
		return a, conflict()
	}
	a.assigned = l.driver
	if c.Edit != nil {
		return c.editRide(ctx, tx, a, l, p, deps)
	}
	if c.Action == "close" {
		if l.progress != "completed" || l.billing != "open" {
			return a, conflict()
		}
		bill, err := prepareBill(ctx, tx, *c, l, settings, deps)
		if err != nil {
			return a, err
		}
		if (bill.Payment == "Cash" || !mobile) && !c.Confirm {
			return a, invalid("Confirm this billing record before closing.")
		}
		if err = deps.Record(ctx, tx, bill, settings.Billing); err != nil {
			return a, err
		}
		c.Action = map[string]string{"Cash": "cash_closed", "External": "external_closed", "Invoice": "invoice_closed"}[bill.Payment]
		l.billing = "closed"
	} else {
		next := nextStage[l.progress]
		if mobile && !p.MarkEnRoute && l.progress == "scheduled" {
			next = "arrived"
		}
		if next != c.Action {
			return a, conflict()
		}
		// Validate the phone's event time independently of the server's receipt
		// time. Keep both so a delayed queue cannot rewrite dispatch history.
		if !mobile {
			// A phone can be a few minutes fast. Keep stage times monotone while
			// recorded_at continues to show the real server receipt time.
			if tx.QueryRowContext(ctx, `SELECT greatest(clock_timestamp(),max(occurred_at))
              FROM ride_events WHERE ride_id=$1 AND action IN ('en_route','arrived','in_progress')`, c.ID).Scan(&c.OccurredAt) != nil {
				return a, unavailable()
			}
		}
		if c.OccurredAt.IsZero() || c.OccurredAt.After(time.Now().Add(5*time.Minute)) {
			return a, invalid("Check the driver device clock.")
		}
		var valid bool
		err = tx.QueryRowContext(ctx, `SELECT NOT EXISTS (SELECT 1 FROM ride_events WHERE ride_id=$1
   AND ((action IN ('booked','updated','claimed') AND occurred_at>$2::timestamptz+interval '5 minutes')
    OR (action IN ('en_route','arrived','in_progress') AND occurred_at>$2)))`, c.ID, c.OccurredAt).Scan(&valid)
		if err != nil {
			return a, unavailable()
		}
		if !valid {
			return a, invalid("Trip times must follow the order of the ride.")
		}
		l.progress = c.Action
	}
	err = tx.QueryRowContext(ctx, `UPDATE rides SET progress=$2,billing=$3,version=version+1,
 changed_at=now() WHERE id=$1 RETURNING id,version`, c.ID, l.progress, l.billing).Scan(&a.ID, &a.Version)
	if err != nil {
		return a, unavailable()
	}
	return a, nil
}
