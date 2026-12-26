package delivery

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type Registration struct {
	Available  bool `json:"available"`
	Delivery   bool `json:"delivery"`
	Registered bool `json:"registered"`
}
type DeviceRegistration struct {
	DriverID string `json:"driverId" minLength:"1" maxLength:"36"`
	Platform string `json:"platform" enum:"ios,android"`
	Token    string `json:"token" maxLength:"4096" doc:"An empty token unregisters only this mobile session."`
}

func (s *Service) registration(ctx context.Context, _ *struct{}) (*core.Response[Registration], error) {
	a := core.Current(ctx)
	out := Registration{Available: s.seal != nil && s.providers.Status.Push.Configured, Delivery: s.providers.Push != nil}
	err := s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM push_devices p JOIN fleet_members m ON p.member_id=m.id
 WHERE p.session_digest=$1 AND m.subject=$2 AND NOT m.disabled)`, a.SessionDigest, a.Subject).Scan(&out.Registered)
	if err != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

func (s *Service) subscribe(ctx context.Context, in *struct{ Body DeviceRegistration }) (*core.Response[Registration], error) {
	a, b := core.Current(ctx), in.Body
	if b.Token != "" {
		if s.seal == nil || !s.providers.Status.Push.Configured {
			return nil, core.Invalid("Push notifications are not configured.")
		}
		if len(b.Token) < 32 || strings.IndexFunc(b.Token, func(c rune) bool { return c < '!' || c > '~' }) != -1 {
			return nil, core.Invalid("Invalid device token.")
		}
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	var allowed bool
	err = tx.QueryRowContext(ctx, `SELECT true FROM fleet_members m, waygon_sessions a
 WHERE m.role='driver' AND m.id::text=$1 AND m.subject=$2 AND NOT m.disabled AND a.digest=$3 AND a.expires_at>extract(epoch FROM now()) FOR UPDATE OF a`, b.DriverID, a.Subject, a.SessionDigest).Scan(&allowed)
	if err == sql.ErrNoRows {
		return nil, huma.Error403Forbidden("Driver identity changed.")
	}
	if err != nil {
		return nil, core.Unavailable()
	}
	if b.Token == "" {
		if _, err = tx.ExecContext(ctx, `DELETE FROM push_devices WHERE session_digest=$1`, a.SessionDigest); err != nil {
			return nil, core.Unavailable()
		}
	} else {
		digest := sha256.Sum256([]byte(b.Token))
		sealed := s.seal.Seal(nil, nil, []byte(b.Token), a.SessionDigest)
		// Transfer a reused device to the new session. Do not leave an old account
		// subscribed on a shared phone. Re-registering the same session is safe.
		if _, err = tx.ExecContext(ctx, `DELETE FROM push_devices WHERE fingerprint=$1 AND session_digest!=$2`, digest[:], a.SessionDigest); err != nil {
			return nil, core.Unavailable()
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO push_devices(session_digest,member_id,fingerprint,token,platform) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (session_digest) DO UPDATE SET token=EXCLUDED.token,fingerprint=EXCLUDED.fingerprint,platform=EXCLUDED.platform,updated_at=clock_timestamp()`, a.SessionDigest, b.DriverID, digest[:], sealed, b.Platform)
		if err != nil {
			return nil, core.WriteError(err)
		}
	}
	if tx.Commit() != nil {
		return nil, core.Unavailable()
	}
	s.Publish()
	return s.registration(ctx, nil)
}

// Wake is called inside the originating transaction. A push only requests a
// resync. Persisted notices and foreground receipts remain authoritative.
func (s *Service) Wake(ctx context.Context, tx *sql.Tx, ride, driver, purpose, source string) error {
	if s.providers.Push == nil {
		return nil
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO deliveries(ride_id,version,device_id,source,channel,purpose)
 SELECT r.id,r.version,p.id,$3||':'||$4||':'||p.id::text,'push',$3 FROM push_devices p
 JOIN waygon_sessions a ON a.digest=p.session_digest JOIN fleet_members m ON m.id=p.member_id
 JOIN rides r ON r.id=$1 WHERE p.member_id=$2 AND NOT m.disabled AND a.expires_at>extract(epoch FROM now())
 ON CONFLICT(source) DO NOTHING`, ride, driver, purpose, source)
	return err
}
