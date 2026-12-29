package finance

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type ReportRequest struct {
	core.Request
	Kind string `json:"kind" enum:"trips,daily,weekly,monthly,drivers,accounts,methods,services"`
	From string `json:"from" maxLength:"10"`
	To   string `json:"to" maxLength:"10"`
}
type ReportLine struct {
	Pickup     string `json:"pickup,omitempty"`
	Driver     string `json:"driver,omitempty"`
	DriverID   string `json:"driverId,omitempty"`
	Service    string `json:"service,omitempty"`
	Status     string `json:"status,omitempty"`
	Label      string `json:"label"`
	Rides      int    `json:"rides"`
	Passengers int    `json:"passengers"`
	Completed  int    `json:"completed"`
	Canceled   int    `json:"canceled"`
	Billed     int    `json:"billed"`
	Settled    int    `json:"settled"`
	Disputed   int    `json:"disputed"`
	Lost       int    `json:"lost"`
	Commission int    `json:"commission"`
	PaidOut    int    `json:"paidOut"`
	Tax        int    `json:"tax"`
}
type ReportRun struct {
	Zone   string    `json:"zone"`
	ID     string    `json:"id"`
	Kind   string    `json:"kind"`
	From   string    `json:"from"`
	To     string    `json:"to"`
	Author string    `json:"author"`
	At     time.Time `json:"at"`
}
type ReportList struct {
	Runs []ReportRun `json:"runs" nullable:"false"`
}
type Report struct {
	ReportRun
	Lines []ReportLine `json:"lines" nullable:"false"`
}

