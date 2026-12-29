package rides

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Some legacy exports recorded the pickup selection but never a drop-off
// position for scheduled trips. A return journey can supply a display hint.
// Batch assigned trips together. The Dispatch board never runs this query.
type destinationHints map[string]hintTarget
type hintTarget struct {
	index int
	pins  *[]LocalPin
}

func (h destinationHints) add(id string, index int, address, placeID string, point *core.Point, pins *[]LocalPin) {
	if point != nil || placeID != "" || !strings.Contains(address, ",") || len(strings.TrimSpace(address)) < 12 {
		return
	}
	for _, pin := range *pins {
		if pin.Index == index {
			return // a local civic match takes precedence
		}
	}
	h[id] = hintTarget{index, pins}
}

func (h destinationHints) resolve(ctx context.Context, tx *sql.Tx) error {
	if len(h) == 0 {
		return nil
	}
	ids := make([]string, 0, len(h))
	for id := range h {
		ids = append(ids, id)
	}
	// Exact full address and same rider, using only the fleet's imported
	// pickup pins. Actual driver arrival and drop-off GPS samples can be
	// well away from the booked address. Never reuse a Google place result.
	rows, err := tx.QueryContext(ctx, `SELECT d.id, prior.point
 FROM rides d CROSS JOIN LATERAL (
   SELECT p.booking->'pickupPoint' AS point FROM rides p
   WHERE p.import_data IS NOT NULL AND NOT p.archived AND p.id<>d.id
     AND p.booking->>'customerId'=d.booking->>'customerId'
     AND lower(btrim(p.booking->>'pickup'))=lower(btrim(d.booking->>'destination'))
     AND p.booking ? 'pickupPoint' AND coalesce(p.booking->>'pickupPlaceId','')=''
   ORDER BY p.pickup_at DESC,p.id DESC LIMIT 32
 ) prior WHERE d.id=ANY($1) AND d.import_data IS NOT NULL
   AND coalesce(d.booking->>'customerId','')<>''`, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	points := make(map[string][]core.Point, len(h))
	for rows.Next() {
		var id string
		var data []byte
		if err := rows.Scan(&id, &data); err != nil {
			return err
		}
		var p core.Point
		if json.Unmarshal(data, &p) == nil && (p.Latitude != 0 || p.Longitude != 0) && math.Abs(p.Latitude) <= 90 && math.Abs(p.Longitude) <= 180 {
			points[id] = append(points[id], p)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for id, candidates := range points {
		if p := matchingPickup(candidates); p != nil {
			target := h[id]
			*target.pins = append(*target.pins, LocalPin{Index: target.index, Point: *p})
		}
	}
	return nil
}

// Keep a real selection, never an average between different entrances.
// Accept a single exact match. If there are several, require at least 75%
// to agree within 75 metres and prefer the most central of those pins.
func matchingPickup(points []core.Point) *core.Point {
	var best *core.Point
	var most int
	var shortest float64
	for _, p := range points {
		longitudeScale := 111320 * math.Cos(p.Latitude*math.Pi/180)
		n, total := 0, 0.0
		for _, q := range points {
			d := math.Hypot((p.Latitude-q.Latitude)*111320, (p.Longitude-q.Longitude)*longitudeScale)
			if d <= 75 {
				n++
				total += d
			}
		}
		if n*4 >= len(points)*3 && (n > most || n == most && total < shortest) {
			best, most, shortest = &p, n, total
		}
	}
	return best
}
