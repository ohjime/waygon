# Open Wagon identity

From the repository root, run `make keycloak`. Open [the discovery document](http://127.0.0.1:8191/realms/open-wagon/.well-known/openid-configuration) and look for the issuer `http://127.0.0.1:8191/realms/open-wagon`. This confirms that the local identity service can describe its sign-in endpoints. It works with Go and React stopped.

To inspect the configuration, open the [admin console](http://127.0.0.1:8191/admin/) as `local-admin`. Use the bootstrap password from the ignored `env/.env.keycloak` on this machine. Select **open-wagon → Clients → dispatcher**. The realm groups Open Wagon's sign-in settings. A client is an application allowed to request sign-in.

**Current boundary.** Dispatcher and Driver still sign in through Go. Keycloak has a client registration for testing the browser login page. The callback URLs on ports 8190 and 5173 are reserved for future integration. Neither app exchanges codes or accepts Keycloak tokens yet. No passengers, passwords or roles are copied from the app.

## One checkout, independent lifecycle

| Task | Entry point |
| --- | --- |
| Start or update the local service | [`make keycloak`](../../Makefile) builds the two image targets, starts PostgreSQL if needed and waits for readiness. |
| Change the runtime | [Compose profile](../../docker/keycloak.yml) and [image build](Dockerfile). Use `make docker-ps`, `make stats` and `make keycloak-logs` to inspect it. |
| Change initial sign-in settings | [Realm seed](open-wagon-realm.json). The dispatcher uses the authorization code flow with S256 PKCE, which binds a code to the browser that began sign-in. Signup and password grants are disabled. |
| Check a change | [`make test-keycloak`](../../test/keycloak/run.sh) runs a disposable database and service. [Protocol checks](../../test/keycloak/check.py) verify the login page and reject requests missing S256. |
| Stop only Keycloak | `make keycloak-stop` preserves PostgreSQL and leaves Go running. Run `make keycloak` to bring it back. |

## Data and upgrades

1. [Local setup](../../bin/setup_env.py) generates credentials from the [identity template](../../env/.env.keycloak.example). Keep both local environment files with the volume. Never commit them. Replacing a local password file does not rotate a stored password.
2. The short-lived `keycloak-db` container [prepares the identity database](bootstrap.sql) in the same PostgreSQL instance as Go. It verifies the database login before changing permissions. On this dedicated development cluster, it removes the default public connection grant on both databases. The `wagon` role retains access to the app database. The `wagon_identity` role owns `open_wagon_identity` and Keycloak uses at most five connections. Any additional local database role needs its own explicit grant.
3. Keycloak manages its own tables. Its [startup import](https://www.keycloak.org/server/importExport) skips an existing realm. A rebuild preserves settings and signing keys. For a change to an existing realm, include a reviewed migration alongside the seed and verify it against a disposable copy. Keep the originals intact.

## Deployment boundary

Local HTTP binds to loopback only. The management port stays internal. The local 1 GB Keycloak limit is separate from the 1 GB Go and database budget. A shared PostgreSQL outage affects both services. The [private staging release](../../docs/plan/gemini/04-skydive-deployment.md) includes Keycloak with a 2 GB limit, new host credentials and a separate realm seed for the SSH forwards. Staging uses ports 18191 for the browser and 18192 for identity.

**Proposed for production** — On one 4 GiB Droplet, budget 2 GB for Keycloak. Before public use configure HTTPS, an explicit public issuer, exact callback URLs, restricted admin access, permanent admin credentials and tested backups. Load-test sign-ins alongside dispatch activity. See [Keycloak's production guidance](https://www.keycloak.org/server/configuration-production) and the [decision tracker](../../docs/plan/gemini/tech-decisions.md).
