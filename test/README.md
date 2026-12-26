# Authentication checks

Run `make lint` to verify the [Go](../src/server/test/boundaries_test.go) and [React](../src/dispatcher/test/boundaries.test.mjs) source layouts. Both checks treat each folder under `features/` as independent.

From the [root](../README.md), run `make test` for the [Go API tests](../src/server/test/), [dispatcher import rules](../src/dispatcher/test/boundaries.test.mjs) and [React state tests](../src/dispatcher/test/state.test.ts).

Run `make check` for [session recovery after restart](auth/check.py) and the [Chrome test](auth/browser.mjs). It verifies failed sign-in, successful sign-in, Home after refresh, retry after a failed sign-out and sign-out across two tabs. The [runner](auth/run.sh) temporarily stops the local demo, uses a disposable container and volume on port 18190, then restores the demo.
