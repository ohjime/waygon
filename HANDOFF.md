# Waygon handoff

Updated 26 December 2026 · Development host `master` · Git branch `main`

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

Read the local agent instructions, [source boundaries](src/AGENTS.md), [ride workflow](docs/plan/gemini/05-ride-workflow.md), [decisions](docs/plan/gemini/tech-decisions.md) and [operations guide](docker/README.md). Compare GitHub, the development checkout and the deployed commit before releasing anything. Skip deployment when the current build is already healthy and matches.

## Current work

- [Dispatch](https://dispatch.waygon.dev/) and [the API](https://api.waygon.dev/api/health) share a PostgreSQL/PostGIS fleet. Keycloak handles sign-in. Go enforces separate Dispatcher Admin and Driver permissions. Preserve the light Rides table, left New Booking drawer, right Reservation drawer and logout control.
- Commit `221862a` delivered the connected platform. This handoff accompanies a Dispatch update covering Google address search, route previews, the fleet map, stale edits, retries, imports and billing review. This update leaves the Driver contract unchanged.
- [Driver 0.1.0, build 1](https://github.com/ohjime/waygon/releases/tag/driver-v0.1.0) is the signed ARM64 release. The owner reports it opens on the phone. A phone trip is still unverified. The APK requires production sign-in. Keep Mock, Local and Production in Expo Go only.
- Google Maps, Places and Routes are enabled with usage limits. Keep the local Edmonton map available. Leave email, SMS, Firebase delivery and Stripe payments off. Email setup is awaiting access recovery. Leave text messaging and sign-in texts alone. Do not retry verification, change accounts, send messages or run payments. Apple push is deferred.

## Next checks

1. **Check Google on Dispatch first.** In a blank New Booking, type a public landmark in Pickup and a second one in Destination. Choose each suggestion and press **Preview driving route**. Check distance, duration, the drawn route and the local map fallback on desktop and narrow screens. Close and discard. Never save test trips in production. The JavaScript Routes SDK accepts the top-level `legs` field and rejects nested leg field names.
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
