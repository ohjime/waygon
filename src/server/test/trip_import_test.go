package server_test

import (
	"crypto/sha256"
	"database/sql"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/app/tripimport"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

// Fictional contacts. The quoted notes include a newline and a comma, and
// the pickup has seconds that must survive a later reservation correction.
const tripHeader = "ride_id,ride_external_id,ride_status,ride_pickupDate,ride_createdDate,ride_arrivedDate,ride_startDate,ride_endDate,ride_startAddr,ride_endAddr,ride_duration_minutes,ride_kilometers,ride_waiting_time_minutes,ride_passengers,customer_name,customer_phone,customer_email,driver_identifier,driver_name,driver_phone,driver_email,account_name,account_id,service_type,ride_transaction_currency,ride_transaction_total,ride_transaction_subtotal,ride_transaction_tax,ride_transaction_tip,ride_dispatcher_notes,ride_chat_history,ride_bank_deposit_id\n"
const tripRow = `trip-A,ext-A,Completed,2026-02-03 09:15:32,2026-01-28 14:00,2026-02-03 09:15,2026-02-03 09:18,2026-02-03 09:40,"North, Gate",South Gate,21.75,7.456,3,2,Alex Example,+1 (780) 555-0100,alex@example.test,D-11,Terry Sample,7805550123,terry@example.test,Sample Payer,Org-12,Legacy service,CAD,31.19,27.80,1.39,2.00,"fictional
notes",discard-me,discard-me
`

func applyOptions(file string) tripimport.Options {
	return tripimport.Options{Apply: true, SHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(file)))}
}

func withPins(file string) string {
	file = strings.Replace(file, "ride_startAddr,ride_endAddr,", "ride_startAddr,ride_endAddr,ride_start_coordinate,ride_end_coordinate,", 1)
	return strings.ReplaceAll(file, "South Gate,", `South Gate,"[53.512345,-113.467891]","[53.567891,-113.412345]",`)
}

func TestImportFleetPlaces(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	file := withPins(tripHeader + tripRow)
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), tripimport.Options{})
	if err != nil || got.PickupPins != 1 || got.DestinationPins != 1 {
		t.Fatal("missing preview counts", got, err)
	}
	checkImportCount(t, db, "rides", 0)
	if applied, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || applied != got {
		t.Fatal("preview differed from apply", applied, err)
	}
	row := web.board(t, map[string]string{"status": "completed"}).Rows[0]
	if row.Pickup != "North, Gate" || row.Destination != "South Gate" || row.PickupLandmarkID != "" || row.DestinationLandmarkID != "" {
		t.Fatal("fleet labels must display without a Google lookup")
	}
	r := web.details(t, row.ID)
	if len(r.PlacePoints) != 0 || r.Booking.PickupPlaceID != "" || r.Booking.DestinationPlaceID != "" ||
		r.Booking.PickupPoint == nil || *r.Booking.PickupPoint != (core.Point{Latitude: 53.512345, Longitude: -113.467891}) ||
		r.Booking.DestinationPoint == nil || *r.Booking.DestinationPoint != (core.Point{Latitude: 53.567891, Longitude: -113.412345}) {
		t.Fatal("lost the fleet's own route pins or stored them as Google results")
	}
	changed := strings.Replace(file, "53.512345", "53.500001", 1)
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(changed), applyOptions(changed)); err == nil {
		t.Fatal("accepted a changed coordinate under an existing ride ID")
	}
	blank := strings.NewReplacer("trip-A", "trip-B", `"[53.567891,-113.412345]"`, "[]").Replace(file)
	if result, err := tripimport.Import(t.Context(), db, strings.NewReader(blank), applyOptions(blank)); err != nil || result.PickupPins != 1 || result.DestinationPins != 0 {
		t.Fatal("empty destination coordinates should not prevent importing a named stop", result, err)
	}
	bad := strings.NewReplacer("trip-A", "trip-C", "53.567891", "99.567891").Replace(file)
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(bad), applyOptions(bad)); err == nil || strings.Contains(err.Error(), "99.567891") || !strings.Contains(err.Error(), "ride_end_coordinate") {
		t.Fatal("malformed coordinate should identify only the record number and column")
	}
	checkImportCount(t, db, "rides", 2)
}

