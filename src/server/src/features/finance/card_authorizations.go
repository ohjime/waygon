package finance

import (
	"context"
	"database/sql"
	"errors"
	"slices"

	"github.com/ohjime/waygon/src/server/src/core"
)

// Keep pagination private. A Stripe payment method ID must never become a
// browser cursor. Fail closed rather than offer an incomplete choice of cards.
func listCards(ctx context.Context, p core.Processor, customer string) (core.ProcessorPage, error) {
	out := core.ProcessorPage{Enabled: true, Linked: true, Live: p.Live()}
	cursor := ""
	for range 10 {
		page, err := p.Inspect(ctx, "cards", customer, cursor)
		if err != nil || !page.Enabled || !page.Linked || page.Live != p.Live() {
			return out, core.Invalid("Stripe could not read this customer's saved cards. Check the restricted key permissions.")
		}
		out.Cards = append(out.Cards, page.Cards...)
		if page.Next == "" {
			return out, nil
		}
		if cursor == page.Next {
			break
		}
		cursor = page.Next
	}
	return out, core.Invalid("Stripe could not return a complete list of saved cards.")
}

func activeCard(ctx context.Context, p core.Processor, customer, choice string) (core.CardSummary, error) {
	page, err := listCards(ctx, p, customer)
	if err != nil {
		return core.CardSummary{}, err
	}
	i := slices.IndexFunc(page.Cards, func(c core.CardSummary) bool {
		return !c.Expired && c.Method != "" && c.Choice == choice && core.CardChoice(customer, c.Method) == choice
	})
	if i < 0 {
		return core.CardSummary{}, core.Invalid("This card is unavailable or expired. Refresh the customer's cards and choose again.")
	}
	return page.Cards[i], nil
}

func (s service) customerCards(ctx context.Context, p core.Processor, customer string) (*core.Response[core.ProcessorPage], error) {
	page, err := listCards(ctx, p, customer)
	if err != nil {
		return nil, err
	}
	if p.Live() {
		return core.Result(page), nil
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT ON (a.choice) a.choice,a.id,a.revoked_at IS NULL
 FROM card_authorizations a JOIN stripe_profiles p ON p.id=a.profile_id
 WHERE p.remote_id=$1 AND NOT p.live ORDER BY a.choice,a.authorized_at DESC,a.id DESC`, customer)
	if err != nil {
		return nil, core.Unavailable()
	}
	defer rows.Close()
	for rows.Next() {
		var choice, id string
		var active bool
		if rows.Scan(&choice, &id, &active) != nil {
			return nil, core.Unavailable()
		}
		for i := range page.Cards {
			if page.Cards[i].Choice == choice {
				page.Cards[i].Revision = id
				if active {
					page.Cards[i].Authorization = id
				}
			}
		}
	}
	if rows.Err() != nil {
		return nil, core.Unavailable()
	}
	return core.Result(page), nil
}

type CardPermission struct {
	core.Change
	Choice   string `json:"choice" pattern:"^[a-f0-9]{64}$"`
	Previous string `json:"previous,omitempty" maxLength:"36"`
	Action   string `json:"action" enum:"authorize,revoke"`
	Confirm  bool   `json:"confirm"`
	Live     bool   `json:"live"`
}

// Staff attest to a written agreement held by the fleet. This grant is
// independent of the consent to attach a card and is specific to one card.
const fareTerms = "One CAD payment per completed trip booked with this card, for the final fare including adjustments and taxes, until revoked."

func (s service) permission(ctx context.Context, in *struct{ Body CardPermission }) (*core.Response[core.Saved], error) {
	b := in.Body
	provider, ok := s.payment.(core.CardProcessor)
	if !ok || provider.Live() || b.Live || !b.Confirm {
		return nil, core.Invalid("Confirm the sandbox card and the customer's trip payment permission.")
	}
	return core.WriteIf(ctx, s.Store, "billing.card."+b.Action, b.RequestID, b, core.AdminWrite(ctx), func(tx *sql.Tx) (core.Saved, error) {
		var out core.Saved
		var profile, customer string
		err := tx.QueryRowContext(ctx, `SELECT p.id,p.remote_id FROM stripe_profiles p JOIN directory d ON d.id=p.customer_id
 WHERE d.id::text=$1 AND d.version=$2 AND d.kind='customer' AND NOT p.live AND p.remote_id IS NOT NULL
 AND ($3='revoke' OR (NOT d.archived AND d.data->>'status'='active')) FOR UPDATE OF p FOR SHARE OF d`, b.ID, b.Version, b.Action).Scan(&profile, &customer)
		if err != nil {
			return out, core.WriteError(err)
		}
		var previous string
		var active bool
		err = tx.QueryRowContext(ctx, `SELECT id,revoked_at IS NULL FROM card_authorizations WHERE profile_id=$1 AND choice=$2
 ORDER BY authorized_at DESC,id DESC LIMIT 1 FOR UPDATE`, profile, b.Choice).Scan(&previous, &active)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return out, core.Unavailable()
		}
		if previous != b.Previous || active != (b.Action == "revoke") {
			return out, core.Conflict()
		}
		out.Version = b.Version
		actor := core.Current(ctx).Subject
		if b.Action == "revoke" {
			err = tx.QueryRowContext(ctx, `UPDATE card_authorizations SET revoked_at=clock_timestamp(),revoked_by=$2
 WHERE id=$1 AND revoked_at IS NULL RETURNING id`, previous, actor).Scan(&out.ID)
		} else {
			card, e := activeCard(ctx, provider, customer, b.Choice)
			if e != nil {
				return out, e
			}
			err = tx.QueryRowContext(ctx, `INSERT INTO card_authorizations(profile_id,choice,brand,last_four,terms,authorized_by)
 VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, profile, b.Choice, card.Brand, card.Last4, fareTerms, actor).Scan(&out.ID)
		}
		if err != nil {
			return out, core.WriteError(err)
		}
		return out, nil
	})
}

// Verify the linked customer's specific grant on the server. Reading the
// card list neither checks the available balance nor creates a payment.
func ValidateCredit(payment core.Checkout) func(context.Context, *sql.Tx, string, string) error {
	return func(ctx context.Context, tx *sql.Tx, id, authorization string) error {
		provider, ok := payment.(core.CardProcessor)
		if !ok || provider.Live() || id == "" || authorization == "" {
			return core.Invalid("Credit needs a customer and an authorized sandbox card. Select a card or another payment method.")
		}
		if err := core.AdminWrite(ctx)(tx); err != nil {
			return err
		}
		var customer, choice string
		err := tx.QueryRowContext(ctx, `SELECT p.remote_id,a.choice FROM card_authorizations a JOIN stripe_profiles p ON p.id=a.profile_id
 JOIN directory d ON d.id=p.customer_id WHERE d.id::text=$1 AND a.id::text=$2 AND a.revoked_at IS NULL AND NOT p.live
 AND d.kind='customer' AND NOT d.archived AND d.data->>'status'='active' FOR SHARE OF d,p,a`, id, authorization).Scan(&customer, &choice)
		if errors.Is(err, sql.ErrNoRows) {
			return core.Invalid("Select a currently authorized card belonging to this passenger.")
		}
		if err != nil {
			return core.Unavailable()
		}
		_, err = activeCard(ctx, provider, customer, choice)
		return err
	}
}
