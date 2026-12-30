package server_test

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

const permissionPath = webAPI + "billing/cards/permission"
const chargePath = webAPI + "billing/cards/charge"
const cardStatusPath = webAPI + "billing/cards/status"

type savedProvider struct {
	cardProvider
	prepared, confirmed, checked atomic.Int32
	result                       string
	detached, expired            bool
	beforeConfirm                func()
}

func (p *savedProvider) Inspect(_ context.Context, view, customer, cursor string) (core.ProcessorPage, error) {
	if customer != "cus_sample" || view != "cards" || cursor != "" {
		return core.ProcessorPage{}, errors.New("unexpected card lookup")
	}
	page := core.ProcessorPage{Enabled: true, Linked: true, Live: p.live}
	for i, method := range []string{"pm_first", "pm_second"} {
		if p.detached && i == 1 {
			continue
		}
		page.Cards = append(page.Cards, core.CardSummary{Method: method, Choice: core.CardChoice(customer, method), Brand: []string{"visa", "mastercard"}[i], Last4: []string{"0001", "1234"}[i], Expired: p.expired && i == 1})
	}
	return page, nil
}
func (p *savedProvider) PrepareCard(_ context.Context, o core.CardOrder, method string) (string, error) {
	p.prepared.Add(1)
	if o.Customer != "cus_sample" || o.ID == "" || method != "pm_second" || o.Choice != core.CardChoice(o.Customer, method) || o.Amount != 1750 || o.Intent != "" {
		return "", core.ErrCheckoutRefused
	}
	if p.beforeConfirm != nil {
		p.beforeConfirm()
	}
	return "pi_" + o.ID, nil
}
func (p *savedProvider) ConfirmCard(_ context.Context, o core.CardOrder) (string, error) {
	p.confirmed.Add(1)
	if o.Intent != "pi_"+o.ID || p.result == "timeout" {
		return "", errors.New("lost response")
	}
	return p.result, nil
}
func (p *savedProvider) CheckCard(_ context.Context, o core.CardOrder) (string, error) {
	p.checked.Add(1)
	if o.Intent != "pi_"+o.ID || p.result == "timeout" {
		return "", errors.New("unavailable")
	}
	return p.result, nil
}

type cardFixture struct {
	db                *sql.DB
	provider          *savedProvider
	web, driver, desk apiUser
	person            core.Saved
	grant             finance.CardPermission
	auth              string
}

func setupCards(t *testing.T) cardFixture {
	t.Helper()
	db := testDatabase(t)
	p := &savedProvider{cardProvider: cardProvider{operations: map[string]string{}}, result: "paid"}
	opts := core.Providers{Payment: p, ReturnURL: "https://example.test"}
	w, d, desk := account(t, db, "dispatch", opts), account(t, db, "D1", opts), account(t, db, "desk", opts)
	c := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Passenger", LastName: "P1", Phone: "7805550100"}}}
	person := read[core.Saved](t, w.call(t, "PUT", webAPI+"directory", c, 200))
	b := finance.CardRequest{Change: save(person), Action: "add", Consent: true}
	w.call(t, "POST", webAPI+"billing/cards", b, 200)
	path := webAPI + "billing/processor?view=cards&customer=" + person.ID
	raw := w.call(t, "GET", path, nil, 200)
	cards := read[core.ProcessorPage](t, raw).Cards
	if len(cards) != 2 || cards[1].Last4 != "1234" || cards[1].Authorization != "" || strings.Contains(string(raw), "pm_") || strings.Contains(string(raw), "cus_") {
		t.Fatal("unsafe or incomplete profile")
	}
	grant := finance.CardPermission{Change: save(person), Choice: cards[1].Choice, Action: "authorize", Confirm: true}
	id := read[core.Saved](t, w.call(t, "POST", permissionPath, grant, 200)).ID
	if id == "" || read[core.Saved](t, w.call(t, "POST", permissionPath, grant, 200)).ID != id {
		t.Fatal("grant replay changed the permission")
	}
	cards = read[core.ProcessorPage](t, w.call(t, "GET", path, nil, 200)).Cards
	if cards[0].Authorization != "" || cards[1].Authorization != id {
		t.Fatal("permission applied to the wrong card")
	}
	return cardFixture{db, p, w, d, desk, person, grant, id}
}
func (f cardFixture) booking() rides.CreateRide {
	b := guestBooking(f.driver.id)
	b.Booking.CustomerID = f.person.ID
	b.Booking.Guest.Phone = "7805550100"
	b.Booking.Payment = "Credit"
	b.Booking.CardAuthorization = f.auth
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1750}
	return b
}
func (f cardFixture) close(t *testing.T) finance.ChargeCard {
	t.Helper()
	id := f.web.book(t, f.booking())
	if f.web.details(t, id).Booking.CardAuthorization != f.auth {
		t.Fatal("lost selection")
	}
	payload := f.driver.call(t, "GET", workPath, nil, 200)
	if strings.Contains(string(payload), f.auth) || strings.Contains(string(payload), "mastercard") || !strings.Contains(string(payload), `"payment":"External"`) {
		t.Fatal("unexpected driver handoff")
	}
	version := f.driver.progress(t, id, 1)
	f.web.call(t, "POST", dispatchPath+"/"+id+"/close", rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version)}, Confirm: true}, 200)
	r := f.web.ledger(t).Entries[0]
	if r.ID != id || !r.Credit || r.CardAuthorization != f.auth || r.CardLabel != "mastercard •••• 1234" || r.Charges.Total != 1750 || r.SettledAt != nil {
		t.Fatal("credit booking was not bound to the final fare")
	}
	if entry := f.desk.ledger(t).Entries[0]; entry.CardAuthorization != "" || entry.CardLabel != "" {
		t.Fatal("restricted operator received billing card data")
	}
	return finance.ChargeCard{CheckoutRequest: finance.CheckoutRequest{Change: save(r.Saved), Amount: r.Charges.Total, Confirm: true}, Authorization: f.auth}
}

