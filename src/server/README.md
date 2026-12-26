# Waygon server

The [Go entry point](src/main.go) calls [App](src/app/README.md). Compose runs `/dispatch migrate` before starting the web service. It creates the application session table. Local development also initializes example tables. The server uses a restricted PostgreSQL role. Keycloak has a separate database and role on the same instance.

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Reach Go and check PostgreSQL |
| `GET /auth/login` and `GET /auth/callback` | Dispatch authorization code flow with PKCE |
| `POST /api/auth/device` and `POST /api/auth/device/poll` | Start and confirm Driver browser approval |
| `GET /api/auth/session` | Return the current user and role or 401 |
| `POST /api/auth/logout` | Revoke the application session and end single sign-on |

[Auth](src/features/auth/) verifies issuer, signature, audience, client, expiry and role. Login state binds the browser callback to a verifier and nonce. The API stores a digest of a random session identifier and encrypts the Keycloak grant at rest. A refresh obtains a lock on that session only. The app's maximum session lifetime is eight hours. See [the workflow](../../docs/plan/gemini/02-dispatch-authentication.md).

[Examples](src/examples/README.md) run only with `ENABLE_EXAMPLES=true` in the local environment. Their HTTP schema comes from Huma. Run `make generate` and `make check-generated` after Go changes. Check [the contract](openapi.json) and generated Dispatch types together. Run `make test-server` and `make check` from the root. The latter uses a separate local database and real Keycloak.
