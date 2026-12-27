package core

import (
	"context"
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
	Brand   string `json:"brand"`
	Last4   string `json:"last4"`
	Month   int    `json:"month"`
	Year    int    `json:"year"`
	Funding string `json:"funding"`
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
