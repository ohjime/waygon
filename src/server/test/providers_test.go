package server_test

import (
	"context"
	"database/sql"
	"errors"
	"github.com/ohjime/waygon/src/server/src/app"
	"github.com/ohjime/waygon/src/server/src/features/auth"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"compress/gzip"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/delivery"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/rides"
	"github.com/ohjime/waygon/src/server/src/features/streets"
)

type testMessenger struct {
	status  string
	tokens  []string
	letters []core.Letter
	texts   []string
}

func (m *testMessenger) Wake(_ context.Context, token string) core.Acceptance {
	m.tokens = append(m.tokens, token)
	return core.Acceptance{State: m.status}
}
func (m *testMessenger) SendMail(_ context.Context, letter core.Letter) core.Acceptance {
	m.letters = append(m.letters, letter)
	return core.Acceptance{State: m.status}
}
func (m *testMessenger) SendSMS(_ context.Context, to, body string) core.Acceptance {
	m.texts = append(m.texts, to+" "+body)
	return core.Acceptance{State: m.status}
}
func (m *testMessenger) config() core.Providers {
	return core.Providers{Email: m, Push: m, Status: core.Connections{Push: core.Connection{Configured: true, Enabled: true}, Email: core.Connection{Configured: true, Enabled: true}}}
}
func TestPushUsesBoundSessionAndAppReceipt(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Accepted}
	p := sink.config()
	web, d := account(t, db, "dispatch", p), account(t, db, "D1", p)
	path := mobileAPI + "push"
	b := delivery.DeviceRegistration{DriverID: d.id, Platform: "ios", Token: strings.Repeat("sample", 8)}
	web.call(t, "PUT", path, b, 403)
	d.call(t, "PUT", path, b, 200)
	d.call(t, "PUT", path, b, 200)
	if status := read[delivery.IntegrationStatus](t, web.call(t, "GET", webAPI+"connections", nil, 200)); status.Devices != 1 {
		t.Fatal("missing registration")
	}
	var sealed []byte
	if db.QueryRow("SELECT token FROM push_devices").Scan(&sealed) != nil || strings.Contains(string(sealed), b.Token) {
		t.Fatal("device must be sealed")
	}
	ctx := t.Context()
	id := web.book(t, guestBooking(d.id))
	if !web.outbox.ProcessOne(ctx) || web.outbox.ProcessOne(ctx) || len(sink.tokens) != 1 || sink.tokens[0] != b.Token {
		t.Fatal("assignment push")
	}
	if len(d.work(t).Notices) != 1 {
		t.Fatal("FCM acceptance cannot acknowledge a ride")
	}
	b.Token = strings.Repeat("rotated", 9)
	d.call(t, "PUT", path, b, 200)
	web.call(t, "POST", dispatchPath+"/"+id+"/messages", rides.PostMessage{Request: create().Request, DriverID: d.id, Body: "Check in"}, 200)
	if !web.outbox.ProcessOne(ctx) || len(sink.tokens) != 2 || sink.tokens[1] != b.Token {
		t.Fatal("rotated token")
	}
	web.book(t, guestBooking(d.id))
	d.call(t, "POST", "/api/auth/logout", map[string]any{}, 204)
	if !web.outbox.ProcessOne(ctx) || len(sink.tokens) != 2 {
		t.Fatal("sent after logout")
	}
	var n int
	if db.QueryRow("SELECT count(*) FROM push_devices").Scan(&n) != nil || n != 0 {
		t.Fatal("logout kept registration")
	}
}
func TestGuestDeliveryConsentTwiceAndSuperseded(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Busy}
	web := account(t, db, "dispatch", sink.config())
	b := guestBooking("")
	b.Booking.Guest.Email = "demo@example.test"
	id := web.book(t, b)
	base := dispatchPath + "/" + id
	n := delivery.NotifyGuest{Request: create().Request, Version: 1, SettingsVersion: 1, Channel: "email", Purpose: "confirmation"}
	web.call(t, "POST", base+"/notify", n, 422)
	n.Consent = true
	for range 2 {
		web.call(t, "POST", base+"/notify", n, 200)
	}
	n.Request = create().Request
	web.call(t, "POST", base+"/notify", n, 409)
	ctx := t.Context()
	if !web.outbox.ProcessOne(ctx) || web.outbox.ProcessOne(ctx) || len(sink.letters) != 1 {
		t.Fatal("throttled request not delayed")
	}
	if !strings.Contains(sink.letters[0].Text, id) || strings.Contains(sink.letters[0].Text, "Dispatch only") {
		t.Fatal("minimal template")
	}
	if _, err := db.Exec("UPDATE deliveries SET due_at=now()"); err != nil {
		t.Fatal(err)
	}
	sink.status = core.Unknown
	if !web.outbox.ProcessOne(ctx) || web.outbox.ProcessOne(ctx) || len(sink.letters) != 2 {
		t.Fatal("uncertain handoff replayed")
	}
	saved := read[delivery.Deliveries](t, web.call(t, "GET", base+"/deliveries", nil, 200))
	if len(saved.Items) != 1 || saved.Items[0].State != "uncertain" || saved.Items[0].Attempts != 2 {
		t.Fatal("outbox state")
	}
	web.call(t, "PUT", base, rides.UpdateRide{Revision: revision(1), Booking: b.Booking}, 200)
	n.Version = 2
	n.Request = create().Request
	web.call(t, "POST", base+"/notify", n, 200)
	b.Booking.Guest.Email = "other@example.test"
	web.call(t, "PUT", base, rides.UpdateRide{Revision: revision(2), Booking: b.Booking}, 200)
	if !web.outbox.ProcessOne(ctx) || len(sink.letters) != 2 {
		t.Fatal("sent to changed contact")
	}
}
func TestAdvanceWithClockSkewAndOfflineThread(t *testing.T) {
	db := testDatabase(t)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	id := web.book(t, guestBooking(d.id))
	d.call(t, "POST", driverPath+id+"/progress", rides.AdvanceRide{Revision: revision(1), Progress: "en_route", OccurredAt: time.Now().Add(3 * time.Minute)}, 200)
	web.call(t, "POST", dispatchPath+"/"+id+"/progress", rides.DispatchProgress{Revision: revision(2), Progress: "arrived", Confirm: true}, 200)
	d.call(t, "POST", presencePath, rides.Presence{PresenceVersion: 1, Online: false}, 200)
	if !strings.Contains(string(d.call(t, "GET", driverPath+id+"/thread", nil, 403)), "urn:waygon:driver-offline") {
		t.Fatal("offline was confused with loss of access")
	}
}

