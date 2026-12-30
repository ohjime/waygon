# Waygon technical decisions

> [The ride workflow](05-ride-workflow.md) is deployed. Run the full workflow on a disposable local fleet and verify sign-in, reads and logout after each [production deployment](../../../docker/README.md). Implementation choices marked Proposed are open for review.
> Private investigation materials stay outside the application repository.

## Pre-Existing Product Constraints (from Investigation)

- **Web role model:** Single full-access **Dispatcher Admin** role (no separate manager role).
- **Omitted vendor surface:** Omit the `Vote` navigation item.
- **Core domain invariants:**
  - Three independent ride state dimensions: **trip progress**, **driver assignment**, and **billing/settlement**.
  - **V1 ride assignment (Decided 2026-12-25):** Direct assignment + open available jobs only; timed ride offers (countdown accept/decline), auto-dispatch, and affiliate farm-out are deferred post-v1.
  - Asymmetric real-time updates: live connection for Dispatch Web; **"Push, then ask"** (visible high-priority push + REST refetch) for the Driver App, with atomic claim-once locking for open jobs and push delivery/receipt logging.
  - Server-enforced fleet permissions, explicit cancellation confirmation, idempotent card charges, and append-only payment and notification audit logs.

---

## Step-by-Step Tech Decisions

| # | Decision Area | Status | Chosen Option & Notes |
| --- | --- | --- | --- |
| 1 | **Backend architecture** | Decided for this release | A single stateful Go application serves HTTP, reads PostgreSQL and validates identities from a separate Keycloak process. No additional application services are needed for the first workflow. |
| 2 | **Hosting and operations** | Decided | **2026-12-26** · One 4 GB DigitalOcean Droplet. Route 53 resolves the apex, Dispatch, API and Auth. Caddy terminates HTTPS. Push a reviewed commit and use [make docker-deploy](../../../docker/README.md) over restricted SSH. A future clean database cutover is a separate operation. |
| 3 | **Driver platform** | Decided | **2026-12-26** · React Native and Expo Go for development. Publish a signed production-only Android ARM64 APK and checksum to GitHub Releases for every mobile update. Preserve its package, signing identity and increasing version code. Apple delivery is deferred. |
| 4 | **Dispatch web app** | Decided | **2026-12-26** · React and TypeScript with Vite. Go serves the light web app at the Dispatch origin. Retain the Trips table, New Booking and Reservation drawers. Features depend on their own Core and are wired in App. |
| 5 | **Language and repository structure** | Decided | **2026-12-26** · Go and three independent source roots under [src](../../../src/). Each owns app, core, features and examples. Reuse only generated contracts across applications. [Boundary checks](../../../bin/boundaries.mjs) keep repositories independent of clients and generated types. Keycloak belongs under Docker. |
| 6 | **Database and geospatial queries** | Decided for this release | **2026-12-26** · PostgreSQL 16, PostGIS and pgx. The server owns stored records, revisions, assignments, ledger entries and queued deliveries. A replaceable local index of public Edmonton addresses and roads supports search and route estimates. |
| 7 | **Real-time Dispatch and concurrency** | Proposed, deployed | One Go process sends server-sent events after commits. Dispatch refetches PostgreSQL state on an event, reconnect and a timer. Atomic claim, reservation versions, per-actor retry keys and a separate presence version protect competing changes. Multiple Go instances would need an external invalidation channel. |
| 8 | **Authentication and sessions** | Decided | **2026-12-26** · One [Keycloak](../../../docker/keycloak/README.md) realm with separate clients and an isolated database. Dispatch uses an authorization code and S256 PKCE. Driver uses browser approval with a device code. [Go](02-dispatch-authentication.md) enforces roles and stores an encrypted grant behind each session cookie. Account recovery and MFA remain open. |
| 9 | **Maps, places and routing** | Decided | **2026-12-30** · Dispatch uses Google Maps and inline Places search when enabled. Keep manual entry available. Request Google distance and duration for linked bookings and on demand for saved rides. Restrict the browser key by origin and API, cap daily requests and retain selected place IDs. Public intake stays separate. |
| 10 | **Notifications** | Decided | **2026-12-26** · Keep provider interfaces in server Core. Use a leased database queue with Firebase Cloud Messaging, Twilio SMS and an interchangeable email adapter. Prefer SendGrid HTTPS. Resend HTTPS also works on the Droplet. Each provider defaults to off. Keep foreground updates and separate app receipts. |
| 11 | **Payments and billing** | Decided for initial setup | **2026-12-26** · Use hosted Stripe Checkout in the sandbox through a replaceable gateway. Require a verified server callback for processor settlement. Keep payment activation off. Record cash confirmation, External handoff, account invoices, disputes and reports in the ledger without storing card data. |
| 12 | **Observability, Logging & Error Tracking** | Pending | _TBD_ |
| 13 | **Frontend modes** | Decided | **2026-12-26** · Each app owns its own fixtures and in-memory state. Expo Go offers Mock, Local through Metro, or Production at https://api.waygon.dev. Release builds default to Production and exclude the selector. Mock works without the API. |
| 14 | **Rides, New Booking and Reservation** | Decided | **2026-12-26** · Keep the [Rides table](../../../src/dispatch/src/features/rides/README.md), left booking drawer, right reservation drawer and Passenger section. Wire these surfaces to Go. Use synthetic data for preview screenshots. |
| 15 | **Mobile recovery** | Proposed, implemented | **2026-12-26** · Scope saved progress commands to their environment and driver. Use the original timestamp, version and request ID on retry. A blocked ride does not prevent other rides from syncing. Claims, edits and billing need a connection. Preserve unreadable steps separately only after explicit confirmation. |

## Guest trips and registered riders

**Decided · 2026-12-26** — Dispatch can book a trip for a passenger who supplies a phone number without an email or login. Dispatch keeps the trip record. Every registered rider account requires an email and can manage its own trip history, settings and payment methods. Matching an old phone number at signup does not grant access to guest trips. Rider accounts and migration are outside the current prototype.

**Proposed** — Keep a passenger's contact details on the booking. Give each trip an optional `rider_account_id`. Leave it empty for a guest trip. Verify the email at registration. For rider requests, Go checks the trip's account link against the signed-in account, including when opening a trip by ID.

**Acceptance example** — Dispatch books T1 by phone. Later, the rider registers and books T2 while signed in. Their history shows T2 only. A second person sharing that phone number cannot discover T1 or T2 by registering. A future recovery flow could verify a specific past booking before linking it. Defer that flow and any suggestions of past trips.
