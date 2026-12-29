package server_test

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/app"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/auth"
	"github.com/ohjime/waygon/src/server/src/features/delivery"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

const dispatchPath = "/api/dispatch/rides"
const driverPath = "/api/driver/rides/"
const workPath = "/api/driver/work"
const presencePath = "/api/driver/presence"

type apiUser struct {
	client *http.Client
	origin string
	id     string
	outbox *delivery.Service
}

func account(t *testing.T, db *sql.DB, name string, custom ...core.Providers) apiUser {
	t.Helper()
	issuer := newIssuer(t)
	issuer.subject = "account-" + name
	issuer.username = name
	if name != "dispatch" && name != "desk" {
		issuer.role = "driver"
		issuer.client = "driver"
	}
	var p core.Providers
	if len(custom) > 0 {
		p = custom[0]
	}
	// A shared, test-only session key is required by the test actors' outbox.
	issuer.key = strings.Repeat("1", 64)
	sessions, err := auth.New(db, auth.Config{DispatchOrigin: "http://127.0.0.1:8190", AuthOrigin: issuer.origin, KeycloakOrigin: issuer.origin, SessionKey: issuer.key})
	if err != nil {
		t.Fatal(err)
	}
	outbox := delivery.New(db, p, issuer.key)
	server := httptest.NewUnstartedServer(app.WithProviders(db, "", sessions, false, p, outbox))
	server.Config.ReadTimeout = 5 * time.Second
	server.Config.WriteTimeout = 15 * time.Second
	server.Start()
	t.Cleanup(server.Close)
	c := server.Client()
	c.Timeout = 40 * time.Second
	c.Jar, _ = cookiejar.New(nil)
	user := apiUser{client: c, origin: server.URL, outbox: outbox}
	user.call(t, "GET", workPath, nil, 401)
	user.call(t, "POST", dispatchPath+"/search", map[string]any{}, 401)
	if name == "dispatch" || name == "desk" {
		issuer.authenticate(t, c, server.URL)
		user.call(t, "GET", workPath, nil, 403)
	} else {
		user.call(t, "POST", "/api/auth/device", map[string]any{}, 200)
		user.call(t, "POST", "/api/auth/device/poll", map[string]any{}, 200)
		user.call(t, "POST", dispatchPath+"/search", map[string]any{}, 403)
		user.call(t, "GET", "/api/dispatch/events", nil, 403)
		user.id = read[rides.DriverSession](t, user.call(t, "POST", presencePath, rides.Presence{Online: true}, 200)).DriverID
	}
	return user
}

