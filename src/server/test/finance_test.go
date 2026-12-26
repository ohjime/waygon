package server_test

import (
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func (u apiUser) ledger(t *testing.T) finance.Ledger {
	return read[finance.Ledger](t, u.call(t, "GET", webAPI+"billing", nil, 200))
}

func (u apiUser) progress(t *testing.T, id string, version int) int {
	for _, stage := range []string{"en_route", "arrived", "in_progress", "completed"} {
		u.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(version), Progress: stage, OccurredAt: time.Now().UTC()}, 200)
		version++
	}
	return version
}

func TestHandoffReviewDisputeAndReports(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	settings := web.settings(t)
	high := 1000
	settings.Billing.Subtotal.High = &high
	settings.Billing.Commission = core.Commission{Enabled: true, Subtotal: 5000, Tips: 10000}
	settings.Permissions.ViewCommission = true
	web.configure(t, settings)
	b := guestBooking(d.id)
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1000, Tax: 500, Waiting: 25, Grace: 5}
	b.Booking.Payment = "Cash"
	id := web.book(t, b)
	if m := d.work(t).Mine[0]; m.Commission == nil || *m.Commission != 500 || m.Charges.Total != 1050 {
		t.Fatal("driver quote")
	}
	version := d.progress(t, id, 1)
	close := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version), ExpectedDriverID: d.id}, Adjustments: core.Adjustments{TipCents: &high}}
	path := driverPath + id + "/close"
	d.call(t, "POST", path, close, 422)
	close.Adjustments = core.Adjustments{WaitingMinutes: 7, Tolls: 100, Extra: &core.Surcharge{Label: "Parking", Amount: 100, Taxable: true}}
	preview := read[core.Charges](t, d.call(t, "POST", driverPath+id+"/bill-preview", close, 200))
	if preview.Total != 1308 {
		t.Fatalf("bill %+v", preview)
	}
	d.call(t, "POST", path, close, 422)
	close.Confirm = true
	for range 2 {
		d.call(t, "POST", path, close, 200)
	}
	d.call(t, "GET", webAPI+"billing", nil, 403)
	ledger := web.ledger(t)
	if len(ledger.Entries) != 1 || len(ledger.Events) != 1 {
		t.Fatal("billing replay")
	}
	item := ledger.Entries[0]
	if item.Charges.Total != preview.Total || len(item.Flags) != 1 || item.SettledAt != nil {
		t.Fatal("handoff must be unsettled and reviewed")
	}
	act := func(action string, amount, want int) finance.LedgerEntry {
		t.Helper()
		b := finance.AccountingAction{Change: save(item.Saved), Action: action, Reference: "Example", Amount: amount}
		web.call(t, "POST", webAPI+"billing", b, want)
		if want == 200 {
			web.call(t, "POST", webAPI+"billing", b, 200)
		}
		return web.ledger(t).Entries[0]
	}
	act("settle", 0, 422)
	item = act("approve", 0, 200)
	item = act("settle", 0, 200)
	act("dispute", 2000, 422)
	item = act("dispute", 200, 200)
	act("payout", 0, 422)
	if item.Dispute == nil || item.Dispute.Status != "open" {
		t.Fatal("dispute missing")
	}
	report := finance.ReportRequest{Request: create().Request, Kind: "weekly", From: "2026-12-25", To: "2026-12-25"}
	reportID := read[core.Saved](t, web.call(t, "POST", webAPI+"reports", report, 200)).ID
	item = act("won", 0, 200)
	item = act("payout", 0, 200)
	if item.PayoutAt == nil || item.Dispute.Status != "won" {
		t.Fatal("bad resolution")
	}
	history := read[finance.ReportList](t, web.call(t, "GET", webAPI+"reports", nil, 200))
	if len(history.Runs) != 1 {
		t.Fatal("report history")
	}
	snap := read[finance.Report](t, web.call(t, "GET", webAPI+"reports/"+reportID, nil, 200))
	if len(snap.Lines) != 1 || snap.Lines[0].Disputed != 200 || snap.Lines[0].Settled != 1308 || snap.Lines[0].PaidOut != 0 || snap.Lines[0].Label != "2026-12-21" {
		t.Fatalf("report did not retain its snapshot %+v", snap)
	}
}

func TestCorporateBillingAndInvoice(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	service := read[core.Saved](t, web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "service", Data: pricing.Rule{Name: "Corporate", Corporate: true, DefaultPayment: "Invoice", Capacity: 3, Rates: &core.Rates{Mode: "flat", Base: 2500}}}, 200))
	b := guestBooking(d.id)
	b.Booking.ServiceID = service.ID
	b.Booking.Payment = "Invoice"
	web.call(t, "POST", dispatchPath, b, 422)
	rec := fleet.DirectoryChange{Change: create(), Kind: "account", Data: fleet.Entry{Contact: fleet.Contact{Name: "Company A"}, Status: "active", SettlementMethods: []string{"Invoice"}}}
	a := read[core.Saved](t, web.call(t, "PUT", webAPI+"directory", rec, 200))
	b.Booking.AccountID = a.ID
	b.Booking.Payment = "Cash"
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Payment = "Invoice"
	id := web.book(t, b)
	version := d.progress(t, id, 1)
	rec.Change = save(a)
	rec.Data.SettlementMethods = []string{"External"}
	recSaved := read[core.Saved](t, web.call(t, "PUT", webAPI+"directory", rec, 200))
	d.call(t, "POST", driverPath+id+"/close", revision(version), 422)
	rec.Change = save(recSaved)
	rec.Data.SettlementMethods = []string{"Invoice"}
	web.call(t, "PUT", webAPI+"directory", rec, 200)
	c := web.settings(t)
	c.Permissions.Invoice = false
	web.configure(t, c)
	d.call(t, "POST", driverPath+id+"/close", revision(version), 422)
	close := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version)}, Confirm: true}
	web.call(t, "POST", dispatchPath+"/"+id+"/close", close, 200)
	l := web.ledger(t)
	body := finance.InvoiceRequest{Request: create().Request, Charges: []core.Saved{l.Entries[0].Saved}}
	path := webAPI + "invoices"
	ref := read[core.Saved](t, web.call(t, "POST", path, body, 200))
	web.call(t, "POST", path, body, 200)
	body.Request = create().Request
	web.call(t, "POST", path, body, 409)
	payment := finance.InvoicePayment{Change: save(ref), Reference: "Receipt 01"}
	web.call(t, "POST", path+"/settle", payment, 200)
	web.call(t, "POST", path+"/settle", payment, 200)
	if got := web.ledger(t); len(got.Invoices) != 1 || got.Invoices[0].PaidAt == nil || got.Entries[0].SettledAt == nil || got.Entries[0].InvoiceID != ref.ID {
		t.Fatal("invoice reconciliation failed")
	}
}
