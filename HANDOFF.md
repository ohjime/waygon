# Waygon handoff

Updated 30 December 2026 · Development host `master` · Git branch `main`

## Start here · Driver Google Maps

Driver 0.4.4 (build 8) adds the [two-marker Android map](src/driver/README.md#maps-and-location). The matching API supplies temporary Google positions for assigned rides. Follow the [release procedure](src/driver/README.md#publish-a-driver-update) on master. Verify the published tag and live revision independently. Check the map, GPS consent, attribution and external directions on an authorized Android phone before signing off on device behavior. The [original map handoff](docs/driver-google-maps-handoff.md) records the design and test plan. See the [routing audit](docs/routing-audit.md) for Google-only estimates.

The older notes below provide historical context. Their release versions, provider states and next steps may be out of date.

## Manual dispatch and Driver 0.2

- Read [the operations guide](OPERATIONS.md) for the Royal Wagon workflow. Keep manual assignments, the existing table headers and status colors. The collapsed navigation stays open after selecting a subpage. Apps and account entries remain inactive except for Log out.
- Use **Settings → Administrators** and **Settings → Dispatchers** for privileges. Keep user administration and fleet settings restricted. Existing accounts and inactive legacy records survive an upgrade.
- For a complete local check build the optional postal index before `WAYGON_CHECK_DELIVERY=1 make check`. The check uses a disposable fleet. The [zone tests](src/server/test/zones_test.go) cover map boundaries and the [pricing tests](src/server/test/rates_test.go) cover direction, priority and concurrent redemption. Confirm the release revision, public health and APK digest independently.
- Remaining decisions include the commission policy, external provider activation, real-device acceptance and any future self-service account verification. No bank details, messages, transfers or charges should be entered in a vendor system during development.

## New Booking address typeahead · device confirmation pending

**Reproduced locally** — In Chrome touch emulation, align Pickup with the bottom of the New Booking form at 390 × 430 and type `Edmonton City H`. At 390 × 740 try Destination with `Royal Alberta Mu`. With five synthetic results the field kept focus, but the first choice started below the fixed footer. A test that automatically scrolled to the option before tapping could miss this.

**Change** — The drawer makes room for suggestions and reacts when the visible screen shrinks. Failed searches and map settings can be retried without reloading the draft. The [browser checks](test/auth/maps.mjs) use synthetic responses and tap the visible result by screen position. Recheck on the affected device with a physical keyboard or the phone's own keyboard before closing the original report.

**Expected behavior** — After typing three or more characters and pausing briefly, suggestions should appear under the active field without a separate search box or button. In a blank booking type `Edmonton City H`, choose a suggestion by tap or the arrow keys and Enter, then repeat with `Royal Alberta Mu` in Destination. Check **Linked**, edit one address and confirm the stale link disappears. Check desktop and a narrow touch viewport, including the bottom of the drawer. Discard without saving.

**Observed** — Release `7532024` added inline Google Places to the production drawers. A fresh desktop Chrome session returned suggestions for two public landmarks, accepted both selections, and rendered a route and the fleet map. At 390 × 740 in Chrome touch emulation, typing partial names one character at a time produced five suggestions each for pickup, destination and an intermediate stop. Tapping linked all three. This did not test a physical on-screen keyboard or the affected session. The owner reports the failure on their screen. Capture the exact failing field, browser, viewport and query pattern with public data before closing this issue. If the owner still sees **Enter a start address** instead of **Search Google Maps for pickup**, check for an older open page or missing Maps configuration. Preserve drafts before any reload.

**Trace** — Inspect [PlaceInput](src/dispatch/src/core/ui/PlaceInput.tsx), [TripRoute](src/dispatch/src/features/rides/RouteMap.tsx), [the Google client](src/dispatch/src/core/clients/google.ts) and [the browser checks](test/auth/maps.mjs). Check for a blocked library, denied request, exhausted quota, a late response, clipping or focus loss. Keep tokens, keys, passenger details and private network logs out of reports.

## Resume here

The owner is moving development to master. Use the existing developer checkout, with its local instructions and tools. The production host is a separate machine. Keep the developer checkout intact, including ignored files.

```sh
cd ~/apps/waygon
git status -sb
git remote get-url origin
```

Expect the Waygon repository on GitHub and a clean main branch. If there are local edits, inspect and preserve them before pulling. Otherwise run the following.

```sh
git pull --ff-only origin main
git rev-parse HEAD
make provider-status
curl -fsS https://api.waygon.dev/api/health
ssh -T -o RemoteCommand=none waygon 'cd /opt/waygon-production && git rev-parse HEAD && make docker-ps'
```

Read the local agent instructions, [source boundaries](src/AGENTS.md), [ride workflow](docs/plan/gemini/05-ride-workflow.md), [decisions](docs/plan/gemini/tech-decisions.md) and [operations guide](docker/README.md). Compare GitHub, the development checkout and the deployed commit before releasing anything. Skip deployment when the current build is healthy and matches the application code. A later handoff-only commit does not need a production rebuild.

## Current work

- [Dispatch](https://dispatch.waygon.dev/) and [the API](https://api.waygon.dev/api/health) share a PostgreSQL/PostGIS fleet. Keycloak handles sign-in. Go enforces separate Dispatcher Admin and Driver permissions. Preserve the light Rides table, left New Booking drawer, right Reservation drawer and logout control.
- The address typeahead fix preceded this change. This release updates both generated contracts, including shared location, service-level pricing and Driver preferences.
- [Driver 0.2.0, build 2](https://github.com/ohjime/waygon/releases/tag/driver-v0.2.0) is the target ARM64 release. Install it over 0.1.0 to retain any unsent steps. A physical phone trip still needs verification. The APK requires production sign-in. Keep Mock, Local and Production in Expo Go only.
- Google Maps, Places and Routes are enabled with usage limits. Use Google Routes for automatic distance and duration. Leave email, SMS, Firebase delivery and Stripe payments off. Email setup is awaiting access recovery. Leave text messaging and sign-in texts alone. Do not retry verification, change accounts, send messages or run payments. Apple push is deferred.

## Next checks

1. **Confirm typeahead on the affected device.** Once locations are linked, check the distance, duration and exact selected labels. Verify opening a saved reservation does not request directions. Use isolated fixtures for bookings.
2. **Compare EverTransit Dispatch read-only.** Follow the private workspace preflight. Use a browser tab only after confirming `[ReadOnlyLock] ACTIVE` for that exact page. Compare the table, drawers, address search and map interactions. Avoid status menus and any control that can save, notify, charge or change production. Keep real people, trip details, screenshots and credentials out of Git. If the lock cannot be verified, use the private sanitized notes and report the live evidence gap.
3. **Exercise a trip locally.** Use a fictional passenger and an online Driver. Verify assignment, receipt, refresh, trip progress and External close. For an open job, verify a second claim cannot win. For a real phone trial the owner needs a legitimate ride or a separately authorized trial. Keep the live fleet clean.
4. **Before customer launch**, arrange an approved off-host backup and restore drill. A future clean database cutover requires its own authorization. Preserve both databases, users and provider configuration during ordinary deployments.

## Working agreement

Build on master and run the [local checks](test/README.md). Use `make server` for the local stack and `make preview` for synthetic desktop and phone screenshots. Dispatch, Driver and Server each own App, Core and features. Features depend on their own Core. Only generated contracts cross applications. Keep Keycloak in Docker.

- After Go changes run `make generate` then `make check-generated`. Review OpenAPI and both generated clients with the Go change. Check generated files before client type checks.
- Run `make lint`, `make test` and `make check`. Set `WAYGON_CHECK_DELIVERY=1` on the last command for timed offline and receipt checks. Use `make test-keycloak` for identity changes.
- For an approved release, review the diff and secrets, commit with a GitHub no-reply identity, push main, then run `make docker-deploy` from the clean checkout. It fetches the pushed revision over SSH, builds on the Droplet, deploys via Compose and verifies HTTPS. There is no staging step. Recheck the deployed revision and report the result.
- For each Driver update follow the [Android release procedure](src/driver/README.md#publish-a-driver-update). Increase both versions, run `make driver-apk` and `make driver-verify`, then `make driver-publish` after the matching server is live. Verify the downloaded checksum, send the release link and say whether a phone update is needed. Publish only. Keep signing keys outside Git.
- Report verified behavior, remaining gaps and the next useful check. Never include passwords, secrets, customer data, private browser sessions or vendor captures in a public commit.
