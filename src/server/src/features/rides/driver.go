package rides

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

const isOnline = `COALESCE(last_seen>now()-interval '45 seconds',false)`
const driverVisible = `r.import_data->>'dispatchOnly' IS DISTINCT FROM 'true'`

// Reuse exactly the same rules for preview and the atomic claim. When
// configured, a radius needs both a recent location and a pinned pickup.
const eligible = driverVisible + ` AND r.driver_id IS NULL AND r.progress='scheduled'
 AND ($2::int=0 OR r.pickup_at<=now()+$2*interval '1 hour')
 AND EXISTS(SELECT 1 FROM ride_drivers d LEFT JOIN directory v ON d.vehicle_id=v.id
 WHERE d.id=$1 AND (v.id IS NULL OR (r.booking->>'passengers')::int<=(v.data->>'capacity')::int)
 AND (NOT coalesce(r.fare ? 'vehicleTypes',false) OR (r.fare->'vehicleTypes') ? (v.data->>'vehicleType'))
 AND (NOT coalesce(r.fare ? 'requirements',false) OR (v.data->'features') @> (r.fare->'requirements'))
 AND ($3::int=0 OR ((d.position->>'sampledAt')::timestamptz>=now()-interval '2 minutes'
 AND ST_DWithin(
 ST_SetSRID(ST_MakePoint((d.position->>'longitude')::float8,(d.position->>'latitude')::float8),4326)::geography,
 ST_SetSRID(ST_MakePoint((r.booking#>>'{pickupPoint,longitude}')::float8,(r.booking#>>'{pickupPoint,latitude}')::float8),4326)::geography,
 $3*1000))))`

type Presence struct {
	RememberLocation bool      `json:"rememberLocation,omitempty" doc:"Keep this shared sample for the dispatch map when live location ends."`
	Start            bool      `json:"start,omitempty"`
	ExpectedDriverID string    `json:"expectedDriverId,omitempty" maxLength:"36"`
	PresenceVersion  int64     `json:"presenceVersion" minimum:"0"`
	ClearLocation    bool      `json:"clearLocation,omitempty"`
	Online           bool      `json:"online"`
	Location         *Location `json:"location,omitempty"`
	Receipts         []string  `json:"receipts,omitempty" nullable:"false" maxItems:"100"`
}

type DriverSession struct {
	PresenceVersion int64  `json:"presenceVersion"`
	DriverID        string `json:"driverId"`
}

// Absence of a foreground heartbeat makes a driver unavailable even when
// the app was killed or lost connectivity without sending an offline request.
func (s *service) presence(ctx context.Context, in *struct{ Body Presence }) (*response[DriverSession], error) {
	actor, p := current(ctx), in.Body
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	var member, vehicle string
	err = tx.QueryRowContext(ctx, `SELECT id,coalesce(preferences->>'vehicleId','') FROM fleet_members WHERE subject=$1 AND role='driver' AND NOT disabled FOR SHARE`, actor.Subject).Scan(&member, &vehicle)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, huma.Error403Forbidden("The driver account is unavailable.")
	}
	// A database interruption is not a revoked identity. Reject the request
	// and let the app reconnect without prompting for new credentials.
	if err != nil {
		return nil, unavailable()
	}
	if p.Online {
		config, err := core.Settings(ctx, tx)
		if err != nil {
			return nil, err
		}
		if vehicle == "" && config.Permissions.RequireVehicle {
			return nil, invalid("Choose a fleet vehicle in your profile first.")
		}
		if vehicle != "" {
			var ok bool
			if tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE id::text=$1 AND kind='vehicle' AND NOT archived AND data->>'status'='active' AND ($2 OR data->>'driverId'=$3) FOR UPDATE`, vehicle, config.Permissions.AnyVehicle, member).Scan(&ok) != nil {
				return nil, invalid("Choose an approved vehicle in your profile.")
			}
			var busy bool
			if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM ride_drivers WHERE vehicle_id=$1 AND id<>$2 AND `+isOnline+`)`, vehicle, member).Scan(&busy) != nil {
				return nil, unavailable()
			}
			if busy {
				return nil, invalid("Another driver is using this vehicle.")
			}
		}
	} else {
		vehicle = ""
	}
	// An imported driver can have trip history before their first sign-in.
	// Bind only the verified member's own pending row, never replace a subject.
	inserted, err := tx.ExecContext(ctx, `INSERT INTO ride_drivers(subject,name,id) VALUES($1,$2,$3)
 ON CONFLICT(id) DO UPDATE SET subject=EXCLUDED.subject WHERE ride_drivers.subject IS NULL`, actor.Subject, actor.Name, member)
	if err != nil {
		return nil, unavailable()
	}
	created, _ := inserted.RowsAffected()
	var id, name string
	var online, forced bool
	var previous []byte
	var version int64
	if tx.QueryRowContext(ctx, `SELECT id,name,`+isOnline+`,position,presence_version,forced_offline FROM ride_drivers WHERE subject=$1 FOR UPDATE`, actor.Subject).Scan(&id, &name, &online, &previous, &version, &forced) != nil {
		return nil, unavailable()
	}
	if p.ExpectedDriverID != "" && p.ExpectedDriverID != id {
		return nil, huma.Error403Forbidden("The driver account changed.")
	}
	// Compare-and-set prevents an older request from reviving a stopped shift.
	if p.PresenceVersion != version {
		return nil, huma.Error409Conflict("The driver session changed. Refresh the shift.")
	}
	if forced && p.Online && !p.Start {
		return nil, huma.Error409Conflict("Dispatch ended your shift. Go online to start a new one.")
	}
	var fix, remember []byte
	if p.Online && !p.ClearLocation {
		var last Location
		if online && json.Unmarshal(previous, &last) == nil && time.Since(last.SampledAt) <= 2*time.Minute {
			fix = previous
		}
		// An old optional GPS sample must never reject a valid heartbeat or receipt.
		if point := p.Location; point != nil && point.SampledAt.After(last.SampledAt) {
			if age := time.Since(point.SampledAt); age <= 2*time.Minute && age >= -30*time.Second {
				fix, _ = json.Marshal(point)
				if p.RememberLocation {
					remember = fix
				}
			}
		}
	}
	if _, err = tx.ExecContext(ctx, `UPDATE ride_drivers SET name=$2,last_seen=CASE WHEN $3 THEN clock_timestamp() END, presence_version=presence_version+1,
 position=$4,last_position=CASE WHEN $6::jsonb IS NOT NULL AND (last_position IS NULL OR (last_position->>'sampledAt')::timestamptz < ($6::jsonb->>'sampledAt')::timestamptz) THEN $6::jsonb ELSE last_position END,vehicle_id=NULLIF($5,'')::uuid,forced_offline=forced_offline AND NOT $3 WHERE id=$1`, id, actor.Name, p.Online, fix, vehicle, remember); err != nil {
		return nil, unavailable()
	}
	updated := created == 1 || online != p.Online || name != actor.Name || !sameLocation(previous, fix)
	if len(p.Receipts) > 0 {
		saved, err := tx.ExecContext(ctx, `INSERT INTO ride_receipts(notice_id)
   SELECT id FROM ride_notices WHERE driver_id=$1 AND id::text=ANY($2::text[])
   ON CONFLICT DO NOTHING`, id, p.Receipts)
		if err != nil {
			return nil, unavailable()
		}
		n, _ := saved.RowsAffected()
		updated = updated || n > 0
	}
	if tx.Commit() != nil {
		s.changes.publish()
		return nil, unavailable()
	}
	if updated {
		s.changes.publish()
	}
	return result(DriverSession{DriverID: id, PresenceVersion: version + 1}), nil
}

