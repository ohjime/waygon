package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/ohjime/waygon/src/server/src/core"
)

type ArchiveRide struct {
	Revision
	Archived bool `json:"archived"`
	Confirm  bool `json:"confirm"`
}

func (s *service) archive(ctx context.Context, in *struct {
	ID   string `path:"id" pattern:"^RES-OW[0-9]+$" maxLength:"32"`
	Body ArchiveRide
}) (*response[Changed], error) {
	if !in.Body.Confirm {
		return nil, invalid("Confirm the change to this canceled reservation.")
	}
	action := "restored"
	if in.Body.Archived {
		action = "archived"
	}
	return s.apply(ctx, command{ID: in.ID, Revision: in.Body.Revision, Action: action})
}

func (c command) archiveRide(ctx context.Context, tx *sql.Tx) (change, error) {
	var out change
	err := tx.QueryRowContext(ctx, `UPDATE rides SET archived=$1,version=version+1,changed_at=now()
  WHERE id=$2 AND version=$3 AND progress='canceled' AND archived<>$1 RETURNING id,version`, c.Action == "archived", c.ID, c.Version).Scan(&out.ID, &out.Version)
	if err != nil {
		return out, core.WriteError(err)
	}
	return out, nil
}

func (s *service) store() core.Store { return core.Store{DB: s.db, Publish: s.changes.publish} }

type Upload struct {
	core.Request
	Bookings []Booking `json:"bookings" minItems:"1" maxItems:"50"`
	Confirm  bool      `json:"confirm"`
}

type ImportResult struct {
	IDs []string `json:"ids" nullable:"false"`
}

// Import the complete reviewed file in one transaction. A failed row leaves
// the board unchanged. Internal row keys cannot collide with client keys.
func (s *service) upload(ctx context.Context, in *struct{ Body Upload }) (*core.Response[ImportResult], error) {
	b := in.Body
	if !b.Confirm {
		return nil, invalid("Review the rows and confirm import.")
	}
	return core.Write(ctx, s.store(), "rides.import", b.RequestID, b, func(tx *sql.Tx) (ImportResult, error) {
		out := ImportResult{IDs: []string{}}
		for i, booking := range b.Bookings {
			c := command{Action: "booked", Booking: &booking, Revision: Revision{RequestID: fmt.Sprintf("file/%s/%d", b.RequestID, i)}}
			res, err := s.run(ctx, tx, c)
			if err != nil {
				var status huma.StatusError
				if errors.As(err, &status) && status.GetStatus() == 422 {
					return out, invalid(fmt.Sprintf("Row %d. %s", i+2, err))
				}
				return out, err
			}
			if _, err = tx.ExecContext(ctx, `UPDATE rides SET source='Upload' WHERE id=$1`, res.Body.ID); err != nil {
				return out, unavailable()
			}
			out.IDs = append(out.IDs, res.Body.ID)
		}
		return out, nil
	})
}

type Batch struct {
	ImportResult
	Author string    `json:"author"`
	At     time.Time `json:"at"`
}
type ImportHistory struct {
	Batches []Batch `json:"batches" nullable:"false"`
}

func (s *service) uploads(ctx context.Context, _ *struct{}) (*response[ImportHistory], error) {
	rows, err := s.db.QueryContext(ctx, `SELECT author,created_at,receipt FROM operation_log WHERE operation='rides.import' ORDER BY created_at DESC LIMIT 100`)
	if err != nil {
		return nil, unavailable()
	}
	defer rows.Close()
	out := ImportHistory{Batches: []Batch{}}
	for rows.Next() {
		var batch Batch
		var data []byte
		if rows.Scan(&batch.Author, &batch.At, &data) != nil || json.Unmarshal(data, &batch.ImportResult) != nil {
			return nil, unavailable()
		}
		out.Batches = append(out.Batches, batch)
	}
	if rows.Err() != nil {
		return nil, unavailable()
	}
	return result(out), nil
}
