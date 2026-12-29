package finance

import (
	"context"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Week covers seven local pickup dates. Revenue is the billed ledger total,
// including any recorded cancellation fees, the same as a Ride Summary.
type Week struct {
	UnpostedTrips      int    `json:"unpostedTrips,omitempty"`
	UnpostedFares      int    `json:"unpostedFares,omitempty"`
	From               string `json:"from"`
	To                 string `json:"to"`
	Daily              []int  `json:"daily" nullable:"false" minItems:"7" maxItems:"7"`
	Billed             int    `json:"billed"`
	Completed          int    `json:"completed"`
	Canceled           int    `json:"canceled"`
	DriverCanceled     int    `json:"driverCanceled"`
	DispatchCanceled   int    `json:"dispatchCanceled"`
	RiderCanceled      int    `json:"riderCanceled"`
	AutomaticCanceled  int    `json:"automaticCanceled"`
	NewCustomers       int    `json:"newCustomers"`
	ReturningCustomers int    `json:"returningCustomers"`
}

type WeeklyReports struct {
	Zone  string `json:"zone"`
	Weeks []Week `json:"weeks" nullable:"false"`
}

// Aggregate just the last six complete Sunday–Saturday weeks in one snapshot.
// The date expression stays off pickup_at in the range predicate. A customer
// is counted once per week by stable ID, never by matching names or phones.
func (s service) weeklyReports(ctx context.Context, _ *struct{}) (*core.Response[WeeklyReports], error) {
	tx, err := s.Snapshot(ctx)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer tx.Rollback()
	cfg, err := core.Settings(ctx, tx)
	if err != nil {
		return nil, err
	}
	zone, err := time.LoadLocation(cfg.ReportZone)
	if err != nil {
		return nil, core.Unavailable()
	}
	now := time.Now().In(zone)
	sunday := time.Date(now.Year(), now.Month(), now.Day()-int(now.Weekday()), 0, 0, 0, 0, zone)
	out := WeeklyReports{Zone: cfg.ReportZone, Weeks: make([]Week, 6)}
	for i := range out.Weeks {
		first := sunday.AddDate(0, 0, -7*(i+1))
		out.Weeks[i] = Week{From: first.Format(time.DateOnly), To: first.AddDate(0, 0, 6).Format(time.DateOnly), Daily: make([]int, 7)}
	}
	start := sunday.AddDate(0, 0, -42)
	rows, err := tx.QueryContext(ctx, `WITH recent AS (
 SELECT (r.pickup_at AT TIME ZONE $3)::date - $4::date AS day,
   r.progress, nullif(r.booking->>'customerId','') AS customer,
   coalesce((l.charges->>'total')::int,0) AS billed,
   CASE WHEN r.import_data IS NOT NULL AND r.progress='completed' AND r.billing='closed' AND l.ride_id IS NULL
     THEN coalesce((r.fare#>>'{charges,total}')::int,0) END AS unposted,
   CASE WHEN r.progress='canceled' THEN (
     SELECT CASE WHEN action='driver_canceled' THEN 'Driver'
           ELSE coalesce(actor_role,'Dispatch') END
     FROM ride_events WHERE ride_id=r.id AND action IN ('canceled','deleted','driver_canceled')
     ORDER BY version DESC LIMIT 1) END AS canceled_by
 FROM rides r LEFT JOIN ledger l ON l.ride_id=r.id
 WHERE r.pickup_at >= $1 AND r.pickup_at < $2
), customers AS (
 SELECT week, customer, EXISTS (
   SELECT FROM rides p WHERE p.booking->>'customerId'=r.customer AND p.progress='completed'
   AND p.pickup_at < (($4::date+(r.week)*7)::timestamp AT TIME ZONE $3)) AS repeat_customer
 FROM (SELECT DISTINCT day/7 AS week, customer FROM recent WHERE customer IS NOT NULL AND progress='completed') r
), counts AS (
 SELECT week,count(*) FILTER (WHERE NOT repeat_customer) AS first_time,
   count(*) FILTER (WHERE repeat_customer) AS repeats FROM customers GROUP BY week
)
SELECT day,sum(billed),count(*) FILTER (WHERE progress='completed'),count(*) FILTER (WHERE progress='canceled'),
 count(*) FILTER (WHERE canceled_by='Driver'),count(*) FILTER (WHERE canceled_by='Dispatch'),
 count(*) FILTER (WHERE canceled_by='Rider'),count(*) FILTER (WHERE canceled_by='Auto-Dispatch'),
 coalesce(max(first_time),0),coalesce(max(repeats),0),count(unposted),coalesce(sum(unposted),0)
FROM recent LEFT JOIN counts ON week=day/7 GROUP BY day`, start, sunday, out.Zone, start.Format(time.DateOnly))
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var d, billed, completed, canceled, driver, dispatch, rider, automatic, first, repeat, unposted, amount int
		if rows.Scan(&d, &billed, &completed, &canceled, &driver, &dispatch, &rider, &automatic, &first, &repeat, &unposted, &amount) != nil || d < 0 || d >= 42 {
			return nil, core.Unavailable()
		}
		w := &out.Weeks[5-d/7]
		w.Daily[d%7] = billed
		w.Billed += billed
		w.UnpostedTrips += unposted
		w.UnpostedFares += amount
		w.Completed += completed
		w.Canceled += canceled
		w.DriverCanceled += driver
		w.DispatchCanceled += dispatch
		w.RiderCanceled += rider
		w.AutomaticCanceled += automatic
		w.NewCustomers, w.ReturningCustomers = first, repeat
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}
