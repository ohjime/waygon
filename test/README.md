# Authentication and API checks

For the separate identity service run `make test-keycloak`. Its [runner](keycloak/run.sh) creates a disposable PostgreSQL volume, adds Keycloak, checks the database permissions and [OpenID Connect login configuration](keycloak/check.py), then recreates the identity containers and verifies that the signing keys persist. No real account or public callback is used. This check runs separately so ordinary Go and client work can run without the Java service.

`make test-driver` exercises the [native sign-in UI](../src/driver/test/auth.test.tsx), [Core and feature boundaries](../src/driver/test/boundaries.test.mjs) and [development bridge](../src/driver/test/bridge.test.mjs). `make check` verifies [mobile session forwarding](auth/mobile.mjs) against the same disposable Go instance as Chrome. The bridge test supplies the cookie explicitly. Use the [physical phone checklist](../src/driver/README.md) for native cookie persistence.

Run `make lint` to verify the [Go](../src/server/test/boundaries_test.go) and [React](../src/dispatcher/test/boundaries.test.mjs) source layouts. Both checks treat each folder under `features/` as independent.

From the [root](../README.md), run `make test` for the [Go API tests](../src/server/test/), [dispatcher import rules](../src/dispatcher/test/boundaries.test.mjs) and [React state tests](../src/dispatcher/test/state.test.ts).

Run `make check` for [session recovery after restart](auth/check.py) and the [Chrome test](auth/browser.mjs). It verifies failed sign-in, successful sign-in, Home after refresh, retry after a failed sign-out and sign-out across two tabs. It also exercises the seven greeting methods, repeated WebSocket messages, disconnect and cleanup on collapse. [Go integration tests](../src/server/test/examples_test.go) check invalid bodies, refused upgrades and revocation on an open socket. The [runner](auth/run.sh) uses a separate Compose project on port 18190 and removes its own containers and PostgreSQL volume on exit. The development demo stays up.

## Private staging package

Run `make package-staging` and then `make test-staging` before handing the files to Skydive. The [test](staging/run.sh) checks the archive checksum against the exported Markdown, extracts a temporary copy and runs its build and verification scripts. It needs Docker with Linux amd64 support, Chrome and free loopback ports 18190 and 18192. Close any active staging tunnel first. The Mac demo stays separate. The test restarts the packaged services and confirms both synthetic accounts and Keycloak signing keys persist, then removes only the test project and its volume.

## Database checks

`make test-server` starts [temporary PostGIS](../bin/test-server.sh) on a random loopback port. The [Go tests](../src/server/test/database_test.go) isolate their tables in separate schemas. The [example tests](../src/server/test/examples_test.go) expect D1 and D2 inside 5 km, run six concurrent claim races and check for one winner per job and zero leftover rows.

`make check` also exercises both database lessons in the dispatcher and through the [Driver bridge](auth/mobile.mjs). The role tests verify that a Driver can use those two lessons and cannot access the dispatcher greeting or echo.
