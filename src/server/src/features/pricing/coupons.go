package pricing

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
)

// A saved customer keeps the same identity after changing their number.
// Count guest uses by normalized phone, including the optional NANP prefix.
// The reservation already stores the contact, so no separate copy is kept.
func checkCoupon(ctx context.Context, tx *sql.Tx, id string, d Rule, q core.FareRequest) error {
	if d.MaxRedemptions == 0 && d.MaxPerUser == 0 {
		return nil
	}
	phone := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, q.GuestPhone)
	if len(phone) == 11 && phone[0] == '1' {
		phone = phone[1:]
	}
	if !q.QuoteOnly && d.MaxPerUser > 0 && q.CustomerID == "" && phone == "" {
		return core.Invalid("Select a customer or enter a phone number to apply this coupon.")
	}
	var total, individual int
	err := tx.QueryRowContext(ctx, `SELECT count(*),count(*) FILTER(WHERE
   ($3<>'' AND r.booking->>'customerId'=$3) OR
   ($4<>'' AND ($3='' OR coalesce(r.booking->>'customerId','')='') AND regexp_replace(regexp_replace(r.booking#>>'{guest,phone}','[^0-9]','','g'),'^1([0-9]{10})$','\1')=$4))
   FROM coupon_redemptions c JOIN rides r ON r.id=c.ride_id
   WHERE c.coupon_id=$1 AND c.ride_id<>$2`, id, q.RideID, q.CustomerID, phone).Scan(&total, &individual)
	if err != nil {
		return core.Unavailable()
	}
	if d.MaxRedemptions > 0 && total >= d.MaxRedemptions {
		return core.Invalid("This coupon has reached its redemption limit.")
	}
	if d.MaxPerUser > 0 && individual >= d.MaxPerUser {
		return core.Invalid("The passenger has reached the limit for this coupon.")
	}
	return nil
}

// Quote checks are advisory. Serialize the final check with all writes for
// this coupon. An idempotent retry or a reprice of the same reservation
// consumes no extra slot. A cancellation does not refill the quota.
func Redeem(ctx context.Context, tx *sql.Tx, f core.Fare, q core.FareRequest) error {
	var version int
	var data []byte
	err := tx.QueryRowContext(ctx, "SELECT version,data FROM price_rules WHERE id=$1 AND kind='coupon' AND NOT archived FOR UPDATE", f.CouponID).Scan(&version, &data)
	if err == sql.ErrNoRows || err == nil && version != f.CouponVersion {
		return core.Invalid("This coupon changed. Check the price again.")
	}
	var d Rule
	if err != nil || json.Unmarshal(data, &d) != nil {
		return core.Unavailable()
	}
	if err := checkCoupon(ctx, tx, f.CouponID, d, q); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO coupon_redemptions(coupon_id,ride_id) VALUES($1,$2) ON CONFLICT DO NOTHING", f.CouponID, q.RideID); err != nil {
		return core.Unavailable()
	}
	return nil
}
