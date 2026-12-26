# Open Wagon

Run `make server` here. It builds the Vite dispatcher and Go API, starts PostgreSQL with PostGIS, prepares tables and provisions two synthetic accounts. The first build downloads dependencies. Later runs reuse the database.

| Try it | Account | Where to open the lessons |
| --- | --- | --- |
| [Dispatcher on the Mac](http://127.0.0.1:8190/) | `dispatcher@example.test` | Home → API playground |
| [Open Wagon Driver on iPhone](src/driver/README.md) | `driver@example.test` | Home → Examples |

Both use the local demo password in `~/.local/share/evertransit/demo-password.txt`. Use it only in this local prototype. On iPhone, sign in to Expo Go and the Mac CLI with the same Expo account first. Run `make driver-login` if needed, then `make driver`. Scan the QR code on the same trusted Wi-Fi. The Driver login comes after Expo opens the app.

## Identity service

Run `make keycloak` from this same checkout. Open the [local admin console](http://127.0.0.1:8191/admin/) or inspect the [Open Wagon sign-in endpoints](http://127.0.0.1:8191/realms/open-wagon/.well-known/openid-configuration). [Keycloak](src/keycloak/README.md) runs independently of Go and React and uses a separate database in the local PostgreSQL instance. Dispatcher and Driver still use the existing Go login. Running `make server` alone keeps the original two-service setup.

## Rides preview

Open [Rides → All](http://127.0.0.1:8190/#/rides/all) or select **Open rides preview** from Home. The green plus opens **New Booking** from the left. Selecting a trip opens **Reservation** from the right. The [field guide](src/dispatcher/src/features/rides/README.md) lists each control type and what stays inert. Use the nine dots in the app bar to return to Home.

## Two small database lessons

Use either app. Both buttons call the same Go handlers and the same local database. Neither lesson requests GPS access, assigns a real ride or contacts the vendor.

1. **Find nearby drivers.** Three drivers surround a fictional pickup. A 5 km search returns D1 and D2. [See why D3 is missing](src/dispatcher/src/examples/nearby.md).
2. **Run a claim race.** Go starts two competing updates on a fresh sample job. Confirm that one driver wins and the other misses it. [Read the one condition that matters](src/dispatcher/src/examples/claim.md).

Start with the [Go and SQL walkthrough](src/server/src/examples/README.md) for the database side, or follow the [phone code](src/driver/src/examples/README.md) from a tap to a response. The [dispatcher examples](src/dispatcher/src/examples/README.md) also include HTTP methods and WebSocket echo.

## Edit, build and run

| From the monorepo root | Result |
| --- | --- |
| `make server` or `make docker-up` | Build and start the local stack, including accounts |
| `make dispatcher run=dev` | Live Vite development at [127.0.0.1:5173](http://127.0.0.1:5173/), with API and socket requests forwarded to Go |
| `make dispatcher` | Compile web assets into `tmp/dispatcher-dist/` without changing the running server |
| `make driver` | Start Metro for the physical iPhone |
| `make keycloak` / `make keycloak-stop` | Start or stop the local identity service, preserving its data |
| `make keycloak-logs` / `make test-keycloak` | Follow identity logs or run the isolated identity checks |
| `make package-staging` / `make test-staging` | Build the [Skydive handoff](docs/plan/gemini/04-skydive-deployment.md) with the private Linux archive, then test the packaged stack locally |
| `make docker-shell` | Open psql in the private database container |
| `make docker-migrate` | Reapply the current image's idempotent schema setup |
| `make docker-ps` / `make stats` | Inspect local services and memory limits |
| `make docker-down` | Stop the stack and keep its PostgreSQL volume |
| `make generate` then `make check-generated` | Export the Go example API and verify the schema and TypeScript declarations |
| `make lint` / `make test` / `make check` | [Boundary, component, database and end-to-end checks](test/README.md) |
| `make bundle-driver` | Verify the iOS JavaScript build without a simulator |

The dispatcher folder **is** the Vite project. Edit [its source](src/dispatcher/src/) while Vite is running. Run `make server` when you want Go to serve the updated build on port 8190. [Deployment and database notes](docker/README.md) explain the two runtime containers and the one-time release step. The mobile development bundle runs separately through Expo Go.

Use Go 1.26.10+, Node 24+ with npm, Make, Python 3, OpenSSL and Docker with Compose. On this Mac, start the VM with `colima start evertransit --activate=false` if needed. Make selects that profile by default.

## Where does code live?

| Source | Entry | Composition | Shared within app | Product code | Lessons |
| --- | --- | --- | --- | --- | --- |
| [Go](src/server/README.md) | [main.go](src/server/src/main.go) | [app](src/server/src/app/) | [core](src/server/src/core/) | [features](src/server/src/features/) | [examples](src/server/src/examples/) |
| [Dispatcher](src/dispatcher/README.md) | [main.tsx](src/dispatcher/src/main.tsx) | [app](src/dispatcher/src/app/) | [core](src/dispatcher/src/core/) | [features](src/dispatcher/src/features/) | [examples](src/dispatcher/src/examples/) |
| [Driver](src/driver/README.md) | [main.tsx](src/driver/src/main.tsx) | [app](src/driver/src/app/) | [core](src/driver/src/core/) | [features](src/driver/src/features/) | [examples](src/driver/src/examples/) |

Main starts App. App connects Core, features and optional examples. Individual features and examples may import Core and their own code. When a workflow crosses features or its owner is unclear, start in [App](src/server/src/app/README.md). Keep Core independent. The [shared TypeScript package](src/shared/) contains the existing auth model, provider, repository and login reducer. Each app owns its examples and test data.

[Architecture decisions](docs/plan/gemini/tech-decisions.md) · [Dispatcher sign-in](docs/plan/gemini/02-dispatcher-authentication.md) · [Agent checks](src/AGENTS.md)
