package delivery

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// A single worker per API process suffices for the small fleet. A lease is
// committed before calling a provider. No SQL connection is held during I/O.
func (s *Service) Run(ctx context.Context) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	reminders := time.NewTicker(30 * time.Second)
	defer reminders.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-reminders.C:
			s.QueueReminders(ctx)
		case <-ticker.C:
			for range 10 {
				if !s.ProcessOne(ctx) {
					break
				}
			}
		}
	}
}

type job struct {
	NotifyGuest
	ID, DeviceID, RideID, Source string
	Attempts                     int
	Fingerprint                  []byte
	ReminderAt                   *time.Time
	RecipientSlot                int
}

// ProcessOne claims and attempts one due outbox entry.
func (s *Service) ProcessOne(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	var j job
	// A crash after handing off creates an uncertain result. Retrying a text
	// or email in that state can contact a passenger twice.
	changed, err := s.DB.ExecContext(ctx, `UPDATE deliveries SET state=CASE WHEN channel='push' AND attempts<4 THEN 'retry' ELSE 'uncertain' END,changed_at=now()
 WHERE state='sending' AND changed_at<now()-interval '2 minutes'`)
	if err != nil {
		return false
	}
	if n, _ := changed.RowsAffected(); n > 0 {
		s.Publish()
	}
	err = s.DB.QueryRowContext(ctx, `UPDATE deliveries SET state='sending',changed_at=now(),attempts=attempts+1
 WHERE id=(SELECT id FROM deliveries WHERE state IN ('queued','retry') AND due_at<=now()
 ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
 RETURNING id,ride_id,version,coalesce(device_id::text,''),source,channel,purpose,coalesce(settings_version,0),attempts,reminder_at,coalesce(recipient_slot,0)`).
		Scan(&j.ID, &j.RideID, &j.Version, &j.DeviceID, &j.Source, &j.Channel, &j.Purpose, &j.SettingsVersion, &j.Attempts, &j.ReminderAt, &j.RecipientSlot)
	if err != nil {
		return false
	}
	accepted := s.dispatch(ctx, &j)
	// Persist the handoff even if the server is asked to stop during delivery.
	finish, done := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer done()
	if accepted.State == core.Busy && j.Attempts >= 4 {
		accepted.State = core.Rejected
	}
	if accepted.State == core.Gone && j.DeviceID != "" {
		_, _ = s.DB.ExecContext(finish, `DELETE FROM push_devices WHERE id=$1 AND fingerprint=$2`, j.DeviceID, j.Fingerprint)
	}
	seconds := max(60, int(accepted.RetryAfter.Seconds()), 30*(1<<min(5, j.Attempts)))
	if j.Channel == "push" {
		seconds = max(15, int(accepted.RetryAfter.Seconds()), 15*(1<<min(4, j.Attempts-1)))
	}
	_, err = s.DB.ExecContext(finish, `UPDATE deliveries SET state=$2,due_at=now()+$3*interval '1 second',changed_at=now() WHERE id=$1 AND state='sending'`, j.ID, accepted.State, seconds)
	if err == nil {
		s.Publish()
	}
	return err == nil
}

