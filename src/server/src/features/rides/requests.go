package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/mail"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

// Public widgets create review requests only. They cannot search existing
// customers, see fleet settings, trigger assignment or create payable rides.
type PublicService struct {
	OnDemandOnly bool             `json:"onDemandOnly,omitempty"`
	Inputs       []core.RideInput `json:"inputs,omitempty" nullable:"false"`
	ID           string           `json:"id"`
	Name         string           `json:"name"`
	Capacity     int              `json:"capacity"`
	AdvanceDays  int              `json:"advanceDays"`
	LeadMinutes  int              `json:"leadMinutes"`
}
type Schedule struct {
	PhoneOptional bool            `json:"phoneOptional,omitempty"`
	Logo          string          `json:"logo,omitempty"`
	Company       string          `json:"company"`
	Phone         string          `json:"phone"`
	Theme         string          `json:"theme"`
	OpenMinute    int             `json:"openMinute"`
	CloseMinute   int             `json:"closeMinute"`
	FleetNow      time.Time       `json:"fleetNow"`
	Services      []PublicService `json:"services" nullable:"false"`
}
type channelPath struct {
	Channel string `path:"channel" enum:"customer,concierge"`
}

func availableWidget(ctx context.Context, tx *sql.Tx, channel string) (Schedule, error) {
	config, err := core.Settings(ctx, tx)
	if err != nil {
		return Schedule{}, err
	}
	widget := config.CustomerWidget
	if channel == "concierge" {
		widget = config.ConciergeWidget
	}
	if !widget.Enabled {
		return Schedule{}, huma.Error404NotFound("Online requests are closed.")
	}
	return Schedule{PhoneOptional: config.PhoneOptional, Company: config.Company, Phone: config.Phone, Theme: widget.Theme, OpenMinute: config.OpenMinute, CloseMinute: config.CloseMinute, FleetNow: time.Now().In(fleetTime), Services: []PublicService{}}, nil
}

const retail = `kind='service' AND NOT archived AND coalesce(data->>'corporate','false')='false' AND coalesce(data->>'dispatchOnly','false')='false'`

