# Open Wagon · FastAPI implementation and server comparison

**Handoff to Antigravity · Gemini Neon (XHigh)**

The decision is whether FastAPI or Go is a better fit for a maintainable dispatcher authentication service under a hard one-gigabyte memory budget. Build and test the FastAPI candidate, then compare the two servers on the same machine. Leave the React implementation and any Claude frontend work for later.

| Fixed input | Value |
| --- | --- |
| Baseline | `go+react` at `ea179df11bd8037f60a863291dad40c067635820` |
| Candidate | `fastapi+react`, branched from that commit |
| UI | Identical React production assets built once, same browser suite |
| Runtime | One server container at a time, one CPU, 1,000,000,000 bytes of RAM, memory plus swap capped at the same value, PID limit 96 |
| Storage | Separate disposable SQLite volumes, matching schema, row counts, WAL and durability settings |
| Scope | One Dispatcher Admin, sign-in, empty Home, session recovery and sign-out |

## 1 · Preserve the control

Work only in the supplied candidate checkout. Record the starting SHA and check for user changes. Export the pinned Go tree into an ignored scratch directory with `git archive` before replacing backend files. Leave Go, main, the public repository and other worktrees untouched. Keep the React source and lockfile unchanged. Compare the built asset hashes. Do not add rides, a real-time product API, a second frontend server or any paid service.

Use loopback and generated accounts exclusively. Use unique container names, image tags, ports, volumes and Compose project names. The original demo uses a persistent volume and the original browser runner pauses it. Isolate the runner first. Never use the demo database, credentials, vendor endpoints or a cloud deployment. Stop only resources created by this run. Keep credentials, cookies and raw traces out of Git and reports. Leave changes local for review. No push, merge or history rewrite.

## 2 · Port the backend by responsibility

```text
src/server/
├── pyproject.toml          # pinned toolchain and matching lockfile
├── src/
│   ├── main.py             # entry, imports app
│   ├── app/                # application factory, lifespan, routes, static files
│   ├── core/               # SQLite connection and general infrastructure
│   └── features/
│       └── auth/           # schema, credential verification, sessions, HTTP handlers
└── test/                   # behavioral and dependency tests
```

App composes Core and any feature. Unclear workflows can live here until ownership becomes clear. Core stays independent. Each feature can use its own packages and Core only. Keep the grouping directory free of logic. Allow minimal Python package markers where needed. Use FastAPI conventions, one Uvicorn worker initially, bounded blocking work and predictable shutdown. Close the database if initialization fails. Keep dependencies small and reproducible.

Read the original Go handlers, [authentication contract](02-dispatcher-authentication.md), [App guide](../../../src/server/src/app/README.md) and tests first. Preserve the three HTTP routes, methods, JSON shape, request limits, error statuses, cross-origin protection, cache policy, static asset headers and role. Check validation differences such as FastAPI's default 422. Keep CLI-only idempotent provisioning from stdin, matching Argon2id parameters, two parallel hash slots, per-IP throttling, eight-hour sessions, cookie flags, rotation, expiry, revocation and restart recovery. Maintain equivalent SQLite semantics and synthetic fixture compatibility.

Update Dockerfile, Compose, build and provisioning scripts, dependency lock, root Make targets and relevant READMEs. Preserve the existing local commands and the non-root, read-only runtime. Build tools and load generators run outside the measured container. Replace Go-only checks on the candidate with Python formatting, lint, type and test checks plus an import-boundary test covering relative, absolute, nested and re-exported imports. Keep dispatcher linting intact. Prove illegal imports fail with temporary fixtures.

## 3 · Review before measuring

Run separate implementation, independent test design and critical review passes. Use independent Antigravity reviewers when available. Record actual model, role, findings, corrections and retest evidence. If reviewers are unavailable, label self-review accurately. Defer the separate Claude React assignment.

- Run the same black-box HTTP checks on both binaries. Validate malformed requests, wrong password, rate limits, duplicate provisioning, logout replay, expired sessions, restart and concurrent requests.
- Run lint, unit tests, build and the browser scenarios on both. Verify reload, two-tab sign-out and retry after a failed logout. Preserve baseline Go race checks.
- Review architecture, unnecessary abstraction, resource bounds, blocking calls, database contention and cleanup. Fix candidate regressions and repeat affected checks. Label any remaining mismatch before interpreting performance.

