package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
)

type searchInput struct {
	Body struct {
		Query    string   `json:"query,omitempty" maxLength:"160"`
		Status   string   `json:"status,omitempty" enum:"all,unassigned,assigned,active,pending,deleted,canceled,completed,en_route,arrived,in_progress,scheduled"`
		Statuses []string `json:"statuses,omitempty" nullable:"false" uniqueItems:"true" maxItems:"7" enum:"unassigned,assigned,en_route,arrived,in_progress,completed,canceled" doc:"Exact board statuses, including the two scheduled assignment states. An empty selection matches no rides. Omit to use the status preset."`
		Date     string   `json:"date,omitempty" maxLength:"10"`
		DriverID string   `json:"driverId,omitempty" maxLength:"36"`
		Billing  string   `json:"billing,omitempty" enum:"all,open,closed,void"`
		Offset   int      `json:"offset,omitempty" minimum:"0" maximum:"2147483647"`
	}
}

func (s *service) snapshot(ctx context.Context) (*sql.Tx, error) {
	return s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

// Report only the latest unacknowledged change per driver and reservation.
// A later reassignment supersedes an earlier instruction to that same driver.
const pending = `SELECT n.ride_id,n.created_at FROM ride_notices n JOIN rides current_ride ON current_ride.id=n.ride_id
 WHERE NOT current_ride.archived AND current_ride.billing!='closed' AND (current_ride.driver_id=n.driver_id OR (n.kind='removed' AND current_ride.driver_id IS DISTINCT FROM n.driver_id))
 AND NOT EXISTS (SELECT 1 FROM ride_receipts a WHERE a.notice_id=n.id)
 AND NOT EXISTS (SELECT 1 FROM ride_notices t WHERE t.driver_id=n.driver_id
 AND t.ride_id=n.ride_id AND t.version>n.version)`

// Expose only linked endpoints that need a live place label. Older bookings
// lack landmarkIds and kept a short search without a comma for a landmark.
// Neither civic addresses nor free text should trigger a Places request.
const boardSQL = `WITH pending AS (` + pending + `)
 SELECT r.id,r.version,r.pickup_at,r.progress,r.billing,coalesce(r.fare->>'account',''),coalesce((r.fare#>>'{charges,total}')::int,0),coalesce(r.fare ? 'pendingEstimate',false),r.source,
 concat_ws(' ',r.booking#>>'{guest,firstName}',r.booking#>>'{guest,lastName}'),
 r.booking->>'passengers',r.booking->>'pickup',COALESCE(r.booking->>'destination',''),
 CASE WHEN r.booking ? 'pickupPlaceId' AND COALESCE((r.booking->'landmarkIds') ? (r.booking->>'pickupPlaceId'),strpos(r.booking->>'pickup',',')=0)
   THEN r.booking->>'pickupPlaceId' ELSE '' END,
 CASE WHEN r.booking ? 'destinationPlaceId' AND COALESCE((r.booking->'landmarkIds') ? (r.booking->>'destinationPlaceId'),strpos(r.booking->>'destination',',')=0)
   THEN r.booking->>'destinationPlaceId' ELSE '' END,
 r.booking->>'service',r.booking->>'payment',COALESCE(d.id::text,''),COALESCE(nullif(trim(concat_ws(' ',m.profile->>'name',m.profile->>'lastName')),''),d.name,''),
 EXISTS (SELECT 1 FROM pending p WHERE p.ride_id=r.id)
 FROM rides r LEFT JOIN ride_drivers d ON d.id=r.driver_id LEFT JOIN fleet_members m ON m.id=d.id
 WHERE r.archived=($1='deleted') AND CASE $1::text
 WHEN 'deleted' THEN true
 WHEN 'pending' THEN EXISTS (SELECT 1 FROM pending p WHERE p.ride_id=r.id)
 ELSE (CASE WHEN r.progress!='scheduled' THEN r.progress
            WHEN r.driver_id IS NULL THEN 'unassigned' ELSE 'assigned' END) = ANY($8::text[]) END
 AND ($2='' OR strpos(lower(concat_ws(' ',r.id,r.booking#>>'{guest,firstName}',r.booking#>>'{guest,lastName}',
 r.booking#>>'{guest,phone}',r.booking->>'pickup',r.booking->>'destination',r.booking->>'externalTripId',r.fare->>'account',r.booking->>'service',d.name,m.profile->>'name',m.profile->>'lastName')),lower($2))>0)
 AND ($3::timestamptz IS NULL OR (r.pickup_at >= $3 AND r.pickup_at < $4))
 AND ($5='' OR d.id::text=$5)
 AND ($6='all' OR r.billing=$6)`

// Keep the default board on the small pickup index even with years of imported history.
const liveBoard = ` AND NOT r.archived AND r.progress NOT IN ('completed','canceled')`
const boardOrder = ` ORDER BY r.pickup_at,r.id LIMIT 41 OFFSET $7`

func presetStatuses(status, billing string) []string {
	switch status {
	case "pending", "deleted":
		return nil // Receipt and archive views have their own predicates.
	case "all":
		switch billing {
		case "void":
			return []string{"canceled"}
		case "closed":
			return []string{"completed"}
		}
		return []string{"unassigned", "assigned", "en_route", "arrived", "in_progress"}
	case "scheduled":
		return []string{"unassigned", "assigned"}
	case "active":
		return []string{"en_route", "arrived", "in_progress"}
	default:
		return []string{status}
	}
}

func (s *service) search(ctx context.Context, in *searchInput) (*response[Board], error) {
	q := in.Body
	if q.Status == "" {
		q.Status = "all"
	}
	if q.Billing == "" {
		q.Billing = "all"
	}
	if q.Statuses == nil {
		q.Statuses = presetStatuses(q.Status, q.Billing)
	} else if q.Status != "all" {
		return nil, invalid("Choose a status preset or a list of statuses.")
	}
	query := boardSQL
	if q.Statuses != nil && !slices.Contains(q.Statuses, "completed") && !slices.Contains(q.Statuses, "canceled") {
		query += liveBoard
	}
	var start, end *time.Time
	if q.Date != "" {
		day, err := time.ParseInLocation(time.DateOnly, q.Date, fleetTime)
		if err != nil {
			return nil, invalid("Choose a valid pickup date.")
		}
		next := day.AddDate(0, 0, 1)
		start, end = &day, &next
	}
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	data := Board{FleetNow: time.Now().In(fleetTime), Rows: []RideRow{}, Drivers: []Driver{}}
	rows, err := tx.QueryContext(ctx, query+boardOrder, q.Status, strings.TrimSpace(q.Query), start, end, q.DriverID, q.Billing, q.Offset, q.Statuses)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		if len(data.Rows) == 40 {
			data.More = true
			rows.Close()
			break
		}
		var r RideRow
		if err := rows.Scan(&r.ID, &r.Version, &r.PickupAt, &r.Progress, &r.Billing, &r.Account, &r.Total, &r.PendingEstimate, &r.Source, &r.Passenger,
			&r.Passengers, &r.Pickup, &r.Destination, &r.PickupLandmarkID, &r.DestinationLandmarkID,
			&r.Service, &r.Payment, &r.DriverID, &r.DriverName, &r.Pending); err != nil {
			return nil, unavailable()
		}
		r.PickupAt = r.PickupAt.In(fleetTime)
		data.Rows = append(data.Rows, r)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM (`+pending+`) p WHERE p.created_at < now()-interval '30 seconds'`).Scan(&data.Unconfirmed); err != nil {
		return nil, unavailable()
	}

	roster, err := tx.QueryContext(ctx, `SELECT d.id,coalesce(NULLIF(trim(concat_ws(' ',f.profile->>'name',f.profile->>'lastName')),''),d.name),`+isOnline+`,d.position,d.last_position,
 d.presence_version,coalesce(v.data->>'name',''),EXISTS(SELECT 1 FROM rides WHERE driver_id=d.id AND progress IN ('en_route','arrived','in_progress'))
 FROM ride_drivers d JOIN fleet_members f ON f.id=d.id LEFT JOIN directory v
 ON v.id::text=coalesce(CASE WHEN d.last_seen>now()-interval '45 seconds' THEN d.vehicle_id::text END,f.preferences->>'vehicleId')
 AND v.kind='vehicle' AND NOT v.archived AND v.data->>'status'='active' WHERE NOT f.disabled ORDER BY lower(d.name),d.id`)
	if err != nil {
		return nil, unavailable()
	}
	defer roster.Close()
	for roster.Next() {
		var d Driver
		var raw, last []byte
		if roster.Scan(&d.ID, &d.Name, &d.Online, &raw, &last, &d.PresenceVersion, &d.Vehicle, &d.Busy) != nil {
			return nil, unavailable()
		}
		if d.Online && len(raw) > 0 {
			var fix Location
			if json.Unmarshal(raw, &fix) != nil {
				return nil, unavailable()
			}
			if time.Since(fix.SampledAt) <= 2*time.Minute {
				d.Location = &fix
			}
		}
		if d.Location == nil && len(last) > 0 {
			var fix Location
			if json.Unmarshal(last, &fix) != nil {
				return nil, unavailable()
			}
			d.LastLocation = &fix
		}
		data.Drivers = append(data.Drivers, d)
	}
	if roster.Err() != nil {
		return nil, unavailable()
	}
	return result(data), nil
}

type guestSearch struct {
	Body struct {
		Query string `json:"query" minLength:"3" maxLength:"100"`
	}
}
type matches struct {
	Guests []Guest `json:"guests" nullable:"false"`
}

// Dispatch may explicitly copy a guest's details into a new booking. A
// phone match never creates an account link or returns any ride history.
func (s *service) guests(ctx context.Context, in *guestSearch) (*response[matches], error) {
	q := strings.TrimSpace(in.Body.Query)
	if len([]rune(q)) < 3 {
		return nil, invalid("Type at least three characters.")
	}
	number := ""
	if phone.MatchString(q) {
		number = strings.Join(digits.FindAllString(q, -1), "")
		if len(number) == 11 {
			number = strings.TrimPrefix(number, "1")
		}
	}
	rows, err := s.db.QueryContext(ctx, `SELECT booking->'guest' FROM rides WHERE NOT archived AND (
 strpos(lower(concat_ws(' ',booking#>>'{guest,firstName}',booking#>>'{guest,lastName}',booking#>>'{guest,phone}')),lower($1))>0
 OR (length($2::text)>=3 AND strpos(regexp_replace(booking#>>'{guest,phone}','[^0-9]','','g'),$2)>0))
 GROUP BY booking->'guest' ORDER BY max(changed_at) DESC LIMIT 8`, q, number)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	out := matches{Guests: []Guest{}}
	for rows.Next() {
		var raw []byte
		var g Guest
		if rows.Scan(&raw) != nil || json.Unmarshal(raw, &g) != nil {
			return nil, unavailable()
		}
		out.Guests = append(out.Guests, g)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}

type ridePath struct {
	ID string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
}

func (s *service) reservation(ctx context.Context, in *ridePath) (*response[Reservation], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	out := Reservation{Events: []RideEvent{}, Deliveries: []Delivery{}}
	var booking, quote []byte
	drive := DrivingEstimate{Source: "local"}
	err = tx.QueryRowContext(ctx, `SELECT id,version,pickup_at,progress,billing,booking,booked_by,
 COALESCE(driver_id::text,''),fare,archived,source,stops_done,(review_fare OR fare IS NULL OR fare ? 'pendingEstimate'),
 COALESCE(planned_meters,0), COALESCE(planned_minutes,0) FROM rides WHERE id=$1`, in.ID).Scan(
		&out.ID, &out.Version, &out.PickupAt, &out.Progress, &out.Billing, &booking, &out.BookedBy, &out.DriverID, &quote, &out.Archived, &out.Source, &out.StopsDone, &out.ReviewFare,
		&drive.DistanceMeters, &drive.DurationMinutes)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound()
	}
	if err != nil || json.Unmarshal(booking, &out.Booking) != nil {
		return nil, unavailable()
	}
	if drive.DistanceMeters > 0 && drive.DurationMinutes > 0 {
		out.PlannedDrive = &drive
	}
	if out.Source == "Trip CSV" || out.Source == "Trip CSV (Dispatch only)" {
		b := out.Booking
		out.LocalPins = s.localPins(b.Pickup, b.PickupPoint, b.Stops, b.Destination, b.DestinationPoint)
		hints := destinationHints{}
		hints.add(out.ID, len(b.Stops)+1, b.Destination, b.DestinationPlaceID, b.DestinationPoint, &out.LocalPins)
		if hints.resolve(ctx, tx) != nil {
			return nil, unavailable()
		}
	}
	if out.readPlacePoints(ctx, tx) != nil {
		return nil, unavailable()
	}
	if len(quote) > 0 && json.Unmarshal(quote, &out.Fare) != nil {
		return nil, unavailable()
	}
	out.PickupAt = out.PickupAt.In(fleetTime)
	events, err := tx.QueryContext(ctx, `SELECT version,action,occurred_at,recorded_at,
 coalesce(author,CASE WHEN action='booked' THEN $2::text ELSE '' END),
 coalesce(actor_role,''),array_to_json(changed_fields)
 FROM ride_events WHERE ride_id=$1 ORDER BY version`, in.ID, out.BookedBy)
	if err != nil {
		return nil, unavailable()
	}
	defer events.Close()
	for events.Next() {
		var e RideEvent
		var fields []byte
		if events.Scan(&e.Version, &e.Action, &e.OccurredAt, &e.RecordedAt, &e.Author, &e.Role, &fields) != nil || json.Unmarshal(fields, &e.Fields) != nil {
			return nil, unavailable()
		}
		out.Events = append(out.Events, e)
	}
	if events.Err() != nil {
		return nil, unavailable()
	}
	log, err := tx.QueryContext(ctx, `SELECT n.id,n.ride_id,n.kind,n.created_at,d.name,a.received_at
 FROM ride_notices n JOIN ride_drivers d ON d.id=n.driver_id
 LEFT JOIN ride_receipts a ON a.notice_id=n.id WHERE n.ride_id=$1 ORDER BY n.created_at DESC`, in.ID)
	if err != nil {
		return nil, unavailable()
	}
	defer log.Close()
	for log.Next() {
		var d Delivery
		if log.Scan(&d.ID, &d.RideID, &d.Kind, &d.CreatedAt, &d.Driver, &d.ReceivedAt) != nil {
			return nil, unavailable()
		}
		out.Deliveries = append(out.Deliveries, d)
	}
	if log.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}
