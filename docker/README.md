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

An interactive `ssh waygon` can also run `make docker-deploy` in `/opt/waygon-production`. The default branch is the checked-out branch. The gateway and both databases survive application releases. There is one Go instance, so a release may briefly interrupt requests.

For intentional base-image maintenance, review the image versions and use `make docker-deploy REBUILD=1` during a maintenance window. A forced build can restart identity and database services. Ordinary releases use the cached images.

## Postal boundaries

Use `make postal-index` on the developer host to build the public Statistics Canada 2021 and US Census 2020 data under `env/map/postal-v1.zip`. The [builder](../bin/postal.py) checks the source editions and counts. `make postal-stage` transfers only the reviewed index, under the production deployment lock, and checks its SHA-256. It leaves an existing index intact and fails on a different digest. Review a new edition before changing the pinned digest. Run the normal deployment after staging.

Production reads the archive from the existing map mount beside the street index. The server opens the archive on first lookup. Restart the server after adding an index to an already running installation. Local Docker images include the archive when present during build. PostGIS keeps saved coverage even if the source archive is absent. The file, upstream downloads and build outputs stay outside Git.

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
make docker-deploy
```

[Setup](../bin/setup_env.py) generates fresh database, Keycloak admin and session secrets in private environment files. First boot creates two restricted [initial accounts](keycloak/README.md). Store passwords in a password manager. Application updates preserve these accounts. Keep all credentials, the deploy lock, the account marker and backups outside Git.

The 4 GB host caps PostgreSQL at 600 MB, Go at 400 MB, Keycloak at 2 GB and Caddy at 128 MB. The build limits Go and Node concurrency or memory. Check `df -h /`, `docker system df` and `docker stats --no-stream` before large builds. The host does not need a compiler or npm installation.

## Recovery and a later clean launch

- If the pull or build fails, leave the running services intact. Inspect `make docker-ps` and service logs privately. Fix the cause and retry the same command. A rejected health check requires investigation, since containers may already have changed.
- For an application regression, revert the bad change on the developer machine, review and push the revert, then run `make docker-deploy`. Verify schema compatibility before reverting any database changes. Git cannot undo stored data.
- Before storing real operational records, arrange encrypted off-host backups of both PostgreSQL databases, roles and the matching private configuration. Verify a restore in isolation. Avoid destructive volume cleanup.
- Exclude the temporary coordinates in `ride_place_points` from database exports. For a logical backup with `pg_dump`, use `--exclude-table-data=ride_place_points`. Keep the table definition and ride place IDs. See [reservation locations](../src/server/README.md#reservation-locations-and-permissions).
- For a future empty launch, get explicit approval for the cutover, record the deployed revision, preserve a restorable backup and start with a new private environment and empty database volume. Verify both roles and logout before accepting real work. Keep the old volume disconnected until retention is decided. Routine deployment never does a reset.

## Local operations

`make server` generates private credentials and runs [local Compose](local.yml) with examples enabled. `make keycloak` starts just the database and identity dependencies. `make stop` and `make docker-down` retain volumes. `make docker-shell` opens the application database as the restricted application role. Use `make stats` for the running app, identity and database containers. See [the project README](../README.md) for local URLs.

## Service configuration

Secrets live outside the checkout and images. The server mounts `/opt/waygon-providers` read-only. Its files belong to root and group 65532 with mode 0440. Run `make provider-status` from the developer checkout for redacted readiness and activation. A valid configuration alone does not enable a channel. Only administrators can open the web integration view.

| Function | Private configuration | Activation value |
| --- | --- | --- |
| Email | `sendgrid.json` or `resend.json` with a restricted sending key and verified From address | `email` set to `sendgrid` or `resend` |
| Other mail hosts | `smtp.json` with a TLS endpoint and credentials on a host that permits SMTP | `email` set to `smtp` |
| SMS | `twilio.json` with account SID, restricted key SID, secret and approved sender | `sms` set to `twilio` |
| Push | `firebase.json` with the dedicated FCM sender service account | `push` set to `fcm` |
| Hosted payment | `stripe.json` with restricted test key and matching webhook signing secret | `payment` set to `stripe-test` |
| Optional mapping | `maps.json` with a Dispatch-origin browser key restricted to Maps JavaScript, Places API (New) and Routes | `maps` set to `google` |

To change the email provider, prepare the matching restricted account. Run `python3 -B bin/provider.py save resend` and then `python3 -B bin/provider.py install resend`, substituting `sendgrid` when appropriate. The first command serves a short-lived loopback form and stores the credentials in `~/.local/share/waygon/providers`. The second sends the file over SSH. Both refuse to replace an existing file unless given `--replace`. Standard SMTP ports are [blocked on DigitalOcean Droplets](https://docs.digitalocean.com/support/why-is-smtp-blocked/). Both email API adapters use HTTPS.

For a deliberate change, atomically update the relevant field in `activation.json` on the host, preserving other fields and file permissions. An absent field keeps its channel off. Plan for any in-flight deliveries before switching. After a configuration change, recreate just the server with `sh bin/compose.sh up -d --wait --no-build --no-deps --force-recreate server` and verify `make provider-status`. Keep secrets and raw webhook bodies out of logs. Never enable payments using a live key during development. The signed Stripe callback endpoint is `https://api.waygon.dev/api/hooks/stripe`. The return URL alone cannot settle a transaction.

