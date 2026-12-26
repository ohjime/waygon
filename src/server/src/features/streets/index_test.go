package streets

import (
	"context"
	"strings"
	"testing"
)

const header = "Waygon-Edmonton-2\t2026-12-25\n"

func TestDecodeAndAddressSearch(t *testing.T) {
	for _, raw := range []string{
		"bad", "Waygon-Edmonton-2\tx\n", header + "A\t1,2\tmissing",
		header + "A\t53540000,-113500000\t..", header + "R\tx\t4\tX\t53540000,-113500000,53541000,-113500000",
		header + "R\t1\t0\tX\t0,0,0,999999999", header + "R\t1\t0\tX\t53540000,-113500000,53541000",
		header + "R\t0\t4\tX\t" + strings.Repeat("53540000,-113500000,", 1500) + "53540000,-113500000",
	} {
		if _, err := read(strings.NewReader(raw)); err == nil {
			t.Fatal("accepted invalid index")
		}
	}
	line := "A\t53540000,-113500000\t1 EXAMPLE AVENUE NW\n"
	idx, err := read(strings.NewReader(header + line + line))
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"1-Example Ave. NW", "1 Example aven", "1 example Avenue, NW"} {
		a, e := idx.places(t.Context(), &struct{ Body Lookup }{Lookup{q}})
		if e != nil || len(a.Body.Places) != 1 || a.Body.Places[0].Address != "1 EXAMPLE AVENUE NW" {
			t.Fatalf("search %q", q)
		}
	}
	var missing *Index
	p, e := missing.places(t.Context(), &struct{ Body Lookup }{Lookup{"1-Example"}})
	if e != nil || p.Body.Indexed || p.Body.Places == nil || len(p.Body.Places) != 0 {
		t.Fatal("missing index")
	}
	if _, e := missing.route(t.Context(), &struct{ Body Directions }{}); e == nil {
		t.Fatal("route without an index")
	}
	view, e := missing.view(t.Context(), &struct{ Body Viewport }{})
	if e != nil || view.Body.Date != "" || view.Body.Streets == nil {
		t.Fatal("missing map")
	}
}

func TestLoopAndCollapsedLeg(t *testing.T) {
	// A closed loop is a single road with the first and last vertices joined.
	data := header + "R\t0\t4\tLoop\t53540000,-113500000,53540000,-113498000,53542000,-113498000,53542000,-113500000,53540000,-113500000\n"
	idx, err := read(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	a, b := point(53540000, -113499900), point(53540100, -113500000)
	route := func(ctx context.Context, pins ...Point) (RouteEstimate, error) {
		r, e := idx.route(ctx, &struct{ Body Directions }{Directions{pins}})
		if e != nil {
			return RouteEstimate{}, e
		}
		return r.Body, nil
	}
	out, err := route(t.Context(), a, b)
	if err != nil || out.Meters != 18 || len(out.Points) != 3 {
		t.Fatalf("loop route %+v %v", out, err)
	}
	if _, err = route(t.Context(), a, a); err == nil {
		t.Fatal("zero length estimate")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = route(ctx, a, b); err == nil {
		t.Fatal("ignored cancellation")
	}
}
func TestDisconnectedParallelRoadAndZoom(t *testing.T) {
	data := header +
		"R\t1\t4\tStub\t53540000,-113500000,53540000,-113499000\n" +
		"R\t0\t2\tMain\t53540100,-113500000,53540100,-113494000\n"
	idx, err := read(strings.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	a, b, c := point(53540000, -113499500), point(53540100, -113497000), point(53540100, -113494500)
	out, err := idx.route(t.Context(), &struct{ Body Directions }{Directions{[]Point{a, b, c}}})
	if err != nil || out.Body.Meters != 331 {
		t.Fatalf("missed nearby connected street %v", err)
	}
	for width, want := range map[int]int{500: 2, 13000: 1, 90000: 1} {
		v, e := idx.view(t.Context(), &struct{ Body Viewport }{Viewport{a, width, width}})
		if e != nil || len(v.Body.Streets) != want || v.Body.Date != "2026-12-25" {
			t.Fatal("wrong zoom")
		}
	}
}
