package rides

import (
	"slices"
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
)

func TestChangedFields(t *testing.T) {
	before := Booking{Guest: Guest{FirstName: "Sample"}}
	before.Stops = []core.Stop{{Address: "First", Point: &core.Point{Latitude: 53.5}}}
	before.Rates = &Rates{Mode: "flat", Base: 300}
	after := before
	after.Stops = slices.Clone(before.Stops)
	after.Stops[0].Point = &core.Point{Latitude: 53.5}
	after.Rates = &Rates{Mode: "flat", Base: 300}
	after.Answers = []core.Answer{}
	after.Surcharges = []core.Surcharge{}
	if fields := changedFields(before, after); len(fields) != 0 {
		t.Fatalf("equivalent inputs were recorded as changes: %v", fields)
	}
	after.Guest.Phone = "555-0100"
	after.BookingAgent = "Agent Example"
	after.PickupPlaceID = "other"
	after.Stops[0].Address = "Second"
	after.InternalNotes = "Do not duplicate"
	after.DriverNotes = "Private"
	after.Passengers = 3
	want := []string{"Phone", "Booking agent", "Pickup location", "Stops", "Passengers", "Internal notes", "Driver notes"}
	if fields := changedFields(before, after); !slices.Equal(fields, want) {
		t.Errorf("expected only field labels %v, got %v", want, fields)
	}
}

func BenchmarkChangedFields(b *testing.B) {
	before := Booking{Rates: &Rates{Mode: "custom", Base: 200}}
	for range 12 {
		before.Stops = append(before.Stops, core.Stop{Address: "Sample", Point: &core.Point{Latitude: 53.5}})
	}
	after := before
	after.Stops = slices.Clone(before.Stops)
	after.Stops[11].Address = "Changed"
	after.DriverNotes = "New note"
	b.ReportAllocs()
	for b.Loop() {
		changedFields(before, after)
	}
}