func TestImportExistingPinsOnly(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	edited := strings.NewReplacer("trip-A", "trip-B", "ext-A", "ext-B").Replace(tripRow)
	open := strings.NewReplacer("trip-A", "trip-C", "ext-A", "ext-C", "Completed", "Scheduled").Replace(tripRow)
	before := tripHeader + tripRow + edited + open
	opts := applyOptions(before)
	opts.HoldOpen = true
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(before), opts); err != nil {
		t.Fatal(err)
	}
	get := func(ref string) rides.Reservation {
		row := web.board(t, map[string]string{"status": "completed", "query": ref}).Rows[0]
		return web.details(t, row.ID)
	}
	original, corrected := get("ext-A"), get("ext-B")
	edit := rides.UpdateRide{Booking: corrected.Booking, DriverID: corrected.DriverID, Revision: revision(corrected.Version)}
	edit.Booking.InternalNotes = "Correction after import"
	web.call(t, "PUT", dispatchPath+"/"+corrected.ID, edit, 200)
	file := withPins(before)
	if retry, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || retry.Duplicates != 3 || retry.EarlierImports != 3 {
		t.Fatal("normal retry should skip earlier imports", retry, err)
	}
	file += withPins(strings.ReplaceAll(tripRow, "trip-A", "unmatched"))
	pins := applyOptions(file)
	pins.CoordinatesOnly = true
	pins.Apply = false
	want := tripimport.Summary{PinsAdded: 1, PickupPins: 1, DestinationPins: 1, Skipped: 3}
	if result, err := tripimport.Import(t.Context(), db, strings.NewReader(file), pins); err != nil || result != want {
		t.Fatal("preview", result, err)
	}
	checkImportCount(t, db, "rides WHERE booking ? 'pickupPoint'", 0)
	pins.Apply = true
	if result, err := tripimport.Import(t.Context(), db, strings.NewReader(file), pins); err != nil || result != want {
		t.Fatal("apply", result, err)
	}
	r := get("ext-A")
	if r.Version != original.Version+1 || r.Booking.Pickup != original.Booking.Pickup || r.Booking.Destination != original.Booking.Destination ||
		r.Booking.PickupPoint == nil || r.Booking.DestinationPoint == nil || r.Fare.Charges != original.Fare.Charges || !r.PickupAt.Equal(original.PickupAt) ||
		r.Events[len(r.Events)-1].Action != "coordinates_imported" || len(r.Events[len(r.Events)-1].Fields) != 2 {
		t.Fatal("expected an audited location-only import")
	}
	if retry, err := tripimport.Import(t.Context(), db, strings.NewReader(file), pins); err != nil || retry.Duplicates != 1 || retry.PinsAdded != 0 {
		t.Fatal("second coordinate pass should not rewrite trips", retry, err)
	}
	if get("ext-B").Booking.InternalNotes != edit.Booking.InternalNotes {
		t.Fatal("lost later correction")
	}
	checkImportCount(t, db, "rides", 3)
	checkImportCount(t, db, "rides WHERE booking ? 'pickupPoint'", 1)
	checkImportCount(t, db, "ride_events WHERE action='coordinates_imported'", 1)
	checkImportCount(t, db, "ride_notices", 0)
}

func checkImportCount(t *testing.T, db *sql.DB, clause string, want int) {
	t.Helper()
	var got int
	if err := db.QueryRow("SELECT count(*) FROM " + clause).Scan(&got); err != nil || got != want {
		t.Fatalf("%s — expected %d, got %d, %v", clause, want, got, err)
	}
}

