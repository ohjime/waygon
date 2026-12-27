package server_test

import (
	"archive/zip"
	"os"
	"path/filepath"
	"testing"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
)

func TestZonesHaveMultipleShapesAndPostalAreas(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("WAYGON_MAP_FILE", filepath.Join(dir, "edmonton-v2.gz"))
	file, err := os.Create(filepath.Join(dir, "postal-v1.zip"))
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(file)
	dst, err := z.Create("CA/T5J")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := dst.Write([]byte(`{"type":"MultiPolygon","coordinates":[[[[-114,53],[-113,53],[-113,54],[-114,54],[-114,53]],[[-113.9,53.2],[-113.9,53.3],[-113.8,53.3],[-113.8,53.2],[-113.9,53.2]]]]}`)); err != nil {
		t.Fatal(err)
	}
	if z.Close() != nil || file.Close() != nil {
		t.Fatal("index fixture")
	}
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	path := webAPI + "pricing"
	postal := path + "/postal?country=CA&code="
	web.call(t, "GET", postal+"123", nil, 422)
	web.call(t, "GET", postal+"T6A", nil, 404)
	outline := read[pricing.PostalArea](t, web.call(t, "GET", postal+"t5j%202n2", nil, 200))
	if outline.Code != "T5J" || len(outline.Rings) != 2 || outline.Rings[0][0].Longitude != -114 {
		t.Fatal("missing ring or incorrect axis")
	}
	mutate := func(c core.Change, kind string, r pricing.Rule, status int) core.Saved {
		result := web.call(t, "PUT", path, pricing.PriceChange{Change: c, Kind: kind, Data: r}, status)
		if status == 200 {
			return read[core.Saved](t, result)
		}
		return core.Saved{}
	}
	a := core.Point{Latitude: 54, Longitude: -112}
	b := core.Point{Latitude: 54, Longitude: -111}
	c := core.Point{Latitude: 55, Longitude: -111}
	d := core.Point{Latitude: 55, Longitude: -112}
	code := pricing.Region{Country: "CA", Code: "T5J"}
	shape := pricing.Region{Points: []core.Point{a, b, c, d}}
	zone := pricing.Rule{Name: "Test Zone", Regions: []pricing.Region{shape, code}}
	record := mutate(create(), "zone", zone, 200)
	zone.Regions[0].Points = []core.Point{a, c, b, d}
	mutate(save(record), "zone", zone, 422)
	zone.Regions = []pricing.Region{code, code}
	mutate(save(record), "zone", zone, 422)
	zone.Regions = []pricing.Region{shape, code}
	service := mutate(create(), "service", pricing.Rule{Name: "Sample ride", Capacity: 4, DefaultPayment: "Cash", CoverageZone: record.ID, Rates: &core.Rates{Mode: "flat", Base: 1000}}, 200)
	mutate(create(), "group", pricing.Rule{Name: "Both inside", ServiceID: service.ID, PickupZone: record.ID, DestinationZone: record.ID, Rates: &core.Rates{Mode: "flat", Base: 2000}}, 200)
	booking := guestBooking("").Booking
	booking.ServiceID = service.ID
	booking.Payment = "Cash"
	quote := func(p *core.Point, status int) int {
		booking.PickupPoint = p
		result := web.call(t, "POST", webAPI+"quote", booking, status)
		if status != 200 {
			return 0
		}
		return read[core.Fare](t, result).Charges.Total
	}
	quote(nil, 422)
	quote(&core.Point{Latitude: 53.25, Longitude: -113.85}, 422)
	quote(&core.Point{Latitude: 55.1, Longitude: -111.5}, 422)
	if quote(&a, 200) != 1000 {
		t.Fatal("edge excluded")
	}
	here := core.Point{Latitude: 53.54, Longitude: -113.49}
	booking.DestinationPoint = &here
	if quote(&here, 200) != 2000 || quote(&core.Point{Latitude: 54.5, Longitude: -111.5}, 200) != 2000 {
		t.Fatal("one part of union missing")
	}
	web.call(t, "PUT", path, pricing.PriceChange{Change: save(record), Kind: "zone", Archived: true, Data: zone}, 422)
	// A new service instance must still resolve saved shapes with no index file.
	t.Setenv("WAYGON_MAP_FILE", "")
	account(t, db, "dispatch").call(t, "GET", postal+"T5J", nil, 200)
}
