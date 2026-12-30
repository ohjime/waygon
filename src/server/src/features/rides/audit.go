package rides

import (
	"slices"

	"github.com/ohjime/waygon/src/server/src/core"
)

func sameValue[T comparable](a, b *T) bool {
	return a == b || (a != nil && b != nil && *a == *b)
}

func sameStops(a, b []core.Stop) bool {
	return slices.EqualFunc(a, b, func(x, y core.Stop) bool {
		return x.Address == y.Address && x.PlaceID == y.PlaceID && sameValue(x.Point, y.Point)
	})
}

// Compare the normalized bookings already in the transaction. Only fixed labels
// may enter the event log. In particular, never include note or contact values.
func changedFields(a, b Booking) []string {
	var fields []string
	add := func(name string, changed bool) {
		if changed {
			fields = append(fields, name)
		}
	}
	add("Customer", a.CustomerID != b.CustomerID || a.Guest.FirstName != b.Guest.FirstName || a.Guest.LastName != b.Guest.LastName)
	add("Phone", a.Guest.Phone != b.Guest.Phone || a.Guest.Extension != b.Guest.Extension)
	add("Email", a.Guest.Email != b.Guest.Email)
	add("Email consent", a.EmailConsent != b.EmailConsent)
	add("Customer reference", a.Guest.ExternalID != b.Guest.ExternalID)
	add("Booking agent", a.BookingAgent != b.BookingAgent)
	add("Pickup time", a.PickupLocal != b.PickupLocal)
	add("Pickup location", a.Pickup != b.Pickup || a.PickupPlaceID != b.PickupPlaceID || !sameValue(a.PickupPoint, b.PickupPoint))
	add("Stops", !sameStops(a.Stops, b.Stops))
	add("Linked landmarks", !slices.Equal(a.LandmarkIDs, b.LandmarkIDs))
	add("Destination", a.Destination != b.Destination || a.DestinationPlaceID != b.DestinationPlaceID || !sameValue(a.DestinationPoint, b.DestinationPoint))
	add("External trip ID", a.ExternalTripID != b.ExternalTripID)
	add("Service", a.ServiceID != b.ServiceID || a.Service != b.Service)
	add("Passengers", a.Passengers != b.Passengers)
	add("Service inputs", !slices.Equal(a.Answers, b.Answers))
	add("Coupon", a.Coupon != b.Coupon)
	add("Customer notes", a.CustomerNotes != b.CustomerNotes)
	add("Internal notes", a.InternalNotes != b.InternalNotes)
	add("Driver notes", a.DriverNotes != b.DriverNotes)
	add("Distance", a.DistanceMeters != b.DistanceMeters)
	add("Duration", a.DurationMinutes != b.DurationMinutes)
	add("Pricing", a.Hourly != b.Hourly || !sameValue(a.Rates, b.Rates))
	add("Surcharges", !slices.Equal(a.Surcharges, b.Surcharges))
	add("Payment method", a.Payment != b.Payment || a.CardAuthorization != b.CardAuthorization)
	add("Account", a.AccountID != b.AccountID)
	return fields
}