func (u apiUser) request(method, path string, body any) (int, []byte, error) {
	b, err := json.Marshal(body)
	if err != nil {
		return 0, nil, err
	}
	if body == nil {
		b = nil
	}
	r, err := http.NewRequest(method, u.origin+path, bytes.NewReader(b))
	if err != nil {
		return 0, nil, err
	}
	if body != nil {
		r.Header.Set("Content-Type", "application/json; charset=utf-8")
	}
	res, err := u.client.Do(r)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	return res.StatusCode, raw, err
}
func (u apiUser) call(t *testing.T, method, path string, body any, status int) []byte {
	t.Helper()
	code, raw, err := u.request(method, path, body)
	if err != nil || code != status {
		t.Fatalf("%s %s: received %d, wanted %d, err=%v, response=%s", method, path, code, status, err, raw)
	}
	return raw
}
func read[T any](t *testing.T, raw []byte) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}
func guestBooking(driver string) rides.CreateRide {
	return rides.CreateRide{RequestID: rand.Text(), DriverID: driver, Booking: rides.Booking{
		Guest:       rides.Guest{FirstName: "Passenger", LastName: "P1", Phone: "555-0100"},
		PickupLocal: "2026-12-25T23:55", Pickup: "Northview Centre", Destination: "Westlake Clinic",
		Service: "Accessible Van", Passengers: 2, Payment: "External", DriverNotes: "Meet at ramp",
		CustomerNotes: "North door", InternalNotes: "Dispatch only", ExternalTripID: "PRIVATE-EXT"}}
}
func revision(version int) rides.Revision {
	return rides.Revision{RequestID: rand.Text(), Version: version}
}
func (u apiUser) board(t *testing.T, query map[string]string) rides.Board {
	t.Helper()
	return read[rides.Board](t, u.call(t, "POST", dispatchPath+"/search", query, 200))
}
func (u apiUser) details(t *testing.T, id string) rides.Reservation {
	t.Helper()
	return read[rides.Reservation](t, u.call(t, "GET", dispatchPath+"/"+id, nil, 200))
}
func TestBoardStatusSelectionBeforePaging(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	booking, err := json.Marshal(guestBooking("").Booking)
	if err != nil {
		t.Fatal(err)
	}
	// Place more than a full page of completed rides before the active pickups.
	_, err = db.Exec(`INSERT INTO rides (id,pickup_at,booking,booked_by,driver_id,progress,billing,archived)
 SELECT 'ride-'||n,'2026-12-25 12:00-07'::timestamptz+n*interval '1 minute',$1,'Dispatch',
 CASE WHEN n=42 THEN NULL ELSE $2::uuid END,
 CASE WHEN n<=41 THEN 'completed' WHEN n<=43 THEN 'scheduled' WHEN n=44 THEN 'en_route'
      WHEN n=45 THEN 'arrived' WHEN n=46 THEN 'in_progress' ELSE 'canceled' END,
 CASE WHEN n<=41 THEN 'closed' WHEN n>=47 THEN 'void' ELSE 'open' END, n=48
 FROM generate_series(1,48) n`, booking, driver.id)
	if err != nil {
		t.Fatal(err)
	}
	search := func(q map[string]any) rides.Board {
		t.Helper()
		return read[rides.Board](t, web.call(t, "POST", dispatchPath+"/search", q, 200))
	}
	check := func(q map[string]any, want string) {
		t.Helper()
		board := search(q)
		var ids []string
		for _, row := range board.Rows {
			ids = append(ids, row.ID)
		}
		if got := strings.Join(ids, ","); got != want || board.More {
			t.Fatalf("filter %v returned %q, more=%v, want %q", q, got, board.More, want)
		}
	}
	const active = "ride-42,ride-43,ride-44,ride-45,ride-46"
	check(map[string]any{}, active)
	check(map[string]any{"status": "all"}, active)
	check(map[string]any{"status": "active"}, "ride-44,ride-45,ride-46")
	check(map[string]any{"status": "scheduled"}, "ride-42,ride-43")
	check(map[string]any{"statuses": []string{"arrived", "unassigned", "canceled"}}, "ride-42,ride-45,ride-47")
	check(map[string]any{"statuses": []string{"assigned", "unassigned", "in_progress"}, "driverId": driver.id, "date": "2026-12-25", "query": "northview"}, "ride-43,ride-46")
	check(map[string]any{"statuses": []string{}}, "")
	check(map[string]any{"status": "deleted"}, "ride-48")
	check(map[string]any{"billing": "void"}, "ride-47")
	history := []string{"completed", "canceled"}
	if b := search(map[string]any{"statuses": history}); len(b.Rows) != 40 || !b.More || b.Rows[0].ID != "ride-1" {
		t.Fatal("missing first page of history")
	}
	check(map[string]any{"statuses": history, "offset": 40}, "ride-41,ride-47")
	check(map[string]any{"statuses": []string{"unassigned", "assigned", "en_route", "arrived", "in_progress", "completed", "canceled"}, "offset": 40}, "ride-41,"+active+",ride-47")
	for _, bad := range []map[string]any{
		{"statuses": []string{"unknown"}}, {"statuses": []string{"scheduled"}}, {"statuses": []string{"assigned", "assigned"}},
		{"status": "deleted", "statuses": history},
	} {
		web.call(t, "POST", dispatchPath+"/search", bad, 422)
	}
}