func TestTripImportPreviewApplyRetry(t *testing.T) {
	db := testDatabase(t)
	other := strings.NewReplacer("trip-A", "trip-B", "ext-A", "ext-B", "+1 (780) 555-0100", "7805550100", "alex@", "ALEX@", "Completed", "Cancelled").Replace(tripRow)
	file := tripHeader + tripRow + tripRow + other
	want := tripimport.Summary{Services: 1, AccountRates: 1, Completed: 1, Canceled: 1, Riders: 1, Drivers: 1, Accounts: 1, Duplicates: 1}
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), tripimport.Options{})
	if err != nil || got != want {
		t.Fatal("preview", got, err)
	}
	for _, table := range []string{"directory", "fleet_members", "ride_drivers", "rides", "ride_events", "ride_numbers WHERE is_called"} {
		checkImportCount(t, db, table, 0)
	}
	got, err = tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file))
	if err != nil || got != want {
		t.Fatal("apply", got, err)
	}
	checkImportCount(t, db, "rides", 2)
	checkImportCount(t, db, "rides WHERE billing='void' AND progress='canceled'", 1)
	checkImportCount(t, db, "directory WHERE kind='account' AND NOT data ? 'rateGroupId' AND data->>'reference'='Org-12' AND data->'settlementMethods' ? 'Invoice'", 1)
	checkImportCount(t, db, "directory WHERE kind='customer' AND data->>'name'='Alex' AND NOT data ? 'registered'", 1)
	checkImportCount(t, db, "fleet_members WHERE role='driver' AND subject IS NULL AND profile->>'reference'='D-11'", 1)
	checkImportCount(t, db, "ride_drivers WHERE subject IS NULL AND last_seen IS NULL", 1)
	checkImportCount(t, db, `rides r JOIN directory a ON a.id::text=r.booking->>'accountId' AND a.kind='account'
 JOIN directory c ON c.id::text=r.booking->>'customerId' AND c.kind='customer'
 JOIN ride_drivers d ON d.id=r.driver_id JOIN fleet_members m ON m.id=d.id
 WHERE r.import_data->>'durationMinutes'='21.75' AND r.import_data->>'waitingMinutes'='3'
 AND (r.import_data->>'started')::timestamptz='2026-02-03 16:18:00+00'`, 2)
	checkImportCount(t, db, "rides WHERE concat(booking,fare,import_data) LIKE '%discard-me%'", 0)
	for _, table := range []string{"ride_notices", "deliveries", "ledger", "invoices", "hosted_payments", "coupon_redemptions", "ride_messages", "ride_closures"} {
		checkImportCount(t, db, table, 0)
	}

	web := account(t, db, "dispatch")
	board := web.board(t, map[string]string{"date": "2026-02-03", "status": "completed"})
	if len(board.Rows) != 1 || board.Rows[0].Total != 3119 || board.Rows[0].Pending || board.Rows[0].DriverName != "Terry Sample" || board.Rows[0].Account != "Sample Payer" {
		t.Fatal("board did not show the imported ride")
	}
	r := web.details(t, board.Rows[0].ID)
	if r.Source != "Trip CSV" || r.Billing != "closed" || r.Booking.ExternalTripID != "ext-A" || r.Booking.InternalNotes != "fictional\nnotes" || r.Booking.PickupLocal != "2026-02-03T09:15" || r.PickupAt.UTC().Format(time.RFC3339) != "2026-02-03T16:15:32Z" {
		t.Fatal("missing trip fields")
	}
	if r.Fare == nil || r.Fare.Charges != (core.Charges{Subtotal: 2780, Tax: 139, Tip: 200, Total: 3119}) || r.Fare.DurationMinutes != 22 || r.Booking.DurationMinutes != 22 || r.Booking.DistanceMeters != 7456 || r.Booking.Rates == nil || r.Booking.Rates.Mode != "flat" || r.Fare.Rates.Base != 3119 {
		t.Fatal("missing fixed snapshot")
	}
	if len(r.Events) != 5 || len(r.Events) != r.Version || r.Events[4].Action != "imported" || r.Events[2].Action != "in_progress" || r.Events[3].OccurredAt.UTC().Format(time.RFC3339) != "2026-02-03T16:40:00Z" {
		t.Fatal("missing timeline")
	}
	edit := rides.UpdateRide{Booking: r.Booking, DriverID: r.DriverID, Revision: revision(r.Version)}
	path := dispatchPath + "/" + r.ID
	edit.Booking.DurationMinutes++
	web.call(t, "PUT", path, edit, 422)
	edit.Booking = r.Booking
	edit.Booking.PickupLocal = "2027-01-01T00:00"
	web.call(t, "PUT", path, edit, 422)
	edit.Booking = r.Booking
	edit.Booking.Rates = &core.Rates{Mode: "flat", Base: 123}
	web.call(t, "PUT", path, edit, 422)
	edit.Booking = r.Booking
	edit.Booking.InternalNotes = "Updated note"
	web.call(t, "PUT", path, edit, 200)
	after := web.details(t, r.ID)
	if !after.PickupAt.Equal(r.PickupAt) || after.Fare.Charges != r.Fare.Charges {
		t.Fatal("repriced or retimed on note change")
	}
	got, err = tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file))
	if err != nil || got != (tripimport.Summary{Duplicates: 3}) {
		t.Fatal("retry", got, err)
	}
	checkImportCount(t, db, "rides", 2)
	if web.details(t, r.ID).Booking.InternalNotes != "Updated note" {
		t.Fatal("retry undid a local edit")
	}

	// A later authorized sign-in uses the same roster identity and history.
	var username string
	if err = db.QueryRow("SELECT username FROM fleet_members WHERE id=$1", r.DriverID).Scan(&username); err != nil {
		t.Fatal(err)
	}
	driver := account(t, db, username)
	if driver.id != r.DriverID || len(driver.work(t).Mine) != 0 {
		t.Fatal("lost history or exposed old trips as work")
	}
	history := read[rides.History](t, driver.call(t, "GET", mobileAPI+"history", nil, 200))
	if len(history.Rides) != 2 {
		t.Fatal("missing imported driver history")
	}
	for _, item := range history.Rides {
		if item.Progress == "completed" && (item.Total == nil || *item.Total != 3119) {
			t.Fatal("imported fare missing in driver history")
		}
	}
	cfg := web.settings(t)
	cfg.Permissions.ViewPricing, cfg.Permissions.EditPricing, cfg.Permissions.ViewCommission = false, false, false
	web.configure(t, cfg)
	history = read[rides.History](t, driver.call(t, "GET", mobileAPI+"history", nil, 200))
	for _, item := range history.Rides {
		if item.Total != nil {
			t.Fatal("imported fare leaked with pricing disabled")
		}
	}
	checkImportCount(t, db, "ride_drivers", 1)
}

