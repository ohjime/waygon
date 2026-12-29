// Package pricing owns service levels, zone and account rates and coupons.
package pricing

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

func Prepare(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS price_rules(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK(kind IN ('service','group','zone','coupon')),
 version integer NOT NULL DEFAULT 1,
 archived boolean NOT NULL DEFAULT false,
 data jsonb NOT NULL
 );
 ALTER TABLE price_rules ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 2147483647;
 CREATE TABLE IF NOT EXISTS price_regions (
   zone_id uuid NOT NULL REFERENCES price_rules, ordinal integer NOT NULL,
   postal text NOT NULL DEFAULT '', area geometry(MultiPolygon,4326) NOT NULL,
   PRIMARY KEY(zone_id,ordinal)
 );
 CREATE INDEX IF NOT EXISTS price_region_area ON price_regions USING gist(area);
 CREATE INDEX IF NOT EXISTS price_region_code ON price_regions(postal) WHERE postal<>'';
 CREATE TABLE IF NOT EXISTS coupon_redemptions(
   coupon_id uuid NOT NULL REFERENCES price_rules, ride_id text NOT NULL REFERENCES rides,
   PRIMARY KEY(coupon_id,ride_id)
 );
 INSERT INTO coupon_redemptions(coupon_id,ride_id)
   SELECT c.id,r.id FROM rides r JOIN price_rules c ON c.kind='coupon' AND NOT c.archived AND lower(c.data->>'name')=lower(trim(r.booking->>'coupon'))
   WHERE r.fare IS NOT NULL AND NOT (r.fare ? 'couponId')
     AND NOT EXISTS (SELECT 1 FROM coupon_redemptions x WHERE x.ride_id=r.id)
   ON CONFLICT DO NOTHING;
 CREATE INDEX IF NOT EXISTS coupon_by_ride ON coupon_redemptions(ride_id);
 CREATE UNIQUE INDEX IF NOT EXISTS price_name ON price_rules(kind,lower(data->>'name')) WHERE NOT archived;`)
	if err != nil {
		return err
	}
	level := Rule{Name: "Accessible Van", DefaultPayment: "External", Capacity: 50, Rates: &core.Rates{Mode: "flat"}, RoundTrip: true}
	data, _ := json.Marshal(level)
	_, err = db.Exec(`INSERT INTO price_rules(id,kind,data) SELECT '00000000-0000-4000-8000-000000000001','service',$1 WHERE NOT EXISTS (SELECT 1 FROM price_rules WHERE kind='service') ON CONFLICT DO NOTHING`, data)
	return err
}

type TimedFee struct {
	DriverEditable bool `json:"driverEditable,omitempty"`
	core.Surcharge
	Days        []int `json:"days" nullable:"false" maxItems:"7"`
	StartMinute int   `json:"startMinute" minimum:"0" maximum:"1439"`
	EndMinute   int   `json:"endMinute" minimum:"1" maximum:"1440"`
}

// A group can be linked to many accounts and services. Legacy groups with a
// serviceId continue to use their original single-rate matching conditions.
type ZoneRate struct {
	Name            string     `json:"name" minLength:"1" maxLength:"120"`
	PickupZone      string     `json:"pickupZone,omitempty" maxLength:"36"`
	DestinationZone string     `json:"destinationZone,omitempty" maxLength:"36"`
	Rates           core.Rates `json:"rates"`
}

type Rule struct {
	DispatchOnly        bool             `json:"dispatchOnly,omitempty"`
	AccountInvoices     bool             `json:"accountInvoices,omitempty"`
	VehicleTypes        []string         `json:"vehicleTypes,omitempty" nullable:"false" maxItems:"9"`
	Requirements        []string         `json:"requirements,omitempty" nullable:"false" maxItems:"3"`
	HourlyRate          int              `json:"hourlyRate,omitempty" minimum:"0" maximum:"9999999"`
	DriverMeter         bool             `json:"driverMeter,omitempty"`
	ConfirmPassengers   bool             `json:"confirmPassengers,omitempty"`
	OnDemandOnly        bool             `json:"onDemandOnly,omitempty"`
	Inputs              []core.RideInput `json:"inputs,omitempty" nullable:"false" maxItems:"15"`
	RateGroupID         string           `json:"rateGroupId,omitempty" maxLength:"36"`
	ZoneRates           []ZoneRate       `json:"zoneRates,omitempty" nullable:"false" maxItems:"500"`
	MaxRedemptions      int              `json:"maxRedemptions,omitempty" minimum:"0" maximum:"1000000"`
	MaxPerUser          int              `json:"maxPerUser,omitempty" minimum:"0" maximum:"1000000"`
	Regions             []Region         `json:"regions,omitempty" nullable:"false" maxItems:"50"`
	CoverageZone        string           `json:"coverageZone,omitempty" maxLength:"36"`
	Name                string           `json:"name" minLength:"1" maxLength:"120"`
	Description         string           `json:"description,omitempty" maxLength:"500"`
	Rates               *core.Rates      `json:"rates,omitempty"`
	Fees                []TimedFee       `json:"fees,omitempty" nullable:"false" maxItems:"12"`
	Capacity            int              `json:"capacity,omitempty" minimum:"0" maximum:"50"`
	DefaultPayment      string           `json:"defaultPayment,omitempty" enum:"External,Cash,Invoice"`
	Corporate           bool             `json:"corporate,omitempty"`
	DestinationRequired bool             `json:"destinationRequired,omitempty"`
	RoundTrip           bool             `json:"roundTrip,omitempty"`
	AdvanceDays         int              `json:"advanceDays,omitempty" minimum:"0" maximum:"730"`
	LeadMinutes         int              `json:"leadMinutes,omitempty" minimum:"0" maximum:"43200"`
	Center              *core.Point      `json:"center,omitempty"`
	RadiusMeters        int              `json:"radiusMeters,omitempty" minimum:"0" maximum:"500000"`
	ServiceID           string           `json:"serviceId,omitempty" maxLength:"36"`
	AccountID           string           `json:"accountId,omitempty" maxLength:"36"`
	PickupZone          string           `json:"pickupZone,omitempty" maxLength:"36"`
	DestinationZone     string           `json:"destinationZone,omitempty" maxLength:"36"`
	Priority            int              `json:"priority,omitempty" minimum:"0" maximum:"999"`
	Percent             int              `json:"percent,omitempty" minimum:"0" maximum:"10000"`
	Amount              int              `json:"amount,omitempty" minimum:"0" maximum:"9999999"`
	Starts              string           `json:"starts,omitempty" maxLength:"10"`
	Ends                string           `json:"ends,omitempty" maxLength:"10"`
}
type PriceRule struct {
	Redeemed int `json:"redeemed,omitempty"`
	core.Saved
	Kind     string `json:"kind" enum:"service,group,zone,coupon"`
	Archived bool   `json:"archived"`
	Data     Rule   `json:"data"`
}
type Catalog struct {
	Rules []PriceRule `json:"rules" nullable:"false"`
}
type PriceChange struct {
	core.Change
	Kind     string `json:"kind" enum:"service,group,zone,coupon"`
	Archived bool   `json:"archived"`
	Data     Rule   `json:"data"`
}

type service struct {
	core.Store
	index *postalIndex
}

func Register(api huma.API, store core.Store) {
	s := service{store, &postalIndex{}}
	huma.Get(api, "/api/dispatch/pricing/postal", s.postal)
	huma.Put(api, "/api/dispatch/pricing/order", s.order)
	huma.Get(api, "/api/dispatch/pricing", s.list)
	huma.Put(api, "/api/dispatch/pricing", s.save)
}

func load(ctx context.Context, tx *sql.Tx, all bool) (Catalog, error) {
	out := Catalog{Rules: []PriceRule{}}
	rows, err := tx.QueryContext(ctx, `SELECT id,version,kind,archived,data,CASE WHEN $1 AND kind='coupon' THEN (SELECT count(*) FROM coupon_redemptions c WHERE c.coupon_id=price_rules.id) ELSE 0 END FROM price_rules WHERE $1 OR NOT archived ORDER BY sort_order,lower(data->>'name'),id`, all)
	if err != nil {
		return out, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var rule PriceRule
		var data []byte
		if rows.Scan(&rule.ID, &rule.Version, &rule.Kind, &rule.Archived, &data, &rule.Redeemed) != nil || json.Unmarshal(data, &rule.Data) != nil {
			return out, core.Unavailable()
		}
		out.Rules = append(out.Rules, rule)
	}
	if rows.Err() != nil {
		return out, core.Unavailable()
	}
	return out, nil
}
func (s service) list(ctx context.Context, _ *struct{}) (*core.Response[Catalog], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	out, err := load(ctx, tx, true)
	return core.Result(out), err
}

func (b PriceChange) validate(ctx context.Context, tx *sql.Tx) error {
	d := b.Data
	if d.Name == "" || (b.ID == "") != (b.Version == 0) {
		return core.Invalid("Enter a name and check the record version.")
	}
	if b.Archived {
		var blocked bool
		if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM price_rules WHERE NOT archived AND kind IN ('group','coupon','service') AND $1 IN (data->>'serviceId',data->>'pickupZone',data->>'destinationZone',data->>'coverageZone',data->>'rateGroupId'))
     OR EXISTS(SELECT 1 FROM price_rules p, jsonb_array_elements(p.data->'zoneRates') zr WHERE NOT p.archived AND p.kind='group' AND $1 IN (zr->>'pickupZone',zr->>'destinationZone'))
     OR EXISTS(SELECT 1 FROM directory WHERE NOT archived AND kind='account' AND data->>'rateGroupId'=$1)
     OR ($2='service' AND NOT EXISTS(SELECT 1 FROM price_rules WHERE kind='service' AND NOT archived AND id::text!=$1))`, b.ID, b.Kind).Scan(&blocked) != nil {
			return core.Unavailable()
		}
		if blocked {
			return core.Invalid("Keep at least one service and remove dependent account, service and rate links before deleting.")
		}
		return nil
	}
	if b.Kind != "zone" && len(d.Regions) > 0 {
		return core.Invalid("Regions belong to zones.")
	}
	if b.Kind != "coupon" && (d.MaxPerUser > 0 || d.MaxRedemptions > 0) {
		return core.Invalid("Only coupons can have redemption limits.")
	}
	if b.Kind != "service" && (d.RateGroupID != "" || d.CoverageZone != "") {
		return core.Invalid("Select coverage and a rate group on a service level.")
	}
	if b.Kind == "group" && d.ServiceID == "" {
		if b.ID != "" {
			var legacy bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM price_rules WHERE id::text=$1 AND coalesce(data->>'serviceId','')<>'')", b.ID).Scan(&legacy); err != nil {
				return core.Unavailable()
			}
			if legacy {
				return core.Invalid("Keep the service selection on an existing single rate.")
			}
		}
		return validateGroup(ctx, tx, d)
	}
	if len(d.ZoneRates) > 0 {
		return core.Invalid("Add zone rates to a rate group.")
	}
	if b.Kind == "service" || b.Kind == "group" {
		if d.Rates == nil || !slices.Contains([]int{0, 1, 15, 30, 60}, d.Rates.Interval) {
			return core.Invalid("Enter rates and a valid duration interval.")
		}
		for _, f := range d.Fees {
			if strings.TrimSpace(f.Label) == "" || f.StartMinute >= f.EndMinute || slices.ContainsFunc(f.Days, func(day int) bool { return day < 0 || day > 6 }) {
				return core.Invalid("Check the surcharge label, days and time range.")
			}
		}
	}
	switch b.Kind {
	case "service":
		if err := core.CheckInputs(d.Inputs, d.Capacity); err != nil {
			return err
		}
		if !core.AllowedOptions(d.VehicleTypes, core.VehicleTypes) || !core.AllowedOptions(d.Requirements, core.Equipment) {
			return core.Invalid("Choose available vehicle types and features.")
		}
		if d.OnDemandOnly && (d.LeadMinutes != 0 || d.AdvanceDays != 0) {
			return core.Invalid("Remove advance limits for on-demand service.")
		}
		if err := core.CheckRateGroup(ctx, tx, d.RateGroupID); err != nil {
			return err
		}
		if d.CoverageZone != "" {
			var ok bool
			if tx.QueryRowContext(ctx, "SELECT true FROM price_rules WHERE id::text=$1 AND kind='zone' AND NOT archived", d.CoverageZone).Scan(&ok) != nil {
				return core.Invalid("Choose an active coverage zone.")
			}
		}
		if d.Capacity == 0 || d.DefaultPayment == "" || (d.DefaultPayment == "Invoice" && !d.Corporate) {
			return core.Invalid("Set capacity and a default method. Invoices require a corporate service.")
		}
	case "zone":
		return d.validateZone()
	case "coupon":
		if len([]rune(d.Name)) > 60 || (d.Amount == 0) == (d.Percent == 0) {
			return core.Invalid("Use a code up to 60 characters and exactly one discount.")
		}
		for _, date := range []string{d.Starts, d.Ends} {
			if date != "" {
				if _, err := time.Parse(time.DateOnly, date); err != nil {
					return core.Invalid("Check the coupon dates.")
				}
			}
		}
		if d.Ends != "" && d.Starts > d.Ends {
			return core.Invalid("The coupon ends before it starts.")
		}
	case "group":
		if b.ID != "" {
			var linked bool
			if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM price_rules WHERE id::text=$1 AND coalesce(data->>'serviceId','')='')", b.ID).Scan(&linked); err != nil {
				return core.Unavailable()
			}
			if linked {
				return core.Invalid("Edit this rate in its group.")
			}
		}
	}
	if b.Kind == "group" || b.Kind == "coupon" {
		for _, ref := range [][2]string{{"service", d.ServiceID}, {"zone", d.PickupZone}, {"zone", d.DestinationZone}} {
			if ref[1] == "" {
				continue
			}
			var ok bool
			if tx.QueryRowContext(ctx, `SELECT true FROM price_rules WHERE NOT archived AND kind=$1 AND id::text=$2`, ref[0], ref[1]).Scan(&ok) != nil {
				return core.Invalid("Choose an active service or zone.")
			}
		}
		if d.AccountID != "" {
			var ok bool
			if tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE NOT archived AND kind='account' AND data->>'status'='active' AND id::text=$1`, d.AccountID).Scan(&ok) != nil {
				return core.Invalid("Choose an active account.")
			}
		}
	}
	return nil
}

func validateGroup(ctx context.Context, tx *sql.Tx, d Rule) error {
	if d.Rates != nil || len(d.Fees) != 0 || d.PickupZone != "" || d.DestinationZone != "" || d.AccountID != "" {
		return core.Invalid("Set pricing on the individual rates in this group.")
	}
	seen := map[[2]string]bool{}
	ids := map[string]bool{}
	for i, z := range d.ZoneRates {
		z.Name = strings.TrimSpace(z.Name)
		d.ZoneRates[i].Name = z.Name
		pair := [2]string{z.PickupZone, z.DestinationZone}
		if seen[pair] || z.Name == "" || (z.PickupZone == "" && z.DestinationZone == "") {
			return core.Invalid("Use a name, at least one zone and a unique direction for each rate.")
		}
		seen[pair] = true
		if !slices.Contains([]int{0, 1, 15, 30, 60}, z.Rates.Interval) {
			return core.Invalid("Choose a valid rate duration interval.")
		}
		for _, id := range pair {
			if id != "" {
				ids[id] = true
			}
		}
	}
	if len(ids) == 0 {
		return nil
	}
	keys := make([]string, 0, len(ids))
	for id := range ids {
		keys = append(keys, id)
	}
	var count int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM price_rules WHERE kind='zone' AND NOT archived AND id::text=ANY($1::text[])", keys).Scan(&count); err != nil {
		return core.Unavailable()
	}
	if count != len(keys) {
		return core.Invalid("Choose active start and end zones.")
	}
	return nil
}

func (s service) save(ctx context.Context, in *struct{ Body PriceChange }) (*core.Response[core.Saved], error) {
	b := in.Body
	b.Data.Name = strings.TrimSpace(b.Data.Name)
	if b.Kind == "coupon" {
		b.Data.Name = strings.ToUpper(b.Data.Name)
	}
	return core.Write(ctx, s.Store, "pricing."+b.Kind, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(7170011)`); err != nil {
			return out, core.Unavailable()
		}
		// Archiving changes availability only. Keep the stored definition so
		// restore cannot switch groups, erase limits or discard a zone boundary.
		if b.Archived && b.ID != "" {
			var current []byte
			if err := tx.QueryRowContext(ctx, "SELECT data FROM price_rules WHERE id::text=$1 AND kind=$2 AND version=$3 AND NOT archived FOR UPDATE", b.ID, b.Kind, b.Version).Scan(&current); err != nil {
				return out, core.WriteError(err)
			}
			b.Data = Rule{}
			if json.Unmarshal(current, &b.Data) != nil {
				return out, core.Unavailable()
			}
		}
		if err := b.validate(ctx, tx); err != nil {
			return out, err
		}
		data, _ := json.Marshal(b.Data)
		var row *sql.Row
		if b.ID == "" {
			if b.Archived {
				return out, core.Invalid("Select a rule first.")
			}
			row = tx.QueryRowContext(ctx, `INSERT INTO price_rules(kind,data) VALUES($1,$2) RETURNING id,version`, b.Kind, data)
		} else {
			row = tx.QueryRowContext(ctx, `UPDATE price_rules SET version=version+1,archived=$1,data=$2 WHERE kind=$3 AND id::text=$4 AND version=$5 RETURNING id,version`, b.Archived, data, b.Kind, b.ID, b.Version)
		}
		if err := row.Scan(&out.ID, &out.Version); err != nil {
			return out, core.WriteError(err)
		}
		if b.Kind == "zone" && !b.Archived {
			if err := s.saveRegions(ctx, tx, out.ID, b.Data.Regions); err != nil {
				return out, err
			}
		}
		return out, nil
	})
}