type testProcessor struct {
	live       bool
	order      core.CheckoutOrder
	calls      int
	fail       error
	status     string
	wrongOrder bool
}

func (p *testProcessor) Live() bool { return p.live }
func (p *testProcessor) Start(ctx context.Context, o core.CheckoutOrder) (core.HostedPage, error) {
	p.calls++
	p.order = o
	if p.fail != nil {
		return core.HostedPage{}, p.fail
	}
	return core.HostedPage{Session: "example" + o.ID, URL: "https://checkout.example.test/demo", Expires: time.Now().Add(time.Hour)}, nil
}
func (p *testProcessor) ReadEvent(payload []byte, sig string) (core.PaymentEvent, error) {
	if sig != "good" {
		return core.PaymentEvent{}, errors.New("signature")
	}
	return core.PaymentEvent{Order: p.order.ID, Session: "example" + p.order.ID, Reference: "example_tx", Amount: p.order.Amount, Paid: true, Live: p.live}, nil
}

func TestHostedPaymentsOnlySettleViaVerifiedLiveEvent(t *testing.T) {
	for _, live := range []bool{false, true} {
		db := testDatabase(t)
		fake := &testProcessor{live: live}
		web, d := account(t, db, "dispatch", core.Providers{Payment: fake}), account(t, db, "D1")
		b := guestBooking(d.id)
		b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1000}
		id := web.book(t, b)
		version := d.progress(t, id, 1)
		d.call(t, "POST", driverPath+id+"/close", rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version)}}, 200)
		entry := web.ledger(t).Entries[0]
		charge := finance.CheckoutRequest{Change: save(entry.Saved), Amount: 999, Confirm: true, Live: live}
		path := webAPI + "billing/checkout"
		web.call(t, "POST", path, charge, 409)
		charge.Amount = entry.Charges.Total
		d.call(t, "POST", path, charge, 403)
		web.call(t, "POST", path, charge, 200)
		web.call(t, "POST", path, charge, 200)
		charge.Request = create().Request
		web.call(t, "POST", path, charge, 200)
		if fake.calls != 1 || fake.order.Amount != 1000 {
			t.Fatal("duplicate checkout")
		}
		if live {
			web.call(t, "POST", webAPI+"billing", finance.AccountingAction{Change: save(entry.Saved), Action: "settle", Reference: "manual"}, 422)
		}
		hook := func(sig string, status int) {
			r, _ := http.NewRequest("POST", web.origin+"/api/hooks/stripe", strings.NewReader("example"))
			r.Header.Set("Stripe-Signature", sig)
			res, err := http.DefaultClient.Do(r)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != status {
				t.Fatalf("webhook got %d want %d", res.StatusCode, status)
			}
		}
		hook("bad", 400)
		if web.ledger(t).Entries[0].SettledAt != nil {
			t.Fatal("unverified event")
		}
		hook("good", 204)
		hook("good", 204)
		verify := finance.VerifyCheckout{ID: entry.ID, Version: entry.Version, Live: live}
		if live {
			web.call(t, "POST", path+"/status", verify, 422)
		} else {
			fake.fail = errors.New("a verified result must not require another request")
			got := read[finance.CheckoutState](t, web.call(t, "POST", path+"/status", verify, 200))
			if got.State != "paid" {
				t.Fatal("missing sandbox payment after webhook")
			}
		}
		ledger := web.ledger(t)
		if (ledger.Entries[0].SettledAt != nil) != live || (live && len(ledger.Events) != 2) {
			t.Fatal("wrong payment state")
		}
	}
}

