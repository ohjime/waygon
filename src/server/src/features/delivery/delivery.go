// Package delivery owns alert preferences, session-bound device registrations,
// consent-checked guest communication and an outbox. Dispatch work continues
// independently of any provider outage.
package delivery

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/sha256"
	"database/sql"
	_ "embed"
	"encoding/hex"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

//go:embed schema.sql
var schemaSQL string

func Prepare(db *sql.DB) error { _, err := db.Exec(schemaSQL); return err }

type Service struct {
	core.Store
	providers core.Providers
	seal      cipher.AEAD
}

func New(db *sql.DB, p core.Providers, sessionKey string) *Service {
	s := &Service{Store: core.Store{DB: db}, providers: p}
	secret, err := hex.DecodeString(sessionKey)
	if err == nil && len(secret) == 32 {
		key, err := hkdf.Key(sha256.New, secret, nil, "waygon device tokens v1", 32)
		if err == nil {
			block, err := aes.NewCipher(key)
			if err == nil {
				s.seal, _ = cipher.NewGCMWithRandomNonce(block)
			}
		}
	}
	if s.seal == nil {
		s.providers.Push = nil
		s.providers.Status.Push.Enabled = false
	}
	return s
}

func (s *Service) Register(api huma.API, publish func()) {
	s.Publish = publish
	huma.Get(api, "/api/dispatch/connections", s.connections)
	huma.Get(api, "/api/dispatch/maps", s.maps)
	huma.Get(api, "/api/dispatch/rides/{id}/deliveries", s.history)
	huma.Post(api, "/api/dispatch/rides/{id}/notification-preview", s.preview)
	huma.Post(api, "/api/dispatch/rides/{id}/notify", s.notify)
	huma.Get(api, "/api/driver/push", s.registration)
	huma.Put(api, "/api/driver/push", s.subscribe)
}

type IntegrationStatus struct {
	core.Connections
	Devices   int `json:"devices"`
	Pending   int `json:"pending"`
	Attention int `json:"attention"`
}

func (s *Service) connections(ctx context.Context, _ *struct{}) (*core.Response[IntegrationStatus], error) {
	out := IntegrationStatus{Connections: s.providers.Status}
	err := s.DB.QueryRowContext(ctx, `SELECT
 (SELECT count(*) FROM push_devices p JOIN waygon_sessions a ON p.session_digest=a.digest
 JOIN fleet_members m ON p.member_id=m.id WHERE NOT m.disabled AND a.expires_at>extract(epoch FROM now())),
 count(*) FILTER(WHERE state IN ('queued','sending','retry')),
 count(*) FILTER(WHERE state IN ('rejected','uncertain') OR (channel!='push' AND state IN ('disabled','expired'))) FROM deliveries WHERE created_at>now()-interval '1 day'`).Scan(&out.Devices, &out.Pending, &out.Attention)
	if err != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

type MapsSetup struct {
	BrowserKey string `json:"browserKey"`
}

func (s *Service) maps(context.Context, *struct{}) (*core.Response[MapsSetup], error) {
	if !s.providers.Status.Maps.Enabled {
		return core.Result(MapsSetup{}), nil
	}
	return core.Result(MapsSetup{BrowserKey: s.providers.MapsBrowserKey}), nil
}

type DeliveryEvent struct {
	State      string    `json:"state"`
	RecordedAt time.Time `json:"recordedAt"`
}

type Attempt struct {
	RequestedBy string          `json:"requestedBy,omitempty"`
	ChangedAt   time.Time       `json:"changedAt"`
	ID          string          `json:"id"`
	Version     int             `json:"version"`
	Channel     string          `json:"channel"`
	Purpose     string          `json:"purpose"`
	State       string          `json:"state"`
	Created     time.Time       `json:"created"`
	Attempts    int             `json:"attempts"`
	Events      []DeliveryEvent `json:"events,omitempty" nullable:"false" doc:"Delivery state changes in recorded order."`
}
type Deliveries struct {
	Items []Attempt `json:"items" nullable:"false"`
}

func (s *Service) history(ctx context.Context, in *struct {
	ID string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
}) (*core.Response[Deliveries], error) {
	out := Deliveries{Items: []Attempt{}}
	// Limit deliveries before joining transitions so a busy outbox never
	// truncates an attempt's history or causes a separate query per delivery.
	rows, err := s.DB.QueryContext(ctx, `SELECT d.id,d.version,d.channel,d.purpose,d.state,d.created_at,d.attempts,
 coalesce(d.requested_by,''),d.changed_at,e.state,e.recorded_at
 FROM (SELECT id,version,channel,purpose,state,created_at,attempts,requested_by,changed_at FROM deliveries
       WHERE ride_id=$1 ORDER BY created_at DESC,id LIMIT 50) d
 LEFT JOIN delivery_events e ON e.delivery_id=d.id
 ORDER BY d.created_at DESC,d.id,e.id`, in.ID)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var r Attempt
		var state sql.NullString
		var at sql.NullTime
		if rows.Scan(&r.ID, &r.Version, &r.Channel, &r.Purpose, &r.State, &r.Created, &r.Attempts, &r.RequestedBy, &r.ChangedAt, &state, &at) != nil {
			return nil, core.Unavailable()
		}
		if len(out.Items) == 0 || out.Items[len(out.Items)-1].ID != r.ID {
			out.Items = append(out.Items, r)
		}
		if state.Valid && at.Valid {
			item := &out.Items[len(out.Items)-1]
			item.Events = append(item.Events, DeliveryEvent{State: state.String, RecordedAt: at.Time})
		}
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}
