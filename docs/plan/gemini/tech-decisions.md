# Waygon technical decisions

> The [production deployment](../../../docker/README.md) serves a signed-in visual starting point. Rides are synthetic. Live operations and integrations remain future work.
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
| 3 | **Driver platform** | Decided | **2026-12-26** · [React Native and Expo Go](../../../src/driver/README.md). Driver owns its UI, session logic, API adapter and examples. Background GPS and a development build remain open. |
| 4 | **Dispatch web app** | Decided | **2026-12-26** · [React and TypeScript](../../../src/dispatch/README.md) with Vite for local editing. Go serves compiled assets in production. [App](../../../src/dispatch/src/app/README.md) connects sign-in, Rides and logout. The local playground lives behind an explicit URL fragment. |
| 5 | **Language and repository structure** | Decided | **2026-12-26** · Go and three independent source roots under [src](../../../src/). Each owns app, core, features and examples. Reuse only generated contracts across applications. [Boundary checks](../../../bin/boundaries.mjs) keep repositories independent of clients and generated types. Keycloak belongs under Docker. |
| 6 | **Database and geospatial queries** | Decided for this release | PostgreSQL 16 with PostGIS and pgx through database/sql. Compose runs a release step before serving HTTP. The local [radius and claim examples](../../../src/server/src/examples/README.md) illustrate parameterized queries. Versioned migrations and query generation remain open. |
| 7 | **Real-Time Dispatch Stream & Concurrency/State Store** *(timed offer timers deferred post-v1)* | Pending | _TBD_ |
| 8 | **Authentication and sessions** | Decided | **2026-12-26** · One [Keycloak](../../../docker/keycloak/README.md) realm with separate clients and an isolated database. Dispatch uses an authorization code and S256 PKCE. Driver uses browser approval with a device code. [Go](02-dispatch-authentication.md) enforces roles and stores an encrypted grant behind each session cookie. Account recovery and MFA remain open. |
| 9 | **Maps, Places & Routing Provider** | Pending | _TBD_ |
| 10 | **Notifications Stack (Push, SMS & Email)** | Pending | _TBD_ |
| 11 | **Payments & Billing Integration** | Pending | _TBD_ |
| 12 | **Observability, Logging & Error Tracking** | Pending | _TBD_ |
| 13 | **Frontend modes** | Decided | **2026-12-26** · Each app owns its own fixtures and in-memory state. Expo Go offers Mock, Local through Metro, or Production at https://api.waygon.dev. Release builds default to Production and exclude the selector. Mock works without the API. |
| 14 | **Rides visual prototype** | Decided | **2026-12-26** · [Rides](../../../src/dispatch/src/features/rides/README.md) is the signed-in landing page. New Booking opens on the left and Reservation on the right. Both show Passenger only. Sample data stays local in the view and ride actions remain inert. Log out is real. Live paging behavior remains unknown. |

## Guest trips and registered riders

**Decided · 2026-12-26** — Dispatch can book a trip for a passenger who supplies a phone number without an email or login. Dispatch keeps the trip record. Every registered rider account requires an email and can manage its own trip history, settings and payment methods. Matching an old phone number at signup does not grant access to guest trips. Rider accounts and migration are outside the current prototype.

**Proposed** — Keep a passenger's contact details on the booking. Give each trip an optional `rider_account_id`. Leave it empty for a guest trip. Verify the email at registration. For rider requests, Go checks the trip's account link against the signed-in account, including when opening a trip by ID.

**Acceptance example** — Dispatch books T1 by phone. Later, the rider registers and books T2 while signed in. Their history shows T2 only. A second person sharing that phone number cannot discover T1 or T2 by registering. A future recovery flow could verify a specific past booking before linking it. Defer that flow and any suggestions of past trips.
