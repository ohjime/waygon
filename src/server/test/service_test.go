package server_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestServiceOrderInputAndArchive(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	path := webAPI + "pricing"
	catalog := func() []pricing.PriceRule { return read[pricing.Catalog](t, web.call(t, "GET", path, nil, 200)).Rules }
	original := catalog()[0].Saved
	service := pricing.Rule{Name: "Local", Rates: &core.Rates{Mode: "flat", Base: 1200}, Capacity: 4, DefaultPayment: "Cash", Inputs: []core.RideInput{{Name: "Entrance", Kind: "Dropdown", Options: []string{"North", "East"}, Required: true}}}
	add := pricing.PriceChange{Change: create(), Kind: "service", Data: service}
	level := read[core.Saved](t, web.call(t, "PUT", path, add, 200))
	order := pricing.ServiceOrder{Request: create().Request, Levels: []core.Saved{level, level}}
	web.call(t, "PUT", path+"/order", order, 422)
	order.Levels[1] = original
	web.call(t, "PUT", path+"/order", order, 200)
	web.call(t, "PUT", path+"/order", order, 200)
	order.Request = create().Request
	web.call(t, "PUT", path+"/order", order, 409)
	first := catalog()[0]
	if first.ID != level.ID || first.Version != 2 {
		t.Fatal("service order")
	}
	b := guestBooking("")
	b.Booking.ServiceID = first.ID
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Answers = []core.Answer{{Name: "Entrance", Value: "South"}}
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Answers[0].Value = "East"
	id := web.book(t, b)
	if web.details(t, id).Booking.Answers[0].Value != "East" {
		t.Fatal("answer missing")
	}
	del := pricing.PriceChange{Change: save(first.Saved), Kind: "service", Data: pricing.Rule{Name: "Ignore edited payload"}, Archived: true}
	web.call(t, "PUT", path, del, 200)
	for _, r := range catalog() {
		if r.ID == level.ID && (!r.Archived || r.Data.Name != "Local" || len(r.Data.Inputs) != 1) {
			t.Fatal("archive overwrote rule")
		}
	}
}

func TestOnDemandOnly(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	cfg := web.settings(t)
	cfg.CustomerWidget.Enabled = true
	web.configure(t, cfg)
	level := pricing.Rule{Name: "Now", Rates: &core.Rates{Mode: "flat", Base: 1000}, Capacity: 3, OnDemandOnly: true, DefaultPayment: "External"}
	svc := read[core.Saved](t, web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "service", Data: level}, 200))
	guest := apiUser{client: &http.Client{Timeout: 4 * time.Second}, origin: web.origin}
	path := "/api/schedule/customer"
	b := guestBooking("")
	req := rides.BookingRequest{Request: create().Request, Guest: b.Booking.Guest, Pickup: b.Booking.Pickup, Destination: b.Booking.Destination, Passengers: 1, PickupLocal: time.Now().Add(48*time.Hour).Format(time.DateOnly) + "T12:00", ServiceID: svc.ID}
	guest.call(t, "POST", path, req, 422)
	req.OnDemand = true
	req.Request = create().Request
	guest.call(t, "POST", path, req, 200)
	// Dispatch can schedule the same service outside the public booking window.
	b.Booking.ServiceID = svc.ID
	b.Booking.PickupLocal = req.PickupLocal
	web.book(t, b)
}

func TestServiceVehicleAndDriverClose(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	level := pricing.Rule{Name: "Wheelchair service", DefaultPayment: "External", Capacity: 4, Rates: &core.Rates{Mode: "flat", Base: 1000}, Requirements: []string{"WAV"}, VehicleTypes: []string{"Van"}, DriverMeter: true, ConfirmPassengers: true,
		Fees: []pricing.TimedFee{
			{Surcharge: core.Surcharge{Label: "Parking", Amount: 250}, Days: []int{}, EndMinute: 1440, DriverEditable: true},
			{Surcharge: core.Surcharge{Label: "Booking", Amount: 100}, Days: []int{}, EndMinute: 1440},
		}}
	svc := read[core.Saved](t, web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "service", Data: level}, 200))
	b := guestBooking(d.id)
	b.Booking.ServiceID = svc.ID
	web.call(t, "POST", dispatchPath, b, 422)
	b.DriverID = ""
	id := web.book(t, b)
	if len(d.work(t).Available) != 0 {
		t.Fatal("missing vehicle allowed")
	}
	d.call(t, "POST", driverPath+id+"/claim", revision(1), 409)
	v := fleet.DirectoryChange{Change: create(), Kind: "vehicle", Data: fleet.Entry{Status: "active", Contact: fleet.Contact{Name: "Vehicle A"}, VehicleType: "Van", Features: []string{"WAV"}, Make: "Example", Model: "Van", Year: 2025, Capacity: 3, Plate: "AB-01"}}
	vehicle := read[core.Saved](t, web.call(t, "PUT", webAPI+"directory", v, 200))
	c := web.settings(t)
	c.Permissions.RequireVehicle = true
	web.configure(t, c)
	p := read[fleet.DriverProfile](t, d.call(t, "GET", mobileAPI+"profile", nil, 200))
	edit := fleet.UpdateProfile{Change: save(p.Saved), FirstName: "Driver", Preferences: fleet.Preferences{Navigation: "system", VehicleID: vehicle.ID}}
	d.call(t, "PUT", mobileAPI+"profile", edit, 200)
	d.call(t, "POST", presencePath, rides.Presence{PresenceVersion: 2, Online: true, Start: true}, 200)
	if len(d.work(t).Available) != 1 {
		t.Fatal("compatible vehicle rejected")
	}
	d.call(t, "POST", driverPath+id+"/claim", revision(1), 200)
	version := d.progress(t, id, 2)
	close := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version), ExpectedDriverID: d.id}, Confirm: true}
	path := driverPath + id + "/close"
	d.call(t, "POST", path, close, 422)
	metered := 1250
	close.Adjustments = core.Adjustments{FareCents: &metered, Count: 2}
	d.call(t, "POST", path, close, 422)
	c = web.settings(t)
	c.Permissions.EditPricing = true
	web.configure(t, c)
	close.Adjustments.Count = 3
	d.call(t, "POST", path, close, 422)
	close.Adjustments.Count = 2
	close.Adjustments.FeeChanges = []core.FeeChange{{Index: 1, Amount: 400}}
	d.call(t, "POST", path, close, 422)
	close.Adjustments.FeeChanges[0].Index = 0
	charges := read[core.Charges](t, d.call(t, "POST", driverPath+id+"/bill-preview", close, 200))
	if charges.Total != 1750 {
		t.Fatalf("incorrect metered fare: %d", charges.Total)
	}
	d.call(t, "POST", path, close, 200)
	b.RequestID = create().RequestID
	b.DriverID = d.id
	web.book(t, b)
}
