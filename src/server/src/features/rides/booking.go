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
	"slices"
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

func (b *Booking) validate(fixedPickup *time.Time) (time.Time, error) {
	g := &b.Guest
	g.FirstName = strings.TrimSpace(g.FirstName)
	g.LastName = strings.TrimSpace(g.LastName)
	g.Phone = strings.TrimSpace(g.Phone)
	g.Email = strings.TrimSpace(g.Email)
	b.BookingAgent = strings.TrimSpace(b.BookingAgent)
	if g.FirstName == "" || g.LastName == "" {
		return time.Time{}, invalid("Enter the passenger name.")
	}
	count := len(digits.FindAllString(g.Phone, -1))
	if g.Phone != "" && (!phone.MatchString(g.Phone) || count < 7 || count > 15) {
		return time.Time{}, invalid("Enter a phone number with 7 to 15 digits.")
	}
	if b.EmailConsent && g.Email == "" {
		return time.Time{}, invalid("Add an email address before confirming passenger email consent.")
	}
	if g.Email != "" {
		address, err := mail.ParseAddress(g.Email)
		if err != nil || address.Address != g.Email {
			return time.Time{}, invalid("Enter a valid email or leave it blank.")
		}
	}
	return b.validateTrip(fixedPickup)
}

func (b *Booking) validateTrip(fixedPickup *time.Time) (time.Time, error) {
	b.Pickup = strings.TrimSpace(b.Pickup)
	b.Destination = strings.TrimSpace(b.Destination)
	if b.Pickup == "" {
		return time.Time{}, invalid("Enter a pickup location.")
	}
	for _, stop := range b.Stops {
		if strings.TrimSpace(stop.Address) == "" {
			return time.Time{}, invalid("Enter an address for each stop.")
		}
	}
	if b.Destination == "" && (b.DestinationPlaceID != "" || b.DestinationPoint != nil) {
		return time.Time{}, invalid("Add a destination or clear its map location.")
	}
	if len(b.LandmarkIDs) > 0 {
		ids := b.placeIDs()
		for _, id := range b.LandmarkIDs {
			if !slices.Contains(ids, id) {
				return time.Time{}, invalid("Choose a linked place for each landmark.")
			}
		}
		slices.Sort(b.LandmarkIDs)
		b.LandmarkIDs = slices.Compact(b.LandmarkIDs)
	}
	const layout = "2006-01-02T15:04"
	if fixedPickup != nil {
		// The editor has minute precision. Keep the imported seconds and
		// offset, even when this local time occurred twice.
		if b.PickupLocal != fixedPickup.In(fleetTime).Format(layout) {
			return time.Time{}, invalid("Keep the imported pickup time.")
		}
		return *fixedPickup, nil
	}
	at, err := time.ParseInLocation(layout, b.PickupLocal, fleetTime)
	if err != nil || at.Year() < 2000 || at.Year() > 2100 || at.Format(layout) != b.PickupLocal {
		return time.Time{}, invalid("Choose a valid pickup time in Edmonton.")
	}
	if at.Add(time.Hour).Format(layout) == b.PickupLocal || at.Add(-time.Hour).Format(layout) == b.PickupLocal {
		return time.Time{}, invalid("That hour occurs twice in Edmonton. Choose a time outside the clock change.")
	}
	return at, nil
}

// Older Dispatch tabs could send a search fragment plus an ellipsis for a
// selected business. Keep unrelated edits to old trips possible, but never
// let those placeholders replace an address or enter a new ride.
func (b Booking) incompletePlace(old Booking) bool {
	incomplete := func(id, address, priorID, prior string) bool {
		if id == "" || (id == priorID && address == prior) {
			return false
		}
		address = strings.TrimSpace(address)
		return address == "Saved map pin" || strings.HasSuffix(address, "…") || strings.HasSuffix(address, "...")
	}
	if incomplete(b.PickupPlaceID, b.Pickup, old.PickupPlaceID, old.Pickup) ||
		incomplete(b.DestinationPlaceID, b.Destination, old.DestinationPlaceID, old.Destination) {
		return true
	}
	for i, stop := range b.Stops {
		var previous core.Stop
		if i < len(old.Stops) {
			previous = old.Stops[i]
		}
		if incomplete(stop.PlaceID, stop.Address, previous.PlaceID, previous.Address) {
			return true
		}
	}
	return false
}

func (b Booking) checkPhone(ctx context.Context, tx *sql.Tx) error {
	if b.Guest.Phone != "" {
		return nil
	}
	cfg, err := core.Settings(ctx, tx)
	if err != nil {
		return err
	}
	if !cfg.PhoneOptional {
		return invalid("Enter the passenger phone number.")
	}
	return nil
}