func (s *service) schedule(ctx context.Context, in *channelPath) (*response[Schedule], error) {
	tx, err := s.snapshot(ctx)
	if err != nil {
		return nil, unavailable()
	}
	defer tx.Rollback()
	out, err := availableWidget(ctx, tx, in.Channel)
	if err != nil {
		return nil, err
	}
	if err := tx.QueryRowContext(ctx, "SELECT coalesce(branding->>'logo','') FROM fleet_settings WHERE singleton").Scan(&out.Logo); err != nil {
		return nil, unavailable()
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,data->>'name',data->>'capacity',coalesce(data->>'advanceDays','0'),coalesce(data->>'leadMinutes','0'),coalesce(data->>'onDemandOnly','false'),data->'inputs' FROM price_rules WHERE `+retail+` ORDER BY sort_order,lower(data->>'name'),id`)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var level PublicService
		var fields []byte
		if rows.Scan(&level.ID, &level.Name, &level.Capacity, &level.AdvanceDays, &level.LeadMinutes, &level.OnDemandOnly, &fields) != nil || len(fields) > 0 && json.Unmarshal(fields, &level.Inputs) != nil {
			return nil, unavailable()
		}
		out.Services = append(out.Services, level)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}

// Supplied contact details are an assertion to review, never authorization.
type Booker struct {
	Organization string `json:"organization" minLength:"1" maxLength:"120"`
	Name         string `json:"name" minLength:"1" maxLength:"120"`
	Email        string `json:"email" maxLength:"254"`
}
type BookingRequest struct {
	OnDemand bool          `json:"onDemand,omitempty"`
	Answers  []core.Answer `json:"answers,omitempty" nullable:"false" maxItems:"15"`
	Booker   *Booker       `json:"booker,omitempty"`
	core.Request
	Guest       Guest  `json:"guest"`
	PickupLocal string `json:"pickupLocal" minLength:"16" maxLength:"16"`
	Pickup      string `json:"pickup" minLength:"1" maxLength:"300"`
	Destination string `json:"destination" minLength:"1" maxLength:"300"`
	Passengers  int    `json:"passengers" minimum:"1" maximum:"50"`
	ServiceID   string `json:"serviceId" minLength:"1" maxLength:"36"`
	Notes       string `json:"notes,omitempty" maxLength:"500"`
}

func (s *service) submit(ctx context.Context, in *struct {
	Channel string `path:"channel" enum:"customer,concierge"`
	Body    BookingRequest
}) (*core.Response[core.Saved], error) {
	b := in.Body
	b.Guest.ExternalID = ""
	if in.Channel == "concierge" {
		if b.Booker == nil {
			return nil, invalid("Add the organization and booking contact.")
		}
		who := b.Booker
		who.Name, who.Organization, who.Email = strings.TrimSpace(who.Name), strings.TrimSpace(who.Organization), strings.TrimSpace(who.Email)
		if a, err := mail.ParseAddress(who.Email); err != nil || a.Address != who.Email || who.Name == "" || who.Organization == "" {
			return nil, invalid("Enter an organization, your name and a valid work email.")
		}
	} else if b.Booker != nil {
		return nil, invalid("Use the concierge form to book for another passenger.")
	}
	booking := Booking{Guest: b.Guest, PickupLocal: b.PickupLocal, Pickup: b.Pickup, Destination: b.Destination, Passengers: b.Passengers, CustomerNotes: b.Notes}
	booking.Answers = b.Answers
	if b.OnDemand {
		booking.PickupLocal = time.Now().In(fleetTime).Format("2006-01-02T15:04")
	}
	booking.ServiceID = b.ServiceID
	at, err := booking.validate(nil)
	if err != nil {
		return nil, err
	}
	if booking.Destination == "" {
		return nil, invalid("Enter the destination.")
	}
	ctx = core.WithActor(ctx, core.Actor{Subject: "public/" + in.Channel, Name: "Online request"})
	var hours Schedule
	check := func(tx *sql.Tx) error {
		var err error
		hours, err = availableWidget(ctx, tx, in.Channel)
		return err
	}
	return core.WriteIf(ctx, s.store(), "schedule."+in.Channel, b.RequestID, b, check, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		if booking.Guest.Phone == "" && (!hours.PhoneOptional || (booking.Guest.Email == "" && b.Booker == nil)) {
			return out, invalid("Enter a passenger phone number or a permitted email contact.")
		}
		var capacity, days, minutes int
		var immediate bool
		var inputs []byte
		var fields []core.RideInput
		err := tx.QueryRowContext(ctx, `SELECT data->>'name',data->>'defaultPayment',data->>'capacity',coalesce(data->>'advanceDays','0'),coalesce(data->>'leadMinutes','0'),coalesce(data->>'onDemandOnly','false'),data->'inputs' FROM price_rules WHERE `+retail+` AND id::text=$1 FOR SHARE`, b.ServiceID).Scan(&booking.Service, &booking.Payment, &capacity, &days, &minutes, &immediate, &inputs)
		if err != nil || capacity < b.Passengers {
			return out, invalid("Choose a service with enough seats.")
		}
		if len(inputs) > 0 && json.Unmarshal(inputs, &fields) != nil {
			return out, unavailable()
		}
		if err := core.CheckAnswers(fields, b.Answers, b.Passengers); err != nil {
			return out, err
		}
		if immediate && !b.OnDemand || b.OnDemand && minutes > 0 {
			return out, invalid("Check whether the service allows this pickup time.")
		}
		minute := at.Hour()*60 + at.Minute()
		now := hours.FleetNow
		if minute < hours.OpenMinute || minute >= hours.CloseMinute || !b.OnDemand && at.Before(now.Add(time.Duration(minutes)*time.Minute)) || (days > 0 && at.After(now.AddDate(0, 0, days))) {
			return out, invalid("Choose a future pickup within the service hours and booking window.")
		}
		if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(7170013)`); err != nil {
			return out, unavailable()
		}
		var full bool
		if tx.QueryRowContext(ctx, `SELECT count(*) >= 500 FROM ride_requests WHERE decision='pending'`).Scan(&full) != nil {
			return out, unavailable()
		}
		if full {
			return out, huma.Error429TooManyRequests("Online requests are full. Please call the fleet.")
		}
		data, _ := json.Marshal(booking)
		booker, _ := json.Marshal(b.Booker)
		err = tx.QueryRowContext(ctx, `INSERT INTO ride_requests(channel,booking,booker) VALUES($1,$2,$3) RETURNING id,1`, in.Channel, data, booker).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, unavailable()
		}
		return out, nil
	})
}

