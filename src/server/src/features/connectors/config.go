package connectors

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Selection is independent of credentials. An empty selection keeps every
// channel off, including when the settings file cannot be read.
type activation struct {
	Email   string `json:"email"`
	SMS     string `json:"sms"`
	Push    string `json:"push"`
	Payment string `json:"payment"`
	Maps    string `json:"maps"`
}

const maxConfigSize = 65536

type source struct {
	root   *os.Root
	lookup func(string) (string, bool)
}

// Load reads the server's configuration once. An invalid credential disables
// only its provider. No credential is interpolated into errors or logs.
func Load(dir, dispatchOrigin string) core.Providers {
	var root *os.Root
	if dir != "" {
		root, _ = os.OpenRoot(dir)
		if root != nil {
			defer root.Close()
		}
	}
	return source{root: root, lookup: os.LookupEnv}.providers(dispatchOrigin)
}

// The connector selection code consumes typed inputs only. All names and
// precedence rules for the different configuration sources stay here.
func (s source) providers(dispatchOrigin string) core.Providers {
	c := configuration{active: s.activation(), push: s.firebase()}
	readGroup(s, "sendgrid", &c.grid, map[string]*string{
		"SENDGRID_API_KEY": &c.grid.Key, "EMAIL_FROM_ADDRESS": &c.grid.From,
	})
	readGroup(s, "resend", &c.resend, map[string]*string{
		"RESEND_API_KEY": &c.resend.Key, "RESEND_FROM_ADDRESS": &c.resend.From,
	})
	readGroup(s, "smtp", &c.relay, map[string]*string{
		"SMTP_HOST": &c.relay.Host, "SMTP_PORT": &c.relay.Port, "SMTP_USERNAME": &c.relay.Username,
		"SMTP_PASSWORD": &c.relay.Password, "SMTP_FROM_ADDRESS": &c.relay.From,
	})
	readGroup(s, "twilio", &c.sms, map[string]*string{
		"TWILIO_ACCOUNT_SID": &c.sms.Account, "TWILIO_API_KEY_SID": &c.sms.Key,
		"TWILIO_API_KEY_SECRET": &c.sms.Secret, "TWILIO_PHONE_NUMBER": &c.sms.From,
	})
	readGroup(s, "stripe", &c.sandbox, map[string]*string{
		"STRIPE_TEST_SECRET_KEY": &c.sandbox.Key, "STRIPE_TEST_WEBHOOK_SECRET": &c.sandbox.SigningSecret,
	})
	readGroup(s, "stripe-live", &c.live, map[string]*string{
		"STRIPE_LIVE_SECRET_KEY": &c.live.Key, "STRIPE_LIVE_WEBHOOK_SECRET": &c.live.SigningSecret,
	})
	var maps struct {
		BrowserKey string `json:"browserKey"`
	}
	readGroup(s, "maps", &maps, map[string]*string{"GOOGLE_MAPS_WEB_KEY": &maps.BrowserKey})
	c.mapsKey = maps.BrowserKey
	return c.providers(dispatchOrigin)
}

func privateJSON(f *os.File) []byte {
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0027 != 0 || st.Size() > maxConfigSize {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, maxConfigSize+1))
	if err != nil || len(data) > maxConfigSize {
		return nil
	}
	return data
}

func (s source) file(name string) []byte {
	if s.root == nil {
		return nil
	}
	f, err := s.root.Open(name + ".json")
	if err != nil {
		return nil
	}
	return privateJSON(f)
}

// Local Compose can run in a VM with no host mounts. Accept the same JSON
// inline there. Reject unknown and duplicate switches before enabling any.
func (s source) activation() activation {
	raw, present := s.lookup("WAYGON_ACTIVATION_JSON")
	if !present {
		raw = string(s.file("activation"))
	}
	if len(raw) > maxConfigSize || !json.Valid([]byte(raw)) {
		return activation{}
	}
	d := json.NewDecoder(strings.NewReader(raw))
	if tok, _ := d.Token(); tok != json.Delim('{') {
		return activation{}
	}
	var cfg activation
	fields := map[string]*string{
		"email": &cfg.Email, "sms": &cfg.SMS, "push": &cfg.Push, "payment": &cfg.Payment, "maps": &cfg.Maps,
	}
	for d.More() {
		key, _ := d.Token()
		name, _ := key.(string)
		field := fields[name]
		value, _ := d.Token()
		mode, ok := value.(string)
		if field == nil || !ok {
			return activation{}
		}
		*field = mode
		delete(fields, name)
	}
	if (cfg.Email != "" && cfg.Email != "sendgrid" && cfg.Email != "resend" && cfg.Email != "smtp") ||
		(cfg.Payment != "" && cfg.Payment != "stripe-test" && cfg.Payment != "stripe-live") ||
		(cfg.Maps != "" && cfg.Maps != "google") || (cfg.Push != "" && cfg.Push != "fcm") ||
		(cfg.SMS != "" && cfg.SMS != "twilio") {
		return activation{}
	}
	return cfg
}

// A provider's environment values replace its whole legacy file. Never
// combine a new account or key with another account's sender or webhook.
func readGroup[T any](s source, name string, config *T, fields map[string]*string) {
	supplied := false
	for key, field := range fields {
		if value, ok := s.lookup(key); ok {
			*field = value
			supplied = true
		}
	}
	if supplied {
		return
	}
	dec := json.NewDecoder(bytes.NewReader(s.file(name)))
	dec.DisallowUnknownFields()
	var legacy T
	if dec.Decode(&legacy) == nil && dec.Decode(new(any)) == io.EOF {
		*config = legacy
	}
}

func (s source) firebase() *fcm {
	var data []byte
	if raw, ok := s.lookup("FIREBASE_SERVICE_ACCOUNT_JSON"); ok {
		data = []byte(raw)
	} else if path, ok := s.lookup("GOOGLE_APPLICATION_CREDENTIALS"); ok {
		f, err := os.Open(path)
		if err != nil {
			return nil
		}
		data = privateJSON(f)
	} else {
		data = s.file("firebase")
	}
	var account serviceAccount
	if len(data) > maxConfigSize || json.Unmarshal(data, &account) != nil {
		return nil
	}
	return account.sender()
}