func (p *testProcessor) Lookup(ctx context.Context, session string) (core.PaymentEvent, error) {
	order := p.order.ID
	if p.wrongOrder {
		order = "other"
	}
	return core.PaymentEvent{Order: order, Session: session, Reference: "example_tx", Amount: p.order.Amount, Live: p.live, Paid: p.status == "paid", Expired: p.status == "expired"}, p.fail
}

func checkoutFixture(t *testing.T, db *sql.DB, p *testProcessor) (apiUser, finance.CheckoutRequest) {
	t.Helper()
	web, d := account(t, db, "dispatch", core.Providers{Payment: p}), account(t, db, "D1")
	b := guestBooking(d.id)
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1000}
	id := web.book(t, b)
	version := d.progress(t, id, 1)
	d.call(t, "POST", driverPath+id+"/close", rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(version)}}, 200)
	entry := web.ledger(t).Entries[0]
	return web, finance.CheckoutRequest{Change: save(entry.Saved), Amount: entry.Charges.Total, Confirm: true, Live: p.live}
}

const checkoutPath = webAPI + "billing/checkout"

func TestRetryableCheckoutAndMissedWebhook(t *testing.T) {
	db := testDatabase(t)
	p := &testProcessor{fail: core.ErrCheckoutRefused}
	web, req := checkoutFixture(t, db, p)
	web.call(t, "POST", checkoutPath, req, 422)
	rejected := p.order.ID
	p.fail = context.DeadlineExceeded
	req.Request = create().Request
	web.call(t, "POST", checkoutPath, req, 503)
	uncertain := p.order.ID
	if uncertain == rejected {
		t.Fatal("permanent rejection must free the attempt")
	}
	p.fail = core.ErrCheckoutRefused
	web.call(t, "POST", checkoutPath, req, 503)
	req.Request = create().Request
	p.fail = nil
	web.call(t, "POST", checkoutPath, req, 200)
	if p.order.ID != uncertain {
		t.Fatal("ambiguous handoff must reuse the provider idempotency key")
	}
	verify := finance.VerifyCheckout{ID: req.ID, Version: req.Version}
	p.wrongOrder = true
	web.call(t, "POST", checkoutPath+"/status", verify, 503)
	p.wrongOrder = false
	check := func(state string) {
		p.status = state
		v := read[finance.CheckoutState](t, web.call(t, "POST", checkoutPath+"/status", verify, 200))
		if v.State != state {
			t.Fatalf("expected %s, got %s", state, v.State)
		}
	}
	check("open")
	check("expired")
	p.fail = errors.New("unexpected repeat lookup")
	check("expired")
	req.Request = create().Request
	p.fail = core.ErrCheckoutRefused
	web.call(t, "POST", checkoutPath, req, 422)
	web.call(t, "POST", checkoutPath+"/status", verify, 422)
	p.fail = nil
	req.Request = create().Request
	web.call(t, "POST", checkoutPath, req, 200)
	if p.order.ID == uncertain {
		t.Fatal("expired sandbox attempt prevented a new checkout")
	}
	check("paid")
	check("paid")
	if web.ledger(t).Entries[0].SettledAt != nil {
		t.Fatal("sandbox settled a live ledger")
	}
}

