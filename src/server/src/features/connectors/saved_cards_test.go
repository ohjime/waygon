package connectors

import (
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
	stripeapi "github.com/stripe/stripe-go/v87"
)

func TestSavedCardIntentContract(t *testing.T) {
	s := stripe{Key: "rk_test_" + strings.Repeat("x", 24), SigningSecret: "whsec_" + strings.Repeat("x", 24)}
	o := core.CardOrder{ID: "example", Customer: "cus_example", Amount: 1725, Choice: core.CardChoice("cus_example", "pm_example")}
	const base = `{"id":"pi_example","object":"payment_intent","customer":"cus_example","payment_method":"pm_example","amount":1725,"currency":"cad","livemode":false,"metadata":{"waygon_order":"example"},`
	const paid = base + `"amount_received":1725,"status":"succeeded"}`
	const prepared = base + `"amount_received":0,"status":"requires_confirmation"}`
	var fail bool
	lookup := paid
	requests := 0
	old := httpClient
	t.Cleanup(func() { httpClient = old })
	httpClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		requests++
		if r.URL.Scheme != "https" || r.URL.Host != "api.stripe.com" || r.Header.Get("Stripe-Version") != stripeapi.APIVersion || r.Header.Get("Authorization") == "" {
			t.Fatal("incorrect connection")
		}
		status, body := 200, lookup
		if r.Method == "POST" {
			raw, err := io.ReadAll(r.Body)
			if err != nil {
				t.Fatal(err)
			}
			form, err := url.ParseQuery(string(raw))
			if err != nil {
				t.Fatal(err)
			}
			key := r.Header.Get("Idempotency-Key")
			switch r.URL.Path {
			case "/v1/payment_intents":
				if key != "waygon-card-create-example" || len(form) != 7 || form.Get("customer") != o.Customer || form.Get("payment_method") != "pm_example" || form.Get("amount") != "1725" || form.Get("currency") != "cad" || form.Get("metadata[waygon_order]") != o.ID || form.Get("confirm") != "false" || form.Get("allowed_payment_method_types[0]") != "card" {
					t.Fatal("unexpected preparation")
				}
				body = prepared
			case "/v1/payment_intents/pi_example/confirm":
				if key != "waygon-card-confirm-example" || len(form) != 2 || form.Get("off_session") != "true" || form.Get("error_on_requires_action") != "true" {
					t.Fatal("unsafe confirmation")
				}
				body = paid
				if fail {
					status, body = 402, `{"error":{"message":"private"}}`
				}
			default:
				t.Fatal("unexpected endpoint")
			}
		} else if r.Method != "GET" || r.URL.Path != "/v1/payment_intents/pi_example" {
			t.Fatal("unexpected lookup")
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	if _, err := s.PrepareCard(t.Context(), o, "pm_wrong"); err == nil || requests != 0 {
		t.Fatal("unmatched method")
	}
	intent, err := s.PrepareCard(t.Context(), o, "pm_example")
	if err != nil || intent != "pi_example" {
		t.Fatal("failed to prepare")
	}
	o.Intent = intent
	if state, err := s.ConfirmCard(t.Context(), o); err != nil || state != "paid" {
		t.Fatal("payment was not confirmed")
	}
	for _, pair := range [][2]string{{"pi_example", "pi_other"}, {"pm_example", "pm_other"}, {"cus_example", "cus_other"}, {"1725", "1740"}, {"cad", "usd"}, {"false", "true"}, {`"amount_received":1725`, `"amount_received":17`}, {`"waygon_order":"example"`, `"waygon_order":"other"`}, {`"livemode":false,`, ""}} {
		lookup = strings.Replace(paid, pair[0], pair[1], 1)
		if _, err = s.CheckCard(t.Context(), o); err == nil {
			t.Fatal("accepted mismatched provider result", pair[0])
		}
	}
	fail = true
	lookup = base + `"status":"requires_payment_method","last_payment_error":{"code":"authentication_required"}}`
	if state, err := s.ConfirmCard(t.Context(), o); err != nil || state != "authentication_required" {
		t.Fatal("authentication was lost")
	}
	lookup = base + `"status":"processing"}`
	if state, err := s.CheckCard(t.Context(), o); err != nil || state != "pending" {
		t.Fatal("uncertain payment")
	}
	count := requests
	s.Key = "rk_live_" + strings.Repeat("x", 24)
	if _, err := s.ConfirmCard(t.Context(), o); err == nil || requests != count {
		t.Fatal("sandbox charge attempted in live mode")
	}
	o.Intent = ""
	if _, err := s.PrepareCard(t.Context(), o, "pm_example"); err == nil || requests != count {
		t.Fatal("live intent prepared")
	}
}
