package server_test

import (
	"crypto/rand"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

const webAPI = "/api/dispatch/"
const mobileAPI = "/api/driver/"

func create() core.Change { return core.Change{Request: core.Request{RequestID: rand.Text()}} }
func save(r core.Saved) core.Change {
	return core.Change{Request: create().Request, ID: r.ID, Version: r.Version}
}
func (u apiUser) settings(t *testing.T) core.FleetSettings {
	return read[core.FleetSettings](t, u.call(t, "GET", webAPI+"settings", nil, 200))
}
func (u apiUser) configure(t *testing.T, c core.FleetSettings) {
	b := fleet.UpdateSettings{Request: create().Request, Settings: c}
	u.call(t, "PUT", webAPI+"settings", b, 200)
	u.call(t, "PUT", webAPI+"settings", b, 200)
	b.Request = create().Request
	u.call(t, "PUT", webAPI+"settings", b, 409)
}
func (u apiUser) work(t *testing.T) rides.Work {
	return read[rides.Work](t, u.call(t, "GET", workPath, nil, 200))
}
func (u apiUser) book(t *testing.T, b rides.CreateRide) string {
	return read[rides.Changed](t, u.call(t, "POST", dispatchPath, b, 200)).ID
}

func TestFleetPolicyAndForceOffline(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	c := web.settings(t)
	if c.UseLocalMaps {
		t.Fatal("the default must respect the configured map provider")
	}
	c.UseLocalMaps = true
	c.Permissions.RadiusKm = 1
	c.Permissions.ViewDestination = true
	web.configure(t, c)
	d.call(t, "GET", webAPI+"directory", nil, 403)
	b := guestBooking("")
	b.Booking.PickupPoint = &core.Point{Latitude: 53.54, Longitude: -113.49}
	id := web.book(t, b)
	claim := driverPath + id + "/claim"
	if len(d.work(t).Available) != 0 {
		t.Fatal("radius without GPS")
	}
	d.call(t, "POST", claim, revision(1), 409)
	ping := rides.Presence{Online: true, PresenceVersion: 1, Location: &rides.Location{Latitude: 53.6, Longitude: -113.49, SampledAt: time.Now().UTC()}}
	d.call(t, "POST", presencePath, ping, 200)
	if len(d.work(t).Available) != 0 {
		t.Fatal("outside radius")
	}
	d.call(t, "POST", claim, revision(1), 409)
	ping.PresenceVersion++
	ping.Location.Latitude = 53.5401
	ping.Location.SampledAt = time.Now().UTC().Add(time.Second)
	d.call(t, "POST", presencePath, ping, 200)
	if w := d.work(t); len(w.Available) != 1 || w.Available[0].Destination == "" {
		t.Fatal("pinned preview")
	}
	c = web.settings(t)
	if !c.UseLocalMaps {
		t.Fatal("local Dispatch map preference was lost")
	}
	c.Permissions.AcceptJobs = false
	web.configure(t, c)
	d.call(t, "POST", claim, revision(1), 422)
	stop := fleet.StopShift{Request: create().Request, ID: d.id, PresenceVersion: 2, Confirm: true}
	web.call(t, "POST", webAPI+"members/offline", stop, 409)
	stop.PresenceVersion = 3
	web.call(t, "POST", webAPI+"members/offline", stop, 200)
	if w := d.work(t); w.Online || !w.ForcedOffline || len(w.Available) > 0 {
		t.Fatal("forced offline was not persisted")
	}
	ping.PresenceVersion = 4
	d.call(t, "POST", presencePath, ping, 409)
	ping.Start = true
	d.call(t, "POST", presencePath, ping, 200)
	if !d.work(t).Online {
		t.Fatal("explicit restart")
	}
}

func TestRememberedLocationIsForMapsOnly(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	policy := web.settings(t)
	policy.Permissions.RadiusKm = 1
	web.configure(t, policy)
	here := core.Point{Latitude: 53.54, Longitude: -113.49}
	b := guestBooking("")
	b.Booking.PickupPoint = &here
	web.book(t, b)
	fix := &rides.Location{Latitude: here.Latitude, Longitude: here.Longitude, SampledAt: time.Now().UTC()}
	ping := rides.Presence{Online: true, PresenceVersion: 1, Location: fix, RememberLocation: true}
	driver.call(t, "POST", presencePath, ping, 200)
	if len(driver.work(t).Available) != 1 {
		t.Fatal("no nearby job with live fix")
	}
	driver.call(t, "POST", presencePath, rides.Presence{PresenceVersion: 2}, 200)
	for _, online := range []bool{false, true} {
		if online {
			driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 3}, 200)
		}
		d := web.board(t, map[string]string{}).Drivers[0]
		if d.Online != online || d.Location != nil || d.LastLocation == nil || !d.LastLocation.SampledAt.Equal(fix.SampledAt) || len(driver.work(t).Available) != 0 {
			t.Fatal("last map fix treated as live or lost")
		}
	}
	for _, m := range read[fleet.Team](t, web.call(t, "GET", webAPI+"members", nil, 200)).Members {
		if m.ID == driver.id {
			body := fleet.MemberChange{Change: save(m.Saved), Profile: m.Profile, Disabled: true, Role: m.Role, Username: m.Username}
			receipt := read[core.Saved](t, web.call(t, "PUT", webAPI+"members", body, 200))
			if len(web.board(t, map[string]string{}).Drivers) != 0 {
				t.Fatal("suspended pin visible")
			}
			body.Disabled = false
			body.Change = save(receipt)
			web.call(t, "PUT", webAPI+"members", body, 200)
			if web.board(t, map[string]string{}).Drivers[0].LastLocation != nil {
				t.Fatal("pin survived suspension")
			}
			return
		}
	}
	t.Fatal("driver missing")
}

