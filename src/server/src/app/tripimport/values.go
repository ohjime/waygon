package tripimport

import (
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/ohjime/waygon/src/server/src/core"
)

// The fleet export stores [latitude,longitude], the reverse of GeoJSON.
// Missing pins stay missing. Never guess a coordinate order or geocode a name.
func coordinate(raw string) (*core.Point, error) {
	if raw == "" {
		return nil, nil
	}
	var pair []*float64
	if len(raw) > 128 || json.Unmarshal([]byte(raw), &pair) != nil {
		return nil, errors.New("expected a latitude and longitude pair")
	}
	if len(pair) == 0 {
		return nil, nil
	}
	if len(pair) != 2 || pair[0] == nil || pair[1] == nil {
		return nil, errors.New("expected a latitude and longitude pair")
	}
	lat, lng := *pair[0], *pair[1]
	if lat == 0 && lng == 0 {
		return nil, nil
	}
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return nil, errors.New("coordinate outside valid range")
	}
	return &core.Point{Latitude: lat, Longitude: lng}, nil
}

var edmonton = func() *time.Location {
	loc, err := time.LoadLocation("America/Edmonton")
	if err != nil {
		panic(err)
	}
	return loc
}()

// An explicit offset disambiguates the fall clock change. Never guess which
// instant the exporter meant, or move a spring-gap pickup to a different hour.
func timestamp(value string) (time.Time, error) {
	if value == "" {
		return time.Time{}, nil
	}
	bad := errors.New("expected a valid date and time, with an offset for repeated hours")
	s := strings.Join(strings.Fields(value), " ")
	for _, format := range []string{
		time.RFC3339Nano, "2006-01-02 15:04:05Z07:00", "2006-01-02 15:04:05 -0700",
		"2006-01-02 15:04:05 -07:00", "2006-01-02T15:04:05-0700", "2006-01-02T15:04Z07:00",
	} {
		if at, err := time.Parse(format, s); err == nil {
			if at.Year() < 2000 || at.Year() > 2100 {
				return time.Time{}, bad
			}
			return at.UTC(), nil
		}
	}
	s = strings.NewReplacer("am", "AM", "pm", "PM", ", ", " ").Replace(s)
	for _, day := range []string{"2006-01-02", "1/2/2006", "2006/1/2", "Jan 2 2006"} {
		for _, clock := range []string{" 15:04:05", " 15:04", "T15:04:05", "T15:04", " 3:04:05 PM", " 3:04 PM", " 3:04PM", " 3:04:05PM"} {
			// Parse the wall clock independently to catch DST normalization.
			wall, err := time.Parse(day+clock, s)
			if err != nil {
				continue
			}
			if wall.Year() < 2000 || wall.Year() > 2100 {
				return time.Time{}, bad
			}
			at := time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(), wall.Second(), wall.Nanosecond(), edmonton)
			same := func(t time.Time) bool { return t.Format(time.DateTime) == wall.Format(time.DateTime) }
			if !same(at) || same(at.Add(time.Hour)) || same(at.Add(-time.Hour)) {
				return time.Time{}, bad
			}
			return at.UTC(), nil
		}
	}
	return time.Time{}, bad
}

var money = regexp.MustCompile(`^([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]+)?$`)

// Parse amounts as digits. Never pass a fare through a binary float or
// round a fraction of a cent into somebody else's total.
func amount(s string, cents bool) (int, error) {
	bad := errors.New("expected a nonnegative CAD amount with exact cents")
	if !cents {
		for _, prefix := range []string{"CAD", "CA$", "$"} {
			s = strings.TrimSpace(strings.TrimPrefix(s, prefix))
		}
	}
	if len(s) > 32 || !money.MatchString(s) {
		return 0, bad
	}
	whole, fraction, point := strings.Cut(strings.ReplaceAll(s, ",", ""), ".")
	fraction = strings.TrimRight(fraction, "0")
	if len(fraction) > 2 || (cents && point) {
		return 0, bad
	}
	if !cents {
		whole += (fraction + "00")[:2]
	}
	n, err := strconv.Atoi(whole)
	if err != nil || n > 9999999 {
		return 0, bad
	}
	return n, nil
}

