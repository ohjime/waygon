package connectors

import (
	"encoding/json"
	"github.com/ohjime/waygon/src/server/src/core"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestStripeProcessorViews(t *testing.T) {
	s := stripe{Key: "rk_test_" + strings.Repeat("x", 24), SigningSecret: "whsec_" + strings.Repeat("x", 24)}
	old := httpClient
	t.Cleanup(func() { httpClient = old })
	mismatch := false
	httpClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.stripe.com" || r.URL.Scheme != "https" || r.Header.Get("Authorization") == "" || r.Method != "GET" {
			t.Fatal("expected authenticated read")
		}
		var body string
		switch r.URL.Path {
		case "/v1/account":
			body = `{"object":"account","charges_enabled":true,"details_submitted":true,"payouts_enabled":false,"requirements":{"currently_due":["company.address.city"],"pending_verification":["document"],"disabled_reason":"requirements.past_due"}}`
		case "/v1/payouts":
			body = `{"object":"list","data":[{"object":"payout","id":"po_sample","created":12345,"arrival_date":30000,"amount":1001,"currency":"cad","status":"paid","livemode":false}]}`
		case "/v1/disputes":
			if r.URL.Query().Get("starting_after") != "dp_old" {
				t.Fatal("missing cursor")
			}
			body = `{"object":"list","has_more":true,"data":[{"object":"dispute","id":"dp_sample","created":13912,"currency":"cad","amount":1245,"reason":"duplicate","payment_intent":"pi_private","status":"needs_response","evidence_details":{"due_by":39231},"livemode":false}]}`
		case "/v1/customers/cus_abc/payment_methods":
			if r.URL.Query().Get("type") != "card" {
				t.Fatal("not restricted to cards")
			}
			body = `{"object":"list","data":[{"object":"payment_method","id":"pm_example","customer":"cus_abc","livemode":false,"card":{"brand":"visa","last4":"1234","exp_month":5,"exp_year":2030,"funding":"credit","fingerprint":"must_not_leak"}}]}`
		default:
			t.Fatal("unexpected endpoint")
		}
		if mismatch {
			body = strings.Replace(body, `"livemode":false`, `"livemode":true`, 1)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	a, err := s.Inspect(t.Context(), "banking", "", "")
	if err != nil || a.Bank == nil || !a.Bank.Charges || a.Bank.Payouts || a.Bank.Due != 1 || a.Bank.Pending != 1 || len(a.Items) != 1 || a.Items[0].Due.Unix() != 30000 {
		t.Fatal("bank status or payouts missing")
	}
	d, err := s.Inspect(t.Context(), "disputes", "", "dp_old")
	if err != nil || d.Next != "dp_sample" || d.Items[0].Payment != "pi_private" || d.Items[0].Due.Unix() != 39231 {
		t.Fatal("lost dispute fields")
	}
	c, err := s.Inspect(t.Context(), "cards", "cus_abc", "")
	if err != nil || !c.Linked || len(c.Cards) != 1 || c.Cards[0].Last4 != "1234" {
		t.Fatal("card missing")
	}
	wire, _ := json.Marshal([]core.ProcessorPage{c, d})
	for _, private := range []string{"must_not_leak", "cus_abc", "pi_private", "pm_example"} {
		if strings.Contains(string(wire), private) {
			t.Fatal("unnecessary processor data leaked")
		}
	}
	mismatch = true
	if _, err = s.Inspect(t.Context(), "cards", "cus_abc", ""); err == nil {
		t.Fatal("accepted live data in test mode")
	}
}

func TestStripeSetupDoesNotCharge(t *testing.T) {
	s := stripe{Key: "rk_test_" + strings.Repeat("x", 24), SigningSecret: "whsec_" + strings.Repeat("x", 24)}
	wrongHost := false
	mockHTTP(t, func(r *http.Request, body []byte) (int, string) {
		form, err := url.ParseQuery(string(body))
		if err != nil || r.Header.Get("Idempotency-Key") == "" || form.Has("amount") || form.Has("payment_intent_data") {
			t.Fatal("unexpected setup request")
		}
		switch r.URL.Path {
		case "/v1/customers":
			if len(form) != 1 || form.Get("metadata[waygon_profile]") != "test-id" {
				t.Fatal("unexpected profile metadata")
			}
			return 200, `{"object":"customer","id":"cus_abc","livemode":false}`
		case "/v1/checkout/sessions":
			if form.Get("customer") != "cus_abc" || form.Get("mode") != "setup" || form.Get("allowed_payment_method_types[0]") != "card" || form.Has("payment_method_types[0]") || r.Header.Get("Stripe-Version") != "2026-12-16.endive" {
				t.Fatal("expected setup only")
			}
			if wrongHost {
				return 200, `{"object":"checkout.session","customer":"cus_abc","mode":"setup","url":"https://checkout.stripe.com.example.test/"}`
			}
			return 200, `{"object":"checkout.session","customer":"cus_abc","mode":"setup","url":"https://checkout.stripe.com/sample","livemode":false}`
		case "/v1/billing_portal/sessions":
			if form.Get("flow_data[type]") != "payment_method_update" {
				t.Fatal("wrong portal flow")
			}
			return 200, `{"object":"billing_portal.session","customer":"cus_abc","url":"https://billing.stripe.com/sample","livemode":false}`
		}
		t.Fatal("unexpected request")
		return 400, ""
	})
	id, err := s.NewCustomer(t.Context(), "test-id")
	if id != "cus_abc" || err != nil {
		t.Fatal("missing profile")
	}
	for _, op := range []string{"add", "manage"} {
		if _, err = s.CardSession(t.Context(), id, "id-"+op, op, "https://example.test"); err != nil {
			t.Fatal("card setup failed")
		}
	}
	wrongHost = true
	if _, err = s.CardSession(t.Context(), id, "bad", "add", "https://example.test"); err == nil {
		t.Fatal("accepted untrusted host")
	}
}
