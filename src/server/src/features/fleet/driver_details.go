package fleet

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type DriverDocument struct {
	Type    string `json:"type" minLength:"1" maxLength:"60"`
	Number  string `json:"number,omitempty" maxLength:"80"`
	Expires string `json:"expires,omitempty" maxLength:"10"`
}

type DriverDetails struct {
	City        string           `json:"city,omitempty" maxLength:"100"`
	State       string           `json:"state,omitempty" maxLength:"80"`
	PostalCode  string           `json:"postalCode,omitempty" maxLength:"20"`
	LockProfile bool             `json:"lockProfile,omitempty"`
	Number      string           `json:"number,omitempty" maxLength:"64"`
	Employment  string           `json:"employment,omitempty" enum:"Employee,Contractor"`
	FullTime    bool             `json:"fullTime,omitempty"`
	Hired       string           `json:"hired,omitempty" maxLength:"10"`
	Supervisor  string           `json:"supervisor,omitempty" maxLength:"120"`
	Notes       string           `json:"notes,omitempty" maxLength:"2000"`
	CDL         bool             `json:"cdl,omitempty"`
	Smoking     bool             `json:"smoking,omitempty"`
	Pets        bool             `json:"pets,omitempty"`
	Packages    bool             `json:"packages,omitempty"`
	Documents   []DriverDocument `json:"documents,omitempty" maxItems:"30" nullable:"false"`
	Commission  *core.Commission `json:"commission,omitempty"`
}

type DriverRecord struct {
	Member
	Details   DriverDetails `json:"details"`
	Photo     string        `json:"photo"`
	VehicleID string        `json:"vehicleId"`
}

func (s service) driverRecord(ctx context.Context, in *struct {
	ID string `path:"id" maxLength:"36"`
}) (*core.Response[DriverRecord], error) {
	var out DriverRecord
	var profile, details []byte
	err := s.DB.QueryRowContext(ctx, `SELECT id,version,role,username,disabled,subject IS NULL,profile,
    driver_details,driver_photo,coalesce(preferences->>'vehicleId','')
    FROM fleet_members WHERE id::text=$1 AND role='driver'`, in.ID).Scan(
		&out.ID, &out.Version, &out.Role, &out.Username, &out.Disabled, &out.Pending, &profile, &details, &out.Photo, &out.VehicleID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, huma.Error404NotFound("Driver not found.")
	}
	if err != nil || json.Unmarshal(profile, &out.Profile) != nil || json.Unmarshal(details, &out.Details) != nil {
		return nil, core.Unavailable()
	}
	if out.Profile.Name == "" {
		out.Profile.Name = out.Username
	}
	return core.Result(out), nil
}

type DriverPhoto struct {
	ContentType string `header:"Content-Type"`
	Body        []byte
}

// Declare the wire types explicitly. Huma's default schema for []byte
// describes a base64 JSON string, while a browser loads this as a raster.
func photoOperation(op *huma.Operation) {
	op.OperationID = "get-driver-photo"
	op.Summary = "Get a driver profile photo"
	file := &huma.MediaType{Schema: &huma.Schema{Type: "string", Format: "binary"}}
	op.Responses = map[string]*huma.Response{
		"200": {Description: "Driver photo", Content: map[string]*huma.MediaType{"image/png": file, "image/jpeg": file}},
	}
}

// The roster supplies an authenticated lazy-image URL. A list refresh never
// downloads a full set of photos or private driver details.
func (s service) driverPhoto(ctx context.Context, in *struct {
	ID string `path:"id" maxLength:"36"`
}) (*DriverPhoto, error) {
	var photo string
	err := s.DB.QueryRowContext(ctx, "SELECT driver_photo FROM fleet_members WHERE id::text=$1 AND role='driver'", in.ID).Scan(&photo)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && photo == "") {
		return nil, huma.Error404NotFound("Driver photo not found.")
	}
	mime, encoded, ok := strings.Cut(photo, ",")
	if err != nil || !ok || (mime != "data:image/png;base64" && mime != "data:image/jpeg;base64") {
		return nil, core.Unavailable()
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, core.Unavailable()
	}
	return &DriverPhoto{ContentType: strings.TrimSuffix(strings.TrimPrefix(mime, "data:"), ";base64"), Body: raw}, nil
}

func (d DriverDetails) validate() error {
	validDate := func(v string) bool { _, err := time.Parse(time.DateOnly, v); return v == "" || err == nil }
	if !validDate(d.Hired) {
		return core.Invalid("Check the hire date.")
	}
	for _, doc := range d.Documents {
		if strings.TrimSpace(doc.Type) == "" || !validDate(doc.Expires) {
			return core.Invalid("Check the document type and expiration date.")
		}
	}
	return nil
}

// Keep photos, private notes and vehicle changes out of the roster and the
// idempotency receipt. A stale link rolls back the entire driver edit.
func (b MemberChange) saveDetails(ctx context.Context, tx *sql.Tx, saved core.Saved) (core.Saved, error) {
	if b.Role != "driver" {
		return saved, nil
	}
	if b.Details != nil {
		if err := b.Details.validate(); err != nil {
			return saved, err
		}
		if b.Details.Commission != nil {
			cfg, err := core.Settings(ctx, tx)
			if err != nil {
				return saved, err
			}
			if !cfg.Billing.Commission.Enabled {
				var unchanged bool
				rates, _ := json.Marshal(b.Details.Commission)
				if tx.QueryRowContext(ctx, `SELECT coalesce(driver_details->'commission'=$2::jsonb,false) FROM fleet_members WHERE id=$1`, saved.ID, rates).Scan(&unchanged) != nil {
					return saved, core.Unavailable()
				}
				if !unchanged {
					return saved, core.Invalid("Commissions are disabled for this fleet.")
				}
			}
		}
		data, _ := json.Marshal(b.Details)
		if _, err := tx.ExecContext(ctx, "UPDATE fleet_members SET driver_details=$1 WHERE id=$2", data, saved.ID); err != nil {
			return saved, core.WriteError(err)
		}
	}
	if b.Photo != nil {
		photo, err := safeImage(*b.Photo, 320, 320, 71000)
		if err != nil {
			return saved, err
		}
		if _, err = tx.ExecContext(ctx, "UPDATE fleet_members SET driver_photo=$1 WHERE id=$2", photo, saved.ID); err != nil {
			return saved, core.WriteError(err)
		}
	}
	if b.Vehicles != nil {
		if err := b.Vehicles.apply(ctx, tx, saved.ID, b.Disabled); err != nil {
			return saved, err
		}
	}
	return saved, nil
}