func TestTripImportRollbackAndPrivacy(t *testing.T) {
	db := testDatabase(t)
	valid := tripHeader + tripRow
	newRow := strings.Replace(tripRow, "trip-A", "trip-B", 1)
	for _, file := range []string{
		valid + strings.Replace(newRow, "31.19", "private-text", 1),
		valid + strings.Replace(newRow, "CAD", "USD", 1),
		valid + strings.Replace(newRow, "Completed", "Scheduled", 1),
		valid + strings.Replace(tripRow, "31.19", "31.20", 1),
		valid + strings.Replace(newRow, "D-11", "D-12", 1),
		valid + strings.Replace(newRow, "555-0100", "555-0101", 1),
		valid + `broken,"quotes`,
	} {
		_, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file))
		if err == nil || !strings.Contains(err.Error(), "record 3") || strings.Contains(err.Error(), "private-text") || strings.Contains(err.Error(), "Example") {
			t.Fatal("unsafe error", err)
		}
	}
	_, err := tripimport.Import(t.Context(), db, strings.NewReader(valid), applyOptions(valid+newRow))
	if err == nil || !strings.Contains(err.Error(), "transfer") {
		t.Fatal("truncated stream", err)
	}
	for _, table := range []string{"rides", "directory", "ride_drivers", "fleet_members", "ride_events"} {
		checkImportCount(t, db, table, 0)
	}
	var output strings.Builder
	err = tripimport.Run(t.Context(), db, nil, strings.NewReader(valid), &output)
	if err != nil || !strings.Contains(output.String(), "Preview only") || strings.Contains(output.String(), "Alex") || strings.Contains(output.String(), "example.test") || strings.Contains(output.String(), "Gate") {
		t.Fatal("preview output", err)
	}
	bad := strings.Replace(tripRow, "31.19", "private-text", 1)
	file := tripHeader + bad + bad + strings.Replace(newRow, "Completed", "unknown-stage", 1)
	err = tripimport.Run(t.Context(), db, []string{"--dry-run"}, strings.NewReader(file), &output)
	if err == nil || !strings.Contains(err.Error(), "2 affected, first CSV record 2") || !strings.Contains(err.Error(), "record 4") ||
		strings.Contains(err.Error(), "private-text") || strings.Contains(err.Error(), "unknown-stage") {
		t.Fatal("preview diagnostics", err)
	}
	if tripimport.Run(t.Context(), db, []string{"--dry-run", "--apply", "--sha256=" + applyOptions(valid).SHA256}, strings.NewReader(valid), &output) == nil {
		t.Fatal("ambiguous write flags")
	}
	checkImportCount(t, db, "rides", 0)
}

