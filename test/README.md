# Waygon checks

For the full map and delivery run, use `make postal-index` followed by `WAYGON_CHECK_DELIVERY=1 make check`. Chrome draws, edits and reopens a polygon, adds a Canadian postal area and a US ZIP area when the index is present, creates a service, imports directional rates, and exercises coupon limits. The delivery check waits for a heartbeat to expire. All identities and trip data are disposable. Card setup, billing status, dispute and reminder checks use simulated providers. Keep outbound providers off.

Run from the repository root. Test projects use disposable synthetic records and loopback ports. Production has no test routes.

| Command | Coverage |
| --- | --- |
| `make check-generated` | Compare the Go schema and the declarations in Dispatch and Driver with regeneration |
| `make lint` | Go, Dispatch and Driver dependency boundaries and client checks |
| `make test-setup` | Native and source setup, offline CLI installation and failure fixtures, stale binary detection, credential migration and rollback, rotation, reset, redaction, simulated vendor APIs and the Compose environment passed to a compiled Go server. Activate an environment with [the UI requirements](../requirements.txt) to include Rich and Textual tests |
| `make test-backup` | Real GnuPG and PostGIS, synthetic data, simulated SSH, damaged archives, offline restore and source isolation. Requires GnuPG and the image built by `make docker-db` |
| `make test` | Setup tests, Go race tests with real PostGIS, browser unit checks, Expo UI and bridge checks |
| `make check` | Isolated Compose stack, Chrome SSO, roles, two-tab logout, both ride drawers, real Driver sync through the Metro bridge, local examples, WebSocket and Driver browser approval |
| `make test-keycloak` | Separate identity database, repeated bootstrap, PKCE enforcement and signing keys across restart |
| `make bundle-driver` | Export a release iOS bundle under `tmp/driver-ios/` |
| `make preview` | Local screenshots for desktop and narrow Dispatch layouts |

Run `WAYGON_CHECK_DELIVERY=1 make check` to include about one extra minute of real elapsed time. The Driver harness stops sending heartbeats. With no further writes, the board must flag an overdue app receipt and an offline driver. Reconnecting restores availability first. The next heartbeat confirms delivery and removes the warning.

For an additional renewal check use `WAYGON_CHECK_DRIVER_RENEWAL=1 WAYGON_CHECK_DELIVERY=1 make check`. The local device-flow session idles for 310 seconds, then has to read identity and Driver work and complete logout. Simulated Maps checks cover autocomplete timing and session separation, labelled overlapping pins, routing and driver movement without a second route request.

For the end-to-end check, keep ports 18190 and 18192 free. The [runner](auth/run.sh) creates credentials in a private temporary directory and removes the disposable project on exit. The [browser test](auth/browser.mjs) and [device check](auth/mobile.mjs) use only loopback. The [Driver harness](auth/driver-flow.mjs) uses the app's provider, repository and shift code with a test cookie jar and in-memory storage. The [ride check](auth/rides.mjs) verifies direct assignment, claim, a lost response after commit, receipt, GPS clearing and one External closure. The [Dispatch checks](auth/platform.mjs) cover the navigation, directory, schedule requests, pricing and ledger. [Recovery checks](auth/recovery.mjs) exercise lost responses, concurrent edits, CSV retries and fare confirmation. The [map check](auth/maps.mjs) supplies a synthetic Google SDK and verifies stop order, place IDs and the displayed trip estimate without calling Google. Expo UI tests exercise persistence, session changes and permission prompts with mocked native services. Report physical iPhone observations separately.

`make preview` uses synthetic responses for bookings, search, maps, pricing and fleet positions. It cannot save a ride. The Google stub checks the requested fields and pin interactions. It cannot verify a live map, a travel time, a quota or credentials. The Integrations preview uses fixed sample pins and makes no Routes request.

`make check` writes only to a disposable local database. Its seeding code checks the expected project prefix and loopback port first.
