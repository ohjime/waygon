# Waygon identity

[The realm template](waygon-realm.json) initializes an empty `waygon` realm. Public registration and direct password grants on both application clients are disabled. The browser submits credentials to Keycloak. Only the provisioning tool uses the private management path.

| Application | Client | Required realm role | Flow |
| --- | --- | --- | --- |
| Dispatch | `dispatch` | `dispatch-admin` | Authorization code with S256 PKCE and the exact Dispatch callback |
| Driver | `driver` | `driver` | Browser device authorization and server polling |

[Compose](../keycloak.yml) runs an optimized image and a separate one-time [database initializer](bootstrap.sql). Keycloak and Go have different PostgreSQL roles and databases. The application never receives identity database credentials. Management health runs inside the network. Production uses a fixed public issuer and [Caddy](../caddy/Caddyfile) forwards only the Waygon realm and resources.

## Accounts and private administration

[Provisioning](provision.py) creates `dispatch` and `driver` on first use with separate random passwords and one application role each. It checks existing accounts without resetting their passwords. Local secrets live in `~/.local/share/waygon/local/`. On a new production host, retrieve the initial password files privately from the operator's `~/.local/share/waygon/initial/`. Never include them in an issue, screenshot or shell command line.

For local administration start `make keycloak` and open [the local console](http://127.0.0.1:8191/admin/). Keep `env/.env.keycloak` private. Production administration requires host access. Use the loopback management API over SSH. The public host blocks the admin console and master realm. Users can change their own passwords from the [Waygon account page](https://auth.waygon.dev/realms/waygon/account/). Initial password files do not update after a change.

## Updating an existing realm

Startup import leaves an existing realm unchanged. Review a separate, targeted admin change for existing installations. Verify the affected client, callback, roles and login flow afterward. Preserve existing users and keys. Do not import a live export or delete the realm to apply a template edit.

Run `make test-keycloak` for discovery, S256, database isolation and restart checks. Run `make check` for the complete Dispatch and Driver flows. See [Keycloak OIDC endpoints](https://www.keycloak.org/securing-apps/oidc-layers) and [reverse proxy configuration](https://www.keycloak.org/server/reverseproxy).
