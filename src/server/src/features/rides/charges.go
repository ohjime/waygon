package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

type BillingRequest struct {
	DriverRevision
	Adjustments core.Adjustments `json:"adjustments,omitempty"`
	Confirm     bool             `json:"confirm,omitempty"`
}
type billInput struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body BillingRequest
}

func (i billInput) change() command {
	return command{Revision: i.Body.Revision, ID: i.ID, Action: "close", ExpectedDriverID: i.Body.ExpectedDriverID, Adjustments: i.Body.Adjustments, Confirm: i.Body.Confirm}
}

func (s *service) closeBilling(ctx context.Context, in *billInput) (*response[Changed], error) {
	return s.apply(ctx, in.change())
}

func (s *service) billPreview(ctx context.Context, in *billInput) (*response[core.Charges], error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	c := in.change()
	settings, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	var a change
	if current(ctx).Driver {
		if !settings.Permissions.ViewPricing {
			return nil, invalid("Pricing is hidden for drivers.")
		}
		a, err = c.online(ctx, tx)
		if err != nil {
			return nil, err
		}
	}
	l, err := c.lock(ctx, tx, a.assigned)
	if err != nil {
		return nil, err
	}
	b, err := prepareBill(ctx, tx, c, l, settings, s.Dependencies)
	if err != nil {
		return nil, err
	}
	return result(b.Fare.Charges), nil
}

func prepareBill(ctx context.Context, tx *sql.Tx, c command, l lockedRide, settings core.FleetSettings, deps Dependencies) (core.ChargeRecord, error) {
	out := core.ChargeRecord{RideID: c.ID, DriverID: l.driver, Adjustments: c.Adjustments}
	if l.progress != "completed" || l.billing != "open" {
		return out, conflict()
	}
	var raw []byte
	var review bool
	if tx.QueryRowContext(ctx, `SELECT coalesce(booking->>'accountId',''),booking->>'payment',fare,review_fare FROM rides WHERE id=$1`, c.ID).Scan(&out.AccountID, &out.Payment, &raw, &review) != nil {
		return out, unavailable()
	}
	out.Payment = billingMethod(out.Payment)
	if len(raw) > 0 && json.Unmarshal(raw, &out.Fare) != nil {
		return out, unavailable()
	}
	review = review || out.Fare.PendingEstimate
	if current(ctx).Driver && (review || len(raw) == 0 || c.Adjustments.HonorBookedMethod || c.Adjustments.ReviewNote != "") {
		return out, invalid("Dispatch must review and close this fare.")
	}
	if (len(raw) == 0 || out.Fare.PendingEstimate) && c.Adjustments.FareCents == nil {
		return out, invalid("No fare was calculated. Set the reviewed subtotal.")
	}
	if (review || len(raw) == 0 || c.Adjustments.HonorBookedMethod) && strings.TrimSpace(c.Adjustments.ReviewNote) == "" {
		return out, invalid("Enter the reason for approving these billing terms.")
	}
	if current(ctx).Driver {
		p, a := settings.Permissions, c.Adjustments
		if out.Fare.DriverMeter && a.FareCents == nil {
			return out, invalid("Enter the metered fare for this service.")
		}
		if out.Fare.ConfirmPassengers && a.Count != out.Fare.Passengers {
			return out, invalid("Confirm the booked passenger count. Ask Dispatch to review a different count.")
		}
		if len(a.FeeChanges) > 0 && (!p.ViewPricing || !p.AddSurcharges) {
			return out, invalid("Surcharge editing is disabled.")
		}
		if !p.CanClose(out.Payment) {
			return out, invalid("Dispatch must close this payment method.")
		}
		if a.FareCents != nil && (!p.EditPricing || !p.ViewPricing) || a.TipCents != nil && !p.AddTip || (a.Extra != nil || a.Tolls > 0 || a.WaitingMinutes > 0) && !p.AddSurcharges {
			return out, invalid("The fleet does not permit this adjustment.")
		}
		if !p.ViewPricing && out.Payment == "Cash" {
			return out, invalid("Ask Dispatch to verify the cash amount.")
		}
	}
	if l.fixedPickup != nil {
		a := c.Adjustments
		if a.FareCents != nil || a.TipCents != nil || a.Extra != nil || a.Tolls != 0 || a.WaitingMinutes != 0 || len(a.FeeChanges) != 0 {
			return out, invalid("This imported trip has a fixed fare.")
		}
		// Use the exact exported breakdown, including tax and discounts.
		return out, nil
	}
	seen := map[int]bool{}
	for _, edit := range c.Adjustments.FeeChanges {
		if seen[edit.Index] || edit.Index < 0 || edit.Index >= len(out.Fare.Surcharges) || !slices.Contains(out.Fare.EditableFees, edit.Index) {
			return out, invalid("Choose an editable surcharge once.")
		}
		seen[edit.Index] = true
		out.Fare.Surcharges[edit.Index].Amount = edit.Amount
	}
	var err error
	out.Fare.Charges, err = deps.Calculate(out.Fare, c.Adjustments)
	return out, err
}

