# Open Wagon application rules

Run Make commands from the repository root. Preserve unrelated workspace changes.

## Identity service

Keep identity changes in this monorepo. Start with [Keycloak](keycloak/README.md). The [realm](keycloak/open-wagon-realm.json), [database setup](keycloak/bootstrap.sql), [Compose service](../docker/keycloak.yml) and [tests](../test/keycloak/) belong to the same revision. Run `make test-keycloak` for identity changes and `make check` when changing Compose or app authentication. Keep credentials out of Git and logs. Never export live identities or delete an existing realm to apply a configuration change. Startup import seeds a new realm only. Document upgrades for existing volumes.

The local service is independent. The Go session handlers still own the working Dispatcher and Driver login. Keep application access rules, passenger records and trip ownership in Go. A future login migration needs explicit end-to-end tests in both apps.

For a private staging handoff, use `make package-staging` followed by `make test-staging`. Keep the [guide](../docs/plan/gemini/04-skydive-deployment.md) and [packager](../bin/package_staging.py) in sync. Share only the matching archive and exported guide through an approved private channel. The staging package enables Keycloak by default. The Mac demo keeps it optional.

## Physical iPhone testing

Use `make driver` and Expo Go on the owner's iPhone over trusted Wi-Fi. The owner signs in to the same Expo account with `make driver-login` on the Mac and in Expo Go on the phone. A successful bundle request alone cannot verify iPhone access. On this Mac, skip all simulator downloads, device creation and simulator launches. Use `make test-driver` and `make bundle-driver` for automated checks. Record physical device behavior as unverified until tested on the phone.

## Server to client handoff

1. After each completed batch of changes under `src/server/`, run `make generate` and then `make check-generated`, even for a change you expect to leave the contract unchanged. The generator runs Go without starting the API or opening PostgreSQL. Stop and fix generation failures.
2. Review the change to `src/server/openapi.json` and `src/dispatcher/src/core/generated/examples.d.ts` together with the Go source. Never hand-edit either output. Include both outputs with the server change when sharing a revision. If the schema changed, tell the client agent which operations or fields changed and which revision contains the files. Coordinate breaking changes before merging.
3. A client agent in another checkout must get that revision first. Run `make check-generated` before checking client code. An old checkout can pass against its own old contract. For a mismatch, identify the intended server version before regenerating. TypeScript alone cannot detect a newer server.
4. Run `make lint`, `make test` and, for end-to-end auth or contract changes, `make check`. Review actual response shapes and user-visible behavior. For mobile changes also verify an iOS bundle with `make bundle-driver`. Report unrun checks and blockers. Never test against the vendor.
5. The current schema covers the seven greeting HTTP methods and both database examples. Keep explicit Go, shared auth, browser, mobile and WebSocket behavior tests. No agent handoff or GitHub automation is implicit in these commands.

## Frontend mocks

Dispatcher and Driver each own their mock clients, fixtures, scenarios and session state. Keep mock code inside the corresponding application. Do not put it in `src/shared` or import it from the other app. Small repetitions are intentional so either app can change its examples independently. The existing shared HTTP type describes the call signature only.

## Boundaries

Only Main sits loose in each app's source. It starts App. App composes Core, features and examples. Place teaching code in each app’s `src/examples/` beside `features/`. Examples can use their own code and Core. Keep imports between examples and features out in both directions. Core cannot import either. Each feature can use itself, Core and the corresponding shared feature. Keep feature-to-feature imports out. Shared TypeScript must stay platform independent. Core models depend only on models. Define application types directly, independent of generated API types, platform SDKs and HTTP. Repositories can import models and providers but never clients, generated types or network libraries. Providers may use clients and generated types. A client owns transport, a provider owns API details and decoding, a repository maps to application data, and feature logic owns state transitions. Keep React Native controls and browser DOM code in their own apps.
