package server_test

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestDispatchDriverAndVehicle(t *testing.T) {
	db := testDatabase(t)
	admin, desk, d := account(t, db, "dispatch"), account(t, db, "desk"), account(t, db, "D1")
	cfg := admin.settings(t)
	cfg.Permissions.AnyVehicle = false
	admin.configure(t, cfg)
	if !desk.settings(t).DispatchOnly {
		t.Fatal("dispatcher expected")
	}
	path := webAPI + "drivers/" + d.id
	profile := func() fleet.DriverRecord { return read[fleet.DriverRecord](t, desk.call(t, "GET", path, nil, 200)) }
	before := profile()
	d.call(t, "GET", path, nil, 403)
	desk.call(t, "GET", webAPI+"drivers/unknown", nil, 404)
	v := fleet.DirectoryChange{Change: create(), Kind: "vehicle", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Van A"}, Make: "Example", Model: "Van", Year: 2026, Plate: "TEST-01", Capacity: 4, VehicleType: "Van", Features: []string{"WAV"}}}
	car := read[core.Saved](t, desk.call(t, "PUT", webAPI+"directory", v, 200))
	level := pricing.Rule{Name: "Accessible test", Rates: &core.Rates{Mode: "flat", Base: 990}, Capacity: 5, Requirements: []string{"WAV"}, VehicleTypes: []string{"Van"}, DefaultPayment: "External"}
	svc := read[core.Saved](t, desk.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "service", Data: level}, 200))
	booking := guestBooking(d.id)
	booking.Booking.ServiceID = svc.ID
	desk.call(t, "POST", dispatchPath, booking, 422)
	info := fleet.DriverDetails{Notes: "Private fleet note", City: "Sample City", LockProfile: true, Hired: "2025-12-01", Documents: []fleet.DriverDocument{{Type: "Certification", Expires: "2028-10-02"}}}
	patch := fleet.MemberChange{Change: save(before.Saved), Role: "driver", Username: before.Username, Profile: fleet.Contact{Name: "Sample", LastName: "Driver", Email: "driver@example.test"}, Details: &info, Vehicles: &fleet.VehicleSelection{VehicleID: car.ID, Changes: []fleet.VehicleLink{{ID: car.ID, Assigned: true, Version: car.Version + 1}}}}
	desk.call(t, "PUT", webAPI+"members", patch, 409)
	if profile().Version != before.Version {
		t.Fatal("partial driver write")
	}
	patch.Vehicles.Changes[0].Version = car.Version
	edited := read[core.Saved](t, desk.call(t, "PUT", webAPI+"members", patch, 200))
	desk.call(t, "PUT", webAPI+"members", patch, 200)
	after := profile()
	if after.Version != edited.Version || after.VehicleID != car.ID || after.Profile.Name != "Sample" || !reflect.DeepEqual(after.Details, info) {
		t.Fatalf("incomplete driver profile %+v", after)
	}
	if got := desk.board(t, map[string]string{}).Drivers[0]; got.Name != "Sample Driver" || got.Vehicle != "Van A" {
		t.Fatalf("roster %+v", got)
	}
	b := guestBooking(d.id)
	b.Booking.ServiceID = svc.ID
	b.Booking.Passengers = 5
	desk.call(t, "POST", dispatchPath, b, 422)
	desk.book(t, booking)
	mobile := d.call(t, "GET", mobileAPI+"profile", nil, 200)
	if strings.Contains(string(mobile), info.Notes) {
		t.Fatal("internal notes leaked")
	}
	self := read[fleet.DriverProfile](t, mobile)
	if self.Preferences.VehicleID != car.ID {
		t.Fatal("missing assigned vehicle")
	}
	change := fleet.UpdateProfile{Change: save(self.Saved), FirstName: "Change", LastName: "Driver", Preferences: self.Preferences}
	d.call(t, "PUT", mobileAPI+"profile", change, 422)
	change.FirstName = "Sample"
	change.Preferences.Navigation = "waze"
	d.call(t, "PUT", mobileAPI+"profile", change, 200)
	patch.Change = save(profile().Saved)
	patch.Vehicles = &fleet.VehicleSelection{Changes: []fleet.VehicleLink{{ID: car.ID, Version: car.Version + 1}}}
	desk.call(t, "PUT", webAPI+"members", patch, 409)
	patch.Vehicles = nil
	bad := "data:image/png;base64,invalid"
	patch.Photo = &bad
	desk.call(t, "PUT", webAPI+"members", patch, 422)
	patch.Details = nil
	patch.Photo = nil
	patch.Role = "admin"
	desk.call(t, "PUT", webAPI+"members", patch, 403)
}