func TestDirectAssignmentToExternalClosure(t *testing.T) {
	db := testDatabase(t)
	web, one, other := account(t, db, "dispatch"), account(t, db, "D1"), account(t, db, "D2")
	create := guestBooking(one.id)
	id := read[rides.Changed](t, web.call(t, "POST", dispatchPath, create, 200)).ID
	if read[rides.Changed](t, web.call(t, "POST", dispatchPath, create, 200)).ID != id {
		t.Fatal("duplicate booking")
	}
	create.Booking.Pickup = "changed"
	web.call(t, "POST", dispatchPath, create, 409)
	board := web.board(t, map[string]string{"query": "passenger p1", "date": "2026-12-25", "status": "assigned"})
	if len(board.Rows) != 1 || !board.Rows[0].Pending || board.Rows[0].Progress != "scheduled" || board.Rows[0].DriverID != one.id {
		t.Fatalf("bad assignment: %+v", board)
	}
	if len(web.board(t, map[string]string{"date": "2026-12-26"}).Rows) != 0 {
		t.Fatal("filtered by UTC instead of local date")
	}
	if got := read[rides.Work](t, other.call(t, "GET", workPath, nil, 200)); len(got.Mine)+len(got.Available)+len(got.Notices) != 0 {
		t.Fatal("private assignment leaked")
	}
	raw := one.call(t, "GET", workPath, nil, 200)
	if bytes.Contains(raw, []byte("Dispatch only")) || bytes.Contains(raw, []byte("PRIVATE-EXT")) {
		t.Fatal("internal data in driver payload")
	}
	work := read[rides.Work](t, raw)
	if len(work.Mine) != 1 || len(work.Notices) != 1 || work.Mine[0].DriverNotes != "Meet at ramp" {
		t.Fatal("missing ride or notification")
	}
	receipt := rides.Presence{Online: true, PresenceVersion: 1, Receipts: []string{work.Notices[0].ID}}
	other.call(t, "POST", presencePath, receipt, 200)
	if web.details(t, id).Deliveries[0].ReceivedAt != nil {
		t.Fatal("another driver acknowledged notice")
	}
	one.call(t, "POST", presencePath, receipt, 200)
	receipt.PresenceVersion++
	one.call(t, "POST", presencePath, receipt, 200)
	if web.details(t, id).Deliveries[0].ReceivedAt == nil || web.board(t, map[string]string{}).Rows[0].Pending {
		t.Fatal("missing receipt")
	}
	one.call(t, "GET", dispatchPath+"/"+id, nil, 403)
	other.call(t, "POST", driverPath+id+"/close", revision(1), 404)
	one.call(t, "POST", driverPath+id+"/close", revision(1), 409)
	one.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(1), Progress: "completed", OccurredAt: time.Now()}, 409)
	start := time.Now().Add(-time.Minute).UTC()
	for i, next := range []string{"en_route", "arrived", "in_progress", "completed"} {
		change := rides.AdvanceRide{Revision: revision(i + 1), Progress: next, OccurredAt: start.Add(time.Duration(i) * time.Second)}
		if i == 1 {
			early := change
			early.OccurredAt = start.Add(-time.Second)
			one.call(t, "POST", driverPath+id+"/progress", early, 422)
		}
		for range 2 {
			ack := read[rides.Changed](t, one.call(t, "POST", driverPath+id+"/progress", change, 200))
			if ack.Version != i+2 {
				t.Fatal("lost replay detection")
			}
		}
	}
	completed := web.details(t, id)
	if completed.Progress != "completed" || completed.Billing != "open" || len(completed.Events) != 5 || completed.Events[1].OccurredAt.Sub(start).Abs() > time.Millisecond {
		t.Fatal("progress and billing must be independent")
	}
	closeRequest := revision(5)
	for range 2 {
		one.call(t, "POST", driverPath+id+"/close", closeRequest, 200)
	}
	one.call(t, "POST", driverPath+id+"/close", revision(6), 409)
	web.call(t, "POST", dispatchPath+"/"+id+"/cancel", rides.CancelRide{Revision: revision(6), Confirm: true}, 409)
	if got := web.details(t, id); got.Billing != "closed" || len(got.Events) != 6 {
		t.Fatal("bad closure")
	}
	var count int
	if db.QueryRow("SELECT count(*) FROM ride_closures").Scan(&count) != nil || count != 1 {
		t.Fatal("duplicate closure")
	}
	if len(read[rides.Work](t, one.call(t, "GET", workPath, nil, 200)).Mine) != 0 {
		t.Fatal("closed ride still exposed")
	}
}

