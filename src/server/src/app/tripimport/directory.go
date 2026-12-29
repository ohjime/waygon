package tripimport

import (
	"cmp"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/ohjime/waygon/src/server/src/features/fleet"
)

type identity struct {
	id, name, ref, phone                string
	hasEmail, disabled, roster, created bool
}

func (i *identity) hasID() bool {
	return i.ref != "" || i.phone != "" || i.hasEmail
}

// Each namespace is separate. A shared e-mail or name maps to nil rather
// than whichever person happened to come back first from PostgreSQL.
type directory map[string]map[string]*identity

func nameOf(c fleet.Contact) string {
	return strings.Join(strings.Fields(c.Name+" "+strings.TrimSuffix(c.LastName, "—")), " ")
}

func phoneKey(value string) string {
	phone := nonDigits.ReplaceAllString(value, "")
	if len(phone) == 11 {
		phone = strings.TrimPrefix(phone, "1")
	}
	return phone
}

func keys(kind string, c fleet.Contact) []string {
	var keys []string
	if c.Reference != "" && kind != "customer" {
		keys = append(keys, "ref/"+c.Reference)
	}
	if kind != "account" {
		if phone := phoneKey(c.Phone); phone != "" {
			keys = append(keys, "phone/"+phone)
		}
		if c.Email != "" {
			keys = append(keys, "email/"+strings.ToLower(strings.TrimSpace(c.Email)))
		}
	}
	return keys
}

func (d directory) add(kind string, c fleet.Contact, id string, disabled, roster bool) *identity {
	strong := keys(kind, c)
	entry := &identity{id: id, name: nameOf(c), ref: strings.Clone(c.Reference), phone: phoneKey(c.Phone), hasEmail: c.Email != "", disabled: disabled, roster: roster}
	if entry.name != "" {
		name := "name/" + strings.ToLower(entry.name)
		if kind != "account" {
			for _, key := range strong {
				strong = append(strong, name+"\x00"+key)
			}
		}
		strong = append(strong, name)
	}
	for _, key := range strong {
		if _, exists := d[kind][key]; exists {
			d[kind][key] = nil
		} else {
			d[kind][key] = entry
		}
	}
	return entry
}

// In older exports, several named passengers can share a facility's phone
// or booking email. Driver numbers can be reassigned. Prefer the full name
// with the phone, then the full name with the email when a phone is absent.
// The corporate account ID, in contrast, identifies a single payer.
func (d directory) legacyMatch(kind string, c fleet.Contact) (*identity, error) {
	index := d[kind]
	name := "name/" + strings.ToLower(nameOf(c))
	if kind == "account" {
		if c.Reference == "" {
			return d.find(kind, c)
		}
		if entry, ok := index["ref/"+c.Reference]; ok {
			if entry == nil {
				return nil, errors.New("ambiguous account reference")
			}
			return entry, nil
		}
		if entry := index[name]; entry != nil && entry.ref == "" {
			return entry, nil
		}
		return nil, nil
	}
	if c.Name == "" || c.Name == "Unnamed" {
		return d.find(kind, c)
	}
	phone := phoneKey(c.Phone)
	email := strings.ToLower(c.Email)
	pair := name + "\x00"
	if phone != "" {
		if match, ok := index[pair+"phone/"+phone]; ok {
			if match == nil {
				return nil, fmt.Errorf("ambiguous %s name and phone", kind)
			}
			return match, nil
		}
		// Existing staff sometimes use a login name as their display name.
		if kind == "driver" && email != "" {
			if match := index["email/"+email]; match != nil && (match.phone == phone || match.phone == "") {
				return match, nil
			}
		}
	}
	if email != "" {
		if entry := index[pair+"email/"+email]; entry != nil && (phone == "" || entry.phone == "") {
			return entry, nil
		}
	}
	if entry := index[name]; entry != nil && (phone == "" || entry.phone == "") && (email == "" || !entry.hasEmail) {
		return entry, nil
	}
	return nil, nil
}

func (d directory) accountName(original string) string {
	// Directory display names are unique. Keep the exact original label on
	// every fare even if an older distinct account needs a display suffix.
	name := original
	for n := 2; ; n++ {
		if _, exists := d["account"]["name/"+strings.ToLower(strings.Join(strings.Fields(name), " "))]; !exists {
			return name
		}
		suffix := fmt.Sprintf(" (%d)", n)
		base := []rune(original)
		name = string(base[:min(len(base), 120-len(suffix))]) + suffix
	}
}