func TestDispatchPhoto(t *testing.T) {
	db := testDatabase(t)
	_ = account(t, db, "dispatch")
	desk, d := account(t, db, "desk"), account(t, db, "D1")
	path := webAPI + "drivers/" + d.id
	desk.call(t, "GET", path+"/photo", nil, 404)
	before := read[fleet.DriverRecord](t, desk.call(t, "GET", path, nil, 200))
	var imageData bytes.Buffer
	if err := png.Encode(&imageData, image.NewRGBA(image.Rect(0, 0, 5, 5))); err != nil {
		t.Fatal(err)
	}
	photo := "data:image/png;base64," + base64.StdEncoding.EncodeToString(imageData.Bytes())
	body := fleet.MemberChange{Change: save(before.Saved), Role: "driver", Username: before.Username, Profile: before.Profile, Photo: &photo}
	edited := read[core.Saved](t, desk.call(t, "PUT", webAPI+"members", body, 200))
	team := desk.call(t, "GET", webAPI+"members", nil, 200)
	if bytes.Contains(team, []byte("base64")) {
		t.Fatal("roster should not contain images")
	}
	var url string
	for _, m := range read[fleet.Team](t, team).Members {
		if m.ID == d.id {
			url = m.PhotoURL
		}
	}
	if !strings.HasPrefix(url, path+"/photo?v=") {
		t.Fatalf("photo link missing")
	}
	d.call(t, "GET", url, nil, 403)
	if _, err := png.Decode(bytes.NewReader(desk.call(t, "GET", url, nil, 200))); err != nil {
		t.Fatal(err)
	}
	body.Change = save(edited)
	photo = ""
	desk.call(t, "PUT", webAPI+"members", body, 200)
	desk.call(t, "GET", url, nil, 404)
}

func TestVehicleAndAccountRelationships(t *testing.T) {
	db := testDatabase(t)
	_ = account(t, db, "dispatch")
	desk, driver := account(t, db, "desk"), account(t, db, "D1")
	driver.call(t, "POST", presencePath, rides.Presence{Online: false, PresenceVersion: 1}, 200)
	put := func(r fleet.DirectoryChange) core.Saved {
		return read[core.Saved](t, desk.call(t, "PUT", webAPI+"directory", r, 200))
	}
	v := fleet.DirectoryChange{Change: create(), Kind: "vehicle", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Wagon"}, Make: "Example", Model: "Van", Year: 2026, Plate: "TEST-02", Capacity: 4, DriverID: driver.id}}
	car := put(v)
	self := func() fleet.DriverProfile {
		return read[fleet.DriverProfile](t, driver.call(t, "GET", mobileAPI+"profile", nil, 200))
	}
	if self().Preferences.VehicleID != car.ID {
		t.Fatal("first vehicle not selected")
	}
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 2}, 200)
	v.Change = save(car)
	v.Data.Notes = "Sample vehicle note"
	car = put(v)
	v.Change = save(car)
	v.Data.DriverID = ""
	desk.call(t, "PUT", webAPI+"directory", v, 409)
	driver.call(t, "POST", presencePath, rides.Presence{Online: false, PresenceVersion: 3}, 200)
	v.Change = save(car)
	put(v)
	if self().Preferences.VehicleID != "" {
		t.Fatal("vehicle detached but remained selected")
	}
	accountID := put(fleet.DirectoryChange{Change: create(), Kind: "account", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Sample account"}, SettlementMethods: []string{"External"}}})
	customer := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Rider", LastName: "Test", Phone: "7805550123"}}}
	person := put(customer)
	link := fleet.MembershipChange{Request: create().Request, AccountID: accountID.ID, AccountVersion: accountID.Version, CustomerID: person.ID, CustomerVersion: person.Version}
	joined := read[core.Saved](t, desk.call(t, "PUT", webAPI+"directory/membership", link, 200))
	desk.call(t, "PUT", webAPI+"directory/membership", link, 200)
	link.Request = create().Request
	link.Remove = true
	desk.call(t, "PUT", webAPI+"directory/membership", link, 409)
	link.CustomerVersion = joined.Version
	desk.call(t, "PUT", webAPI+"directory/membership", link, 200)
	r := read[fleet.Directory](t, desk.call(t, "GET", webAPI+"directory?kind=customer", nil, 200))
	if !reflect.DeepEqual(customer.Data, r.Records[0].Data) {
		t.Fatal("membership modified customer data")
	}
}

func TestKeepSharedVehicle(t *testing.T) {
	db := testDatabase(t)
	admin, desk, driver := account(t, db, "dispatch"), account(t, db, "desk"), account(t, db, "D1")
	cfg := admin.settings(t)
	cfg.Permissions.AnyVehicle = true
	admin.configure(t, cfg)
	driver.call(t, "POST", presencePath, rides.Presence{Online: false, PresenceVersion: 1}, 200)
	put := func(plate string) core.Saved {
		c := fleet.DirectoryChange{Change: create(), Kind: "vehicle", Data: fleet.Entry{
			Status: "active", Contact: fleet.Contact{Name: plate}, Make: "Example", Model: "Van", Year: 2025, Plate: plate, Capacity: 5,
		}}
		return read[core.Saved](t, desk.call(t, "PUT", webAPI+"directory", c, 200))
	}
	a, b := put("SHARED"), put("ADDED")
	get := func() fleet.DriverProfile {
		return read[fleet.DriverProfile](t, driver.call(t, "GET", mobileAPI+"profile", nil, 200))
	}
	before := get()
	driver.call(t, "PUT", mobileAPI+"profile", fleet.UpdateProfile{Change: save(before.Saved), FirstName: "Sample", Preferences: fleet.Preferences{Navigation: "system", VehicleID: a.ID}}, 200)
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 2}, 200)
	record := read[fleet.DriverRecord](t, desk.call(t, "GET", webAPI+"drivers/"+driver.id, nil, 200))
	change := fleet.MemberChange{Change: save(record.Saved), Role: "driver", Username: record.Username, Profile: record.Profile,
		Vehicles: &fleet.VehicleSelection{VehicleID: a.ID, Changes: []fleet.VehicleLink{{ID: b.ID, Version: b.Version, Assigned: true}}}}
	desk.call(t, "PUT", webAPI+"members", change, 200)
	after := get()
	if after.Preferences.VehicleID != a.ID {
		t.Fatal("additional link changed primary vehicle")
	}
	change.Change = save(after.Saved)
	change.Vehicles = &fleet.VehicleSelection{VehicleID: b.ID, Changes: []fleet.VehicleLink{}}
	desk.call(t, "PUT", webAPI+"members", change, 409)
}