func TestInterruptedLiveCheckoutCannotSilentlyReopen(t *testing.T) {
	db := testDatabase(t)
	p := &testProcessor{live: true, fail: context.DeadlineExceeded}
	web, req := checkoutFixture(t, db, p)
	web.call(t, "POST", checkoutPath, req, 503)
	release := finance.AccountingAction{Change: req.Change, Action: "release", Reference: "Provider dashboard reviewed by test"}
	release.Request = create().Request
	web.call(t, "POST", webAPI+"billing", release, 409)
	if _, err := db.Exec("UPDATE hosted_payments SET created_at=now()-interval '49 hours'"); err != nil {
		t.Fatal(err)
	}
	web.call(t, "POST", checkoutPath, req, 422)
	if p.calls != 1 {
		t.Fatal("old ambiguous payment should not be retried")
	}
	release.Request = create().Request
	web.call(t, "POST", webAPI+"billing", release, 200)
	entry := web.ledger(t).Entries[0]
	if entry.SettledAt != nil || entry.Version <= req.Version {
		t.Fatal("release must version the ledger without settling")
	}
	web.call(t, "POST", checkoutPath, req, 409)
	req.Change = save(entry.Saved)
	p.fail = nil
	web.call(t, "POST", checkoutPath, req, 200)
	disabled := account(t, db, "dispatch", core.Providers{PaymentEvents: []core.PaymentVerifier{p}})
	disabled.call(t, "POST", checkoutPath, req, 422)
	r, _ := http.NewRequest("POST", disabled.origin+"/api/hooks/stripe", strings.NewReader("example"))
	r.Header.Set("Stripe-Signature", "good")
	res, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 204 || web.ledger(t).Entries[0].SettledAt == nil {
		t.Fatal("old signed completion should still reconcile with new links disabled")
	}
}

func TestPushTransferAndUnregister(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Accepted}
	p := sink.config()
	web, one, two := account(t, db, "dispatch", p), account(t, db, "D1", p), account(t, db, "D2", p)
	path := mobileAPI + "push"
	reg := delivery.DeviceRegistration{DriverID: one.id, Platform: "android", Token: strings.Repeat("sample", 10)}
	two.call(t, "PUT", path, reg, 403)
	one.call(t, "PUT", path, reg, 200)
	web.book(t, guestBooking(one.id))
	reg.DriverID = two.id
	two.call(t, "PUT", path, reg, 200)
	if read[delivery.Registration](t, one.call(t, "GET", path, nil, 200)).Registered {
		t.Fatal("device still belongs to former session")
	}
	if !web.outbox.ProcessOne(t.Context()) || len(sink.tokens) > 0 {
		t.Fatal("queued push reached a different account")
	}
	reg.Token = ""
	two.call(t, "PUT", path, reg, 200)
	if read[delivery.Registration](t, two.call(t, "GET", path, nil, 200)).Registered {
		t.Fatal("registration still present")
	}
}

