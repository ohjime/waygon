package core

import (
	"context"
	"database/sql"
	"time"
)

// Both service levels and corporate accounts can link to a named rate group.
// The shared lock serializes cross-feature links and pricing archives.
func CheckRateGroup(ctx context.Context, tx *sql.Tx, id string) error {
	if id == "" {
		return nil
	}
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(7170011)"); err != nil {
		return Unavailable()
	}
	var ok bool
	if tx.QueryRowContext(ctx, "SELECT true FROM price_rules WHERE id::text=$1 AND kind='group' AND NOT archived AND coalesce(data->>'serviceId','')=''", id).Scan(&ok) != nil {
		return Invalid("Choose an active rate group.")
	}
	return nil
}

// Prices are CAD cents. Percentages use basis points (500 means 5%).
// These are rate instructions for external billing, never card charges.
type Rates struct {
	Unit           string `json:"unit,omitempty" enum:"km,mile"`
	Interval       int    `json:"interval,omitempty" minimum:"0" maximum:"60"`
	Mode           string `json:"mode" enum:"flat,custom"`
	Base           int    `json:"base" minimum:"0" maximum:"9999999"`
	Minimum        int    `json:"minimum" minimum:"0" maximum:"9999999"`
	Distance       int    `json:"distance" minimum:"0" maximum:"9999999"`
	Duration       int    `json:"duration" minimum:"0" maximum:"9999999"`
	ExtraPassenger int    `json:"extraPassenger" minimum:"0" maximum:"9999999"`
	Waiting        int    `json:"waiting" minimum:"0" maximum:"9999999"`
	Grace          int    `json:"grace" minimum:"0" maximum:"1440"`
	Tax            int    `json:"tax" minimum:"0" maximum:"10000"`
	Tip            int    `json:"tip" minimum:"0" maximum:"10000"`
}

type Point struct {
	Latitude  float64 `json:"latitude" minimum:"-90" maximum:"90"`
	Longitude float64 `json:"longitude" minimum:"-180" maximum:"180"`
}
type Stop struct {
	PlaceID string `json:"placeId,omitempty" maxLength:"255" pattern:"^[A-Za-z0-9_-]*$"`
	Address string `json:"address" minLength:"1" maxLength:"300"`
	Point   *Point `json:"point,omitempty"`
}
type Surcharge struct {
	Label   string `json:"label" minLength:"1" maxLength:"100"`
	Amount  int    `json:"amount" minimum:"0" maximum:"9999999"`
	Taxable bool   `json:"taxable"`
}
type TripOptions struct {
	Answers            []Answer    `json:"answers,omitempty" nullable:"false" maxItems:"15"`
	Hourly             bool        `json:"hourly,omitempty"`
	PickupPlaceID      string      `json:"pickupPlaceId,omitempty" maxLength:"255" pattern:"^[A-Za-z0-9_-]*$"`
	DestinationPlaceID string      `json:"destinationPlaceId,omitempty" maxLength:"255" pattern:"^[A-Za-z0-9_-]*$"`
	CustomerID         string      `json:"customerId,omitempty" maxLength:"36"`
	AccountID          string      `json:"accountId,omitempty" maxLength:"36"`
	ServiceID          string      `json:"serviceId,omitempty" maxLength:"36"`
	PickupPoint        *Point      `json:"pickupPoint,omitempty"`
	DestinationPoint   *Point      `json:"destinationPoint,omitempty"`
	Stops              []Stop      `json:"stops,omitempty" nullable:"false" maxItems:"12"`
	DistanceMeters     int         `json:"distanceMeters,omitempty" minimum:"0" maximum:"9999999"`
	DurationMinutes    int         `json:"durationMinutes,omitempty" minimum:"0" maximum:"10080"`
	Surcharges         []Surcharge `json:"surcharges,omitempty" nullable:"false" maxItems:"12"`
}
type FareRequest struct {
	RideID, GuestPhone          string
	QuoteOnly, AllowPendingFare bool
	TripOptions
	At                       time.Time
	Passengers               int
	Payment, Service, Coupon string
	Destination              bool
	Rates                    *Rates
}

// Fare keeps the applied terms so a new rate never silently reprices a
// completed ride. All amounts use CAD cents, fractions use basis points.
type Fare struct {
	// A metered reservation can await directions, or keep a booked price
	// when the route provider does not permit retaining its measurements.
	PendingEstimate   bool        `json:"pendingEstimate,omitempty"`
	RoutePriced       bool        `json:"routePriced,omitempty"`
	VehicleTypes      []string    `json:"vehicleTypes,omitempty" nullable:"false"`
	Requirements      []string    `json:"requirements,omitempty" nullable:"false"`
	DriverMeter       bool        `json:"driverMeter,omitempty"`
	ConfirmPassengers bool        `json:"confirmPassengers,omitempty"`
	EditableFees      []int       `json:"editableFees,omitempty" nullable:"false"`
	CouponID          string      `json:"couponId,omitempty"`
	CouponVersion     int         `json:"-"`
	ServiceID         string      `json:"serviceId"`
	Service           string      `json:"service"`
	Source            string      `json:"source"`
	Account           string      `json:"account"`
	Rates             Rates       `json:"rates"`
	Surcharges        []Surcharge `json:"surcharges" nullable:"false"`
	DiscountCents     int         `json:"discountCents"`
	DiscountPercent   int         `json:"discountPercent"`
	DistanceMeters    int         `json:"distanceMeters"`
	DurationMinutes   int         `json:"durationMinutes"`
	Passengers        int         `json:"passengers"`
	Charges           Charges     `json:"charges"`
}
type Charges struct {
	Subtotal   int `json:"subtotal"`
	Discount   int `json:"discount"`
	Waiting    int `json:"waiting"`
	Surcharges int `json:"surcharges"`
	Tolls      int `json:"tolls"`
	Tax        int `json:"tax"`
	Tip        int `json:"tip"`
	Total      int `json:"total"`
}
type FeeChange struct {
	Index  int `json:"index" minimum:"0" maximum:"24"`
	Amount int `json:"amount" minimum:"0" maximum:"9999999"`
}
type Adjustments struct {
	Count             int         `json:"count,omitempty" minimum:"0" maximum:"50"`
	FeeChanges        []FeeChange `json:"feeChanges,omitempty" nullable:"false" maxItems:"24"`
	HonorBookedMethod bool        `json:"honorBookedMethod,omitempty"`
	ReviewNote        string      `json:"reviewNote,omitempty" maxLength:"250"`
	FareCents         *int        `json:"fareCents,omitempty" minimum:"0" maximum:"9999999"`
	TipCents          *int        `json:"tipCents,omitempty" minimum:"0" maximum:"9999999"`
	WaitingMinutes    int         `json:"waitingMinutes,omitempty" minimum:"0" maximum:"10080"`
	Tolls             int         `json:"tolls,omitempty" minimum:"0" maximum:"9999999"`
	Extra             *Surcharge  `json:"extra,omitempty"`
}
type ChargeRecord struct {
	RideID, DriverID, AccountID, Payment string
	Fare                                 Fare
	Adjustments                          Adjustments
}

func (p Commission) Estimate(c Charges) *int {
	if !p.Enabled {
		return nil
	}
	part := func(n, percent int) int { return (n*percent + 5000) / 10000 }
	v := max(0, part(c.Subtotal-c.Discount, p.Subtotal)+part(c.Waiting, p.Waiting)+part(c.Tolls, p.Tolls)+part(c.Tip, p.Tips)+p.Adjustment)
	return &v
}