type Intake struct {
	Booker      *Booker   `json:"booker,omitempty"`
	ID          string    `json:"id"`
	Channel     string    `json:"channel"`
	Booking     Booking   `json:"booking"`
	RequestedAt time.Time `json:"requestedAt"`
	Decision    string    `json:"decision"`
	RideID      string    `json:"rideId"`
	ReviewedBy  string    `json:"reviewedBy"`
}
type Inbox struct {
	Requests []Intake `json:"requests" nullable:"false"`
}

func (s *service) inbox(ctx context.Context, _ *struct{}) (*response[Inbox], error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,channel,booking,coalesce(booker,'null'::jsonb),requested_at,decision,coalesce(ride_id,''),coalesce(reviewed_by,'') FROM ride_requests
 WHERE decision='pending' OR reviewed_at>now()-interval '30 days' ORDER BY (decision='pending') DESC,requested_at DESC LIMIT 600`)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	out := Inbox{Requests: []Intake{}}
	for rows.Next() {
		var b Intake
		var data, booker []byte
		if rows.Scan(&b.ID, &b.Channel, &data, &booker, &b.RequestedAt, &b.Decision, &b.RideID, &b.ReviewedBy) != nil || json.Unmarshal(data, &b.Booking) != nil || json.Unmarshal(booker, &b.Booker) != nil {
			return nil, unavailable()
		}
		out.Requests = append(out.Requests, b)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}

type DeclineRequest struct {
	core.Request
	ID      string `json:"id" minLength:"1" maxLength:"36"`
	Confirm bool   `json:"confirm"`
}

func (s *service) decline(ctx context.Context, in *struct{ Body DeclineRequest }) (*core.Response[core.Saved], error) {
	b := in.Body
	if !b.Confirm {
		return nil, invalid("Confirm declining the request.")
	}
	return core.Write(ctx, s.store(), "schedule.decline", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		err := tx.QueryRowContext(ctx, `UPDATE ride_requests SET decision='declined',reviewed_at=clock_timestamp(),reviewed_by=$2 WHERE id::text=$1 AND decision='pending' RETURNING id,2`, b.ID, current(ctx).Name).Scan(&out.ID, &out.Version)
		if err != nil {
			return out, core.WriteError(err)
		}
		return out, nil
	})
}

func (c command) acceptRequest(ctx context.Context, tx *sql.Tx, id string) error {
	var source string
	err := tx.QueryRowContext(ctx, `UPDATE ride_requests SET decision='booked',ride_id=$2,reviewed_at=clock_timestamp(),reviewed_by=$3
 WHERE id::text=$1 AND decision='pending' RETURNING initcap(channel)`, c.IntakeID, id, current(ctx).Name).Scan(&source)
	if err != nil {
		return core.WriteError(err)
	}
	if _, err = tx.ExecContext(ctx, `UPDATE rides SET source=$1 WHERE id=$2`, source, id); err != nil {
		return unavailable()
	}
	return nil
}