var decimal = regexp.MustCompile(`^[0-9]+(\.[0-9]+)?$`)

// The API uses integer minutes/metres. Keep the original decimal strings on
// the import record as well, including the distinction between blank and zero.
func measurement(s string, places, limit int) (int, error) {
	if s == "" {
		return 0, nil
	}
	bad := errors.New("invalid or out-of-range measurement")
	if len(s) > 32 || !decimal.MatchString(s) {
		return 0, bad
	}
	// Shift decimal kilometres into metres before rounding. In particular,
	// a value ending in half a metre must not lose a metre to float error.
	whole, fraction, _ := strings.Cut(s, ".")
	fraction += strings.Repeat("0", places+1)
	value, err := strconv.Atoi(whole + fraction[:places])
	if err != nil || value > limit || value == limit && strings.Trim(fraction[places:], "0") != "" {
		return 0, bad
	}
	if fraction[places] >= '5' {
		value++
	}
	return value, nil
}

func normalizedStatus(status string) string {
	return strings.ToLower(strings.Join(strings.Fields(strings.NewReplacer("_", " ", "-", " ").Replace(status)), " "))
}

func state(status string) (progress, billing string, err error) {
	switch normalizedStatus(status) {
	case "complete", "completed", "finished", "closed", "paid", "payment complete":
		return "completed", "closed", nil
	case "unpaid":
		return "completed", "open", nil
	case "cancel", "canceled", "cancelled", "no show", "noshow", "void", "voided", "driver canceled", "driver cancelled", "customer canceled", "customer cancelled":
		return "canceled", "void", nil
	case "scheduled", "unassigned", "assigned", "accepted", "booked", "reserved", "pending", "confirmed":
		return "scheduled", "open", nil
	case "en route", "enroute", "on the way":
		return "en_route", "open", nil
	case "arrived":
		return "arrived", "open", nil
	case "started", "in progress", "in transit", "picked up":
		return "in_progress", "open", nil
	default:
		if strings.HasPrefix(strings.ToLower(status), "canceled by ") || strings.HasPrefix(strings.ToLower(status), "cancelled by ") {
			return "canceled", "void", nil
		}
		return "", "", errors.New("unsupported ride_status")
	}
}

// Legacy exports use local wall times without offsets. Retain any ambiguous
// source label verbatim. Use the first occurrence in a repeated hour. A time
// inside a spring gap has no instant, so never invent an event time for it.
func (d *details) exportedTime(key, value string, legacy bool) (time.Time, error) {
	if !legacy || value == "" {
		return timestamp(value)
	}
	const layout = "Jan 2, 2006 3:04 PM"
	wall, err := time.Parse(layout, value)
	if err != nil || wall.Year() < 2000 || wall.Year() > 2100 {
		return timestamp(value)
	}
	at := time.Date(wall.Year(), wall.Month(), wall.Day(), wall.Hour(), wall.Minute(), 0, 0, edmonton)
	same := func(t time.Time) bool { return t.Format(layout) == wall.Format(layout) }
	if same(at) && !same(at.Add(time.Hour)) && !same(at.Add(-time.Hour)) {
		return at.UTC(), nil
	}
	if d.WallTimes == nil {
		d.WallTimes = make(map[string]string)
	}
	d.WallTimes[key] = value
	if !same(at) {
		if key == "ride_pickupDate" {
			return time.Time{}, errors.New("pickup does not exist on the local clock")
		}
		return time.Time{}, nil
	}
	if same(at.Add(-time.Hour)) {
		at = at.Add(-time.Hour)
	}
	return at.UTC(), nil
}
