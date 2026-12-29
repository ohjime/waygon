// Package fleet owns the fleet policy, staff access and commercial directory.
package fleet

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"net/mail"
	"regexp"
	"slices"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

//go:embed schema.sql
var schemaSQL string

func Prepare(db *sql.DB) error {
	if _, err := db.Exec(schemaSQL); err != nil {
		return err
	}
	initial, err := json.Marshal(core.Defaults())
	if err != nil {
		return err
	}
	_, err = db.Exec(`INSERT INTO fleet_settings(data) VALUES ($1) ON CONFLICT DO NOTHING`, initial)
	return err
}

type revokeSessions func(context.Context, *sql.Tx, string, bool) error
type service struct {
	core.Store
	revoke revokeSessions
}

func Register(api huma.API, store core.Store, revoke revokeSessions) {
	s := service{store, revoke}
	const web = "/api/dispatch"
	huma.Get(api, web+"/settings", s.settings)
	huma.Get(api, web+"/branding", s.branding)
	huma.Put(api, web+"/settings", s.saveSettings)
	huma.Get(api, web+"/directory", s.directory)
	huma.Put(api, web+"/directory", s.saveEntry)
	huma.Put(api, web+"/directory/membership", s.membership)
	huma.Get(api, web+"/drivers/{id}", s.driverRecord)
	huma.Get(api, web+"/drivers/{id}/photo", s.driverPhoto, photoOperation)
	huma.Get(api, web+"/drivers/{id}/ratings", s.ratings)
	huma.Get(api, web+"/drivers/{id}/history", s.driverHistory)
	huma.Get(api, web+"/members", s.members)
	huma.Put(api, web+"/members", s.saveMember)
	huma.Post(api, web+"/members/offline", s.offline)
	huma.Get(api, "/api/driver/profile", s.profile)
	huma.Put(api, "/api/driver/profile", s.saveProfile)
}

func (s service) settings(ctx context.Context, _ *struct{}) (*core.Response[core.FleetSettings], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	out, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	admin, err := core.Administrator(ctx, tx, false)
	out.DispatchOnly = !admin
	if !admin {
		out.Bank = nil
		out.Alerts.DispatchEmails = ""
	}
	return core.Result(out), err
}

var phone = regexp.MustCompile(`^\+?[0-9(). -]+$`)
var digits = regexp.MustCompile(`[0-9]`)

func validateContact(email, number string) error {
	if email != "" {
		a, err := mail.ParseAddress(email)
		if err != nil || a.Address != email {
			return core.Invalid("Enter a valid email address.")
		}
	}
	if number != "" {
		n := len(digits.FindAllString(number, -1))
		if !phone.MatchString(number) || n < 7 || n > 15 {
			return core.Invalid("Use a phone number with 7 to 15 digits.")
		}
	}
	return nil
}

func normalizeAlerts(a *core.Alerts) error {
	if strings.ContainsAny(a.ReceiptLabel+a.DispatchEmails, "\r\n") {
		return core.Invalid("Use one line for the receipt title and dispatch addresses.")
	}
	var recipients []string
	if strings.TrimSpace(a.DispatchEmails) != "" {
		for _, raw := range strings.Split(a.DispatchEmails, ",") {
			address := strings.TrimSpace(raw)
			if address == "" || len(address) > 254 || validateContact(address, "") != nil {
				return core.Invalid("Separate valid dispatch email addresses with commas.")
			}
			if slices.ContainsFunc(recipients, func(v string) bool { return strings.EqualFold(v, address) }) {
				continue
			}
			recipients = append(recipients, address)
		}
	}
	if len(recipients) > 10 {
		return core.Invalid("Use up to ten dispatch recipients.")
	}
	if (a.EmailBooking || a.EmailUnassigned) && len(recipients) == 0 {
		return core.Invalid("Add dispatch recipients first.")
	}
	if a.EmailPassenger && strings.TrimSpace(a.Confirmation) == "" {
		return core.Invalid("Enter a passenger confirmation template.")
	}
	a.DispatchEmails = strings.Join(recipients, ", ")
	for _, schedule := range [][]int{a.PassengerEmailReminders, a.DriverEmailReminders} {
		for i, t := range schedule {
			if !slices.Contains([]int{30, 120, 480, 1440}, t) || slices.Contains(schedule[:i], t) {
				return core.Invalid("Select distinct reminder times from the available options.")
			}
		}
	}
	return nil
}

