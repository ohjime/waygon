// Package finance owns the accounting record. Simulated payments stay
// separate from settlement, driver earnings and transfers.
package finance

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

//go:embed schema.sql
var schemaSQL string

func Prepare(db *sql.DB) error { _, err := db.Exec(schemaSQL); return err }

type service struct {
	core.Store
	payment   core.Checkout
	verifiers []core.PaymentVerifier
	returnURL string
}

func Register(api huma.API, mux *http.ServeMux, store core.Store, providers core.Providers) {
	s := service{Store: store, payment: providers.Payment, verifiers: providers.PaymentEvents, returnURL: providers.ReturnURL}
	if len(s.verifiers) == 0 && s.payment != nil {
		s.verifiers = []core.PaymentVerifier{s.payment}
	}
	s.registerCheckout(api, mux)
	const base = "/api/dispatch/"
	huma.Get(api, base+"billing", s.ledger)
	huma.Get(api, base+"billing/processor", s.processor)
	huma.Post(api, base+"billing/cards", s.cards)
	huma.Post(api, base+"billing/cards/permission", s.permission)
	huma.Post(api, base+"billing/cards/charge", s.chargeCard)
	huma.Post(api, base+"billing/cards/status", s.cardStatus)
	huma.Post(api, base+"billing/search", s.search)
	huma.Post(api, base+"billing", s.action)
	huma.Post(api, base+"invoices", s.invoice)
	huma.Post(api, base+"invoices/settle", s.pay)
	huma.Get(api, base+"reports", s.reports)
	huma.Get(api, base+"reports/weekly", s.weeklyReports)
	huma.Post(api, base+"reports", s.generate)
	huma.Get(api, base+"reports/{id}", s.report)
}

func flags(r core.BillingRules, in core.ChargeRecord) []string {
	labels := []string{}
	if len(r.ReviewMethods) > 0 && !slices.Contains(r.ReviewMethods, in.Payment) {
		return labels
	}
	check := func(label string, limit core.Limits, value, scale int) {
		if limit.Low != nil && value <= *limit.Low*scale {
			labels = append(labels, label+" at or below limit")
		}
		if limit.High != nil && value >= *limit.High*scale {
			labels = append(labels, label+" at or above limit")
		}
	}
	c := in.Fare.Charges
	check("Subtotal", r.Subtotal, c.Subtotal, 1)
	check("Tolls", r.Tolls, c.Tolls, 1)
	check("Surcharges", r.Surcharges, c.Surcharges, 1)
	if (in.Fare.RoutePriced || in.Fare.PendingEstimate) && in.Fare.DistanceMeters == 0 && (r.DistanceKm.Low != nil || r.DistanceKm.High != nil) {
		labels = append(labels, "Distance unavailable for limit check")
	} else {
		check("Distance", r.DistanceKm, in.Fare.DistanceMeters, 1000)
	}
	return labels
}

func event(ctx context.Context, tx *sql.Tx, id, action, ref string) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO billing_events(ride_id,action,author,reference) VALUES ($1,$2,$3,$4)`, id, action, core.Current(ctx).Name, ref)
	if err != nil {
		return core.Unavailable()
	}
	return nil
}

// Record runs inside the ride transaction. The unique reservation key prevents
// a second charge even with an entirely different request ID.
func Record(ctx context.Context, tx *sql.Tx, in core.ChargeRecord, policy core.BillingRules) error {
	var commission *int
	if in.Payment != "Cancellation" {
		if in.AccountID != "" && !in.Adjustments.HonorBookedMethod {
			var allowed bool
			if tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE kind='account' AND id::text=$1 AND NOT archived AND data->>'status'='active' AND (data->'settlementMethods') ? $2 FOR SHARE`, in.AccountID, in.Payment).Scan(&allowed) != nil {
				return core.Invalid("This account no longer supports this payment method. Contact Dispatch.")
			}
		} else if in.AccountID == "" && in.Payment == "Invoice" {
			return core.Invalid("This ride has no invoice account.")
		}
		rates, err := core.DriverCommission(ctx, tx, in.DriverID, policy.Commission)
		if err != nil {
			return err
		}
		commission = rates.Estimate(in.Fare.Charges)
	}
	charges, _ := json.Marshal(in.Fare.Charges)
	adjustments, _ := json.Marshal(in.Adjustments)
	review, _ := json.Marshal(flags(policy, in))
	_, err := tx.ExecContext(ctx, `INSERT INTO ledger(ride_id,driver_id,account_id,method,charges,adjustments,commission,flags)
 VALUES($1,NULLIF($2,'')::uuid,NULLIF($3,'')::uuid,$4,$5,$6,$7,$8)`, in.RideID, in.DriverID, in.AccountID, in.Payment, charges, adjustments, commission, review)
	if err != nil {
		return core.WriteError(err)
	}
	if note := in.Adjustments.ReviewNote; note != "" {
		if err := event(ctx, tx, in.RideID, "reviewed terms", note); err != nil {
			return err
		}
	}
	return event(ctx, tx, in.RideID, "recorded", in.Payment)
}

