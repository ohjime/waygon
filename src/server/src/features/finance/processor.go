package finance

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Use the active processor exclusively. A stored webhook verifier must never
// enable outbound API requests. Provider reads do not alter ledger balances.
func (s service) processor(ctx context.Context, in *struct {
	View     string `query:"view" required:"true" enum:"banking,disputes,cards"`
	Customer string `query:"customer" maxLength:"36"`
	Cursor   string `query:"cursor" maxLength:"150" pattern:"^[a-zA-Z0-9_]*$"`
}) (*core.Response[core.ProcessorPage], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	allowed, err := core.Administrator(ctx, tx, false)
	if err != nil {
		return nil, err
	}
	// Dispatchers only need the current provider mode to start an add-card
	// checkout. Keep the existing cards, customer profile and portal private.
	if !allowed && (in.View != "cards" || in.Customer == "" || in.Cursor != "") {
		return nil, core.AdminRequired()
	}
	provider, enabled := s.payment.(core.Processor)
	if !enabled {
		return core.Result(core.ProcessorPage{}), nil
	}
	var customer string
	if in.View == "cards" {
		if !allowed {
			var active bool
			if err := tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE id::text=$1 AND kind='customer' AND NOT archived AND data->>'status'='active'`, in.Customer).Scan(&active); err != nil {
				return nil, core.WriteError(err)
			}
			return core.Result(core.ProcessorPage{Enabled: true, Live: provider.Live()}), nil
		}
		err = tx.QueryRowContext(ctx, `SELECT coalesce(p.remote_id,'') FROM directory d LEFT JOIN stripe_profiles p ON p.customer_id=d.id AND p.live=$2
   WHERE d.id::text=$1 AND d.kind='customer' AND NOT d.archived`, in.Customer, provider.Live()).Scan(&customer)
		if err != nil {
			return nil, core.WriteError(err)
		}
		if customer == "" {
			return core.Result(core.ProcessorPage{Enabled: true, Live: provider.Live()}), nil
		}
	}
	tx.Rollback()
	if in.View == "cards" {
		return s.customerCards(ctx, provider, customer)
	}
	page, err := provider.Inspect(ctx, in.View, customer, in.Cursor)
	if err != nil || !page.Enabled || page.Live != provider.Live() {
		return nil, core.Invalid("Stripe data is unavailable. Check the active mode and restricted key permissions.")
	}
	if in.View == "disputes" {
		for i, x := range page.Items {
			if x.Payment == "" {
				continue
			}
			err = s.DB.QueryRowContext(ctx, `SELECT l.ride_id FROM ledger l JOIN hosted_payments p ON p.ride_id=l.ride_id WHERE l.reference=$1 AND p.live=$2 AND p.state='paid' LIMIT 1`, x.Payment, page.Live).Scan(&page.Items[i].RideID)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return nil, core.Unavailable()
			}
		}
	}
	return core.Result(page), nil
}

type CardRequest struct {
	core.Change
	Action  string `json:"action" enum:"add,manage"`
	Live    bool   `json:"live"`
	Consent bool   `json:"consent"`
}
type CardLink struct {
	URL string `json:"url"`
}

func (s service) cards(ctx context.Context, in *struct{ Body CardRequest }) (*core.Response[CardLink], error) {
	b := in.Body
	provider, ok := s.payment.(core.Processor)
	if !ok || provider.Live() != b.Live || !b.Consent {
		return nil, core.Invalid("Card setup requires an active Stripe connection, the correct mode and customer consent.")
	}
	check := func(tx *sql.Tx) error {
		if b.Action == "add" {
			if err := core.DispatchWrite(ctx, tx); err != nil {
				return err
			}
		} else {
			if err := core.AdminWrite(ctx)(tx); err != nil {
				return err
			}
		}
		var verified bool
		if err := tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE id::text=$1 AND version=$2 AND kind='customer' AND NOT archived AND data->>'status'='active' FOR SHARE`, b.ID, b.Version).Scan(&verified); err != nil {
			return core.WriteError(err)
		}
		return nil
	}
	// Keep only an opaque intent in the audit trail. A lost reply replays
	// the same provider operation within its guaranteed idempotency window.
	receipt, err := core.WriteIf(ctx, s.Store, "billing.card."+b.Action, b.RequestID, b, check, func(tx *sql.Tx) (core.Saved, error) {
		out := core.Saved{Version: b.Version}
		if b.Action == "add" {
			if _, e := tx.ExecContext(ctx, `INSERT INTO stripe_profiles(customer_id,live) VALUES($1,$2) ON CONFLICT DO NOTHING`, b.ID, b.Live); e != nil {
				return out, core.Unavailable()
			}
		}
		e := tx.QueryRowContext(ctx, `INSERT INTO stripe_card_sessions(profile_id)
   SELECT id FROM stripe_profiles WHERE customer_id=$1 AND live=$2 AND ($3='add' OR remote_id IS NOT NULL)
   RETURNING id`, b.ID, b.Live, b.Action).Scan(&out.ID)
		if e != nil {
			return out, core.WriteError(e)
		}
		return out, nil
	})
	if err != nil {
		return nil, err
	}
	var profile, customer string
	var made, started time.Time
	operation := receipt.Body.ID
	if err = s.DB.QueryRowContext(ctx, `SELECT p.id,coalesce(p.remote_id,''),p.created_at,s.created_at FROM stripe_profiles p JOIN stripe_card_sessions s ON s.profile_id=p.id WHERE s.id=$1 AND p.customer_id=$2 AND p.live=$3`, operation, b.ID, b.Live).Scan(&profile, &customer, &made, &started); err != nil {
		return nil, core.Unavailable()
	}
	if time.Since(started) > 23*time.Hour || customer == "" && time.Since(made) > 23*time.Hour {
		return nil, core.Invalid("The setup attempt expired. Review the provider account before creating another profile.")
	}
	if customer == "" {
		customer, err = provider.NewCustomer(ctx, profile)
		if err != nil {
			return nil, cardError(err)
		}
		var saved string
		if s.DB.QueryRowContext(ctx, "UPDATE stripe_profiles SET remote_id=$2 WHERE id=$1 AND (remote_id IS NULL OR remote_id=$2) RETURNING remote_id", profile, customer).Scan(&saved) != nil {
			return nil, core.Unavailable()
		}
	}
	link, err := provider.CardSession(ctx, customer, operation, b.Action, s.returnURL)
	if err != nil {
		return nil, cardError(err)
	}
	return core.Result(CardLink{URL: link}), nil
}
func cardError(err error) error {
	if errors.Is(err, core.ErrCheckoutRefused) {
		return core.Invalid("Stripe rejected card setup. Check the restricted key's customer and Checkout permissions. Card management also needs the customer portal.")
	}
	return core.Unavailable()
}
