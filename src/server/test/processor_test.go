package server_test

import (
	"context"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"testing"
)

type cardProvider struct {
	testProcessor
	created, reads int
	operations     map[string]string
}

func (p *cardProvider) NewCustomer(_ context.Context, _ string) (string, error) {
	p.created++
	return "cus_sample", nil
}
func (p *cardProvider) CardSession(_ context.Context, customer, operation, action, returnURL string) (string, error) {
	if customer != "cus_sample" {
		return "", core.ErrCheckoutRefused
	}
	p.operations[operation] = action
	return "https://checkout.stripe.com/example", nil
}
func (p *cardProvider) Inspect(_ context.Context, view, customer, cursor string) (core.ProcessorPage, error) {
	p.reads++
	return core.ProcessorPage{Enabled: true, Live: p.live, Linked: customer == "cus_sample"}, nil
}
func TestMaskedCardsAndBankingAccess(t *testing.T) {
	db := testDatabase(t)
	fake := &cardProvider{operations: map[string]string{}}
	provider := core.Providers{Payment: fake, ReturnURL: "https://example.test"}
	web, desk := account(t, db, "dispatch", provider), account(t, db, "desk", provider)
	path := webAPI + "billing/processor?view="
	for _, view := range []string{"banking", "disputes", "cards"} {
		desk.call(t, "GET", path+view, nil, 403)
	}
	cfg := web.settings(t)
	cfg.Bank = &core.BankProfile{Institution: "Bank 12345", Contact: "demo@example.test", Last4: "1234"}
	web.call(t, "PUT", webAPI+"settings", fleet.UpdateSettings{Request: create().Request, Settings: cfg}, 422)
	cfg.Bank.Institution = "Test Bank"
	web.configure(t, cfg)
	if desk.settings(t).Bank != nil || web.settings(t).Bank.Last4 != "1234" {
		t.Fatal("bank profile access")
	}
	c := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Sample", LastName: "Guest", Phone: "7805550101"}}}
	saved := read[core.Saved](t, web.call(t, "PUT", webAPI+"directory", c, 200))
	customer := path + "cards&customer=" + saved.ID
	if first := read[core.ProcessorPage](t, web.call(t, "GET", customer, nil, 200)); !first.Enabled || first.Linked || fake.reads != 0 {
		t.Fatal("unlinked customer")
	}
	endpoint := webAPI + "billing/cards"
	b := finance.CardRequest{Change: save(saved), Action: "add"}
	web.call(t, "POST", endpoint, b, 422)
	desk.call(t, "POST", endpoint, b, 422)
	b.Consent = true
	b.Action = "manage"
	desk.call(t, "POST", endpoint, b, 403)
	b.Action = "add"
	b.Live = true
	web.call(t, "POST", endpoint, b, 422)
	b.Live = false
	if fake.created != 0 || len(fake.operations) != 0 {
		t.Fatal("premature external effect")
	}
	web.call(t, "POST", endpoint, b, 200)
	web.call(t, "POST", endpoint, b, 200)
	if len(fake.operations) != 1 || fake.created != 1 || fake.calls != 0 {
		t.Fatal("duplicate profile or unexpected charge")
	}
	if page := read[core.ProcessorPage](t, web.call(t, "GET", customer, nil, 200)); !page.Linked || fake.reads != 1 {
		t.Fatal("missing linked profile")
	}
	if page := read[core.ProcessorPage](t, desk.call(t, "GET", customer, nil, 200)); !page.Enabled || page.Linked || len(page.Cards) != 0 || fake.reads != 1 {
		t.Fatal("add-only flow read the saved cards")
	}
	desk.call(t, "GET", customer+"&cursor=test", nil, 403)
	b.Request = create().Request
	desk.call(t, "POST", endpoint, b, 200)
	desk.call(t, "POST", endpoint, b, 200)
	if len(fake.operations) != 2 || fake.created != 1 || fake.calls != 0 {
		t.Fatal("dispatcher setup did not use exactly one add session")
	}
	b.Action = "manage"
	b.Request = create().Request
	web.call(t, "POST", endpoint, b, 200)
	if len(fake.operations) != 3 || fake.created != 1 {
		t.Fatal("wrong operation")
	}
	c.Change = save(saved)
	c.Data.Status = "suspended"
	web.call(t, "PUT", webAPI+"directory", c, 200)
	web.call(t, "POST", endpoint, b, 409)
}
