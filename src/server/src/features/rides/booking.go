package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/ohjime/waygon/src/server/src/core"
	"net/mail"
	"reflect"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata"
)

var fleetTime = func() *time.Location {
	zone, err := time.LoadLocation("America/Edmonton")
	if err != nil {
		panic(err)
	}
	return zone
}()
var phone = regexp.MustCompile(`^\+?[0-9(). -]+$`)
var digits = regexp.MustCompile(`[0-9]`)

func (b *Booking) validate() (time.Time, error) {
	g := &b.Guest
	g.FirstName = strings.TrimSpace(g.FirstName)
	g.LastName = strings.TrimSpace(g.LastName)
	g.Phone = strings.TrimSpace(g.Phone)
	g.Email = strings.TrimSpace(g.Email)
	b.Pickup = strings.TrimSpace(b.Pickup)
	b.Destination = strings.TrimSpace(b.Destination)
	if g.FirstName == "" || g.LastName == "" || b.Pickup == "" {
		return time.Time{}, invalid("Enter the passenger name and pickup location.")
	}
	for _, stop := range b.Stops {
		if strings.TrimSpace(stop.Address) == "" {
			return time.Time{}, invalid("Enter an address for each stop.")
		}
	}
	count := len(digits.FindAllString(g.Phone, -1))
	if !phone.MatchString(g.Phone) || count < 7 || count > 15 {
		return time.Time{}, invalid("Enter a phone number with 7 to 15 digits.")
	}
	if g.Email != "" {
		address, err := mail.ParseAddress(g.Email)
		if err != nil || address.Address != g.Email {
			return time.Time{}, invalid("Enter a valid email or leave it blank.")
		}
	}
	const layout = "2006-01-02T15:04"
	at, err := time.ParseInLocation(layout, b.PickupLocal, fleetTime)
	if err != nil || at.Year() < 2000 || at.Year() > 2100 || at.Format(layout) != b.PickupLocal {
		return time.Time{}, invalid("Choose a valid pickup time in Edmonton.")
	}
	if at.Add(time.Hour).Format(layout) == b.PickupLocal || at.Add(-time.Hour).Format(layout) == b.PickupLocal {
		return time.Time{}, invalid("That hour occurs twice in Edmonton. Choose a time outside the clock change.")
	}
	return at, nil
}

func (b Booking) fareRequest(at time.Time) core.FareRequest {
	if len(b.Stops) == 0 {
		b.Stops = nil
	}
	if len(b.Surcharges) == 0 {
		b.Surcharges = nil
	}
	return core.FareRequest{TripOptions: b.TripOptions, At: at, Passengers: b.Passengers, Payment: b.Payment, Service: b.Service, Coupon: b.Coupon, Destination: b.Destination != "", Rates: b.Rates}
}

func (s *service) quote(ctx context.Context, in *struct{ Body Booking }) (*response[core.Fare], error) {
	at, err := in.Body.validate()
	if err != nil {
		return nil, err
	}
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	fare, err := s.Estimate(ctx, tx, in.Body.fareRequest(at))
	if err != nil {
		return nil, err
	}
	return result(fare), nil
}

func (c command) saveBooking(ctx context.Context, tx *sql.Tx, deps Dependencies) (change, error) {
	var a change
	at, err := c.Booking.validate()
	if err != nil {
		return a, err
	}
	if c.Driver != "" {
		var exists bool
		if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ride_drivers d JOIN fleet_members f ON f.id=d.id WHERE d.id::text=$1 AND NOT f.disabled FOR SHARE OF f)`, c.Driver).Scan(&exists) != nil {
			return a, unavailable()
		}
		if !exists {
			return a, invalid("Choose a driver in this fleet or leave the job open.")
		}
	}
	var prior []byte
	var fare core.Fare
	fresh := true
	if c.Action == "updated" {
		lock, lockErr := c.lock(ctx, tx, "")
		if lockErr != nil {
			return a, lockErr
		}
		if lock.progress != "scheduled" {
			return a, conflict()
		}
		a.previous = lock.driver
		var raw []byte
		var old Booking
		if tx.QueryRowContext(ctx, `SELECT booking,fare FROM rides WHERE id=$1`, c.ID).Scan(&raw, &prior) != nil || json.Unmarshal(raw, &old) != nil {
			return a, unavailable()
		}
		fresh = old.PickupLocal != c.Booking.PickupLocal || !reflect.DeepEqual(old.fareRequest(at), c.Booking.fareRequest(at)) || len(prior) == 0
	}
	if fresh {
		fare, err = deps.Estimate(ctx, tx, c.Booking.fareRequest(at))
		if err != nil {
			return a, err
		}
		prior, _ = json.Marshal(fare)
		c.Booking.ServiceID, c.Booking.Service = fare.ServiceID, fare.Service
	}
	raw, err := json.Marshal(c.Booking)
	if err != nil {
		return a, invalid("Check the reservation details.")
	}
	a.assigned = c.Driver
	if c.Action == "booked" {
		// Direct assignments are part of the insert. No open-job window exists.
		err = tx.QueryRowContext(ctx, `INSERT INTO rides(booking,pickup_at,booked_by,driver_id,fare)
   VALUES($1,$2,$3,NULLIF($4,'')::uuid,$5) RETURNING id,version`, raw, at, current(ctx).Name, c.Driver, prior).Scan(&a.ID, &a.Version)
	} else {
		err = tx.QueryRowContext(ctx, `UPDATE rides SET fare=$5,booking=$2,pickup_at=$3,driver_id=NULLIF($4,'')::uuid,
   version=version+1,changed_at=now() WHERE id=$1 RETURNING id,version`, c.ID, raw, at, c.Driver, prior).Scan(&a.ID, &a.Version)
	}
	if err != nil {
		return a, unavailable()
	}
	return a, nil
}

type lockedRide struct{ progress, billing, driver string }

func (c command) lock(ctx context.Context, tx *sql.Tx, driver string) (lockedRide, error) {
	var l lockedRide
	var version int
	err := tx.QueryRowContext(ctx, `SELECT version,progress,billing,COALESCE(driver_id::text,'')
 FROM rides WHERE id=$1 AND ($2='' OR driver_id::text=$2) FOR UPDATE`, c.ID, driver).Scan(&version, &l.progress, &l.billing, &l.driver)
	if errors.Is(err, sql.ErrNoRows) {
		return l, notFound()
	}
	if err != nil {
		return l, unavailable()
	}
	if version != c.Version {
		return l, conflict()
	}
	return l, nil
}

func (c command) cancelRide(ctx context.Context, tx *sql.Tx) (change, error) {
	var a change
	l, err := c.lock(ctx, tx, "")
	if err != nil {
		return a, err
	}
	if l.progress != "scheduled" && l.progress != "en_route" && l.progress != "arrived" {
		return a, conflict()
	}
	a.assigned = l.driver
	err = tx.QueryRowContext(ctx, `UPDATE rides SET progress='canceled',billing='void',version=version+1,
 changed_at=now() WHERE id=$1 RETURNING id,version`, c.ID).Scan(&a.ID, &a.Version)
	if err != nil {
		return a, unavailable()
	}
	return a, nil
}