func TestWeeklyAndDriverReports(t *testing.T) {
	db := testDatabase(t)
	admin, desk, d := account(t, db, "dispatch"), account(t, db, "desk"), account(t, db, "D1")
	cfg := admin.settings(t)
	cfg.Billing.Commission = core.Commission{Enabled: true, Subtotal: 3000}
	cfg.Permissions.ViewCommission = true
	admin.configure(t, cfg)
	path := webAPI + "drivers/" + d.id
	profile := read[fleet.DriverRecord](t, desk.call(t, "GET", path, nil, 200))
	patch := fleet.MemberChange{Change: save(profile.Saved), Role: "driver", Username: profile.Username, Profile: profile.Profile, Details: &fleet.DriverDetails{Commission: &core.Commission{Enabled: true, Subtotal: 4500}}}
	desk.call(t, "PUT", webAPI+"members", patch, 200)
	weeks := func() finance.WeeklyReports {
		return read[finance.WeeklyReports](t, desk.call(t, "GET", webAPI+"reports/weekly", nil, 200))
	}
	data := weeks()
	if len(data.Weeks) != 6 || data.Zone != "America/Edmonton" {
		t.Fatalf("week count and zone %+v", data)
	}
	w := data.Weeks[0]
	first, _ := time.Parse(time.DateOnly, w.From)
	if first.Weekday() != time.Sunday || first.AddDate(0, 0, 6).Format(time.DateOnly) != w.To || len(w.Daily) != 7 {
		t.Fatal("wrong week boundaries")
	}
	customer := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Passenger", LastName: "P1", Phone: "555-0100"}}}
	person := read[core.Saved](t, desk.call(t, "PUT", webAPI+"directory", customer, 200))
	for i, day := range []string{data.Weeks[1].To, w.From, w.To} {
		b := guestBooking(d.id)
		b.Booking.CustomerID = person.ID
		b.Booking.PickupLocal = day + "T23:59"
		b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1000}
		id := desk.book(t, b)
		if m := d.work(t).Mine[0]; m.Commission == nil || *m.Commission != 450 {
			t.Fatalf("driver estimate %v", m.Commission)
		}
		if i == 2 {
			desk.call(t, "POST", dispatchPath+"/"+id+"/cancel", rides.CancelRide{Revision: revision(1), Confirm: true}, 200)
			continue
		}
		version := d.progress(t, id, 1)
		d.call(t, "POST", driverPath+id+"/close", rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version), ExpectedDriverID: d.id}, Confirm: true}, 200)
		desk.call(t, "POST", dispatchPath+"/"+id+"/rating", rides.PostRating{Request: create().Request, Stars: 5 - i, DriverID: d.id}, 200)
		d.call(t, "POST", driverPath+id+"/rating", rides.PostRating{Request: create().Request, Stars: 1, DriverID: d.id}, 200)
	}
	data = weeks()
	w = data.Weeks[0]
	if w.Completed != 1 || w.Canceled != 1 || w.DispatchCanceled != 1 || w.DriverCanceled != 0 || w.Billed != 1000 || w.Daily[0] != 1000 || w.ReturningCustomers != 1 || w.NewCustomers != 0 || data.Weeks[1].NewCustomers != 1 || data.Weeks[1].Daily[6] != 1000 {
		t.Fatalf("weekly aggregation %+v", data)
	}
	if len(read[finance.ReportList](t, desk.call(t, "GET", webAPI+"reports", nil, 200)).Runs) != 0 {
		t.Fatal("reading charts wrote report history")
	}
	for _, kind := range []string{"trips", "drivers"} {
		run := read[core.Saved](t, desk.call(t, "POST", webAPI+"reports", finance.ReportRequest{Request: create().Request, From: w.From, To: w.To, Kind: kind}, 200))
		report := read[finance.Report](t, desk.call(t, "GET", webAPI+"reports/"+run.ID, nil, 200))
		if len(report.Lines) == 0 || report.Lines[0].Billed != w.Billed || report.Lines[0].Commission != 450 {
			t.Fatalf("snapshot differs from chart %+v", report)
		}
	}
	ratings := read[fleet.DriverRatings](t, desk.call(t, "GET", path+"/ratings", nil, 200))
	if len(ratings.Items) != 2 || ratings.Count != 2 || ratings.Average != 4.5 {
		t.Fatal("rider ratings included in driver average")
	}
	history := read[fleet.DriverHistory](t, desk.call(t, "GET", path+"/history?kind=rides&from="+w.From+"&to="+w.To, nil, 200))
	if len(history.Rides) != 2 || history.Rides[0].Commission == nil || *history.Rides[0].Commission != 450 {
		t.Fatalf("driver history %+v", history)
	}
	desk.call(t, "GET", path+"/history?kind=online&from="+w.To+"&to="+w.From, nil, 422)
	d.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 1}, 200)
	d.call(t, "POST", presencePath, rides.Presence{Online: false, PresenceVersion: 2}, 200)
	now := time.Now().UTC()
	interval := path + "/history?kind=online&from=" + now.AddDate(0, 0, -1).Format(time.DateOnly) + "&to=" + now.AddDate(0, 0, 1).Format(time.DateOnly)
	online := read[fleet.DriverHistory](t, desk.call(t, "GET", interval, nil, 200))
	if len(online.Online) != 1 || !online.Online[0].End.After(online.Online[0].Start) {
		t.Fatalf("heartbeat not coalesced %+v", online)
	}

	// Correcting a closed ride can change its assigned driver, but cannot give
	// another driver the posted commission or feedback.
	other := account(t, db, "D2")
	id := history.Rides[0].RideID
	closed := desk.details(t, id)
	desk.call(t, "PUT", dispatchPath+"/"+id, rides.UpdateRide{Revision: revision(closed.Version), Booking: closed.Booking, DriverID: other.id}, 200)
	run := read[core.Saved](t, desk.call(t, "POST", webAPI+"reports", finance.ReportRequest{Request: create().Request, From: w.From, To: w.To, Kind: "drivers"}, 200))
	revenue := read[finance.Report](t, desk.call(t, "GET", webAPI+"reports/"+run.ID, nil, 200))
	if len(revenue.Lines) != 1 || revenue.Lines[0].DriverID != d.id || revenue.Lines[0].Billed != 1000 || revenue.Lines[0].Commission != 450 {
		t.Fatalf("correction transferred posted revenue %+v", revenue.Lines)
	}
	otherPath := webAPI + "drivers/" + other.id
	if got := read[fleet.DriverRatings](t, desk.call(t, "GET", otherPath+"/ratings", nil, 200)); got.Count != 0 {
		t.Fatal("feedback transferred to a different driver")
	}
	if got := read[fleet.DriverRatings](t, desk.call(t, "GET", path+"/ratings", nil, 200)); got.Count != 2 || got.Average != 4.5 {
		t.Fatal("feedback lost after correction")
	}
	got := read[fleet.DriverHistory](t, desk.call(t, "GET", otherPath+"/history?kind=rides&from="+w.From+"&to="+w.To, nil, 200))
	if len(got.Rides) != 1 || got.Rides[0].RideID != id || got.Rides[0].Commission != nil {
		t.Fatalf("unexpected reassigned ride %+v", got)
	}
	past := read[rides.History](t, other.call(t, "GET", mobileAPI+"history", nil, 200))
	if len(past.Rides) != 1 || past.Rides[0].Commission != nil || past.Rides[0].Stars != nil {
		t.Fatal("driver history showed another driver's commission or rating")
	}
}
