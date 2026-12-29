package fleet

import (
	"context"
	"database/sql"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

// A driver can be assigned several vehicles but selects only one for work.
// A vehicle has one assigned driver. Shared fleet access remains a separate
// policy. Membership edits never send a customer's contact data back.
type VehicleLink struct {
	ID       string `json:"id" minLength:"1" maxLength:"36"`
	Version  int    `json:"version" minimum:"1" maximum:"2147483646"`
	Assigned bool   `json:"assigned"`
}
type VehicleSelection struct {
	VehicleID string        `json:"vehicleId" maxLength:"36"`
	Changes   []VehicleLink `json:"changes" maxItems:"100" nullable:"false"`
}

func vehicleBusy() error {
	return huma.Error409Conflict("Take the driver offline before changing an in-use vehicle.")
}

func (a VehicleSelection) apply(ctx context.Context, tx *sql.Tx, driver string, disabled bool) error {
	seen := make(map[string]bool)
	for _, c := range a.Changes {
		if seen[c.ID] || c.Assigned && disabled {
			return core.Invalid("Choose each vehicle once and assign only active drivers.")
		}
		seen[c.ID] = true
		var id string
		err := tx.QueryRowContext(ctx, `UPDATE directory SET version=version+1,changed_at=clock_timestamp(),
    data=CASE WHEN $4 THEN data||jsonb_build_object('driverId',$3::text) ELSE data-'driverId' END
   WHERE kind='vehicle' AND NOT archived AND id::text=$1 AND version=$2
    AND CASE WHEN $4 THEN data->>'status'='active' AND coalesce(data->>'driverId','')=''
             ELSE data->>'driverId'=$3 END RETURNING id`, c.ID, c.Version, driver, c.Assigned).Scan(&id)
		if err != nil {
			return core.WriteError(err)
		}
		var busy bool
		if tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT FROM ride_drivers WHERE vehicle_id=$1 AND last_seen>now()-interval '45 seconds' AND (id<>$2 OR NOT $3))`, id, driver, c.Assigned).Scan(&busy) != nil {
			return core.Unavailable()
		}
		if busy {
			return vehicleBusy()
		}
	}
	if a.VehicleID != "" {
		// A driver may be using a shared vehicle while Dispatch links
		// another unit. Keep that selection when fleet policy allows it.
		var owned, current bool
		err := tx.QueryRowContext(ctx, `SELECT coalesce(v.data->>'driverId'=$2,false),
		 coalesce(m.preferences->>'vehicleId'=$1,false)
		 FROM directory v CROSS JOIN fleet_members m
		 WHERE v.kind='vehicle' AND v.id::text=$1 AND NOT v.archived
		 AND v.data->>'status'='active' AND m.id::text=$2 FOR UPDATE OF v`, a.VehicleID, driver).Scan(&owned, &current)
		if err != nil {
			if err != sql.ErrNoRows {
				return core.Unavailable()
			}
			return core.Invalid("Select an active vehicle assigned to this driver.")
		}
		if !owned {
			cfg, err := core.Settings(ctx, tx)
			if err != nil {
				return err
			}
			if !current || !cfg.Permissions.AnyVehicle {
				return core.Invalid("Select an active vehicle assigned to this driver.")
			}
		}
	}
	return selectVehicle(ctx, tx, driver, a.VehicleID, false)
}

// Match the heartbeat's member → vehicle → presence lock order. A first
// assignment can fill an empty shift, but cannot swap a vehicle mid-shift.
func selectVehicle(ctx context.Context, tx *sql.Tx, driver, vehicle string, bump bool) error {
	var busy bool
	if tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT FROM ride_drivers WHERE last_seen>now()-interval '45 seconds'
   AND ((id=$1 AND vehicle_id IS NOT NULL AND vehicle_id::text<>$2) OR (id<>$1 AND vehicle_id::text=$2)))`, driver, vehicle).Scan(&busy) != nil {
		return core.Unavailable()
	}
	if busy {
		return vehicleBusy()
	}
	if _, err := tx.ExecContext(ctx, `UPDATE fleet_members SET version=version+CASE WHEN $3 THEN 1 ELSE 0 END,
  preferences=CASE WHEN $2='' THEN preferences-'vehicleId' ELSE preferences||jsonb_build_object('vehicleId',$2::text) END
  WHERE id=$1 AND role='driver' AND coalesce(preferences->>'vehicleId','')<>$2`, driver, vehicle, bump); err != nil {
		return core.WriteError(err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE ride_drivers SET vehicle_id=CASE WHEN last_seen>now()-interval '45 seconds' THEN nullif($2,'')::uuid END
    WHERE id=$1`, driver, vehicle); err != nil {
		return core.WriteError(err)
	}
	return nil
}

// Serialize edits from either side of the relationship. Read the prior
// owner without taking the vehicle lock until the members are locked.
func (b DirectoryChange) lockVehicleOwners(ctx context.Context, tx *sql.Tx) (string, error) {
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(7170010)"); err != nil {
		return "", core.Unavailable()
	}
	var old string
	if b.ID != "" {
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(data->>'driverId','') FROM directory WHERE kind='vehicle' AND id::text=$1 AND version=$2`, b.ID, b.Version).Scan(&old); err != nil {
			return "", core.WriteError(err)
		}
	}
	if _, err := tx.ExecContext(ctx, `SELECT id FROM fleet_members WHERE role='driver' AND (id::text IN ($1,$2) OR ($3<>'' AND preferences->>'vehicleId'=$3)) ORDER BY id FOR UPDATE`, old, b.Data.DriverID, b.ID); err != nil {
		return "", core.Unavailable()
	}
	return old, nil
}

