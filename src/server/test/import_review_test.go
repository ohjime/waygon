package server_test

import (
	"compress/gzip"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ohjime/waygon/src/server/src/app/tripimport"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

func TestImportMissingDestinationAndOriginalRetry(t *testing.T) {
	db := testDatabase(t)
	full := withPins(tripHeader + tripRow)
	first := strings.Replace(full, `"[53.567891,-113.412345]"`, "[]", 1)
	for _, original := range []string{tripHeader + tripRow, first} {
		opts := applyOptions(original)
		opts.CoordinatesOnly = original == first
		if _, err := tripimport.Import(t.Context(), db, strings.NewReader(original), opts); err != nil {
			t.Fatal(err)
		}
	}
	checkImportCount(t, db, "rides WHERE booking ? 'pickupPoint' AND NOT booking ? 'destinationPoint'", 1)
	for _, apply := range []bool{false, true} {
		opts := applyOptions(full)
		opts.CoordinatesOnly, opts.Apply = true, apply
		got, err := tripimport.Import(t.Context(), db, strings.NewReader(full), opts)
		if err != nil || got != (tripimport.Summary{PinsAdded: 1, DestinationPins: 1}) {
			t.Fatal(got, err)
		}
	}
	checkImportCount(t, db, "rides WHERE booking ? 'pickupPoint' AND booking ? 'destinationPoint'", 1)
	checkImportCount(t, db, "ride_events WHERE action='coordinates_imported'", 2)
	for _, file := range []string{tripHeader + tripRow, first, full} {
		if got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || got.Duplicates != 1 {
			t.Fatal(got, err)
		}
	}
	bad := strings.Replace(full, "53.512345", "53.511000", 1)
	opt := applyOptions(bad)
	opt.CoordinatesOnly = true
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(bad), opt); err == nil {
		t.Fatal("replaced an existing location")
	}
}

func TestImportedPaymentsAreSeparateFromFares(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	zone, err := time.LoadLocation("America/Edmonton")
	if err != nil {
		t.Fatal(err)
	}
	day := time.Now().In(zone).AddDate(0, 0, -10).Format(time.DateOnly)
	header := "ride_id,ride_status,ride_pickupDate,ride_startAddr,ride_duration_minutes,customer_name,driver_name,ride_transaction_paymentMethod,ride_transaction_total,ride_transaction_credited,ride_transaction_refunded,ride_prepaid_refunded,ride_disputed,ride_invoice_id\n"
	file := header
	for i, info := range []struct{ status, values string }{
		{"Payment Complete", "Cash,11.50,0,0,0,false,"},
		{"paid", "External,20,,,,,"},
		{"Completed", "Cash,10,,,,,"},
		{"Payment Complete", "Invoice,10,,,,,"},
		{"Payment Complete", "Account,11,,,0,,"},
		{"paid", "Cash,10,,3,,,"},
		{"paid", "Cash,10,10,,,,"},
		{"paid", "Cash,10,,,1,,"},
		{"paid", "Cash,10,,,,yes,"},
		{"paid", "Cash,10,,,,,INV-SAMPLE"},
		{"paid", "Cash,10,,invalid,,,"},
		{"Canceled", "External,10,,,,,"},
	} {
		file += fmt.Sprintf("sample-%d,%s,%s 12:00,Sample address,25,Guest Sample,Sample Driver,%s\n", i, info.status, day, info.values)
	}
	preview, err := tripimport.Import(t.Context(), db, strings.NewReader(file), tripimport.Options{})
	if err != nil || preview.Settlements != 4 || preview.Completed != 11 {
		t.Fatal(preview, err)
	}
	checkImportCount(t, db, "ledger", 0)
	if got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || got != preview {
		t.Fatal(got, err)
	}
	const root = "/api/dispatch/"
	ledger := read[finance.Ledger](t, web.call(t, "POST", root+"billing/search", finance.LedgerFilter{Section: "settled"}, 200))
	if len(ledger.Entries) != 4 || ledger.Balance.Settled != 5250 || ledger.Balance.Due != 0 || ledger.Balance.Unsettled != 0 || !ledger.Entries[0].ImportedPaid || len(ledger.Events) != 4 {
		t.Fatal("missing imported payments")
	}
	weeks := read[finance.WeeklyReports](t, web.call(t, "GET", root+"reports/weekly", nil, 200))
	var total, completed, unposted, amount int
	for _, w := range weeks.Weeks {
		total += w.Billed
		completed += w.Completed
		unposted += w.UnpostedTrips
		amount += w.UnpostedFares
	}
	if total != 5250 || completed != 11 || unposted != 7 || amount != 7000 {
		t.Fatal(total, completed, unposted, amount)
	}
	// Simulate an older release that saved identical ride receipts without posting.
	if _, err := db.Exec("DELETE FROM billing_events; DELETE FROM ledger"); err != nil {
		t.Fatal(err)
	}
	row := web.board(t, map[string]string{"query": "sample-0", "status": "completed"}).Rows[0]
	old := web.details(t, row.ID)
	edit := rides.UpdateRide{Booking: old.Booking, DriverID: old.DriverID, Revision: revision(old.Version)}
	edit.Booking.InternalNotes = "Correction"
	web.call(t, "PUT", dispatchPath+"/"+old.ID, edit, 200)
	opts := applyOptions(file)
	opts.BillingOnly = true
	for _, apply := range []bool{false, true, true} {
		var before int
		if err := db.QueryRow("SELECT count(*) FROM ledger").Scan(&before); err != nil {
			t.Fatal(err)
		}
		opts.Apply = apply
		got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), opts)
		if err != nil || got.Settlements != 3-before || got.Skipped != 9+before || got.Riders+got.Accounts+got.Drivers != 0 {
			t.Fatal(got, err)
		}
	}
	checkImportCount(t, db, "ledger WHERE imported_paid AND settled_at IS NOT NULL AND commission IS NULL AND charges->>'total'='2000'", 1)
	checkImportCount(t, db, "billing_events", 3)
	checkImportCount(t, db, "ledger WHERE reference LIKE '%via invoice%' OR reference LIKE '%via account%'", 2)
	for _, table := range []string{"invoices", "hosted_payments", "disputes", "deliveries", "ride_notices", "ride_closures"} {
		checkImportCount(t, db, table, 0)
	}
}