func TestTripImportPartialContacts(t *testing.T) {
	db := testDatabase(t)
	// The first row has only the rider's phone and the driver's ID.
	// The second connects those values to emails. The third has emails only.
	first := strings.NewReplacer("alex@example.test", "", "7805550123", "", "terry@example.test", "").Replace(tripRow)
	second := strings.Replace(tripRow, "trip-A", "trip-B", 1)
	third := strings.NewReplacer("trip-A", "trip-C", "+1 (780) 555-0100", "", "D-11", "", "7805550123", "").Replace(tripRow)
	file := tripHeader + first + second + third
	for _, opts := range []tripimport.Options{{}, applyOptions(file)} {
		got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
		if err != nil || got != (tripimport.Summary{Services: 1, AccountRates: 1, Completed: 3, Riders: 1, Accounts: 1, Drivers: 1}) {
			t.Fatal("partial contacts", got, err)
		}
	}
	checkImportCount(t, db, "directory WHERE kind='customer' AND data->>'email'='alex@example.test'", 1)
	checkImportCount(t, db, "fleet_members WHERE profile->>'phone'='7805550123' AND profile->>'email'='terry@example.test'", 1)
	later := tripHeader + strings.Replace(third, "trip-C", "trip-D", 1)
	if got, err := tripimport.Import(t.Context(), db, strings.NewReader(later), applyOptions(later)); err != nil || got != (tripimport.Summary{Completed: 1}) {
		t.Fatal("later file", got, err)
	}
	checkImportCount(t, db, "rides", 4)
	checkImportCount(t, db, "directory", 2)
	checkImportCount(t, db, "fleet_members", 1)
}

func TestTripImportExistingAndConcurrent(t *testing.T) {
	db := testDatabase(t)
	if _, err := db.Exec(`INSERT INTO directory(kind,data,creator) VALUES
 ('account','{"status":"active","name":"SAMPLE PAYER","rateGroupId":"preserve","settlementMethods":["Cash"]}','Existing'),
 ('customer','{"name":"Existing","lastName":"Person","phone":"7805550100","status":"active","registered":true}','Existing');
 INSERT INTO fleet_members(username,profile,role) VALUES('pending','{"email":"terry@example.test","name":"Existing driver"}','driver');`); err != nil {
		t.Fatal(err)
	}
	file := tripHeader + tripRow
	var wg sync.WaitGroup
	results := make(chan tripimport.Summary, 2)
	for range 2 {
		wg.Go(func() {
			result, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file))
			if err != nil {
				t.Error(err)
			}
			results <- result
		})
	}
	wg.Wait()
	a, b := <-results, <-results
	if a.Completed+b.Completed != 1 || a.Duplicates+b.Duplicates != 1 || a.Accounts+b.Accounts+a.Drivers+b.Drivers+a.Riders+b.Riders != 0 {
		t.Fatal(a, b)
	}
	checkImportCount(t, db, "directory", 2)
	checkImportCount(t, db, "directory WHERE data->>'rateGroupId'='preserve'", 1)
	checkImportCount(t, db, "directory WHERE data->>'name'='Existing' AND data->>'registered'='true'", 1)
	checkImportCount(t, db, "fleet_members WHERE username='pending' AND subject IS NULL AND profile->>'name'='Existing driver' AND NOT profile ? 'reference'", 1)
	checkImportCount(t, db, "trip_driver_refs WHERE source_id='D-11'", 1)
	checkImportCount(t, db, "trip_account_refs WHERE source_id='Org-12'", 1)
	checkImportCount(t, db, "rides", 1)
	// A later export has only the source IDs. It must still link to the
	// existing account and driver without changing their profile fields.
	next := strings.NewReplacer("trip-A", "trip-C", "31.19", "43.99",
		"Terry Sample,7805550123,terry@example.test,Sample Payer", ",,,").Replace(file)
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(next), applyOptions(next)); err != nil {
		t.Fatal(err)
	}
	checkImportCount(t, db, "rides WHERE fare#>>'{charges,total}'='4399'", 1)
	checkImportCount(t, db, "directory", 2)
	checkImportCount(t, db, "fleet_members", 1)
	changed := strings.Replace(file, "31.19", "45.00", 1)
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(changed), applyOptions(changed)); err == nil {
		t.Fatal("changed export silently overwrote ride")
	}
	checkImportCount(t, db, "rides WHERE fare#>>'{charges,total}'='3119'", 1)
}