func TestStaffAccess(t *testing.T) {
	db := testDatabase(t)
	admin := account(t, db, "dispatch")
	desk := account(t, db, "desk")
	if !desk.settings(t).DispatchOnly || admin.settings(t).DispatchOnly {
		t.Fatal("unlisted web user elevated or first admin restricted")
	}
	team := read[fleet.Team](t, desk.call(t, "GET", webAPI+"members", nil, 200))
	if len(team.Members) != 1 || !team.Members[0].Self || !team.Members[0].DispatchOnly {
		t.Fatal("staff roster exposed")
	}
	desk.book(t, guestBooking(""))
	c := admin.settings(t)
	cfg := fleet.UpdateSettings{Request: create().Request, Settings: c}
	desk.call(t, "PUT", webAPI+"settings", cfg, 403)
	only := false
	m := team.Members[0]
	body := fleet.MemberChange{Change: save(m.Saved), Profile: m.Profile, Role: m.Role, Username: m.Username, DispatchOnly: &only}
	desk.call(t, "PUT", webAPI+"members", body, 403)
	response := read[core.Saved](t, admin.call(t, "PUT", webAPI+"members", body, 200))
	if desk.settings(t).DispatchOnly {
		t.Fatal("promotion unavailable")
	}
	desk.call(t, "PUT", webAPI+"settings", cfg, 200)
	only = true
	body.Change = save(response)
	desk.call(t, "PUT", webAPI+"members", body, 409)
	admin.call(t, "PUT", webAPI+"members", body, 200)
	desk.call(t, "PUT", webAPI+"settings", cfg, 403)
	body.Change = create()
	body.Profile.Email = "staff@example.test"
	body.Username = "new-operator"
	desk.call(t, "PUT", webAPI+"members", body, 403)
	admin.call(t, "PUT", webAPI+"members", body, 200)
}

