package tripimport

import (
	"strings"
	"testing"
	"time"
)

func TestAmount(t *testing.T) {
	for input, want := range map[string]int{
		"0": 0, "1": 100, "1.2": 120, "7.05": 705, "20.2900": 2029, "CAD $1,234.56": 123456, "CA$12.01": 1201,
	} {
		if got, err := amount(input, false); err != nil || got != want {
			t.Errorf("amount(%q) = %d, %v", input, got, err)
		}
	}
	if got, err := amount("1234", true); err != nil || got != 1234 {
		t.Fatal(got, err)
	}
	for _, input := range []string{"", "-2", "1e3", "1,00", "1.001", "12.3.4", "1234567890123456789012345", "1 USD", "NaN", "100000.00"} {
		if _, err := amount(input, false); err == nil {
			t.Errorf("accepted %q", input)
		}
	}
	for _, input := range []string{"1.05", "1.00", "$100"} {
		if _, err := amount(input, true); err == nil {
			t.Fatal("non-integer cents accepted")
		}
	}
}

func TestExportCoordinate(t *testing.T) {
	for _, raw := range []string{"", "null", "[]", "[ ]", "[0,0]"} {
		if p, err := coordinate(raw); err != nil || p != nil {
			t.Errorf("missing coordinate became a pin for %q", raw)
		}
	}
	for _, raw := range []string{"[53.555123, -113.456789]", "[53.555123,-113.456789]"} {
		if p, err := coordinate(raw); err != nil || p == nil || p.Latitude != 53.555123 || p.Longitude != -113.456789 {
			t.Fatal("incorrect latitude or longitude")
		}
	}
	if p, err := coordinate("[52,-74]"); err != nil || p == nil || p.Latitude != 52 || p.Longitude != -74 {
		t.Fatal("order must remain latitude first even when both numbers fit either axis")
	}
	for _, raw := range []string{"[-113,53]", "[91,0]", "[-91,0]", "[53,181]", "[53,-181]", "[53]", "[1,2,3]", "[null,1]", "[1,null]", "[NaN,2]", "[1e999,2]", "malformed", `["1","2"]`} {
		if _, err := coordinate(raw); err == nil || strings.Contains(err.Error(), raw) {
			t.Fatal("bad coordinate accepted or reported in the diagnostic")
		}
	}
}

func TestMeasurement(t *testing.T) {
	for _, tc := range []struct {
		input               string
		places, limit, want int
	}{
		{"1.0015", 3, 9999999, 1002},
		{"0.0004999999999999999", 3, 9999999, 0},
		{"0.0005", 3, 9999999, 1},
		{"3.5", 0, 10080, 4},
		{"10080.0", 0, 10080, 10080},
		{"10080.00000000000001", 0, 10080, -1},
		{"9999.9991", 3, 9999999, -1},
		{"NaN", 0, 10080, -1},
	} {
		got, err := measurement(tc.input, tc.places, tc.limit)
		if (err != nil) != (tc.want < 0) || err == nil && got != tc.want {
			t.Errorf("measurement(%q) = %d, %v", tc.input, got, err)
		}
	}
}

func TestPickupClock(t *testing.T) {
	for input, want := range map[string]string{
		"2026-01-18 15:20:59":       "2026-01-18T22:20:59Z",
		"2026-07-18T13:42":          "2026-07-18T19:42:00Z",
		"07/18/2026 1:42 pm":        "2026-07-18T19:42:00Z",
		"2025-11-02T01:30:22-06:00": "2025-11-02T07:30:22Z",
		"2025-11-02T01:30:22-07:00": "2025-11-02T08:30:22Z",
		"2026-12-31T23:59:58.750Z":  "2026-12-31T23:59:58.75Z",
	} {
		if got, err := timestamp(input); err != nil || got.Format(time.RFC3339Nano) != want {
			t.Errorf("timestamp(%q) = %v, %v", input, got, err)
		}
	}
	for _, input := range []string{"2026-03-08 02:15", "2025-11-02 01:15", "2026-02-30 12:15", "2026-01-01", "not a date"} {
		if _, err := timestamp(input); err == nil {
			t.Errorf("accepted %q", input)
		}
	}
}

func TestHeaderAndSparseRecord(t *testing.T) {
	const columns = `"Ride_ID",ride_pickupDate,ride_transaction_total,ride_duration_minutes,ride_startAddr,ride_status,extraField_passenger_name,extraField_passenger_phone_number,ride_chat_history`
	for _, bad := range []string{"", "ride_id,ride_status", columns + ",RIDE_ID", columns + ","} {
		if _, _, err := header(strings.NewReader(bad)); err == nil {
			t.Error("accepted invalid header")
		}
	}
	input := "\ufeff" + columns + "\r\n" + `fixture,2026-11-29 11:30,0,,"North, entrance",Canceled,"Example, Pat",555-0134,"ignored
text"`
	r, c, err := header(strings.NewReader(input))
	if err != nil {
		t.Fatal(err)
	}
	row, err := r.Read()
	if err != nil {
		t.Fatal(err)
	}
	trip, err := c.parse(row, Options{})
	if err != nil || trip.Booking.Guest.FirstName != "Pat" || trip.Booking.Guest.LastName != "Example" || trip.Booking.Pickup != "North, entrance" || trip.Billing != "void" || trip.Driver.Name != "" {
		t.Fatal("fallback passenger or quoted CSV field", err)
	}
	for key, invalid := range map[string]string{"ride_id": "", "ride_status": "unknown", "ride_pickupdate": "bad date", "ride_duration_minutes": "-5", "ride_transaction_total": "bad total", "ride_startaddr": ""} {
		bad := append([]string{}, row...)
		bad[c[key]] = invalid
		if _, err = c.parse(bad, Options{}); err == nil || invalid != "" && strings.Contains(err.Error(), invalid) {
			t.Error("missing or unredacted error", key, err)
		}
	}
}

func TestPaymentEvidenceConflicts(t *testing.T) {
	for _, record := range []struct {
		prepaid, charged, settled, total string
		cents, review                    bool
	}{
		{"", "", "", "25.00", false, false},
		{"false", "false", "", "25.00", false, false},
		{"true", "false", "", "25.00", false, true},
		{"true", "0", "", "25.00", false, true},
		{"true", "true", "no", "25.00", false, true},
		{"true", "true", "yes", "25.00", false, false},
		{"true", "24.00", "", "25.00", false, true},
		{"true", "25", "", "25.00", false, false},
		{"true", "2500", "", "2500", true, false},
	} {
		row := map[string]string{"ride_prepaid": record.prepaid, "ride_prepaid_charged": record.charged,
			"ride_transaction_settled": record.settled, "ride_transaction_total": record.total}
		if got := needsReview(func(key string) string { return row[key] }, record.cents); got != record.review {
			t.Errorf("review=%v for %+v", got, record)
		}
	}
}