func TestTripImportOpenFareAndNoReminders(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Accepted}
	web, driver := account(t, db, "dispatch", core.Providers{Email: sink}), account(t, db, "D1")
	settings := web.settings(t)
	settings.Alerts.DriverEmailReminders = []int{30}
	web.configure(t, settings)
	if _, err := db.Exec(`UPDATE fleet_members SET profile='{"name":"Terry","reference":"D-11","email":"terry@example.test"}',
 preferences='{"emailAlerts":true,"reminders":true}' WHERE id=$1`, driver.id); err != nil {
		t.Fatal(err)
	}
	file := tripHeader + strings.NewReplacer("Completed", "Scheduled", "2026-02-03 09:15:32", time.Now().Add(30*time.Minute-time.Second).UTC().Format(time.RFC3339), "2026-02-03 09:15", "", "2026-02-03 09:18", "", "2026-02-03 09:40", "", "Sample Payer,Org-12", ",").Replace(tripRow)
	opts := applyOptions(file)
	opts.IncludeOpen = true
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
	if err != nil || got.Open != 1 || got.Drivers != 0 || got.Accounts != 0 {
		t.Fatal(got, err)
	}
	web.outbox.QueueReminders(t.Context())
	checkImportCount(t, db, "deliveries", 0)
	checkImportCount(t, db, "ride_notices", 0)
	work := driver.work(t)
	if len(work.Mine) != 1 || len(work.Notices) != 0 {
		t.Fatal("driver assignment")
	}
	r := work.Mine[0]
	path := dispatchPath + "/" + r.ID
	for i, stage := range []string{"en_route", "arrived", "in_progress", "completed"} {
		web.call(t, "POST", path+"/progress", rides.DispatchProgress{Revision: revision(r.Version + i), Progress: stage, Confirm: true}, 200)
	}
	bill := rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(r.Version + 4)}, Confirm: true}
	override := 1
	bill.Adjustments.FareCents = &override
	web.call(t, "POST", path+"/close", bill, 422)
	bill.Adjustments.FareCents = nil
	web.call(t, "POST", path+"/close", bill, 200)
	checkImportCount(t, db, "ledger WHERE charges->>'total'='3119' AND charges->>'tax'='139'", 1)
}

func TestTripImportOffsetAndSparseCanceledRide(t *testing.T) {
	db := testDatabase(t)
	const file = "ride_id,ride_startAddr,ride_pickupDate,ride_duration_minutes,ride_transaction_total,ride_status,customer_name,account_id\n" +
		"sparse,Example Gate,2025-11-02T01:15:03-07:00,9,1201,Cancelled,Uma Example,Org-1\n"
	opts := applyOptions(file)
	opts.Cents = true
	result, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
	if err != nil || result != (tripimport.Summary{Services: 1, AccountRates: 1, Riders: 1, Accounts: 1, Canceled: 1}) {
		t.Fatal(result, err)
	}
	web := account(t, db, "dispatch")
	rows := web.board(t, map[string]string{"status": "canceled"}).Rows
	if len(rows) != 1 || rows[0].DriverID != "" || rows[0].Total != 1201 {
		t.Fatal("unexpected assignment or price")
	}
	r := web.details(t, rows[0].ID)
	q := r.Booking
	q.Rates, q.Payment = nil, "Invoice"
	web.call(t, "POST", webAPI+"quote", q, 422)
	quoted := read[core.Fare](t, web.call(t, "POST", webAPI+"quote?rideId="+r.ID, q, 200))
	if quoted.Charges.Total != 2500 {
		t.Fatal("could not reprice the recorded pickup hour")
	}
	q.PickupLocal = "2025-11-02T01:30"
	web.call(t, "POST", webAPI+"quote?rideId="+r.ID, q, 422)
	edit := rides.UpdateRide{Booking: r.Booking, Revision: revision(r.Version)}
	edit.Booking.InternalNotes = "Time unchanged"
	web.call(t, "PUT", dispatchPath+"/"+r.ID, edit, 200)
	after := web.details(t, r.ID)
	if after.PickupAt.UTC().Format(time.RFC3339) != "2025-11-02T08:15:03Z" || after.Booking.PickupLocal != "2025-11-02T01:15" {
		t.Fatal("lost original offset or seconds")
	}
}

