package fleet

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type Contact struct {
	Name      string `json:"name" minLength:"1" maxLength:"120"`
	LastName  string `json:"lastName,omitempty" maxLength:"80"`
	Phone     string `json:"phone,omitempty" maxLength:"32"`
	Email     string `json:"email,omitempty" maxLength:"254"`
	Reference string `json:"reference,omitempty" maxLength:"100"`
}

type Entry struct {
	Contact
	Address           string   `json:"address,omitempty" maxLength:"300"`
	Notes             string   `json:"notes,omitempty" maxLength:"1000"`
	Status            string   `json:"status" enum:"active,pending,suspended"`
	AccountID         string   `json:"accountId,omitempty" maxLength:"36"`
	SettlementMethods []string `json:"settlementMethods,omitempty" nullable:"false" maxItems:"3"`
	Make              string   `json:"make,omitempty" maxLength:"64"`
	Model             string   `json:"model,omitempty" maxLength:"64"`
	Year              int      `json:"year,omitempty" minimum:"0" maximum:"2100"`
	Plate             string   `json:"plate,omitempty" maxLength:"24"`
	Color             string   `json:"color,omitempty" maxLength:"32"`
	Capacity          int      `json:"capacity,omitempty" minimum:"0" maximum:"50"`
	DriverID          string   `json:"driverId,omitempty" maxLength:"36"`
}

type Record struct {
	core.Saved
	Kind      string    `json:"kind" enum:"customer,account,vehicle,affiliate"`
	Archived  bool      `json:"archived"`
	Creator   string    `json:"creator"`
	ChangedAt time.Time `json:"changedAt"`
	Data      Entry     `json:"data"`
}

type Directory struct {
	Records []Record `json:"records" nullable:"false"`
}

func (s service) directory(ctx context.Context, in *struct {
	Kind string `query:"kind" enum:"customer,account,vehicle,affiliate"`
}) (*core.Response[Directory], error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id,version,kind,archived,creator,changed_at,data FROM directory WHERE $1='' OR kind=$1 ORDER BY lower(data->>'name'),id`, in.Kind)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	out := Directory{Records: []Record{}}
	for rows.Next() {
		var r Record
		var data []byte
		if rows.Scan(&r.ID, &r.Version, &r.Kind, &r.Archived, &r.Creator, &r.ChangedAt, &data) != nil || json.Unmarshal(data, &r.Data) != nil {
			return nil, core.Unavailable()
		}
		out.Records = append(out.Records, r)
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(out), nil
}

type DirectoryChange struct {
	core.Change
	Kind     string `json:"kind" enum:"customer,account,vehicle,affiliate"`
	Archived bool   `json:"archived"`
	Data     Entry  `json:"data"`
}

func (b DirectoryChange) validate(ctx context.Context, tx *sql.Tx) error {
	d := b.Data
	if d.Name == "" || (b.ID == "") != (b.Version == 0) || (b.Archived && b.ID == "") {
		return core.Invalid("Enter a name and check the record version.")
	}
	if err := validateContact(d.Email, d.Phone); err != nil {
		return err
	}
	if b.Archived {
		return nil
	}
	switch b.Kind {
	case "customer":
		if d.Phone == "" || d.LastName == "" || len([]rune(d.Name)) > 80 {
			return core.Invalid("Customers need a phone number, first name and last name.")
		}
		if d.AccountID != "" {
			var ok bool
			if err := tx.QueryRowContext(ctx, `SELECT true FROM directory WHERE kind='account' AND id::text=$1 AND NOT archived AND data->>'status'='active' FOR SHARE`, d.AccountID).Scan(&ok); err != nil {
				return core.Invalid("Choose an active corporate account.")
			}
		}
	case "account":
		if len(d.SettlementMethods) == 0 {
			return core.Invalid("Choose one or more settlement methods.")
		}
		for _, m := range d.SettlementMethods {
			if m != "Cash" && m != "External" && m != "Invoice" {
				return core.Invalid("Choose a supported settlement method.")
			}
		}
	case "vehicle":
		if strings.TrimSpace(d.Make) == "" || strings.TrimSpace(d.Model) == "" || strings.TrimSpace(d.Plate) == "" || d.Year < 1900 || d.Capacity < 1 {
			return core.Invalid("Enter make, model, year, plate and seating capacity.")
		}
		if d.DriverID != "" {
			var ok bool
			if tx.QueryRowContext(ctx, `SELECT true FROM fleet_members WHERE id::text=$1 AND role='driver' AND NOT disabled`, d.DriverID).Scan(&ok) != nil {
				return core.Invalid("Choose an active driver.")
			}
		}
	case "affiliate":
		if d.Email == "" {
			return core.Invalid("Enter an invitation email.")
		}
	}
	return nil
}

func (s service) saveEntry(ctx context.Context, in *struct{ Body DirectoryChange }) (*core.Response[core.Saved], error) {
	b := in.Body
	b.Data.Name = strings.TrimSpace(b.Data.Name)
	b.Data.LastName = strings.TrimSpace(b.Data.LastName)
	b.Data.Email = strings.TrimSpace(b.Data.Email)
	b.Data.Phone = strings.TrimSpace(b.Data.Phone)
	return core.Write(ctx, s.Store, "directory."+b.Kind, b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var saved core.Saved
		if err := b.validate(ctx, tx); err != nil {
			return saved, err
		}
		data, _ := json.Marshal(b.Data)
		var row *sql.Row
		if b.ID == "" {
			row = tx.QueryRowContext(ctx, `INSERT INTO directory(kind,data,creator) VALUES($1,$2,$3) RETURNING id,version`, b.Kind, data, core.Current(ctx).Name)
		} else {
			row = tx.QueryRowContext(ctx, `UPDATE directory SET version=version+1,archived=$1,data=$2,changed_at=clock_timestamp() WHERE kind=$3 AND id::text=$4 AND version=$5 RETURNING id,version`, b.Archived, data, b.Kind, b.ID, b.Version)
		}
		if err := row.Scan(&saved.ID, &saved.Version); err != nil {
			return saved, core.WriteError(err)
		}
		if b.Kind == "vehicle" && b.ID != "" {
			var busy bool
			if tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM ride_drivers WHERE vehicle_id=$1 AND last_seen>now()-interval '45 seconds')`, b.ID).Scan(&busy) != nil {
				return saved, core.Unavailable()
			}
			if busy {
				return saved, huma.Error409Conflict("Take the driver offline before changing an in-use vehicle.")
			}
			if b.Archived || b.Data.Status != "active" {
				if _, err := tx.ExecContext(ctx, `UPDATE ride_drivers SET vehicle_id=NULL WHERE vehicle_id=$1`, b.ID); err != nil {
					return saved, core.Unavailable()
				}
			}
		}
		return saved, nil
	})
}