For Google, `make maps-on` and `make maps-off` update only the Maps field, under the deployment lock, and restart the HTTP server. Restrict the key, configure quotas at Google and check usage separately. Google Maps is the default for Dispatch. A saved reservation displays pins only. It uses recent coordinates first and requests missing positions by place ID. Driver locations, pricing zones and address searches also use this provider. Signing in and opening a blank booking issue no Google request. New Booking estimates the drive once all stops are linked. The optional pin editor opens on demand. Public request forms never load Google. To use the offline development provider, select **Settings → Integrations → Map and address search → Edmonton streets (development)** and save. `make map-index` refreshes the replaceable Edmonton data from the city's public catalogue. Deployment reuses the cached street and public venue files when present. `python3 bin/edmonton.py --venues-only` refreshes the optional `edmonton-venues-v1.gz` without rebuilding streets. Rebuild the release image to include it. It uses the city's [business licences](https://data.edmonton.ca/Urban-Planning-Economy/City-of-Edmonton-Business-Licences/qhi4-bdpu) and [ETS landmark names and addresses](https://data.edmonton.ca/Transit/Deprecated-ETS-Bus-Stops-by-Landmarks/9j6k-uzig) under the [City of Edmonton open licence](https://data.edmonton.ca/stories/s/City-of-Edmonton-Open-Data-Terms-of-Use/msh8-if28/).

Budget for Dynamic Maps, Routes and Places separately. A reused map can still request fresh directions. The Dispatch request uses driving, `TRAFFIC_UNAWARE` and at most eight ordered intermediate stops. The driver's GPS never enters the route request. Driver renders its own bundled street map. Review the [global price list](https://developers.google.com/maps/billing-and-pricing/pricing), [Routes SKU conditions](https://developers.google.com/maps/billing-and-pricing/sku-details/routes) and [Places session billing](https://developers.google.com/maps/documentation/places/web-service/session-pricing) before changing quotas or request options.

Dispatch uses one browser key from one Cloud project for Autocomplete (New) and Place Details (New). [Session tokens](https://developers.google.com/maps/documentation/places/web-service/place-session-tokens) are created in the app. No Console switch is needed. Each choice requests only [`location` (Place Details Essentials)](https://developers.google.com/maps/documentation/javascript/place-class-data-fields). The first 12 autocomplete requests in that session count individually and subsequent requests use the no-charge Autocomplete Session Usage SKU. The closing Details request counts separately. Abandoned searches are billed per request. A legacy label lookup by ID can require `displayName` (Pro) outside the session.

Waygon's reported daily project limits are 200 Autocomplete, 160 Place Details and 160 Compute Routes requests. Verify current limits in Cloud Console. Session pricing does not increase quotas. [Monthly pay-as-you-go usage](https://developers.google.com/maps/billing-and-pricing/pay-as-you-go) for each SKU is shared across projects on the billing account.

If Google darkens a map, check **Settings → Integrations → Preview Google Maps** with its fixed sample route. Record just the error name from the browser console. Request URLs can contain the browser key. `make provider-status` checks server configuration only. Google's [OverQuotaMapError](https://developers.google.com/maps/documentation/javascript/error-messages#over-quota-map-error) indicates a Maps JavaScript usage limit. Directions can still succeed independently. [Daily limits reset at midnight Pacific](https://developers.google.com/maps/billing-and-pricing/manage-costs). Reopen the map after the reset. If the issue persists, save any drafts before refreshing Dispatch and check the project's Maps JavaScript API usage and limits.

The [Android release](../src/driver/README.md#publish-a-driver-update) is built and published from the developer machine using GitHub CLI. The production Droplet requires neither an Android toolchain nor the private signing key.