func (s *service) cancellationFee(ctx context.Context, tx *sql.Tx, id string) error {
	settings, err := core.Settings(ctx, tx)
	if err != nil {
		return err
	}
	b := settings.Billing
	if b.CancellationFee == 0 {
		return nil
	}
	var at time.Time
	var account string
	var imported bool
	if tx.QueryRowContext(ctx, `SELECT pickup_at,coalesce(booking->>'accountId',''),import_data IS NOT NULL FROM rides WHERE id=$1`, id).Scan(&at, &account, &imported) != nil {
		return unavailable()
	}
	if imported || time.Until(at) > time.Duration(b.CancellationMinutes)*time.Minute {
		return nil
	}
	// A cancellation keeps the ride void. Any fee is a separate, explicitly
	// unsettled entry for reconciliation. It cannot call a payment gateway.
	fee := core.Charges{Subtotal: b.CancellationFee, Total: b.CancellationFee}
	return s.Record(ctx, tx, core.ChargeRecord{RideID: id, AccountID: account, Payment: "Cancellation", Fare: core.Fare{Charges: fee}}, b)
}

type DispatchProgress struct {
	Revision
	Progress string `json:"progress" enum:"en_route,arrived,in_progress,completed"`
	Confirm  bool   `json:"confirm"`
}

func (s *service) advance(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body DispatchProgress
}) (*response[Changed], error) {
	if !in.Body.Confirm {
		return nil, invalid("Confirm this progress change first.")
	}
	return s.apply(ctx, command{ID: in.ID, Action: in.Body.Progress, Revision: in.Body.Revision})
}

type ChangeTrip struct {
	DriverRevision
	Action      string      `json:"action" enum:"reject,cancel,update,stop"`
	Confirm     bool        `json:"confirm"`
	Destination string      `json:"destination,omitempty" maxLength:"300"`
	Stops       []core.Stop `json:"stops,omitempty" nullable:"false" maxItems:"8"`
	Notes       string      `json:"notes,omitempty" maxLength:"1500"`
}

func (s *service) driverEdit(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body ChangeTrip
}) (*response[Changed], error) {
	b := in.Body
	if !b.Confirm {
		return nil, invalid("Confirm the change first.")
	}
	return s.apply(ctx, command{ID: in.ID, Action: map[string]string{"reject": "released", "cancel": "driver_canceled", "update": "driver_updated", "stop": "stop_completed"}[b.Action], Revision: b.Revision, ExpectedDriverID: b.ExpectedDriverID, Edit: &b})
}

func (c command) editRide(ctx context.Context, tx *sql.Tx, a change, l lockedRide, p core.Permissions, deps Dependencies) (change, error) {
	if l.billing != "open" || l.progress == "completed" {
		return a, conflict()
	}
	var row *sql.Row
	switch c.Action {
	case "released":
		if !p.Reject || l.progress != "scheduled" {
			return a, invalid("Dispatch must reassign this ride.")
		}
		row = tx.QueryRowContext(ctx, `UPDATE rides SET driver_id=NULL,version=version+1,changed_at=now() WHERE id=$1 RETURNING id,version`, c.ID)
	case "driver_canceled":
		if !p.Cancel {
			return a, invalid("Only Dispatch can cancel this ride.")
		}
		return c.cancelRide(ctx, tx)
	case "stop_completed":
		if !p.UpdateDetails || l.progress != "in_progress" {
			return a, invalid("Only mark stops during a trip with permission.")
		}
		row = tx.QueryRowContext(ctx, `UPDATE rides SET stops_done=stops_done+1,version=version+1,changed_at=now()
    WHERE id=$1 AND stops_done<jsonb_array_length(booking->'stops') RETURNING id,version`, c.ID)
	case "driver_updated":
		if !p.UpdateDetails {
			return a, invalid("Only Dispatch can edit ride details.")
		}
		var data []byte
		var b Booking
		var done int
		if tx.QueryRowContext(ctx, `SELECT booking,stops_done FROM rides WHERE id=$1`, c.ID).Scan(&data, &done) != nil || json.Unmarshal(data, &b) != nil {
			return a, unavailable()
		}
		before := b
		dest := strings.TrimSpace(c.Edit.Destination)
		if b.Destination != "" && dest == "" {
			return a, invalid("Enter a destination.")
		}
		if dest != b.Destination {
			b.DestinationPoint = nil
			b.DestinationPlaceID = ""
		}
		if len(c.Edit.Stops) < done {
			return a, invalid("Completed stops cannot be removed.")
		}
		b.Destination, b.DriverNotes, b.Stops = dest, c.Edit.Notes, append(b.Stops[:done:done], c.Edit.Stops[done:]...)
		ids := b.placeIDs()
		b.LandmarkIDs = slices.DeleteFunc(slices.Clone(before.LandmarkIDs), func(id string) bool {
			return !slices.Contains(ids, id)
		})
		if len(before.placeIDs()) > 0 {
			if err := savePlacePoints(ctx, tx, c.ID, b, nil); err != nil {
				return a, err
			}
		}
		if _, err := b.validate(l.fixedPickup); err != nil {
			return a, err
		}
		changed := dest != before.Destination || !sameStops(before.Stops, b.Stops)
		if changed && l.fixedPickup == nil {
			b.DistanceMeters, b.DurationMinutes = 0, 0
			if err := deps.saveDrive(ctx, tx, c.ID, b); err != nil {
				return a, err
			}
		}
		a.fields = changedFields(before, b)
		data, _ = json.Marshal(b)
		row = tx.QueryRowContext(ctx, `UPDATE rides SET booking=$2,review_fare=(review_fare OR $3),version=version+1,changed_at=now() WHERE id=$1 RETURNING id,version`, c.ID, data, changed)
	default:
		return a, conflict()
	}
	if err := row.Scan(&a.ID, &a.Version); err != nil {
		return a, core.WriteError(err)
	}
	return a, nil
}
