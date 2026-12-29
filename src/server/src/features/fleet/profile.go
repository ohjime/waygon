package fleet

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

type Preferences struct {
	EmailAlerts bool   `json:"emailAlerts,omitempty"`
	Navigation  string `json:"navigation" enum:"system,google,waze"`
	Reminders   bool   `json:"reminders"`
	VehicleID   string `json:"vehicleId,omitempty" maxLength:"36"`
}

type FleetVehicle struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Capacity int    `json:"capacity"`
}

type DriverProfile struct {
	core.Saved
	Company         string           `json:"company"`
	CompanyPhone    string           `json:"companyPhone"`
	Contact         Contact          `json:"contact"`
	Username        string           `json:"username"`
	Preferences     Preferences      `json:"preferences"`
	Vehicles        []FleetVehicle   `json:"vehicles" nullable:"false"`
	Permissions     core.Permissions `json:"permissions"`
	ReminderMinutes int              `json:"reminderMinutes"`
}

func (s service) profile(ctx context.Context, _ *struct{}) (*core.Response[DriverProfile], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	config, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	out := DriverProfile{Company: config.Company, CompanyPhone: config.Phone, Permissions: config.Permissions, ReminderMinutes: config.Alerts.ReminderMinutes,
		Vehicles: []FleetVehicle{}, Preferences: Preferences{Navigation: "system", Reminders: true}}
	var profile, prefs []byte
	if tx.QueryRowContext(ctx, `SELECT id,username,version,profile,preferences FROM fleet_members WHERE role='driver' AND subject=$1 AND NOT disabled`, core.Current(ctx).Subject).Scan(&out.ID, &out.Username, &out.Version, &profile, &prefs) != nil || json.Unmarshal(profile, &out.Contact) != nil || json.Unmarshal(prefs, &out.Preferences) != nil {
		return nil, core.Unavailable()
	}
	if out.Contact.Name == "" {
		out.Contact.Name = out.Username
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,concat_ws(' · ',data->>'name',data->>'make',data->>'model',data->>'plate'),data->>'capacity' FROM directory
  WHERE kind='vehicle' AND NOT archived AND data->>'status'='active' AND ($1 OR data->>'driverId'=$2) ORDER BY data->>'name'`, out.Permissions.AnyVehicle, out.ID)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var v FleetVehicle
		if rows.Scan(&v.ID, &v.Name, &v.Capacity) != nil {
			return nil, core.Unavailable()
		}
		out.Vehicles = append(out.Vehicles, v)
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

type UpdateProfile struct {
	core.Change
	FirstName   string      `json:"firstName" minLength:"1" maxLength:"120"`
	LastName    string      `json:"lastName,omitempty" maxLength:"80"`
	Phone       string      `json:"phone,omitempty" maxLength:"32"`
	Preferences Preferences `json:"preferences"`
}

func (s service) saveProfile(ctx context.Context, in *struct{ Body UpdateProfile }) (*core.Response[core.Saved], error) {
	b := in.Body
	if err := validateContact("", b.Phone); err != nil {
		return nil, err
	}
	b.FirstName = strings.TrimSpace(b.FirstName)
	if b.FirstName == "" {
		return nil, core.Invalid("Enter a first name.")
	}
	return core.Write(ctx, s.Store, "driver.profile", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		p := b.Preferences
		// Match presence's member → vehicle lock order. Recheck after acquiring
		// the member lock in case an in-flight heartbeat has just committed.
		var selected, first, last, phone string
		var locked bool
		err := tx.QueryRowContext(ctx, `SELECT coalesce(preferences->>'vehicleId',''),
		 coalesce((driver_details->>'lockProfile')::boolean,false),coalesce(nullif(profile->>'name',''),username),coalesce(profile->>'lastName',''),coalesce(profile->>'phone','') FROM fleet_members
            WHERE role='driver' AND subject=$1 AND NOT disabled AND version=$2 AND id::text=$3 FOR UPDATE`,
			core.Current(ctx).Subject, b.Version, b.ID).Scan(&selected, &locked, &first, &last, &phone)
		if err != nil {
			return out, core.WriteError(err)
		}
		if locked && (b.FirstName != first || b.LastName != last || b.Phone != phone) {
			return out, core.Invalid("Ask Dispatch to update your contact information.")
		}
		if p.EmailAlerts {
			var email string
			if tx.QueryRowContext(ctx, "SELECT coalesce(profile->>'email','') FROM fleet_members WHERE id=$1", b.ID).Scan(&email) != nil || email == "" || validateContact(email, "") != nil {
				return out, core.Invalid("Ask Dispatch to add an email address to your profile first.")
			}
		}
		if selected != p.VehicleID {
			var online bool
			if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ride_drivers WHERE id::text=$1 AND last_seen>now()-interval '45 seconds')`, b.ID).Scan(&online) != nil {
				return out, core.Unavailable()
			}
			if online {
				return out, core.Invalid("Go offline before changing vehicles.")
			}
		}
		if p.VehicleID != "" {
			settings, err := core.Settings(ctx, tx)
			if err != nil {
				return out, err
			}
			var ok bool
			if tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE kind='vehicle' AND id::text=$1 AND NOT archived AND data->>'status'='active'
     AND ($2 OR data->>'driverId'=$3) FOR SHARE`, p.VehicleID, settings.Permissions.AnyVehicle, b.ID).Scan(&ok) != nil {
				return out, core.Invalid("Choose an approved fleet vehicle.")
			}
		}
		data, _ := json.Marshal(p)
		err = tx.QueryRowContext(ctx, `UPDATE fleet_members SET version=version+1,preferences=$1,
  profile=profile||jsonb_build_object('name',$2::text,'lastName',$3::text,'phone',$4::text)
  WHERE role='driver' AND subject=$5 AND NOT disabled AND version=$6 AND id::text=$7
  RETURNING id,version`, data, b.FirstName, b.LastName, b.Phone, core.Current(ctx).Subject, b.Version, b.ID).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, core.WriteError(err)
		}
		return out, nil
	})
}
