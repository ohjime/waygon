package core

import (
	"context"
	"database/sql"
	"encoding/json"
)

type Permissions struct {
	ViewJobs        bool `json:"viewJobs"`
	AcceptJobs      bool `json:"acceptJobs"`
	WindowHours     int  `json:"windowHours" minimum:"0" maximum:"720" doc:"Zero disables the advance limit."`
	RadiusKm        int  `json:"radiusKm" minimum:"0" maximum:"5000" doc:"Zero disables location filtering."`
	ViewDestination bool `json:"viewDestination"`
	MarkEnRoute     bool `json:"markEnRoute"`
	UpdateDetails   bool `json:"updateDetails"`
	Reject          bool `json:"reject"`
	Cancel          bool `json:"cancel"`
	ViewPricing     bool `json:"viewPricing"`
	EditPricing     bool `json:"editPricing"`
	AddSurcharges   bool `json:"addSurcharges"`
	AddTip          bool `json:"addTip"`
	ViewCommission  bool `json:"viewCommission"`
	Cash            bool `json:"cash"`
	External        bool `json:"external"`
	Invoice         bool `json:"invoice"`
	AnyVehicle      bool `json:"anyVehicle"`
	RequireVehicle  bool `json:"requireVehicle"`
}

func (p Permissions) CanClose(method string) bool {
	return (method == "Cash" && p.Cash) || (method == "External" && p.External) || (method == "Invoice" && p.Invoice)
}

type Alerts struct {
	DispatchEmails          string `json:"dispatchEmails,omitempty" maxLength:"2400"`
	EmailBooking            bool   `json:"emailBooking,omitempty"`
	EmailUnassigned         bool   `json:"emailUnassigned,omitempty"`
	EmailDriver             bool   `json:"emailDriver,omitempty"`
	EmailPassenger          bool   `json:"emailPassenger,omitempty"`
	DriverEmailReminders    []int  `json:"driverEmailReminders,omitempty" maxItems:"4" nullable:"false"`
	PassengerEmailReminders []int  `json:"passengerEmailReminders,omitempty" maxItems:"4" nullable:"false"`
	IncludeEstimate         bool   `json:"includeEstimate,omitempty"`
	EmailFooter             string `json:"emailFooter,omitempty" maxLength:"500"`
	RequestSound            bool   `json:"requestSound,omitempty"`
	HighlightRequests       bool   `json:"highlightRequests,omitempty"`
	Overdue                 bool   `json:"overdue"`
	Unassigned              bool   `json:"unassigned"`
	Messages                bool   `json:"messages"`
	Audio                   bool   `json:"audio"`
	ReminderMinutes         int    `json:"reminderMinutes" minimum:"0" maximum:"1440"`
	ReceiptLabel            string `json:"receiptLabel" maxLength:"160"`
	Confirmation            string `json:"confirmation" maxLength:"500"`
}

type Limits struct {
	Low  *int `json:"low,omitempty" minimum:"0" maximum:"999999999"`
	High *int `json:"high,omitempty" minimum:"0" maximum:"999999999"`
}

type Commission struct {
	Enabled    bool `json:"enabled"`
	Subtotal   int  `json:"subtotal" minimum:"0" maximum:"10000"`
	Waiting    int  `json:"waiting" minimum:"0" maximum:"10000"`
	Tolls      int  `json:"tolls" minimum:"0" maximum:"10000"`
	Tips       int  `json:"tips" minimum:"0" maximum:"10000"`
	Adjustment int  `json:"adjustment" minimum:"-9999999" maximum:"9999999"`
}
type BillingRules struct {
	InvoiceAddress      string     `json:"invoiceAddress" maxLength:"500"`
	InvoiceDays         int        `json:"invoiceDays" minimum:"0" maximum:"365"`
	CancellationFee     int        `json:"cancellationFee" minimum:"0" maximum:"9999999"`
	CancellationMinutes int        `json:"cancellationMinutes" minimum:"0" maximum:"10080"`
	ReviewMethods       []string   `json:"reviewMethods" nullable:"false" maxItems:"3"`
	Subtotal            Limits     `json:"subtotal"`
	Tolls               Limits     `json:"tolls"`
	Surcharges          Limits     `json:"surcharges"`
	DistanceKm          Limits     `json:"distanceKm"`
	Commission          Commission `json:"commission"`
}

