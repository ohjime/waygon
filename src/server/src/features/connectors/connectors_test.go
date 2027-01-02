package connectors

import (
	"bytes"
	"encoding/json"
	"fmt"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/stripe/stripe-go/v87/webhook"
	"golang.org/x/oauth2"
	"io"
	"net/http"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type fakeTransport func(*http.Request) (*http.Response, error)

func (f fakeTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func mockHTTP(t *testing.T, verify func(*http.Request, []byte) (int, string)) {
	t.Helper()
	old := httpClient
	t.Cleanup(func() { httpClient = old })
	httpClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "POST" || r.URL.Scheme != "https" || r.URL.RawQuery != "" || r.Header.Get("Authorization") == "" {
			t.Fatal("invalid request")
		}
		data, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		code, reply := verify(r, data)
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(reply)), Header: http.Header{"Retry-After": {"180"}}}, nil
	})}
}
func TestProviderSelectionIsExplicit(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, v any) {
		b, _ := json.Marshal(v)
		if err := os.WriteFile(filepath.Join(dir, name+".json"), b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("sendgrid", sendGrid{Key: "SG." + strings.Repeat("x", 24), From: "sender@example.test"})
	write("resend", resend{Key: "re_" + strings.Repeat("x", 24), From: "sender@example.test"})
	write("smtp", smtpRelay{Host: "relay.example.test", Port: "587", Username: "test", Password: "example", From: "sender@example.test"})
	write("twilio", twilio{Account: "AC" + strings.Repeat("1", 32), Key: "SK" + strings.Repeat("2", 32), Secret: strings.Repeat("3", 20)})
	write("maps", map[string]string{"browserKey": strings.Repeat("d", 35)})
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	s := settings(nil)
	s.root = root
	load := func() core.Providers { return s.providers("https://example.test") }
	p := load()
	if p.Email != nil || p.SMS != nil || p.MapsBrowserKey != "" || !p.Status.Email.Configured || p.Status.SMS.Configured || !p.Status.SMS.Credential {
		t.Fatal("unsafe default or status")
	}
	write("activation", activation{Email: "smtp", Maps: "google"})
	p = load()
	if _, ok := p.Email.(smtpRelay); !ok || p.MapsBrowserKey == "" {
		t.Fatal("SMTP selection failed")
	}
	write("activation", activation{Email: "sendgrid"})
	if _, ok := load().Email.(sendGrid); !ok {
		t.Fatal("SendGrid selection failed")
	}
	write("activation", activation{Email: "resend"})
	if _, ok := load().Email.(resend); !ok {
		t.Fatal("Resend selection failed")
	}
	write("activation", map[string]any{"email": "sendgrid", "typo": true})
	if load().Email != nil {
		t.Fatal("invalid activation")
	}
	write("activation", activation{Email: "sendgrid"})
	if err := os.Chmod(filepath.Join(dir, "sendgrid.json"), 0644); err != nil {
		t.Fatal(err)
	}
	if load().Email != nil {
		t.Fatal("publicly readable credential")
	}
}
func TestProviderHandoffs(t *testing.T) {
	m := core.Letter{DeliveryID: "entry-071", To: "guest@example.test", Subject: "Booking", Text: "A sample"}
	grid := sendGrid{Key: "SG." + strings.Repeat("s", 30), From: "sender@example.test"}
	sms := twilio{Account: "AC" + strings.Repeat("0", 32), Key: "SK" + strings.Repeat("1", 32), Secret: strings.Repeat("x", 24), From: "+17805550123"}
	push := fcm{project: "synthetic", tokens: oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "test"})}
	mockHTTP(t, func(req *http.Request, data []byte) (int, string) {
		switch req.URL.Host {
		case "api.resend.com":
			var parsed struct {
				To                  []string
				Text, Subject, From string
			}
			if req.URL.Path != "/emails" || req.Header.Get("Idempotency-Key") != "waygon/entry-071" || json.Unmarshal(data, &parsed) != nil ||
				len(parsed.To) != 1 || parsed.To[0] != m.To || parsed.From != grid.From || parsed.Subject != m.Subject || parsed.Text != m.Text {
				t.Fatal("secondary HTTPS mail handoff")
			}
			return 200, `{"id":"sample"}`
		case "api.sendgrid.com":
			if req.URL.Path != "/v3/mail/send" || !bytes.Contains(data, []byte(m.To)) || !bytes.Contains(data, []byte(m.Text)) {
				t.Fatal("mail handoff")
			}
			return 202, ""
		case "api.twilio.com":
			form, _ := url.ParseQuery(string(data))
			if !strings.HasSuffix(req.URL.Path, "/Messages.json") || form.Get("Body") != m.Text || form.Get("To") != "+17805550100" {
				t.Fatal("SMS handoff")
			}
			return 429, ""
		case "fcm.googleapis.com":
			if req.URL.Path != "/v1/projects/synthetic/messages:send" || !bytes.Contains(data, []byte(`"waygon":"refresh"`)) || bytes.Contains(data, []byte(m.To)) {
				t.Fatal("push handoff")
			}
			return 404, `{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}`
		default:
			t.Fatal("unexpected external endpoint")
		}
		return 500, ""
	})
	ctx := t.Context()
	alt := resend{Key: "re_" + strings.Repeat("x", 25), From: grid.From}
	if alt.SendMail(ctx, m).State != core.Accepted {
		t.Fatal("Resend status")
	}
	if grid.SendMail(ctx, m).State != core.Accepted {
		t.Fatal("mail status")
	}
	if r := sms.SendSMS(ctx, "+17805550100", m.Text); r.State != core.Busy || r.RetryAfter != 180*time.Second {
		t.Fatal("retry after")
	}
	if push.Wake(ctx, "synthetic-token").State != core.Gone {
		t.Fatal("stale token")
	}
	var out bytes.Buffer
	if writeMail(&out, grid.From, m) != nil || !strings.Contains(out.String(), "Subject: Booking") {
		t.Fatal("SMTP formatting")
	}
	m.Subject += "\r\nBCC: another@example.test"
	if grid.SendMail(ctx, m).State != core.Rejected || alt.SendMail(ctx, m).State != core.Rejected {
		t.Fatal("accepted an unsafe header")
	}
	if result(503, nil).State != core.Unknown {
		t.Fatal("ambiguous handoff")
	}
}
func TestSignedCheckout(t *testing.T) {
	processor := stripe{Key: "rk_test_" + strings.Repeat("x", 22), SigningSecret: "whsec_" + strings.Repeat("x", 24)}
	mockHTTP(t, func(r *http.Request, data []byte) (int, string) {
		fields, _ := url.ParseQuery(string(data))
		if r.Header.Get("Stripe-Version") != "2026-12-16.endive" || fields.Get("allowed_payment_method_types[0]") != "card" || fields.Has("payment_method_types[0]") {
			t.Fatal("wrong Stripe checkout API contract")
		}
		if r.URL.Host != "api.stripe.com" || r.URL.Path != "/v1/checkout/sessions" || fields.Get("line_items[0][price_data][unit_amount]") != "1500" || r.Header.Get("Idempotency-Key") != "waygon-order" || fields.Get("client_reference_id") != "order" {
			t.Fatal("wrong charge")
		}
		return 200, fmt.Sprintf(`{"id":"session","url":"https://checkout.stripe.com/demo","amount_total":1500,"currency":"cad","client_reference_id":"order","expires_at":%d}`, time.Now().Unix()+60)
	})
	page, err := processor.Start(t.Context(), core.CheckoutOrder{ID: "order", Amount: 1500, ReturnURL: "https://example.test/"})
	if err != nil || page.Session != "session" {
		t.Fatal("hosted test page")
	}
	raw := []byte(`{"type":"checkout.session.completed","livemode":false,"data":{"object":{"object":"checkout.session","id":"session","payment_intent":"reference","payment_status":"paid","currency":"cad","amount_total":1500,"client_reference_id":"order"}}}`)
	signature := webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: raw, Secret: processor.SigningSecret}).Header
	e, err := processor.ReadEvent(raw, signature)
	if err != nil || !e.Paid || e.Live || e.Amount != 1500 || e.Reference != "reference" {
		t.Fatal("signed completion")
	}
	if _, err = processor.ReadEvent(append(raw, ' '), signature); err == nil {
		t.Fatal("must verify original payload")
	}
}

func TestSMTPFailuresAroundDataTerminator(t *testing.T) {
	for _, step := range []struct {
		err  error
		sent bool
		want string
	}{
		{io.ErrUnexpectedEOF, false, core.Busy},
		{io.ErrUnexpectedEOF, true, core.Unknown},
		{&textproto.Error{Code: 451}, true, core.Busy},
		{&textproto.Error{Code: 550}, true, core.Rejected},
		{&textproto.Error{Code: 530}, false, core.Rejected},
	} {
		if got := smtpFailure(step.err, step.sent); got.State != step.want {
			t.Fatalf("sent %v, failure %v: %s", step.sent, step.err, got.State)
		}
	}
	var msg bytes.Buffer
	if err := writeMail(&msg, "notify@example.test", core.Letter{To: "demo@example.test", Subject: "A test ✓", Text: "Ü\n.\nDone"}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(msg.String(), "=C3=9C\r\n.\r\nDone") || strings.Contains(msg.String(), "✓") {
		t.Fatal("expected encoded headers and message")
	}
}
