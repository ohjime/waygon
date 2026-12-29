package tripimport

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
)

// An individual fare is not a tariff. Use an editable flat starter price
// in CAD cents, including for routes with no legacy mileage.
const starterCents = 2500

type level struct {
	id   string
	rule pricing.Rule
}

type prices struct {
	services map[string]level
	pairs    map[[2]string]bool
	names    map[string]bool
}

func (b *batch) loadPrices(ctx context.Context) error {
	b.prices = prices{services: map[string]level{}, pairs: map[[2]string]bool{}, names: map[string]bool{}}
	rows, err := b.tx.QueryContext(ctx, `SELECT id,kind,data FROM price_rules WHERE NOT archived AND kind IN ('service','group')`)
	if err != nil {
		return errDatabase
	}
	defer rows.Close()
	for rows.Next() {
		var id, kind string
		var raw []byte
		var rule pricing.Rule
		if rows.Scan(&id, &kind, &raw) != nil || json.Unmarshal(raw, &rule) != nil {
			return errDatabase
		}
		name := strings.ToLower(strings.TrimSpace(rule.Name))
		if kind == "service" {
			b.prices.services[name] = level{id, rule}
		} else {
			b.prices.names[name] = true
			if rule.ServiceID != "" {
				b.prices.pairs[[2]string{rule.ServiceID, rule.AccountID}] = true
			}
		}
	}
	if rows.Err() != nil {
		return errDatabase
	}
	return nil
}

func (b *batch) addRule(ctx context.Context, kind string, d pricing.Rule) (string, error) {
	if !b.options.Apply {
		return rand.Text(), nil
	}
	raw, err := json.Marshal(d)
	if err != nil {
		return "", errDatabase
	}
	var id string
	if err := b.tx.QueryRowContext(ctx, `INSERT INTO price_rules(kind,data) VALUES($1,$2) RETURNING id`, kind, raw).Scan(&id); err != nil {
		return "", errors.New("could not add pricing — check for a concurrent catalog change and preview again")
	}
	return id, nil
}

// Respect existing group links, specific and general rates, including zone
// rules. A matching service keeps its configuration and its active ID.
func (b *batch) priceService(ctx context.Context, name string, account *identity) (string, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	p := &b.prices
	l, ok := p.services[key]
	if !ok {
		l.rule = pricing.Rule{Name: name, DefaultPayment: "External", Capacity: 50, RoundTrip: true,
			DispatchOnly: true, AccountInvoices: true, Description: "Imported service. Review the starting fare before quoting.",
			Rates: &core.Rates{Mode: "flat", Base: starterCents}}
		var err error
		l.id, err = b.addRule(ctx, "service", l.rule)
		if err != nil {
			return "", err
		}
		p.services[key] = l
		b.summary.Services++
	}
	pair := [2]string{l.id, account.id}
	if account.id == "" || account.disabled || l.rule.RateGroupID != "" || p.pairs[pair] || p.pairs[[2]string{l.id, ""}] {
		return l.id, nil
	}
	p.pairs[pair] = true
	if !account.created {
		var linked bool
		if err := b.tx.QueryRowContext(ctx, `SELECT coalesce(data->>'rateGroupId','')<>'' FROM directory WHERE id::text=$1 AND kind='account'`, account.id).Scan(&linked); err != nil {
			return "", errDatabase
		}
		if linked {
			return l.id, nil
		}
	}
	if l.rule.Rates == nil {
		return "", errDatabase
	}
	title := []rune(l.rule.Name + " · " + account.name)
	groupName := string(title[:min(len(title), 120)])
	for n := 2; p.names[strings.ToLower(groupName)]; n++ {
		suffix := fmt.Sprintf(" (%d)", n)
		groupName = string(title[:min(len(title), 120-len(suffix))]) + suffix
	}
	p.names[strings.ToLower(groupName)] = true
	group := pricing.Rule{Name: groupName, ServiceID: l.id, AccountID: account.id, Rates: l.rule.Rates}
	if _, err := b.addRule(ctx, "group", group); err != nil {
		return "", err
	}
	b.summary.AccountRates++
	return l.id, nil
}

// Only read the service and payer keys already present on imported rides.
// Historical bookings, source receipts, fares and accounts are immutable.
func importPrices(ctx context.Context, db *sql.DB, opts Options) (Summary, error) {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: !opts.Apply})
	if err != nil {
		return Summary{}, errDatabase
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(7170012)"); err != nil {
		return Summary{}, errDatabase
	}
	b := batch{options: opts, tx: tx}
	if err := b.loadPrices(ctx); err != nil {
		return Summary{}, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT DISTINCT (r.booking->>'service') COLLATE "C",coalesce(a.id::text,''),coalesce(a.data->>'name','')
 FROM rides r LEFT JOIN directory a ON a.id::text=r.booking->>'accountId' AND a.kind='account'
   AND NOT a.archived AND a.data->>'status'='active'
 WHERE r.import_data IS NOT NULL AND NOT r.archived AND trim(r.booking->>'service')<>''
   AND NOT r.booking ? 'serviceId' ORDER BY 1,2`)
	if err != nil {
		return Summary{}, errDatabase
	}
	defer rows.Close()
	type item struct {
		name    string
		account identity
	}
	var list []item
	for rows.Next() {
		var i item
		if rows.Scan(&i.name, &i.account.id, &i.account.name) != nil {
			return Summary{}, errDatabase
		}
		list = append(list, i)
	}
	if rows.Err() != nil {
		return Summary{}, errDatabase
	}
	for _, i := range list {
		if _, err := b.priceService(ctx, i.name, &i.account); err != nil {
			return Summary{}, err
		}
	}
	if opts.Apply && tx.Commit() != nil {
		return Summary{}, errors.New("commit result unknown — preview pricing again")
	}
	return b.summary, nil
}