func TestDirectoryAndVehicles(t *testing.T) {
	db := testDatabase(t)
	web, d, other := account(t, db, "dispatch"), account(t, db, "D1"), account(t, db, "D2")
	path := webAPI + "directory"
	rec := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Guest", LastName: "P1", Phone: "+1 (780) 555-0100"}}}
	contact := read[core.Saved](t, web.call(t, "PUT", path, rec, 200))
	rec.Change = create()
	rec.Data.Phone = "7805550100"
	web.call(t, "PUT", path, rec, 409)
	rec.Change = save(contact)
	rec.Archived = true
	web.call(t, "PUT", path, rec, 200)
	b := guestBooking("")
	b.Booking.CustomerID = contact.ID
	web.call(t, "POST", dispatchPath, b, 422)
	v := fleet.DirectoryChange{Change: create(), Kind: "vehicle", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Unit 01"}, Make: "Example", Model: "Van", Year: 2025, Capacity: 1, Plate: "EX-01"}}
	vehicle := read[core.Saved](t, web.call(t, "PUT", path, v, 200))
	c := web.settings(t)
	c.Permissions.RequireVehicle = true
	web.configure(t, c)
	for _, u := range []apiUser{d, other} {
		p := read[fleet.DriverProfile](t, u.call(t, "GET", mobileAPI+"profile", nil, 200))
		if len(p.Vehicles) != 1 || p.ID != u.id {
			t.Fatal("vehicle or identity missing")
		}
		edit := fleet.UpdateProfile{Change: save(p.Saved), FirstName: "Driver", Preferences: fleet.Preferences{Navigation: "system", VehicleID: vehicle.ID}}
		u.call(t, "PUT", mobileAPI+"profile", edit, 200)
	}
	ping := rides.Presence{PresenceVersion: 2, Online: true, Start: true}
	d.call(t, "POST", presencePath, ping, 200)
	other.call(t, "POST", presencePath, ping, 422)
	current := read[fleet.DriverProfile](t, d.call(t, "GET", mobileAPI+"profile", nil, 200))
	editOnline := fleet.UpdateProfile{Change: save(current.Saved), FirstName: "Driver", Preferences: fleet.Preferences{Navigation: "system"}}
	d.call(t, "PUT", mobileAPI+"profile", editOnline, 422)
	id := web.book(t, guestBooking(""))
	d.call(t, "POST", driverPath+id+"/claim", revision(1), 409)
	if len(d.work(t).Available) != 0 {
		t.Fatal("vehicle too small")
	}
	v.Change = save(vehicle)
	v.Archived = true
	web.call(t, "PUT", path, v, 409)
	team := read[fleet.Team](t, web.call(t, "GET", webAPI+"members", nil, 200))
	for _, m := range team.Members {
		if m.ID != d.id && !m.Self {
			continue
		}
		edit := fleet.MemberChange{Change: save(m.Saved), Profile: m.Profile, Disabled: true, Role: m.Role, Username: m.Username}
		if m.Self {
			web.call(t, "PUT", webAPI+"members", edit, 409)
		} else {
			web.call(t, "PUT", webAPI+"members", edit, 200)
		}
	}
	d.call(t, "GET", workPath, nil, 401)
	d.call(t, "GET", "/api/auth/session", nil, 401)
	d.call(t, "POST", "/api/auth/device", map[string]any{}, 200)
	d.call(t, "POST", "/api/auth/device/poll", map[string]any{}, 403)
	d.call(t, "GET", "/api/auth/session", nil, 401)
}

func TestImportsAndRestore(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	a, b := guestBooking("").Booking, guestBooking("").Booking
	b.Guest.Phone = "invalid"
	body := rides.Upload{Request: create().Request, Confirm: true, Bookings: []rides.Booking{a, b}}
	web.call(t, "POST", webAPI+"uploads", body, 422)
	if len(web.board(t, map[string]string{}).Rows) > 0 {
		t.Fatal("partial import")
	}
	body.Bookings[1] = a
	var id string
	for range 2 {
		id = read[rides.ImportResult](t, web.call(t, "POST", webAPI+"uploads", body, 200)).IDs[0]
	}
	if got := web.board(t, map[string]string{}); len(got.Rows) != 2 || got.Rows[0].Source != "Upload" {
		t.Fatal("duplicate or wrong source")
	}
	if len(read[rides.ImportHistory](t, web.call(t, "GET", webAPI+"uploads", nil, 200)).Batches) != 1 {
		t.Fatal("history")
	}
	archive := rides.ArchiveRide{Revision: revision(1), Confirm: true, Archived: true}
	route := dispatchPath + "/" + id
	web.call(t, "POST", route+"/archive", archive, 409)
	web.call(t, "POST", route+"/cancel", rides.CancelRide{Revision: revision(1), Confirm: true}, 200)
	archive.Revision = revision(2)
	web.call(t, "POST", route+"/archive", archive, 200)
	if len(web.board(t, map[string]string{"status": "deleted"}).Rows) != 1 || len(web.board(t, map[string]string{"status": "canceled"}).Rows) != 0 {
		t.Fatal("archive filter")
	}
	archive.Revision = revision(3)
	archive.Archived = false
	web.call(t, "POST", route+"/archive", archive, 200)
	if got := web.details(t, id); got.Archived || got.Progress != "canceled" || got.Billing != "void" {
		t.Fatal("restore must not reopen billing")
	}
}

func TestQuoteRulesAndSnapshot(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	add := func(kind string, rule pricing.Rule) core.Saved {
		return read[core.Saved](t, web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: kind, Data: rule}, 200))
	}
	service := add("service", pricing.Rule{Name: "Shuttle", Capacity: 4, DefaultPayment: "Cash", Rates: &core.Rates{Mode: "flat", Base: 5000}})
	point := &core.Point{Latitude: 53.54, Longitude: -113.49}
	zone := add("zone", pricing.Rule{Name: "Centre", Center: point, RadiusMeters: 1000})
	group := pricing.Rule{Name: "Inside", ServiceID: service.ID, PickupZone: zone.ID, Rates: &core.Rates{Mode: "custom", Base: 1000, Distance: 200, Duration: 300, Interval: 15, Tax: 500, ExtraPassenger: 100},
		Fees: []pricing.TimedFee{{EndMinute: 1440, Days: []int{}, Surcharge: core.Surcharge{Label: "Ramp", Amount: 100, Taxable: true}}}}
	rate := add("group", group)
	add("coupon", pricing.Rule{Name: "TEST", Percent: 1000, PickupZone: zone.ID})
	b := guestBooking("")
	b.Booking.ServiceID = service.ID
	b.Booking.Coupon = "test"
	b.Booking.Payment = "Cash"
	b.Booking.PickupPoint = point
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.DistanceMeters = 2000
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.DurationMinutes = 15
	outside := b.Booking
	outside.PickupPoint = nil
	web.call(t, "POST", webAPI+"quote", outside, 422)
	outside.PickupPoint = &core.Point{Latitude: 53.63, Longitude: -113.52}
	web.call(t, "POST", webAPI+"quote", outside, 422)
	quote := read[core.Fare](t, web.call(t, "POST", webAPI+"quote", b.Booking, 200))
	if quote.Charges.Total != 1806 || quote.Source != "Inside" {
		t.Fatalf("bad fare %+v", quote)
	}
	id := web.book(t, b)
	group.Rates.Base = 7000
	web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: save(rate), Kind: "group", Data: group}, 200)
	r := web.details(t, id)
	r.Booking.InternalNotes = "Office"
	r.Booking.Stops = []core.Stop{}
	r.Booking.Surcharges = []core.Surcharge{}
	web.call(t, "PUT", dispatchPath+"/"+id, rides.UpdateRide{Revision: revision(1), Booking: r.Booking}, 200)
	if r = web.details(t, id); r.Fare.Charges.Total != 1806 || !strings.Contains(r.Booking.Service, "Shuttle") {
		t.Fatal("unexpected repricing")
	}
}