func (s service) generate(ctx context.Context, in *struct{ Body ReportRequest }) (*core.Response[core.Saved], error) {
	b := in.Body
	start, a := time.Parse(time.DateOnly, b.From)
	end, z := time.Parse(time.DateOnly, b.To)
	if a != nil || z != nil || start.After(end) || end.Sub(start) > 365*24*time.Hour || start.Year() < 2000 || end.Year() > 2100 {
		return nil, core.Invalid("Choose a valid pickup range of up to 366 days.")
	}
	return core.Write(ctx, s.Store, "report."+b.Kind, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		cfg, err := core.Settings(ctx, tx)
		if err != nil {
			return saved, err
		}
		// A corrected assignment changes the trip, never the owner of a posted commission.
		rows, err := tx.QueryContext(ctx, `WITH totals AS (
    SELECT CASE $1::text
    WHEN 'trips' THEN r.id
    WHEN 'daily' THEN to_char(r.pickup_at AT TIME ZONE $4,'YYYY-MM-DD')
    WHEN 'weekly' THEN to_char(date_trunc('week',r.pickup_at AT TIME ZONE $4),'YYYY-MM-DD')
    WHEN 'monthly' THEN to_char(r.pickup_at AT TIME ZONE $4,'YYYY-MM')
    WHEN 'accounts' THEN coalesce(nullif(r.fare->>'account',''),'Retail')
    WHEN 'services' THEN r.booking->>'service'
    WHEN 'methods' THEN coalesce(l.method,r.booking->>'payment')
    ELSE coalesce(nullif(trim(concat_ws(' ',m.profile->>'name',m.profile->>'lastName')),''),d.name,'Unassigned') END AS label,
    CASE WHEN $1='drivers' THEN d.id END AS identity_key,
    CASE WHEN $1='trips' THEN to_char(r.pickup_at AT TIME ZONE $4,'YYYY-MM-DD HH24:MI') END AS pickup_local,
    CASE WHEN $1='trips' THEN coalesce(nullif(trim(concat_ws(' ',m.profile->>'name',m.profile->>'lastName')),''),d.name,'Unassigned') END AS driver_name,
    CASE WHEN $1='trips' THEN r.booking->>'service' END AS service,
    r.progress,(r.booking->>'passengers')::int AS passengers,coalesce((l.charges->>'total')::int,0) AS total,
    (l.charges->>'tax')::int AS tax,l.settled_at,l.commission,l.payout_at,x.status,x.amount
    FROM rides r LEFT JOIN ledger l ON l.ride_id=r.id
    LEFT JOIN ride_drivers d ON d.id=CASE WHEN $1='drivers' AND l.ride_id IS NOT NULL THEN l.driver_id ELSE r.driver_id END
    LEFT JOIN fleet_members m ON m.id=d.id LEFT JOIN disputes x ON x.ride_id=r.id
    WHERE r.pickup_at>=($2::date::timestamp AT TIME ZONE $4)
    AND r.pickup_at<(($3::date+1)::timestamp AT TIME ZONE $4))
   SELECT label,count(*),sum(passengers),count(*) FILTER (WHERE progress='completed'),count(*) FILTER (WHERE progress='canceled'),
    sum(total),coalesce(sum(total) FILTER (WHERE settled_at IS NOT NULL),0),coalesce(sum(amount) FILTER (WHERE status='open'),0),
    coalesce(sum(amount) FILTER (WHERE status='lost'),0),coalesce(sum(commission),0),coalesce(sum(commission) FILTER (WHERE payout_at IS NOT NULL),0),coalesce(sum(tax),0),
    coalesce(max(pickup_local),''),coalesce(max(driver_name),''),coalesce(max(service),''),CASE WHEN $1='trips' THEN max(progress) ELSE '' END,
    coalesce(identity_key::text,'')
   FROM totals GROUP BY label,identity_key ORDER BY max(pickup_local),label,identity_key`, b.Kind, b.From, b.To, cfg.ReportZone)
		if err != nil {
			return saved, core.Unavailable()
		}
		defer rows.Close()
		lines := []ReportLine{}
		for rows.Next() {
			var r ReportLine
			if rows.Scan(&r.Label, &r.Rides, &r.Passengers, &r.Completed, &r.Canceled, &r.Billed, &r.Settled, &r.Disputed, &r.Lost, &r.Commission, &r.PaidOut, &r.Tax, &r.Pickup, &r.Driver, &r.Service, &r.Status, &r.DriverID) != nil {
				return saved, core.Unavailable()
			}
			lines = append(lines, r)
		}
		if rows.Err() != nil {
			return saved, core.Unavailable()
		}
		data, _ := json.Marshal(lines)
		err = tx.QueryRowContext(ctx, `INSERT INTO report_runs(kind,from_date,to_date,author,data,report_zone) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,1`, b.Kind, b.From, b.To, core.Current(ctx).Name, data, cfg.ReportZone).Scan(&saved.ID, &saved.Version)
		if err != nil {
			return saved, core.WriteError(err)
		}
		return saved, nil
	})
}

const reportColumns = `id,kind,to_char(from_date,'YYYY-MM-DD'),to_char(to_date,'YYYY-MM-DD'),author,generated_at,report_zone`

func (s service) reports(ctx context.Context, _ *struct{}) (*core.Response[ReportList], error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+reportColumns+` FROM report_runs ORDER BY generated_at DESC LIMIT 250`)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	list := ReportList{Runs: []ReportRun{}}
	for rows.Next() {
		var r ReportRun
		if rows.Scan(&r.ID, &r.Kind, &r.From, &r.To, &r.Author, &r.At, &r.Zone) != nil {
			return nil, core.Unavailable()
		}
		list.Runs = append(list.Runs, r)
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(list), nil
}

func (s service) report(ctx context.Context, in *struct {
	ID string `path:"id" maxLength:"36"`
}) (*core.Response[Report], error) {
	var r Report
	var data []byte
	err := s.DB.QueryRowContext(ctx, `SELECT `+reportColumns+`,data FROM report_runs WHERE id::text=$1`, in.ID).Scan(&r.ID, &r.Kind, &r.From, &r.To, &r.Author, &r.At, &r.Zone, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, huma.Error404NotFound("Report not found.")
	}
	if err != nil || json.Unmarshal(data, &r.Lines) != nil {
		return nil, core.Unavailable()
	}
	return core.Result(r), nil
}