// PostgreSQL normalizes jsonb key order and whitespace.
func sameLocation(a, b []byte) bool {
	if bytes.Equal(a, b) {
		return true
	}
	var x, y Location
	return json.Unmarshal(a, &x) == nil && json.Unmarshal(b, &y) == nil && x.Latitude == y.Latitude && x.Longitude == y.Longitude && x.SampledAt.Equal(y.SampledAt)
}

func (s *service) work(ctx context.Context, _ *struct{}) (*response[Work], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	settings, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	out := Work{Permissions: settings.Permissions, Mine: []MyRide{}, Available: []Job{}, Notices: []Notice{}}
	err = tx.QueryRowContext(ctx, `SELECT id,`+isOnline+`,presence_version,forced_offline FROM ride_drivers WHERE subject=$1`, current(ctx).Subject).Scan(&out.DriverID, &out.Online, &out.PresenceVersion, &out.ForcedOffline)
	if errors.Is(err, sql.ErrNoRows) {
		return result(out), nil
	}
	if err != nil {
		return nil, unavailable()
	}

	// Never issue a SELECT * projection over a driver boundary. The driver
	// receives actionable assigned rides and a smaller, separate open-job shape.
	if out.Online {
		if settings.Permissions.ViewCommission {
			settings.Billing.Commission, err = core.DriverCommission(ctx, tx, out.DriverID, settings.Billing.Commission)
			if err != nil {
				return nil, err
			}
		}
		mine, err := tx.QueryContext(ctx, `SELECT id,version,pickup_at,progress,billing,
   booking->>'pickup',booking->>'service',booking->>'passengers',
   concat_ws(' ',booking#>>'{guest,firstName}',booking#>>'{guest,lastName}'),
   COALESCE(booking#>>'{guest,phone}',''),COALESCE(booking#>>'{guest,extension}',''),
   COALESCE(booking->>'destination',''),COALESCE(booking->>'customerNotes',''),
   COALESCE(booking->>'driverNotes',''),booking->>'payment',coalesce(booking->>'pickupPlaceId',''),coalesce(booking->>'destinationPlaceId',''),booking->'pickupPoint',booking->'destinationPoint',booking->'stops',stops_done,(review_fare OR fare IS NULL OR fare ? 'pendingEstimate'),
   (SELECT max(occurred_at) FROM ride_events WHERE ride_id=r.id AND action='arrived'),
   (SELECT max(occurred_at) FROM ride_events WHERE ride_id=r.id AND action='in_progress'),
   coalesce(booking->>'distanceMeters','0'),coalesce(booking->>'durationMinutes','0'),CASE WHEN $2 AND NOT (fare ? 'pendingEstimate') THEN fare->'charges' END,coalesce(fare->>'driverMeter','false'),coalesce(fare->>'confirmPassengers','false'),CASE WHEN $2 AND NOT (fare ? 'pendingEstimate') AND fare ? 'editableFees' THEN fare END,
   (SELECT count(*) FROM ride_messages WHERE ride_id=r.id AND driver_id=$1 AND NOT from_driver)
   FROM rides r WHERE driver_id=$1 AND billing='open' AND `+driverVisible+`
   ORDER BY pickup_at,id`, out.DriverID, settings.Permissions.ViewPricing)
		if err != nil {
			return nil, unavailable()
		}
		defer mine.Close()
		for mine.Next() {
			var m MyRide
			var pickup, drop, stops, charges, terms []byte
			if mine.Scan(&m.ID, &m.Version, &m.PickupAt, &m.Progress, &m.Billing, &m.Pickup, &m.Service, &m.Passengers,
				&m.Passenger, &m.Phone, &m.Extension, &m.Destination, &m.CustomerNotes, &m.DriverNotes, &m.Payment, &m.PickupPlaceID, &m.DestinationPlaceID, &pickup, &drop, &stops, &m.StopsDone, &m.ReviewFare, &m.ArrivedAt, &m.StartedAt, &m.DistanceMeters, &m.DurationMinutes, &charges, &m.DriverMeter, &m.ConfirmPassengers, &terms, &m.Messages) != nil {
				return nil, unavailable()
			}
			m.Payment = billingMethod(m.Payment)
			if len(terms) > 0 && settings.Permissions.AddSurcharges {
				var f core.Fare
				if json.Unmarshal(terms, &f) != nil {
					return nil, unavailable()
				}
				for _, i := range f.EditableFees {
					if i >= 0 && i < len(f.Surcharges) {
						fee := f.Surcharges[i]
						m.EditableFees = append(m.EditableFees, EditableFee{Index: i, Label: fee.Label, Amount: fee.Amount})
					}
				}
			}
			if len(pickup) > 0 && json.Unmarshal(pickup, &m.PickupPoint) != nil || len(drop) > 0 && json.Unmarshal(drop, &m.DestinationPoint) != nil || len(stops) > 0 && json.Unmarshal(stops, &m.Stops) != nil || len(charges) > 0 && json.Unmarshal(charges, &m.Charges) != nil {
				return nil, unavailable()
			}
			if m.Charges != nil && settings.Permissions.ViewCommission {
				m.Commission = settings.Billing.Commission.Estimate(*m.Charges)
			}
			m.PickupAt = m.PickupAt.In(fleetTime)
			out.Mine = append(out.Mine, m)
		}
		if mine.Err() != nil {
			return nil, unavailable()
		}
		hints := destinationHints{}
		var points placePointQuery
		for i := range out.Mine {
			m := &out.Mine[i]
			hints.add(m.ID, m.Destination, m.DestinationPlaceID, m.DestinationPoint, &m.ImportedDestinationHint)
			if m.Progress != "completed" && m.Progress != "canceled" {
				points.add(m.ID, linkedPlaces(m.PickupPlaceID, m.Stops, m.Destination, m.DestinationPlaceID), &m.GooglePlacePoints)
			}
		}
		if points.read(ctx, tx) != nil || hints.resolve(ctx, tx) != nil {
			return nil, unavailable()
		}
		p := out.Permissions
		jobs, err := tx.QueryContext(ctx, `SELECT id,version,pickup_at,booking->>'pickup',booking->>'service',booking->>'passengers',
 CASE WHEN $4 THEN coalesce(booking->>'destination','') ELSE '' END
 FROM rides r WHERE $5 AND `+eligible+` ORDER BY pickup_at,id`, out.DriverID, p.WindowHours, p.RadiusKm, p.ViewDestination, p.ViewJobs)
		if err != nil {
			return nil, unavailable()
		}
		defer jobs.Close()
		for jobs.Next() {
			var j Job
			if jobs.Scan(&j.ID, &j.Version, &j.PickupAt, &j.Pickup, &j.Service, &j.Passengers, &j.Destination) != nil {
				return nil, unavailable()
			}
			j.PickupAt = j.PickupAt.In(fleetTime)
			out.Available = append(out.Available, j)
		}
		if jobs.Err() != nil {
			return nil, unavailable()
		}
	}
	notices, err := tx.QueryContext(ctx, `SELECT n.id,n.ride_id,n.kind,n.created_at FROM ride_notices n
  WHERE n.driver_id=$1 AND NOT EXISTS (SELECT 1 FROM ride_receipts a WHERE a.notice_id=n.id)
  ORDER BY n.created_at LIMIT 100`, out.DriverID)
	if err != nil {
		return nil, unavailable()
	}
	defer notices.Close()
	for notices.Next() {
		var n Notice
		if notices.Scan(&n.ID, &n.RideID, &n.Kind, &n.CreatedAt) != nil {
			return nil, unavailable()
		}
		out.Notices = append(out.Notices, n)
	}
	if notices.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}
