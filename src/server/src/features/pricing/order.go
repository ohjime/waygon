package pricing

import (
	"context"
	"database/sql"
	"github.com/ohjime/waygon/src/server/src/core"
)

type ServiceOrder struct {
	core.Request
	Levels []core.Saved `json:"levels" minItems:"1" maxItems:"1000"`
}

func (s service) order(ctx context.Context, in *struct{ Body ServiceOrder }) (*core.Response[core.Saved], error) {
	b := in.Body
	return core.Write(ctx, s.Store, "pricing.order", b.RequestID, b, func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(7170011)"); err != nil {
			return out, core.Unavailable()
		}
		var count int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM price_rules WHERE kind='service' AND NOT archived").Scan(&count); err != nil {
			return out, core.Unavailable()
		}
		if count != len(b.Levels) {
			return out, core.Conflict()
		}
		// Each version increments once, so stale and duplicate IDs roll back together.
		seen := map[string]bool{}
		for i, level := range b.Levels {
			if seen[level.ID] {
				return out, core.Invalid("Include each service once.")
			}
			seen[level.ID] = true
			err := tx.QueryRowContext(ctx, "UPDATE price_rules SET sort_order=$1,version=version+1 WHERE kind='service' AND NOT archived AND id::text=$2 AND version=$3 RETURNING id,version", i, level.ID, level.Version).Scan(&out.ID, &out.Version)
			if err != nil {
				return out, core.WriteError(err)
			}
		}
		return out, nil
	})
}
