// Package rides owns the single-fleet booking, assignment and completion workflow.
package rides

import (
	"context"
	"database/sql"
	_ "embed"
	"net/http"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

//go:embed schema.sql
var schemaSQL string

func Prepare(db *sql.DB) error {
	_, err := db.Exec(schemaSQL)
	return err
}

func current(ctx context.Context) core.Actor { return core.Current(ctx) }

type Dependencies struct {
	ValidateCredit func(context.Context, *sql.Tx, string, string) error
	NotifyBooking  func(context.Context, *sql.Tx, string, bool, bool) error
	Redeem         func(context.Context, *sql.Tx, core.Fare, core.FareRequest) error
	Wake           func(ctx context.Context, tx *sql.Tx, ride, driver, purpose, source string) error
	Record         func(context.Context, *sql.Tx, core.ChargeRecord, core.BillingRules) error
	Estimate       func(context.Context, *sql.Tx, core.FareRequest) (core.Fare, error)
	Calculate      func(core.Fare, core.Adjustments) (core.Charges, error)
}

type service struct {
	Dependencies
	db      *sql.DB
	changes stream
}
type response[T any] struct{ Body T }

func result[T any](v T) *response[T] { return &response[T]{Body: v} }

func Register(api huma.API, mux *http.ServeMux, db *sql.DB, active func(*http.Request) bool, deps Dependencies) func() {
	s := &service{db: db, Dependencies: deps}
	const web = "/api/dispatch"
	const mobile = "/api/driver"
	huma.Post(api, web+"/rides/search", s.search)
	huma.Get(api, web+"/activity", s.activity)
	huma.Post(api, web+"/guests/search", s.guests)
	huma.Get(api, web+"/rides/{id}", s.reservation)
	huma.Post(api, web+"/rides", s.book)
	huma.Post(api, web+"/quote", s.quote)
	huma.Put(api, web+"/rides/{id}", s.update)
	huma.Post(api, web+"/rides/{id}/cancel", s.cancel)
	huma.Post(api, web+"/rides/{id}/archive", s.archive)
	huma.Post(api, web+"/uploads", s.upload, func(o *huma.Operation) { o.MaxBodyBytes = 2 << 20 })
	huma.Get(api, web+"/uploads", s.uploads)
	huma.Post(api, mobile+"/presence", s.presence)
	huma.Get(api, mobile+"/work", s.work)
	driverCommand := func(o *huma.Operation) {
		o.Description = "Requires an online driver. A 403 problem with type urn:waygon:driver-offline requires a new heartbeat. All other denials require signing in again."
	}
	huma.Post(api, mobile+"/rides/{id}/claim", s.claim, driverCommand)
	huma.Post(api, mobile+"/rides/{id}/progress", s.progress, driverCommand)
	huma.Post(api, mobile+"/rides/{id}/close", s.closeBilling, driverCommand)
	huma.Post(api, web+"/rides/{id}/progress", s.advance)
	huma.Post(api, web+"/rides/{id}/close", s.closeBilling)
	huma.Post(api, web+"/rides/{id}/bill-preview", s.billPreview)
	huma.Post(api, mobile+"/rides/{id}/bill-preview", s.billPreview, driverCommand)
	huma.Post(api, mobile+"/rides/{id}/actions", s.driverEdit, driverCommand)
	for _, base := range []string{web, mobile} {
		huma.Get(api, base+"/rides/{id}/thread", s.thread)
		huma.Post(api, base+"/rides/{id}/messages", s.send)
		huma.Post(api, base+"/rides/{id}/rating", s.rate)
	}
	huma.Get(api, mobile+"/history", s.history)
	public := func(o *huma.Operation) { o.Security = []map[string][]string{} }
	huma.Get(api, "/api/schedule/{channel}", s.schedule, public)
	huma.Post(api, "/api/schedule/{channel}", s.submit, public)
	huma.Get(api, web+"/requests", s.inbox)
	huma.Post(api, web+"/requests/decline", s.decline)
	s.changes.register(api, mux, active)
	return s.changes.publish
}

func unavailable() error {
	return huma.Error503ServiceUnavailable("Ride data is temporarily unavailable. Please retry.")
}
func conflict() error {
	return huma.Error409Conflict("This ride has changed. Refresh before trying again.")
}
func notFound() error              { return huma.Error404NotFound("Ride not found.") }
func invalid(message string) error { return huma.Error422UnprocessableEntity(message) }

type Guest struct {
	Phone      string `json:"phone" maxLength:"32"`
	Extension  string `json:"extension,omitempty" maxLength:"10" pattern:"^[0-9]*$"`
	FirstName  string `json:"firstName" minLength:"1" maxLength:"80"`
	LastName   string `json:"lastName" minLength:"1" maxLength:"80"`
	Email      string `json:"email,omitempty" maxLength:"254"`
	ExternalID string `json:"externalId,omitempty" maxLength:"100"`
}

type Rates = core.Rates

type Booking struct {
	// An explicit [] means the dispatcher supplied every label, even a
	// single-line address with no comma. Old trips can omit this field.
	LandmarkIDs  []string `json:"landmarkIds,omitzero" required:"false" nullable:"false" maxItems:"10" doc:"Linked Google place IDs whose current business name and address are resolved when the trip opens."`
	EmailConsent bool     `json:"emailConsent,omitempty" doc:"Passenger authorized email notices for this booking."`
	core.TripOptions
	Guest             Guest  `json:"guest"`
	PickupLocal       string `json:"pickupLocal" minLength:"16" maxLength:"16" doc:"Edmonton local date and time, YYYY-MM-DDTHH:mm."`
	Pickup            string `json:"pickup" minLength:"1" maxLength:"300"`
	Destination       string `json:"destination,omitempty" maxLength:"300"`
	ExternalTripID    string `json:"externalTripId,omitempty" maxLength:"100"`
	BookingAgent      string `json:"bookingAgent,omitempty" maxLength:"120" doc:"Optional booking contact for Dispatch. Does not change the original bookedBy audit entry."`
	Passengers        int    `json:"passengers" minimum:"1" maximum:"50"`
	CustomerNotes     string `json:"customerNotes,omitempty" maxLength:"1500"`
	DriverNotes       string `json:"driverNotes,omitempty" maxLength:"1500"`
	InternalNotes     string `json:"internalNotes,omitempty" maxLength:"1500"`
	Coupon            string `json:"coupon,omitempty" maxLength:"60"`
	Rates             *Rates `json:"rates,omitempty"`
	Service           string `json:"service" minLength:"1" maxLength:"120"`
	Payment           string `json:"payment" enum:"External,Cash,Invoice,Credit"`
	CardAuthorization string `json:"cardAuthorization,omitempty" maxLength:"36" doc:"Opaque customer permission selected for Credit. Never a card number or processor ID."`
}

type RideState struct {
	ID       string    `json:"id"`
	Version  int       `json:"version"`
	PickupAt time.Time `json:"pickupAt"`
	Progress string    `json:"progress" enum:"scheduled,en_route,arrived,in_progress,completed,canceled"`
	Billing  string    `json:"billing" enum:"open,closed,void"`
}

type RideRow struct {
	PendingEstimate bool   `json:"pendingEstimate,omitempty" doc:"No booked total is available. Dispatch must review this fare."`
	Account         string `json:"account"`
	Total           int    `json:"total"`
	Source          string `json:"source"`
	RideState
	Passenger             string `json:"passenger"`
	Passengers            int    `json:"passengers"`
	Pickup                string `json:"pickup"`
	Destination           string `json:"destination"`
	PickupLandmarkID      string `json:"pickupLandmarkId,omitempty" doc:"Selected place ID for a pickup whose live name and address need resolving."`
	DestinationLandmarkID string `json:"destinationLandmarkId,omitempty" doc:"Selected place ID for a destination whose live name and address need resolving."`
	Service               string `json:"service"`
	Payment               string `json:"payment"`
	DriverID              string `json:"driverId"`
	DriverName            string `json:"driverName"`
	Pending               bool   `json:"pending" doc:"The driver app has not yet acknowledged this change."`
}

type Location struct {
	Latitude  float64   `json:"latitude" minimum:"-90" maximum:"90"`
	Longitude float64   `json:"longitude" minimum:"-180" maximum:"180"`
	SampledAt time.Time `json:"sampledAt"`
}

type Driver struct {
	LastLocation    *Location `json:"lastLocation,omitempty" doc:"Last shared map position. Never used for claim eligibility."`
	PresenceVersion int64     `json:"presenceVersion"`
	Vehicle         string    `json:"vehicle"`
	Busy            bool      `json:"busy"`
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Online          bool      `json:"online"`
	Location        *Location `json:"location,omitempty"`
}

type Board struct {
	FleetNow    time.Time `json:"fleetNow" doc:"Current time with the Edmonton UTC offset."`
	Rows        []RideRow `json:"rows" nullable:"false"`
	More        bool      `json:"more"`
	Drivers     []Driver  `json:"drivers" nullable:"false"`
	Unconfirmed int       `json:"unconfirmed" doc:"Outstanding changes older than 30 seconds across the fleet."`
}

type Notice struct {
	ID        string    `json:"id"`
	RideID    string    `json:"rideId"`
	Kind      string    `json:"kind" enum:"assigned,updated,removed,canceled"`
	CreatedAt time.Time `json:"createdAt"`
}
type Delivery struct {
	Notice
	Driver     string     `json:"driver"`
	ReceivedAt *time.Time `json:"receivedAt,omitempty"`
}
type RideEvent struct {
	Version    int       `json:"version"`
	Author     string    `json:"author,omitempty"`
	Role       string    `json:"role,omitempty"`
	Fields     []string  `json:"fields" nullable:"false" doc:"Names of changed fields. Values are not logged."`
	Action     string    `json:"action"`
	OccurredAt time.Time `json:"occurredAt"`
	RecordedAt time.Time `json:"recordedAt"`
}

type Reservation struct {
	ImportedDestinationHint *core.Point  `json:"importedDestinationHint,omitempty" doc:"Display only. A matching independent pickup from the same rider’s imported records."`
	PlacePoints             []PlacePoint `json:"placePoints,omitempty" nullable:"false" doc:"Temporary Google pin positions, separate from operator-selected points."`
	ReviewFare              bool         `json:"reviewFare"`
	StopsDone               int          `json:"stopsDone"`
	Fare                    *core.Fare   `json:"fare,omitempty"`
	Archived                bool         `json:"archived"`
	Source                  string       `json:"source"`
	RideState
	Booking    Booking     `json:"booking"`
	BookedBy   string      `json:"bookedBy"`
	DriverID   string      `json:"driverId"`
	Deliveries []Delivery  `json:"deliveries" nullable:"false"`
	Events     []RideEvent `json:"events" nullable:"false"`
}

// The fleet may allow destination previews. Contact details,
// external IDs, billing rates and all notes stay out of the preview.
type Job struct {
	Destination string    `json:"destination,omitempty"`
	ID          string    `json:"id"`
	Version     int       `json:"version"`
	PickupAt    time.Time `json:"pickupAt"`
	Pickup      string    `json:"pickup"`
	Service     string    `json:"service"`
	Passengers  int       `json:"passengers"`
}
type EditableFee struct {
	Index  int    `json:"index"`
	Label  string `json:"label"`
	Amount int    `json:"amount"`
}
type MyRide struct {
	GooglePlacePoints       []PlacePoint  `json:"googlePlacePoints,omitempty" nullable:"false" maxItems:"10" doc:"Temporary positions for this assignment's linked stops. Display only on Google Maps, for less than 672 hours from fetchedAt."`
	ImportedDestinationHint *core.Point   `json:"importedDestinationHint,omitempty" doc:"Display only. A matching independent pickup from the same rider’s imported records."`
	DriverMeter             bool          `json:"driverMeter,omitempty"`
	ConfirmPassengers       bool          `json:"confirmPassengers,omitempty"`
	EditableFees            []EditableFee `json:"editableFees,omitempty" nullable:"false"`
	ReviewFare              bool          `json:"reviewFare"`
	PickupPlaceID           string        `json:"pickupPlaceId,omitempty"`
	DestinationPlaceID      string        `json:"destinationPlaceId,omitempty"`
	PickupPoint             *core.Point   `json:"pickupPoint,omitempty"`
	DestinationPoint        *core.Point   `json:"destinationPoint,omitempty"`
	Stops                   []core.Stop   `json:"stops,omitempty" nullable:"false"`
	StopsDone               int           `json:"stopsDone"`
	ArrivedAt               *time.Time    `json:"arrivedAt,omitempty"`
	StartedAt               *time.Time    `json:"startedAt,omitempty"`
	Charges                 *core.Charges `json:"charges,omitempty"`
	Commission              *int          `json:"commission,omitempty"`
	DistanceMeters          int           `json:"distanceMeters"`
	DurationMinutes         int           `json:"durationMinutes"`
	Messages                int           `json:"messages"`
	RideState
	Pickup        string `json:"pickup"`
	Service       string `json:"service"`
	Passengers    int    `json:"passengers"`
	Passenger     string `json:"passenger"`
	Phone         string `json:"phone"`
	Extension     string `json:"extension"`
	Destination   string `json:"destination"`
	CustomerNotes string `json:"customerNotes"`
	DriverNotes   string `json:"driverNotes"`
	Payment       string `json:"payment"`
}
type Work struct {
	ForcedOffline   bool             `json:"forcedOffline"`
	Permissions     core.Permissions `json:"permissions"`
	PresenceVersion int64            `json:"presenceVersion"`
	DriverID        string           `json:"driverId"`
	Online          bool             `json:"online"`
	Mine            []MyRide         `json:"mine" nullable:"false"`
	Available       []Job            `json:"available" nullable:"false"`
	Notices         []Notice         `json:"notices" nullable:"false"`
}
type Changed struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
}