type Dispute struct {
	Amount     int        `json:"amount"`
	Reason     string     `json:"reason"`
	OpenedAt   time.Time  `json:"openedAt"`
	Status     string     `json:"status" enum:"open,won,lost"`
	Resolution string     `json:"resolution"`
	ResolvedAt *time.Time `json:"resolvedAt,omitempty"`
}

type BillingEvent struct {
	RideID    string    `json:"rideId"`
	Action    string    `json:"action"`
	Author    string    `json:"author"`
	Reference string    `json:"reference"`
	At        time.Time `json:"at"`
}
type LedgerEntry struct {
	Credit             bool   `json:"credit,omitempty"`
	CardLabel          string `json:"cardLabel,omitempty"`
	CardAuthorization  string `json:"cardAuthorization,omitempty"`
	CardState          string `json:"cardState,omitempty"`
	CreditLink         string `json:"creditLink,omitempty"`
	ImportedPaid       bool   `json:"importedPaid,omitempty" doc:"The export marked this ride paid. SettledAt is the Waygon import time."`
	CheckoutOpen       bool   `json:"checkoutOpen"`
	CheckoutUnresolved bool   `json:"checkoutUnresolved"`
	core.Saved
	Driver      string           `json:"driver"`
	Passenger   string           `json:"passenger"`
	Account     string           `json:"account"`
	AccountID   string           `json:"accountId"`
	Method      string           `json:"method"`
	PickupAt    time.Time        `json:"pickupAt"`
	Charges     core.Charges     `json:"charges"`
	Adjustments core.Adjustments `json:"adjustments"`
	Commission  *int             `json:"commission,omitempty"`
	Flags       []string         `json:"flags" nullable:"false"`
	ApprovedAt  *time.Time       `json:"approvedAt,omitempty"`
	RecordedAt  time.Time        `json:"recordedAt"`
	SettledAt   *time.Time       `json:"settledAt,omitempty"`
	Reference   string           `json:"reference"`
	InvoiceID   string           `json:"invoiceId"`
	PayoutAt    *time.Time       `json:"payoutAt,omitempty"`
	PayoutRef   string           `json:"payoutRef"`
	Dispute     *Dispute         `json:"dispute,omitempty"`
}
type Invoice struct {
	core.Saved
	Total         int        `json:"total"`
	Count         int        `json:"count"`
	Company       string     `json:"company"`
	Customer      string     `json:"customer"`
	Address       string     `json:"address"`
	ReturnAddress string     `json:"returnAddress"`
	IssuedAt      time.Time  `json:"issuedAt"`
	DueOn         string     `json:"dueOn"`
	PaidAt        *time.Time `json:"paidAt,omitempty"`
	Reference     string     `json:"reference"`
}

type Balance struct {
	Unsettled int `json:"unsettled"`
	Settled   int `json:"settled"`
	Disputed  int `json:"disputed"`
	Due       int `json:"due"`
	Paid      int `json:"paid"`
}
type Ledger struct {
	More     bool           `json:"more"`
	Balance  Balance        `json:"balance"`
	Entries  []LedgerEntry  `json:"entries" nullable:"false"`
	Invoices []Invoice      `json:"invoices" nullable:"false"`
	Events   []BillingEvent `json:"events" nullable:"false"`
}

type LedgerFilter struct {
	From      string `json:"from,omitempty" maxLength:"10" doc:"First pickup or invoice issue date, Edmonton time."`
	To        string `json:"to,omitempty" maxLength:"10"`
	AccountID string `json:"accountId,omitempty" maxLength:"36"`
	Section   string `json:"section,omitempty" enum:"all,unsettled,settled,invoices,disputes,banking"`
	Query     string `json:"query,omitempty" maxLength:"160"`
	Date      string `json:"date,omitempty" maxLength:"10"`
	Method    string `json:"method,omitempty" enum:"Cash,External,Credit,Invoice,Cancellation"`
	Offset    int    `json:"offset,omitempty" minimum:"0" maximum:"2147483647"`
	InvoiceID string `json:"invoiceId,omitempty" maxLength:"48"`
}

