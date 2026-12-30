package server_test

import (
	"compress/gzip"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestPlannedDriveFollowsItinerary(t *testing.T) {
	// An independently measured route along a fictional road. The Google
	// pricing fixture deliberately has different numbers.
	path := filepath.Join(t.TempDir(), "road.gz")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	g := gzip.NewWriter(f)
	_, err = g.Write([]byte("Waygon-Edmonton-2\t2026-12-25\n" +
		"R\t0\t2\tRoad\t53540000,-113500000,53540000,-113450000\n" +
		"A\t53540000,-113455000\t3 SAMPLE STREET NW\n"))
	if err != nil || g.Close() != nil || f.Close() != nil {
		t.Fatal("street fixture")
	}
	t.Setenv("WAYGON_MAP_FILE", path)
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	settings := web.settings(t)
	settings.Permissions.UpdateDetails = true
	web.configure(t, settings)
	point := func(id string, lon float64) rides.PlacePoint {
		return rides.PlacePoint{PlaceID: id, Point: core.Point{Latitude: 53.54, Longitude: lon}, FetchedAt: time.Now()}
	}
	b := estimatedTrip(driver.id)
	b.PlacePoints = []rides.PlacePoint{point("north", -113.499), point("south", -113.49)}
	id := web.book(t, b)
	check := func() rides.DrivingEstimate {
		t.Helper()
		saved := web.details(t, id)
		mine := driver.work(t).Mine[0]
		d := saved.PlannedDrive
		if d == nil || d.Source != "local" || d.DistanceMeters <= 0 || d.DurationMinutes <= 0 ||
			d.DistanceMeters != mine.DistanceMeters || d.DurationMinutes != mine.DurationMinutes {
			t.Fatalf("Dispatch and Driver need the same saved plan: %+v, %d, %d", d, mine.DistanceMeters, mine.DurationMinutes)
		}
		if saved.Fare.Charges.Subtotal != 2750 || !saved.Fare.RoutePriced || saved.Booking.DistanceMeters != 0 || saved.Fare.DurationMinutes != 0 {
			t.Fatal("planning measurements leaked into pricing")
		}
		return *d
	}
	initial := check()
	if initial.DistanceMeters < 580 || initial.DistanceMeters > 610 || initial.DurationMinutes != 1 {
		t.Fatalf("unexpected saved estimate %+v", initial)
	}
	u := rides.UpdateRide{Revision: revision(1), Booking: web.details(t, id).Booking, DriverID: driver.id}
	u.Booking.InternalNotes = "New note"
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	if check() != initial {
		t.Fatal("note edit replaced saved drive")
	}
	u.Revision = revision(2)
	u.Booking.DestinationPlaceID, u.Booking.Destination = "west", "West entrance"
	u.PlacePoints = []rides.PlacePoint{point("west", -113.474)}
	u.RouteEstimate = b.RouteEstimate
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	moved := check()
	if moved.DistanceMeters <= initial.DistanceMeters || moved.DurationMinutes <= initial.DurationMinutes {
		t.Fatal("changed destination kept old distance or duration")
	}
	u.Revision = revision(3)
	u.Booking.Stops = []core.Stop{{Address: "Detour", Point: &core.Point{Latitude: 53.54, Longitude: -113.452}}}
	u.PlacePoints = nil
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	via := check()
	if via.DistanceMeters <= moved.DistanceMeters || via.DurationMinutes <= moved.DurationMinutes {
		t.Fatal("stop was not measured")
	}
	request := rides.ChangeTrip{DriverRevision: rides.DriverRevision{Revision: revision(4)}, Action: "update", Confirm: true, Destination: "3 Sample Street NW"}
	driver.call(t, "POST", driverPath+id+"/actions", request, 200)
	if edited := check(); edited.DistanceMeters >= via.DistanceMeters || edited.DurationMinutes >= via.DurationMinutes {
		t.Fatal("driver edit failed to replace the plan")
	}
	request.Revision = revision(5)
	request.Stops = []core.Stop{{Address: "Unlinked stop"}}
	driver.call(t, "POST", driverPath+id+"/actions", request, 200)
	if m := driver.work(t).Mine[0]; web.details(t, id).PlannedDrive != nil || m.DistanceMeters != 0 || m.DurationMinutes != 0 {
		t.Fatal("unmappable stop reused a stale estimate")
	}
}
