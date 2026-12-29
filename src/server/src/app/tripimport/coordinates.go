package tripimport

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
)

// Releases before coordinate support fingerprinted exactly this source trip
// without either point. Never treat a change to another field as a retry.
func (t trip) matchesBeforePins(digest []byte) bool {
	if t.Booking.PickupPoint == nil && t.Booking.DestinationPoint == nil {
		return false
	}
	t.Booking.PickupPoint, t.Booking.DestinationPoint = nil, nil
	raw, _ := json.Marshal(t)
	previous := sha256.Sum256(raw)
	return bytes.Equal(digest, previous[:])
}

func (b *batch) countPins(t trip) {
	if t.Booking.PickupPoint != nil {
		b.summary.PickupPins++
	}
	if t.Booking.DestinationPoint != nil {
		b.summary.DestinationPins++
	}
}

// Only the original import revision qualifies. Recheck eligibility inside the
// write, so a concurrent edit wins. The audit contains field names only.
const unpinnedImport = `id=$1 AND version=$2 AND import_data->>'id'=$3
 AND billing IN ('closed','void') AND NOT archived
 AND NOT booking ?| array['pickupPoint','destinationPoint','pickupPlaceId','destinationPlaceId']`

func (b *batch) fillPins(ctx context.Context, t trip, rideID string, version int, digest []byte) error {
	var matched bool
	if !b.options.Apply {
		err := b.tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM rides WHERE "+unpinnedImport+")",
			rideID, version, t.Details.ID).Scan(&matched)
		if err != nil {
			return errDatabase
		}
	} else {
		patch := map[string]any{}
		var fields []string
		if p := t.Booking.PickupPoint; p != nil {
			patch["pickupPoint"] = p
			fields = append(fields, "Pickup location")
		}
		if p := t.Booking.DestinationPoint; p != nil {
			patch["destinationPoint"] = p
			if t.Booking.Destination == "" {
				patch["destination"] = fmt.Sprintf("%g, %g", p.Latitude, p.Longitude)
			}
			fields = append(fields, "Destination")
		}
		raw, err := json.Marshal(patch)
		if err != nil {
			return errDatabase
		}
		result, err := b.tx.ExecContext(ctx, `WITH updated AS (
 UPDATE rides SET booking=booking || $4::jsonb, version=version+1, changed_at=clock_timestamp()
 WHERE `+unpinnedImport+` RETURNING id,version
)
INSERT INTO ride_events(ride_id,version,actor,request_id,fingerprint,action,occurred_at,author,actor_role,changed_fields)
 SELECT id,version,$5,$6,$7,'coordinates_imported',clock_timestamp(),$8,'Import',$9 FROM updated`,
			rideID, version, t.Details.ID, raw, actor, "coordinates/"+t.Details.ID, digest, author, fields)
		if err != nil {
			return errDatabase
		}
		n, err := result.RowsAffected()
		if err != nil {
			return errDatabase
		}
		matched = n == 1
	}
	if !matched {
		b.summary.Skipped++
		return nil
	}
	b.countPins(t)
	b.summary.PinsAdded++
	return nil
}
