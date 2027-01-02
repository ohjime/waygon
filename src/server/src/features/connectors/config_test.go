package connectors

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stripe/stripe-go/v87/webhook"
)

func settings(env map[string]string) source {
	return source{lookup: func(name string) (string, bool) {
		v, ok := env[name]
		return v, ok
	}}
}

func TestServerEnvironmentAndSelection(t *testing.T) {
	const origin = "https://dispatch.example.test"
	env := map[string]string{
		"GOOGLE_MAPS_WEB_KEY":   strings.Repeat("x", 35),
		"SENDGRID_API_KEY":      "SG." + strings.Repeat("s", 30),
		"EMAIL_FROM_ADDRESS":    "notify@example.test",
		"RESEND_API_KEY":        "re_" + strings.Repeat("r", 24),
		"RESEND_FROM_ADDRESS":   "other@example.test",
		"SMTP_HOST":             "smtp.example.test",
		"SMTP_PORT":             "587",
		"SMTP_USERNAME":         "mail-user",
		"SMTP_PASSWORD":         "sample-password",
		"SMTP_FROM_ADDRESS":     "relay@example.test",
		"TWILIO_ACCOUNT_SID":    "AC" + strings.Repeat("0", 32),
		"TWILIO_API_KEY_SID":    "SK" + strings.Repeat("1", 32),
		"TWILIO_API_KEY_SECRET": strings.Repeat("k", 30),
		"TWILIO_PHONE_NUMBER":   "MG" + strings.Repeat("2", 32),
	}
	s := settings(env)
	p := s.providers(origin)
	if !p.Status.Maps.Configured || !p.Status.SMS.Configured || !p.Status.Email.Configured ||
		p.MapsBrowserKey != "" || p.SMS != nil || p.Email != nil {
		t.Fatal("credentials alone must not enable a channel")
	}
	env["WAYGON_ACTIVATION_JSON"] = `{"maps":"google","email":"sendgrid","sms":"twilio"}`
	p = s.providers(origin)
	if p.MapsBrowserKey != env["GOOGLE_MAPS_WEB_KEY"] || p.Email.(sendGrid).From != env["EMAIL_FROM_ADDRESS"] ||
		p.SMS.(twilio).From != env["TWILIO_PHONE_NUMBER"] || p.ReturnURL != origin+"/payment/return" {
		t.Fatal("missing enabled integration")
	}
	redacted, err := json.Marshal(p.Status)
	if err != nil {
		t.Fatal(err)
	}
	for name, value := range env {
		if strings.Contains(string(redacted), value) {
			t.Fatalf("status exposed %s", name)
		}
	}
	env["WAYGON_ACTIVATION_JSON"] = `{"email":"resend"}`
	if s.providers(origin).Email.(resend).From != env["RESEND_FROM_ADDRESS"] {
		t.Fatal("Resend environment")
	}
	env["WAYGON_ACTIVATION_JSON"] = `{"email":"smtp"}`
	if s.providers(origin).Email.(smtpRelay).Password != env["SMTP_PASSWORD"] {
		t.Fatal("SMTP environment")
	}
	for _, bad := range []string{"", "null", "[]", `{"maps":"google","typo":"google"}`, `{"maps":"","maps":"google"}`, `{"maps":"google","sms":"unknown"}`, `{"maps":"google","sms":null}`, `{"maps":"google"}{}`, strings.Repeat(" ", maxConfigSize) + `{"maps":"google"}`} {
		env["WAYGON_ACTIVATION_JSON"] = bad
		if s.providers(origin).Status.Maps.Enabled {
			t.Fatal("invalid selection enabled a channel")
		}
	}
}

