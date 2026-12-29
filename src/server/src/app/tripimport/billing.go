package tripimport

import (
	"context"
	"strings"
)

func paidStatus(status string) bool {
	s := normalizedStatus(status)
	return s == "paid" || s == "payment complete"
}

// The fleet treats an explicit paid status as settlement for all its
// methods, including Account and Invoice. A method or deposit ID on its
// own is insufficient. Keep conflicting evidence out of the ledger.
func needsReview(get func(string) string, cents bool) bool {
	switch normalizedStatus(get("ride_transaction_paymentMethod")) {
	case "", "cash", "external", "invoice", "account", "card", "credit", "credit card", "creditcard", "debit", "debit card":
	default:
		return true
	}
	// Declaring a prepayment without confirming the charge conflicts with
	// "Paid". Some exports use flags here, others monetary values.
	switch strings.ToLower(get("ride_prepaid")) {
	case "", "0", "0.00", "false", "no":
	default:
		charged := get("ride_prepaid_charged")
		switch strings.ToLower(charged) {
		case "true", "yes", "1":
		default:
			n, err := amount(charged, cents)
			total, totalErr := amount(get("ride_transaction_total"), cents)
			if err != nil || totalErr != nil || n != total || n <= 0 {
				return true
			}
		}
	}
	for _, key := range []string{"ride_settled", "ride_transaction_settled"} {
		switch strings.ToLower(get(key)) {
		case "", "true", "yes", "1":
		default:
			return true
		}
	}
	for _, key := range []string{"ride_transaction_refunded", "ride_transaction_credited", "ride_prepaid_refunded"} {
		value := get(key)
		if value == "" || strings.EqualFold(value, "false") {
			continue
		}
		if n, err := amount(value, cents); err != nil || n != 0 {
			return true
		}
	}
	for _, key := range []string{"ride_invoice_id", "ride_transaction_invoice_id", "ride_invoice_status", "ride_dispute_status", "ride_transaction_dispute_status"} {
		if get(key) != "" {
			return true
		}
	}
	for _, key := range []string{"ride_disputed", "ride_transaction_disputed", "ride_invoiced", "ride_transaction_invoiced"} {
		switch normalizedStatus(get(key)) {
		case "", "false", "0", "no":
		default:
			return true
		}
	}
	return false
}

func (t trip) canPost() bool {
	return t.Billing == "closed" && t.Progress == "completed" && t.Fare.Charges.Total > 0 &&
		paidStatus(t.Details.Status) && !t.Details.PaymentReview
}

// Historical reconciliation is a local accounting entry only. The amount
// always comes from the saved snapshot. Never run today's commission, issue
// an invoice, initiate checkout or enqueue notifications for old payments.
const eligiblePaid = `r.id=$1 AND r.version=$2 AND r.import_data->>'id'=$3
 AND NOT r.archived AND r.progress='completed' AND r.billing='closed'
 AND coalesce(r.import_data->>'paymentReview','false')='false'
 AND r.booking->>'payment' IN ('Cash','External','Invoice')
 AND (r.fare#>>'{charges,total}')::int=$4
 AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.ride_id=r.id)`

func (b *batch) postPaid(ctx context.Context, t trip, id string, version int) error {
	if !t.canPost() {
		if b.options.BillingOnly {
			b.summary.Skipped++
		}
		return nil
	}
	args := []any{id, version, t.Details.ID, t.Fare.Charges.Total}
	var matched bool
	if !b.options.Apply {
		if err := b.tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM rides r WHERE "+eligiblePaid+")", args...).Scan(&matched); err != nil {
			return errDatabase
		}
	} else {
		note := "Trip CSV · marked paid"
		if t.paidVia != "" {
			note += " via " + t.paidVia
		}
		args = append(args, note+" · original payment date unavailable")
		result, err := b.tx.ExecContext(ctx, `WITH added AS (
 INSERT INTO ledger(ride_id,driver_id,account_id,method,charges,adjustments,flags,settled_at,reference,imported_paid)
 SELECT r.id,r.driver_id,nullif(r.booking->>'accountId','')::uuid,r.booking->>'payment',r.fare->'charges','{}','[]',
   clock_timestamp(),$5,true
 FROM rides r WHERE `+eligiblePaid+` FOR UPDATE OF r
 ON CONFLICT (ride_id) DO NOTHING RETURNING ride_id,reference
)
INSERT INTO billing_events(ride_id,action,author,reference)
 SELECT ride_id,'imported paid','Trip CSV',reference FROM added`, args...)
		if err != nil {
			return errDatabase
		}
		count, err := result.RowsAffected()
		if err != nil {
			return errDatabase
		}
		matched = count == 1
	}
	if matched {
		b.summary.Settlements++
	} else if b.options.BillingOnly {
		b.summary.Skipped++
	} else {
		return errDatabase
	}
	return nil
}
