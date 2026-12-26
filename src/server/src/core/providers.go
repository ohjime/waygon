package core

import (
	"context"
	"errors"
	"time"
)

// Acceptance means the provider acknowledged a request. It says nothing about
// human receipt. An uncertain handoff must not blindly be sent a second time.
type Acceptance struct {
	State      string
	RetryAfter time.Duration
}

const (
	Accepted = "accepted"
	Rejected = "rejected"
	Unknown  = "uncertain"
	Busy     = "retry"
	Gone     = "unregistered"
)

type Letter struct{ DeliveryID, To, Subject, Text string }
type Mailer interface {
	SendMail(context.Context, Letter) Acceptance
}
type Texter interface {
	SendSMS(ctx context.Context, to, body string) Acceptance
}
type Notifier interface {
	Wake(ctx context.Context, token string) Acceptance
}

// No card details travel through Waygon. Webhook parsing and hosted checkout
// creation are the only payment processor responsibilities.
type CheckoutOrder struct {
	ID        string
	Amount    int
	ReturnURL string
}
type HostedPage struct {
	Session, URL string
	Expires      time.Time
}
type PaymentEvent struct {
	Order, Session, Reference string
	Amount                    int
	Paid, Expired, Live       bool
}

// A definitive validation or authorization refusal before a session was
// created is distinct from a lost reply after a possible handoff.
var ErrCheckoutRefused = errors.New("checkout refused")

type PaymentVerifier interface {
	ReadEvent(payload []byte, signature string) (PaymentEvent, error)
	Live() bool
}
type Checkout interface {
	PaymentVerifier
	Start(context.Context, CheckoutOrder) (HostedPage, error)
}
type CheckoutLookup interface {
	Lookup(context.Context, string) (PaymentEvent, error)
}
type Connection struct {
	Provider   string `json:"provider"`
	Credential bool   `json:"credential"`
	Configured bool   `json:"configured"`
	Enabled    bool   `json:"enabled"`
}
type Connections struct {
	Email        Connection `json:"email"`
	SMS          Connection `json:"sms"`
	Push         Connection `json:"push"`
	Payment      Connection `json:"payment"`
	Maps         Connection `json:"maps"`
	LivePayments bool       `json:"livePayments"`
}
type Providers struct {
	Status         Connections
	Email          Mailer
	SMS            Texter
	Push           Notifier
	Payment        Checkout
	PaymentEvents  []PaymentVerifier
	MapsBrowserKey string
	ReturnURL      string
}
