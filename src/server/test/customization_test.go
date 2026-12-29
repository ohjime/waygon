package server_test

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"net/http"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestCompanyRulesAndConcierge(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	cfg := web.settings(t)
	original := guestBooking("")
	original.Booking.Guest.Phone = ""
	web.call(t, "POST", dispatchPath, original, 422)
	cfg.OpenMinute = 8 * 60
	cfg.CloseMinute = 18 * 60
	cfg.PhoneOptional = true
	cfg.ReportZone = "America/Toronto"
	cfg.ConciergeWidget.Enabled = true
	body := fleet.UpdateSettings{Request: create().Request, Settings: cfg, Branding: &fleet.Branding{Logo: "data:image/svg+xml;base64,AAA="}}
	web.call(t, "PUT", webAPI+"settings", body, 422)
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 5, 5))); err != nil {
		t.Fatal(err)
	}
	body.Branding.Logo = "data:image/png;base64," + base64.StdEncoding.EncodeToString(buf.Bytes())
	body.Request = create().Request
	web.call(t, "PUT", webAPI+"settings", body, 200)
	brand := read[fleet.Branding](t, web.call(t, "GET", webAPI+"branding", nil, 200))
	if brand.Logo == "" || web.settings(t).BrandVersion != 2 {
		t.Fatal("branding missing")
	}
	original.Booking.PickupLocal = "2026-05-31T23:30"
	web.book(t, original)
	report := finance.ReportRequest{Request: create().Request, Kind: "monthly", From: "2026-06-01", To: "2026-06-30"}
	key := read[core.Saved](t, web.call(t, "POST", webAPI+"reports", report, 200))
	run := read[finance.Report](t, web.call(t, "GET", webAPI+"reports/"+key.ID, nil, 200))
	if run.Zone != cfg.ReportZone || len(run.Lines) != 1 || run.Lines[0].Label != "2026-06" {
		t.Fatal("report ignored local pickup boundary")
	}
	guest := apiUser{client: &http.Client{Timeout: 4 * time.Second}, origin: web.origin}
	path := "/api/schedule/concierge"
	hours := read[rides.Schedule](t, guest.call(t, "GET", path, nil, 200))
	if hours.Logo != brand.Logo || !hours.PhoneOptional {
		t.Fatal("widget missed company settings")
	}
	day := hours.FleetNow.Add(48 * time.Hour).Format(time.DateOnly)
	req := rides.BookingRequest{Request: create().Request, Guest: original.Booking.Guest, Pickup: "Sample Plaza", Destination: "Sample mall", Passengers: 1, PickupLocal: day + "T17:59", ServiceID: hours.Services[0].ID}
	guest.call(t, "POST", path, req, 422)
	req.Booker = &rides.Booker{Organization: "Test Health", Name: "Pat", Email: "pat@example.test"}
	req.PickupLocal = day + "T18:00"
	guest.call(t, "POST", path, req, 422)
	req.PickupLocal = day + "T08:00"
	guest.call(t, "POST", path, req, 200)
	queue := read[rides.Inbox](t, web.call(t, "GET", webAPI+"requests", nil, 200))
	if len(queue.Requests) != 1 || queue.Requests[0].Booker == nil || queue.Requests[0].Booker.Email != req.Booker.Email || queue.Requests[0].Booking.AccountID != "" {
		t.Fatal("request lost its contact or granted account access")
	}
}

func TestCustomerRegistrationAndAccountContacts(t *testing.T) {
	db := testDatabase(t)
	admin, desk := account(t, db, "dispatch"), account(t, db, "desk")
	path := webAPI + "directory"
	contact := fleet.Contact{Name: "Terry", Email: "terry@example.test"}
	company := fleet.DirectoryChange{Change: create(), Kind: "account", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Sample Inc"}, SettlementMethods: []string{"Invoice"}, Concierges: []fleet.Contact{contact, contact}}}
	admin.call(t, "PUT", path, company, 422)
	company.Data.Concierges = company.Data.Concierges[:1]
	org := read[core.Saved](t, admin.call(t, "PUT", path, company, 200))
	passenger := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Registered: true, Contact: fleet.Contact{Name: "Guest", LastName: "Sample", Phone: "7805550150", Email: "guest@example.test", Reference: "EXT123"}}}
	desk.call(t, "PUT", path, passenger, 403)
	saved := read[core.Saved](t, admin.call(t, "PUT", path, passenger, 200))
	passenger.Change = save(saved)
	passenger.Data.LastName = "Changed"
	admin.call(t, "PUT", path, passenger, 422)
	passenger.Data.Registered = false
	desk.call(t, "PUT", path, passenger, 403)
	passenger.Data.Registered = true
	passenger.Data.LastName = "Sample"
	passenger.Data.AccountID = org.ID
	desk.call(t, "PUT", path, passenger, 403)
	admin.call(t, "PUT", path, passenger, 200)
	desk.call(t, "POST", webAPI+"billing/search", finance.LedgerFilter{Section: "banking"}, 403)
}