func TestGuestIntakeDoesNotAutomaticallyDispatch(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	anon := apiUser{client: &http.Client{Timeout: 4 * time.Second}, origin: web.origin}
	route := "/api/schedule/customer"
	anon.call(t, "GET", route, nil, 404)
	anon.call(t, "GET", webAPI+"requests", nil, 401)
	settings := web.settings(t)
	settings.CustomerWidget.Enabled = true
	web.configure(t, settings)
	anon.call(t, "GET", "/api/schedule/concierge", nil, 404)
	ss := read[rides.Schedule](t, anon.call(t, "GET", route, nil, 200))
	if len(ss.Services) != 1 {
		t.Fatal("public service not available")
	}
	b := guestBooking("").Booking
	req := rides.BookingRequest{Request: create().Request, Guest: b.Guest, Pickup: b.Pickup, Destination: b.Destination, Passengers: 1, PickupLocal: "2020-12-01T10:30", ServiceID: ss.Services[0].ID}
	anon.call(t, "POST", route, req, 422)
	req.PickupLocal = ss.FleetNow.Add(48*time.Hour).Format("2006-01-02") + "T12:15"
	receipt := read[core.Saved](t, anon.call(t, "POST", route, req, 200))
	anon.call(t, "POST", route, req, 200)
	inbox := read[rides.Inbox](t, web.call(t, "GET", webAPI+"requests", nil, 200))
	if len(inbox.Requests) != 1 || inbox.Requests[0].ID != receipt.ID || len(web.board(t, map[string]string{}).Rows) != 0 {
		t.Fatal("duplicate or premature dispatch")
	}
	input := guestBooking("")
	input.Booking = inbox.Requests[0].Booking
	input.IntakeID = receipt.ID
	id := web.book(t, input)
	if web.details(t, id).Source != "Customer" {
		t.Fatal("intake attribution")
	}
	input.RequestID = rand.Text()
	web.call(t, "POST", dispatchPath, input, 409)
	web.call(t, "POST", webAPI+"requests/decline", rides.DeclineRequest{Request: create().Request, ID: receipt.ID, Confirm: true}, 409)
	if len(web.board(t, map[string]string{}).Rows) != 1 {
		t.Fatal("double approval")
	}
}