func TestRaceAndReassignment(t *testing.T) {
	db := testDatabase(t)
	web, one, two := account(t, db, "dispatch"), account(t, db, "D1"), account(t, db, "D2")
	id := read[rides.Changed](t, web.call(t, "POST", dispatchPath, guestBooking(""), 200)).ID
	raw := one.call(t, "GET", workPath, nil, 200)
	for _, s := range []string{"Westlake", "555-0100", "Passenger P1", "Dispatch only", "Meet at ramp", "North door"} {
		if bytes.Contains(raw, []byte(s)) {
			t.Fatal("open preview exposed private data")
		}
	}
	if len(read[rides.Work](t, raw).Available) != 1 {
		t.Fatal("job missing")
	}
	attempts := []apiUser{one, two}
	statuses := make([]int, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, user := range attempts {
		wg.Go(func() { <-start; statuses[i], _, _ = user.request("POST", driverPath+id+"/claim", revision(1)) })
	}
	close(start)
	wg.Wait()
	winner, loser := one, two
	if statuses[1] == 200 {
		winner, loser = two, one
	}
	sort.Ints(statuses)
	if statuses[0] != 200 || statuses[1] != 409 || web.details(t, id).DriverID != winner.id {
		t.Fatalf("claim race %v", statuses)
	}
	edit := rides.UpdateRide{Revision: revision(1), Booking: guestBooking("").Booking, DriverID: loser.id}
	web.call(t, "PUT", dispatchPath+"/"+id, edit, 409)
	edit.Revision = revision(2)
	edit.Booking.Pickup = "Park entrance"
	web.call(t, "PUT", dispatchPath+"/"+id, edit, 200)
	if got := read[rides.Work](t, winner.call(t, "GET", workPath, nil, 200)); len(got.Mine) != 0 || len(got.Notices) != 1 || got.Notices[0].Kind != "removed" {
		t.Fatal("previous driver's assignment remained")
	}
	winner.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(2), Progress: "en_route", OccurredAt: time.Now()}, 404)
	path := dispatchPath + "/" + id + "/cancel"
	cancel := rides.CancelRide{Revision: revision(3)}
	web.call(t, "POST", path, cancel, 422)
	if web.details(t, id).Progress != "scheduled" {
		t.Fatal("canceled without confirmation")
	}
	cancel.Confirm = true
	web.call(t, "POST", path, cancel, 200)
	web.call(t, "POST", path, cancel, 200)
	if len(web.board(t, map[string]string{"billing": "void"}).Rows) != 1 {
		t.Fatal("void billing filter dropped cancellation")
	}
	if got := web.details(t, id); got.Progress != "canceled" || got.Billing != "void" || len(got.Deliveries) != 3 {
		t.Fatalf("invalid cancellation: %+v", got)
	}
	if len(web.board(t, map[string]string{}).Rows) != 0 || len(web.board(t, map[string]string{"status": "canceled", "query": "park"}).Rows) != 1 {
		t.Fatal("cancellation list")
	}
	if got := read[rides.Work](t, loser.call(t, "GET", workPath, nil, 200)); len(got.Mine) != 0 || len(got.Notices) != 2 || got.Notices[1].Kind != "canceled" {
		t.Fatal("driver did not receive cancellation")
	}
}

func TestDriverPresenceReadFailureIsRetryable(t *testing.T) {
	db := testDatabase(t)
	driver := account(t, db, "D1")
	p := rides.Presence{Online: true, PresenceVersion: 1, ExpectedDriverID: driver.id}
	// Fail only the presence lookup in this private, disposable schema.
	if _, err := db.Exec("ALTER TABLE fleet_members RENAME COLUMN preferences TO paused_preferences"); err != nil {
		t.Fatal(err)
	}
	driver.call(t, "POST", presencePath, p, 503)
	if _, err := db.Exec("ALTER TABLE fleet_members RENAME COLUMN paused_preferences TO preferences"); err != nil {
		t.Fatal(err)
	}
	driver.call(t, "POST", presencePath, p, 200)
	p.PresenceVersion = 2
	p.ExpectedDriverID = "different-driver"
	driver.call(t, "POST", presencePath, p, 403)
}

