package examples

import (
	"context"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

type NearbyDriver struct {
	ID     string `json:"id"`
	Meters int    `json:"meters"`
}

type nearbyReply struct {
	Body struct {
		Drivers []NearbyDriver `json:"drivers" nullable:"false"`
	}
}

func (l lessons) nearby(ctx context.Context, _ *struct{}) (*nearbyReply, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	// These synthetic points exist only for the duration of this query.
	rows, err := l.db.QueryContext(ctx, `
		WITH pickup AS (
			SELECT 'POINT(0 0)'::geography AS origin
		), drivers(id, position) AS (
			VALUES ('D1', 'POINT(0.01 0)'::geography),
			       ('D2', 'POINT(0.03 0)'::geography),
			       ('D3', 'POINT(0.05 0)'::geography)
		)
		SELECT id, round(ST_Distance(position, origin))::int AS meters
		FROM drivers CROSS JOIN pickup
		WHERE ST_DWithin(position, origin, 5000)
		ORDER BY meters, id`)
	if err != nil {
		return nil, huma.Error503ServiceUnavailable("distance query unavailable")
	}
	defer rows.Close()

	out := &nearbyReply{}
	out.Body.Drivers = []NearbyDriver{}
	for rows.Next() {
		var driver NearbyDriver
		if err := rows.Scan(&driver.ID, &driver.Meters); err != nil {
			return nil, huma.Error503ServiceUnavailable("invalid distance result")
		}
		out.Body.Drivers = append(out.Body.Drivers, driver)
	}
	if err := rows.Err(); err != nil {
		return nil, huma.Error503ServiceUnavailable("distance query interrupted")
	}
	return out, nil
}
