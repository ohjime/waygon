// Package tripimport coordinates the terminal-only ride migration. It has no
// HTTP registration and does not initialize the delivery or payment providers.
package tripimport

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/features/fleet"
)

const author = "Trip CSV"
const actor = "waygon:trip-import"

var errDatabase = errors.New("database operation failed — check the Waygon release and migration before retrying")

type Options struct {
	Apply, Cents, IncludeOpen                 bool
	Legacy, HoldOpen, LiveUpcoming            bool
	CoordinatesOnly, BillingOnly, PricingOnly bool
	SHA256                                    string
}

type Summary struct {
	Services, AccountRates                          int
	Completed, Canceled, Open, Duplicates           int
	Held, WithoutDriver, ClockExceptions            int
	Riders, Drivers, Accounts                       int
	PickupPins, DestinationPins                     int
	EarlierImports, PinsAdded, Skipped, Settlements int
}

type batch struct {
	cutoff       time.Time
	nextLive     time.Time
	tx           *sql.Tx
	options      Options
	summary      Summary
	directory    directory
	prices       prices
	seen         map[string][32]byte
	priorImports bool
}

func Run(ctx context.Context, db *sql.DB, args []string, in io.Reader, out io.Writer) error {
	var opts Options
	flags := flag.NewFlagSet("import-trips", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	preview := flags.Bool("dry-run", false, "preview without writing")
	flags.BoolVar(&opts.Apply, "apply", false, "commit the file")
	flags.BoolVar(&opts.Cents, "cents", false, "read integer cents")
	flags.BoolVar(&opts.IncludeOpen, "include-open", false, "allow live dispatch trips")
	flags.BoolVar(&opts.HoldOpen, "hold-open", false, "keep open trips in Dispatch only")
	flags.BoolVar(&opts.LiveUpcoming, "live-upcoming", false, "make only future pickups live for drivers")
	flags.BoolVar(&opts.Legacy, "legacy", false, "handle historical exceptions")
	flags.BoolVar(&opts.CoordinatesOnly, "coordinates-only", false, "add missing pins to unchanged closed or void imports only")
	flags.BoolVar(&opts.PricingOnly, "pricing-only", false, "add missing pricing using existing imported services and payers")
	flags.BoolVar(&opts.BillingOnly, "billing-only", false, "record evidenced payments for unchanged closed imports only")
	flags.StringVar(&opts.SHA256, "sha256", "", "source file checksum")
	if flags.Parse(args) != nil || flags.NArg() != 0 || *preview && opts.Apply {
		return errors.New("invalid import options — see bin/import-trips --help")
	}
	result, err := Import(ctx, db, in, opts)
	if err != nil {
		return err
	}
	mode, units := "Preview only, no writes", "CAD dollars"
	if opts.Apply {
		mode = "Committed"
	}
	if opts.Cents {
		units = "integer CAD cents"
	}
	if !opts.CoordinatesOnly && !opts.BillingOnly {
		fmt.Fprintf(out, "%s. New services %d (CAD $%.2f flat default), account rates %d.\n", mode, result.Services, float64(starterCents)/100, result.AccountRates)
	}
	if opts.PricingOnly {
		return nil
	}
	fmt.Fprintf(out, "%s. Amounts read as %s.\n", mode, units)
	fmt.Fprintf(out, "New trips %d (%d completed, %d canceled, %d open). Identical trips skipped %d.\n",
		result.Completed+result.Canceled+result.Open, result.Completed, result.Canceled, result.Open, result.Duplicates)
	fmt.Fprintf(out, "New riders %d, drivers %d, accounts %d.\n", result.Riders, result.Drivers, result.Accounts)
	fmt.Fprintf(out, "Pickup pins %d, destination pins %d.\n", result.PickupPins, result.DestinationPins)
	fmt.Fprintf(out, "Imported paid billing entries %d.\n", result.Settlements)
	if opts.BillingOnly {
		fmt.Fprintf(out, "Not eligible or already billed %d.\n", result.Skipped)
	} else if opts.CoordinatesOnly {
		fmt.Fprintf(out, "Existing trips receiving pins %d. Unmatched, open or edited trips skipped %d.\n", result.PinsAdded, result.Skipped)
	} else if result.EarlierImports > 0 {
		fmt.Fprintf(out, "Earlier imports with missing pins skipped %d. Preview with --coordinates-only to check eligibility.\n", result.EarlierImports)
	}
	if !opts.Apply && !opts.Cents {
		fmt.Fprintln(out, "If the export uses integer cents, preview again with --cents before applying.")
	}
	if result.Held+result.WithoutDriver+result.ClockExceptions > 0 {
		fmt.Fprintf(out, "Dispatch-only trips %d, completed without a listed driver %d, clock exceptions %d.\n", result.Held, result.WithoutDriver, result.ClockExceptions)
	}
	if result.Open > result.Held {
		if opts.IncludeOpen || opts.LiveUpcoming {
			fmt.Fprintf(out, "Live trips for drivers under fleet policy %d.\n", result.Open-result.Held)
		} else {
			fmt.Fprintln(out, "Choose --hold-open, --live-upcoming or --include-open before applying.")
		}
	}
	return nil
}

// Import reads exactly one CSV. A truncated SSH stream can end on a perfectly
// valid record boundary. Check the original file's digest before committing.
func Import(ctx context.Context, db *sql.DB, input io.Reader, opts Options) (Summary, error) {
	if opts.PricingOnly {
		if opts.BillingOnly || opts.CoordinatesOnly || opts.HoldOpen || opts.LiveUpcoming || opts.IncludeOpen || opts.Cents || opts.Legacy || opts.SHA256 != "" {
			return Summary{}, errors.New("pricing-only uses existing imports without a file or trip options")
		}
		return importPrices(ctx, db, opts)
	}
	if opts.CoordinatesOnly && opts.BillingOnly {
		return Summary{}, errors.New("choose one repair mode")
	}
	if (opts.CoordinatesOnly || opts.BillingOnly) && (opts.IncludeOpen || opts.HoldOpen || opts.LiveUpcoming) {
		return Summary{}, errors.New("omit open trip policies with a repair mode")
	}
	if opts.HoldOpen && opts.IncludeOpen || opts.LiveUpcoming && (opts.HoldOpen || opts.IncludeOpen) {
		return Summary{}, errors.New("choose only one open trip policy")
	}
	want, err := hex.DecodeString(opts.SHA256)
	if err != nil || (opts.Apply || opts.SHA256 != "") && len(want) != sha256.Size {
		return Summary{}, errors.New("use bin/import-trips with a local file to verify the transfer")
	}
	hash := sha256.New()
	reader, cols, err := header(io.TeeReader(input, hash))
	if err != nil {
		return Summary{}, err
	}
	if opts.CoordinatesOnly {
		_, pickup := cols["ride_start_coordinate"]
		_, destination := cols["ride_end_coordinate"]
		if !pickup && !destination {
			return Summary{}, errors.New("expected a coordinate column for --coordinates-only")
		}
	}
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: !opts.Apply})
	if err != nil {
		return Summary{}, errDatabase
	}
	defer tx.Rollback()
	// Serialize file imports before indexing existing contacts. The ordinary
	// booking flow does not take this lock.
	if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(7170012)"); err != nil {
		return Summary{}, errDatabase
	}
	var d directory
	if !opts.CoordinatesOnly && !opts.BillingOnly {
		d, err = loadDirectory(ctx, tx)
		if err != nil {
			return Summary{}, err
		}
	}
	b := batch{tx: tx, options: opts, directory: d, seen: make(map[string][32]byte), cutoff: time.Now()}
	// No import receipts means this whole file can use the in-memory
	// duplicate check. An empty event table otherwise tends to keep a
	// sequential scan plan while hundreds of thousands of events arrive.
	if err = tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM ride_events WHERE actor=$1)", actor).Scan(&b.priorImports); err != nil {
		return Summary{}, errDatabase
	}
	if d != nil {
		if err := b.loadPrices(ctx); err != nil {
			return Summary{}, err
		}
	}
	// During preview, group failures by our own fixed messages. This lets an
	// operator diagnose a whole export without displaying contact values.
	type issue struct{ first, count int }
	var messages []string
	issues := make(map[string]*issue)
	for n := 2; ; n++ {
		record, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Summary{}, fmt.Errorf("CSV record %d — check quoting, column count or input stream", n)
		}
		t, err := cols.parse(record, opts)
		if err == nil {
			err = b.process(ctx, t)
		}
		if err != nil {
			if opts.Apply || errors.Is(err, errDatabase) {
				return Summary{}, fmt.Errorf("CSV record %d — %w", n, err)
			}
			message := err.Error()
			if issues[message] == nil {
				messages = append(messages, message)
				issues[message] = &issue{first: n}
			}
			issues[message].count++
		}
	}
	if len(want) > 0 && !bytes.Equal(hash.Sum(nil), want) {
		return Summary{}, errors.New("incomplete or changed transfer — no changes committed")
	}
	if len(issues) > 0 {
		var report strings.Builder
		report.WriteString("preview failed, no writes")
		for _, message := range messages {
			i := issues[message]
			fmt.Fprintf(&report, "\n%d affected, first CSV record %d — %s", i.count, i.first, message)
		}
		return Summary{}, errors.New(report.String())
	}
	if opts.Apply && !b.nextLive.IsZero() && !b.nextLive.After(time.Now()) {
		return Summary{}, errors.New("a scheduled pickup passed during import — preview and retry the file")
	}
	if opts.Apply && tx.Commit() != nil {
		return Summary{}, errors.New("commit result unknown — preview the same file again before retrying")
	}
	return b.summary, nil
}

