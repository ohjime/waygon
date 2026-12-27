# Waygon server

[Go](src/main.go) starts [App](src/app/README.md). Compose runs `/dispatch migrate` before the web service starts. It creates the application sessions and [ride tables](src/features/rides/schema.sql) under the restricted application role. Only local development adds example tables. Keycloak uses an isolated database and role on the same PostgreSQL instance.

## Access and API

[Auth](src/features/auth/) verifies the signed identity, issuer, audience, client, expiry and role. Login state binds the callback to a verifier and nonce. The API stores a digest of a random session ID and an encrypted Keycloak grant. Renewal locks only that session. The maximum application session lifetime is eight hours. [App](src/app/api.go) checks the session and role before it gives a verified actor to Rides. The subject stays private.

| Caller | Method and route | Successful result |
| --- | --- | --- |
| Health probe | `GET /api/health` | Go can reach PostgreSQL |
| Dispatcher Admin | `GET /auth/login` and `GET /auth/callback` | Authorization code sign-in with PKCE |
| Driver | `POST /api/auth/device` and `POST /api/auth/device/poll` | Device challenge, then browser approval and a session cookie |
| Either account | `GET /api/auth/session` and `POST /api/auth/logout` | Current identity or revoked session |
| Dispatcher Admin | `POST /api/dispatch/rides/search` | Filtered rows, roster, fleet time and overdue receipts |
| Dispatcher Admin | `POST /api/dispatch/guests/search` | Up to eight matching guest contacts, without trip history |
| Dispatcher Admin | `POST /api/dispatch/rides` | Guest booking, optionally assigned in the same transaction |
| Dispatcher Admin | `GET` and `PUT /api/dispatch/rides/{id}` | Reservation with history or a version-checked edit |
| Dispatcher Admin | `POST /api/dispatch/rides/{id}/cancel` | Explicitly confirmed cancellation and void billing |
| Dispatcher Admin | `GET /api/dispatch/events` | Server-sent invalidations containing no ride details |
| Driver | `GET /api/driver/work` | Account-specific roster ID, presence version, work and pending notices |
| Driver | `POST /api/driver/presence` | Versioned availability, optional foreground location and app receipts |
| Online Driver | `POST /api/driver/rides/{id}/claim` | One atomic winner for an open job |
| Online assignee | `POST /api/driver/rides/{id}/progress` | Next allowed step with device and server timestamps |
| Online assignee | `POST /api/driver/rides/{id}/close` | One External billing handoff after completion |

A new Driver account has an empty roster ID and presence version zero until it first goes online. Each successful heartbeat advances the version. A stale update receives 409. An expected driver ID can only reject a changed account. The signed-in subject always selects the driver. For ride commands, only a 403 with problem type `urn:waygon:driver-offline` identifies a recoverable missing heartbeat. An account mismatch immediately ends the client shift. Open jobs omit contacts and expose destinations only when the fleet permits it. Internal notes are never returned to Driver.

[Command handling](src/features/rides/commands.go) records a reservation version and an event together. Keep the original request ID and body after a timeout. A repeated accepted command returns the original revision. An altered payload under the same key, a stale decision or an invalid transition conflicts. Consult the [workflow](../../docs/plan/gemini/05-ride-workflow.md) for ordering and recovery.

### Changes for manual dispatch and Driver 0.2

Keycloak supplies the web role. `fleet_members.dispatch_only` limits operations inside the application. Existing staff retain access. An explicit pending record controls its own privilege level. After bootstrap, additional unlisted staff default to restricted dispatcher access. An existing administrator can grant a different user administrator access. Use `core.AdminWrite` on privileged writes and check access on replay.

The new Dispatch operations are `GET /api/dispatch/branding`, `GET /api/dispatch/pricing/postal`, `PUT /api/dispatch/pricing/order`, `GET /api/dispatch/billing/processor` and `POST /api/dispatch/billing/cards`. Catalog, directory, settings, reports, invoice searches, quote requests, public schedules and reservations also gained fields. Compare [OpenAPI](openapi.json) with both generated clients.

Driver presence can retain the latest opt-in sample. Driver work includes service restrictions and allowed changes at billing. The profile includes optional email consent. Driver and Dispatch use the same validation for final charges. The shift position alone qualifies for proximity checks. The stored map position is display-only.

## Contracts and checks

Huma registers the same ride operations for runtime and [OpenAPI export](openapi.json). [Examples](src/examples/README.md) and the HTTP schema endpoint are enabled only for local development. Authentication and health have their own handlers. Run `make generate` followed by `make check-generated` after changing Go. Review the schema with both [Dispatch](../dispatch/src/core/generated/examples.d.ts) and [Driver](../driver/src/core/generated/api.d.ts) declarations. Run `make test-server` and `make check` from the root. The latter uses a separate local database and real Keycloak.

## Other application features

[App](src/app/) assembles the feature dependencies. [Fleet](src/features/fleet/) owns membership, vehicles, people and settings. [Pricing](src/features/pricing/) resolves the active service, rate groups, zones and coupons. [Rides](src/features/rides/) records the booking and fare, consumes driver commands and owns intake, messaging and imports. [Finance](src/features/finance/) owns the ledger, settlements, disputes, invoice records, saved reports and hosted checkout. [Streets](src/features/streets/) handles the local map, civic address lookup and road estimates.

The [notification worker](src/features/delivery/worker.go) leases pending deliveries, rechecks eligibility and calls the [provider interfaces](src/core/providers.go) without holding the database connection during network I/O. A provider acknowledgment differs from a Driver receipt and from human confirmation. An uncertain external handoff needs reconciliation. Provider-specific HTTP and SMTP requests stay in [connectors](src/features/connectors/). See [service configuration](../../docker/README.md#service-configuration) to change vendors. Browser and native clients never receive server credentials.