func TestImportedServicesPricePersonalAndPayerTripsIndependently(t *testing.T) {
	db := testDatabase(t)
	web := account(t, db, "dispatch")
	// Same service, different payers. Preserve the spelling of the exported
	// name and reuse it when a subsequent file only changes letter case.
	company := strings.Replace(tripRow, "Legacy service", "Edmonton & Alberta Wheelchair", 1)
	personal := strings.NewReplacer("trip-A", "trip-B", "ext-A", "ext-B", "Sample Payer,Org-12,", ",,", "Wheelchair", "wheelchair").Replace(company)
	file := tripHeader + company + personal
	if got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || got.Services != 1 || got.AccountRates != 1 {
		t.Fatal(got, err)
	}
	find := func(external string) rides.Reservation {
		board := web.board(t, map[string]string{"status": "completed", "query": external, "date": "2026-02-03"})
		if len(board.Rows) != 1 {
			t.Fatal("expected one imported trip")
		}
		return web.details(t, board.Rows[0].ID)
	}
	a, b := find("ext-A"), find("ext-B")
	if a.Booking.ServiceID == "" || a.Booking.ServiceID != b.Booking.ServiceID || a.Booking.AccountID == "" || b.Booking.AccountID != "" {
		t.Fatal("lost service or payer")
	}
	const name = "Edmonton & Alberta Wheelchair"
	check := func(ride rides.Reservation, want int) {
		t.Helper()
		q := ride.Booking
		q.Rates = nil
		if q.AccountID != "" {
			q.Payment = "Invoice"
		}
		f := read[core.Fare](t, web.call(t, "POST", webAPI+"quote?rideId="+ride.ID, q, 200))
		if f.Charges.Total != want || f.Service != name || f.ServiceID == "" || (q.AccountID == "") != (f.Source == name) {
			t.Fatal("wrong service or account rate", f.Source, f.Charges.Total)
		}
		current := web.details(t, ride.ID)
		if current.Fare.Charges.Total != 3119 || current.Booking.Rates.Base != 3119 || current.Booking.Payment != "External" || current.Version != ride.Version {
			t.Fatal("quoting changed the historical fare")
		}
	}
	check(a, 2500)
	check(b, 2500)
	// Model untouched imports created by a version with no pricing writes.
	if _, err := db.Exec(`UPDATE rides SET booking=booking-'serviceId',fare=fare-'serviceId' WHERE import_data IS NOT NULL;
 DELETE FROM price_rules WHERE data->>'name' LIKE 'Edmonton & Alberta Wheelchair%'`); err != nil {
		t.Fatal(err)
	}
	checkImportCount(t, db, "price_rules WHERE data->>'name' LIKE 'Edmonton & Alberta Wheelchair%'", 0)
	for i, apply := range []bool{false, true, true} {
		want := 1
		if i == 2 {
			want = 0
		}
		got, err := tripimport.Import(t.Context(), db, nil, tripimport.Options{PricingOnly: true, Apply: apply})
		if err != nil || got != (tripimport.Summary{Services: want, AccountRates: want}) {
			t.Fatal(got, err)
		}
		checkImportCount(t, db, "rides WHERE booking ? 'serviceId' OR fare ? 'serviceId'", 0)
	}
	a, b = find("ext-A"), find("ext-B")
	check(a, 2500)
	check(b, 2500)
	catalog := read[pricing.Catalog](t, web.call(t, "GET", webAPI+"pricing", nil, 200))
	for _, item := range catalog.Rules {
		if item.Kind == "service" && item.Data.Name == name {
			if !item.Data.DispatchOnly || !item.Data.AccountInvoices || item.Data.Corporate {
				t.Fatal("unexpected public or corporate-only service")
			}
			item.Data.Rates.Base = 2900
		} else if item.Kind == "group" && item.Data.AccountID == a.Booking.AccountID {
			item.Data.Rates.Base = 3900
		} else {
			continue
		}
		web.call(t, "PUT", webAPI+"pricing", pricing.PriceChange{Change: save(item.Saved), Kind: item.Kind, Data: item.Data}, 200)
	}
	if got, err := tripimport.Import(t.Context(), db, nil, tripimport.Options{PricingOnly: true, Apply: true}); err != nil || got != (tripimport.Summary{}) {
		t.Fatal(got, err)
	}
	check(a, 3900)
	check(b, 2900)
	if got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || got != (tripimport.Summary{Duplicates: 2}) {
		t.Fatal(got, err)
	}
	checkImportCount(t, db, "ledger", 0)
}