func TestConversationReassignmentAndDriverHistory(t *testing.T) {
	db := testDatabase(t)
	web, d1, d2 := account(t, db, "dispatch"), account(t, db, "D1"), account(t, db, "D2")
	trip := guestBooking(d1.id)
	id := web.book(t, trip)
	phone := driverPath + id
	desk := dispatchPath + "/" + id
	post := rides.PostMessage{Request: create().Request, DriverID: d1.id, Body: "Example message"}
	web.call(t, "POST", desk+"/messages", post, 200)
	web.call(t, "POST", desk+"/messages", post, 200)
	d2.call(t, "GET", phone+"/thread", nil, 404)
	if d1.work(t).Mine[0].Messages != 1 {
		t.Fatal("duplicate message")
	}
	d1.call(t, "POST", phone+"/messages", post, 200)
	d1.call(t, "GET", webAPI+"activity", nil, 403)
	alerts := read[rides.Activity](t, web.call(t, "GET", webAPI+"activity", nil, 200))
	if alerts.NeedsReply != 1 || len(alerts.Threads) != 1 || alerts.Threads[0].RideID != id || !alerts.Threads[0].FromDriver || alerts.LatestMessage == 0 {
		t.Fatal("missing dispatch activity")
	}
	web.call(t, "PUT", desk, rides.UpdateRide{Revision: revision(1), Booking: trip.Booking, DriverID: d2.id}, 200)
	d1.call(t, "GET", phone+"/thread", nil, 404)
	post.Request = create().Request
	web.call(t, "POST", desk+"/messages", post, 409)
	if len(read[rides.Thread](t, d2.call(t, "GET", phone+"/thread", nil, 200)).Messages) > 0 {
		t.Fatal("replacement has old conversation")
	}
	if len(read[rides.Thread](t, web.call(t, "GET", desk+"/thread", nil, 200)).Messages) != 2 {
		t.Fatal("missing log")
	}
	edit := rides.ChangeTrip{DriverRevision: rides.DriverRevision{Revision: revision(2)}, Action: "reject", Confirm: true}
	d2.call(t, "POST", phone+"/actions", edit, 422)
	edit.Action = "update"
	edit.Destination = "Community centre"
	edit.Notes = "Updated driver notes"
	edit.Stops = []core.Stop{{Address: "East gate"}}
	d2.call(t, "POST", phone+"/actions", edit, 200)
	event := web.details(t, id).Events[2]
	if event.Role != "Driver" || event.Author != "D2" || event.Action != "driver_updated" || strings.Join(event.Fields, ",") != "Stops,Destination,Driver notes" {
		t.Fatalf("unexpected ride history for %s %s: %s %v", event.Role, event.Author, event.Action, event.Fields)
	}
	for i, step := range []string{"en_route", "arrived", "in_progress"} {
		d2.call(t, "POST", phone+"/progress", rides.AdvanceRide{Revision: revision(3 + i), Progress: step, OccurredAt: time.Now().UTC()}, 200)
	}
	edit.Action = "stop"
	edit.Revision = revision(6)
	d2.call(t, "POST", phone+"/actions", edit, 200)
	if web.details(t, id).StopsDone != 1 {
		t.Fatal("stop missing")
	}
	d2.call(t, "POST", phone+"/progress", rides.AdvanceRide{Revision: revision(7), Progress: "completed", OccurredAt: time.Now().UTC()}, 200)
	d2.call(t, "POST", phone+"/close", revision(8), 422)
	if !web.details(t, id).ReviewFare {
		t.Fatal("destination change did not require review")
	}
	review := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(8)}, Confirm: true}
	web.call(t, "POST", desk+"/close", review, 422)
	review.Adjustments.ReviewNote = "Checked revised route"
	web.call(t, "POST", desk+"/close", review, 200)
	rating := rides.PostRating{Request: create().Request, Stars: 5, DriverID: d2.id}
	d1.call(t, "POST", phone+"/rating", rating, 409)
	d2.call(t, "POST", phone+"/rating", rating, 200)
	web.call(t, "POST", desk+"/rating", rating, 200)
	h := read[rides.History](t, d2.call(t, "GET", mobileAPI+"history", nil, 200))
	if len(h.Rides) != 1 || h.Rides[0].Stars == nil || *h.Rides[0].Stars != 5 || !h.Rides[0].Rated {
		t.Fatal("ratings missing")
	}
	if len(read[rides.History](t, d1.call(t, "GET", mobileAPI+"history", nil, 200)).Rides) > 0 {
		t.Fatal("another driver's history")
	}
}

