package server_test

import (
	"bytes"
	"context"
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestTripPlacesRoundTrip(t *testing.T) {
	db := testDatabase(t)
	admin, driver := account(t, db, "dispatch"), account(t, db, "D1")
	req := guestBooking(driver.id)
	req.Booking.PickupPlaceID = "place_A"
	req.Booking.LandmarkIDs = []string{"place_A"}
	req.Booking.DestinationPlaceID = "place_B"
	req.Booking.Stops = []core.Stop{{PlaceID: "place_1", Address: "Via Street"}}
	for i, key := range []string{"place_A", "place_1", "place_B"} {
		req.PlacePoints = append(req.PlacePoints, rides.PlacePoint{PlaceID: key, Point: core.Point{Latitude: 53.5123 + float64(i)/100, Longitude: -113.5}, FetchedAt: time.Now().UTC().Add(-time.Minute).Truncate(time.Microsecond)})
	}
	id := admin.book(t, req)
	if admin.book(t, req) != id {
		t.Fatal("duplicate trip")
	}
	got := admin.details(t, id)
	if row := admin.board(t, map[string]string{"query": id}).Rows[0]; row.PickupLandmarkID != "place_A" || row.DestinationLandmarkID != "" {
		t.Fatal("board must distinguish the linked landmark from a street address")
	}
	if len(got.PlacePoints) != 3 || got.PlacePoints[0].Point != req.PlacePoints[1].Point || got.Booking.PickupPoint != nil || got.Booking.Stops[0].Point != nil || got.Booking.DestinationPoint != nil || !reflect.DeepEqual(got.Booking.LandmarkIDs, req.Booking.LandmarkIDs) {
		t.Fatal("lost place metadata or used it for pricing")
	}
	if r := driver.work(t).Mine[0]; r.PickupPlaceID != "place_A" || r.DestinationPlaceID != "place_B" || r.Stops[0].PlaceID != "place_1" || r.PickupPoint != nil || !reflect.DeepEqual(r.GooglePlacePoints, got.PlacePoints) {
		t.Fatal("incorrect navigation references")
	}
	var stored []byte
	if err := db.QueryRow("SELECT booking FROM rides WHERE id=$1", id).Scan(&stored); err != nil || bytes.Contains(stored, []byte("latitude")) {
		t.Fatal("raw coordinates in booking")
	}
	events, _ := json.Marshal(got.Events)
	if bytes.Contains(events, []byte("place_A")) || bytes.Contains(events, []byte("53.5123")) {
		t.Fatal("locations in audit")
	}
	path := dispatchPath + "/" + id
	edit := rides.UpdateRide{Revision: revision(1), Booking: got.Booking, DriverID: driver.id}
	edit.Booking.Stops = nil
	edit.PlacePoints = req.PlacePoints
	admin.call(t, "PUT", path, edit, 422)
	edit.PlacePoints = nil
	admin.call(t, "PUT", path, edit, 200)
	if got = admin.details(t, id); len(got.PlacePoints) != 2 || !got.PlacePoints[0].FetchedAt.Equal(req.PlacePoints[0].FetchedAt) {
		t.Fatal("removed stop or extended cache lifetime")
	}
	if !reflect.DeepEqual(driver.work(t).Mine[0].GooglePlacePoints, got.PlacePoints) {
		t.Fatal("Driver kept a removed stop or lost the remaining pins")
	}
	if _, err := db.Exec("UPDATE ride_place_points SET fetched_at=now()-interval '672 hours' WHERE ride_id=$1", id); err != nil {
		t.Fatal(err)
	}
	if raw := driver.call(t, "GET", workPath, nil, 200); bytes.Contains(raw, []byte("googlePlacePoints")) || !bytes.Contains(raw, []byte("place_A")) {
		t.Fatal("an expired point should disappear without losing its navigation ID")
	}
	if got = admin.details(t, id); len(got.PlacePoints) != 0 || got.Booking.PickupPlaceID != "place_A" {
		t.Fatal("expired pin visible or lost place ID")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go rides.ExpirePlacePoints(ctx, db)
	for deadline := time.Now().Add(2 * time.Second); ; {
		var remaining int
		if err := db.QueryRow("SELECT count(*) FROM ride_place_points WHERE ride_id=$1", id).Scan(&remaining); err != nil {
			t.Fatal(err)
		}
		if remaining == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("expired cache not removed")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAssignedGooglePointsAreScopedToRideAndDriver(t *testing.T) {
	db := testDatabase(t)
	web, one, two := account(t, db, "dispatch"), account(t, db, "D1"), account(t, db, "D2")
	b := guestBooking(one.id)
	b.Booking.Pickup, b.Booking.PickupPlaceID = "Southgate Sample, Edmonton", "south"
	b.Booking.Destination, b.Booking.DestinationPlaceID = "Northgate Sample, Edmonton", "north"
	at := time.Now().Add(-27 * 24 * time.Hour).UTC().Truncate(time.Microsecond)
	south := rides.PlacePoint{PlaceID: "south", Point: core.Point{Latitude: 53.48, Longitude: -113.52}, FetchedAt: at}
	north := rides.PlacePoint{PlaceID: "north", Point: core.Point{Latitude: 53.60, Longitude: -113.49}, FetchedAt: at}
	b.PlacePoints = []rides.PlacePoint{south, north}
	first := web.book(t, b)
	b.RequestID = create().RequestID
	b.PlacePoints = web.details(t, first).PlacePoints
	copyID := web.book(t, b)
	b.RequestID = create().RequestID
	b.Booking.Pickup, b.Booking.Destination = b.Booking.Destination, b.Booking.Pickup
	b.Booking.PickupPlaceID, b.Booking.DestinationPlaceID = "north", "south"
	// A repeated stop uses one row. A newer lookup belongs to this trip alone.
	b.Booking.Stops = []core.Stop{{Address: "Southgate Sample, Edmonton", PlaceID: "south"}}
	newNorth := north
	newNorth.Latitude, newNorth.FetchedAt = 53.61, at.Add(time.Hour)
	b.PlacePoints = []rides.PlacePoint{south, newNorth}
	reverse := web.book(t, b)
	b.RequestID, b.DriverID = create().RequestID, ""
	open := web.book(t, b)
	if _, err := db.Exec("INSERT INTO ride_place_points VALUES ($1,'unlinked',54,-114,now())", first); err != nil {
		t.Fatal(err)
	}
	work := one.work(t)
	if len(work.Mine) != 3 || len(work.Available) != 1 || work.Available[0].ID != open {
		t.Fatal("expected three assignments and one available job")
	}
	for _, ride := range work.Mine {
		want := north
		if ride.ID == reverse {
			want = newNorth
		}
		if len(ride.GooglePlacePoints) != 2 || ride.GooglePlacePoints[0] != want || ride.GooglePlacePoints[1] != south {
			t.Fatalf("wrong pins or timestamps for %s", ride.ID)
		}
	}
	if raw := two.call(t, "GET", workPath, nil, 200); !bytes.Contains(raw, []byte(open)) || bytes.Contains(raw, []byte("googlePlacePoints")) || bytes.Contains(raw, []byte("fetchedAt")) {
		t.Fatal("open jobs must omit cached coordinates")
	}
	path := dispatchPath + "/" + copyID
	web.call(t, "PUT", path, rides.UpdateRide{Revision: revision(1), Booking: web.details(t, copyID).Booking, DriverID: two.id}, 200)
	if mine := two.work(t).Mine; len(mine) != 1 || mine[0].ID != copyID || len(mine[0].GooglePlacePoints) != 2 {
		t.Fatal("new assignee did not receive the copy's pins")
	}
	if len(one.work(t).Mine) != 2 {
		t.Fatal("previous assignee retained the copy")
	}
	web.call(t, "POST", path+"/cancel", rides.CancelRide{Revision: revision(2), Confirm: true}, 200)
	if bytes.Contains(two.call(t, "GET", workPath, nil, 200), []byte("googlePlacePoints")) {
		t.Fatal("cancellation left assigned points visible")
	}
	one.progress(t, first, 1)
	for _, ride := range one.work(t).Mine {
		if ride.ID == first {
			if ride.Progress != "completed" || len(ride.GooglePlacePoints) != 0 || len(web.details(t, first).PlacePoints) != 2 {
				t.Fatal("completion should remove the Driver pins while preserving Dispatch's original points")
			}
			return
		}
	}
	t.Fatal("completed ride should remain available for billing")
}

func TestSelectedAddressesReachDriver(t *testing.T) {
	db := testDatabase(t)
	admin, driver := account(t, db, "dispatch"), account(t, db, "D1")
	req := guestBooking(driver.id)
	req.Booking.Pickup = "Southgate Sample, 111 Example Avenue NW, Edmonton, AB, Canada"
	req.Booking.Destination = "North Sample Clinic, 222 Example Road NW, Edmonton, AB, Canada"
	req.Booking.PickupPlaceID = "south_test"
	req.Booking.DestinationPlaceID = "north_test"
	req.Booking.Stops = []core.Stop{{PlaceID: "via_test", Address: "333 Example Street NW, Edmonton, AB, Canada"}}
	for _, field := range []string{"pickup", "destination", "stop"} {
		bad := req
		bad.RequestID = create().RequestID
		switch field {
		case "pickup":
			bad.Booking.Pickup = "Southgate…"
		case "destination":
			bad.Booking.Destination = "North..."
		case "stop":
			bad.Booking.Stops = []core.Stop{{PlaceID: "via_test", Address: "Saved map pin"}}
		}
		admin.call(t, "POST", dispatchPath, bad, 422)
	}
	id := admin.book(t, req)
	edit := rides.UpdateRide{Revision: revision(1), Booking: req.Booking, DriverID: driver.id}
	edit.Booking.Destination = "North…"
	admin.call(t, "PUT", dispatchPath+"/"+id, edit, 422)
	saved := admin.details(t, id).Booking
	row := admin.board(t, map[string]string{"query": id}).Rows[0]
	work := driver.work(t).Mine
	if saved.Pickup != req.Booking.Pickup || saved.Destination != req.Booking.Destination ||
		row.Pickup != saved.Pickup || row.Destination != saved.Destination ||
		len(work) != 1 || work[0].Pickup != saved.Pickup || work[0].Destination != saved.Destination ||
		work[0].PickupPlaceID != req.Booking.PickupPlaceID || work[0].DestinationPlaceID != req.Booking.DestinationPlaceID ||
		len(work[0].Stops) != 1 || work[0].Stops[0].Address != req.Booking.Stops[0].Address {
		t.Fatal("Dispatch and Driver must receive the complete selected addresses and navigation links")
	}
	// Simulate a trip created before fragments were blocked. A notes change
	// must remain possible without inventing a replacement address.
	if _, err := db.Exec(`UPDATE rides SET booking=jsonb_set(booking, '{pickup}', '"Southgate…"') WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	edit = rides.UpdateRide{Revision: revision(1), Booking: admin.details(t, id).Booking, DriverID: driver.id}
	edit.Booking.DriverNotes = "Wait by the door"
	admin.call(t, "PUT", dispatchPath+"/"+id, edit, 200)
	edit.Revision = revision(2)
	edit.Booking.Pickup = req.Booking.Pickup
	admin.call(t, "PUT", dispatchPath+"/"+id, edit, 200)
	if driver.work(t).Mine[0].Pickup != req.Booking.Pickup {
		t.Fatal("driver did not receive the corrected pickup")
	}
}

func TestSelectedTextDoesNotRequireLiveLookup(t *testing.T) {
	db := testDatabase(t)
	admin, driver := account(t, db, "dispatch"), account(t, db, "D1")
	req := guestBooking(driver.id)
	req.Booking.Pickup = "Northgate Centre, 137 Avenue Northwest, Edmonton, AB, Canada"
	req.Booking.Destination = "Southgate Centre, 111 Street Northwest, Edmonton, AB, Canada"
	req.Booking.PickupPlaceID, req.Booking.DestinationPlaceID = "north_test", "south_test"
	req.Booking.Stops = []core.Stop{{Address: "Example Hall", PlaceID: "stop_test"}}
	req.Booking.LandmarkIDs = []string{}
	id := admin.book(t, req)
	check := func(b rides.Booking) {
		t.Helper()
		saved := admin.details(t, id).Booking
		row := admin.board(t, map[string]string{"query": id}).Rows[0]
		job := driver.work(t).Mine[0]
		if saved.LandmarkIDs == nil || len(saved.LandmarkIDs) != 0 || row.PickupLandmarkID != "" || row.DestinationLandmarkID != "" ||
			saved.Pickup != b.Pickup || saved.Destination != b.Destination || row.Pickup != b.Pickup || row.Destination != b.Destination ||
			job.Pickup != b.Pickup || job.Destination != b.Destination || job.PickupPlaceID != b.PickupPlaceID ||
			job.DestinationPlaceID != b.DestinationPlaceID || !reflect.DeepEqual(job.Stops, b.Stops) {
			t.Fatal("selected locations changed or required a second lookup")
		}
	}
	check(req.Booking)
	edit := rides.UpdateRide{Revision: revision(1), Booking: admin.details(t, id).Booking, DriverID: driver.id}
	edit.Booking.Destination = "Example Airport"
	edit.Booking.DestinationPlaceID = "airport_test"
	admin.call(t, "PUT", dispatchPath+"/"+id, edit, 200)
	check(edit.Booking)
}

func TestBoardLandmarkReferences(t *testing.T) {
	db := testDatabase(t)
	admin := account(t, db, "dispatch")
	req := guestBooking("")
	req.Booking.Pickup = "West edmon"
	req.Booking.Destination = "north g"
	req.Booking.PickupPlaceID = "west_id"
	req.Booking.DestinationPlaceID = "north_id"
	id := admin.book(t, req)
	row := func() rides.RideRow { return admin.board(t, map[string]string{"query": id}).Rows[0] }
	if r := row(); r.PickupLandmarkID != "west_id" || r.DestinationLandmarkID != "north_id" {
		t.Fatal("missing legacy place IDs on the board")
	}
	edit := rides.UpdateRide{Revision: revision(1), Booking: req.Booking}
	edit.Booking.Pickup = "44 Sample Street, Edmonton, AB"
	edit.Booking.Destination = "South door, loading bay"
	edit.Booking.LandmarkIDs = []string{"north_id"}
	admin.call(t, "PUT", dispatchPath+"/"+id, edit, 200)
	if r := row(); r.PickupLandmarkID != "" || r.DestinationLandmarkID != "north_id" {
		t.Fatal("explicit linked place must override text heuristics")
	}
	edit.Revision = revision(2)
	edit.Booking.Destination = "Custom entrance"
	edit.Booking.DestinationPlaceID = ""
	edit.Booking.LandmarkIDs = nil
	admin.call(t, "PUT", dispatchPath+"/"+id, edit, 200)
	if r := row(); r.PickupLandmarkID != "" || r.DestinationLandmarkID != "" || r.Destination != "Custom entrance" {
		t.Fatal("do not look up civic addresses or free text")
	}
}

func TestDispatcherEditingPermissions(t *testing.T) {
	db := testDatabase(t)
	admin, desk := account(t, db, "dispatch"), account(t, db, "desk")
	path := webAPI + "directory"
	customer := fleet.DirectoryChange{Change: create(), Kind: "customer", Data: fleet.Entry{Contact: fleet.Contact{Name: "Sample", LastName: "Guest", Phone: "7805550190", Email: "guest@example.test"}, Status: "active"}}
	saved := read[core.Saved](t, admin.call(t, "PUT", path, customer, 200))
	customer.Change = save(saved)
	customer.Data.Notes = "Use accessible entrance"
	updated := read[core.Saved](t, desk.call(t, "PUT", path, customer, 200))
	for _, edit := range []func(*fleet.DirectoryChange){
		func(r *fleet.DirectoryChange) { r.Data.Name = "Replaced" },
		func(r *fleet.DirectoryChange) { r.Data.Email = "replaced@example.test" },
		func(r *fleet.DirectoryChange) { r.Data.Phone = "7805550101" },
		func(r *fleet.DirectoryChange) { r.Data.Address = "Other" },
		func(r *fleet.DirectoryChange) { r.Data.Reference = "Other" },
		func(r *fleet.DirectoryChange) { r.Data.AccountID = "Other" },
		func(r *fleet.DirectoryChange) { r.Data.Status = "suspended" },
		func(r *fleet.DirectoryChange) { r.Archived = true },
	} {
		b := customer
		b.Change = save(updated)
		edit(&b)
		desk.call(t, "PUT", path, b, 403)
	}
	b := guestBooking("")
	b.Booking.CustomerID = saved.ID
	desk.call(t, "POST", dispatchPath, b, 422)
	b.Booking.Guest = rides.Guest{FirstName: "Sample", LastName: "Guest", Phone: "7805550190", Email: "guest@example.test"}
	id := desk.book(t, b)
	trip := desk.details(t, id)
	change := rides.UpdateRide{Revision: revision(1), Booking: trip.Booking}
	change.Booking.Guest.FirstName = "Other"
	desk.call(t, "PUT", dispatchPath+"/"+id, change, 422)
	change.Booking.Guest = trip.Booking.Guest
	change.Booking.CustomerID = ""
	desk.call(t, "PUT", dispatchPath+"/"+id, change, 422)
	unlinked := admin.book(t, guestBooking(""))
	change.Booking = desk.details(t, unlinked).Booking
	change.Booking.Guest.Phone = "7805550110"
	desk.call(t, "PUT", dispatchPath+"/"+unlinked, change, 403)
	change.Booking = trip.Booking
	change.Booking.InternalNotes = "Trip note"
	change.Booking.Passengers = 3
	desk.call(t, "PUT", dispatchPath+"/"+id, change, 200)
	got := desk.details(t, id)
	if got.Booking.Guest != trip.Booking.Guest || got.Booking.Passengers != 3 || got.Booking.InternalNotes != "Trip note" || got.Version != 2 {
		t.Fatal("dispatcher failed to edit trip independently from customer")
	}
}

func TestDispatchCorrectsActiveAndPastTrips(t *testing.T) {
	db := testDatabase(t)
	admin, desk, driver := account(t, db, "dispatch"), account(t, db, "desk"), account(t, db, "D1")
	id := admin.book(t, guestBooking(driver.id))
	path := dispatchPath + "/" + id
	version := 1
	for _, stage := range []string{"en_route", "arrived", "in_progress", "completed"} {
		driver.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(version), Progress: stage, OccurredAt: time.Now()}, 200)
		version++
		edit := rides.UpdateRide{Revision: revision(version), Booking: desk.details(t, id).Booking, DriverID: driver.id}
		edit.Booking.InternalNotes = "Reviewed " + stage
		desk.call(t, "PUT", path, edit, 200)
		version++
		if got := desk.details(t, id); got.Progress != stage || got.Version != version || got.Booking.InternalNotes != edit.Booking.InternalNotes {
			t.Fatal("stage or updated trip lost")
		}
	}
	driver.call(t, "POST", driverPath+id+"/close", revision(version), 200)
	closed := desk.details(t, id)
	edit := rides.UpdateRide{Revision: revision(closed.Version), Booking: closed.Booking, DriverID: driver.id}
	edit.Booking.Pickup = "Corrected pickup"
	edit.Booking.CustomerNotes = "Updated note"
	edit.Booking.Passengers = 4
	edit.Booking.Rates = &core.Rates{Mode: "flat", Base: 9999}
	desk.call(t, "PUT", path, edit, 200)
	desk.call(t, "PUT", path, edit, 200)
	after := desk.details(t, id)
	if after.Billing != "closed" || after.Progress != "completed" || !reflect.DeepEqual(after.Fare, closed.Fare) || after.Booking.Pickup != edit.Booking.Pickup || len(after.Deliveries) != len(closed.Deliveries) || after.Version != closed.Version+1 {
		t.Fatal("correction changed settled fare, driver notices, or progress")
	}
	cancelled := admin.book(t, guestBooking(driver.id))
	path = dispatchPath + "/" + cancelled
	admin.call(t, "POST", path+"/cancel", rides.CancelRide{Revision: revision(1), Confirm: true}, 200)
	void := desk.details(t, cancelled)
	edit = rides.UpdateRide{Revision: revision(void.Version), Booking: void.Booking, DriverID: driver.id}
	edit.Booking.DriverNotes = "Correction"
	desk.call(t, "PUT", path, edit, 200)
	if got := desk.details(t, cancelled); got.Billing != "void" || got.Progress != "canceled" || len(got.Deliveries) != len(void.Deliveries) || got.Booking.DriverNotes != "Correction" {
		t.Fatal("cancelled correction changed lifecycle")
	}
}