func TestSavedCardsRepeatTripAndConcurrentConfirmation(t *testing.T) {
	f := setupCards(t)
	for trip := 1; trip <= 2; trip++ {
		b := f.close(t)
		if int(f.provider.confirmed.Load()) != trip-1 || int(f.provider.prepared.Load()) != trip-1 {
			t.Fatal("booking or closing attempted a payment")
		}
		incorrect := b
		incorrect.Amount++
		f.web.call(t, "POST", chargePath, incorrect, 409)
		incorrect = b
		incorrect.Confirm = false
		f.web.call(t, "POST", chargePath, incorrect, 422)
		incorrect = b
		incorrect.Live = true
		f.web.call(t, "POST", chargePath, incorrect, 422)
		incorrect = b
		incorrect.Authorization = f.person.ID
		f.web.call(t, "POST", chargePath, incorrect, 409)
		f.desk.call(t, "POST", chargePath, b, 403)
		f.driver.call(t, "POST", chargePath, b, 403)
		var wg sync.WaitGroup
		var winners atomic.Int32
		for range 6 {
			req := b
			req.Request = create().Request
			wg.Go(func() {
				code, _, err := f.web.request("POST", chargePath, req)
				if err != nil || code != 200 && code != 409 {
					t.Errorf("charge response %d, %v", code, err)
				}
				if code == 200 {
					winners.Add(1)
					status, data, err := f.web.request("POST", chargePath, req)
					if err != nil || status != 200 || !strings.Contains(string(data), `"state":"paid"`) {
						t.Error("replay did not preserve the paid result")
					}
				}
			})
		}
		wg.Wait()
		if winners.Load() != 1 || int(f.provider.confirmed.Load()) != trip || int(f.provider.prepared.Load()) != trip {
			t.Fatal("expected exactly one payment per trip")
		}
		f.web.call(t, "POST", checkoutPath, b.CheckoutRequest, 422)
		f.web.call(t, "POST", webAPI+"billing", finance.AccountingAction{Change: b.Change, Action: "settle", Reference: "simulated"}, 422)
		r := f.web.ledger(t).Entries[0]
		if r.CardState != "paid" || r.SettledAt != nil || r.PayoutAt != nil || r.Version != b.Version || r.Reference != "" {
			t.Fatal("sandbox changed financial records or lost the result")
		}
	}
	if f.provider.created != 1 || len(f.provider.operations) != 1 {
		t.Fatal("card was collected again")
	}
}