// Index only identity fields, once per file. Do not fetch private driver
// details, credentials, notes or prior trips. Include pending drivers.
func loadDirectory(ctx context.Context, tx *sql.Tx) (directory, error) {
	d := directory{"account": {}, "customer": {}, "driver": {}}
	rows, err := tx.QueryContext(ctx, `SELECT id,kind,coalesce(data->>'name',''),coalesce(data->>'lastName',''),
 coalesce(a.source_id,data->>'reference',''),coalesce(data->>'email',''),coalesce(data->>'phone',''),
 data->>'status' IS DISTINCT FROM 'active',false FROM directory LEFT JOIN trip_account_refs a ON a.account_id=id
 WHERE kind IN ('account','customer') AND NOT archived
 UNION ALL
 SELECT m.id,m.role,coalesce(nullif(m.profile->>'name',''),m.username),coalesce(m.profile->>'lastName',''),
 coalesce(ref.source_id,m.profile->>'reference',''),coalesce(nullif(m.profile->>'email',''),
 CASE WHEN strpos(m.username,'@')>1 THEN m.username ELSE '' END),coalesce(m.profile->>'phone',''),
 m.disabled,d.id IS NOT NULL FROM fleet_members m LEFT JOIN ride_drivers d ON d.id=m.id
 LEFT JOIN trip_driver_refs ref ON ref.driver_id=m.id WHERE m.role='driver'`)
	if err != nil {
		return nil, errDatabase
	}
	defer rows.Close()
	for rows.Next() {
		var c fleet.Contact
		var id, kind string
		var disabled, roster bool
		if rows.Scan(&id, &kind, &c.Name, &c.LastName, &c.Reference, &c.Email, &c.Phone, &disabled, &roster) != nil {
			return nil, errDatabase
		}
		d.add(kind, c, id, disabled, roster)
	}
	if rows.Err() != nil {
		return nil, errDatabase
	}
	return d, nil
}

func (d directory) find(kind string, c fleet.Contact) (*identity, error) {
	var match *identity
	conflict := fmt.Errorf("ambiguous or conflicting %s identity", kind)
	strong := keys(kind, c)
	for _, key := range strong {
		if entry, exists := d[kind][key]; exists {
			if entry == nil || match != nil && match != entry {
				return nil, conflict
			}
			match = entry
		}
	}
	// An account's name is unique in Waygon. Person names are a fallback
	// only when a stronger identifier is unavailable on at least one side.
	entry, exists := d[kind]["name/"+strings.ToLower(nameOf(c))]
	nameOnly := len(strong) == 0 || entry != nil && !entry.hasID()
	if exists && (kind == "account" || match == nil && nameOnly) {
		if entry == nil || match != nil && entry != match {
			return nil, conflict
		}
		match = entry
	}
	if match != nil && kind != "customer" && c.Reference != "" && match.ref != "" && match.ref != c.Reference {
		return nil, conflict
	}
	// A shared email alone is insufficient to merge two different phones.
	if match != nil && kind != "account" && match.phone != "" && c.Phone != "" && match.phone != phoneKey(c.Phone) &&
		(c.Reference == "" || match.ref != c.Reference) {
		return nil, conflict
	}
	return match, nil
}

// One trip may have a phone, the next both contacts, and the last only an
// email. Learn the missing key for the batch. Only fill gaps in profiles
// created by this transaction, never edit an existing person's details.
func (b *batch) rememberContact(ctx context.Context, kind string, entry *identity, c fleet.Contact) error {
	addPhone := entry.phone == "" && c.Phone != ""
	addEmail := !entry.hasEmail && c.Email != ""
	if kind == "account" || !addPhone && !addEmail {
		return nil
	}
	add := map[string]string{}
	pair := "name/" + strings.ToLower(entry.name) + "\x00"
	if addPhone {
		entry.phone = phoneKey(c.Phone)
		b.directory[kind]["phone/"+entry.phone] = entry
		b.directory[kind][pair+"phone/"+entry.phone] = entry
		add["phone"] = c.Phone
	}
	if addEmail {
		entry.hasEmail = true
		key := "email/" + strings.ToLower(c.Email)
		if prior, exists := b.directory[kind][key]; exists && prior != entry {
			b.directory[kind][key] = nil
		} else {
			b.directory[kind][key] = entry
		}
		b.directory[kind][pair+key] = entry
		add["email"] = c.Email
	}
	if entry.created && b.options.Apply {
		update := "UPDATE directory SET data=data || $2::jsonb WHERE id=$1"
		if kind == "driver" {
			update = "UPDATE fleet_members SET profile=profile || $2::jsonb WHERE id=$1"
		}
		fields, _ := json.Marshal(add)
		if _, err := b.tx.ExecContext(ctx, update, entry.id, fields); err != nil {
			return errDatabase
		}
	}
	return nil
}