func TestTripImportLegacySharedContacts(t *testing.T) {
	db := testDatabase(t)
	// Two distinct customers and drivers at a facility share contact fields.
	// Distinct payers use the same label, and one driver changes numbers.
	first := strings.Replace(tripRow, "Completed", "Payment Complete", 1)
	second := strings.NewReplacer("trip-A", "trip-B", "Alex Example", "Sam Example",
		"Terry Sample", "Lee Sample", "terry@", "lee@", "Org-12", "Org-13").Replace(first)
	third := strings.NewReplacer("trip-A", "trip-C", "Sample Payer", "Renamed Payer", "D-11", "D-14").Replace(first)
	file := tripHeader + first + second + third
	opts := applyOptions(file)
	opts.Legacy = true
	preview := tripimport.Options{Legacy: true}
	for _, mode := range []tripimport.Options{preview, opts} {
		got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), mode)
		if err != nil || got != (tripimport.Summary{Services: 1, AccountRates: 2, Riders: 2, Accounts: 2, Drivers: 2, Completed: 3, Settlements: 3}) {
			t.Fatal("legacy preview or apply", got, err)
		}
	}
	checkImportCount(t, db, "directory WHERE imported_shared_phone IS NOT NULL AND data->>'phone'=imported_shared_phone", 1)
	checkImportCount(t, db, "directory WHERE kind='account' AND NOT data ? 'rateGroupId'", 2)
	checkImportCount(t, db, "rides WHERE fare->>'account'='Sample Payer'", 2)
	checkImportCount(t, db, `rides r JOIN directory a ON a.id::text=r.booking->>'accountId'
 WHERE a.data->>'reference'=r.import_data->>'accountReference'`, 3)
	checkImportCount(t, db, `rides r JOIN directory c ON c.id::text=r.booking->>'customerId'
 WHERE c.data->>'name'=r.booking#>>'{guest,firstName}'`, 3)
	checkImportCount(t, db, "fleet_members WHERE subject IS NULL", 2)
	if _, err := db.Exec(`INSERT INTO directory(kind,data,creator) VALUES ('customer','{"name":"Other","phone":"7805550100"}','Test')`); err == nil {
		t.Fatal("ordinary duplicate phone allowed")
	}
	if _, err := db.Exec(`UPDATE directory SET data=data||'{"registered":true}' WHERE imported_shared_phone IS NOT NULL`); err == nil {
		t.Fatal("shared number became a second registered owner")
	}
	later := tripHeader + strings.Replace(second, "trip-B", "trip-D", 1)
	opts = applyOptions(later)
	opts.Legacy = true
	if got, err := tripimport.Import(t.Context(), db, strings.NewReader(later), opts); err != nil || got != (tripimport.Summary{Completed: 1, Settlements: 1}) {
		t.Fatal("subsequent export duplicated a shared contact", got, err)
	}
}

func TestTripImportLegacyClockAndMissingDriver(t *testing.T) {
	db := testDatabase(t)
	file := "ride_id,ride_pickupDate,ride_acceptedDate,ride_startAddr,ride_duration_minutes,ride_status,customer_name,ride_transaction_total,ride_drivers_notes\n" +
		`clock,"Nov 2, 2025 1:15 AM","Mar 9, 2025 2:12 AM",South Gate,10081,Payment Complete,Example Rider,45.90,` + strings.Repeat("é", 1601) + "\n"
	opts := applyOptions(file)
	opts.Legacy = true
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
	if err != nil || got != (tripimport.Summary{Services: 1, Riders: 1, Completed: 1, WithoutDriver: 1, ClockExceptions: 2, Settlements: 1}) {
		t.Fatal("legacy clock exceptions", got, err)
	}
	checkImportCount(t, db, `rides WHERE driver_id IS NULL AND billing='closed' AND progress='completed'
 AND pickup_at='2025-11-02 07:15:00+00' AND booking->>'pickupLocal'='2025-11-02T01:15'
 AND NOT import_data ? 'accepted' AND import_data#>>'{wallTimes,ride_acceptedDate}'='Mar 9, 2025 2:12 AM'
 AND length(booking->>'driverNotes')=1500 AND length(import_data->>'fullDriverNotes')=1601
 AND fare->>'durationMinutes'='10081' AND booking->>'durationMinutes'='10081'`, 1)
	if _, err := db.Exec("UPDATE rides SET import_data=NULL"); err == nil {
		t.Fatal("native completed ride allowed without a driver")
	}
	if _, err := db.Exec("UPDATE rides SET billing='open'"); err == nil {
		t.Fatal("open completed ride allowed without a driver")
	}
	if err := rides.Prepare(db); err != nil {
		t.Fatal(err)
	}
	checkImportCount(t, db, "rides", 1)
}

