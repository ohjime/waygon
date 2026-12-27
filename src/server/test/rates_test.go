package server_test

import (
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestLinkedGroupsRespectDirectionAndAccount(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	path := webAPI + "pricing"
	add := func(kind string, rule pricing.Rule) core.Saved {
		return read[core.Saved](t, web.call(t, "PUT", path, pricing.PriceChange{Change: create(), Kind: kind, Data: rule}, 200))
	}
	a := &core.Point{Latitude: 53.54, Longitude: -113.49}
	b := &core.Point{Latitude: 53.61, Longitude: -113.49}
	region := pricing.Rule{Name: "Centre", Center: a, RadiusMeters: 500}
	centre := add("zone", region)
	north := add("zone", pricing.Rule{Name: "North", Center: b, RadiusMeters: 500})
	rate := pricing.ZoneRate{Name: "Northbound", PickupZone: centre.ID, DestinationZone: north.ID, Rates: core.Rates{Mode: "flat", Base: 2000}}
	g := pricing.Rule{Name: "Day", ZoneRates: []pricing.ZoneRate{{Name: "From centre", PickupZone: centre.ID, Rates: core.Rates{Mode: "flat", Base: 1800}}, rate}}
	group := add("group", g)
	rate.Rates.Base = 1500
	corp := pricing.Rule{Name: "Contract", ZoneRates: []pricing.ZoneRate{rate}}
	contract := add("group", corp)
	svc := pricing.Rule{Name: "Test", DefaultPayment: "Cash", Capacity: 5, RateGroupID: group.ID, Rates: &core.Rates{Mode: "flat", Base: 900}}
	level := add("service", svc)
	company := read[core.Saved](t, web.call(t, "PUT", webAPI+"directory", fleet.DirectoryChange{Change: create(), Kind: "account", Data: fleet.Entry{Contact: fleet.Contact{Name: "Sample"}, Status: "active", SettlementMethods: []string{"Cash"}, RateGroupID: contract.ID}}, 200))
	booking := guestBooking("").Booking
	booking.ServiceID = level.ID
	booking.Payment = "Cash"
	quote := func(from, to *core.Point, amount int) {
		booking.PickupPoint, booking.DestinationPoint = from, to
		fare := read[core.Fare](t, web.call(t, "POST", webAPI+"quote", booking, 200))
		if fare.Charges.Total != amount {
			t.Fatalf("wrong rate %s %d, want %d", fare.Source, fare.Charges.Total, amount)
		}
	}
	web.call(t, "POST", webAPI+"quote", booking, 422)
	quote(a, b, 2000)
	quote(a, a, 1800)
	quote(b, a, 900)
	booking.AccountID = company.ID
	quote(a, b, 1500)
	quote(a, a, 1800)
	booking.Rates = &core.Rates{Mode: "flat", Base: 777}
	quote(a, b, 777)
	for _, change := range []pricing.PriceChange{
		{Change: save(group), Kind: "group", Archived: true, Data: g},
		{Change: save(contract), Kind: "group", Archived: true, Data: corp},
		{Change: save(centre), Kind: "zone", Archived: true, Data: region},
		{Change: save(group), Kind: "group", Data: pricing.Rule{Name: "Test", ZoneRates: []pricing.ZoneRate{rate, rate}}},
		{Change: create(), Kind: "group", Data: pricing.Rule{Name: "Test", ZoneRates: []pricing.ZoneRate{{Name: "Missing", PickupZone: level.ID, Rates: rate.Rates}}}},
	} {
		web.call(t, "PUT", path, change, 422)
	}
}

func TestAtomicCouponLimitsAndRetries(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	path := webAPI + "pricing"
	code := pricing.Rule{Name: "RIDE", Amount: 100, MaxRedemptions: 2, MaxPerUser: 1, Ends: "2026-12-25"}
	web.call(t, "PUT", path, pricing.PriceChange{Change: create(), Kind: "coupon", Data: code}, 200)
	b := guestBooking("")
	b.Booking.Guest.Phone = "+1 (780) 555-0101"
	b.Booking.Coupon = "ride"
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 2000}
	id := web.book(t, b)
	if web.book(t, b) != id {
		t.Fatal("replayed ride")
	}
	b.RequestID = create().RequestID
	b.Booking.Guest.Phone = "7805550101"
	web.call(t, "POST", webAPI+"quote", b.Booking, 422)
	web.call(t, "POST", dispatchPath, b, 422)
	update := web.details(t, id).Booking
	update.Passengers = 3
	web.call(t, "PUT", dispatchPath+"/"+id, rides.UpdateRide{Revision: revision(1), Booking: update}, 200)
	web.call(t, "POST", dispatchPath+"/"+id+"/cancel", rides.CancelRide{Revision: revision(2), Confirm: true}, 200)
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Guest.Phone = "7805550102"
	web.call(t, "POST", webAPI+"quote", b.Booking, 200)
	other := b
	other.RequestID = create().RequestID
	other.Booking.Guest.Phone = "7805550103"
	results := make(chan int, 2)
	for _, cmd := range []rides.CreateRide{b, other} {
		go func() { s, _, _ := web.request("POST", dispatchPath, cmd); results <- s }()
	}
	first, second := <-results, <-results
	if !((first == 200 && second == 422) || (first == 422 && second == 200)) {
		t.Fatalf("last slot: %d %d", first, second)
	}
	catalog := read[pricing.Catalog](t, web.call(t, "GET", path, nil, 200))
	for _, r := range catalog.Rules {
		if r.Kind == "coupon" && r.Redeemed == 2 {
			return
		}
	}
	t.Fatal("wrong redemption count")
}
