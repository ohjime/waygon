package connectors

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

func result(code int, h http.Header) core.Acceptance {
	switch {
	case code >= 200 && code < 300:
		return core.Acceptance{State: core.Accepted}
	case code == 429:
		wait := time.Minute
		if sec, err := strconv.ParseInt(h.Get("Retry-After"), 10, 32); err == nil && sec >= 0 {
			wait = time.Duration(sec) * time.Second
		} else if deadline, err := http.ParseTime(h.Get("Retry-After")); err == nil {
			wait = time.Until(deadline)
		}
		return core.Acceptance{State: core.Busy, RetryAfter: max(wait, time.Minute)}
	case code >= 400 && code < 500 && code != 408:
		return core.Acceptance{State: core.Rejected}
	default:
		return core.Acceptance{State: core.Unknown}
	}
}

type twilio struct {
	Account string `json:"account"`
	Key     string `json:"key"`
	Secret  string `json:"secret"`
	From    string `json:"from"`
}

var sid = regexp.MustCompile(`^(AC|SK|MG)[0-9a-fA-F]{32}$`)
var e164 = regexp.MustCompile(`^\+[1-9][0-9]{7,14}$`)

func (t twilio) ready() bool {
	return sid.MatchString(t.Account) && strings.HasPrefix(t.Account, "AC") && sid.MatchString(t.Key) && strings.HasPrefix(t.Key, "SK") && len(t.Secret) >= 16 &&
		(e164.MatchString(t.From) || sid.MatchString(t.From) && strings.HasPrefix(t.From, "MG"))
}
func (t twilio) SendSMS(ctx context.Context, to, body string) core.Acceptance {
	if !e164.MatchString(to) || !t.ready() {
		return core.Acceptance{State: core.Rejected}
	}
	data := url.Values{"To": {to}, "Body": {body}}
	if strings.HasPrefix(t.From, "MG") {
		data.Set("MessagingServiceSid", t.From)
	} else {
		data.Set("From", t.From)
	}
	auth := base64.StdEncoding.EncodeToString([]byte(t.Key + ":" + t.Secret))
	code, headers, _ := post(ctx, "https://api.twilio.com/2010-04-01/Accounts/"+t.Account+"/Messages.json",
		"application/x-www-form-urlencoded", strings.NewReader(data.Encode()), map[string]string{"Authorization": "Basic " + auth})
	return result(code, headers)
}

func mailbox(address string) bool {
	a, err := mail.ParseAddress(address)
	return err == nil && a.Address == address && !strings.ContainsAny(address, "\r\n")
}
func valid(m core.Letter) bool { return mailbox(m.To) && !strings.ContainsAny(m.Subject, "\r\n") }

type sendGrid struct {
	Key  string `json:"key"`
	From string `json:"from"`
}

func (s sendGrid) ready() bool {
	return strings.HasPrefix(s.Key, "SG.") && len(s.Key) > 20 && mailbox(s.From)
}
func (s sendGrid) SendMail(ctx context.Context, m core.Letter) core.Acceptance {
	if !valid(m) || !s.ready() {
		return core.Acceptance{State: core.Rejected}
	}
	body, _ := json.Marshal(map[string]any{
		"personalizations": []any{map[string]any{"to": []any{map[string]string{"email": m.To}}}},
		"from":             map[string]string{"email": s.From}, "subject": m.Subject,
		"content":           []any{map[string]string{"type": "text/plain", "value": m.Text}},
		"tracking_settings": map[string]any{"open_tracking": map[string]bool{"enable": false}, "click_tracking": map[string]bool{"enable": false, "enable_text": false}},
	})
	code, headers, _ := post(ctx, "https://api.sendgrid.com/v3/mail/send", "application/json", bytes.NewReader(body), map[string]string{"Authorization": "Bearer " + s.Key})
	return result(code, headers)
}

// A second HTTPS mail adapter for hosts that block outbound SMTP.
// https://resend.com/docs/api-reference/emails/send-email
// Only the opaque delivery ID is used for provider-side deduplication.
type resend struct {
	Key  string `json:"key"`
	From string `json:"from"`
}

var resendKey = regexp.MustCompile(`^re_[a-zA-Z0-9_-]{18,250}$`)
var deliveryID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,80}$`)

func (s resend) ready() bool { return resendKey.MatchString(s.Key) && mailbox(s.From) }
func (s resend) SendMail(ctx context.Context, m core.Letter) core.Acceptance {
	if !s.ready() || !valid(m) || !deliveryID.MatchString(m.DeliveryID) {
		return core.Acceptance{State: core.Rejected}
	}
	body, _ := json.Marshal(map[string]any{"from": s.From, "to": []string{m.To}, "subject": m.Subject, "text": m.Text})
	code, headers, data := post(ctx, "https://api.resend.com/emails", "application/json", bytes.NewReader(body), map[string]string{
		"Authorization": "Bearer " + s.Key, "Idempotency-Key": "waygon/" + m.DeliveryID, "User-Agent": "Waygon/1.0",
	})
	accepted := result(code, headers)
	if code == 409 {
		return core.Acceptance{State: core.Unknown}
	}
	if accepted.State == core.Accepted {
		var reply struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(data, &reply) != nil || reply.ID == "" {
			return core.Acceptance{State: core.Unknown}
		}
	}
	return accepted
}
