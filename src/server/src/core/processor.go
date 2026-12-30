package core

import (
	"context"
	"crypto/sha256"
	"fmt"
	"time"
)

// A processor returns only masked card summaries and reconciliation data.
// The authenticated dashboard owns bank credentials and card entry.
type BankStatus struct {
	Submitted      bool   `json:"submitted"`
	Charges        bool   `json:"charges"`
	Payouts        bool   `json:"payouts"`
	Pending        int    `json:"pending"`
	Due            int    `json:"due"`
	DisabledReason string `json:"disabledReason,omitempty"`
}
type CardSummary struct {
	// Only the connector and the payment service see Stripe method IDs.
	Method        string `json:"-"`
	Choice        string `json:"choice,omitempty"`
	Authorization string `json:"authorization,omitempty"`
	Revision      string `json:"revision,omitempty"`
	Expired       bool   `json:"expired,omitempty"`
	Brand         string `json:"brand"`
	Last4         string `json:"last4"`
}

// A choice identifies a card in one customer's list. It grants no authority.
func CardChoice(customer, method string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(customer+"\x00"+method)))
}

// The intent ID must be durable before confirmation. A status check can
// retrieve that same intent but can never authorize another charge.
type CardOrder struct {
	ID, Customer, Choice, Intent string
	Amount                       int
}

type CardProcessor interface {
	Processor
	PrepareCard(context.Context, CardOrder, string) (string, error)
	ConfirmCard(context.Context, CardOrder) (string, error)
	CheckCard(context.Context, CardOrder) (string, error)
}
type ProcessorItem struct {
	ID       string     `json:"id"`
	Status   string     `json:"status"`
	Date     time.Time  `json:"date"`
	Amount   int        `json:"amount"`
	Currency string     `json:"currency"`
	RideID   string     `json:"rideId,omitempty"`
	Reason   string     `json:"reason,omitempty"`
	Due      *time.Time `json:"due,omitempty"`
	Payment  string     `json:"-"`
}
type ProcessorPage struct {
	Enabled bool            `json:"enabled"`
	Live    bool            `json:"live"`
	Linked  bool            `json:"linked,omitempty"`
	Bank    *BankStatus     `json:"bank,omitempty"`
	Items   []ProcessorItem `json:"items,omitempty" nullable:"false"`
	Cards   []CardSummary   `json:"cards,omitempty" nullable:"false"`
	Next    string          `json:"next,omitempty"`
}
type Processor interface {
	Live() bool
	Inspect(ctx context.Context, view, customer, cursor string) (ProcessorPage, error)
	NewCustomer(ctx context.Context, id string) (string, error)
	CardSession(ctx context.Context, customer, operation, action, returnURL string) (string, error)
}
