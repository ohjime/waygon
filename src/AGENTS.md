# Waygon application rules

Run Make from the repository root. Preserve unrelated edits. Use synthetic data for local development. Keep passwords, access tokens, private notes and captures out of commits, screenshots and logs.

## Feature workflow

1. Read the affected app's README. Confirm the active branch and upstream before editing. Use `make check-generated` before client type checks.
2. After every batch of Go changes run `make generate` followed by `make check-generated`, even when the contract should be unchanged. Review `src/server/openapi.json`, `src/dispatch/src/core/generated/examples.d.ts` and `src/driver/src/core/generated/api.d.ts` beside the Go changes. Never hand-edit those outputs. Share the same revision with consumers and identify changed operations.
3. Run `make lint` and `make test`. Run `make check` for authentication, contracts, Compose or browser interactions. Use `make test-keycloak` for identity changes. Run `make test-driver` and `make bundle-driver` for mobile. These commands use local instances. Never exercise a vendor system.
4. For requested Dispatch screenshots, run `make preview` and inspect the PNGs under `output/png/`. Use mock data only. For a physical iPhone use Expo Go on trusted Wi-Fi. Skip simulator installation, creation and launches on the owner's Mac. Report actual phone behavior only when observed.
5. When the user asks to ship, review the diff, commit the requested work, push the approved branch and run `make docker-deploy` from a clean developer checkout. Check the reported revision and HTTPS endpoints. Keep the production data and private configuration intact. [Operations guide](../docker/README.md).
6. For every Driver update, follow [the Android release instructions](driver/README.md#publish-a-driver-update) on the authorized build host. Bump both version fields, run `make driver-apk` and `make driver-verify`, then run `make driver-publish` after deploying the matching commit. Check the downloaded SHA-256 and share the GitHub release link. Keep APKs production-only. Do not install on an attached device without a separate request.

## Source boundaries

Each of `dispatch`, `driver` and `server` owns its source. Exchange generated contracts only. Do not import another app, share runtime code between apps or add sibling package dependencies. Each client owns its UI, transport, authentication, mock data and state.

Only the entry point sits loose in each application's source. App connects Core, features and examples. An individual feature imports itself and Core. Examples import themselves and Core. Core does not import either. Models depend only on models. Repositories translate provider results to app models. Providers own wire formats and may consume generated contracts and clients. Clients own network calls. Keep browser and native code separate. [Boundary checks](../bin/boundaries.mjs) cover type imports too.

## Identity

[Keycloak](../docker/keycloak/README.md) belongs under Docker. Keep the realm template, isolated database setup and identity checks together. Import initializes a new realm only. Never export live identities, delete an existing realm to update it or overwrite an existing account. Document the upgrade for existing volumes. Go enforces roles and owns application sessions and trip permissions. Driver identity comes from the signed-in subject. A request may supply an expected roster ID only as a guard against changing accounts. The Keycloak web role remains **Dispatcher Admin**. Inside Waygon, administrators manage users and settings. A dispatcher can operate the fleet without those privileges. Preserve that check on the server, including retries.