type UpdateSettings struct {
	core.Request
	Settings core.FleetSettings `json:"settings"`
	Branding *Branding          `json:"branding,omitempty"`
}

func (s service) saveSettings(ctx context.Context, in *struct{ Body UpdateSettings }) (*core.Response[core.Saved], error) {
	v := in.Body.Settings
	v.DispatchOnly = false
	v.Company = strings.TrimSpace(v.Company)
	v.LegalName = strings.TrimSpace(v.LegalName)
	if v.ReportZone == "" {
		v.ReportZone = "America/Edmonton"
	}
	if !slices.Contains([]string{"America/Vancouver", "America/Edmonton", "America/Regina", "America/Winnipeg", "America/Toronto", "America/Halifax", "America/St_Johns", "UTC"}, v.ReportZone) {
		return nil, core.Invalid("Choose a supported time zone for reports.")
	}
	if v.Company == "" || v.CloseMinute <= v.OpenMinute {
		return nil, core.Invalid("Enter a company name and a closing time after opening.")
	}
	if err := validateContact(v.Email, v.Phone); err != nil {
		return nil, err
	}
	if err := normalizeAlerts(&v.Alerts); err != nil {
		return nil, err
	}
	if v.Bank != nil {
		v.Bank.Institution = strings.TrimSpace(v.Bank.Institution)
		if len(digits.FindAllString(v.Bank.Institution, -1)) > 4 {
			return nil, core.Invalid("Use an institution name without account or routing numbers.")
		}
		if err := validateContact(v.Bank.Contact, ""); err != nil {
			return nil, err
		}
	}
	for _, l := range []core.Limits{v.Billing.Subtotal, v.Billing.Tolls, v.Billing.Surcharges, v.Billing.DistanceKm} {
		if l.Low != nil && l.High != nil && *l.Low >= *l.High {
			return nil, core.Invalid("Review limits must be in increasing order.")
		}
	}
	for _, m := range v.Billing.ReviewMethods {
		if !slices.Contains([]string{"Cash", "External", "Invoice"}, m) {
			return nil, core.Invalid("Unknown payment method.")
		}
	}
	if v.Permissions.AcceptJobs && !v.Permissions.ViewJobs {
		return nil, core.Invalid("Drivers must see available jobs to accept them.")
	}
	if !v.Permissions.ViewPricing && (v.Permissions.EditPricing || v.Permissions.ViewCommission) {
		return nil, core.Invalid("Allow pricing visibility first.")
	}
	return core.WriteIf(ctx, s.Store, "settings", in.Body.RequestID, in.Body, core.AdminWrite(ctx), func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		v.Version++
		var brand []byte
		if in.Body.Branding != nil {
			var err error
			if brand, err = in.Body.Branding.normalized(); err != nil {
				return saved, err
			}
			v.BrandVersion = v.Version
		} else if err := tx.QueryRowContext(ctx, "SELECT coalesce((data->>'brandVersion')::int,0) FROM fleet_settings WHERE singleton").Scan(&v.BrandVersion); err != nil {
			return saved, core.Unavailable()
		}
		data, _ := json.Marshal(v)
		err := tx.QueryRowContext(ctx, `UPDATE fleet_settings SET data=$1,branding=coalesce($3::jsonb,branding) WHERE singleton AND (data->>'version')::int=$2 RETURNING 'settings',(data->>'version')::int`, data, v.Version-1, brand).Scan(&saved.ID, &saved.Version)
		if err != nil {
			return saved, core.WriteError(err)
		}
		// Re-evaluate the vehicle rule on existing shifts as well as new ones.
		if v.Permissions.RequireVehicle || !v.Permissions.AnyVehicle {
			_, err = tx.ExecContext(ctx, `UPDATE ride_drivers d SET last_seen=NULL,position=NULL,forced_offline=true,presence_version=presence_version+1
    WHERE last_seen IS NOT NULL AND (($1 AND vehicle_id IS NULL) OR (vehicle_id IS NOT NULL AND NOT $2 AND NOT EXISTS
     (SELECT 1 FROM directory WHERE id=d.vehicle_id AND data->>'driverId'=d.id::text)))`, v.Permissions.RequireVehicle, v.Permissions.AnyVehicle)
			if err != nil {
				return saved, core.Unavailable()
			}
		}
		return saved, nil
	})
}