func TestSavedCardsOwnershipConsentAndRevocation(t *testing.T) {
	f := setupCards(t)
	b := f.booking()
	b.Booking.CardAuthorization = ""
	f.web.call(t, "POST", dispatchPath, b, 422)
	b = f.booking()
	b.Booking.Payment = "Cash"
	f.web.call(t, "POST", dispatchPath, b, 422)
	b = f.booking()
	b.Booking.CustomerID = ""
	f.web.call(t, "POST", dispatchPath, b, 422)
	b = f.booking()
	f.desk.call(t, "POST", dispatchPath, b, 403)
	f.provider.expired = true
	f.web.call(t, "POST", dispatchPath, b, 422)
	f.provider.expired = false
	f.provider.detached = true
	f.web.call(t, "POST", dispatchPath, b, 422)
	f.provider.detached = false
	other := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Passenger", LastName: "P1", Phone: "7805550111"}}}
	b.Booking.CustomerID = read[core.Saved](t, f.web.call(t, "PUT", webAPI+"directory", other, 200)).ID
	b.Booking.Guest.Phone = other.Data.Phone
	f.web.call(t, "POST", dispatchPath, b, 422)
	req := f.close(t)
	grant := f.grant
	grant.Action = "revoke"
	grant.Previous = f.auth
	grant.Request = create().Request
	f.desk.call(t, "POST", permissionPath, grant, 403)
	grant.Confirm = false
	f.web.call(t, "POST", permissionPath, grant, 422)
	grant.Confirm = true
	f.web.call(t, "POST", permissionPath, grant, 200)
	f.web.call(t, "POST", dispatchPath, f.booking(), 422)
	f.web.call(t, "POST", chargePath, req, 409)
	stale := f.grant
	stale.Request = create().Request
	f.web.call(t, "POST", permissionPath, stale, 409)
	stale.Previous = f.auth
	newID := read[core.Saved](t, f.web.call(t, "POST", permissionPath, stale, 200)).ID
	if newID == f.auth {
		t.Fatal("reused expired permission")
	}
	f.web.call(t, "POST", chargePath, req, 409)
	if f.provider.prepared.Load() != 0 {
		t.Fatal("invalid request reached payment preparation")
	}
}

func TestSavedCardsUncertainAndDeclined(t *testing.T) {
	f := setupCards(t)
	for i, result := range []string{"timeout", "declined", "authentication_required"} {
		f.provider.result = result
		b := f.close(t)
		out := read[finance.CardResult](t, f.web.call(t, "POST", chargePath, b, 200))
		status := finance.VerifyCheckout{ID: b.ID, Version: b.Version}
		f.desk.call(t, "POST", cardStatusPath, status, 403)
		if result == "timeout" {
			if out.State != "pending" {
				t.Fatal("ambiguous charge was treated as safe to repeat")
			}
			f.web.call(t, "POST", checkoutPath, finance.CheckoutRequest{Change: core.Change{Request: create().Request, ID: b.ID, Version: b.Version}, Amount: b.Amount, Confirm: true}, 422)
			retry := b
			retry.Request = create().Request
			f.web.call(t, "POST", chargePath, retry, 409)
			f.web.call(t, "POST", cardStatusPath, status, 422)
			f.provider.result = "paid"
			out = read[finance.CardResult](t, f.web.call(t, "POST", cardStatusPath, status, 200))
			if out.State != "paid" {
				t.Fatal("lost authoritative payment result")
			}
		} else {
			if out.State != result {
				t.Fatal("lost decline status")
			}
			link := b.CheckoutRequest
			link.Request = create().Request
			f.web.call(t, "POST", checkoutPath, link, 200)
			b.Request = create().Request
			f.web.call(t, "POST", chargePath, b, 422)
		}
		if count := int(f.provider.confirmed.Load()); count != i+1 {
			t.Errorf("unexpected confirms %d", count)
		}
	}
}
func TestSavedCardsRecheckBeforeConfirm(t *testing.T) {
	f := setupCards(t)
	req := f.close(t)
	f.provider.beforeConfirm = func() {
		revoke := f.grant
		revoke.Action = "revoke"
		revoke.Previous = f.auth
		revoke.Request = create().Request
		f.web.call(t, "POST", permissionPath, revoke, 200)
	}
	f.web.call(t, "POST", chargePath, req, 409)
	if f.provider.confirmed.Load() != 0 || f.web.ledger(t).Entries[0].CardState != "failed" {
		t.Fatal("revoked card reached confirmation")
	}
}
