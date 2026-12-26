package rides

import (
	"context"
	"time"
)

// Activity is intentionally independent from the dispatcher's visible page
// and filters. Fetch message text only when a thread is opened.
type Activity struct {
	Unconfirmed   int             `json:"unconfirmed"`
	Unassigned    int             `json:"unassigned"`
	Incoming      int             `json:"incoming"`
	NeedsReply    int             `json:"needsReply"`
	LatestMessage int64           `json:"latestMessage"`
	Threads       []ThreadSummary `json:"threads" nullable:"false"`
}
type ThreadSummary struct {
	RideID     string     `json:"rideId"`
	Driver     string     `json:"driver"`
	Open       bool       `json:"open"`
	FromDriver bool       `json:"fromDriver"`
	At         *time.Time `json:"at,omitempty"`
	PickupAt   time.Time  `json:"pickupAt"`
}

func (s *service) activity(ctx context.Context, _ *struct{}) (*response[Activity], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	out := Activity{Threads: []ThreadSummary{}}
	err = tx.QueryRowContext(ctx, `SELECT
 (SELECT count(*) FROM (`+pending+`) p WHERE p.created_at < now()-interval '30 seconds'),
 (SELECT count(*) FROM rides WHERE driver_id IS NULL AND NOT archived AND progress='scheduled'),
 (SELECT count(*) FROM ride_requests WHERE decision='pending'),
 coalesce((SELECT max(id) FROM ride_messages WHERE from_driver),0)`).Scan(&out.Unconfirmed, &out.Unassigned, &out.Incoming, &out.LatestMessage)
	if err != nil {
		return nil, unavailable()
	}
	rows, err := tx.QueryContext(ctx, `WITH conversations AS (
 SELECT r.id, coalesce(d.name,''),r.billing='open' AS active, coalesce(m.from_driver,false) AS incoming,
 m.created_at, r.pickup_at FROM rides r JOIN ride_drivers d ON d.id=r.driver_id
 LEFT JOIN LATERAL (SELECT created_at,from_driver FROM ride_messages
 WHERE ride_id=r.id AND driver_id=r.driver_id ORDER BY id DESC LIMIT 1) m ON true
 WHERE NOT r.archived AND (r.billing='open' OR m.created_at>now()-interval '30 days'))
 SELECT *,count(*) FILTER(WHERE active AND incoming) OVER() FROM conversations
 ORDER BY (active AND incoming) DESC,created_at DESC NULLS LAST,pickup_at,id LIMIT 100`)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var r ThreadSummary
		if rows.Scan(&r.RideID, &r.Driver, &r.Open, &r.FromDriver, &r.At, &r.PickupAt, &out.NeedsReply) != nil {
			return nil, unavailable()
		}
		out.Threads = append(out.Threads, r)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}
