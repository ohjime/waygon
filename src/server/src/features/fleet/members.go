package fleet

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/ohjime/waygon/src/server/src/core"
)

// An issuance transaction retains the shared member lock until its new
// session is committed, so a concurrent suspension revokes it too.
type MemberDB interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// Keycloak must already have granted this application role. A pending profile
// can label a provisioned username but cannot issue an identity or grant access.
// Once linked, the subject remains authoritative even if the username changes.
func Authorize(ctx context.Context, db MemberDB, a core.Actor) (bool, error) {
	role := "admin"
	if a.Driver {
		role = "driver"
	}
	var allowed bool
	err := db.QueryRowContext(ctx, `SELECT NOT disabled FROM fleet_members WHERE subject=$1 AND role=$2 FOR SHARE`, a.Subject, role).Scan(&allowed)
	if !errors.Is(err, sql.ErrNoRows) {
		return allowed, err
	}
	err = db.QueryRowContext(ctx, `INSERT INTO fleet_members(subject,username,role) VALUES($1,$2,$3)
 ON CONFLICT (role,lower(username)) DO UPDATE SET subject=EXCLUDED.subject,
 version=fleet_members.version+CASE WHEN fleet_members.subject IS NULL THEN 1 ELSE 0 END
 WHERE fleet_members.subject IS NULL OR fleet_members.subject=EXCLUDED.subject
 RETURNING NOT disabled`, a.Subject, a.Name, role).Scan(&allowed)
	var collision *pgconn.PgError
	if errors.As(err, &collision) && collision.Code == "23505" {
		err = db.QueryRowContext(ctx, `SELECT NOT disabled FROM fleet_members WHERE subject=$1 AND role=$2 FOR SHARE`, a.Subject, role).Scan(&allowed)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return allowed, err
}

type Member struct {
	core.Saved
	Role     string  `json:"role" enum:"admin,driver"`
	Username string  `json:"username"`
	Disabled bool    `json:"disabled"`
	Pending  bool    `json:"pending"`
	Self     bool    `json:"self"`
	Profile  Contact `json:"profile"`
}

type Team struct {
	Members []Member `json:"members" nullable:"false"`
}

func (s service) members(ctx context.Context, _ *struct{}) (*core.Response[Team], error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,version,role,username,disabled,subject IS NULL,COALESCE(subject=$1,false),profile FROM fleet_members ORDER BY lower(username)`, core.Current(ctx).Subject)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	out := Team{Members: []Member{}}
	for rows.Next() {
		var m Member
		var data []byte
		if rows.Scan(&m.ID, &m.Version, &m.Role, &m.Username, &m.Disabled, &m.Pending, &m.Self, &data) != nil || json.Unmarshal(data, &m.Profile) != nil {
			return nil, core.Unavailable()
		}
		if m.Profile.Name == "" {
			m.Profile.Name = m.Username
		}
		out.Members = append(out.Members, m)
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

type MemberChange struct {
	core.Change
	Role     string  `json:"role" enum:"admin,driver"`
	Username string  `json:"username" minLength:"1" maxLength:"254" pattern:"^[A-Za-z0-9@._+-]+$"`
	Disabled bool    `json:"disabled"`
	Profile  Contact `json:"profile"`
}

func (s service) saveMember(ctx context.Context, in *struct{ Body MemberChange }) (*core.Response[core.Saved], error) {
	b := in.Body
	b.Profile.Name = strings.TrimSpace(b.Profile.Name)
	if err := validateContact(b.Profile.Email, b.Profile.Phone); err != nil {
		return nil, err
	}
	if b.Profile.Name == "" || (b.ID == "") != (b.Version == 0) || (b.ID == "" && (b.Disabled || b.Profile.Email == "")) {
		return nil, core.Invalid("New invitations need a name, email and Keycloak username.")
	}
	return core.Write(ctx, s.Store, "member."+b.Role, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		data, _ := json.Marshal(b.Profile)
		if b.ID == "" {
			err := tx.QueryRowContext(ctx, `INSERT INTO fleet_members(role,username,profile) VALUES ($1,$2,$3) RETURNING id,version`, b.Role, b.Username, data).Scan(&saved.ID, &saved.Version)
			if err != nil {
				return saved, core.WriteError(err)
			}
			return saved, nil
		}
		// Serialize staff edits to prevent two simultaneous self-lockouts.
		if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(7170010)`); err != nil {
			return saved, core.Unavailable()
		}
		err := tx.QueryRowContext(ctx, `UPDATE fleet_members SET profile=$1,disabled=$2,version=version+1
   WHERE username=$3 AND role=$4 AND id::text=$5 AND version=$6 AND (NOT $2 OR subject IS DISTINCT FROM $7)
   AND EXISTS (SELECT 1 FROM fleet_members WHERE role='admin' AND subject=$7 AND NOT disabled)
   RETURNING id,version`, data, b.Disabled, b.Username, b.Role, b.ID, b.Version, core.Current(ctx).Subject).Scan(&saved.ID, &saved.Version)
		if err != nil {
			return saved, core.WriteError(err)
		}
		if b.Disabled {
			var subject string
			if tx.QueryRowContext(ctx, `SELECT coalesce(subject,'') FROM fleet_members WHERE id=$1`, saved.ID).Scan(&subject) != nil ||
				s.revoke(ctx, tx, subject, b.Role == "driver") != nil {
				return saved, core.Unavailable()
			}
		}
		if b.Role == "driver" && b.Disabled {
			var assigned bool
			if tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM rides WHERE driver_id=$1 AND billing='open')`, saved.ID).Scan(&assigned) != nil {
				return saved, core.Unavailable()
			}
			if assigned {
				return saved, huma.Error409Conflict("Reassign or finish this driver's open rides before suspending access.")
			}
			if _, err := tx.ExecContext(ctx, `UPDATE ride_drivers SET last_seen=NULL,position=NULL,forced_offline=true,presence_version=presence_version+1 WHERE id=$1`, saved.ID); err != nil {
				return saved, core.Unavailable()
			}
		}
		return saved, nil
	})
}

type StopShift struct {
	core.Request
	ID              string `json:"id" minLength:"1" maxLength:"36"`
	PresenceVersion int64  `json:"presenceVersion" minimum:"1"`
	Confirm         bool   `json:"confirm"`
}

func (s service) offline(ctx context.Context, in *struct{ Body StopShift }) (*core.Response[core.Saved], error) {
	b := in.Body
	if !b.Confirm {
		return nil, core.Invalid("Confirm ending the shift first.")
	}
	return core.Write(ctx, s.Store, "shift.stop", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		err := tx.QueryRowContext(ctx, `UPDATE ride_drivers SET forced_offline=true,last_seen=NULL,position=NULL,presence_version=presence_version+1
   WHERE id::text=$1 AND presence_version=$2 AND last_seen>now()-interval '45 seconds' RETURNING id,presence_version`, b.ID, b.PresenceVersion).Scan(&saved.ID, &saved.Version)
		if err != nil {
			return saved, core.WriteError(err)
		}
		return saved, nil
	})
}
