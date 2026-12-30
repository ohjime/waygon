package finance

import (
	"context"
	"database/sql"
	"slices"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

type AccountingAction struct {
	core.Change
	Action    string `json:"action" enum:"approve,settle,dispute,won,lost,payout,release"`
	Reference string `json:"reference" minLength:"1" maxLength:"250"`
	Amount    int    `json:"amount,omitempty" minimum:"0" maximum:"999999999"`
}

func (s service) action(ctx context.Context, in *struct{ Body AccountingAction }) (*core.Response[core.Saved], error) {
	b := in.Body
	ref := strings.TrimSpace(b.Reference)
	if ref == "" {
		return nil, core.Invalid("Enter a reconciliation reference or reason.")
	}
	var check func(*sql.Tx) error
	if b.Action == "payout" {
		check = core.AdminWrite(ctx)
	}
	return core.WriteIf(ctx, s.Store, "billing."+b.Action, b.RequestID, b, check, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		// Acquire the version lock before inspecting the dispute, even if a second
		// dispatcher is resolving it at this moment. Every action advances version.
		var total int
		var settled, review, paid, commission bool
		var method string
		if err := tx.QueryRowContext(ctx, `SELECT (charges->>'total')::int,settled_at IS NOT NULL,approved_at IS NULL AND flags!='[]',payout_at IS NOT NULL,
    commission>0 IS TRUE,method FROM ledger WHERE ride_id=$1 AND version=$2 FOR UPDATE`, b.ID, b.Version).Scan(&total, &settled, &review, &paid, &commission, &method); err != nil {
			return out, core.WriteError(err)
		}
		var dispute string
		if tx.QueryRowContext(ctx, `SELECT coalesce((SELECT status FROM disputes WHERE ride_id=$1),'')`, b.ID).Scan(&dispute) != nil {
			return out, core.Unavailable()
		}
		update := `UPDATE ledger SET version=version+1`
		args := []any{b.ID}
		switch b.Action {
		case "release":
			// No session or usable link was returned, and the provider's creation
			// window has passed. Require an audited, explicit provider-side check.
			if method != "External" || settled || review {
				return out, core.Conflict()
			}
			effect, err := tx.ExecContext(ctx, `UPDATE hosted_payments SET state='released' WHERE ride_id=$1 AND version=$2 AND live AND state='creating'
 AND remote_id IS NULL AND created_at<now()-interval '48 hours'`, b.ID, b.Version)
			if err != nil {
				return out, core.Unavailable()
			}
			if n, _ := effect.RowsAffected(); n != 1 {
				return out, core.Conflict()
			}
		case "approve":
			if !review || settled {
				return out, core.Conflict()
			}
			update += `,approved_at=clock_timestamp()`
		case "settle":
			var blocked bool
			if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM hosted_payments WHERE ride_id=$1 AND live AND state IN ('creating','open'))
 OR EXISTS(SELECT 1 FROM rides WHERE id=$1 AND booking->>'payment'='Credit' AND $2='External')`, b.ID, method).Scan(&blocked) != nil {
				return out, core.Unavailable()
			}
			if blocked {
				return out, core.Invalid("Check the active payment. A simulated card payment cannot settle a real balance.")
			}
			if settled || review || method == "Invoice" {
				return out, core.Invalid("Approve flagged entries and settle invoice charges through their invoice.")
			}
			update += `,settled_at=clock_timestamp(),reference=$2`
			args = append(args, ref)
		case "dispute":
			if !settled || dispute != "" || b.Amount <= 0 || b.Amount > total {
				return out, core.Invalid("Disputes require a settled payment and an amount up to the payment total.")
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO disputes(ride_id,amount,reason) VALUES ($1,$2,$3)`, b.ID, b.Amount, ref); err != nil {
				return out, core.WriteError(err)
			}
		case "won", "lost":
			if dispute != "open" {
				return out, core.Conflict()
			}
			if _, err := tx.ExecContext(ctx, `UPDATE disputes SET status=$2,resolved_at=clock_timestamp(),resolution=$3 WHERE ride_id=$1`, b.ID, b.Action, ref); err != nil {
				return out, core.WriteError(err)
			}
		case "payout":
			if !settled || paid || !commission || dispute == "open" || dispute == "lost" {
				return out, core.Invalid("Only settled, undisputed commission can be reconciled.")
			}
			update += `,payout_at=clock_timestamp(),payout_ref=$2`
			args = append(args, ref)
		default:
			return out, core.Invalid("Unknown ledger action.")
		}
		if err := tx.QueryRowContext(ctx, update+` WHERE ride_id=$1 RETURNING ride_id,version`, args...).Scan(&out.ID, &out.Version); err != nil {
			return out, core.WriteError(err)
		}
		return out, event(ctx, tx, b.ID, b.Action, ref)
	})
}