type Widget struct {
	Enabled bool   `json:"enabled"`
	Theme   string `json:"theme" enum:"default,night"`
	Width   int    `json:"width" minimum:"280" maximum:"1920"`
	Height  int    `json:"height" minimum:"400" maximum:"2000"`
}

// BankProfile is a local reconciliation label. Stripe owns payout details.
type BankProfile struct {
	Institution string `json:"institution" maxLength:"90"`
	Last4       string `json:"last4" pattern:"^([0-9]{4})?$"`
	Contact     string `json:"contact" maxLength:"254"`
}

type FleetSettings struct {
	Bank            *BankProfile `json:"bank,omitempty"`
	LegalName       string       `json:"legalName,omitempty" maxLength:"160"`
	ReportZone      string       `json:"reportZone,omitempty" maxLength:"64"`
	PhoneOptional   bool         `json:"phoneOptional,omitempty"`
	BrandVersion    int          `json:"brandVersion,omitempty" doc:"Read-only revision for the logo and email banner."`
	DispatchOnly    bool         `json:"dispatchOnly,omitempty" doc:"Current web access. Calculated on read and ignored on write."`
	Version         int          `json:"version" minimum:"1" maximum:"2147483646"`
	Company         string       `json:"company" minLength:"1" maxLength:"120"`
	Phone           string       `json:"phone" maxLength:"32"`
	Email           string       `json:"email" maxLength:"254"`
	Address         string       `json:"address" maxLength:"500"`
	OpenMinute      int          `json:"openMinute" minimum:"0" maximum:"1439"`
	CloseMinute     int          `json:"closeMinute" minimum:"1" maximum:"1440"`
	Permissions     Permissions  `json:"permissions"`
	Alerts          Alerts       `json:"alerts"`
	Billing         BillingRules `json:"billing"`
	CustomerWidget  Widget       `json:"customerWidget"`
	ConciergeWidget Widget       `json:"conciergeWidget"`

	UseLocalMaps bool `json:"useLocalMaps,omitempty" doc:"Opt into the Edmonton development maps and address index across Dispatch. Google Maps is the default."`
}

func (s FleetSettings) InvoiceName() string {
	if s.LegalName != "" {
		return s.LegalName
	}
	return s.Company
}

func Defaults() FleetSettings {
	widget := Widget{Theme: "default", Width: 420, Height: 720}
	return FleetSettings{Version: 1, Company: "Waygon", ReportZone: "America/Edmonton", CloseMinute: 1440,
		Permissions:    Permissions{ViewJobs: true, AcceptJobs: true, MarkEnRoute: true, UpdateDetails: true, ViewPricing: true, AddSurcharges: true, Cash: true, External: true, Invoice: true, AnyVehicle: true},
		Billing:        BillingRules{InvoiceDays: 30, ReviewMethods: []string{}},
		Alerts:         Alerts{Overdue: true, Messages: true, ReminderMinutes: 15, ReceiptLabel: "Trip receipt", Confirmation: "Reservation {id} is scheduled for {pickup}."},
		CustomerWidget: widget, ConciergeWidget: widget}
}

func Settings(ctx context.Context, tx *sql.Tx) (FleetSettings, error) {
	out := Defaults()
	var data []byte
	if err := tx.QueryRowContext(ctx, `SELECT data FROM fleet_settings WHERE singleton`).Scan(&data); err != nil || json.Unmarshal(data, &out) != nil {
		return out, Unavailable()
	}
	return out, nil
}

// DriverCommission reads the same rate for an in-app estimate and ledger
// close. The fleet switch wins, and closed ledger entries remain snapshots.
func DriverCommission(ctx context.Context, tx *sql.Tx, driver string, defaults Commission) (Commission, error) {
	if !defaults.Enabled || driver == "" {
		return defaults, nil
	}
	var data []byte
	if err := tx.QueryRowContext(ctx, `SELECT driver_details->'commission' FROM fleet_members WHERE id=$1 AND role='driver'`, driver).Scan(&data); err != nil {
		return Commission{}, Unavailable()
	}
	if len(data) == 0 {
		return defaults, nil
	}
	var override Commission
	if json.Unmarshal(data, &override) != nil {
		return Commission{}, Unavailable()
	}
	return override, nil
}
