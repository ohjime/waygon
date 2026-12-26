# Go server

Run `make server` at the [root](../../README.md), sign in to the [local dispatcher](http://127.0.0.1:8190/) and open **API playground**. Start with [two small SQL examples](src/examples/README.md). You can also run both on [Open Wagon Driver](../driver/src/examples/README.md).

## What starts up?

1. [Compose](../../docker/docker-compose.yml) waits for PostgreSQL. On a new volume, [the database initializer](../../docker/db/init.sh) enables PostGIS and creates a restricted login for Go.
2. The release container runs `/dispatch migrate`. [App](src/app/start.go) opens a connection through [Core](src/core/store.go), asks [Auth](src/features/auth/auth.go) and [Examples](src/examples/claim.go) to prepare their own tables, then exits. This handles fresh databases and repeat runs with the same schema.
3. The server starts [main.go](src/main.go). App opens a pool of at most eight PostgreSQL connections and [registers routes](src/app/routes.go). The packaged build also serves the Vite files from `STATIC_DIR`. [Local provisioning](../../bin/provision.py) sets up one synthetic account per role.

[How this follows CoSound](../../docker/README.md) · [Why App coordinates these steps](src/app/README.md)

## What can I call?

| Request | Where to look | Result |
| --- | --- | --- |
| `POST /api/auth/login` | [login.go](src/features/auth/login.go) | Verify the selected account, store the session digest and return an HttpOnly cookie |
| `GET /api/auth/session` | [auth.go](src/features/auth/auth.go) | Return the current identity, or 401 if signed out |
| `POST /api/auth/logout` | [session.go](src/features/auth/session.go) | Revoke the session, clear the cookie and return 204 |
| `GET /api/examples/nearby` | [nearby.go](src/examples/nearby.go) | Find the two synthetic drivers within 5 km |
| `POST /api/examples/claim` | [claim.go](src/examples/claim.go) | Run two conditional updates on one scratch row and return the winner |
| Seven methods at `/api/examples/greeting` | [http.go](src/examples/http.go) | Read or change a sample greeting held in memory |
| `GET /api/examples/socket` | [socket.go](src/examples/socket.go) | Upgrade to a WebSocket and check the session again before each echo |

The driver bridge selects the Driver login. The web login defaults to Dispatcher Admin. Go uses the role stored with the session to authorize example requests. Both roles can run the two SQL lessons. The greeting and echo require Dispatcher Admin.

## Verify a change

- Run `make generate` and `make check-generated` from the root after server changes. The [OpenAPI document](openapi.json) covers the seven greeting operations and the two database lessons. Exporting it needs no database or running server. See [how the dispatcher uses the generated types](../dispatcher/src/examples/README.md).
- Run `make lint-server` for the [import rules](test/boundaries_test.go). Main imports App. Only App can combine features and examples. Core is independent. Each feature and the separate examples package can import their own code and Core.
- Run `make test-server` for formatting, vet, boundaries and race tests with disposable PostGIS. Run `make check` for the [browser and phone bridge tests](../../test/README.md).