func TestGuestPreviewAndReviewedRetry(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Unknown}
	web := account(t, db, "dispatch", sink.config())
	b := guestBooking("")
	b.Booking.Guest.Email = "passenger@example.test"
	b.Booking.Guest.Phone = "7805550100"
	id := web.book(t, b)
	base := dispatchPath + "/" + id
	preview := delivery.PreviewRequest{Version: 1, SettingsVersion: 1, Channel: "sms", Purpose: "confirmation"}
	endpoint := base + "/notification-preview"
	sms := read[delivery.GuestPreview](t, web.call(t, "POST", endpoint, preview, 200))
	if sms.To != "+17805550100" || !strings.Contains(sms.Body, "STOP") {
		t.Fatal("invalid SMS preview")
	}
	preview.Channel = "email"
	letter := read[delivery.GuestPreview](t, web.call(t, "POST", endpoint, preview, 200))
	n := delivery.NotifyGuest{Request: create().Request, Version: 1, SettingsVersion: 2, Channel: "email", Purpose: "confirmation", Consent: true}
	web.call(t, "POST", base+"/notify", n, 409)
	n.SettingsVersion = 1
	first := read[core.Saved](t, web.call(t, "POST", base+"/notify", n, 200))
	if !web.outbox.ProcessOne(t.Context()) || len(sink.letters) != 1 || sink.letters[0] != (core.Letter{DeliveryID: first.ID, To: letter.To, Subject: letter.Subject, Text: letter.Body}) {
		t.Fatal("preview changed at delivery")
	}
	n.Request = create().Request
	n.RetryOf = first.ID
	web.call(t, "POST", base+"/notify", n, 409)
	n.DuplicateRisk = true
	web.call(t, "POST", base+"/notify", n, 200)
	n.Request = create().Request
	web.call(t, "POST", base+"/notify", n, 409)
	if _, err := db.Exec("UPDATE deliveries SET created_at=now()-interval '16 minutes' WHERE state='queued'"); err != nil {
		t.Fatal(err)
	}
	if !web.outbox.ProcessOne(t.Context()) || len(sink.letters) != 1 {
		t.Fatal("stale guest message was sent")
	}
	log := read[delivery.Deliveries](t, web.call(t, "GET", base+"/deliveries", nil, 200))
	if len(log.Items) != 2 {
		t.Fatal("missing retry audit trail")
	}
	for _, attempt := range log.Items {
		if attempt.RequestedBy != "dispatch" || attempt.ChangedAt.IsZero() {
			t.Fatal("missing dispatch notification author or status time")
		}
		if len(attempt.Events) != 3 || attempt.Events[0].State != "queued" || attempt.Events[1].State != "sending" || attempt.Events[2].State != attempt.State {
			t.Fatal("delivery transitions are missing or out of order")
		}
		for _, event := range attempt.Events {
			if event.RecordedAt.IsZero() {
				t.Fatal("missing delivery event timestamp")
			}
		}
	}
}

func TestMapsOnlyOnAuthenticatedDispatchAndFreshPagePolicy(t *testing.T) {
	db := testDatabase(t)
	p := core.Providers{MapsBrowserKey: "sample-browser-value"}
	path := webAPI + "maps"
	w := account(t, db, "dispatch", p)
	if read[delivery.MapsSetup](t, w.call(t, "GET", path, nil, 200)).BrowserKey != "" {
		t.Fatal("maps not activated")
	}
	p.Status.Maps.Enabled = true
	d := account(t, db, "D1", p)
	d.call(t, "GET", path, nil, 403)
	w = account(t, db, "dispatch", p)
	if read[delivery.MapsSetup](t, w.call(t, "GET", path, nil, 200)).BrowserKey != p.MapsBrowserKey {
		t.Fatal("missing map config")
	}
	issuer := newIssuer(t)
	sessions, err := auth.New(db, auth.Config{DispatchOrigin: "http://127.0.0.1:8190", AuthOrigin: issuer.origin, KeycloakOrigin: issuer.origin, SessionKey: strings.Repeat("1", 64)})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if err = os.WriteFile(filepath.Join(dir, "index.html"), []byte(`<head><script type="module" src="/assets/app.js"></script></head>`), 0600); err != nil {
		t.Fatal(err)
	}
	srv := app.WithProviders(db, dir, sessions, false, p, delivery.New(db, p, ""))
	page := func(path string) *httptest.ResponseRecorder {
		r := httptest.NewRecorder()
		srv.ServeHTTP(r, httptest.NewRequest("GET", path, nil))
		if r.Code != 200 || strings.Contains(r.Body.String(), p.MapsBrowserKey) {
			t.Fatal("unexpected public page")
		}
		return r
	}
	a, b := page("/"), page("/")
	csp := "Content-Security-Policy"
	if a.Header().Get(csp) == b.Header().Get(csp) || !strings.Contains(a.Header().Get(csp), "strict-dynamic") || strings.Count(a.Body.String(), "nonce=") != 2 {
		t.Fatal("missing per-response nonce")
	}
	for _, form := range []string{"/schedule/customer", "/schedule/concierge"} {
		r := page(form)
		if strings.Contains(r.Header().Get(csp), "google") || strings.Contains(r.Body.String(), "nonce=") || r.Header().Get("Referrer-Policy") != "no-referrer" {
			t.Fatal("public forms must not load maps")
		}
	}
}

