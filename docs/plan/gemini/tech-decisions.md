# EverTransit In-House Replacement — Tech Decisions Tracker

> **Status:** Planning & interactive tech selection. The [local prototype](../../../README.md) is an experiment. Go and React are selected for Dispatcher Admin authentication. [Milestone 1](02-dispatcher-authentication.md) records scope, code and review results.
> **Local references** · The investigation notes on system architecture, driver connections, static analysis and web surfaces stay in the private workspace outside this repository.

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
| 1 | **Backend Architecture Style** (Stateful API + DB vs. BaaS vs. Serverless) | In Discussion | _TBD_ |
| 2 | **Hosting & Operations Target** | Prototype budget decided · hosting pending | **2026-12-26** — The [local stack](../../../docker/README.md) keeps a combined 1 GB steady-state limit across Go with compiled React assets (400 MB) and PostgreSQL with PostGIS (600 MB). The optional Keycloak container adds a separate 1 GB local limit. **Proposed** — Start with one 4 GiB Droplet, allow 2 GB for Keycloak and measure simultaneous sign-ins and dispatch traffic before production. A separate service can move hosts later. |
| 3 | **Driver Mobile App Platform & Framework** | React Native with Expo selected | **2026-12-26** — [Open Wagon Driver](../../../src/driver/README.md) uses Expo Go on a physical iPhone. Reuse shared auth models, provider, repository and reducer. Driver has its own account, UI, HTTP adapter and [examples](../../../src/driver/src/examples/README.md). Background GPS and a development build remain open. |
| 4 | **Dispatch Web App (& Widgets) Stack** | Decided for dispatcher · widget scope open | **2026-12-25** — React with TypeScript. Let the browser own presentation, form state and theming. Go serves built assets, so there is no separate production frontend server. The first milestone covers authentication. Keep shared authentication models, providers and repositories under `src/shared/core/`. Each app injects its own HTTP client. [Boundary checks](../../../bin/boundaries.mjs) restrict models to models and keep repositories independent of clients and generated contracts. [Main](../../../src/dispatcher/src/main.tsx) creates the instances once through App’s factory so features can share data access while keeping screen state local. Enforce [dispatcher boundaries](../../../src/dispatcher/README.md) during tests and builds to keep features independent. Only `main.tsx` sits loose in `src/`. It mounts [App](../../../src/dispatcher/src/app/README.md), which connects independent features under `features/`. When ownership is unclear, develop the workflow in App first to avoid premature splits. Extract independent behavior as its boundaries become clear. Coordination may stay in App permanently. Each feature can import its own code and `core/`. Core stays independent of features and App. |
| 5 | **Backend Language, Framework & Repo Structure** | Go and monorepo selected | **2026-12-26** — Go owns business rules and JSON. The lower measured memory use in the initial comparison favoured Go. The [root Makefile](../../../README.md) manages sibling apps in `src/server`, `src/dispatcher` and `src/driver`. Each source root has `app/`, `core/`, `features/<name>/` and a separate `examples/` folder. [App](../../../src/server/src/app/README.md) connects the parts. Keep lessons separate from product features. [Agent checks](../../../src/AGENTS.md) verify the Go OpenAPI export and [dispatcher types](../../../src/dispatcher/src/examples/README.md). Vite runs independently during editing. Go serves the compiled dispatcher. |
| 6 | **Primary Database, ORM/Query Layer & Geospatial** | PostgreSQL and PostGIS selected for the prototype | **2026-12-26** — PostgreSQL 16 with PostGIS supports [radius filtering and atomic claims](../../../src/server/src/examples/README.md). Use the CoSound Compose pattern with a separate database, private volume and release command. Swap the vector extension for PostGIS. Go uses pgx through database/sql with parameterized SQL. Keep the first queries visible. Versioned migrations and query code generation remain open. The SQLite demo volume stays separate. |
| 7 | **Real-Time Dispatch Stream & Concurrency/State Store** *(timed offer timers deferred post-v1)* | Pending | _TBD_ |
| 8 | **Authentication & Session Management** | Keycloak service selected · app integration pending | **2026-12-26** — Keep [Keycloak](../../../src/keycloak/README.md) independently runnable alongside Go, Dispatcher and Driver in this monorepo so an agent can trace configuration, tests and application behavior in one checkout. Give it a separate database and role on the existing PostgreSQL instance. [Dispatcher Admin](02-dispatcher-authentication.md) and Driver still use Go sessions. [Registered riders](#guest-trips-and-registered-riders) require email. Phone-only trips remain guest bookings. Client integration, provisioning, recovery and MFA remain open. |
| 9 | **Maps, Places & Routing Provider** | Pending | _TBD_ |
| 10 | **Notifications Stack (Push, SMS & Email)** | Pending | _TBD_ |
| 11 | **Payments & Billing Integration** | Pending | _TBD_ |
| 12 | **Observability, Logging & Error Tracking** | Pending | _TBD_ |
| 13 | **Frontend mock clients** | Ownership decided · launch modes proposed | **2026-12-26** — Dispatcher and Driver each own their mock implementation, fixtures, scenarios and in-memory state. Keep them in the respective application. Similar login responses today do not imply that web and mobile workflows change together. Accept small repetitions and keep the existing shared HTTP signature. **Proposed** — Each App selects its own client at startup. Keep the local Go server available for integration tests. |
| 14 | **Rides visual prototype** | Local preview only | **2026-12-26** — [Rides](../../../src/dispatcher/src/features/rides/README.md) uses fictional rows and static controls. New Booking opens from the left and Reservation from the right. Both show Passenger only because this fleet does not use booking agents. Keep other navigation and actions inert. Live paging behavior remains unknown. |

## Guest trips and registered riders

**Decided · 2026-12-26** — Dispatch can book a trip for a passenger who supplies a phone number without an email or login. Dispatch keeps the trip record. Every registered rider account requires an email and can manage its own trip history, settings and payment methods. Matching an old phone number at signup does not grant access to guest trips. Rider accounts and migration are outside the current prototype.

**Proposed** — Keep a passenger's contact details on the booking. Give each trip an optional `rider_account_id`. Leave it empty for a guest trip. Verify the email at registration. For rider requests, Go checks the trip's account link against the signed-in account, including when opening a trip by ID.

**Acceptance example** — Dispatch books T1 by phone. Later, the rider registers and books T2 while signed in. Their history shows T2 only. A second person sharing that phone number cannot discover T1 or T2 by registering. A future recovery flow could verify a specific past booking before linking it. Defer that flow and any suggestions of past trips.
