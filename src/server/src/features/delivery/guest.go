package delivery

import (
	"context"
	"database/sql"
	"fmt"
	"net/mail"
	"regexp"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

type NotifyGuest struct {
	core.Request
	Version         int    `json:"version" minimum:"1"`
	SettingsVersion int    `json:"settingsVersion" minimum:"1"`
	Channel         string `json:"channel" enum:"email,sms"`
	Purpose         string `json:"purpose" enum:"confirmation,receipt"`
	Consent         bool   `json:"consent"`
	RetryOf         string `json:"retryOf,omitempty" maxLength:"36"`
	DuplicateRisk   bool   `json:"duplicateRisk,omitempty"`
}
type GuestPreview struct {
	To      string `json:"to"`
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

type PreviewRequest struct {
	Version         int    `json:"version" minimum:"1"`
	SettingsVersion int    `json:"settingsVersion" minimum:"1"`
	Channel         string `json:"channel" enum:"email,sms"`
	Purpose         string `json:"purpose" enum:"confirmation,receipt"`
}

// Resolve the recipient and exact rendered body on the server using the same
// version checks as the worker. This read never contacts an external provider.
func (s *Service) preview(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body PreviewRequest
}) (*core.Response[GuestPreview], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	b := in.Body
	m, err := guest(ctx, tx, in.ID, NotifyGuest{Channel: b.Channel, Purpose: b.Purpose, Version: b.Version, SettingsVersion: b.SettingsVersion})
	if err != nil {
		return nil, err
	}
	return core.Result(m), nil
}

var formatNumber = regexp.MustCompile(`[(). -]`)
var validNumber = regexp.MustCompile(`^\+[1-9][0-9]{7,14}$`)

func international(phone string) string {
	phone = formatNumber.ReplaceAllString(phone, "")
	if len(phone) == 10 && !strings.HasPrefix(phone, "+") {
		phone = "+1" + phone
	}
	if len(phone) == 11 && phone[0] == '1' {
		phone = "+" + phone
	}
	if !validNumber.MatchString(phone) {
		return ""
	}
	return phone
}

// Resolve only an existing contact on this exact version. No endpoint accepts
// an arbitrary recipient or a caller-supplied message body.
func guest(ctx context.Context, tx *sql.Tx, id string, b NotifyGuest) (GuestPreview, error) {
	var m GuestPreview
	cfg, err := core.Settings(ctx, tx)
	if err != nil {
		return m, err
	}
	if cfg.Version != b.SettingsVersion {
		return m, core.Conflict()
	}
	var phone, email, pickup, progress string
	var paid bool
	var amount int
	var estimate sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT coalesce(r.booking#>>'{guest,phone}',''),coalesce(r.booking#>>'{guest,email}',''),
 to_char(r.pickup_at AT TIME ZONE 'America/Edmonton','YYYY-MM-DD HH24:MI'),r.progress,
 l.settled_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM disputes d WHERE d.ride_id=r.id AND d.status!='won'),
 coalesce((l.charges->>'total')::int,0),CASE WHEN NOT (r.fare ? 'pendingEstimate') THEN (r.fare#>>'{charges,total}')::int END
 FROM rides r LEFT JOIN ledger l ON l.ride_id=r.id WHERE r.id=$1 AND r.version=$2 AND NOT r.archived`, id, b.Version).Scan(&phone, &email, &pickup, &progress, &paid, &amount, &estimate)
	if err != nil {
		return m, core.WriteError(err)
	}
	switch b.Purpose {
	case "confirmation":
		if progress != "scheduled" || strings.TrimSpace(cfg.Alerts.Confirmation) == "" {
			return m, core.Invalid("A scheduled ride and confirmation template are required.")
		}
		m.Subject = "Trip confirmation"
		m.Body = strings.NewReplacer("{id}", id, "{pickup}", pickup+" Edmonton time").Replace(cfg.Alerts.Confirmation)
	case "receipt":
		if !paid || progress != "completed" {
			return m, core.Invalid("Receipts require a completed, settled trip with no outstanding dispute.")
		}
		m.Subject = strings.TrimSpace(cfg.Alerts.ReceiptLabel)
		if m.Subject == "" {
			m.Subject = "Trip receipt"
		}
		m.Body = fmt.Sprintf("%s %s · %s Edmonton time · Paid CAD %d.%02d", m.Subject, id, pickup, amount/100, amount%100)
	default:
		return m, core.Invalid("Unknown message type.")
	}
	m.Body = cfg.Company + ": " + m.Body
	if b.Channel == "sms" {
		m.To = international(phone)
		if m.To == "" {
			return m, core.Invalid("Use a full phone number with area code.")
		}
		m.Body += " Reply STOP to opt out."
	} else {
		a, err := mail.ParseAddress(email)
		if err != nil || a.Address != email || strings.ContainsAny(m.Subject+email, "\n\r") {
			return m, core.Invalid("Check the booking email and message title.")
		}
		if b.Purpose == "confirmation" && cfg.Alerts.IncludeEstimate && estimate.Valid {
			m.Body += fmt.Sprintf("\nEstimated fare CAD %d.%02d", estimate.Int64/100, estimate.Int64%100)
		}
		if footer := strings.TrimSpace(cfg.Alerts.EmailFooter); footer != "" {
			m.Body += "\n\n" + footer
		}
		m.To = email
	}
	return m, nil
}
func (s *Service) notify(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body NotifyGuest
}) (*core.Response[core.Saved], error) {
	b := in.Body
	if !b.Consent {
		return nil, core.Invalid("Confirm the recipient has agreed to this kind of message.")
	}
	if (b.Channel == "email" && s.providers.Email == nil) || (b.Channel == "sms" && s.providers.SMS == nil) {
		return nil, core.Invalid("Delivery is off for this channel.")
	}
	return core.Write(ctx, s.Store, "notify."+in.ID, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		if _, err := guest(ctx, tx, in.ID, b); err != nil {
			return out, err
		}
		source := fmt.Sprintf("guest:%s:%d:%s:%s", in.ID, b.Version, b.Purpose, b.Channel)
		// A requested retry must name the specific failed attempt. Retain its
		// audit trail and free the unique source in this same transaction.
		if b.RetryOf != "" {
			effect, err := tx.ExecContext(ctx, `UPDATE deliveries SET source=source||':'||id::text
    WHERE source=$1 AND id::text=$2 AND (state IN ('rejected','superseded','expired','disabled') OR (state='uncertain' AND $3))`,
				source, b.RetryOf, b.DuplicateRisk)
			if err != nil {
				return out, core.Unavailable()
			}
			if n, _ := effect.RowsAffected(); n != 1 {
				return out, core.Conflict()
			}
		}
		err := tx.QueryRowContext(ctx, `INSERT INTO deliveries(ride_id,version,channel,purpose,source,settings_version,requested_by)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,version`, in.ID, b.Version, b.Channel, b.Purpose, source, b.SettingsVersion, core.Current(ctx).Name).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, core.WriteError(err)
		}
		return out, nil
	})
}