func TestTripImportDispatchOnly(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	if _, err := db.Exec(`UPDATE fleet_members SET profile='{"name":"Terry","lastName":"Sample","phone":"7805550123","email":"terry@example.test"}' WHERE id=$1`, driver.id); err != nil {
		t.Fatal(err)
	}
	scheduled := strings.NewReplacer("Completed", "Scheduled", "31.19", "0", "2026-02-03 09:40", "", "2026-02-03 09:18", "").Replace(tripRow)
	unassigned := strings.NewReplacer("trip-A", "trip-B", "D-11,Terry Sample,7805550123,terry@example.test", ",,,").Replace(scheduled)
	unpaid := strings.NewReplacer("trip-A", "trip-C", "Completed", "Unpaid").Replace(tripRow)
	canceled := strings.NewReplacer("trip-A", "trip-D", "Completed", "Canceled by Dispatcher").Replace(tripRow)
	file := tripHeader + scheduled + unassigned + unpaid + canceled
	opts := applyOptions(file)
	opts.Legacy, opts.HoldOpen = true, true
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
	if err != nil || got != (tripimport.Summary{Services: 1, AccountRates: 1, Open: 3, Held: 3, Canceled: 1, Accounts: 1, Riders: 1}) {
		t.Fatal(got, err)
	}
	work := driver.work(t)
	if !work.Online || len(work.Mine)+len(work.Available)+len(work.Notices) != 0 {
		t.Fatal("held work visible to driver")
	}
	board := web.board(t, map[string]string{"status": "unassigned"})
	if len(board.Rows) != 1 {
		t.Fatal("held trips unavailable in Dispatch")
	}
	r := board.Rows[0]
	driver.call(t, "POST", driverPath+r.ID+"/claim", revision(r.Version), 409)
	assigned := web.board(t, map[string]string{"status": "assigned"}).Rows[0]
	driver.call(t, "GET", driverPath+assigned.ID+"/thread", nil, 404)
	old := web.details(t, assigned.ID)
	edit := rides.UpdateRide{Booking: old.Booking, DriverID: old.DriverID, Revision: revision(old.Version)}
	edit.Booking.InternalNotes = "Dispatcher reviewed"
	web.call(t, "PUT", dispatchPath+"/"+old.ID, edit, 200)
	checkImportCount(t, db, "rides WHERE progress='completed' AND billing='open' AND review_fare", 1)
	checkImportCount(t, db, "rides WHERE progress='scheduled' AND fare#>>'{charges,total}'='0'", 2)
	for _, table := range []string{"deliveries", "ride_notices", "ledger", "invoices", "hosted_payments"} {
		checkImportCount(t, db, table, 0)
	}
	opts.HoldOpen, opts.IncludeOpen = false, true
	if got, err = tripimport.Import(t.Context(), db, strings.NewReader(file), opts); err != nil || got.Duplicates != 4 {
		t.Fatal(got, err)
	}
	checkImportCount(t, db, "rides WHERE import_data->>'dispatchOnly'='true'", 3)
}

func TestTripImportLiveUpcoming(t *testing.T) {
	db := testDatabase(t)
	driver := account(t, db, "D1")
	header := "ride_id,ride_pickupDate,ride_startAddr,ride_duration_minutes,ride_status,customer_name,ride_transaction_total\n"
	file := header + "past," + time.Now().UTC().Add(-time.Hour).Format(time.RFC3339) + ",South Gate,0,Scheduled,Example Rider,0\n" +
		"future," + time.Now().UTC().Add(time.Hour).Format(time.RFC3339) + ",North Gate,0,Scheduled,Example Rider,0\n"
	opts := applyOptions(file)
	opts.LiveUpcoming = true
	mixed := opts
	mixed.IncludeOpen = true
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(file), mixed); err == nil {
		t.Fatal("ambiguous live flags accepted")
	}
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
	if err != nil || got != (tripimport.Summary{Services: 1, Open: 2, Held: 1, Riders: 1}) {
		t.Fatal(got, err)
	}
	checkImportCount(t, db, "rides WHERE pickup_at<now() AND import_data->>'dispatchOnly'='true'", 1)
	checkImportCount(t, db, "rides WHERE pickup_at>now() AND NOT import_data ? 'dispatchOnly'", 1)
	checkImportCount(t, db, "deliveries", 0)
	checkImportCount(t, db, "ride_notices", 0)
	work := driver.work(t)
	if len(work.Available) != 1 || work.Available[0].Pickup != "North Gate" {
		t.Fatal("expected only the future job")
	}
	job := work.Available[0]
	driver.call(t, "POST", driverPath+job.ID+"/claim", revision(job.Version), 200)
	checkImportCount(t, db, "rides WHERE driver_id IS NOT NULL AND pickup_at>now()", 1)
}