func (s service) ledger(ctx context.Context, _ *struct{}) (*core.Response[Ledger], error) {
	return s.page(ctx, LedgerFilter{})
}
func (s service) search(ctx context.Context, in *struct{ Body LedgerFilter }) (*core.Response[Ledger], error) {
	return s.page(ctx, in.Body)
}
func (s service) page(ctx context.Context, q LedgerFilter) (*core.Response[Ledger], error) {
	for _, date := range []string{q.From, q.To} {
		if date != "" {
			if _, err := time.Parse(time.DateOnly, date); err != nil {
				return nil, core.Invalid("Enter a valid date range.")
			}
		}
	}
	if q.From != "" && q.To != "" && q.From > q.To {
		return nil, core.Invalid("Choose an end date on or after the start date.")
	}
	if q.Date != "" {
		if _, err := time.Parse(time.DateOnly, q.Date); err != nil {
			return nil, core.Invalid("Choose a valid accounting date.")
		}
	}
	size := 100
	if q.InvoiceID != "" {
		size = 200
	}
	ids := []string{}
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	allowed, err := core.Administrator(ctx, tx, false)
	if err != nil {
		return nil, err
	}
	if q.Section == "banking" && !allowed {
		return nil, core.AdminRequired()
	}
	out := Ledger{Entries: []LedgerEntry{}, Invoices: []Invoice{}, Events: []BillingEvent{}}
	total := &out.Balance
	err = tx.QueryRowContext(ctx, `SELECT coalesce(sum((charges->>'total')::int) FILTER(WHERE settled_at IS NULL),0),
 coalesce(sum((charges->>'total')::int) FILTER(WHERE settled_at IS NOT NULL),0)-coalesce(sum(x.amount) FILTER(WHERE x.status='lost'),0),
 coalesce(sum(x.amount) FILTER(WHERE x.status='open'),0),
 coalesce(sum(commission) FILTER(WHERE payout_at IS NULL AND settled_at IS NOT NULL AND (x.status IS NULL OR x.status='won')),0),
 coalesce(sum(commission) FILTER(WHERE payout_at IS NOT NULL),0)
 FROM ledger l LEFT JOIN disputes x ON x.ride_id=l.ride_id`).Scan(&total.Unsettled, &total.Settled, &total.Disputed, &total.Due, &total.Paid)
	if err != nil {
		return nil, core.Unavailable()
	}
	rows, err := tx.QueryContext(ctx, `SELECT l.ride_id,l.version,coalesce(d.name,''),concat_ws(' ',r.booking#>>'{guest,firstName}',r.booking#>>'{guest,lastName}'),
 coalesce(r.fare->>'account',''),coalesce(l.account_id::text,''),l.method,r.pickup_at,l.charges,l.adjustments,l.commission,l.flags,l.approved_at,l.recorded_at,l.settled_at,l.imported_paid,
 l.reference,coalesce(l.invoice_id,''),l.payout_at,l.payout_ref,
 EXISTS(SELECT 1 FROM hosted_payments hp WHERE hp.ride_id=l.ride_id AND hp.live AND hp.state IN ('creating','open')),
 EXISTS(SELECT 1 FROM hosted_payments hp WHERE hp.ride_id=l.ride_id AND hp.live AND hp.state='creating' AND hp.created_at<now()-interval '48 hours'),
 ca.id IS NOT NULL,
 CASE WHEN $11 AND ca.id IS NOT NULL THEN ca.brand || ' •••• ' || ca.last_four ELSE '' END,
 CASE WHEN $11 AND ca.revoked_at IS NULL THEN coalesce(ca.id::text,'') ELSE '' END,
 coalesce((SELECT c.state FROM sandbox_card_payments c WHERE c.ride_id=l.ride_id AND c.version=l.version ORDER BY c.created_at DESC,c.id DESC LIMIT 1),''),
 CASE WHEN ca.id IS NOT NULL THEN coalesce((SELECT h.state FROM hosted_payments h WHERE h.ride_id=l.ride_id
 AND h.version=l.version AND NOT h.live ORDER BY h.created_at DESC,h.id DESC LIMIT 1),'') ELSE '' END,
 CASE WHEN x.ride_id IS NOT NULL THEN jsonb_build_object('amount',x.amount,'reason',x.reason,'openedAt',x.opened_at,'status',x.status,'resolution',x.resolution,'resolvedAt',x.resolved_at) END
 FROM ledger l JOIN rides r ON r.id=l.ride_id LEFT JOIN ride_drivers d ON d.id=l.driver_id LEFT JOIN disputes x ON x.ride_id=l.ride_id
 LEFT JOIN card_authorizations ca ON ca.id::text=r.booking->>'cardAuthorization' AND r.booking->>'payment'='Credit' AND l.method='External'
 WHERE CASE $1::text WHEN 'settled' THEN l.settled_at IS NOT NULL WHEN 'unsettled' THEN l.settled_at IS NULL
 WHEN 'disputes' THEN x.ride_id IS NOT NULL WHEN 'banking' THEN l.commission>0 WHEN 'invoices' THEN false ELSE true END
 AND ($2='' OR strpos(lower(concat_ws(' ',l.ride_id,d.name,r.booking#>>'{guest,firstName}',r.booking#>>'{guest,lastName}',r.fare->>'account',l.invoice_id,l.reference,x.reason,l.payout_ref)),lower($2))>0)
 AND ($3='' OR $3=to_char(l.recorded_at AT TIME ZONE 'America/Edmonton','YYYY-MM-DD'))
 AND ($4='' OR CASE WHEN ca.id IS NOT NULL THEN 'Credit' ELSE l.method END=$4) AND ($5='' OR l.invoice_id=$5)
 AND ($8='' OR r.pickup_at>=(NULLIF($8,'')::date::timestamp AT TIME ZONE 'America/Edmonton'))
 AND ($9='' OR r.pickup_at<((NULLIF($9,'')::date+1)::timestamp AT TIME ZONE 'America/Edmonton'))
 AND ($10='' OR l.account_id::text=$10)
 ORDER BY l.recorded_at DESC,l.ride_id LIMIT $6 OFFSET $7`, q.Section, q.Query, q.Date, q.Method, q.InvoiceID, size+1, q.Offset, q.From, q.To, q.AccountID, allowed)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var r LedgerEntry
		var charges, adjustments, flags, dispute []byte
		if rows.Scan(&r.ID, &r.Version, &r.Driver, &r.Passenger, &r.Account, &r.AccountID, &r.Method, &r.PickupAt, &charges, &adjustments, &r.Commission, &flags, &r.ApprovedAt, &r.RecordedAt, &r.SettledAt, &r.ImportedPaid, &r.Reference, &r.InvoiceID, &r.PayoutAt, &r.PayoutRef, &r.CheckoutOpen, &r.CheckoutUnresolved, &r.Credit, &r.CardLabel, &r.CardAuthorization, &r.CardState, &r.CreditLink, &dispute) != nil ||
			json.Unmarshal(charges, &r.Charges) != nil || json.Unmarshal(adjustments, &r.Adjustments) != nil || json.Unmarshal(flags, &r.Flags) != nil || (len(dispute) > 0 && json.Unmarshal(dispute, &r.Dispute) != nil) {
			return nil, core.Unavailable()
		}
		if len(out.Entries) == size {
			out.More = true
			rows.Close()
			break
		}
		ids = append(ids, r.ID)
		out.Entries = append(out.Entries, r)
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	invoices, err := tx.QueryContext(ctx, `SELECT id,version,company,customer,address,return_address,issued_at,to_char(due_on,'YYYY-MM-DD'),paid_at,reference,
  (SELECT count(*) FROM ledger WHERE invoice_id=i.id),(SELECT sum((charges->>'total')::int) FROM ledger WHERE invoice_id=i.id)
 FROM invoices i WHERE $1 IN ('','all','invoices') AND ($2='' OR strpos(lower(concat_ws(' ',i.id,customer,reference)),lower($2))>0)
 AND ($3='' OR $3=to_char(issued_at AT TIME ZONE 'America/Edmonton','YYYY-MM-DD'))
 AND ($6='' OR issued_at>=(NULLIF($6,'')::date::timestamp AT TIME ZONE 'America/Edmonton'))
 AND ($7='' OR issued_at<((NULLIF($7,'')::date+1)::timestamp AT TIME ZONE 'America/Edmonton'))
 AND ($8='' OR account_id::text=$8)
 AND ($4='' OR id=$4) ORDER BY issued_at DESC,id LIMIT 101 OFFSET $5`, q.Section, q.Query, q.Date, q.InvoiceID, q.Offset, q.From, q.To, q.AccountID)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer invoices.Close()
	for invoices.Next() {
		var i Invoice
		if invoices.Scan(&i.ID, &i.Version, &i.Company, &i.Customer, &i.Address, &i.ReturnAddress, &i.IssuedAt, &i.DueOn, &i.PaidAt, &i.Reference, &i.Count, &i.Total) != nil {
			return nil, core.Unavailable()
		}
		if len(out.Invoices) == 100 {
			out.More = true
			invoices.Close()
			break
		}
		out.Invoices = append(out.Invoices, i)
	}
	if invoices.Err() != nil {
		return nil, core.Unavailable()
	}
	log, err := tx.QueryContext(ctx, `SELECT ride_id,action,author,reference,recorded_at FROM billing_events WHERE ride_id=ANY($1::text[]) ORDER BY id DESC`, ids)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer log.Close()
	for log.Next() {
		var e BillingEvent
		if log.Scan(&e.RideID, &e.Action, &e.Author, &e.Reference, &e.At) != nil {
			return nil, core.Unavailable()
		}
		out.Events = append(out.Events, e)
	}
	if log.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}