func (s *Service) dispatch(ctx context.Context, j *job) core.Acceptance {
	skip := core.Acceptance{State: "superseded"}
	retry := core.Acceptance{State: core.Busy}
	var recent bool
	if s.DB.QueryRowContext(ctx, `SELECT created_at>now()-CASE WHEN channel='push' THEN interval '5 minutes' ELSE interval '15 minutes' END FROM deliveries WHERE id=$1`, j.ID).Scan(&recent) != nil {
		return retry
	}
	if !recent {
		return core.Acceptance{State: "expired"}
	}
	if j.Channel == "push" && s.providers.Push == nil || j.Channel == "email" && s.providers.Email == nil || j.Channel == "sms" && s.providers.SMS == nil {
		return core.Acceptance{State: "disabled"}
	}
	if j.Channel == "push" {
		if j.DeviceID == "" || s.seal == nil {
			return skip
		}
		var token, digest []byte
		err := s.DB.QueryRowContext(ctx, `SELECT p.token,p.session_digest,p.fingerprint
     FROM push_devices p JOIN fleet_members m ON m.id=p.member_id
     JOIN waygon_sessions a ON p.session_digest=a.digest JOIN rides r ON r.id=$2
     WHERE p.id=$1 AND NOT m.disabled AND a.expires_at>extract(epoch FROM now()) AND NOT r.archived
     AND CASE WHEN $3='message' THEN r.driver_id=m.id AND r.billing='open'
       WHEN $3='reminder' THEN r.driver_id=m.id AND r.progress='scheduled' AND r.pickup_at=$5 AND r.pickup_at>now()
         AND EXISTS(SELECT 1 FROM fleet_settings cfg WHERE r.pickup_at<=now()+((cfg.data#>>'{alerts,reminderMinutes}')::int*interval '1 minute'))
         AND coalesce((m.preferences->>'reminders')::boolean,true)
       ELSE EXISTS(SELECT 1 FROM ride_notices n WHERE n.ride_id=r.id AND n.version=$4 AND n.driver_id=m.id
       AND NOT EXISTS(SELECT 1 FROM ride_receipts x WHERE x.notice_id=n.id)
       AND NOT EXISTS(SELECT 1 FROM ride_notices n2 WHERE n2.driver_id=n.driver_id AND n2.ride_id=n.ride_id AND n2.version>n.version)
       AND (r.driver_id=m.id OR n.kind='removed') AND r.billing!='closed') END`,
			j.DeviceID, j.RideID, j.Purpose, j.Version, j.ReminderAt).Scan(&token, &digest, &j.Fingerprint)
		if errors.Is(err, sql.ErrNoRows) {
			return skip
		}
		if err != nil {
			return retry
		}
		clear, err := s.seal.Open(nil, nil, token, digest)
		if err != nil {
			return core.Acceptance{State: core.Gone}
		}
		return s.providers.Push.Wake(ctx, string(clear))
	}
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return retry
	}
	var m GuestPreview
	if j.Purpose == "receipt" || j.Purpose == "confirmation" {
		m, err = guest(ctx, tx, j.RideID, j.NotifyGuest)
	} else {
		m, err = scheduleMessage(ctx, tx, j)
	}
	tx.Rollback()
	if err != nil {
		if e, ok := err.(interface{ GetStatus() int }); ok && e.GetStatus() >= 500 {
			return retry
		}
		return skip
	}
	if j.Channel == "sms" && s.providers.SMS != nil {
		return s.providers.SMS.SendSMS(ctx, m.To, m.Body)
	}
	if j.Channel == "email" && s.providers.Email != nil {
		return s.providers.Email.SendMail(ctx, core.Letter{DeliveryID: j.ID, To: m.To, Subject: m.Subject, Text: m.Body})
	}
	return skip
}

func (s *Service) QueueReminders(ctx context.Context) {
	if s.providers.Email != nil {
		s.emailReminders(ctx)
	}
	if s.providers.Push == nil {
		return
	}
	_, _ = s.DB.ExecContext(ctx, `INSERT INTO deliveries(ride_id,version,device_id,source,channel,purpose,reminder_at)
 SELECT r.id,r.version,p.id,'reminder:'||r.id||':'||extract(epoch FROM r.pickup_at)::text||':'||p.id::text,'push','reminder',r.pickup_at
 FROM rides r JOIN push_devices p ON r.driver_id=p.member_id
 JOIN fleet_members m ON p.member_id=m.id JOIN waygon_sessions a ON a.digest=p.session_digest CROSS JOIN fleet_settings cfg
 WHERE r.import_data IS NULL AND NOT r.archived AND r.progress='scheduled' AND r.pickup_at>now() AND r.pickup_at<=now()+((cfg.data#>>'{alerts,reminderMinutes}')::int*interval '1 minute')
 AND NOT m.disabled AND coalesce((m.preferences->>'reminders')::boolean,true) AND a.expires_at>extract(epoch FROM now())
 ON CONFLICT(source) DO NOTHING`)
}