func (b *batch) resolve(ctx context.Context, kind string, c fleet.Contact, open bool) (*identity, error) {
	if c == (fleet.Contact{}) {
		return &identity{}, nil
	}
	match := b.directory.find
	if b.options.Legacy {
		match = b.directory.legacyMatch
	}
	entry, err := match(kind, c)
	if err != nil {
		return nil, err
	}
	if entry != nil && entry.disabled && open {
		return nil, fmt.Errorf("inactive %s on an open trip", kind)
	}
	_, refTaken := b.directory[kind]["ref/"+c.Reference]
	if entry != nil && entry.ref == "" && c.Reference != "" && !refTaken {
		// A later file might have only this source ID, or a changed name.
		// Keep the cross-reference independent of the existing user record.
		if b.options.Apply {
			query := "INSERT INTO trip_account_refs(source_id,account_id) VALUES($1,$2)"
			if kind == "driver" {
				query = "INSERT INTO trip_driver_refs(source_id,driver_id) VALUES($1,$2)"
			}
			if _, err := b.tx.ExecContext(ctx, query, c.Reference, entry.id); err != nil {
				return nil, errDatabase
			}
		}
		entry.ref = strings.Clone(c.Reference)
		b.directory[kind]["ref/"+entry.ref] = entry
	}
	if entry == nil {
		// Generated login names cannot accidentally claim real Keycloak
		// identities. No subject, credentials, invitation or session is issued.
		id := rand.Text()
		switch kind {
		case "driver":
			c.Name = cmp.Or(c.Name, "Unnamed driver")
			b.summary.Drivers++
			if b.options.Apply {
				profile, _ := json.Marshal(c)
				err = b.tx.QueryRowContext(ctx, `INSERT INTO fleet_members(role,username,profile)
 VALUES('driver',$1,$2) RETURNING id`, "import-"+strings.ToLower(id), profile).Scan(&id)
			}
		case "account", "customer":
			var sharedPhone string
			data := fleet.Entry{Contact: c, Status: "active"}
			if kind == "account" {
				c.Name = b.directory.accountName(cmp.Or(c.Name, "Account "+c.Reference))
				data.Name = c.Name
				// Same settlement default as a new Dispatch account. Leave
				// RateGroupID empty so future trips use ordinary service rates.
				data.SettlementMethods = []string{"Invoice"}
				b.summary.Accounts++
			} else {
				if _, exists := b.directory[kind]["phone/"+phoneKey(c.Phone)]; exists && b.options.Legacy {
					sharedPhone = c.Phone
				}
				b.summary.Riders++
			}
			if b.options.Apply {
				raw, _ := json.Marshal(data)
				err = b.tx.QueryRowContext(ctx, `INSERT INTO directory(kind,data,creator,imported_shared_phone)
 VALUES($1,$2,$3,NULLIF($4,'')) RETURNING id`, kind, raw, author, sharedPhone).Scan(&id)
			}
		}
		if err != nil {
			return nil, fmt.Errorf("could not create %s — check directory conflicts and retry", kind)
		}
		entry = b.directory.add(kind, c, id, false, false)
		entry.created = true
	} else if err := b.rememberContact(ctx, kind, entry, c); err != nil {
		return nil, err
	}
	if kind == "driver" && !entry.roster {
		if b.options.Apply {
			// Only an existing, authenticated fleet membership may supply a
			// subject. A new profile remains offline with a NULL subject.
			res, err := b.tx.ExecContext(ctx, `INSERT INTO ride_drivers(id,subject,name)
 SELECT id,subject,$2 FROM fleet_members WHERE id=$1 AND role='driver' FOR SHARE
 ON CONFLICT(id) DO NOTHING`, entry.id, entry.name)
			if err != nil {
				return nil, errDatabase
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil, errors.New("driver roster changed during import, retry")
			}
		}
		entry.roster = true
	}
	return entry, nil
}