// A new reservation for a directory customer must start with that customer's
// actual contact. Later edits keep the snapshot taken at booking time, even
// when the directory has since changed.
func (b Booking) checkCustomer(ctx context.Context, tx *sql.Tx) error {
	if b.CustomerID == "" {
		return nil
	}
	var contact Guest
	err := tx.QueryRowContext(ctx, `SELECT data->>'name',coalesce(data->>'lastName',''),
		coalesce(data->>'phone',''),coalesce(data->>'email',''),coalesce(data->>'reference','')
		FROM directory WHERE id::text=$1 AND kind='customer' AND NOT archived
		AND data->>'status'='active' FOR SHARE`, b.CustomerID).Scan(
		&contact.FirstName, &contact.LastName, &contact.Phone, &contact.Email, &contact.ExternalID)
	if errors.Is(err, sql.ErrNoRows) {
		return invalid("Select an active customer or book a guest.")
	}
	if err != nil {
		return unavailable()
	}
	if contact != b.Guest {
		return invalid("The customer details do not match. Select the customer again.")
	}
	return nil
}

// Credit is collected by Dispatch after the ride. Keep the existing
// External pricing, accounting and driver handoff rules.
func billingMethod(payment string) string {
	if payment == "Credit" {
		return "External"
	}
	return payment
}

func (b Booking) fareRequest(at time.Time) core.FareRequest {
	if len(b.Stops) == 0 {
		b.Stops = nil
	}
	if len(b.Surcharges) == 0 {
		b.Surcharges = nil
	}
	var guestPhone string
	if b.Coupon != "" {
		guestPhone = b.Guest.Phone
	}
	return core.FareRequest{GuestPhone: guestPhone, TripOptions: b.TripOptions, At: at, Passengers: b.Passengers, Payment: billingMethod(b.Payment), Service: b.Service, Coupon: b.Coupon, Destination: b.Destination != "", Rates: b.Rates}
}

// QuoteRequest also accepts older clients' complete bookings. Only a
// coupon may use the optional contact, and only for a per-passenger limit.
type QuoteRequest struct {
	Booking
	Guest *QuoteContact `json:"guest,omitempty"`
}

type QuoteContact struct {
	Phone string `json:"phone,omitempty" maxLength:"32"`
	// Ignore legacy name, email and reference fields on this read.
	_ struct{} `json:"-" additionalProperties:"true"`
}

func (s *service) quote(ctx context.Context, in *struct {
	Body   QuoteRequest
	RideID string `query:"rideId" maxLength:"32"`
}) (*response[core.Fare], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	at, err := in.Body.validateTrip(nil)
	if err != nil && in.RideID != "" {
		// A repeated local hour is ambiguous for a new booking. For an
		// unchanged imported pickup we already have the exact UTC instant.
		var original time.Time
		lookup := tx.QueryRowContext(ctx, `SELECT pickup_at FROM rides
 WHERE id=$1 AND import_data IS NOT NULL AND booking->>'pickupLocal'=$2`, in.RideID, in.Body.PickupLocal).Scan(&original)
		if lookup == nil {
			at, err = in.Body.validateTrip(&original)
		} else if !errors.Is(lookup, sql.ErrNoRows) {
			return nil, unavailable()
		}
	}
	if err != nil {
		return nil, err
	}
	request := in.Body.fareRequest(at)
	request.QuoteOnly = true
	if in.Body.Guest != nil && request.Coupon != "" {
		request.GuestPhone = in.Body.Guest.Phone
	}
	request.RideID = in.RideID
	fare, err := s.Estimate(ctx, tx, request)
	if err != nil {
		return nil, err
	}
	return result(fare), nil
}

// Apply an estimate only when pricing this itinerary. A note, driver change
// or retry must never replace an agreed fare with a newer Maps result.
func (c command) price(ctx context.Context, tx *sql.Tx, deps Dependencies, at time.Time) (core.Fare, error) {
	b := c.Booking
	q := b.fareRequest(at)
	q.RideID, q.AllowPendingFare = c.ID, c.AllowPendingFare
	if r := c.RouteEstimate; r != nil {
		linked := func(id string, point *core.Point) bool {
			return point != nil || r.Source == "google" && id != ""
		}
		if b.Destination == "" || !linked(b.PickupPlaceID, b.PickupPoint) ||
			!linked(b.DestinationPlaceID, b.DestinationPoint) ||
			slices.ContainsFunc(b.Stops, func(s core.Stop) bool { return !linked(s.PlaceID, s.Point) }) {
			return core.Fare{}, invalid("Select all locations before using a driving estimate.")
		}
		if q.DistanceMeters == 0 {
			q.DistanceMeters = r.DistanceMeters
		}
		if q.DurationMinutes == 0 {
			q.DurationMinutes = r.DurationMinutes
		}
		if r.Source == "local" {
			b.DistanceMeters, b.DurationMinutes = q.DistanceMeters, q.DurationMinutes
		}
	}
	fare, err := deps.Estimate(ctx, tx, q)
	if err != nil {
		return fare, err
	}
	// Retain our charges and rate terms, not Google's route response.
	// Local and dispatcher-entered measurements belong to the booking.
	fare.RoutePriced = fare.Rates.Mode == "custom" &&
		(fare.Rates.Distance > 0 && q.DistanceMeters != b.DistanceMeters || fare.Rates.Duration > 0 && q.DurationMinutes != b.DurationMinutes)
	fare.DistanceMeters, fare.DurationMinutes = b.DistanceMeters, b.DurationMinutes
	return fare, nil
}

