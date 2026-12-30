package finance

import (
	"context"
	"database/sql"
	"errors"

	"github.com/ohjime/waygon/src/server/src/core"
)

type ChargeCard struct {
	CheckoutRequest
	Authorization string `json:"authorization" minLength:"36" maxLength:"36"`
}

type CardResult struct {
	State string `json:"state" enum:"preparing,pending,paid,declined,authentication_required,failed"`
}

func (s service) sandbox(live bool) (core.CardProcessor, error) {
	p, ok := s.payment.(core.CardProcessor)
	if !ok || live || p.Live() {
		return nil, core.Invalid("Saved-card payments require Stripe sandbox mode.")
	}
	return p, nil
}

// Lock the same ledger row as hosted checkout and settlement. Recheck the
// actual booking, profile and grant before handing off to Stripe. No caller
// can supply a Stripe ID, substitute a different card or set the fare.
func eligibleCard(ctx context.Context, tx *sql.Tx, b ChargeCard) (core.CardOrder, error) {
	var o core.CardOrder
	err := tx.QueryRowContext(ctx, `SELECT (l.charges->>'total')::int,p.remote_id,a.choice
 FROM ledger l JOIN rides r ON r.id=l.ride_id
 JOIN directory d ON d.id::text=r.booking->>'customerId'
 JOIN stripe_profiles p ON p.customer_id=d.id AND NOT p.live
 JOIN card_authorizations a ON a.profile_id=p.id AND a.id::text=r.booking->>'cardAuthorization'
 WHERE l.ride_id=$1 AND l.version=$2 AND l.method='External' AND l.settled_at IS NULL AND NOT l.imported_paid
 AND (l.flags='[]' OR l.approved_at IS NOT NULL) AND r.progress='completed' AND r.billing='closed'
 AND NOT r.archived AND r.import_data IS NULL AND r.booking->>'payment'='Credit'
 AND d.kind='customer' AND NOT d.archived AND d.data->>'status'='active'
 AND a.id::text=$3 AND a.revoked_at IS NULL AND p.remote_id IS NOT NULL
 FOR UPDATE OF l FOR SHARE OF r,d,p,a`, b.ID, b.Version, b.Authorization).Scan(&o.Amount, &o.Customer, &o.Choice)
	if err != nil {
		return o, core.WriteError(err)
	}
	if o.Amount != b.Amount {
		return o, core.Conflict()
	}
	var blocked bool
	if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM hosted_payments WHERE ride_id=$1
 AND (state IN ('creating','open') OR state='paid' AND version=$2))`, b.ID, b.Version).Scan(&blocked) != nil {
		return o, core.Unavailable()
	}
	if blocked {
		return o, core.Invalid("A payment link is open or already paid for this fare. Check its status first.")
	}
	return o, nil
}

func (s service) chargeCard(ctx context.Context, in *struct{ Body ChargeCard }) (*core.Response[CardResult], error) {
	b := in.Body
	provider, err := s.sandbox(b.Live)
	if err != nil {
		return nil, err
	}
	if !b.Confirm || b.Amount < 50 || b.Amount > 99999999 {
		return nil, core.Invalid("Confirm the exact fare and selected card.")
	}
	var order core.CardOrder
	// Only the winner of the original receipt may initiate a payment. A
	// replay reads that attempt, even if the earlier response was lost.
	receipt, err := core.WriteIf(ctx, s.Store, "billing.card.charge", b.RequestID, b, core.AdminWrite(ctx), func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		o, err := eligibleCard(ctx, tx, b)
		if err != nil {
			return out, err
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO sandbox_card_payments(ride_id,version,authorization_id,amount)
 VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,version`, b.ID, b.Version, b.Authorization, o.Amount).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, core.WriteError(err)
		}
		o.ID = out.ID
		order = o
		return out, nil
	})
	if err != nil {
		return nil, err
	}
	if order.ID == "" {
		return s.cardResult(ctx, receipt.Body.ID)
	}
	// Preparing an intent cannot debit a card. No confirmation is sent
	// unless this exact intent is persisted, with all guards still valid.
	card, err := activeCard(ctx, provider, order.Customer, order.Choice)
	if err == nil {
		order.Intent, err = provider.PrepareCard(ctx, order, card.Method)
	}
	if err != nil || order.Intent == "" {
		s.failPreparation(ctx, order.ID)
		if errors.Is(err, core.ErrCheckoutRefused) {
			return nil, core.Invalid("Stripe rejected the test payment before confirmation. Check PaymentIntent write access.")
		}
		return nil, core.Invalid("Could not prepare a test payment. Refresh the customer's card and check Stripe permissions.")
	}
	if err = s.startConfirmation(ctx, b, order); err != nil {
		s.failPreparation(ctx, order.ID)
		return nil, err
	}
	state, err := provider.ConfirmCard(ctx, order)
	if err != nil {
		return core.Result(CardResult{"pending"}), nil
	}
	return s.finishCard(ctx, order, state)
}