type InvoiceRequest struct {
	core.Request
	Charges []core.Saved `json:"charges" minItems:"1" maxItems:"200"`
}

func (s service) invoice(ctx context.Context, in *struct{ Body InvoiceRequest }) (*core.Response[core.Saved], error) {
	b := in.Body
	slices.SortFunc(b.Charges, func(a, b core.Saved) int { return strings.Compare(a.ID, b.ID) })
	return core.Write(ctx, s.Store, "invoice.issue", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		config, err := core.Settings(ctx, tx)
		if err != nil {
			return saved, err
		}
		var account string
		for i, item := range b.Charges {
			var owner, name, address string
			err = tx.QueryRowContext(ctx, `SELECT d.id,d.data->>'name',coalesce(d.data->>'address','') FROM ledger l JOIN directory d ON d.id=l.account_id
    WHERE l.ride_id=$1 AND l.version=$2 AND l.method='Invoice' AND l.invoice_id IS NULL AND l.settled_at IS NULL
    AND (l.approved_at IS NOT NULL OR l.flags='[]') FOR UPDATE OF l`, item.ID, item.Version).Scan(&owner, &name, &address)
			if err != nil {
				return saved, core.WriteError(err)
			}
			if i == 0 {
				account = owner
				err = tx.QueryRowContext(ctx, `INSERT INTO invoices(id,company,account_id,customer,address,return_address,due_on)
     VALUES ('INV-'||nextval('invoice_numbers'),$1,$2,$3,$4,$5,(now() AT TIME ZONE 'America/Edmonton')::date+$6::int) RETURNING id,version`,
					config.InvoiceName(), account, name, address, config.Billing.InvoiceAddress, config.Billing.InvoiceDays).Scan(&saved.ID, &saved.Version)
				if err != nil {
					return saved, core.WriteError(err)
				}
			}
			if account != owner {
				return saved, core.Invalid("An invoice can contain charges from only one account.")
			}
			if _, err := tx.ExecContext(ctx, `UPDATE ledger SET version=version+1,invoice_id=$2 WHERE ride_id=$1`, item.ID, saved.ID); err != nil {
				return saved, core.Unavailable()
			}
			if err := event(ctx, tx, item.ID, "invoiced", saved.ID); err != nil {
				return saved, err
			}
		}
		return saved, nil
	})
}

type InvoicePayment struct {
	core.Change
	Reference string `json:"reference" minLength:"1" maxLength:"250"`
}

func (s service) pay(ctx context.Context, in *struct{ Body InvoicePayment }) (*core.Response[core.Saved], error) {
	b := in.Body
	ref := strings.TrimSpace(b.Reference)
	if ref == "" {
		return nil, core.Invalid("Enter the payment reference.")
	}
	return core.Write(ctx, s.Store, "invoice.reconcile", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		err := tx.QueryRowContext(ctx, `UPDATE invoices SET paid_at=now(),reference=$3,version=version+1 WHERE id=$1 AND version=$2 AND paid_at IS NULL RETURNING id,version`, b.ID, b.Version, ref).Scan(&saved.ID, &saved.Version)
		if err != nil {
			return saved, core.WriteError(err)
		}
		if _, err = tx.ExecContext(ctx, `UPDATE ledger SET settled_at=now(),reference=$2,version=version+1 WHERE invoice_id=$1`, b.ID, ref); err != nil {
			return saved, core.Unavailable()
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO billing_events(ride_id,action,author,reference) SELECT ride_id,'invoice paid',$2,$3 FROM ledger WHERE invoice_id=$1`, b.ID, core.Current(ctx).Name, ref); err != nil {
			return saved, core.Unavailable()
		}
		return saved, nil
	})
}