func TestEightIntermediateStopsExcludePickupAndDestination(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	settings := web.settings(t)
	settings.Permissions.UpdateDetails = true
	web.configure(t, settings)
	b := guestBooking(driver.id)
	for range 8 {
		b.Booking.Stops = append(b.Booking.Stops, core.Stop{Address: "Sample stop"})
	}
	id := web.book(t, b)
	web.call(t, "POST", webAPI+"quote", b.Booking, 200)
	request := rides.ChangeTrip{DriverRevision: rides.DriverRevision{Revision: revision(1)}, Action: "update", Confirm: true, Destination: b.Booking.Destination, Stops: b.Booking.Stops, Notes: "Sample correction"}
	driver.call(t, "POST", driverPath+id+"/actions", request, 200)
	b.RequestID = rand.Text()
	b.Booking.Stops = append(b.Booking.Stops, core.Stop{Address: "Extra stop"})
	web.call(t, "POST", dispatchPath, b, 422)
	web.call(t, "POST", webAPI+"quote", b.Booking, 422)
	request.Revision = revision(2)
	request.Stops = b.Booking.Stops
	driver.call(t, "POST", driverPath+id+"/actions", request, 422)
	if len(web.details(t, id).Booking.Stops) != 8 {
		t.Fatal("driver edit exceeded stop cap")
	}
}

func TestBookingValidationAndPresence(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	for _, bad := range []string{"2026-03-08T02:30", "2025-11-02T01:30", "2026-02-31T12:00"} {
		b := guestBooking("")
		b.Booking.PickupLocal = bad
		web.call(t, "POST", dispatchPath, b, 422)
	}
	for _, mutate := range []func(b *rides.CreateRide){
		func(b *rides.CreateRide) { b.Booking.Guest.Email = "bad" },
		func(b *rides.CreateRide) { b.Booking.Guest.Phone = "abcde12345" },
		func(b *rides.CreateRide) { b.Booking.Pickup = "  " },
		func(b *rides.CreateRide) { b.DriverID = "missing" },
		func(b *rides.CreateRide) { b.Booking.Payment = "Credit" },
		func(b *rides.CreateRide) { b.Booking.Passengers = 0 },
	} {
		b := guestBooking("")
		mutate(&b)
		web.call(t, "POST", dispatchPath, b, 422)
	}
	fix := rides.Location{Latitude: 1.25, Longitude: 2.5, SampledAt: time.Now().UTC()}
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 1, Location: &fix}, 200)
	if d := web.board(t, map[string]string{}).Drivers[0]; !d.Online || d.Location == nil || d.Location.Latitude != 1.25 {
		t.Fatal("missing live location")
	}
	old := fix
	old.SampledAt = time.Now().Add(-time.Hour)
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 2, Location: &old}, 200)
	if d := web.board(t, map[string]string{}).Drivers[0]; d.Location == nil || !d.Online {
		t.Fatal("old GPS sample erased current data")
	}
	driver.call(t, "POST", presencePath, rides.Presence{PresenceVersion: 3}, 200)
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 3}, 409)
	if d := web.board(t, map[string]string{}).Drivers[0]; d.Online || d.Location != nil || d.LastLocation != nil {
		t.Fatal("late heartbeat revived driver or stored an undisclosed location")
	}
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 4, Location: &fix}, 200)
	if _, err := db.Exec("UPDATE ride_drivers SET last_seen=now()-interval '46 seconds'"); err != nil {
		t.Fatal(err)
	}
	if d := web.board(t, map[string]string{}).Drivers[0]; d.Online || d.Location != nil {
		t.Fatal("stale driver remained online")
	}
	id := read[rides.Changed](t, web.call(t, "POST", dispatchPath, guestBooking(""), 200)).ID
	claim := driverPath + id + "/claim"
	denial := func(expected string) string {
		body := rides.DriverRevision{Revision: revision(1), ExpectedDriverID: expected}
		return read[struct{ Type string }](t, driver.call(t, "POST", claim, body, 403)).Type
	}
	if denial(driver.id) != "urn:waygon:driver-offline" || denial("another-account") == "urn:waygon:driver-offline" {
		t.Fatal("an expired heartbeat must be distinct from an account mismatch")
	}
	driver.call(t, "POST", presencePath, rides.Presence{Online: true, PresenceVersion: 5, ExpectedDriverID: driver.id}, 200)
	driver.call(t, "POST", claim, rides.DriverRevision{Revision: revision(1), ExpectedDriverID: driver.id}, 200)
	for _, q := range []string{"555", "5550100", "555 0100"} {
		if !strings.Contains(string(web.call(t, "POST", "/api/dispatch/guests/search", map[string]string{"query": q}, 200)), "P1") {
			t.Fatal("guest lookup", q)
		}
	}
}

