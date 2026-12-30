package finance

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type CheckoutRequest struct {
	core.Change
	Amount  int  `json:"amount" minimum:"50" maximum:"99999999"`
	Live    bool `json:"live"`
	Confirm bool `json:"confirm"`
}
type PaymentLink struct {
	URL     string    `json:"url"`
	Expires time.Time `json:"expires"`
	Live    bool      `json:"live"`
}

func (s service) registerCheckout(api huma.API, mux *http.ServeMux) {
	huma.Post(api, "/api/dispatch/billing/checkout", s.checkout)
	huma.Post(api, "/api/dispatch/billing/checkout/status", s.verifyCheckout)
	mux.HandleFunc("POST /api/hooks/stripe", s.webhook)
	mux.HandleFunc("GET /payment/return", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		io.WriteString(w, "You can close this page. Dispatch confirms payment status with the payment provider.")
	})
}

func (s service) checkout(ctx context.Context, in *struct{ Body CheckoutRequest }) (*core.Response[PaymentLink], error) {
	b := in.Body
	if s.payment == nil {
		return nil, core.Invalid("Hosted payments are switched off.")
	}
	if !b.Confirm || b.Live != s.payment.Live() {
		return nil, core.Invalid("Confirm the correct amount and payment mode.")
	}
	// Reserve one idempotency key per version, independent of the console or
	// dispatcher. An ambiguous timeout always reuses that key.
	reserved, err := core.Write(ctx, s.Store, "billing.checkout", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		var amount int
		err := tx.QueryRowContext(ctx, `SELECT (charges->>'total')::int FROM ledger
      WHERE ride_id=$1 AND version=$2 AND method='External' AND settled_at IS NULL
      AND (flags='[]' OR approved_at IS NOT NULL) FOR UPDATE`, b.ID, b.Version).Scan(&amount)
		if err != nil {
			return out, core.WriteError(err)
		}
		if amount != b.Amount {
			return out, core.Conflict()
		}
		var blocked bool
		if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sandbox_card_payments WHERE ride_id=$1 AND state IN ('preparing','pending','paid'))
 OR EXISTS(SELECT 1 FROM rides WHERE id=$1 AND booking->>'payment'='Credit' AND ($2 OR
    EXISTS (SELECT 1 FROM hosted_payments h WHERE h.ride_id=$1 AND NOT h.live AND h.state='paid')))`, b.ID, b.Live).Scan(&blocked) != nil {
			return out, core.Unavailable()
		}
		if blocked {
			return out, core.Invalid("This trip has a saved-card payment or is reserved for testing. Check its status before continuing.")
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO hosted_payments(ride_id,version,amount,live)
      VALUES($1,$2,$3,$4) ON CONFLICT(ride_id,version,live) WHERE state IN ('creating','open') DO UPDATE SET amount=hosted_payments.amount
      RETURNING id,version`, b.ID, b.Version, amount, b.Live).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, core.WriteError(err)
		}
		return out, nil
	})
	if err != nil {
		return nil, err
	}
	var state string
	var created time.Time
	page := PaymentLink{Live: b.Live}
	order := reserved.Body.ID
	err = s.DB.QueryRowContext(ctx, `SELECT hp.state,hp.created_at,coalesce(hp.page_url,''),coalesce(hp.expires_at,hp.created_at)
 FROM hosted_payments hp JOIN ledger l ON l.ride_id=hp.ride_id WHERE hp.id=$1 AND hp.live=$2 AND hp.version=l.version AND l.settled_at IS NULL`, order, b.Live).Scan(&state, &created, &page.URL, &page.Expires)
	if err != nil {
		return nil, core.WriteError(err)
	}
	if state == "open" && page.Expires.After(time.Now()) {
		return core.Result(page), nil
	}
	// Stripe may prune idempotency keys after 24h. Reconcile older ambiguous
	// attempts in the provider dashboard instead of creating another charge.
	if state == "creating" && !b.Live && time.Since(created) >= 23*time.Hour {
		_, _ = s.DB.ExecContext(ctx, `UPDATE hosted_payments SET state='expired' WHERE id=$1 AND state='creating' AND NOT live`, order)
		return nil, core.Invalid("The sandbox attempt expired. Request a new link.")
	}
	if state != "creating" || time.Since(created) >= 23*time.Hour {
		return nil, core.Invalid("Reconcile this checkout with the payment provider before continuing.")
	}
	// One call per order at a time. A retry after a lost response keeps the
	// exact same idempotency key. A permission error on a later attempt cannot
	// prove that the original request was rejected.
	var attempt int
	err = s.DB.QueryRowContext(ctx, `UPDATE hosted_payments SET attempts=attempts+1,attempted_at=now() WHERE id=$1 AND state='creating'
 AND (attempted_at IS NULL OR attempted_at<now()-interval '30 seconds') RETURNING attempts`, order).Scan(&attempt)
	if err != nil {
		return nil, core.Unavailable()
	}
	link, err := s.payment.Start(ctx, core.CheckoutOrder{ID: order, Amount: b.Amount, ReturnURL: s.returnURL})
	if err != nil {
		if errors.Is(err, core.ErrCheckoutRefused) && attempt == 1 {
			res, saveErr := s.DB.ExecContext(ctx, `UPDATE hosted_payments SET state='failed' WHERE id=$1 AND state='creating' AND attempts=1`, order)
			if saveErr == nil {
				if n, _ := res.RowsAffected(); n == 1 {
					s.Publish()
					return nil, core.Invalid("The provider rejected checkout. Check the payment configuration.")
				}
			}
		}
		_, _ = s.DB.ExecContext(ctx, `UPDATE hosted_payments SET attempted_at=NULL WHERE id=$1 AND state='creating' AND attempts=$2`, order, attempt)
		return nil, core.Unavailable()
	}
	err = s.DB.QueryRowContext(ctx, `UPDATE hosted_payments hp SET remote_id=$2,page_url=$3,expires_at=$4,state='open'
 WHERE hp.id=$1 AND (state='creating' OR (state='open' AND remote_id=$2))
 AND EXISTS(SELECT 1 FROM ledger l WHERE l.ride_id=hp.ride_id AND l.version=hp.version AND l.settled_at IS NULL)
 RETURNING page_url,expires_at`, order, link.Session, link.URL, link.Expires).Scan(&page.URL, &page.Expires)
	if err != nil {
		return nil, core.WriteError(err)
	}
	return core.Result(page), nil
}

