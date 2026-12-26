# Server

[Read the App guide](src/app/README.md) for the feature boundaries, the login and session example, and the Go startup sequence.

[main.go](src/main.go) starts [App](src/app/start.go). App opens SQLite through [Core](src/core/store.go) and asks [Auth](src/features/auth/auth.go) to prepare its tables. [routes.go](src/app/routes.go) registers authentication and optionally serves compiled static assets from `STATIC_DIR`.

| Request | Handler | Success |
| --- | --- | --- |
| `POST /api/auth/login` | [login.go](src/features/auth/login.go) | Sets an HttpOnly session cookie and returns the dispatcher identity |
| `GET /api/auth/session` | [auth.go](src/features/auth/auth.go) | Returns the current identity, or 401 if signed out |
| `POST /api/auth/logout` | [session.go](src/features/auth/session.go) | Revokes the session, clears the cookie and returns 204 |

## Check the boundaries

From the [root](../../README.md), run `make lint-server` to check the [Go import rules](test/boundaries_test.go). Each folder under `src/features/` is independent. Code in `src/core/` can use other Core packages. Only App can combine features. The entry point imports App. These rules cover local code, leaving standard and third-party packages available.

Run `make test-server` for formatting, vet, boundary checks and authentication tests with race detection. Neither command needs a dispatcher build.