func (b DirectoryChange) syncVehicle(ctx context.Context, tx *sql.Tx, old, id string) error {
	active := !b.Archived && b.Data.Status == "active"
	owner := b.Data.DriverID
	if b.ID != "" {
		var busy bool
		if tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT FROM ride_drivers WHERE vehicle_id=$1 AND last_seen>now()-interval '45 seconds')`, id).Scan(&busy) != nil {
			return core.Unavailable()
		}
		// An in-use vehicle can still receive information corrections.
		// Prevent changes that would revoke or transfer the active link.
		if busy && (!active || old != owner) {
			return vehicleBusy()
		}
		if !active || old != owner {
			if _, err := tx.ExecContext(ctx, `UPDATE fleet_members SET preferences=preferences-'vehicleId',version=version+1
     WHERE role='driver' AND preferences->>'vehicleId'=$1 AND (NOT $2 OR id::text=$3)`, id, active, old); err != nil {
				return core.Unavailable()
			}
			if _, err := tx.ExecContext(ctx, `UPDATE ride_drivers SET vehicle_id=NULL WHERE vehicle_id=$1`, id); err != nil {
				return core.Unavailable()
			}
		}
	}
	if active && owner != "" {
		var empty bool
		if tx.QueryRowContext(ctx, "SELECT coalesce(preferences->>'vehicleId','')='' FROM fleet_members WHERE id=$1", owner).Scan(&empty) != nil {
			return core.Unavailable()
		}
		if empty {
			return selectVehicle(ctx, tx, owner, id, true)
		}
	}
	return nil
}

type MembershipChange struct {
	core.Request
	AccountID       string `json:"accountId" minLength:"1" maxLength:"36"`
	AccountVersion  int    `json:"accountVersion" minimum:"1" maximum:"2147483646"`
	CustomerID      string `json:"customerId" minLength:"1" maxLength:"36"`
	CustomerVersion int    `json:"customerVersion" minimum:"1" maximum:"2147483646"`
	Remove          bool   `json:"remove"`
}

func (s service) membership(ctx context.Context, in *struct{ Body MembershipChange }) (*core.Response[core.Saved], error) {
	b := in.Body
	return core.WriteIf(ctx, s.Store, "account.membership", b.RequestID, b, func(tx *sql.Tx) error { return core.DispatchWrite(ctx, tx) }, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		var ok bool
		if err := tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE kind='account' AND id::text=$1 AND version=$2 AND NOT archived AND ($3 OR data->>'status'='active') FOR SHARE`, b.AccountID, b.AccountVersion, b.Remove).Scan(&ok); err != nil {
			return saved, core.WriteError(err)
		}
		err := tx.QueryRowContext(ctx, `UPDATE directory SET version=version+1,changed_at=clock_timestamp(),
     data=CASE WHEN $4 THEN data-'accountId' ELSE data||jsonb_build_object('accountId',$3::text) END
    WHERE kind='customer' AND id::text=$1 AND version=$2 AND NOT archived
    AND CASE WHEN $4 THEN data->>'accountId'=$3 ELSE coalesce(data->>'accountId','')='' AND data->>'status'='active' END
    RETURNING id,version`, b.CustomerID, b.CustomerVersion, b.AccountID, b.Remove).Scan(&saved.ID, &saved.Version)
		if err != nil {
			return saved, core.WriteError(err)
		}
		return saved, nil
	})
}
