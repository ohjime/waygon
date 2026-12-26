// Package connectors translates Waygon operations into provider-specific
// requests. Only the composition root constructs these adapters.
package connectors

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Provisioning a secret never enables delivery by itself.
type activation struct {
	Email   string `json:"email"`
	SMS     string `json:"sms"`
	Push    string `json:"push"`
	Payment string `json:"payment"`
	Maps    string `json:"maps"`
}

func load(root *os.Root, file string, v any) bool {
	if root == nil {
		return false
	}
	f, err := root.Open(file + ".json")
	if err != nil {
		return false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Size() > 65536 || st.Mode().Perm()&0007 != 0 {
		return false
	}
	dec := json.NewDecoder(io.LimitReader(f, 65537))
	if file != "firebase" {
		dec.DisallowUnknownFields()
	}
	return dec.Decode(v) == nil && dec.Decode(new(any)) == io.EOF
}

func status(provider string, configured, enabled bool) core.Connection {
	return core.Connection{Provider: provider, Credential: configured, Configured: configured, Enabled: configured && enabled}
}

var browserKey = regexp.MustCompile(`^[a-zA-Z0-9_-]{30,100}$`)

// Load reads private files once. Missing or invalid settings disable only the
// affected integration. No credential is interpolated into errors or logs.
func Load(dir, dispatchOrigin string) core.Providers {
	p := core.Providers{ReturnURL: dispatchOrigin + "/payment/return"}
	var cfg activation
	var root *os.Root
	if dir != "" {
		root, _ = os.OpenRoot(dir)
		if root != nil {
			defer root.Close()
		}
	}
	if !load(root, "activation", &cfg) {
		cfg = activation{}
	}
	var mail sendGrid
	var alternate resend
	var relay smtpRelay
	keyed := load(root, "sendgrid", &mail) && mail.ready()
	resendOK := load(root, "resend", &alternate) && alternate.ready()
	smtpOK := load(root, "smtp", &relay) && relay.ready()
	switch {
	case cfg.Email == "resend" || cfg.Email == "" && resendOK && !keyed:
		p.Status.Email = status("Resend", resendOK, cfg.Email == "resend")
		p.Status.Email.Credential = resendKey.MatchString(alternate.Key)
		if p.Status.Email.Enabled {
			p.Email = alternate
		}
	case cfg.Email == "smtp" || cfg.Email == "" && smtpOK && !keyed:
		p.Status.Email = status("SMTP", smtpOK, cfg.Email == "smtp")
		if p.Status.Email.Enabled {
			p.Email = relay
		}
	default:
		p.Status.Email = status("SendGrid", keyed, cfg.Email == "sendgrid")
		p.Status.Email.Credential = strings.HasPrefix(mail.Key, "SG.") && len(mail.Key) > 20
		if p.Status.Email.Enabled {
			p.Email = mail
		}
	}
	var text twilio
	p.Status.SMS = status("Twilio", load(root, "twilio", &text) && text.ready(), cfg.SMS == "twilio")
	p.Status.SMS.Credential = sid.MatchString(text.Account) && sid.MatchString(text.Key) && len(text.Secret) >= 16
	if p.Status.SMS.Enabled {
		p.SMS = text
	}
	var firebase serviceAccount
	loaded := load(root, "firebase", &firebase)
	pusher := firebase.sender()
	p.Status.Push = status("Firebase Cloud Messaging", loaded && pusher != nil, cfg.Push == "fcm")
	if p.Status.Push.Enabled {
		p.Push = pusher
	}
	// Store live and sandbox credentials independently. Turning off checkout
	// creation must not discard verifiers for existing orders.
	var sandbox, production stripe
	testOK := load(root, "stripe", &sandbox) && sandbox.ready() && !sandbox.Live()
	liveOK := load(root, "stripe-live", &production) && production.ready() && production.Live()
	if testOK {
		p.PaymentEvents = append(p.PaymentEvents, sandbox)
	}
	if liveOK {
		p.PaymentEvents = append(p.PaymentEvents, production)
	}
	pay, available := sandbox, testOK
	if cfg.Payment == "stripe-live" || cfg.Payment == "" && liveOK && !testOK {
		pay, available = production, liveOK
	}
	hasPayment := available && strings.HasPrefix(dispatchOrigin, "https://")
	live := pay.Live()
	p.Status.Payment = status("Stripe", hasPayment, (!live && cfg.Payment == "stripe-test") || (live && cfg.Payment == "stripe-live"))
	p.Status.Payment.Credential = (live || strings.HasPrefix(pay.Key, "rk_test_")) && len(pay.Key) > 20
	p.Status.LivePayments = p.Status.Payment.Enabled && live
	if p.Status.Payment.Enabled {
		p.Payment = pay
	}
	var maps struct {
		BrowserKey string `json:"browserKey"`
	}
	p.Status.Maps = status("Google Maps", load(root, "maps", &maps) && browserKey.MatchString(maps.BrowserKey), cfg.Maps == "google")
	if p.Status.Maps.Enabled {
		p.MapsBrowserKey = maps.BrowserKey
	}
	return p
}

var httpClient = &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}

// Keep the status code and a small response buffer for classification, never
// echo provider errors, request bodies or headers to a client or logger.
func post(ctx context.Context, endpoint, mime string, body io.Reader, headers map[string]string) (int, http.Header, []byte) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, body)
	if err != nil {
		return 0, nil, nil
	}
	req.Header.Set("Content-Type", mime)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return 0, nil, nil
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 128<<10))
	return resp.StatusCode, resp.Header, data
}
