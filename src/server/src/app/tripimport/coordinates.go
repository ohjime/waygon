package tripimport

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
)

func (t trip) fingerprint() [sha256.Size]byte {
	data, _ := json.Marshal(t)
	return sha256.Sum256(data)
}

// Only accept additions. Reconstruct the previous receipt with one or both
// pins absent. An existing coordinate and every other field must still match.
func (t trip) missingPins(digest []byte) (trip, bool) {
	for _, remove := range []int{1, 2, 3} {
		prior, patch := t, t
		if remove&1 != 0 {
			prior.Booking.PickupPoint = nil
		} else {
			patch.Booking.PickupPoint = nil
		}
		if remove&2 != 0 {
			prior.Booking.DestinationPoint = nil
		} else {
			patch.Booking.DestinationPoint = nil
		}
		if patch.Booking.PickupPoint == nil && patch.Booking.DestinationPoint == nil {
			continue
		}
		sum := prior.fingerprint()
		if bytes.Equal(sum[:], digest) {
			return patch, true
		}
		// A pre-review receipt can still be used to restore coordinates.
		// Never remove a review flag from a newer receipt.
		if prior.Details.PaymentReview {
			prior.Details.PaymentReview = false
			sum = prior.fingerprint()
			if bytes.Equal(sum[:], digest) {
				return patch, true
			}
		}
	}
	return trip{}, false
}

func (b *batch) countPins(t trip) {
	if t.Booking.PickupPoint != nil {
		b.summary.PickupPins++
	}
	if t.Booking.DestinationPoint != nil {
		b.summary.DestinationPins++
	}
}

// Recheck the latest import receipt and each affected endpoint at write
// time. A dispatcher's edit or a linked place always wins.
const unpinnedImport = `id=$1 AND version=$2 AND import_data->>'id'=$3
 AND billing IN ('closed','void') AND NOT archived
 AND NOT (booking ?| ARRAY(SELECT jsonb_object_keys($4::jsonb)))
 AND NOT booking ?| array['pickupPlaceId','destinationPlaceId']`

func (b *batch) fillPins(ctx context.Context, t trip, rideID string, version int, digest []byte) error {
	patch := map[string]any{}
	var fields []string
	receipt := "coordinates-destination/"
	if p := t.Booking.PickupPoint; p != nil {
		receipt = "coordinates-pickup/"
		patch["pickupPoint"] = p
		fields = append(fields, "Pickup location")
	}
	if p := t.Booking.DestinationPoint; p != nil {
		patch["destinationPoint"] = p
		if t.Booking.Destination == "" {
			patch["destination"] = "Destination"
		}
		fields = append(fields, "Destination")
	}
	raw, err := json.Marshal(patch)
	if err != nil {
		return errDatabase
	}
	var matched bool
	if !b.options.Apply {
		err := b.tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM rides WHERE "+unpinnedImport+")",
			rideID, version, t.Details.ID, raw).Scan(&matched)
		if err != nil {
			return errDatabase
		}
	} else {
		result, err := b.tx.ExecContext(ctx, `WITH updated AS (
 UPDATE rides SET booking=booking || $4::jsonb, version=version+1, changed_at=clock_timestamp()
 WHERE `+unpinnedImport+` RETURNING id,version
)
INSERT INTO ride_events(ride_id,version,actor,request_id,fingerprint,action,occurred_at,author,actor_role,changed_fields)
 SELECT id,version,$5,$6,$7,'coordinates_imported',clock_timestamp(),$8,'Import',$9 FROM updated`,
			rideID, version, t.Details.ID, raw, actor, receipt+t.Details.ID, digest, author, fields)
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