func TestStreamWakesAfterCommit(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	res, err := web.client.Get(web.origin + "/api/dispatch/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatal("stream missing")
	}
	stream := bufio.NewReader(res.Body)
	next := func() {
		payload, err := stream.ReadString('\n')
		if err != nil || payload != "data: refresh\n" {
			t.Fatalf("invalid stream signal: %s %v", payload, err)
		}
		stream.ReadString('\n')
	}
	next()
	// Use the real HTTP timeouts. The stream must outlast both of them and
	// keep sending after a keepalive. Revoking the session stops the next tick.
	heartbeat, err := stream.ReadString('\n')
	if err != nil || heartbeat != ": keepalive\n" {
		t.Fatalf("live connection ended early: %v, %q", err, heartbeat)
	}
	stream.ReadString('\n')
	web.call(t, "POST", dispatchPath, guestBooking(""), 200)
	next()
	if len(web.board(t, map[string]string{}).Rows) != 1 {
		t.Fatal("read after commit")
	}
	web.call(t, "POST", "/api/auth/logout", map[string]any{}, 204)
	if _, err = stream.ReadByte(); err != io.EOF {
		t.Fatalf("stream still open after logout: %v", err)
	}
}

func TestConcurrentBookingRetryAndMigration(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	b := guestBooking(driver.id)
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() {
			status, _, err := web.request("POST", dispatchPath, b)
			if err != nil || status != 200 {
				t.Errorf("retry %d %v", status, err)
			}
		})
	}
	wg.Wait()
	if err := rides.Prepare(db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("UPDATE ride_notices SET created_at=now()-interval '31 seconds'"); err != nil {
		t.Fatal(err)
	}
	board := web.board(t, map[string]string{"status": "pending"})
	if len(board.Rows) != 1 || board.Unconfirmed != 1 || len(web.details(t, board.Rows[0].ID).Events) != 1 {
		t.Fatalf("lost or repeated save after migration: %+v", board)
	}
}

func TestCannotBackdateBeforeClaim(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	id := read[rides.Changed](t, web.call(t, "POST", dispatchPath, guestBooking(""), 200)).ID
	if _, err := db.Exec("UPDATE ride_events SET occurred_at=now()-interval '1 day'"); err != nil {
		t.Fatal(err)
	}
	driver.call(t, "POST", driverPath+id+"/claim", revision(1), 200)
	driver.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(2), Progress: "en_route", OccurredAt: time.Now().Add(-time.Hour)}, 422)
}

func TestDriverCommandsRejectAnAccountChange(t *testing.T) {
	db := testDatabase(t)
	web, one, two := account(t, db, "dispatch"), account(t, db, "D1"), account(t, db, "D2")
	id := read[rides.Changed](t, web.call(t, "POST", dispatchPath, guestBooking(""), 200)).ID
	fix := rides.Location{Latitude: 1, Longitude: 2, SampledAt: time.Now().UTC()}
	// The OS switched to a different signed-in account before delivery.
	two.call(t, "POST", presencePath, rides.Presence{ExpectedDriverID: one.id, Online: true, PresenceVersion: 1, Location: &fix}, 403)
	two.call(t, "POST", driverPath+id+"/claim", rides.DriverRevision{Revision: revision(1), ExpectedDriverID: one.id}, 403)
	for _, d := range web.board(t, map[string]string{}).Drivers {
		if d.Location != nil {
			t.Fatal("wrong account received location")
		}
	}
	two.call(t, "POST", driverPath+id+"/claim", rides.DriverRevision{Revision: revision(1), ExpectedDriverID: two.id}, 200)
	two.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(2), ExpectedDriverID: one.id, Progress: "en_route", OccurredAt: time.Now()}, 403)
	two.call(t, "POST", driverPath+id+"/close", rides.DriverRevision{Revision: revision(2), ExpectedDriverID: one.id}, 403)
	if r := web.details(t, id); r.DriverID != two.id || r.Version != 2 || r.Progress != "scheduled" {
		t.Fatal("a stale account wrote to the ride")
	}
}