func (b *batch) process(ctx context.Context, t trip) error {
	// Hash the parsed fields before adding Waygon IDs. Column order, unrelated
	// custom fields and changes to today's price rules do not affect a retry.
	sum := t.fingerprint()
	id := t.Details.ID
	previous, seen := b.seen[id]
	digest := previous[:]
	if !seen {
		b.seen[strings.Clone(id)] = sum
	}
	if !seen && b.priorImports {
		var rideID string
		var version int
		var original bool
		// Probe the unique actor/request key for each possible receipt.
		// On a fresh fleet an IN plan can scan all earlier rows in this
		// transaction for every trip before PostgreSQL has statistics.
		err := b.tx.QueryRowContext(ctx, `SELECT fingerprint,ride_id,version,bool_or(fingerprint=$3) OVER ()
 FROM unnest(ARRAY['imported/'||$2,'coordinates/'||$2,
 'coordinates-pickup/'||$2,'coordinates-destination/'||$2]) wanted(id)
 CROSS JOIN LATERAL (SELECT fingerprint,ride_id,version FROM ride_events
   WHERE actor=$1 AND request_id=wanted.id LIMIT 1) receipt
 ORDER BY version DESC LIMIT 1`,
			actor, id, sum[:]).Scan(&digest, &rideID, &version, &original)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return errDatabase
		}
		seen = err == nil
		if b.options.BillingOnly {
			if !seen || !t.canPost() {
				b.summary.Skipped++
				return nil
			}
			// An earlier receipt may predate a new review flag. Require
			// payment evidence to agree with the latest import receipt.
			if !bytes.Equal(digest, sum[:]) {
				if _, ok := t.missingPins(digest); !ok {
					b.summary.Skipped++
					return nil
				}
			}
			return b.postPaid(ctx, t, rideID, version)
		}
		// A retry may replay the original export after a later pin repair.
		if original {
			b.summary.Duplicates++
			return nil
		}
		if seen {
			if patch, ok := t.missingPins(digest); ok {
				if b.options.CoordinatesOnly {
					return b.fillPins(ctx, patch, rideID, version, sum[:])
				}
				b.summary.EarlierImports++
				b.summary.Duplicates++
				return nil
			}
			// Older imports did not track refund or invoice evidence. Never
			// post a charge when the new export marks one for review.
			if t.Details.PaymentReview {
				previous := t
				previous.Details.PaymentReview = false
				old := previous.fingerprint()
				if bytes.Equal(digest, old[:]) {
					b.summary.Duplicates++
					return nil
				}
			}
		}
	}
	if seen {
		if !bytes.Equal(sum[:], digest) {
			return errors.New("ride_id already exists with different trip details")
		}
		b.summary.Duplicates++
		return nil
	}
	if b.options.CoordinatesOnly || b.options.BillingOnly {
		b.summary.Skipped++
		return nil
	}
	b.countPins(t)
	if p := t.Booking.DestinationPoint; p != nil && t.Booking.Destination == "" {
		t.Booking.Destination = "Destination"
	}
	// Completed but unpaid rides are for Dispatch review, never an invitation
	// for a driver to collect money. A retry cannot change driver visibility.
	t.Details.DispatchOnly = t.Billing == "open" && (b.options.HoldOpen || t.Progress == "completed")
	if t.Billing == "open" && b.options.LiveUpcoming {
		t.Details.DispatchOnly = t.Progress != "scheduled" || !t.Details.Pickup.After(b.cutoff)
		if !t.Details.DispatchOnly && (b.nextLive.IsZero() || t.Details.Pickup.Before(b.nextLive)) {
			b.nextLive = t.Details.Pickup
		}
	}
	open := t.Billing == "open" && !t.Details.DispatchOnly
	if open && b.options.Apply && !b.options.IncludeOpen && !b.options.LiveUpcoming {
		return errors.New("open trip — choose --hold-open, --live-upcoming or --include-open")
	}
	account, err := b.resolve(ctx, "account", t.Account, open)
	if err != nil {
		return err
	}
	g := t.Booking.Guest
	customer, err := b.resolve(ctx, "customer", fleet.Contact{Name: g.FirstName, LastName: g.LastName, Phone: g.Phone, Email: g.Email}, open)
	if err != nil {
		return err
	}
	driver, err := b.resolve(ctx, "driver", t.Driver, open)
	if err != nil {
		return err
	}
	// A trip establishes its payer, not permanent membership in that account.
	t.Booking.CustomerID, t.Booking.AccountID = customer.id, account.id
	t.Booking.ServiceID, err = b.priceService(ctx, t.Booking.Service, account)
	if err != nil {
		return err
	}
	t.Fare.ServiceID = t.Booking.ServiceID
	if t.Fare.Account == "" {
		t.Fare.Account = account.name
	}
	if t.Details.DispatchOnly {
		b.summary.Held++
	}
	if t.Progress == "completed" && driver.id == "" {
		b.summary.WithoutDriver++
	}
	b.summary.ClockExceptions += len(t.Details.WallTimes)
	switch t.Billing {
	case "closed":
		b.summary.Completed++
	case "void":
		b.summary.Canceled++
	case "open":
		b.summary.Open++
	}
	if !b.options.Apply {
		if t.canPost() {
			b.summary.Settlements++
		}
		return nil
	}
	return b.save(ctx, t, driver.id, sum[:])
}

