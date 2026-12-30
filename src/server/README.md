# Waygon server

[Go](src/main.go) starts [App](src/app/README.md). Compose runs `/dispatch migrate` before the web service starts. It creates the application sessions and [ride tables](src/features/rides/schema.sql) under the restricted application role. Only local development adds example tables. Keycloak uses an isolated database and role on the same PostgreSQL instance.

## Access and API

[Auth](src/features/auth/) verifies the signed identity, issuer, audience, client, expiry and role. Login state binds the callback to a verifier and nonce. The API stores a digest of a random session ID and an encrypted Keycloak grant. Renewal locks only that session. Dispatch retains an eight-hour maximum. A newly approved Driver session with Keycloak `offline_access` expires after seven days of inactivity. Only a successful Driver `GET /api/auth/session` with `Waygon-Driver-Activity: foreground` renews both the opaque cookie and its database deadline. Background requests never renew the window. Logout removes the session, ends browser SSO and requests [revocation of the offline grant](https://www.keycloak.org/securing-apps/oidc-layers#token-revocation-endpoint). Existing ordinary grants keep their shorter lifetime. [App](src/app/api.go) checks the session and role before it gives a verified actor to Rides. The subject stays private.

| Caller | Method and route | Successful result |
| --- | --- | --- |
| Health probe | `GET /api/health` | Go can reach PostgreSQL |
| Dispatcher Admin | `GET /auth/login` and `GET /auth/callback` | Authorization code sign-in with PKCE |
| Driver | `POST /api/auth/device` and `POST /api/auth/device/poll` | Device challenge, then browser approval and a session cookie |
| Either account | `GET /api/auth/session` and `POST /api/auth/logout` | Current identity or revoked session |
| Dispatcher Admin | `POST /api/dispatch/rides/search` | 40 rows per page, roster, fleet time and overdue receipts. Defaults to the five active statuses. Pass an exact `statuses` list to include completed or canceled rides, or a single `status` preset. |
| Dispatcher Admin | `POST /api/dispatch/guests/search` | Up to eight matching guest contacts, without trip history |
| Dispatcher Admin | `POST /api/dispatch/rides` | Guest booking, optionally assigned in the same transaction |
| Dispatcher Admin | `GET` and `PUT /api/dispatch/rides/{id}` | Reservation with history or a version-checked edit |
| Dispatcher Admin | `POST /api/dispatch/rides/{id}/cancel` | Explicitly confirmed cancellation and void billing, optionally archived together |
| Dispatcher Admin | `POST /api/dispatch/quote?rideId=…` | Current fare for a draft, with the existing reservation identified for coupon checks |
| Dispatcher Admin | `GET /api/dispatch/rides/{id}/deliveries` | Latest 50 notifications with their state transitions |
| Dispatcher Admin | `GET /api/dispatch/events` | Server-sent invalidations containing no ride details |
| Driver | `GET /api/driver/work` | Account-specific roster ID, presence version, work and pending notices |
| Driver | `POST /api/driver/presence` | Versioned availability, optional foreground location and app receipts |
| Online Driver | `POST /api/driver/rides/{id}/claim` | One atomic winner for an open job |
| Online assignee | `POST /api/driver/rides/{id}/progress` | Next allowed step with device and server timestamps |
| Online assignee | `POST /api/driver/rides/{id}/close` | One External billing handoff after completion |

A new Driver account has an empty roster ID and presence version zero until it first goes online. Each successful heartbeat advances the version. A stale update receives 409. An expected driver ID can only reject a changed account. The signed-in subject always selects the driver. For ride commands, only a 403 with problem type `urn:waygon:driver-offline` identifies a recoverable missing heartbeat. An account mismatch immediately ends the client shift. Open jobs omit contacts and expose destinations only when the fleet permits it. Internal notes are never returned to Driver.

[Command handling](src/features/rides/commands.go) records a reservation version and an event together. Keep the original request ID and body after a timeout. A repeated accepted command returns the original revision. An altered payload under the same key, a stale decision or an invalid transition conflicts. Consult the [workflow](../../docs/plan/gemini/05-ride-workflow.md) for ordering and recovery.

## Estimates and bookings

`POST /api/dispatch/quote` reads a draft without requiring a passenger or creating a reservation. Use the trip, service and applicable payment terms. Optional customer ID or guest phone can check a per-passenger coupon limit. The booking transaction enforces passenger details, service questions and redemption limits.

Dispatch can send `routeEstimate` beside `booking` when creating or updating a ride. The pricing engine uses it only for missing measurements. Local route estimates and measurements supplied by existing API clients persist in the booking. Dispatch calculates driving estimates automatically. For Google, the fare JSON stores Waygon’s monetary subtotal, applied rates and charges. The raw Google route, distance and duration stay out of storage. Opening a ride displays points only. Repeated quotes for the same linked itinerary reuse the active estimate. Review the [Google Routes policies](https://developers.google.com/maps/documentation/routes/policies) and [service terms, section 20](https://cloud.google.com/maps-platform/terms/maps-service-terms).

The reservation response can include `plannedDrive`. Waygon uses the Edmonton road graph to measure the ordered pickup, stops and destination when booking or changing the itinerary. This saves two integers in `rides` in the same transaction. No external routing call runs on read. Driver work reports these as fallbacks for missing trip measurements. They never enter billing, zone selection or driver earnings. Missing or disconnected points clear a stale plan. No background job changes historical rides.

`allowPendingFare` lets Dispatch save a metered trip when directions fail. If `pendingEstimate` is true, there is no agreed total. The driver cannot close it. Dispatch can reprice the ride with a route or provide a reviewed subtotal and reason at closure. Flat fares and metered trips with complete measurements keep their normal billing flow. Older clients and bulk imports still require complete metered inputs.

## Reservation locations and permissions

An itinerary has a pickup, up to eight ordered intermediate stops and a destination. The same limit applies to quoting, updating and Driver changes. The local router accepts two to ten points. Reservation details for imports and assigned Driver work can include `localPins`, indexed from zero at pickup. The Edmonton civic and public venue indexes provide approximate matches. A missing imported destination may also match a pickup at the same address for the same rider. The assigned work list resolves these matches in one batch. The ride table performs no lookup. They supply a preview when the fleet has no recorded coordinate. They never overwrite the booking or set a pricing zone.

`POST /api/dispatch/rides` and `GET` / `PUT /api/dispatch/rides/{id}` support optional `placePoints` alongside `booking`. The booking retains each selected pickup, stop and destination as the address text confirmed on submission and its place ID. Dispatch and Driver read the same fields. Dispatch does not persist suggestion lists or substitute a name or address from Place Details. The server rejects new linked search fragments ending in an ellipsis and placeholder pins. Existing trips can still be edited without changing their locations.

An empty `landmarkIds` array means all the submitted labels are complete, including a label without commas. Older bookings can list legacy IDs requiring a display lookup or omit the field. For an omitted array, a linked label with no comma is treated as a possible search fragment. `POST /api/dispatch/rides/search` returns optional `pickupLandmarkId` and `destinationLandmarkId` for these legacy links only. See [Google’s address policy](https://developers.google.com/maps/documentation/places/web-service/policies#autocomplete_for_end_user_addresses) for the limits of the transaction-specific street address exception.

`POST /api/dispatch/places` returns pinned results in `places`. For an exact public venue name, optional `labels` also contains independently published addresses without a parcel pin. These require a street match and never supply coordinates for navigation or pricing.

[Place points](src/features/rides/places.go) are disposable. A single transaction removes detached points and upserts selected coordinates with their original fetch times. Reads skip entries aged 28 days or more. The server purges them at startup and hourly. A copied point retains its age. The unlogged table can be rebuilt from place IDs after a database recovery. Keep its data out of backups and exports. These points never supply zone tests, permanent route pins or audit fields. See [Google Maps service terms, sections 1 and 15](https://cloud.google.com/maps-platform/terms/maps-service-terms).

[Reservation updates](src/features/rides/booking.go) check the ride version, linked customer, driver and number of completed stops. Corrections to closed or void rides keep financial records and skip driver notices. Linked identities stay fixed. Only administrators may correct an unlinked guest on a saved ride.

The [driver record](src/features/fleet/driver_details.go) keeps photos and operational details separate from the roster. Dispatch can update a driver and versioned vehicle links in one transaction through `PUT /api/dispatch/members`. A stale link rolls the entire change back. Driver data and assignments are available to dispatchers. Changes to staff access still require administrator permission.

[Account membership](src/features/fleet/assignments.go) uses `PUT /api/dispatch/directory/membership` with account and customer versions. The operation changes only the account link. For existing customers, [directory updates](src/features/fleet/directory.go) compare the submitted record with the locked version. A dispatcher may change notes only. The [processor](src/features/finance/processor.go) gives dispatchers the setup availability and mode for an active customer, without a saved-card list. Card setup requires consent, an enabled provider and the matching customer version. Management and banking remain administrator operations.

## Reports

`GET /api/dispatch/reports/weekly` aggregates the last six complete weeks in the configured reporting time zone in one database snapshot. The start and end bounds use local midnight. Weekly revenue and the exported ride summaries use the same ledger totals by pickup date. New and returning counts use distinct customer IDs with completed trips and earlier completed pickups. Closed completed imports missing ledger entries contribute only to `unpostedTrips` and `unpostedFares` alongside the completed count. Historical payments marked `importedPaid` use the original fare. The import timestamp cannot establish a payment date. See [trip import](../../docs/trip-import.md#payments-and-weekly-revenue). The dashboard read creates no saved reports. Generating a CSV creates a report snapshot through the existing report operation. Driver revenue groups posted charges by the driver on the ledger. A later reservation correction can change the trip assignment without transferring the commission. The driver ID distinguishes drivers who share the same name.

`GET /api/dispatch/drivers/{id}/ratings` pages through ratings of the driver. New ratings record the driver at submission. Legacy ratings use the assignment at migration. `GET /api/dispatch/drivers/{id}/history` accepts `rides` or `online` and an inclusive date range. Shift intervals open and close on presence transitions. A lapse longer than the presence timeout ends the interval. There is no reconstruction of sessions from before tracking was introduced.

## Reservation audit trail

**Ride commands.** [Go's transaction model](https://go.dev/doc/database/execute-transactions) keeps the trip write, pricing effects, history and pending notices in the same database transaction. [The command handler](src/features/rides/commands.go) adds one event for each accepted version. The primary key is `(ride_id, version)`. The private actor and request ID identify a retry. A repeat returns the original result and a failed transaction leaves no event. The optional `archive` flag on cancellation records a single `deleted` action. Restoring keeps the canceled status and the prior versions.

**What staff see.** Dispatch receives the action, version, signed-in operator’s name and role, occurrence time and database recording time. [The change list](src/features/rides/audit.go) compares the existing and normalized booking in memory. It writes only fixed field names to the existing event insert. Notes, addresses, contact values, identity subjects and request fingerprints stay out of the displayed history. The editable booking agent is separate from the original author. Older bookings can use their original `bookedBy` value. Other older events may lack attribution and field names. See the [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) on identifying events and excluding sensitive values.

**Notifications.** [The database trigger](src/features/delivery/schema.sql) captures state changes made by the queue and worker, including retries. Manual requests record the requesting operator. The [history query](src/features/delivery/delivery.go) selects up to 50 deliveries for one ride before joining their transitions in one round trip. It uses `deliveries_ride` and `delivery_events_history`. Driver app acknowledgments are separate. An accepted provider request cannot establish that the passenger saw the message.

**Scope.** This is an application history of committed changes. Quotes and notification previews are reads. They do not alter the ride, redeem coupons, enqueue deliveries or produce a new ride version. [Other Go commands](src/core/command.go) use `operation_log` for receipts and replay. Failed requests, arbitrary SQL and privileged database changes are outside this history. The application appends events. A database owner can still alter them.

**Performance checks.** The [multicolumn indexes](https://www.postgresql.org/docs/current/indexes-multicolumn.html) begin with the ID used to scope each lookup. Use `EXPLAIN (ANALYZE, BUFFERS)` on a disposable database with fictional records to inspect plans after schema changes. Run `go test -run '^$' -bench BenchmarkChangedFields -benchmem ./src/features/rides` from this directory for just the Go comparison cost. The benchmark excludes database and network time.

## Changes for manual dispatch and Driver 0.2

Keycloak supplies the web role. `fleet_members.dispatch_only` limits operations inside the application. Existing staff retain access. An explicit pending record controls its own privilege level. After bootstrap, additional unlisted staff default to restricted dispatcher access. An existing administrator can grant a different user administrator access. Use `core.AdminWrite` on privileged writes and check access on replay.

The new Dispatch operations are `GET /api/dispatch/branding`, `GET /api/dispatch/pricing/postal`, `PUT /api/dispatch/pricing/order`, `GET /api/dispatch/billing/processor` and `POST /api/dispatch/billing/cards`. Catalog, directory, settings, reports, invoice searches, quote requests, public schedules and reservations also gained fields. Compare [OpenAPI](openapi.json) with both generated clients.

Driver presence can retain the latest opt-in sample. Driver work includes service restrictions and allowed changes at billing. The profile includes optional email consent. Driver and Dispatch use the same validation for final charges. The shift position alone qualifies for proximity checks. The stored map position is display-only.

## Contracts and checks

Huma registers the same ride operations for runtime and [OpenAPI export](openapi.json). [Examples](src/examples/README.md) and the HTTP schema endpoint are enabled only for local development. Authentication and health have their own handlers. Run `make generate` followed by `make check-generated` after changing Go. Review the schema with both [Dispatch](../dispatch/src/core/generated/examples.d.ts) and [Driver](../driver/src/core/generated/api.d.ts) declarations. Run `make test-server` and `make check` from the root. The latter uses a separate local database and real Keycloak.

## Other application features

[App](src/app/) assembles the feature dependencies. [Fleet](src/features/fleet/) owns membership, vehicles, people and settings. [Pricing](src/features/pricing/) resolves the active service, rate groups, zones and coupons. [Rides](src/features/rides/) records the booking and fare, consumes driver commands and owns intake, messaging and imports. [Finance](src/features/finance/) owns the ledger, settlements, disputes, invoice records, saved reports and hosted checkout. [Streets](src/features/streets/) handles the local map, civic address lookup and road estimates.

The [notification worker](src/features/delivery/worker.go) leases pending deliveries, rechecks eligibility and calls the [provider interfaces](src/core/providers.go) without holding the database connection during network I/O. A provider acknowledgment differs from a Driver receipt and from human confirmation. An uncertain external handoff needs reconciliation. Provider-specific HTTP and SMTP requests stay in [connectors](src/features/connectors/). See [service configuration](../../docker/README.md#service-configuration) to change vendors. Browser and native clients never receive server credentials.

## Saved cards in test mode

An enabled test processor and administrator access are required for saved-card trip payments. The existing add-only dispatcher path stays separate. The customer’s Billing tab and the booking form use Stripe-hosted setup. Stripe holds card details. The card list exposes a masked label, availability and opaque choices. It does not expose Stripe payment method IDs. The restricted test key needs customer creation, card listing, Checkout Session creation and PaymentIntent creation, confirmation and retrieval. The optional default-card portal uses separate Stripe portal permissions.

The new POST operations under `/api/dispatch/billing/cards/` are `permission`, `charge` and `status`. The permission records the operator’s attestation, card choice, terms and time. Revocation applies to earlier bookings too. A subsequent grant receives a new ID. A Credit booking must include the selected customer’s active `cardAuthorization`. Driver work, fare calculations and ledger recording continue to use the External handoff. Closing the trip never starts a charge.

Only a completed, closed, unarchived Credit trip with the exact eligible ledger version and fare can be charged. The server reserves one attempt, prepares an unconfirmed test PaymentIntent, rechecks the grant and amount, stores the intent, then confirms it off-session. A replay reads the same attempt. The status endpoint only retrieves a known intent. A lost response cannot reopen a payment until its result is verified. If an intent remains pending, reconcile it in the sandbox. Existing Checkout webhooks continue to handle hosted links. Sandbox card results stay separate from real settlement. Switching on live Checkout does not enable saved-card charging.
