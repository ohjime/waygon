package delivery

import (
	"context"
	"database/sql"
	"fmt"
	"github.com/ohjime/waygon/src/server/src/core"
	"net/mail"
	"strings"
)

// Store no recipient or message body in the outbox. A dispatch slot is an
// index into one settings revision. The worker rechecks all access and consent.
func (s *Service) Booking(ctx context.Context, tx *sql.Tx, ride string, created, assigned bool) error {
	if s.providers.Email == nil || (!created && !assigned) {
		return nil
	}
	cfg, err := core.Settings(ctx, tx)
	if err != nil {
		return err
	}
	a := cfg.Alerts
	if !a.EmailBooking && !a.EmailUnassigned && !a.EmailDriver && !a.EmailPassenger {
		return nil
	}
	var version int
	var unassigned, consent, driverOptIn bool
	if err = tx.QueryRowContext(ctx, `SELECT r.version,r.driver_id IS NULL,coalesce((r.booking->>'emailConsent')::boolean,false),
 coalesce((m.preferences->>'emailAlerts')::boolean,false) AND NOT coalesce(m.disabled,true)
 FROM rides r LEFT JOIN fleet_members m ON m.id=r.driver_id WHERE r.id=$1`, ride).Scan(&version, &unassigned, &consent, &driverOptIn); err != nil {
		return err
	}
	queue := func(purpose string, slot int) error {
		source := fmt.Sprintf("auto:%s:%d:%s:%d", ride, version, purpose, slot)
		if purpose == "confirmation" {
			source = fmt.Sprintf("guest:%s:%d:confirmation:email", ride, version)
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO deliveries(ride_id,version,source,channel,purpose,settings_version,recipient_slot) VALUES($1,$2,$3,'email',$4,$5,$6) ON CONFLICT(source) DO NOTHING`, ride, version, source, purpose, cfg.Version, slot)
		return err
	}
	if created && (a.EmailBooking || (a.EmailUnassigned && unassigned)) && a.DispatchEmails != "" {
		for i := range strings.Split(a.DispatchEmails, ",") {
			if err := queue("dispatch_booking", i); err != nil {
				return err
			}
		}
	}
	if created && a.EmailPassenger && consent {
		if err := queue("confirmation", 0); err != nil {
			return err
		}
	}
	if assigned && a.EmailDriver && driverOptIn {
		return queue("driver_assignment", 0)
	}
	return nil
}

// A short window prevents catch-up bursts for old rides when a provider is
// enabled later. Deduplicate each lead time across edits to the same pickup.
func (s *Service) emailReminders(ctx context.Context) {
	_, _ = s.DB.ExecContext(ctx, `WITH targets AS (
 SELECT r.id,r.version,r.pickup_at, (cfg.data->>'version')::int settings_version,
   v.purpose, v.recipient, lead.minutes::int minutes
 FROM fleet_settings cfg CROSS JOIN rides r LEFT JOIN fleet_members m ON m.id=r.driver_id
 CROSS JOIN LATERAL (VALUES
 ('passenger_reminder','passenger',cfg.data#>'{alerts,passengerEmailReminders}',coalesce((r.booking->>'emailConsent')::boolean,false)),
 ('driver_reminder',r.driver_id::text,cfg.data#>'{alerts,driverEmailReminders}',NOT m.disabled AND coalesce((m.preferences->>'emailAlerts')::boolean,false) AND coalesce((m.preferences->>'reminders')::boolean,true))) v(purpose,recipient,times,enabled)
 CROSS JOIN LATERAL jsonb_array_elements_text(v.times) lead(minutes)
 WHERE v.enabled AND r.import_data IS NULL AND NOT r.archived AND r.progress='scheduled' AND r.pickup_at>now() AND r.pickup_at<=now()+interval '24 hours')
 INSERT INTO deliveries(ride_id,version,source,channel,purpose,settings_version,reminder_at)
 SELECT id,version,'email:'||id||':'||recipient||':'||minutes::text||':'||extract(epoch FROM pickup_at)::text,
 'email',purpose,settings_version,pickup_at FROM targets
 WHERE pickup_at - minutes * interval '1 minute' BETWEEN now()-interval '90 seconds' AND now()
 ON CONFLICT(source) DO NOTHING`)
}

func scheduleMessage(ctx context.Context, tx *sql.Tx, j *job) (GuestPreview, error) {
	var m GuestPreview
	cfg, err := core.Settings(ctx, tx)
	if err != nil {
		return m, err
	}
	if cfg.Version != j.SettingsVersion || j.Channel != "email" {
		return m, core.Conflict()
	}
	var pickup, passenger, driver string
	var assigned, consent, driverOptIn, reminders bool
	err = tx.QueryRowContext(ctx, `SELECT to_char(r.pickup_at AT TIME ZONE 'America/Edmonton','YYYY-MM-DD HH24:MI'),
 coalesce(r.booking#>>'{guest,email}',''),coalesce(m.profile->>'email',''),r.driver_id IS NOT NULL,
 coalesce((r.booking->>'emailConsent')::boolean,false),coalesce((m.preferences->>'emailAlerts')::boolean,false) AND NOT coalesce(m.disabled,true),
 coalesce((m.preferences->>'reminders')::boolean,true)
 FROM rides r LEFT JOIN fleet_members m ON m.id=r.driver_id WHERE r.id=$1 AND r.version=$2 AND r.progress='scheduled' AND NOT r.archived
 AND ($3::timestamptz IS NULL OR (r.pickup_at=$3 AND r.pickup_at>now()))`, j.RideID, j.Version, j.ReminderAt).Scan(&pickup, &passenger, &driver, &assigned, &consent, &driverOptIn, &reminders)
	if err != nil {
		return m, core.WriteError(err)
	}
	switch j.Purpose {
	case "dispatch_booking":
		recipients := strings.Split(cfg.Alerts.DispatchEmails, ",")
		if j.RecipientSlot < 0 || j.RecipientSlot >= len(recipients) || !cfg.Alerts.EmailBooking && (assigned || !cfg.Alerts.EmailUnassigned) {
			return m, core.Conflict()
		}
		m.To = strings.TrimSpace(recipients[j.RecipientSlot])
		m.Subject = "New booking"
		if !assigned {
			m.Subject = "New unassigned booking"
		}
	case "driver_assignment":
		if !driverOptIn || !cfg.Alerts.EmailDriver {
			return m, core.Conflict()
		}
		m.To, m.Subject = driver, "Ride assigned"
	case "driver_reminder":
		if !driverOptIn || !reminders || j.ReminderAt == nil || len(cfg.Alerts.DriverEmailReminders) == 0 {
			return m, core.Conflict()
		}
		m.To, m.Subject = driver, "Upcoming pickup"
	case "passenger_reminder":
		if !consent || j.ReminderAt == nil || len(cfg.Alerts.PassengerEmailReminders) == 0 {
			return m, core.Conflict()
		}
		m.To, m.Subject = passenger, "Trip reminder"
	default:
		return m, core.Conflict()
	}
	address, err := mail.ParseAddress(m.To)
	if err != nil || address.Address != m.To || strings.ContainsAny(m.To, "\r\n") {
		return m, core.Conflict()
	}
	m.Body = fmt.Sprintf("%s: %s · %s · %s Edmonton time", cfg.Company, m.Subject, j.RideID, pickup)
	if footer := strings.TrimSpace(cfg.Alerts.EmailFooter); footer != "" {
		m.Body += "\n\n" + footer
	}
	return m, nil
}