## 4 · Repeatable one-GB experiment

Add a reproducible harness under `test/` and document one-command smoke and full runs. Run both. Record hardware, OS, Docker engine and VM limits, versions, image digests, fixture sizes, effective cgroup limits, worker counts and client settings. Keep the host and other workloads comparable. Run one target at a time. Use separate load-generator processes outside the server cgroup and verify the client has spare capacity. Alternate Go-first and Python-first across at least three paired repetitions. Use the same seeded inputs, timeouts and pacing. Report variability and all failed runs.

| Stage | Workload and measurements |
| --- | --- |
| Build and deploy | Separate cold and warm build time, image size, container creation, start to first successful readiness check, first provisioning and first authenticated response. Time an existing-volume restart too. Use isolated caches, never clear shared caches. Track build memory separately from startup and provisioning peaks. |
| Idle | Sample after readiness and for two quiet minutes after warm-up. Record median, peak and change over time. |
| HTTP | Independently test static assets, signed-out and authenticated session reads, real login/session/logout cycles and a realistic mixed trace. Ramp 1, 5, 10, 25, 50, 100, 200 concurrent clients, extending only while safe. Warm up 15 seconds and measure at least 60 seconds per step. Validate response bodies. Count expected throttles separately from successful operations and failures. Keep hash costs and limits enabled. |
| WebSockets | Neither baseline ships a WebSocket endpoint. Add equivalent isolated benchmark-only adapters in disposable builds for both, gated off in normal images. Use identical authentication, ping interval, payload size and cadence. Ramp 10, 50, 100, 250, 500, 1,000 open clients, first idle then exchanging synthetic 256-byte messages once per second. Measure handshake success, live count, RTT, disconnects, delivery and memory per connection. Label these as synthetic adapter tests. |
| Mixed pressure | Combine connected sockets with authenticated reads and a bounded login/logout stream from multiple client processes. Compare identical offered rates first, then increase load towards each server's limit. Distinguish queueing, hash-slot limits and SQLite contention. |
| Recovery | Hold the highest sustainable mixed stage for ten minutes, drain clients, observe five minutes of idle recovery, then restart and recheck a valid session. Record retained memory, leaked sockets, restarts and data integrity. |

Sample the entire container from startup, including provisioning and child processes. Prefer cgroup v2 `memory.current`, `memory.peak`, `memory.stat`, `memory.events` and CPU counters where available. Record sampling interval, RSS or anonymous memory, file cache, total charge, CPU throttling, PID count and I/O. Capture short startup spikes using a high-water mark or fast polling. Use fresh containers for independent peaks. Label unavailable data and sampled estimates. Do not report a cumulative peak as a stage-specific measurement.

Record offered and completed requests per second, valid successes, latency p50/p95/p99, timeout and error rates, 429s, 5xx, socket failures and client saturation. Include warm-up policy and sustained rate. Use a predeclared comparison criterion, initially p95 below 250 ms for session reads, below one second for login and under 1% unexpected errors. These are experimental thresholds. Report authentication throttling separately. Stop escalation on OOM, restart, persistent memory above 95%, a saturated generator or sustained failures. Preserve the last stable point and first failing point. Never increase the cap to obtain a passing result.

## 5 · Deliver the evidence

Produce a server comparison Markdown report beside this brief, a small sanitized CSV or JSON summary, exact reproduction commands and tests. Keep bulky raw data in ignored scratch storage. Include a side-by-side table for deployment, peak and idle memory, throughput, latency, socket capacity, mixed load and recovery. Graph memory and p95 against offered load. Separate measured facts, hypotheses and missing evidence. Explain the first bottleneck, operational complexity, maintainability and when the recommendation would change. If neither server saturates, state the highest verified load. Do not invent a maximum.

Finish with a review record, unresolved limitations and a recommendation for the server only. Check the working tree for secrets and unintended frontend changes. Leave both baseline and candidate reproducible.