func TestProviderOverrideNeverMixesCredentials(t *testing.T) {
	dir := t.TempDir()
	for name, text := range map[string]string{
		"activation": `{"email":"sendgrid","maps":"google"}`,
		"sendgrid":   `{"key":"SG.abcdefghijklmnopqrstuvwxyz","from":"first@example.test"}`,
		"maps":       `{"browserKey":"abcdefghijklmnopqrstuvwxyz012345"}`,
	} {
		if err := os.WriteFile(filepath.Join(dir, name+".json"), []byte(text), 0600); err != nil {
			t.Fatal(err)
		}
	}
	env := map[string]string{}
	s := settings(env)
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	s.root = root
	load := func() sendGrid {
		m, _ := s.providers("").Email.(sendGrid)
		return m
	}
	if load().From != "first@example.test" {
		t.Fatal("legacy credential was lost")
	}
	env["SENDGRID_API_KEY"] = "SG." + strings.Repeat("b", 24)
	if load().ready() || !s.providers("").Status.Maps.Enabled {
		t.Fatal("partial override must disable only the incomplete group")
	}
	env["EMAIL_FROM_ADDRESS"] = "new@example.test"
	if m := load(); m.Key != env["SENDGRID_API_KEY"] || m.From != env["EMAIL_FROM_ADDRESS"] {
		t.Fatal("complete override did not win")
	}
	env["SENDGRID_API_KEY"] = ""
	if load().ready() {
		t.Fatal("blank setting must not fall back to legacy secrets")
	}
	env["WAYGON_ACTIVATION_JSON"] = "malformed"
	if s.providers("").Status.Maps.Enabled {
		t.Fatal("invalid explicit activation fell back to legacy switches")
	}
}

func TestStripeKeysAreModeSpecific(t *testing.T) {
	env := map[string]string{
		"STRIPE_TEST_SECRET_KEY":     "rk_test_" + strings.Repeat("t", 24),
		"STRIPE_TEST_WEBHOOK_SECRET": "whsec_" + strings.Repeat("s", 24),
		"STRIPE_LIVE_SECRET_KEY":     "rk_live_" + strings.Repeat("l", 24),
		"STRIPE_LIVE_WEBHOOK_SECRET": "whsec_" + strings.Repeat("w", 24),
	}
	s := settings(env)
	const origin = "https://example.test"
	p := s.providers(origin)
	if p.Payment != nil || p.Status.LivePayments || len(p.PaymentEvents) != 2 {
		t.Fatal("disabling new charges must retain both webhook verifiers")
	}
	raw := []byte(`{"type":"checkout.session.expired","livemode":false,"data":{"object":{"object":"checkout.session","client_reference_id":"order","id":"session","currency":"cad","payment_status":"unpaid"}}}`)
	signature := webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: raw, Secret: env["STRIPE_TEST_WEBHOOK_SECRET"]}).Header
	for _, v := range p.PaymentEvents {
		event, err := v.ReadEvent(raw, signature)
		if (err == nil && event.Expired) == v.Live() {
			t.Fatal("wrong webhook verifier")
		}
	}
	for _, mode := range []string{"stripe-test", "stripe-live"} {
		env["WAYGON_ACTIVATION_JSON"] = `{"payment":"` + mode + `"}`
		p = s.providers(origin)
		if p.Payment == nil || p.Payment.Live() != (mode == "stripe-live") || p.Status.LivePayments != p.Payment.Live() {
			t.Fatal("wrong Stripe selection")
		}
		if s.providers("http://127.0.0.1:8190").Payment != nil {
			t.Fatal("Checkout without HTTPS")
		}
	}
	env["STRIPE_LIVE_SECRET_KEY"] = env["STRIPE_TEST_SECRET_KEY"]
	if p = s.providers(origin); p.Payment != nil || p.Status.LivePayments || len(p.PaymentEvents) != 1 {
		t.Fatal("mismatched mode")
	}
}

func TestFirebaseSenderConfig(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(serviceAccount{
		Type: "service_account", Project: "sample-project",
		Email: "sender@sample-project.iam.gserviceaccount.com", Endpoint: "https://oauth2.googleapis.com/token",
		Key: string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})),
	})
	path := filepath.Join(t.TempDir(), "sender.json")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"GOOGLE_APPLICATION_CREDENTIALS": path, "WAYGON_ACTIVATION_JSON": `{"push":"fcm"}`}
	s := settings(env)
	if s.providers("").Push == nil {
		t.Fatal("private sender file")
	}
	if err := os.Chmod(path, 0644); err != nil {
		t.Fatal(err)
	}
	if s.providers("").Push != nil {
		t.Fatal("insecure sender file")
	}
	env["FIREBASE_SERVICE_ACCOUNT_JSON"] = string(data)
	if s.providers("").Push == nil {
		t.Fatal("inline sender")
	}
	env["FIREBASE_SERVICE_ACCOUNT_JSON"] = strings.Replace(string(data), "oauth2.googleapis.com", "example.test", 1)
	if s.providers("").Push != nil {
		t.Fatal("invalid sender endpoint")
	}
}
