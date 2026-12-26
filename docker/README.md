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
- For a future empty launch, get explicit approval for the cutover, record the deployed revision, preserve a restorable backup and start with a new private environment and empty database volume. Verify both roles and logout before accepting real work. Keep the old volume disconnected until retention is decided. Routine deployment never does a reset.

## Local operations

`make server` generates private credentials and runs [local Compose](local.yml) with examples enabled. `make keycloak` starts just the database and identity dependencies. `make stop` and `make docker-down` retain volumes. `make docker-shell` opens the application database as the restricted application role. Use `make stats` for the running app, identity and database containers. See [the project README](../README.md) for local URLs.
