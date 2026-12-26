# Waygon checks

Run from the repository root. Test projects use disposable synthetic records and loopback ports. Production has no test routes.

| Command | Coverage |
| --- | --- |
| `make check-generated` | Compare the Go schema and Dispatch declarations with regeneration |
| `make lint` | Go, Dispatch and Driver dependency boundaries and client checks |
| `make test` | Go race tests with real PostGIS, browser unit checks, Expo UI and bridge checks |
| `make check` | Isolated Compose stack, Chrome SSO, roles, two-tab logout, sample drawers, local examples, WebSocket and Driver browser approval |
| `make test-keycloak` | Separate identity database, repeated bootstrap, PKCE enforcement and signing keys across restart |
| `make bundle-driver` | Export a release iOS bundle under `tmp/driver-ios/` |
| `make preview` | Local screenshots for desktop and narrow Dispatch layouts |

For the end-to-end check, keep ports 18190 and 18192 free. The [runner](auth/run.sh) creates credentials in a private temporary directory and removes the disposable project on exit. The [browser test](auth/browser.mjs) and [device check](auth/mobile.mjs) use only loopback. A successful bundle export does not verify a physical iPhone.
