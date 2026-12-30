package server_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/delivery"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func estimatedTrip(driver string) rides.CreateRide {
	b := guestBooking(driver)
	b.Booking.PickupPlaceID, b.Booking.DestinationPlaceID = "north", "south"
	b.Booking.Rates = &core.Rates{Mode: "custom", Base: 500, Distance: 200, Duration: 50, Tax: 500, Waiting: 100}
	b.RouteEstimate = &rides.DrivingEstimate{Source: "google", DistanceMeters: 8250, DurationMinutes: 12}
	b.AllowPendingFare = true
	return b
}

func TestQuoteBeforePassenger(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	settings := web.settings(t)
	settings.PhoneOptional = false
	web.configure(t, settings)
	b := estimatedTrip("")
	coupon := pricing.Rule{Name: "EARLY", MaxPerUser: 1, Amount: 50}
	web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "coupon", Data: coupon}, 200)
	q := map[string]any{
		"pickup": b.Booking.Pickup, "destination": b.Booking.Destination, "pickupLocal": b.Booking.PickupLocal,
		"service": b.Booking.Service, "payment": "External", "passengers": 1, "rates": b.Booking.Rates,
		"distanceMeters": 8250, "durationMinutes": 12, "coupon": "EARLY",
	}
	for _, contact := range []any{nil, map[string]string{"firstName": "", "lastName": "", "phone": "", "email": "unfinished"}} {
		if contact != nil {
			q["guest"] = contact
		}
		fare := read[core.Fare](t, web.call(t, "POST", webAPI+"quote", q, 200))
		if fare.Charges.Subtotal != 2750 || fare.Charges.Total != 2835 || fare.PendingEstimate {
			t.Fatalf("anonymous quote: %+v", fare)
		}
	}
	delete(q, "distanceMeters")
	web.call(t, "POST", webAPI+"quote", q, 422)
	b.Booking.Guest.Phone = ""
	web.call(t, "POST", dispatchPath, b, 422)
	if len(web.board(t, map[string]string{}).Rows) != 0 {
		t.Fatal("quote or invalid booking created a ride")
	}
	settings = web.settings(t)
	settings.PhoneOptional = true
	web.configure(t, settings)
	b.Booking.Coupon = "early"
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Guest.Phone = "555-0100"
	web.book(t, b)
}

func TestDrivingEstimateBookedOnceAndBilled(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	b := estimatedTrip(d.id)
	id := web.book(t, b)
	if web.book(t, b) != id {
		t.Fatal("retry duplicated the ride")
	}
	r := web.details(t, id)
	if r.ReviewFare || !r.Fare.RoutePriced || r.Fare.Charges.Subtotal != 2750 || r.Fare.Charges.Total != 2888 {
		t.Fatalf("incorrect fare %+v", r.Fare)
	}
	if r.Booking.DistanceMeters != 0 || r.Booking.DurationMinutes != 0 || r.Fare.DistanceMeters != 0 || r.Fare.DurationMinutes != 0 {
		t.Fatal("saved Google measurements")
	}
	b.RouteEstimate.DistanceMeters = 10000
	web.call(t, "POST", dispatchPath, b, 409)
	update := rides.UpdateRide{Revision: revision(1), DriverID: d.id, Booking: r.Booking, RouteEstimate: b.RouteEstimate}
	update.Booking.InternalNotes = "Dispatch note"
	web.call(t, "PUT", dispatchPath+"/"+id, update, 200)
	if web.details(t, id).Fare.Charges != r.Fare.Charges {
		t.Fatal("note repriced ride")
	}
	update.Revision = revision(2)
	update.Booking.DestinationPlaceID = "west"
	update.Booking.Destination = "West entrance"
	web.call(t, "PUT", dispatchPath+"/"+id, update, 200)
	if r = web.details(t, id); r.Fare.Charges.Subtotal != 3100 {
		t.Fatal("changed route kept old fare")
	}
	v := d.progress(t, id, 3)
	close := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(v)}, Adjustments: core.Adjustments{WaitingMinutes: 2, Tolls: 100}, Confirm: true}
	bill := read[core.Charges](t, web.call(t, "POST", dispatchPath+"/"+id+"/bill-preview", close, 200))
	if bill.Subtotal != 3100 || bill.Total != 3565 {
		t.Fatalf("lost booked amount: %+v", bill)
	}
	web.call(t, "POST", dispatchPath+"/"+id+"/close", close, 200)
	if web.ledger(t).Entries[0].Charges.Total != bill.Total {
		t.Fatal("ledger disagrees with preview")
	}
}