func TestImportedPinAndDriverMapProjection(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "edmonton-v2.gz")
	write := func(path, body string) {
		f, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		z := gzip.NewWriter(f)
		if _, err := z.Write([]byte(body)); err != nil || z.Close() != nil || f.Close() != nil {
			t.Fatal("could not prepare city fixture")
		}
	}
	write(path, "Waygon-Edmonton-2\t2026-12-03\nA\t53540000,-113500000\t1 SAMPLE STREET NW\nA\t53560000,-113510000\t2 SAMPLE AVENUE NW\n")
	write(filepath.Join(dir, "edmonton-venues-v1.gz"), "Waygon-Edmonton-Venues-1\nSample Mall\t1 Sample Street NW\n")
	t.Setenv("WAYGON_MAP_FILE", path)
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	file := strings.NewReplacer("South Gate", "2 Sample Ave NW", `"[53.567891,-113.412345]"`, "[]").Replace(withPins(tripHeader + tripRow))
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil {
		t.Fatal(err)
	}
	row := web.board(t, map[string]string{"status": "completed", "query": "ext-A", "date": "2026-02-03"}).Rows[0]
	r := web.details(t, row.ID)
	if r.Booking.PickupPoint == nil || r.Booking.DestinationPoint != nil || len(r.LocalPins) != 1 || r.LocalPins[0].Index != 1 || r.LocalPins[0].Point.Latitude != 53.56 {
		t.Fatal("missing imported preview or changed original booking", r.LocalPins)
	}
	b := guestBooking(driver.id)
	b.Booking.Pickup = "Sample Mall, 1 Sample Street Northwest, Edmonton, AB, Canada"
	b.Booking.PickupPlaceID = "fictional_mall"
	b.Booking.Stops = []core.Stop{{Address: "2 Sample Avenue Northwest, Edmonton, AB, Canada"}}
	b.Booking.Destination = "Other address"
	b.Booking.DestinationPoint = &core.Point{Latitude: 53.59, Longitude: -113.55}
	b.PlacePoints = []rides.PlacePoint{{PlaceID: b.Booking.PickupPlaceID, Point: core.Point{Latitude: 53.45, Longitude: -113.45}, FetchedAt: time.Now().UTC()}}
	id := web.book(t, b)
	work := driver.work(t)
	if len(work.Mine) != 1 {
		t.Fatal("missing assigned ride")
	}
	job := work.Mine[0]
	if job.ID != id || job.PickupPoint != nil || job.PickupPlaceID != b.Booking.PickupPlaceID || len(job.LocalPins) != 2 || job.LocalPins[0].Index != 0 || job.LocalPins[0].Point.Latitude != 53.54 || job.LocalPins[1].Index != 1 || job.LocalPins[1].Point.Latitude != 53.56 || job.DestinationPoint == nil || *job.DestinationPoint != *b.Booking.DestinationPoint {
		t.Fatal("driver should have local city points and original dispatch pin only", job.LocalPins)
	}
	checkImportCount(t, db, "rides WHERE booking ? 'localPins' OR booking ? 'destinationPoint' AND import_data IS NOT NULL", 0)
}