func TestCancelAgainstClaimOrProgress(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	for _, assigned := range []string{"", driver.id} {
		id := read[rides.Changed](t, web.call(t, "POST", dispatchPath, guestBooking(assigned), 200)).ID
		path := driverPath + id + "/claim"
		var action any = revision(1)
		if assigned != "" {
			path = driverPath + id + "/progress"
			action = rides.AdvanceRide{Revision: revision(1), Progress: "en_route", OccurredAt: time.Now()}
		}
		begin := make(chan struct{})
		var wg sync.WaitGroup
		var canceled, changed int
		wg.Go(func() {
			<-begin
			canceled, _, _ = web.request("POST", dispatchPath+"/"+id+"/cancel", rides.CancelRide{Revision: revision(1), Confirm: true})
		})
		wg.Go(func() { <-begin; changed, _, _ = driver.request("POST", path, action) })
		close(begin)
		wg.Wait()
		r := web.details(t, id)
		if r.Version != 2 || len(r.Events) != 2 {
			t.Fatal("a competing decision bypassed the version check")
		}
		if canceled == 200 && changed == 409 && r.Progress == "canceled" && r.Billing == "void" {
			continue
		}
		if canceled == 409 && changed == 200 && r.DriverID == driver.id && r.Billing == "open" && ((assigned == "" && r.Progress == "scheduled") || (assigned != "" && r.Progress == "en_route")) {
			continue
		}
		t.Fatalf("inconsistent outcome: canceled %d, driver %d, state %s", canceled, changed, r.Progress)
	}
}

func TestReservationAuditAndSoftDelete(t *testing.T) {
	db := testDatabase(t)
	office, agent, driver := account(t, db, "dispatch"), account(t, db, "desk"), account(t, db, "D1")
	b := guestBooking("")
	id := office.book(t, b)
	path := dispatchPath + "/" + id
	// Existing rows predate the display-name snapshot. Do not expose subjects
	// or infer that the person who booked a ride made all subsequent changes.
	if _, err := db.Exec("UPDATE ride_events SET author=NULL,actor_role=NULL WHERE ride_id=$1", id); err != nil {
		t.Fatal(err)
	}
	booking := office.details(t, id).Booking
	booking.BookingAgent = " Sample Agent "
	booking.InternalNotes = "Private test"
	update := rides.UpdateRide{Revision: revision(1), Booking: booking, DriverID: driver.id}
	for range 2 {
		agent.call(t, "PUT", path, update, 200)
	}
	update.Revision = revision(1)
	office.call(t, "PUT", path, update, 409)
	got := office.details(t, id)
	if got.BookedBy != "dispatch" || got.Booking.BookingAgent != "Sample Agent" || len(got.Events) != 2 || got.Events[0].Author != got.BookedBy {
		t.Fatal("booking attribution, contact or revision count changed")
	}
	edit := got.Events[1]
	if edit.Version != 2 || edit.Author != "desk" || edit.Role != "Dispatch" || strings.Join(edit.Fields, ",") != "Booking agent,Internal notes,Driver" {
		t.Fatal("missing author or changed fields")
	}
	events, _ := json.Marshal(got.Events)
	for _, text := range []string{"account-desk", "Private test", "Sample Agent", booking.Guest.Phone, booking.Pickup, update.RequestID} {
		if bytes.Contains(events, []byte(text)) {
			t.Fatal("audit projection contains private values")
		}
	}
	if bytes.Contains(driver.call(t, "GET", workPath, nil, 200), []byte("Sample Agent")) {
		t.Fatal("driver received the booking agent")
	}
	remove := rides.CancelRide{Revision: revision(2), Archive: true}
	office.call(t, "POST", path+"/cancel", remove, 422)
	remove.Confirm = true
	for range 2 {
		office.call(t, "POST", path+"/cancel", remove, 200)
	}
	got = office.details(t, id)
	if !got.Archived || got.Progress != "canceled" || got.Billing != "void" || len(got.Events) != 3 || got.Events[2].Action != "deleted" || got.Deliveries[0].Kind != "canceled" {
		t.Fatal("soft delete must cancel, notify the driver and retain one audit event")
	}
	office.call(t, "POST", path+"/archive", rides.ArchiveRide{Revision: revision(3), Confirm: true}, 200)
	got = office.details(t, id)
	if got.Archived || got.Progress != "canceled" || got.Billing != "void" || got.Events[3].Action != "restored" {
		t.Fatal("restore reopened a trip or lost its audit history")
	}
}