type VerifyCheckout struct {
	ID      string `json:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Version int    `json:"version" minimum:"1"`
	Live    bool   `json:"live"`
}
type CheckoutState struct {
	State string `json:"state"`
}

func (s service) verifyCheckout(ctx context.Context, in *struct{ Body VerifyCheckout }) (*core.Response[CheckoutState], error) {
	b := in.Body
	// A sandbox event can arrive before the operator checks the result. Test
	// events leave the ledger version unchanged. Only show the latest attempt,
	// never an earlier success behind a failed or unfinished retry.
	var session, order, stored string
	err := s.DB.QueryRowContext(ctx, `SELECT coalesce(remote_id,''),id,state FROM hosted_payments
 WHERE ride_id=$1 AND version=$2 AND live=$3 AND (NOT live OR state='open')
 ORDER BY created_at DESC,id DESC LIMIT 1`, b.ID, b.Version, b.Live).Scan(&session, &order, &stored)
	if err == nil && stored != "open" {
		if !b.Live && session != "" && (stored == "paid" || stored == "expired") {
			return core.Result(CheckoutState{stored}), nil
		}
		return nil, core.Invalid("The latest sandbox attempt has no verified checkout result.")
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, core.Invalid("There is no open link for this version. Review the provider dashboard if creation was interrupted.")
	}
	if err != nil {
		return nil, core.Unavailable()
	}
	for _, v := range s.verifiers {
		lookup, ok := v.(core.CheckoutLookup)
		if !ok || v.Live() != b.Live {
			continue
		}
		e, err := lookup.Lookup(ctx, session)
		if err != nil || e.Live != b.Live || e.Session != session || e.Order != order {
			return nil, core.Unavailable()
		}
		state := "open"
		if e.Paid || e.Expired {
			if err = s.reconcile(ctx, e); err != nil {
				return nil, core.Unavailable()
			}
			state = "expired"
			if e.Paid {
				state = "paid"
			}
		}
		return core.Result(CheckoutState{state}), nil
	}
	return nil, core.Invalid("The provider cannot verify this checkout. Check the payment settings.")
}

func (s service) webhook(w http.ResponseWriter, r *http.Request) {
	if len(s.verifiers) == 0 {
		http.NotFound(w, r)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 256<<10))
	if err != nil {
		w.WriteHeader(400)
		return
	}
	var e core.PaymentEvent
	verified := false
	for _, verifier := range s.verifiers {
		event, parseErr := verifier.ReadEvent(raw, r.Header.Get("Stripe-Signature"))
		if parseErr == nil && (event.Live == verifier.Live() || !event.Paid && !event.Expired) {
			e = event
			verified = true
			break
		}
	}
	if !verified {
		w.WriteHeader(400)
		return
	}
	if !e.Paid && !e.Expired {
		w.WriteHeader(204)
		return
	}
	if err = s.reconcile(r.Context(), e); err != nil {
		w.WriteHeader(503)
		return
	}
	w.WriteHeader(204)
}

func (s service) reconcile(ctx context.Context, e core.PaymentEvent) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Lock the ledger before the order, like checkout and manual reconciliation.
	var id string
	var version int
	err = tx.QueryRowContext(ctx, `SELECT ride_id,version FROM ledger WHERE ride_id=(SELECT ride_id FROM hosted_payments WHERE id::text=$1) FOR UPDATE`, e.Order).Scan(&id, &version)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	} // a different application on this processor account
	if err != nil {
		return err
	}
	var state, session string
	var amount, booked int
	err = tx.QueryRowContext(ctx, `SELECT state,coalesce(remote_id,''),amount,version FROM hosted_payments WHERE id=$1 AND live=$2 FOR UPDATE`, e.Order, e.Live).Scan(&state, &session, &amount, &booked)
	if err != nil {
		return err
	}
	if state == "paid" && e.Paid || state == "expired" && e.Expired {
		return nil
	}
	if state != "creating" && state != "open" {
		return core.Conflict()
	}
	if amount != e.Amount || e.Session == "" || session != "" && e.Session != session || e.Live && version != booked {
		return core.Conflict()
	}
	state = "expired"
	if e.Paid {
		state = "paid"
	}
	if _, err = tx.ExecContext(ctx, `UPDATE hosted_payments SET state=$2,remote_id=$3,page_url=NULL WHERE id=$1`, e.Order, state, e.Session); err != nil {
		return err
	}
	if e.Live {
		// Test events stop at the test order. Neither a browser return nor a
		// sandbox payment can settle the real ledger or release commission.
		effect, err := tx.ExecContext(ctx, `UPDATE ledger SET version=version+1,
      reference=CASE WHEN $2 THEN $3 ELSE reference END,
      settled_at=CASE WHEN $2 THEN clock_timestamp() ELSE NULL END
      WHERE ride_id=$1 AND method='External' AND settled_at IS NULL AND (charges->>'total')::int=$4`, id, e.Paid, e.Reference, e.Amount)
		if err != nil {
			return err
		}
		if count, _ := effect.RowsAffected(); count != 1 {
			return core.Conflict()
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO billing_events(ride_id,action,author,reference)
       VALUES($1,$2,'Checkout',$3)`, id, "checkout "+state, e.Reference); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.Publish()
	return nil
}
