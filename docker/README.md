# Running Go and PostgreSQL together

Start with `make server` at the [repo root](../README.md). Try a lesson on [port 8190](http://127.0.0.1:8190/). Use `make docker-ps` to check the two long-running services. `make stats` reports the current container memory use and both limits.

## What happens at startup?

| Stage | What runs | What to check |
| --- | --- | --- |
| Configuration | [make docker-env](../bin/setup_env.py) creates `env/.env` from [env/.env.dev.example](../env/.env.dev.example) on first run | The local file is ignored by Git. Do not overwrite it when reusing a populated volume. |
| Build | [Vite](../bin/vite.sh) compiles the dispatcher. [Go](../bin/build.sh) builds the Linux executable. [Docker](Dockerfile) packages both in the server image. | The final image runs only Go. Node remains a development and build dependency. |
| Database | [db](docker-compose.yml) boots PostgreSQL 16 with a named volume. [First initialization](db/init.sh) enables PostGIS and creates the restricted app login. | The server waits for PostgreSQL's TCP health check. There is no published database port. |
| Schema | The one-off release container runs `/dispatch migrate`. [App](../src/server/src/app/start.go) asks Auth and Examples to prepare their tables. | Exit code 0 is success. A failure prevents the new server from starting. |
| Application | Go connects to `db:5432` through the Compose network and serves port 8090 inside Docker. | The Mac exposes only `127.0.0.1:8190`. |
| Demo identities | [Provisioning](../bin/provision.py) passes the local password to two CLI commands via standard input. | Return visits verify the existing hashes. They never silently replace accounts. |

The local database follows CoSound's Compose pattern. It uses the same PostgreSQL major version, 96 MB shared buffers, at most 20 connections, 4 MB work memory, 32 MB maintenance memory and a 256 MB effective cache estimate. Go caps its own pool at eight connections. [The database image](db/Dockerfile) installs PostGIS on the official PostgreSQL image so the local ARM Mac and a future amd64 host can each build natively. The CoSound vector extension and Django background services have no role in these lessons.

The two standing limits are 600,000,000 bytes for PostgreSQL and 400,000,000 for Go. The release command runs before Go on startup. These limits exclude the Mac, Docker VM, builds, development tools and isolated tests. They do not establish production capacity.

## Optional identity service

`make keycloak` activates the [Keycloak profile](keycloak.yml) in this Compose project. It starts PostgreSQL if needed, runs the database setup and waits for identity readiness. The [service guide](../src/keycloak/README.md) covers credentials, isolation and upgrades. Keycloak adds a 1 GB local limit. Use `make keycloak-stop` to release that memory independently. `make stop` and `make docker-down` include Keycloak. To bring both applications and identity back, run `make server` and `make keycloak`.

## Inspect it with psql

Run `make docker-shell`. This opens a shell as the app role `wagon` **inside** the local database. The following checks are read-only.

```sql
SELECT current_database(), postgis_lib_version();
SELECT role FROM accounts ORDER BY role;
SELECT count(*) AS pending_examples FROM example_claims;
```

Expect Open Wagon's database, PostGIS, two roles and zero scratch rows between runs. [Walk through the queries](../src/server/src/examples/README.md). Type `\q` to leave psql.

Go connects as the separate `wagon` role. It owns the app tables. The PostgreSQL administrator password stays out of Go. The entrypoint only runs its initialization script on a fresh data directory. Changing the password in the environment alone will not change an existing database role.

## Live editing and deployment

During web development, `make dispatcher run=dev` serves Vite at [port 5173](http://127.0.0.1:5173/). The [proxy](../src/dispatcher/vite.config.ts) forwards both HTTP and WebSocket requests to the same Go service. Vite reads changes directly from the source directories. There is no need to rebuild Docker between UI edits.

Run `make server` to rebuild the dispatcher and Go together. The [server routes](../src/server/src/app/routes.go) serve the compiled static files from the image. Core is linked or bundled into its parent app. Expo Go loads the Driver bundle independently through Metro. These commands deploy **locally**. A remote release still needs a destination, TLS, credentials, backups and a decision about exposing the teaching endpoints. Keep the demo accounts and the development bridge on a trusted network.

## First switch from SQLite

The new PostgreSQL volume is scoped to this Compose project. The previous external volume `evertransit-demo-data` remains separate. This prototype starts with fresh demo accounts from the existing password file. Old sessions do not transfer. Sign in again on each device. No live rides or customer data were imported.

Use `make docker-down` to stop the local stack while keeping PostgreSQL data. Reopen it with `make server`. Keep the old volume until you decide to retire it. To roll back, run the earlier SQLite build and its matching Compose configuration against that original volume. PostgreSQL changes do not flow back to SQLite.

Schema setup currently creates missing tables. Changing existing columns later will need versioned migrations. The two lessons use direct SQL through pgx so you can see exactly what PostgreSQL executes.
