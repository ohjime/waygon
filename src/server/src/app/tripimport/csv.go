package tripimport

import (
	"bufio"
	"cmp"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

// Only these source facts need extra storage beyond the booking, fare and
// directory. In particular, don't copy arbitrary fields, chats or bank data.
type details struct {
	PaymentReview    bool              `json:"paymentReview,omitempty"`
	PassengerName    string            `json:"passengerName,omitempty"`
	NameOfPassenger  string            `json:"nameOfPassenger,omitempty"`
	PassengerPhone   string            `json:"passengerPhone,omitempty"`
	DriverReference  string            `json:"driverReference,omitempty"`
	AccountReference string            `json:"accountReference,omitempty"`
	FullDriverNotes  string            `json:"fullDriverNotes,omitempty"`
	WallTimes        map[string]string `json:"wallTimes,omitempty"`
	DispatchOnly     bool              `json:"dispatchOnly,omitempty"`
	ID               string            `json:"id"`
	Status           string            `json:"status"`
	Created          time.Time         `json:"created,omitzero"`
	Accepted         time.Time         `json:"accepted,omitzero"`
	Pickup           time.Time         `json:"pickup"`
	ETA              time.Time         `json:"eta,omitzero"`
	Arrived          time.Time         `json:"arrived,omitzero"`
	Started          time.Time         `json:"started,omitzero"`
	Ended            time.Time         `json:"ended,omitzero"`
	Minutes          string            `json:"durationMinutes,omitempty"`
	Waiting          string            `json:"waitingMinutes,omitempty"`
	Km               string            `json:"kilometers,omitempty"`
}

type trip struct {
	// A short, validated label for the ledger reference. Keep the original
	// booking fingerprint compatible with receipts predating ledger imports.
	paidVia                     string
	Details                     details
	Driver, Account             fleet.Contact
	Booking                     rides.Booking
	Fare                        core.Fare
	BookedBy, Progress, Billing string
}

type columns map[string]int

func header(input io.Reader) (*csv.Reader, columns, error) {
	// Strip a UTF-8 BOM before parsing an optionally quoted first header.
	r := bufio.NewReader(input)
	if prefix, _ := r.Peek(3); string(prefix) == "\ufeff" {
		_, _ = r.Discard(3)
	}
	reader := csv.NewReader(r)
	reader.ReuseRecord = true
	names, err := reader.Read()
	if err != nil {
		return nil, nil, errors.New("expected a UTF-8 CSV header")
	}
	cols := columns{}
	for i, name := range names {
		key := strings.ToLower(strings.TrimSpace(name))
		if _, exists := cols[key]; exists || key == "" || !utf8.ValidString(key) {
			return nil, nil, errors.New("empty, duplicate or invalid CSV column name")
		}
		cols[key] = i
	}
	for _, required := range []string{"ride_id", "ride_startAddr", "ride_pickupDate", "ride_duration_minutes", "ride_transaction_total", "ride_status"} {
		if _, ok := cols[strings.ToLower(required)]; !ok {
			return nil, nil, fmt.Errorf("missing CSV column %s", required)
		}
	}
	return reader, cols, nil
}

var nonDigits = regexp.MustCompile(`[^0-9]`)
var phoneFormat = regexp.MustCompile(`^\+?[0-9(). -]+$`)

func person(name, phone, email, ref string) (fleet.Contact, error) {
	c := fleet.Contact{Phone: phone, Email: email, Reference: ref}
	if name == "" && c == (fleet.Contact{}) {
		return c, nil
	}
	if email != "" {
		a, err := mail.ParseAddress(email)
		if err != nil || a.Address != email || len(email) > 254 {
			return c, errors.New("invalid email")
		}
	}
	if phone != "" {
		n := len(nonDigits.ReplaceAllString(phone, ""))
		if !phoneFormat.MatchString(phone) || n < 7 || n > 15 || len(phone) > 32 {
			return c, errors.New("invalid phone")
		}
	}
	c.Name, c.LastName, _ = strings.Cut(strings.Join(strings.Fields(name), " "), " ")
	if last, first, ok := strings.Cut(name, ","); ok && strings.TrimSpace(first) != "" {
		c.Name, c.LastName = strings.TrimSpace(first), strings.TrimSpace(last)
	}
	if utf8.RuneCountInString(c.Name) > 80 || utf8.RuneCountInString(c.LastName) > 80 || utf8.RuneCountInString(ref) > 100 {
		return c, errors.New("name or identifier too long")
	}
	return c, nil
}

func (cols columns) parse(row []string, opts Options) (trip, error) {
	var t trip
	for _, v := range row {
		if !utf8.ValidString(v) || strings.ContainsRune(v, 0) {
			return t, errors.New("invalid UTF-8 or NUL byte")
		}
	}
	get := func(key string) string {
		if i, ok := cols[strings.ToLower(key)]; ok {
			return strings.TrimSpace(row[i])
		}
		return ""
	}
	var err error
	d := &t.Details
	d.ID, d.Status = get("ride_id"), get("ride_status")
	t.Progress, t.Billing, err = state(d.Status)
	if err != nil {
		return t, err
	}
	if d.ID == "" || utf8.RuneCountInString(d.ID) > 100 || get("ride_startAddr") == "" {
		return t, errors.New("expected ride_id and ride_startAddr")
	}
	for _, field := range []struct {
		key  string
		dest *time.Time
	}{
		{"ride_pickupDate", &d.Pickup}, {"ride_createdDate", &d.Created},
		{"ride_acceptedDate", &d.Accepted}, {"ride_estimatedArrivedDate", &d.ETA},
		{"ride_arrivedDate", &d.Arrived}, {"ride_startDate", &d.Started}, {"ride_endDate", &d.Ended},
	} {
		if *field.dest, err = d.exportedTime(field.key, get(field.key), opts.Legacy); err != nil {
			return t, fmt.Errorf("%s — %w", field.key, err)
		}
	}
	if d.Pickup.IsZero() {
		return t, errors.New("missing ride_pickupDate")
	}
	d.Minutes, d.Waiting, d.Km = get("ride_duration_minutes"), get("ride_waiting_time_minutes"), get("ride_kilometers")
	b := &t.Booking
	durationLimit := 10080
	if opts.Legacy && t.Billing != "open" {
		// Completed historical records can span more than a bookable week.
		durationLimit = 525600
	}
	if b.DurationMinutes, err = measurement(d.Minutes, 0, durationLimit); err != nil {
		return t, fmt.Errorf("ride_duration_minutes — %w", err)
	}
	if _, err = measurement(d.Waiting, 0, 10080); err != nil {
		return t, fmt.Errorf("ride_waiting_time_minutes — %w", err)
	}
	if b.DistanceMeters, err = measurement(d.Km, 3, 9999999); err != nil {
		return t, fmt.Errorf("ride_kilometers — %w", err)
	}
	b.Passengers, err = strconv.Atoi(cmp.Or(get("ride_passengers"), "1"))
	if err != nil || b.Passengers < 1 || b.Passengers > 50 {
		return t, errors.New("expected ride_passengers from 1 to 50")
	}
	b.PickupLocal = d.Pickup.In(edmonton).Format("2006-01-02T15:04")
	b.Pickup, b.Destination = get("ride_startAddr"), get("ride_endAddr")
	if b.PickupPoint, err = coordinate(get("ride_start_coordinate")); err != nil {
		return t, fmt.Errorf("ride_start_coordinate — %w", err)
	}
	if b.DestinationPoint, err = coordinate(get("ride_end_coordinate")); err != nil {
		return t, fmt.Errorf("ride_end_coordinate — %w", err)
	}
	b.ExternalTripID = cmp.Or(get("ride_external_id"), d.ID)
	b.BookingAgent = get("booking_agent")
	b.DriverNotes, b.InternalNotes = get("ride_drivers_notes"), get("ride_dispatcher_notes")
	if opts.Legacy && utf8.RuneCountInString(b.DriverNotes) > 1500 {
		d.FullDriverNotes = b.DriverNotes
		b.DriverNotes = string([]rune(b.DriverNotes)[:1499]) + "…"
	}
	b.Service = cmp.Or(get("service_type"), "Imported trip")
	t.BookedBy = cmp.Or(get("booked_by"), author)
	for _, field := range []struct {
		value string
		limit int
	}{
		{b.Pickup, 300}, {b.Destination, 300}, {b.ExternalTripID, 100}, {b.BookingAgent, 120},
		{b.DriverNotes, 1500}, {b.InternalNotes, 1500}, {b.Service, 120}, {t.BookedBy, 254},
	} {
		if utf8.RuneCountInString(field.value) > field.limit {
			return t, errors.New("trip field exceeds Waygon length limit")
		}
	}

	d.PassengerName, d.NameOfPassenger = get("extraField_passenger_name"), get("extraField_name_of_passenger")
	d.PassengerPhone = get("extraField_passenger_phone_number")
	rider, err := person(get("customer_name"), get("customer_phone"), get("customer_email"), "")
	if rider == (fleet.Contact{}) && err == nil {
		rider, err = person(cmp.Or(d.PassengerName, d.NameOfPassenger), d.PassengerPhone, "", "")
	}
	if err != nil {
		return t, fmt.Errorf("customer — %w", err)
	}
	if rider == (fleet.Contact{}) {
		return t, errors.New("missing rider identity")
	}
	b.Guest = rides.Guest{FirstName: cmp.Or(rider.Name, "Unnamed"), LastName: cmp.Or(rider.LastName, "—"), Phone: rider.Phone, Email: rider.Email}
	t.Driver, err = person(get("driver_name"), get("driver_phone"), get("driver_email"), get("driver_identifier"))
	if err != nil {
		return t, fmt.Errorf("driver — %w", err)
	}
	if t.Driver == (fleet.Contact{}) && t.Progress != "scheduled" && t.Progress != "canceled" && !(opts.Legacy && t.Billing == "closed") {
		return t, errors.New("missing driver for a started or completed ride")
	}
	if t.Progress == "completed" && t.Billing == "open" && d.Ended.IsZero() {
		return t, errors.New("unpaid ride must have a recorded end time")
	}
	t.Account = fleet.Contact{Name: get("account_name"), Reference: get("account_id")}
	d.DriverReference, d.AccountReference = t.Driver.Reference, t.Account.Reference
	if utf8.RuneCountInString(t.Account.Name) > 120 || utf8.RuneCountInString(t.Account.Reference) > 100 {
		return t, errors.New("account name or identifier too long")
	}
	d.PaymentReview = paidStatus(d.Status) && needsReview(get, opts.Cents)
	b.Payment = "External"
	switch method := normalizedStatus(get("ride_transaction_paymentMethod")); method {
	case "cash":
		b.Payment = "Cash"
		t.paidVia = method
	case "credit", "creditcard", "credit card", "debit", "debit card", "card", "external":
		t.paidVia = method
	case "invoice", "account":
		t.paidVia = method
		if t.Account != (fleet.Contact{}) {
			b.Payment = "Invoice"
		}
	}

	if currency := get("ride_transaction_currency"); currency != "" && !strings.EqualFold(currency, "CAD") {
		return t, errors.New("ride_transaction_currency must be CAD")
	}
	var charges core.Charges
	for _, part := range []struct {
		key  string
		dest *int
	}{
		{"total", &charges.Total}, {"subtotal", &charges.Subtotal}, {"discount", &charges.Discount},
		{"tax", &charges.Tax}, {"tip", &charges.Tip}, {"waiting", &charges.Waiting},
		{"tolls", &charges.Tolls}, {"other_surcharge", &charges.Surcharges},
	} {
		s := get("ride_transaction_" + part.key)
		if s == "" && (part.key != "total" || t.Progress == "canceled") {
			continue
		}
		if part.key == "discount" {
			s = strings.TrimPrefix(s, "-")
		}
		if *part.dest, err = amount(s, opts.Cents); err != nil {
			return t, fmt.Errorf("ride_transaction_%s — %w", part.key, err)
		}
	}
	if get("ride_transaction_subtotal") == "" {
		charges.Subtotal = charges.Total
	}
	b.Rates = &core.Rates{Mode: "flat", Base: charges.Total}
	t.Fare = core.Fare{
		Service: b.Service, Source: "Fixed CSV fare", Account: t.Account.Name,
		Rates: *b.Rates, Charges: charges, Surcharges: []core.Surcharge{},
		DistanceMeters: b.DistanceMeters, DurationMinutes: b.DurationMinutes, Passengers: b.Passengers,
	}
	return t, nil
}
