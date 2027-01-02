# Waygon identity

[The realm template](waygon-realm.json) initializes an empty `waygon` realm. Public registration and direct password grants on both application clients are disabled. The browser submits credentials to Keycloak. Only the provisioning tool uses the private management path.

| Application | Client | Required realm role | Flow |
| --- | --- | --- | --- |
| Dispatch | `dispatch` | `dispatch-admin` | Authorization code with S256 PKCE and the exact Dispatch callback |
| Driver | `driver` | `driver` | Browser device authorization and server polling |

[Compose](../keycloak.yml) runs an optimized image and a separate one-time [database initializer](bootstrap.sql). Keycloak and Go have different PostgreSQL roles and databases. The application never receives identity database credentials. Management health runs inside the network. Production uses a fixed public issuer and [Caddy](../caddy/Caddyfile) forwards only the Waygon realm and resources.

## Accounts and private administration

[Provisioning](provision.py) creates `dispatch` and `driver` on first use with separate random passwords and one application role each. It checks existing accounts without resetting their passwords. Local secrets live in `~/.local/share/waygon/local/`. A [custom local project](../../SETUP.md) uses a subdirectory named after `WAYGON_LOCAL_PROJECT`. On a new production host, retrieve the initial password files privately from the operator's `~/.local/share/waygon/initial/`. Never include them in an issue, screenshot or shell command line.

For local administration start `make keycloak` and open [the local console](http://127.0.0.1:8191/admin/). Keep `env/.env.keycloak` private. Production administration requires host access. Use the loopback management API over SSH. The public host blocks the admin console and master realm. Users can change their own passwords from the [Waygon account page](https://auth.waygon.dev/realms/waygon/account/). Initial password files do not update after a change.

## Give a new member access

1. Save a pending Driver or Dispatcher Admin profile in Dispatch. Record its unique Keycloak username.
2. In the matching checkout run `make provision-member`. For production, SSH to Waygon and run it from `/opt/waygon-production`. Enter the same username and the realm role `driver` or `dispatch-admin`. The operator must already have access to the private Keycloak configuration.
3. The command prints the path of a private temporary password file under the operator's Waygon directory. Share the temporary password privately with the intended person. Keycloak requires a change at first login. The matching profile then links to the authenticated subject. Remove the operator's temporary file after handoff.
4. Running the command again verifies an existing enabled account. It never grants a second role, changes an existing password or emails a password. If the role conflicts or provisioning is interrupted, inspect the private console before proceeding.

## Waygon sign-in and existing realms

The [login theme](theme/login/) inherits Keycloak's version 2 forms, validation and password handling. Its local stylesheet, artwork and copy match the Dispatch sign-in page. The footer identifies Dispatch or Driver. Rebuild the Keycloak image and restart it to pick up changes to theme files.

New realms select the theme on import. For an existing volume, local provisioning and the release script check the current realm and set only `loginTheme` to `waygon` if needed. An initialized production deployment uses `provision.py --theme-only`, which returns before account setup. The release image cache includes all theme files. The individual member command skips this step. This change preserves accounts, passwords, roles and client configuration. Other realm template changes still need separate review. Never replace an existing realm by importing a live export.

Run `make preview` to review blank desktop and phone forms, mobile validation, consent and completion using the local synthetic flow. Keep credentials and approval codes out of screenshots.

Run `make test-keycloak` for discovery, S256, database isolation and restart checks. Run `make check` for the complete Dispatch and Driver flows. See [Keycloak OIDC endpoints](https://www.keycloak.org/securing-apps/oidc-layers) and [reverse proxy configuration](https://www.keycloak.org/server/reverseproxy).
