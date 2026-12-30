package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	stripeapi "github.com/stripe/stripe-go/v87"
	"github.com/stripe/stripe-go/v87/webhook"
)

type stripe struct {
	Key           string `json:"key"`
	SigningSecret string `json:"signingSecret"`
}

func (s stripe) Live() bool { return strings.HasPrefix(s.Key, "rk_live_") }
func (s stripe) ready() bool {
	return (s.Live() || strings.HasPrefix(s.Key, "rk_test_")) && len(s.Key) > 20 && strings.HasPrefix(s.SigningSecret, "whsec_") && len(s.SigningSecret) > 20
}

var invalidCheckout = errors.New("could not verify checkout")

// Keep both hosted checkout flows on the API contract of the pinned Stripe SDK.
func (s stripe) postHeaders(key string) map[string]string {
	return map[string]string{
		"Authorization":   "Bearer " + s.Key,
		"Idempotency-Key": key,
		"Stripe-Version":  stripeapi.APIVersion,
	}
}

func (s stripe) Start(ctx context.Context, order core.CheckoutOrder) (core.HostedPage, error) {
	var page core.HostedPage
	if !s.ready() || order.Amount < 50 || order.Amount > 99999999 || order.ID == "" {
		return page, invalidCheckout
	}
	form := url.Values{
		"mode": {"payment"}, "allowed_payment_method_types[0]": {"card"},
		"line_items[0][price_data][currency]":           {"cad"},
		"line_items[0][price_data][unit_amount]":        {strconv.Itoa(order.Amount)},
		"line_items[0][price_data][product_data][name]": {"Transportation"},
		"line_items[0][quantity]":                       {"1"}, "client_reference_id": {order.ID},
		"success_url": {order.ReturnURL}, "cancel_url": {order.ReturnURL},
	}
	code, _, body := post(ctx, "https://api.stripe.com/v1/checkout/sessions", "application/x-www-form-urlencoded", strings.NewReader(form.Encode()),
		s.postHeaders("waygon-"+order.ID))
	switch code {
	case 400, 401, 402, 403, 404, 422:
		return page, core.ErrCheckoutRefused
	}
	if code != 200 {
		return page, invalidCheckout
	}
	var session struct {
		ID        string `json:"id"`
		URL       string `json:"url"`
		Expires   int64  `json:"expires_at"`
		Live      bool   `json:"livemode"`
		Amount    int    `json:"amount_total"`
		Currency  string `json:"currency"`
		Reference string `json:"client_reference_id"`
	}
	if json.Unmarshal(body, &session) != nil || session.ID == "" || session.Live != s.Live() || session.Amount != order.Amount || session.Currency != "cad" || session.Reference != order.ID || session.Expires <= time.Now().Unix() {
		return page, invalidCheckout
	}
	u, err := url.Parse(session.URL)
	if err != nil || u.Scheme != "https" || u.Host != "checkout.stripe.com" || u.User != nil {
		return page, invalidCheckout
	}
	return core.HostedPage{Session: session.ID, URL: session.URL, Expires: time.Unix(session.Expires, 0).UTC()}, nil
}

var sessionID = regexp.MustCompile(`^cs_(test|live)_[a-zA-Z0-9]{5,200}$`)

// Verify an existing Checkout Session when the event is delayed. Only
// a stored provider session ID may select the resource. No list or search.
func (s stripe) Lookup(ctx context.Context, id string) (core.PaymentEvent, error) {
	if !s.ready() || !sessionID.MatchString(id) {
		return core.PaymentEvent{}, invalidCheckout
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.stripe.com/v1/checkout/sessions/"+id, nil)
	if err != nil {
		return core.PaymentEvent{}, invalidCheckout
	}
	req.Header.Set("Authorization", "Bearer "+s.Key)
	req.Header.Set("Stripe-Version", stripeapi.APIVersion)
	res, err := httpClient.Do(req)
	if err != nil {
		return core.PaymentEvent{}, invalidCheckout
	}
	defer res.Body.Close()
	var data struct {
		ID       string `json:"id"`
		Kind     string `json:"object"`
		Ref      string `json:"client_reference_id"`
		Status   string `json:"status"`
		Payment  string `json:"payment_status"`
		Intent   string `json:"payment_intent"`
		Amount   int    `json:"amount_total"`
		Currency string `json:"currency"`
		Live     bool   `json:"livemode"`
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 128<<10)).Decode(&data) != nil || data.ID != id || data.Kind != "checkout.session" || data.Live != s.Live() || data.Ref == "" || data.Currency != "cad" {
		return core.PaymentEvent{}, invalidCheckout
	}
	return core.PaymentEvent{Order: data.Ref, Session: data.ID, Amount: data.Amount, Reference: data.Intent, Live: data.Live,
		Paid: data.Status == "complete" && data.Payment == "paid" && data.Intent != "", Expired: data.Status == "expired" && data.Payment == "unpaid"}, nil
}

// Validate the untouched bytes and timestamp using Stripe's library. Consume
// only fields needed to correlate an already created, fixed-amount order.
func (s stripe) ReadEvent(raw []byte, signature string) (core.PaymentEvent, error) {
	var e core.PaymentEvent
	if !s.ready() || webhook.ValidatePayload(raw, signature, s.SigningSecret) != nil {
		return e, invalidCheckout
	}
	var data struct {
		Type string `json:"type"`
		Live bool   `json:"livemode"`
		Data struct {
			Object struct {
				Kind     string `json:"object"`
				ID       string `json:"id"`
				Live     bool   `json:"livemode"`
				Ref      string `json:"client_reference_id"`
				Intent   string `json:"payment_intent"`
				Status   string `json:"payment_status"`
				Currency string `json:"currency"`
				Amount   int    `json:"amount_total"`
			} `json:"object"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &data) != nil || data.Live != s.Live() {
		return e, invalidCheckout
	}
	if data.Type != "checkout.session.completed" && data.Type != "checkout.session.expired" {
		return e, nil
	}
	obj := data.Data.Object
	if obj.Ref == "" || obj.Kind != "checkout.session" || obj.Currency != "cad" {
		return e, nil
	}
	if obj.ID == "" || obj.Live != s.Live() {
		return e, invalidCheckout
	}
	return core.PaymentEvent{Order: obj.Ref, Session: obj.ID, Amount: obj.Amount, Reference: obj.Intent, Live: obj.Live,
		Paid:    data.Type == "checkout.session.completed" && obj.Status == "paid" && obj.Intent != "",
		Expired: data.Type == "checkout.session.expired" && obj.Status == "unpaid"}, nil
}
