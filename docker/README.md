# Waygon operations

The same checkout supports local development and a direct production release. Keep them in separate directories. The production overlay is selected by the private `env/.env.production` marker on the dedicated host. Leave that marker out of development checkouts.

| Public address | What the gateway serves |
| --- | --- |
| [waygon.dev](https://waygon.dev/) | Redirect to Dispatch |
| [dispatch.waygon.dev](https://dispatch.waygon.dev/) | Web app, browser login callback and same-origin API |
| [api.waygon.dev](https://api.waygon.dev/) | JSON health at the root and the API below `/api/` |
| [auth.waygon.dev](https://auth.waygon.dev/realms/waygon/.well-known/openid-configuration) | Waygon realm and login assets. Admin, master realm and management routes stay private |

[Caddy](caddy/Caddyfile) handles HTTPS, certificate renewal and HTTP redirects. Keep the four DNS records pointed at the same Droplet. Expose TCP 80 and 443. Restrict SSH to trusted sources. Go and PostgreSQL stay on the Compose network. Keycloak has a host-loopback port for provisioning. Never expose Docker, PostgreSQL or identity administration through the public firewall.

## Ship a change

1. On the development host, use the authorized checkout, confirm the branch and pull with `git pull --ff-only`. Preserve unrelated edits. Implement and run the [local checks](../test/README.md). For a visual change use `make preview` to produce screenshots for review.
2. Review the changes and commit only the approved files. Push the branch. For the normal workflow use `git push origin main`.
3. Run `make docker-deploy`. The [deployment script](../bin/deploy.sh) requires a clean checkout, the expected repository, a strict SSH host key and the full pushed revision. It connects to `waygon`. The host locks the release, fetches, fast-forwards and verifies that exact commit. If the branch changed, review the new head first.
4. The [release script](../bin/release.sh) builds the image locally on the Droplet, checks Compose and Caddy, prepares both databases, waits for the services and checks HTTPS. The versioned image tag in the private environment file records the last release that passed. Each build reuses images with identical Git inputs. Changing a Dispatch view leaves PostgreSQL and Keycloak running.
5. Confirm the expected revision and verify the public response.

```sh
ssh -T -o RemoteCommand=none waygon 'cd /opt/waygon-production && git rev-parse HEAD && make docker-ps'
curl -fsS https://api.waygon.dev/api/health
```

**Before upgrading an existing host**, follow the [provider migration and rollback procedure](provider-migration.md). Setup and deployment refuse to create replacement settings while the old directory exists. `make setup-verify` verifies both packaged executables against their source. The release checks them again before changing anything in the running stack.

An interactive `ssh waygon` can also run `make docker-deploy` in `/opt/waygon-production`. The default branch is the checked-out branch. The gateway and both databases survive application releases. There is one Go instance, so a release may briefly interrupt requests.

For intentional base-image maintenance, review the image versions and use `make docker-deploy REBUILD=1` during a maintenance window. A forced build can restart identity and database services. Ordinary releases use the cached images.

## Postal boundaries

Use `make postal-index` on the developer host to build the public Statistics Canada 2021 and US Census 2020 data under `env/map/postal-v1.zip`. The [builder](../bin/postal.py) checks the source editions and counts. `make postal-stage` transfers only the reviewed index, under the production deployment lock, and checks its SHA-256. It leaves an existing index intact and fails on a different digest. Review a new edition before changing the pinned digest. Run the normal deployment after staging.

Production reads the archive from `/map/postal-v1.zip` via `WAYGON_POSTAL_FILE`. The server opens the archive on first lookup. Restart the server after adding an index to an already running installation. Local Docker images include the archive when present during build. PostGIS keeps saved coverage even if the source archive is absent. The file, upstream downloads and build outputs stay outside Git.

## Releasing the first ride workflow

The [release step](../src/server/src/app/start.go) adds [ride tables](../src/server/src/features/rides/schema.sql) to the existing application database. It leaves identities and stored sessions intact. It does not seed trips. A driver appears in the dispatch roster after initially going online. A new board can therefore be empty even when sign-in works.

Review the [workflow checks](../docs/plan/gemini/05-ride-workflow.md) and have a restorable backup before operational use. Deploy Go and Dispatch together. The updated Expo client needs the corresponding API. The prior visual version can still sign in but cannot operate stored rides. A rollback of the binaries leaves the new tables in place. Keep a single Go process while live invalidations are in memory.

## One-time host setup

The production host is named `waygon`. It needs Git, Make, curl, Python 3, OpenSSL, flock, Docker BuildKit and Compose. Set up the `waygon` SSH alias on each authorized developer machine and independently verify its host key. Keep GitHub write credentials on developer machines. Production pulls public code without credentials.

Only on a new host with an empty target directory, as the release operator, run the following.

```sh
set -eu
umask 022
test ! -e /opt/waygon-production
install -d -m 700 /opt/waygon-production
git clone https://github.com/ohjime/waygon.git /opt/waygon-production
cd /opt/waygon-production
install -m 600 env/.env.production.example env/.env.production
make setup
make setup-check
make docker-deploy
```

[Setup](../SETUP.md) generates fresh database, Keycloak admin and session secrets in private environment files. First boot creates two restricted [initial accounts](keycloak/README.md). Store passwords in a password manager. Application updates preserve these accounts. Keep all credentials, the deploy lock, the account marker and backups outside Git.

The 4 GB host caps PostgreSQL at 600 MB, Go at 400 MB, Keycloak at 2 GB and Caddy at 128 MB. The build limits Go and Node concurrency or memory. Check `df -h /`, `docker system df` and `docker stats --no-stream` before large builds. The host does not need a compiler or npm installation.

## Native backup and restore

Use `make backup-live` on the operator's computer for an off-host production backup. It uses the existing verified `waygon` SSH connection and the production checkout. Both ends need Python 3.10+ and GnuPG 2.2+ with `gpgconf`. The database host needs Docker, the project's `waygon-postgis:16` image and space for a second database during the restore test. Run `make backup-help` for a summary.

| Command | Result |
| --- | --- |
| `make backup-live` | Capture and test production on the server, download encrypted files and verify them again on this computer |
| `make backup` | Capture and test this checkout's running stack. When run directly on the server, the files stay on the server |
| `make backup-verify BACKUP="$folder"` | Check all encrypted checksums, decrypt every file and compare the source hashes without Docker |
| `make backup-check BACKUP="$folder"` | Verify the files, restore both databases in isolation and discard the test cluster |
| `make restore BACKUP="$folder"` | Verify and retain a fresh detached Docker volume and private configuration directory |

Backups go to `~/Downloads/Waygon-Live-…` or `~/Downloads/Waygon-Local-…`. The command prints the exact directory and a separate key path under `~/.local/share/waygon/backup-keys/`. Save that key in a secure location separate from the files and the machine. Losing the key makes recovery impossible. For a moved key, pass `KEY_FILE="/private/path/to/key"` with file mode 0600. Never paste the key itself into a command.

Set `folder` to the complete backup directory printed by the command. For a production recovery drill from the operator's computer, use the server's Docker engine so decrypted records stay there.

```sh
make backup-verify BACKUP="$folder"
make backup-check BACKUP="$folder" SSH=1
```

**Scope.** Each database dump uses the same PostgreSQL snapshot as its own row counts. The two snapshots start in succession and can differ slightly in time. Captures include the active fleet, Keycloak, cluster roles and grants, private environment files and provider configuration. They preserve place IDs and omit temporary `ride_place_points` rows. Disconnected historical databases, public map files and Docker images are outside the archive. The encrypted manifest records the code revision and image IDs. Keep the matching code and compatible PostGIS image available. The [EverTransit CSV importer](../docs/trip-import.md) remains a separate merge workflow.

**Recovery.** Only restore trusted archives. A restore executes PostgreSQL code from the backup. Use `make restore BACKUP="$folder" SSH=1` to retain the recovered data on Waygon, or omit `SSH=1` for a separate recovery host. Both modes start a fresh container with networking disabled, check every table count, large-object counts, role names, database access, indexes, PostGIS and the Waygon realm, then stop the container. The retained volume and files contain sensitive plaintext. The command prints the volume name and a private directory under `~/.local/share/waygon/recoveries/` on the database host.

No command replaces a running volume, edits the current credentials, starts delivery workers or merges records. Plan any cutover separately. Match the saved release and environment, review provider activation, restore the required file ownership and permissions, and retain the previous volume until access and service health are verified. A routine `make docker-deploy` leaves backups and detached recoveries alone.

## Recovery and a later clean launch

- If the pull or build fails, leave the running services intact. Inspect `make docker-ps` and service logs privately. Fix the cause and retry the same command. A rejected health check requires investigation, since containers may already have changed.
- For an application regression, revert the bad change on the developer machine, review and push the revert, then run `make docker-deploy`. Verify schema compatibility before reverting any database changes. Git cannot undo stored data.
- Keep regular [encrypted off-host backups](#native-backup-and-restore). Verify recovery in isolation and avoid destructive volume cleanup. Follow the [reservation location policy](../src/server/README.md#reservation-locations-and-permissions) for any manual exports.
- For a future empty launch, get explicit approval for the cutover, record the deployed revision, preserve a restorable backup and start with a new private environment and empty database volume. Verify both roles and logout before accepting real work. Keep the old volume disconnected until retention is decided. Routine deployment never does a reset.

## Local operations

`make server` generates private credentials and runs [local Compose](local.yml) with examples enabled. `make keycloak` starts just the database and identity dependencies. `make stop` and `make docker-down` retain volumes. `make docker-shell` opens the application database as the restricted application role. Use `make stats` for the running app, identity and database containers. See [the project README](../README.md) for local URLs.

## Service configuration

Run [`make setup`](../SETUP.md) in the checkout that will use the credentials. On production, run as the release operator on `waygon` in `/opt/waygon-production`. A deploy never copies developer credentials. `make setup-check` validates files on the current host without contacting vendors. From a developer checkout `make provider-status` connects to **production** over SSH for redacted status. Only administrators can open the web integration view.

To start over with external services, preview the [optional service reset](../SETUP.md#reset-optional-services) with `make setup-reset PREVIEW=1` on that host. A confirmed reset briefly restarts only the HTTP server. Routine deployments never run it.

The production directory `/opt/waygon-production/env/providers` belongs to root and group 65532 with mode 0750. Compose reads the root-only `services.env` (0600) into the HTTP server environment. The server reads `activation.json` and any existing provider JSON files (0440, root:65532) through the read-only directory mount. Each environment credential group takes precedence over its legacy file. Preserve both the private files and the matching database when upgrading.

For existing installations, `python3 -B bin/provider.py save resend` and `python3 -B bin/provider.py install resend` still support the legacy JSON workflow. The first command serves a loopback form and stores a private upload under `env/provider-staging/`, separate from local runtime settings. The second sends the file over SSH. Use `make setup ONLY=resend REPLACE=1` on the host after migrating that group to environment variables. Both HTTPS mail adapters work without SMTP ports. Review [DigitalOcean's SMTP restrictions](https://docs.digitalocean.com/support/why-is-smtp-blocked/) before configuring a relay.

Plan for in-flight deliveries before switching. Use `python3 -B bin/setup.py enable email` to select a configured SendGrid account, for example. After a configuration change, recreate just the HTTP server with `sh bin/compose.sh up -d --wait --no-build --no-deps --force-recreate server` and verify `make provider-status`. Keep secrets and raw webhook bodies out of logs. The signed Stripe callback endpoint is `https://api.waygon.dev/api/hooks/stripe`. The return URL alone cannot settle a transaction.

For Google, `make maps-on` and `make maps-off` update only the Maps field, under the deployment lock, and restart the HTTP server. Restrict the key, configure quotas at Google and check usage separately. Dispatch uses Google exclusively for automatic estimates. A saved reservation displays pins only. It uses recent coordinates first and requests missing positions by place ID. Driver locations, pricing zones and address searches also use this provider. Signing in and opening a blank booking issue no Google request. New Booking estimates the drive once all stops are linked. The optional pin editor opens on demand. Public request forms never load Google.

Budget for Dynamic Maps, Routes and Places separately. A reused map can still request fresh directions. The Dispatch request uses driving, `TRAFFIC_UNAWARE` and at most eight ordered intermediate stops. The driver's GPS never enters the route request. The routing request asks for distance and duration only. Driver opens Google Maps externally on request. Review the [global price list](https://developers.google.com/maps/billing-and-pricing/pricing), [Routes SKU conditions](https://developers.google.com/maps/billing-and-pricing/sku-details/routes) and [Places session billing](https://developers.google.com/maps/documentation/places/web-service/session-pricing) before changing quotas or request options.

Dispatch uses one browser key from one Cloud project for Autocomplete (New) and Place Details (New). [Session tokens](https://developers.google.com/maps/documentation/places/web-service/place-session-tokens) are created in the app. No Console switch is needed. Each choice requests only [`location` (Place Details Essentials)](https://developers.google.com/maps/documentation/javascript/place-class-data-fields). The first 12 autocomplete requests in that session count individually and subsequent requests use the no-charge Autocomplete Session Usage SKU. The closing Details request counts separately. Abandoned searches are billed per request. A legacy label lookup by ID can require `displayName` (Pro) outside the session.

Waygon's reported daily project limits are 200 Autocomplete, 160 Place Details and 160 Compute Routes requests. Verify current limits in Cloud Console. Session pricing does not increase quotas. [Monthly pay-as-you-go usage](https://developers.google.com/maps/billing-and-pricing/pay-as-you-go) for each SKU is shared across projects on the billing account.

If Google darkens a map, check **Settings → Integrations → Preview Google Maps** with its fixed sample pins. Record just the error name from the browser console. Request URLs can contain the browser key. `make provider-status` checks server configuration only. Google's [OverQuotaMapError](https://developers.google.com/maps/documentation/javascript/error-messages#over-quota-map-error) indicates a Maps JavaScript usage limit. Directions can still succeed independently. [Daily limits reset at midnight Pacific](https://developers.google.com/maps/billing-and-pricing/manage-costs). Reopen the map after the reset. If the issue persists, save any drafts before refreshing Dispatch and check the project's Maps JavaScript API usage and limits.

The [Android release](../src/driver/README.md#publish-a-driver-update) is built and published from the developer machine using GitHub CLI. The production Droplet requires neither an Android toolchain nor the private signing key.
