package server_test

import (
	"strings"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestSettingsDoNotActivateDelivery(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	s := web.settings(t)
	a := &s.Alerts
	a.EmailBooking = true
	a.EmailUnassigned = true
	a.EmailPassenger = true
	invalid := func() {
		web.call(t, "PUT", webAPI+"settings", fleet.UpdateSettings{Settings: s, Request: create().Request}, 422)
	}
	invalid()
	a.DispatchEmails = "desk@example.test\nother@example.test"
	invalid()
	a.DispatchEmails = "desk@example.test, DESK@example.test, admin@example.test"
	a.PassengerEmailReminders = []int{120, 120}
	invalid()
	a.PassengerEmailReminders = []int{1440, 480, 120, 30}
	web.configure(t, s)
	if web.settings(t).Alerts.DispatchEmails != "desk@example.test, admin@example.test" {
		t.Fatal("recipient normalization")
	}
	b := guestBooking("")
	b.Booking.EmailConsent = true
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Guest.Email = "guest@example.test"
	web.book(t, b)
	web.outbox.QueueReminders(t.Context())
	var count int
	if db.QueryRow("SELECT count(*) FROM deliveries").Scan(&count) != nil || count != 0 {
		t.Fatal("settings activated a paused provider")
	}
}

func TestEmailRecipientsConsentAndReminders(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Accepted}
	web, d := account(t, db, "dispatch", core.Providers{Email: sink}), account(t, db, "D1")
	s := web.settings(t)
	s.Alerts.EmailBooking = true
	s.Alerts.EmailUnassigned = true
	s.Alerts.EmailPassenger = true
	s.Alerts.EmailDriver = true
	s.Alerts.PassengerEmailReminders = []int{1440, 480, 120, 30}
	s.Alerts.DriverEmailReminders = []int{30}
	s.Alerts.DispatchEmails = "staff@example.test"
	s.Alerts.IncludeEstimate = true
	s.Alerts.EmailFooter = "Sample office"
	web.configure(t, s)
	drain := func() map[string]int {
		for i := 0; web.outbox.ProcessOne(t.Context()); i++ {
			if i > 10 {
				t.Fatal("outbox did not drain")
			}
		}
		n := map[string]int{}
		for _, m := range sink.letters {
			if !strings.Contains(m.Text, "Sample office") || strings.Contains(m.Text, "Dispatch only") {
				t.Fatal("wrong email body")
			}
			n[m.To+" "+m.Subject]++
			if m.Subject == "Trip confirmation" && !strings.Contains(m.Text, "Estimated fare CAD 12.34") {
				t.Fatal("wrong fare in confirmation")
			}
		}
		sink.letters = nil
		return n
	}
	b := guestBooking("")
	b.Booking.Guest.Email = "passenger@example.test"
	web.book(t, b)
	if n := drain(); n["staff@example.test New unassigned booking"] != 1 || len(n) != 1 {
		t.Fatal("consent or overlapping dispatch rules")
	}
	b = guestBooking(d.id)
	web.book(t, b)
	if n := drain(); len(n) != 1 || n["staff@example.test New booking"] != 1 {
		t.Fatal("driver not opted in")
	}
	if _, err := db.Exec("UPDATE fleet_members SET profile=profile||'{\"email\":\"driver@example.test\"}'::jsonb WHERE id=$1", d.id); err != nil {
		t.Fatal(err)
	}
	prof := read[fleet.DriverProfile](t, d.call(t, "GET", mobileAPI+"profile", nil, 200))
	prof.Preferences.EmailAlerts = true
	prof.Preferences.Reminders = true
	d.call(t, "PUT", mobileAPI+"profile", fleet.UpdateProfile{Change: save(prof.Saved), FirstName: "Sample", Preferences: prof.Preferences}, 200)
	zone, _ := time.LoadLocation("America/Edmonton")
	b = guestBooking(d.id)
	b.Booking.Guest.Email = "passenger@example.test"
	b.Booking.EmailConsent = true
	b.Booking.PickupLocal = time.Now().In(zone).Add(30 * time.Minute).Format("2006-01-02T15:04")
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1234}
	id := web.book(t, b)
	web.book(t, b)
	if n := drain(); len(n) != 3 || n["driver@example.test Ride assigned"] != 1 || n["passenger@example.test Trip confirmation"] != 1 || n["staff@example.test New booking"] != 1 {
		t.Fatalf("wrong booking alerts: %v", n)
	}
	web.outbox.QueueReminders(t.Context())
	web.outbox.QueueReminders(t.Context())
	if n := drain(); len(n) != 2 || n["driver@example.test Upcoming pickup"] != 1 || n["passenger@example.test Trip reminder"] != 1 {
		t.Fatalf("wrong reminder alerts: %v", n)
	}
	web.outbox.QueueReminders(t.Context())
	if len(drain()) != 0 {
		t.Fatal("duplicate reminders")
	}
	b.RequestID = create().RequestID
	next := web.book(t, b)
	web.outbox.QueueReminders(t.Context())
	web.call(t, "POST", dispatchPath+"/"+next+"/cancel", rides.CancelRide{Revision: revision(1), Confirm: true}, 200)
	if len(drain()) != 0 {
		t.Fatal("stale recipient after cancellation")
	}
	if id == next {
		t.Fatal("new request not booked")
	}
	b.RequestID = create().RequestID
	b.Booking.EmailConsent = false
	web.book(t, b)
	web.outbox.QueueReminders(t.Context())
	current := read[fleet.DriverProfile](t, d.call(t, "GET", mobileAPI+"profile", nil, 200))
	current.Contact.Email = "replacement@example.test"
	web.call(t, "PUT", webAPI+"members", fleet.MemberChange{Change: save(current.Saved), Profile: current.Contact, Role: "driver", Username: current.Username}, 200)
	if n := drain(); len(n) != 1 || n["staff@example.test New booking"] != 1 {
		t.Fatal("a driver email change must invalidate the original consent and queued messages")
	}
	after := read[fleet.DriverProfile](t, d.call(t, "GET", mobileAPI+"profile", nil, 200))
	if after.Preferences.EmailAlerts {
		t.Fatal("driver alert consent transferred to a new email address")
	}
}
