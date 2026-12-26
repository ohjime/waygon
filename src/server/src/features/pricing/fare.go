package pricing

import (
	"context"
	"database/sql"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Integer rounding at each line keeps both display clients and ledger in sync.
// The input caps keep all intermediate products inside signed 64-bit integers.
func rounded(amount, n, d int) int { return (amount*n + d/2) / d }

func Calculate(f core.Fare, adj core.Adjustments) (core.Charges, error) {
	var c core.Charges
	r := f.Rates
	c.Subtotal = r.Base
	if r.Mode == "custom" {
		unit := 1000000
		if r.Unit == "mile" {
			unit = 1609344
		}
		c.Subtotal += rounded(r.Distance, f.DistanceMeters*1000, unit) + rounded(r.Duration, f.DurationMinutes, max(1, r.Interval)) + r.ExtraPassenger*max(0, f.Passengers-1)
		c.Subtotal = max(c.Subtotal, r.Minimum)
	}
	if adj.FareCents != nil {
		c.Subtotal = *adj.FareCents
	}
	c.Discount = min(c.Subtotal, f.DiscountCents+rounded(c.Subtotal, f.DiscountPercent, 10000))
	c.Waiting = r.Waiting * max(0, adj.WaitingMinutes-r.Grace)
	c.Tolls = adj.Tolls
	taxable := c.Subtotal - c.Discount + c.Waiting
	fees := f.Surcharges
	if adj.Extra != nil {
		fees = append(slices.Clone(fees), *adj.Extra)
	}
	for _, fee := range fees {
		if strings.TrimSpace(fee.Label) == "" {
			return c, core.Invalid("Enter a surcharge description.")
		}
		c.Surcharges += fee.Amount
		if fee.Taxable {
			taxable += fee.Amount
		}
	}
	c.Tax = rounded(taxable, r.Tax, 10000)
	c.Tip = rounded(c.Subtotal-c.Discount, r.Tip, 10000)
	if adj.TipCents != nil {
		c.Tip = *adj.TipCents
	}
	c.Total = c.Subtotal - c.Discount + c.Waiting + c.Tolls + c.Surcharges + c.Tax + c.Tip
	if c.Total > 999999999 {
		return c, core.Invalid("Check the fare, distance and duration. The total is too large.")
	}
	return c, nil
}

func contains(zone Rule, p *core.Point) bool {
	if p == nil || zone.Center == nil {
		return false
	}
	const rad = math.Pi / 180
	a, b := zone.Center.Latitude*rad, p.Latitude*rad
	x, y := math.Sin((b-a)/2), math.Sin((p.Longitude-zone.Center.Longitude)*rad/2)
	meters := 12742000 * math.Asin(math.Min(1, math.Sqrt(x*x+math.Cos(a)*math.Cos(b)*y*y)))
	return meters <= float64(zone.RadiusMeters)
}

func (c Catalog) resolve(q core.FareRequest) (PriceRule, *PriceRule, *PriceRule) {
	var level PriceRule
	var coupon, group *PriceRule
	zones := map[string]Rule{}
	for _, r := range c.Rules {
		switch r.Kind {
		case "service":
			if (q.ServiceID == "" && strings.EqualFold(q.Service, r.Data.Name)) || q.ServiceID == r.ID {
				level = r
			}
		case "coupon":
			if strings.EqualFold(strings.TrimSpace(q.Coupon), r.Data.Name) {
				coupon = &r
			}
		case "zone":
			zones[r.ID] = r.Data
		}
	}
	inZones := func(d Rule) bool {
		return (d.PickupZone == "" || contains(zones[d.PickupZone], q.PickupPoint)) &&
			(d.DestinationZone == "" || contains(zones[d.DestinationZone], q.DestinationPoint))
	}
	if coupon != nil && !inZones(coupon.Data) {
		coupon = nil
	}
	// Highest priority wins, then stable name/ID ordering from the catalog.
	for _, r := range c.Rules {
		d := r.Data
		if r.Kind != "group" || d.ServiceID != level.ID || (d.AccountID != "" && d.AccountID != q.AccountID) {
			continue
		}
		if !inZones(d) {
			continue
		}
		if group == nil || d.Priority > group.Data.Priority {
			group = &r
		}
	}
	return level, group, coupon
}

func Estimate(ctx context.Context, tx *sql.Tx, q core.FareRequest) (core.Fare, error) {
	f := core.Fare{Passengers: q.Passengers, DistanceMeters: q.DistanceMeters, DurationMinutes: q.DurationMinutes, Surcharges: []core.Surcharge{}}
	catalog, err := load(ctx, tx, false)
	if err != nil {
		return f, err
	}
	level, group, coupon := catalog.resolve(q)
	d := level.Data
	if level.ID == "" {
		return f, core.Invalid("Choose an active service level.")
	}
	if d.Capacity < q.Passengers {
		return f, core.Invalid("The service cannot accommodate this many passengers.")
	}
	if !q.Destination && d.DestinationRequired {
		return f, core.Invalid("This service requires a destination.")
	}
	if d.Corporate && q.AccountID == "" {
		return f, core.Invalid("Select a corporate account for this service.")
	}
	if q.Payment == "Invoice" && !d.Corporate {
		return f, core.Invalid("Invoicing requires a corporate service and account.")
	}
	if q.CustomerID != "" {
		var ok bool
		if tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE kind='customer' AND id::text=$1 AND NOT archived AND data->>'status'='active'`, q.CustomerID).Scan(&ok) != nil {
			return f, core.Invalid("Select an active customer or book a guest.")
		}
	}
	if q.AccountID != "" {
		if tx.QueryRowContext(ctx, `SELECT data->>'name' FROM directory WHERE kind='account' AND id::text=$1 AND NOT archived AND data->>'status'='active' AND (data->'settlementMethods') ? $2`, q.AccountID, q.Payment).Scan(&f.Account) != nil {
			return f, core.Invalid("Check the corporate account and its permitted payment methods.")
		}
	}
	f.ServiceID, f.Service, f.Source = level.ID, d.Name, d.Name
	f.Rates = *d.Rates
	fees := d.Fees
	if q.Rates != nil {
		if !slices.Contains([]int{0, 1, 15, 30, 60}, q.Rates.Interval) {
			return f, core.Invalid("Choose a valid time interval.")
		}
		f.Rates, f.Source = *q.Rates, "Dispatch override"
	} else if group != nil {
		f.Rates, f.Source = *group.Data.Rates, group.Data.Name
		fees = append(fees, group.Data.Fees...)
	}
	// The effective tariff includes geographic and corporate overrides.
	// Guard all writers here, including imports and accepted requests.
	if f.Rates.Mode == "custom" {
		if f.Rates.Distance > 0 && f.DistanceMeters <= 0 {
			return f, core.Invalid("This rate requires a distance. Apply a route estimate or enter the distance in kilometres.")
		}
		if f.Rates.Duration > 0 && f.DurationMinutes <= 0 {
			return f, core.Invalid("This rate requires a duration. Apply a route estimate or enter the duration in minutes.")
		}
	}
	minute := 60*q.At.Hour() + q.At.Minute()
	for _, fee := range fees {
		if (len(fee.Days) == 0 || slices.Contains(fee.Days, int(q.At.Weekday()))) && minute >= fee.StartMinute && minute < fee.EndMinute {
			f.Surcharges = append(f.Surcharges, fee.Surcharge)
		}
	}
	f.Surcharges = append(f.Surcharges, q.Surcharges...)
	if strings.TrimSpace(q.Coupon) != "" {
		if coupon == nil {
			return f, core.Invalid("Check the coupon code and trip zones.")
		}
		code, date := coupon.Data, q.At.Format(time.DateOnly)
		if (code.ServiceID != "" && code.ServiceID != level.ID) || (code.AccountID != "" && code.AccountID != q.AccountID) || date < code.Starts || (code.Ends != "" && date > code.Ends) {
			return f, core.Invalid("This coupon does not apply to the selected trip.")
		}
		f.DiscountCents, f.DiscountPercent = code.Amount, code.Percent
	}
	f.Charges, err = Calculate(f, core.Adjustments{})
	return f, err
}