func TestMileageMinimumTimeWindowAndCouponDates(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	rule := pricing.Rule{Name: "Meter", Capacity: 4, DefaultPayment: "Cash",
		Rates: &core.Rates{Mode: "custom", Unit: "mile", Base: 200, Minimum: 950, Distance: 500, Duration: 300, Interval: 15},
		Fees:  []pricing.TimedFee{{StartMinute: 480, EndMinute: 540, Days: []int{5}, Surcharge: core.Surcharge{Label: "Friday", Amount: 99}}}}
	level := read[core.Saved](t, web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "service", Data: rule}, 200))
	coupon := pricing.Rule{Name: "DAY", Amount: 101, Starts: "2026-12-25", Ends: "2026-12-25", ServiceID: level.ID}
	web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "coupon", Data: coupon}, 200)
	b := guestBooking("").Booking
	b.ServiceID = level.ID
	b.Coupon = "day"
	b.DistanceMeters = 1609
	b.DurationMinutes = 15
	b.PickupLocal = "2026-12-25T08:00"
	quote := func(want int) {
		t.Helper()
		result := read[core.Fare](t, web.call(t, "POST", webAPI+"quote", b, 200))
		if result.Charges.Total != want {
			t.Fatalf("total wanted %d got %+v", want, result.Charges)
		}
	}
	quote(998)
	b.PickupLocal = "2026-12-25T09:00"
	quote(899)
	b.DistanceMeters = 1
	quote(849)
	b.PickupLocal = "2026-12-26T08:00"
	web.call(t, "POST", webAPI+"quote", b, 422)
	b.Coupon = ""
	quote(950)
	b.Rates = &core.Rates{Mode: "custom", Duration: 9999999, Interval: 1}
	b.DurationMinutes = 10080
	web.call(t, "POST", webAPI+"quote", b, 422)
}