func TestGuestReceiptAndSMSRequireActiveProviderAndSettlement(t *testing.T) {
	db := testDatabase(t)
	sink := &testMessenger{status: core.Accepted}
	p := sink.config()
	p.SMS = sink
	web, d := account(t, db, "dispatch", p), account(t, db, "D1")
	b := guestBooking(d.id)
	b.Booking.Guest.Email = "rider@example.test"
	b.Booking.Guest.Phone = "7805550100"
	b.Booking.Rates = &core.Rates{Mode: "flat", Base: 1475}
	id := web.book(t, b)
	path := dispatchPath + "/" + id + "/notify"
	n := delivery.NotifyGuest{Request: create().Request, Version: 1, SettingsVersion: 1, Channel: "sms", Purpose: "confirmation", Consent: true}
	off := account(t, db, "dispatch")
	off.call(t, "POST", path, n, 422)
	for range 2 {
		web.call(t, "POST", path, n, 200)
	}
	if !web.outbox.ProcessOne(t.Context()) || web.outbox.ProcessOne(t.Context()) || len(sink.texts) != 1 || !strings.HasPrefix(sink.texts[0], "+17805550100 ") || !strings.HasSuffix(sink.texts[0], "STOP to opt out.") {
		t.Fatal("SMS consent or replay")
	}
	v := d.progress(t, id, 1)
	d.call(t, "POST", driverPath+id+"/close", rides.BillingRequest{DriverRevision: rides.DriverRevision{Revision: revision(v), ExpectedDriverID: d.id}, Confirm: true}, 200)
	n = delivery.NotifyGuest{Request: create().Request, Version: v + 1, SettingsVersion: 1, Channel: "email", Purpose: "receipt", Consent: true}
	web.call(t, "POST", path, n, 422)
	item := web.ledger(t).Entries[0]
	web.call(t, "POST", webAPI+"billing", finance.AccountingAction{Change: save(item.Saved), Action: "settle", Reference: "Synthetic receipt"}, 200)
	web.call(t, "POST", path, n, 200)
	if !web.outbox.ProcessOne(t.Context()) || len(sink.letters) != 1 || !strings.Contains(sink.letters[0].Text, "Paid CAD 14.75") || sink.letters[0].DeliveryID == "" {
		t.Fatal("missing paid receipt or delivery id")
	}
	item = web.ledger(t).Entries[0]
	web.call(t, "POST", webAPI+"billing", finance.AccountingAction{Change: save(item.Saved), Action: "dispute", Amount: 100, Reference: "Under review"}, 200)
	n.Request = create().Request
	web.call(t, "POST", path, n, 422)
}

func TestStreetAccessAndBoundedBodies(t *testing.T) {
	db := testDatabase(t)
	path := filepath.Join(t.TempDir(), "network.gz")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	g := gzip.NewWriter(f)
	_, err = g.Write([]byte("Waygon-Edmonton-2\t2026-12-25\nR\t0\t2\tRoad\t53540000,-113500000,53540000,-113495000\nA\t53540000,-113500000\t1 SAMPLE STREET\n"))
	if err != nil || g.Close() != nil || f.Close() != nil {
		t.Fatal("street fixture")
	}
	t.Setenv("WAYGON_MAP_FILE", path)
	web, d := account(t, db, "dispatch"), account(t, db, "D1")
	for _, name := range []string{"places", "route", "streets"} {
		d.call(t, "POST", webAPI+name, struct{}{}, 403)
		web.call(t, "POST", webAPI+name, nil, 415)
	}
	web.call(t, "POST", webAPI+"places", streets.Lookup{Query: strings.Repeat("x", 65536)}, 413)
	web.call(t, "POST", webAPI+"places", streets.Lookup{Query: "a"}, 422)
	found := read[streets.Suggestions](t, web.call(t, "POST", webAPI+"places", streets.Lookup{Query: "1 Sam"}, 200))
	if !found.Indexed || len(found.Places) != 1 {
		t.Fatal("no match")
	}
	start := found.Places[0].Point
	box := streets.Viewport{Center: start, Width: 500, Height: 500}
	if view := read[streets.StreetMap](t, web.call(t, "POST", webAPI+"streets", box, 200)); len(view.Streets) != 1 {
		t.Fatal("street map")
	}
	box.Width = 400000
	web.call(t, "POST", webAPI+"streets", box, 422)
	query := streets.Directions{Points: []core.Point{start, {Latitude: 53.54, Longitude: -113.496}}}
	if result := read[streets.RouteEstimate](t, web.call(t, "POST", webAPI+"route", query, 200)); result.Meters != 265 {
		t.Fatal("distance")
	}
	query.Points = make([]core.Point, 15)
	web.call(t, "POST", webAPI+"route", query, 422)
}
