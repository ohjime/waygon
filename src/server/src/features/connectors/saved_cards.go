package connectors

import (
	"context"
	"encoding/json"
	"net/url"
	"regexp"
	"strconv"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

var intentPattern = regexp.MustCompile(`^pi_[A-Za-z0-9]{3,128}$`)

// Decode only fields used to match our order. Never expose the client secret,
// billing details, decline text or processor identifiers to Dispatch.
type cardIntent struct {
	Object, ID, Customer, Currency, Status string
	Method                                 string `json:"payment_method"`
	Amount                                 int
	Received                               int   `json:"amount_received"`
	Live                                   *bool `json:"livemode"`
	Metadata                               struct {
		Order string `json:"waygon_order"`
	}
	LastError struct{ Code string } `json:"last_payment_error"`
}

func (s stripe) validCardOrder(o core.CardOrder) bool {
	// Saved-card payments are available only in the Royal Wagon test flow.
	return s.ready() && !s.Live() && o.ID != "" && customerPattern.MatchString(o.Customer) &&
		o.Amount >= 50 && o.Amount <= 99999999 && len(o.Choice) == 64
}

func (p cardIntent) matches(o core.CardOrder) bool {
	return p.Object == "payment_intent" && intentPattern.MatchString(p.ID) &&
		(o.Intent == "" || p.ID == o.Intent) && p.Live != nil && !*p.Live &&
		p.Customer == o.Customer && p.Amount == o.Amount && p.Currency == "cad" && p.Metadata.Order == o.ID &&
		(methodPattern.MatchString(p.Method) && core.CardChoice(o.Customer, p.Method) == o.Choice ||
			p.Method == "" && (p.Status == "requires_payment_method" || p.Status == "canceled"))
}

func (s stripe) PrepareCard(ctx context.Context, o core.CardOrder, method string) (string, error) {
	if !s.validCardOrder(o) || o.Intent != "" || !methodPattern.MatchString(method) || core.CardChoice(o.Customer, method) != o.Choice {
		return "", invalidCheckout
	}
	var p cardIntent
	err := s.create(ctx, "payment_intents", "waygon-card-create-"+o.ID, url.Values{
		"customer": {o.Customer}, "payment_method": {method}, "amount": {strconv.Itoa(o.Amount)},
		"currency": {"cad"}, "confirm": {"false"}, "allowed_payment_method_types[0]": {"card"},
		"metadata[waygon_order]": {o.ID},
	}, &p)
	if err != nil {
		return "", err
	}
	if !p.matches(o) || p.Status != "requires_confirmation" || p.Received != 0 {
		return "", invalidCheckout
	}
	return p.ID, nil
}

func (p cardIntent) result(o core.CardOrder) (string, error) {
	if o.Intent == "" || !p.matches(o) {
		return "", invalidCheckout
	}
	if p.Status == "succeeded" && p.Received == o.Amount {
		return "paid", nil
	}
	if p.Received != 0 {
		return "", invalidCheckout
	}
	switch p.Status {
	case "requires_payment_method", "canceled":
		if p.LastError.Code == "authentication_required" {
			return "authentication_required", nil
		}
		return "declined", nil
	case "processing", "requires_action", "requires_confirmation", "requires_capture":
		// Do not encourage a fallback while this intent could still collect.
		return "pending", nil
	}
	return "", invalidCheckout
}

func (s stripe) ConfirmCard(ctx context.Context, o core.CardOrder) (string, error) {
	if !s.validCardOrder(o) || !intentPattern.MatchString(o.Intent) {
		return "", invalidCheckout
	}
	form := url.Values{"off_session": {"true"}, "error_on_requires_action": {"true"}}
	code, _, body := post(ctx, "https://api.stripe.com/v1/payment_intents/"+o.Intent+"/confirm",
		"application/x-www-form-urlencoded", strings.NewReader(form.Encode()), s.postHeaders("waygon-card-confirm-"+o.ID))
	var p cardIntent
	if code == 200 && json.Unmarshal(body, &p) == nil {
		return p.result(o)
	}
	// A payment error can include a partially populated intent. Use the
	// canonical resource, even on a decline or an ambiguous connection loss.
	return s.CheckCard(ctx, o)
}

func (s stripe) CheckCard(ctx context.Context, o core.CardOrder) (string, error) {
	if !s.validCardOrder(o) || !intentPattern.MatchString(o.Intent) {
		return "", invalidCheckout
	}
	var p cardIntent
	if s.read(ctx, "payment_intents/"+o.Intent, &p) != nil {
		return "", invalidCheckout
	}
	return p.result(o)
}
