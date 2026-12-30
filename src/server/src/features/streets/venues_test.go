package streets

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPublicLandmarksAndExactLocalPins(t *testing.T) {
	idx, err := read(strings.NewReader(header + "A\t53540000,-113500000\t1 SAMPLE STREET NW\nA\t53540000,-113500020\t1 SAMPLE STREET NW\nA\t53541000,-113500000\t2 SAMPLE AVENUE NW\n"))
	if err != nil {
		t.Fatal(err)
	}
	err = idx.readVenues(strings.NewReader("Waygon-Edmonton-Venues-1\nExample Mall\t1 Sample Street Nw\nSample Hall\t1 Sample Street NW\nSample Hall\t2 Sample Avenue NW\nNo Matching Parcel\t100 Closed Street NW\nFictional Store\t5 Concord Road NE\t53500000,-113540000\n"))
	if err != nil {
		t.Fatal(err)
	}
	got, err := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{"Exam ple"}})
	if err != nil || len(got.Body.Places) != 1 || got.Body.Places[0].Address != "Example Mall, 1 Sample Street Northwest, Edmonton, AB, Canada" {
		t.Fatal("missing venue", err)
	}
	label, err := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{"No matching parcel"}})
	if err != nil || len(label.Body.Places) != 0 || len(label.Body.Labels) != 1 ||
		label.Body.Labels[0].Address != "No Matching Parcel, 100 Closed Street Northwest, Edmonton, AB, Canada" ||
		idx.LocalPoint(label.Body.Labels[0].Address) != nil {
		t.Fatal("an exact public label must survive without a parcel or a guessed point", err)
	}
	partial, err := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{"No matching"}})
	if err != nil || len(partial.Body.Labels) != 0 {
		t.Fatal("a typed fragment cannot select an unpinned label", err)
	}
	for _, address := range []string{got.Body.Places[0].Address, "Example Mall, Edmonton, AB", "Example Mall, Sample St NW, Edmonton, AB", "Sample Hall, Sample Street Northwest, Edmonton, AB", "1 Sample St NW", "1 Sample Street NW, Edmonton, Alberta T5A 0A1, Canada"} {
		p := idx.LocalPoint(address)
		if p == nil || distance(*p, Point{Latitude: 53.54, Longitude: -113.50001}) > 0.01 {
			t.Fatal("missing exact city point", address)
		}
	}
	if p := idx.LocalPoint("Fictional Store, 5 Concord Road Northeast, Edmonton, AB, Canada"); p == nil || p.Latitude != 53.5 || p.Longitude != -113.54 {
		t.Fatal("lost independent public business point")
	}
	for _, address := range []string{"Fictional Store, 6 Concord Road NE, Edmonton, AB", "Example M, Edmonton, AB", "Sample Hall, Edmonton", "1 Sample Street NW, Calgary, AB", "1 Sample St", "Saved map pin", "My home", "1 Sample Street N"} {
		if idx.LocalPoint(address) != nil {
			t.Fatal("guessed a parcel", address)
		}
	}
}

func TestLocalVenueCoverage(t *testing.T) {
	path := os.Getenv("WAYGON_TEST_MAP")
	if path == "" {
		t.Skip("Set WAYGON_TEST_MAP to check the public city indexes.")
	}
	idx, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = idx.loadVenues(filepath.Join(filepath.Dir(path), "edmonton-venues-v1.gz")); err != nil {
		t.Fatal(err)
	}
	t.Logf("%d named places matched a local pin", len(idx.venues))
	south, err := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{"Southgate Centre"}})
	if err != nil {
		t.Fatal(err)
	}
	const southAddress = "Southgate Centre, 11100 51 Avenue Northwest, Edmonton, AB, Canada"
	matched := false
	for _, label := range south.Body.Labels {
		matched = matched || label.Address == southAddress
	}
	for _, place := range south.Body.Places {
		matched = matched || place.Address == southAddress
	}
	if !matched {
		t.Fatal("missing public Southgate Centre address")
	}
	for _, test := range []struct{ typed, name string }{{"West Edmo", "West Edmonton Mall"}, {"North Ga", "Northgate Centre"}} {
		found := false
		list, _ := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{test.typed}})
		for _, item := range list.Body.Places {
			if item.Name == test.name && idx.LocalPoint(item.Address) != nil {
				found = true
			}
		}
		if !found {
			t.Errorf("No local address for %s", test.name)
		}
	}
}