// Preserve only timestamps actually supplied by the export. Recorded_at
// remains the time Waygon learned of each event. One final import receipt
// makes even a sparse row independently retryable across overlapping files.
func (b *batch) save(ctx context.Context, t trip, driver string, digest []byte) error {
	var actions []string
	var times []time.Time
	add := func(action string, at time.Time) {
		if !at.IsZero() {
			actions = append(actions, action)
			times = append(times, at)
		}
	}
	d := t.Details
	source := author
	if d.DispatchOnly {
		source += " (Dispatch only)"
	}
	add("booked", d.Created)
	add("accepted", d.Accepted)
	add("arrived", d.Arrived)
	add("in_progress", d.Started)
	if t.Progress == "completed" || t.Progress == "canceled" {
		add(t.Progress, d.Ended)
	}
	add("imported", time.Now().UTC())
	booking, _ := json.Marshal(t.Booking)
	fare, _ := json.Marshal(t.Fare)
	details, _ := json.Marshal(d)
	var id string
	err := b.tx.QueryRowContext(ctx, `WITH added AS (
 INSERT INTO rides(version,pickup_at,booking,booked_by,driver_id,progress,billing,fare,source,import_data,review_fare)
 VALUES($1,$2,$3,$4,NULLIF($5,'')::uuid,$6,$7,$8,$9,$10,$16) RETURNING id
), history AS (
INSERT INTO ride_events(ride_id,version,actor,request_id,fingerprint,action,occurred_at,author,actor_role)
 SELECT id,n,$11,action||'/'||$12,$13,action,at,$9,'Import' FROM added
 CROSS JOIN unnest($14::text[],$15::timestamptz[]) WITH ORDINALITY AS e(action,at,n)
) SELECT id FROM added`,
		len(actions), d.Pickup, booking, t.BookedBy, driver, t.Progress, t.Billing, fare, source, details,
		actor, d.ID, digest, actions, times, d.DispatchOnly).Scan(&id)
	if err != nil {
		return errDatabase
	}
	return b.postPaid(ctx, t, id, len(actions))
}
