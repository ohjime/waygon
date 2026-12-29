package streets

import (
	"os"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestOneWayPartialEdges(t *testing.T) {
	data := "Waygon-Edmonton-2\t2026-01-01\n" +
		"R\t1\t3\tOne Way\t53540000,-113500000,53540000,-113499000\n" +
		"R\t0\t4\tStreet A\t53540000,-113499000,53541000,-113499000\n" +
		"R\t0\t4\tStreet B\t53541000,-113499000,53540000,-113500000\n" +
		"A\t53540000,-113500000\t1 EXAMPLE STREET NW\n"
	idx, err := read(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	places, err := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{"1 Example St"}})
	if err != nil || len(places.Body.Places) != 1 {
		t.Fatal("address normalization")
	}
	a, b := point(53540000, -113499950), point(53540000, -113499050)
	ab, err := idx.route(t.Context(), &struct{ Body Directions }{Directions{[]Point{a, b}}})
	if err != nil || ab.Body.Meters < 59 || ab.Body.Meters > 60 {
		t.Fatalf("partial segment %+v, %v", ab, err)
	}
	ba, err := idx.route(t.Context(), &struct{ Body Directions }{Directions{[]Point{b, a}}})
	if err != nil || ba.Body.Meters < 240 || ba.Body.Meters > 251 {
		t.Fatalf("wrong way %+v, %v", ba, err)
	}
	if len(idx.candidates(t.Context(), Point{})) > 0 {
		t.Fatal("snapped outside the city")
	}
}

func TestPublicStreetIndex(t *testing.T) {
	file := os.Getenv("WAYGON_TEST_MAP")
	if file == "" {
		t.Skip("Set WAYGON_TEST_MAP to check a downloaded civic index.")
	}
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	start := time.Now()
	idx, err := Load(file)
	if err != nil {
		t.Fatal(err)
	}
	elapsed := time.Since(start)
	runtime.GC()
	runtime.ReadMemStats(&after)
	t.Logf("Loaded %d road segments and %d addresses in %v, %d MiB live heap", len(idx.roads), len(idx.addresses), elapsed, (after.HeapAlloc-before.HeapAlloc)>>20)
	if len(idx.roads) < 30000 || len(idx.addresses) < 200000 {
		t.Fatal("incomplete map")
	}
	// Both sides of the bridge must remain connected. A version that
	// joined by the city's from/to ID order lost this southbound route.
	north, south := point(53546000, -113496000), point(53537000, -113487000)
	for _, pins := range [][]Point{{north, south}, {south, north}} {
		result, err := idx.route(t.Context(), &struct{ Body Directions }{Directions{pins}})
		if err != nil {
			t.Fatal(err)
		}
		if result.Body.Meters < 800 || result.Body.Meters > 9500 {
			t.Fatalf("unexpected route length %dm", result.Body.Meters)
		}
		t.Logf("Bridge route %dm, %dmin", result.Body.Meters, result.Body.Minutes)
		for i, p := range result.Body.Points[1:] {
			if distance(result.Body.Points[i], p) > 900 {
				t.Fatalf("gap at %d", i)
			}
		}
	}
	start = time.Now()
	// Central Edmonton public landmarks, distinct from any passenger record.
	points := []Point{point(53544600, -113490900), point(53522900, -113526700), point(53523000, -113624400)}
	r, err := idx.route(t.Context(), &struct{ Body Directions }{Directions{points}})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("Three pins, %d points, %dm, %dmin in %s", len(r.Body.Points), r.Body.Meters, r.Body.Minutes, time.Since(start))
	if r.Body.Meters < 8500 || r.Body.Meters > 30000 || r.Body.Minutes < 9 || r.Body.Minutes > 80 {
		t.Fatal("implausible route")
	}
}

func TestRouteTouchesSavedPinsWithoutChargingForAccess(t *testing.T) {
	idx, err := read(strings.NewReader(header + "R\t0\t4\tMain\t53540000,-113500000,53540000,-113490000\n"))
	if err != nil {
		t.Fatal(err)
	}
	call := func(pins []Point) RouteEstimate {
		r, e := idx.route(t.Context(), &struct{ Body Directions }{Directions{pins}})
		if e != nil {
			t.Fatal(e)
		}
		return r.Body
	}
	road := []Point{point(53540000, -113499000), point(53540000, -113495000), point(53540000, -113491000)}
	off := []Point{point(53540100, -113499000), point(53539900, -113495000), point(53540200, -113491000)}
	before, after := call(road), call(off)
	if before.Meters != after.Meters || before.Minutes != after.Minutes || len(before.AccessSegments) != 0 {
		t.Fatal("changed the driving estimate")
	}
	if len(after.Points) != 7 || after.Points[0] != off[0] || after.Points[3] != off[1] || after.Points[6] != off[2] ||
		!slices.Equal(after.AccessSegments, []int{0, 2, 3, 5}) {
		t.Fatalf("pins or access geometry lost: %+v", after)
	}
}