func TestLegacyReviewDoesNotPreventPinRepairOrImplyPayment(t *testing.T) {
	db := testDatabase(t)
	old := tripHeader + strings.Replace(tripRow, "Completed", "Payment Complete", 1)
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(old), applyOptions(old)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("DELETE FROM billing_events; DELETE FROM ledger"); err != nil {
		t.Fatal(err)
	}
	// Simulate an old release that ignored a prepayment failure and both coordinates.
	newFile := withPins(strings.NewReplacer("ride_bank_deposit_id", "ride_bank_deposit_id,ride_prepaid,ride_prepaid_charged",
		"discard-me,discard-me", "discard-me,discard-me,true,false").Replace(old))
	options := applyOptions(newFile)
	options.CoordinatesOnly = true
	got, err := tripimport.Import(t.Context(), db, strings.NewReader(newFile), options)
	if err != nil || got.PinsAdded != 1 || got.Settlements != 0 {
		t.Fatal(got, err)
	}
	for _, source := range []string{old, newFile, withPins(old)} {
		opts := applyOptions(source)
		opts.BillingOnly = true
		result, err := tripimport.Import(t.Context(), db, strings.NewReader(source), opts)
		if err != nil || result.Skipped != 1 || result.Settlements != 0 {
			t.Fatal(result, err)
		}
	}
	checkImportCount(t, db, "ledger", 0)
}

func TestImportedInvoiceSettlementIsNotInvoiceableAgain(t *testing.T) {
	db := testDatabase(t)
	file := strings.NewReplacer("ride_bank_deposit_id", "ride_transaction_paymentMethod", "discard-me,discard-me",
		"discard-me,Invoice", "Completed", "Payment Complete").Replace(tripHeader + tripRow)
	if got, err := tripimport.Import(t.Context(), db, strings.NewReader(file), applyOptions(file)); err != nil || got.Settlements != 1 {
		t.Fatal(got, err)
	}
	checkImportCount(t, db, "ledger WHERE method='Invoice' AND settled_at IS NOT NULL AND imported_paid AND account_id IS NOT NULL AND invoice_id IS NULL AND commission IS NULL", 1)
	checkImportCount(t, db, "ledger WHERE method='Invoice' AND settled_at IS NULL AND invoice_id IS NULL", 0)
	checkImportCount(t, db, "invoices", 0)
}

func TestReturnTripHintForOneRiderOnly(t *testing.T) {
	db := testDatabase(t)
	web, driver := account(t, db, "dispatch"), account(t, db, "D1")
	if _, err := db.Exec(`UPDATE fleet_members SET profile='{"name":"Terry","reference":"D-11","email":"terry@example.test"}' WHERE id=$1`, driver.id); err != nil {
		t.Fatal(err)
	}
	record := strings.Replace(tripRow, `"North, Gate"`, `"8 Example Road, Sample City"`, 1)
	scheduled := strings.NewReplacer("trip-A", "trip-B", "ext-A", "ext-B", "Completed", "Scheduled",
		"2026-02-03 09:15:32", time.Now().Add(time.Hour).UTC().Format(time.RFC3339),
		"2026-02-03 09:15", "", "2026-02-03 09:18", "", "2026-02-03 09:40", "").Replace(tripRow)
	other := strings.NewReplacer("trip-B", "trip-C", "ext-B", "ext-C", "Alex Example", "Other Example", "555-0100", "555-0111", "alex@example.test", "other@example.test").Replace(scheduled)
	file := withPins(tripHeader + record + scheduled + other)
	file = strings.ReplaceAll(file, `South Gate,"[53.512345,-113.467891]","[53.567891,-113.412345]"`, `"8 EXAMPLE ROAD, Sample City","[53.51,-113.42]",[]`)
	// Restore the first row's original pickup and its unrelated destination.
	file = strings.Replace(file, `"8 EXAMPLE ROAD, Sample City","[53.51,-113.42]",[]`, `South Gate,"[53.512345,-113.467891]","[53.567891,-113.412345]"`, 1)
	options := applyOptions(file)
	options.IncludeOpen = true
	if _, err := tripimport.Import(t.Context(), db, strings.NewReader(file), options); err != nil {
		t.Fatal(err)
	}
	work := driver.work(t)
	if len(work.Mine) != 2 {
		t.Fatal("expected both assignments")
	}
	var seen int
	for _, job := range work.Mine {
		r := web.details(t, job.ID)
		if job.DestinationPoint != nil || r.Booking.DestinationPoint != nil {
			t.Fatal("a historical estimate cannot become a booking coordinate")
		}
		if r.Booking.Guest.FirstName == "Alex" {
			seen++
			if len(job.LocalPins) != 1 || len(r.LocalPins) != 1 || r.LocalPins[0] != job.LocalPins[0] || r.LocalPins[0].Point.Latitude != 53.512345 || r.LocalPins[0].Index != 1 {
				t.Fatal("expected the return trip pickup on both maps")
			}
		} else if len(job.LocalPins)+len(r.LocalPins) != 0 {
			t.Fatal("reused another rider's history")
		}
	}
	if seen != 1 {
		t.Fatal("missing same-rider fixture")
	}
}
