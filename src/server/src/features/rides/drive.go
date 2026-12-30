package rides

import (
	"context"
	"database/sql"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

func sameItinerary(a, b Booking) bool {
	return a.Pickup == b.Pickup && a.PickupPlaceID == b.PickupPlaceID && sameValue(a.PickupPoint, b.PickupPoint) &&
		a.Destination == b.Destination && a.DestinationPlaceID == b.DestinationPlaceID &&
		sameValue(a.DestinationPoint, b.DestinationPoint) && sameStops(a.Stops, b.Stops)
}

// Keep the saved plan separate from pricing inputs. A temporary Places pin
// may locate a waypoint, but the measurements come from Edmonton streets.
// Never skip a missing stop or reuse a previous plan for a new itinerary.
func (r *Reservation) measureDrive(ctx context.Context, deps Dependencies) (int, int) {
	b := r.Booking
	if deps.MeasureDrive == nil || b.Destination == "" || (b.DistanceMeters > 0 && b.DurationMinutes > 0) {
		return 0, 0
	}
	points := make([]core.Point, 0, len(b.Stops)+2)
	add := func(address, id string, point *core.Point) bool {
		if point == nil && id != "" {
			for _, p := range r.PlacePoints {
				if p.PlaceID == id {
					point = &p.Point
					break
				}
			}
		}
		if point == nil && deps.LocalPoint != nil {
			point = deps.LocalPoint(address)
		}
		if point == nil {
			return false
		}
		points = append(points, *point)
		return true
	}
	if !add(b.Pickup, b.PickupPlaceID, b.PickupPoint) {
		return 0, 0
	}
	for _, stop := range b.Stops {
		if !add(stop.Address, stop.PlaceID, stop.Point) {
			return 0, 0
		}
	}
	if !add(b.Destination, b.DestinationPlaceID, b.DestinationPoint) {
		return 0, 0
	}
	// Bound the work inside the booking transaction. An unavailable planning
	// estimate must not prevent a valid reservation or alter a booked amount.
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	meters, minutes := deps.MeasureDrive(ctx, points)
	if meters < 1 || meters > 9999999 || minutes < 1 || minutes > 10080 {
		return 0, 0
	}
	return meters, minutes
}

func (deps Dependencies) saveDrive(ctx context.Context, tx *sql.Tx, id string, b Booking) error {
	r := Reservation{RideState: RideState{ID: id}, Booking: b}
	if b.Destination != "" && (b.DistanceMeters == 0 || b.DurationMinutes == 0) {
		if err := r.readPlacePoints(ctx, tx); err != nil {
			return unavailable()
		}
	}
	meters, minutes := r.measureDrive(ctx, deps)
	_, err := tx.ExecContext(ctx, `UPDATE rides SET planned_meters=NULLIF($2::int,0), planned_minutes=NULLIF($3::int,0)
		WHERE id=$1 AND (planned_meters IS NOT NULL OR $2::int>0)`, id, meters, minutes)
	if err != nil {
		return unavailable()
	}
	return nil
}