func (c command) saveBooking(ctx context.Context, tx *sql.Tx, deps Dependencies) (change, error) {
	var a change
	var lock lockedRide
	var err error
	if c.Action == "updated" {
		lock, err = c.lock(ctx, tx, "")
		if err != nil {
			return a, err
		}
	}
	at, err := c.Booking.validate(lock.fixedPickup)
	if err != nil {
		return a, err
	}
	var prior []byte
	var fare core.Fare
	var old Booking
	var previous core.Fare
	var hasDrive bool
	fresh := true
	if c.Action == "updated" {
		missingFromExport := lock.fixedPickup != nil && lock.billing == "closed" && lock.driver == ""
		if c.Driver == "" && lock.progress != "scheduled" && lock.progress != "canceled" && !missingFromExport {
			return a, invalid("A ride that has started must have a driver.")
		}
		a.previous = lock.driver
		a.historical = lock.billing != "open"
		var raw []byte
		var done int
		if tx.QueryRowContext(ctx, `SELECT booking,fare,stops_done,planned_meters IS NOT NULL FROM rides WHERE id=$1`, c.ID).Scan(&raw, &prior, &done, &hasDrive) != nil || json.Unmarshal(raw, &old) != nil {
			return a, unavailable()
		}
		if len(prior) > 0 && json.Unmarshal(prior, &previous) != nil {
			return a, unavailable()
		}
		if len(c.Booking.Stops) < done {
			return a, invalid("Keep an entry for each completed stop.")
		}
		if old.CustomerID != c.Booking.CustomerID || (old.CustomerID != "" && old.Guest != c.Booking.Guest) {
			return a, invalid("Customer details cannot be changed from a reservation.")
		}
		if old.Guest != c.Booking.Guest {
			if err := core.AdminWrite(ctx)(tx); err != nil {
				return a, err
			}
		}
		termsChanged := !reflect.DeepEqual(old.fareRequest(at), c.Booking.fareRequest(at))
		if lock.fixedPickup != nil && termsChanged {
			return a, invalid("Keep the imported measurements and fare terms.")
		}
		// Correcting the trip record cannot reopen billing, change a posted
		// fare, redeem a coupon again or wake a former driver.
		fresh = lock.fixedPickup == nil && !a.historical && (len(prior) == 0 || previous.PendingEstimate && c.RouteEstimate != nil ||
			old.PickupLocal != c.Booking.PickupLocal || old.Pickup != c.Booking.Pickup || old.Destination != c.Booking.Destination ||
			termsChanged)
	} else if err := c.Booking.checkCustomer(ctx, tx); err != nil {
		return a, err
	}
	b := c.Booking
	if b.incompletePlace(old) {
		return a, invalid("Choose the place again or enter the full address for the driver.")
	}
	if (b.Payment == "Credit") != (b.CardAuthorization != "") {
		return a, invalid("Select a saved card for Credit, or change the payment method.")
	}
	if old.CardAuthorization != b.CardAuthorization {
		if a.historical || lock.fixedPickup != nil {
			return a, invalid("A closed or imported trip cannot change its saved card.")
		}
		if b.CardAuthorization != "" {
			if deps.ValidateCredit == nil {
				return a, invalid("Credit is unavailable.")
			}
			if err := deps.ValidateCredit(ctx, tx, b.CustomerID, b.CardAuthorization); err != nil {
				return a, err
			}
		} else if err := core.AdminWrite(ctx)(tx); err != nil {
			return a, err
		}
	}
	if c.Action == "booked" || old.Guest.Phone != c.Booking.Guest.Phone {
		if err := c.Booking.checkPhone(ctx, tx); err != nil {
			return a, err
		}
	}
	if c.Driver != "" && c.Driver != a.previous {
		var exists bool
		if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ride_drivers d JOIN fleet_members f ON f.id=d.id WHERE d.id::text=$1 AND NOT f.disabled FOR SHARE OF f)`, c.Driver).Scan(&exists) != nil {
			return a, unavailable()
		}
		if !exists {
			return a, invalid("Choose a driver in this fleet or leave the job open.")
		}
	}
	if fresh {
		fare, err = c.price(ctx, tx, deps, at)
		if err != nil {
			return a, err
		}
		if fare.PendingEstimate {
			// There is no monetary estimate yet. In particular, a report
			// reading the stored total must not treat this as a free trip.
			prior, err = json.Marshal(struct {
				core.Fare
				Charges *core.Charges `json:"charges,omitempty"`
			}{Fare: fare})
		} else {
			prior, err = json.Marshal(fare)
		}
		if err != nil {
			return a, unavailable()
		}
		c.Booking.ServiceID, c.Booking.Service = fare.ServiceID, fare.Service
	} else {
		fare = previous
	}
	if c.Driver != "" && !a.historical && (fresh || a.previous != c.Driver) {
		if len(fare.VehicleTypes)+len(fare.Requirements) > 0 {
			cfg, err := core.Settings(ctx, tx)
			if err != nil {
				return a, err
			}
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ride_drivers d JOIN fleet_members m ON m.id=d.id
    JOIN directory v ON v.id::text=coalesce(CASE WHEN d.last_seen>now()-interval '45 seconds' THEN d.vehicle_id::text END,m.preferences->>'vehicleId')
    WHERE d.id=$1 AND v.kind='vehicle' AND NOT v.archived AND v.data->>'status'='active'
    AND ($5 OR v.data->>'driverId'=m.id::text)
    AND NOT EXISTS(SELECT FROM ride_drivers other WHERE other.id<>d.id AND other.vehicle_id=v.id AND other.last_seen>now()-interval '45 seconds')
    AND (v.data->>'capacity')::int>=$2
    AND (coalesce(cardinality($3::text[]),0)=0 OR v.data->>'vehicleType'=ANY($3::text[]))
    AND coalesce(v.data->'features','[]'::jsonb) ?& coalesce($4::text[],'{}'::text[]))`, c.Driver, c.Booking.Passengers, fare.VehicleTypes, fare.Requirements, cfg.Permissions.AnyVehicle).Scan(&ok); err != nil {
				return a, unavailable()
			}
			if !ok {
				return a, invalid("Choose a driver with a vehicle that meets this service’s capacity, type and equipment requirements.")
			}
		}
	}
	raw, err := json.Marshal(c.Booking)
	if err != nil {
		return a, invalid("Check the reservation details.")
	}
	a.assigned = c.Driver
	if c.Action == "updated" {
		a.fields = changedFields(old, *c.Booking)
		if fresh && previous.PendingEstimate != fare.PendingEstimate {
			a.fields = append(a.fields, "Fare estimate")
		}
		if a.previous != a.assigned {
			a.fields = append(a.fields, "Driver")
		}
	}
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
	if len(c.PlacePoints) > 0 || len(old.placeIDs()) > 0 {
		if err := savePlacePoints(ctx, tx, a.ID, *c.Booking, c.PlacePoints); err != nil {
			return a, err
		}
	}
	if !sameItinerary(old, *b) || old.DistanceMeters != b.DistanceMeters || old.DurationMinutes != b.DurationMinutes ||
		(!hasDrive && (c.RouteEstimate != nil || len(c.PlacePoints) > 0)) {
		if err := deps.saveDrive(ctx, tx, a.ID, *b); err != nil {
			return a, err
		}
	}
	if fresh && fare.CouponID != "" {
		request := c.Booking.fareRequest(at)
		request.RideID = a.ID
		if err := deps.Redeem(ctx, tx, fare, request); err != nil {
			return a, err
		}
	}
	return a, nil
}

type lockedRide struct {
	progress, billing, driver string
	fixedPickup               *time.Time
}

func (c command) lock(ctx context.Context, tx *sql.Tx, driver string) (lockedRide, error) {
	var l lockedRide
	var version int
	err := tx.QueryRowContext(ctx, `SELECT version,progress,billing,COALESCE(driver_id::text,''),CASE WHEN import_data IS NOT NULL THEN pickup_at END
 FROM rides r WHERE id=$1 AND ($2='' OR (driver_id::text=$2 AND `+driverVisible+`)) FOR UPDATE`, c.ID, driver).Scan(&version, &l.progress, &l.billing, &l.driver, &l.fixedPickup)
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
 archived=$2,changed_at=now() WHERE id=$1 RETURNING id,version`, c.ID, c.Action == "deleted").Scan(&a.ID, &a.Version)
	if err != nil {
		return a, unavailable()
	}
	return a, nil
}
