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
| 2 | **Hosting & Operations Target** (Own Linux Server/VPS vs. PaaS vs. Cloud) | Prototype limit decided · hosting pending | **2026-12-25** — Run the entire prototype in one Docker container with a hard 1 GB memory budget. Measure memory and performance under repeatable load to catch inefficient changes early. Revisit capacity as usage grows. |
| 3 | **Driver Mobile App Platform & Framework** (Target OSes + RN/Flutter/Native) | Pending | _TBD_ |
| 4 | **Dispatch Web App (& Widgets) Stack** | Decided for dispatcher · widget scope open | **2026-12-25** — React with TypeScript. Let the browser own presentation, form state and theming. Go serves built assets, so there is no separate production frontend server. Start with authentication only. Enforce [dispatcher boundaries](../../../src/dispatcher/README.md) during tests and builds to keep features independent. Only `main.tsx` sits loose in `src/`. It mounts [App](../../../src/dispatcher/src/app/README.md), which connects independent features under `features/`. When ownership is unclear, develop the workflow in App first to avoid premature splits. Extract independent behavior as its boundaries become clear. Coordination may stay in App permanently. Each feature can import its own code and `core/`. Core stays independent of features and App. |
| 5 | **Backend Language, Framework & Repo Structure** | Go and monorepo selected | **2026-12-25** — Go owns business rules and JSON data. Separating UI from backend logic addresses the template coupling experienced in Cosound. The prototype uses net/http. Use a [root Makefile](../../../README.md) and sibling applications in `src/server`, `src/dispatcher` and `src/driver`. Each owns its source and dependencies. Go and React use `app/`, `core/` and `features/<name>/` under their own source roots. A single collapsible group keeps App and Core visible without special prefixes that interfere with Go package discovery. [App](../../../src/server/src/app/README.md) coordinates features and startup. Both applications enforce these boundaries in lint, tests and builds. Only the packaging step combines Go and the dispatcher assets. The driver directory is reserved for a later milestone. |
| 6 | **Primary Database, ORM/Query Layer & Geospatial** | Pending | _TBD_ |
| 7 | **Real-Time Dispatch Stream & Concurrency/State Store** *(timed offer timers deferred post-v1)* | Pending | _TBD_ |
| 8 | **Authentication & Session Management** | Prototype verified · production policy open | **Proposed** — Provisioned Dispatcher Admin, email/password and revocable browser sessions. [Implementation, rationale and review](02-dispatcher-authentication.md). Recovery, MFA, and production session policy remain open. |
| 9 | **Maps, Places & Routing Provider** | Pending | _TBD_ |
| 10 | **Notifications Stack (Push, SMS & Email)** | Pending | _TBD_ |
| 11 | **Payments & Billing Integration** | Pending | _TBD_ |
| 12 | **Observability, Logging & Error Tracking** | Pending | _TBD_ |
