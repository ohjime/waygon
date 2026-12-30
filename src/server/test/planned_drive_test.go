package server_test

import (
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

// Upgraded databases retain the old municipal columns. No booking,
// Dispatch or Driver operation may consume or change them.
func TestRetiredDriveIsIgnoredAndPreserved(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	settings := web.settings(t)
	settings.Permissions.UpdateDetails = true
	web.configure(t, settings)
	b := estimatedTrip(driver.id)
	for i, id := range []string{"north", "south"} {
		b.PlacePoints = append(b.PlacePoints, rides.PlacePoint{PlaceID: id, Point: core.Point{Latitude: 53.54, Longitude: -113.50 + float64(i)*0.01}, FetchedAt: time.Now()})
	}
	id := web.book(t, b)
	if _, err := db.Exec("ALTER TABLE rides ADD COLUMN IF NOT EXISTS planned_meters integer, ADD COLUMN IF NOT EXISTS planned_minutes integer"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("UPDATE rides SET planned_meters=13992, planned_minutes=21 WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	check := func() {
		t.Helper()
		saved := read[map[string]any](t, web.call(t, "GET", dispatchPath+"/"+id, nil, 200))
		mobile := driver.work(t).Mine[0]
		if _, exists := saved["plannedDrive"]; exists || mobile.DistanceMeters != 0 || mobile.DurationMinutes != 0 {
			t.Fatal("retired estimate leaked into an active trip")
		}
		var meters, minutes int
		if err := db.QueryRow("SELECT planned_meters, planned_minutes FROM rides WHERE id=$1", id).Scan(&meters, &minutes); err != nil || meters != 13992 || minutes != 21 {
			t.Fatal("historical plan was modified", err)
		}
	}
	check()
	saved := web.details(t, id)
	if len(saved.PlacePoints) != 2 || !saved.Fare.RoutePriced || saved.Fare.Charges.Subtotal != 2750 {
		t.Fatal("Google quote or separate point cache changed")
	}
	u := rides.UpdateRide{Revision: revision(1), Booking: saved.Booking, DriverID: driver.id}
	u.Booking.InternalNotes = "New note"
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	check()
	if web.details(t, id).Fare.Charges != saved.Fare.Charges {
		t.Fatal("history changed fare")
	}
	u.Revision = revision(2)
	u.Booking.DestinationPlaceID, u.Booking.Destination = "west", "West entrance"
	u.RouteEstimate = b.RouteEstimate
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	check()
	u.Revision = revision(3)
	u.Booking.Stops = []core.Stop{{Address: "Example stop", Point: &core.Point{Latitude: 53.54, Longitude: -113.45}}}
	web.call(t, "PUT", dispatchPath+"/"+id, u, 200)
	check()
	request := rides.ChangeTrip{DriverRevision: rides.DriverRevision{Revision: revision(4)}, Action: "update", Confirm: true, Destination: "Example address"}
	driver.call(t, "POST", driverPath+id+"/actions", request, 200)
	check()
}