func TestMissingDirectionsRequireReviewedFare(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	settings := web.settings(t)
	settings.Alerts.IncludeEstimate = true
	maxDistance := 5
	settings.Billing.DistanceKm.High = &maxDistance
	web.configure(t, settings)
	b := estimatedTrip(d.id)
	b.Booking.Guest.Email = "example@example.test"
	b.RouteEstimate = nil
	b.Booking.PickupPlaceID, b.Booking.DestinationPlaceID = "", ""
	b.Booking.Surcharges = []core.Surcharge{{Label: " ", Amount: 100}}
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Surcharges = nil
	id := web.book(t, b)
	r := web.details(t, id)
	if !r.ReviewFare || !r.Fare.PendingEstimate || !web.board(t, map[string]string{}).Rows[0].PendingEstimate {
		t.Fatal("unpriced metered ride not marked for review")
	}
	var hasCharges bool
	if err := db.QueryRow("SELECT fare ? 'charges' FROM rides WHERE id=$1", id).Scan(&hasCharges); err != nil || hasCharges {
		t.Fatal("pending fare stored monetary charges")
	}
	preview := delivery.PreviewRequest{Version: 1, SettingsVersion: web.settings(t).Version, Channel: "email", Purpose: "confirmation"}
	message := read[delivery.GuestPreview](t, web.call(t, "POST", dispatchPath+"/"+id+"/notification-preview", preview, 200))
	if strings.Contains(message.Body, "Estimated fare") {
		t.Fatal("confirmation quoted a pending fare")
	}
	if m := d.work(t).Mine[0]; !m.ReviewFare || m.Charges != nil {
		t.Fatal("driver received a misleading price")
	}
	v := d.progress(t, id, 1)
	close := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(v)}, Confirm: true}
	d.call(t, "POST", driverPath+id+"/close", close, 422)
	path := dispatchPath + "/" + id
	web.call(t, "POST", path+"/bill-preview", close, 422)
	amount := 2000
	close.Adjustments.FareCents = &amount
	web.call(t, "POST", path+"/close", close, 422)
	close.Adjustments.ReviewNote = "Verified amount"
	web.call(t, "POST", path+"/close", close, 200)
	entry := web.ledger(t).Entries[0]
	if entry.Charges.Total != 2100 || !slices.Contains(entry.Flags, "Distance unavailable for limit check") {
		t.Fatal("incorrect reviewed charge or distance review")
	}
}

func TestPendingRecoveryAndManualMeasurements(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	b := estimatedTrip("")
	estimate := b.RouteEstimate
	b.RouteEstimate = nil
	id := web.book(t, b)
	r := web.details(t, id)
	update := rides.UpdateRide{Revision: revision(1), Booking: r.Booking, RouteEstimate: estimate}
	web.call(t, "PUT", dispatchPath+"/"+id, update, 200)
	if r = web.details(t, id); r.ReviewFare || r.Fare.PendingEstimate || r.Fare.Charges.Subtotal != 2750 || !slices.Contains(r.Events[1].Fields, "Fare estimate") {
		t.Fatal("route recovery did not price and audit the trip")
	}
	b = estimatedTrip("")
	b.Booking.DistanceMeters = 1000
	id = web.book(t, b)
	if r = web.details(t, id); r.Fare.Charges.Subtotal != 1300 || r.Booking.DistanceMeters != 1000 || r.Fare.DistanceMeters != 1000 || r.Fare.DurationMinutes != 0 {
		t.Fatal("manual distance did not take precedence")
	}
	b = estimatedTrip("")
	b.RouteEstimate.Source = "local"
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.PickupPlaceID, b.Booking.DestinationPlaceID = "", ""
	b.Booking.PickupPoint = &core.Point{Latitude: 53.54, Longitude: -113.49}
	b.Booking.DestinationPoint = &core.Point{Latitude: 53.55, Longitude: -113.5}
	web.call(t, "POST", dispatchPath, b, 422)
	b.RouteEstimate = nil
	b.Booking.DistanceMeters, b.Booking.DurationMinutes = 8250, 12
	id = web.book(t, b)
	if r = web.details(t, id); r.Fare.RoutePriced || r.Booking.DistanceMeters != 8250 || r.Booking.DurationMinutes != 12 || r.Fare.Charges.Subtotal != 2750 {
		t.Fatal("explicit measurements were not preserved")
	}
	b = estimatedTrip("")
	b.RouteEstimate = nil
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1777}
	id = web.book(t, b)
	if r = web.details(t, id); r.ReviewFare || r.Fare.PendingEstimate || r.Fare.Charges.Total != 1777 {
		t.Fatal("flat rate needs no route")
	}
}

func TestHourlyQuoteAndRequiredRideDetails(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	service := pricing.Rule{
		Name: "Hourly van", Capacity: 4, DefaultPayment: "Cash", HourlyRate: 6000, DestinationRequired: true,
		Rates:  &core.Rates{Mode: "flat", Base: 1500},
		Inputs: []core.RideInput{{Name: "Entrance", Kind: "Text", Required: true}},
	}
	level := read[core.Saved](t, web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: create(), Kind: "service", Data: service}, 200))
	b := estimatedTrip("")
	b.Booking.ServiceID, b.Booking.Payment, b.Booking.Hourly, b.Booking.Rates = level.ID, "Cash", true, nil
	q := rides.QuoteRequest{Booking: b.Booking}
	q.DurationMinutes = 12
	quote := read[core.Fare](t, web.call(t, "POST", webAPI+"quote", q, 200))
	if quote.Charges.Total != 1200 {
		t.Fatal("hourly quote did not use route duration")
	}
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Answers = []core.Answer{{Name: "Entrance", Value: "North"}}
	b.Booking.Passengers = 5
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Passengers = 2
	b.Booking.Destination = ""
	b.Booking.DestinationPlaceID = ""
	estimate := b.RouteEstimate
	b.RouteEstimate = nil
	web.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Destination, b.Booking.DestinationPlaceID = "Sample street", "street"
	id := web.book(t, b)
	if !web.details(t, id).Fare.PendingEstimate {
		t.Fatal("unmeasured hourly fare not pending")
	}
	b.RequestID = create().RequestID
	b.RouteEstimate = estimate
	id = web.book(t, b)
	if r := web.details(t, id); r.Fare.Charges.Total != 1200 || !r.Fare.RoutePriced {
		t.Fatal("hourly estimate not applied")
	}
}