func (s service) failPreparation(ctx context.Context, id string) {
	if _, err := s.DB.ExecContext(ctx, `UPDATE sandbox_card_payments SET state='failed',updated_at=clock_timestamp() WHERE id=$1 AND state='preparing'`, id); err == nil {
		s.Publish()
	}
}

func (s service) startConfirmation(ctx context.Context, b ChargeCard, o core.CardOrder) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return core.Unavailable()
	}
	defer tx.Rollback()
	if err = core.AdminWrite(ctx)(tx); err != nil {
		return err
	}
	current, err := eligibleCard(ctx, tx, b)
	if err != nil {
		return err
	}
	if current.Customer != o.Customer || current.Choice != o.Choice {
		return core.Conflict()
	}
	var id string
	err = tx.QueryRowContext(ctx, `UPDATE sandbox_card_payments SET state='pending',intent=$2,updated_at=clock_timestamp()
 WHERE id=$1 AND state='preparing' AND created_at>now()-interval '1 minute' RETURNING id`, o.ID, o.Intent).Scan(&id)
	if err != nil {
		return core.WriteError(err)
	}
	if tx.Commit() != nil {
		return core.Unavailable()
	}
	return nil
}

func (s service) cardResult(ctx context.Context, id string) (*core.Response[CardResult], error) {
	var result CardResult
	if err := s.DB.QueryRowContext(ctx, "SELECT state FROM sandbox_card_payments WHERE id=$1", id).Scan(&result.State); err != nil {
		return nil, core.WriteError(err)
	}
	return core.Result(result), nil
}

func (s service) finishCard(ctx context.Context, o core.CardOrder, state string) (*core.Response[CardResult], error) {
	if state != "paid" && state != "declined" && state != "authentication_required" && state != "pending" {
		return nil, core.Unavailable()
	}
	if state != "pending" {
		_, err := s.DB.ExecContext(ctx, `UPDATE sandbox_card_payments SET state=$3,updated_at=clock_timestamp()
 WHERE id=$1 AND intent=$2 AND state='pending'`, o.ID, o.Intent, state)
		if err != nil {
			return nil, core.Unavailable()
		}
		s.Publish()
	}
	return s.cardResult(ctx, o.ID)
}

// Confirmation and status reads are deliberately separate. Even if consent
// has since been revoked, an admin can still reconcile a previous attempt.
func (s service) cardStatus(ctx context.Context, in *struct{ Body VerifyCheckout }) (*core.Response[CardResult], error) {
	b := in.Body
	provider, err := s.sandbox(b.Live)
	if err != nil {
		return nil, err
	}
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	admin, err := core.Administrator(ctx, tx, false)
	if err != nil {
		return nil, err
	}
	if !admin {
		return nil, core.AdminRequired()
	}
	var o core.CardOrder
	var state string
	var stale bool
	err = tx.QueryRowContext(ctx, `SELECT c.id,c.state,c.amount,coalesce(c.intent,''),p.remote_id,a.choice,c.created_at<=now()-interval '1 minute'
 FROM sandbox_card_payments c JOIN card_authorizations a ON a.id=c.authorization_id
 JOIN stripe_profiles p ON p.id=a.profile_id AND NOT p.live
 WHERE c.ride_id=$1 AND c.version=$2 ORDER BY c.created_at DESC,c.id DESC LIMIT 1`, b.ID, b.Version).Scan(&o.ID, &state, &o.Amount, &o.Intent, &o.Customer, &o.Choice, &stale)
	if err != nil {
		return nil, core.WriteError(err)
	}
	tx.Rollback()
	if state == "preparing" && stale {
		s.failPreparation(ctx, o.ID)
		return s.cardResult(ctx, o.ID)
	}
	if state != "pending" {
		return core.Result(CardResult{state}), nil
	}
	state, err = provider.CheckCard(ctx, o)
	if err != nil {
		return nil, core.Invalid("The payment is unverified. Check Stripe before trying another payment.")
	}
	return s.finishCard(ctx, o, state)
}
