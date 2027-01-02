# Waygon

A dispatcher books a guest ride, assigns it to a driver or leaves it open for a claim. Driver records the trip steps. Dispatch follows the same reservation through completion and External billing. [Follow one ride](docs/plan/gemini/05-ride-workflow.md) from the screen to PostgreSQL and back.

Open [Dispatch](https://dispatch.waygon.dev/) with a Dispatcher Admin account. Install the [signed Android APK](https://github.com/ohjime/waygon/releases/latest/download/waygon-driver.apk) on an ARM64 phone and approve the code with a Driver account. Both use the live fleet. Use [local development](#run-locally) for fictional data.

Dispatch also manages accounts, fleet, service levels, zones, estimates, messages, ledger entries, invoices, reports and imports. Dispatch uses Google Maps, Places and Routes when the server enables them. See [trip estimates and Driver pins](docs/routing-audit.md) for data sources, storage and limitations. Email, SMS, push and Stripe each need a separate [provider configuration](docker/README.md#service-configuration) and activation.

| Component | Responsibility |
| --- | --- |
| [Dispatch](src/dispatch/README.md) | React and TypeScript web app served by Go |
| [Driver](src/driver/README.md) | Signed Android app and React Native development through Expo Go |
| [Server](src/server/README.md) | Go API, session handling and PostgreSQL with PostGIS |
| [Docker](docker/README.md) | Keycloak, database, HTTPS and direct production deployment |

## Royal Wagon Dispatch

For EverTransit trip exports, use the [terminal-only CSV importer](docs/trip-import.md). It can stream a file over SSH, preview the changes and preserve the original trip prices and times.

For native Waygon data, run `make backup-live` from the operator's computer to save an encrypted production backup in Downloads. Run `make backup-help` for [verification and recovery commands](docker/README.md#native-backup-and-restore). A restore creates a separate fleet and sign-in database volume and leaves the running fleet alone.

Start with [the Dispatch guide](src/dispatch/README.md#operations). Assign rides manually and check each driver's receipt in the reservation. The fleet can allow open jobs, or an administrator can turn off job visibility and claims in **Settings → Permissions**. The app never selects a driver automatically.

[The operations guide](OPERATIONS.md) covers service levels, map pins, zones, account pricing and the boundaries between Dispatch, Driver and outside providers. For a clean development environment, prepare the optional postal data with `make postal-index` before building. Saved drawn boundaries work independently of the postal file.

## Run locally

Use Docker with Compose v2.20.2 or newer, Python 3, Go 1.27, Node 24 or newer, npm and Make. Browser checks use a locally installed Chrome. In a non-interactive SSH shell, Make can find Go in `~/.local/bin` and the default Node from nvm when they are missing from PATH.

If you already have local account files in `~/.local/share/waygon/local/`, preview `make migrate-config GROUP=local` before starting the server. Follow the [migration guide](docker/provider-migration.md#other-private-directories) and check that the files belong to this checkout.

```sh
make setup
make setup-check
make server
```

Run `make setup` from the repository root. **OpenWagon Setup** first [checks the required CLIs](SETUP.md#checking-clis) and installs missing tools. It reuses an existing Google Cloud CLI or installs a verified copy in `env/tools/`. It then prepares the database, session and Keycloak credentials once and walks through each optional service. Press Enter to skip a service or choose **Finish setup** to leave the rest unchanged. Use `make setup ONLY=maps` to configure one service and `make setup-check` to check saved settings offline.

For [Firebase Driver push](SETUP.md#firebase-driver-push), `make setup ONLY=push PROVISION=1` checks Google and guides you through approval. It can prepare a separate sender if you cannot verify an existing one. Use `make setup ONLY=push` to import a trusted private JSON file without Google sign-in.

On Linux x86_64 and Apple silicon, Make verifies and runs the checked-in setup executable. The wizard needs no installed Python or uv. Use `NO_COLOR=1 make setup` for basic prompts. Developers can run `make setup-dev` or `python3 bin/setup.py` from source. See the [setup guide](SETUP.md) for dependencies, provisioning and activation.

Open [local Dispatch](http://127.0.0.1:8190/). Use the username `dispatch`. First startup writes random **local** passwords to `env/accounts/local/dispatch.txt` and `driver.txt`. Keep them outside Git. Enter the password on the Keycloak page. The Go application never receives it.

| Command | What it does |
| --- | --- |
| `make dispatch run=dev` | Runs Vite at [127.0.0.1:5173](http://127.0.0.1:5173/) with the local API |
| `make driver` | Starts Expo Go with Mock selected. Switch on the sign-in screen |
| `make driver MODE=local` | Starts the local API and Expo Go with Local selected |
| `make driver MODE=production` | Starts Expo Go using [api.waygon.dev](https://api.waygon.dev/) |
| `make preview` | Builds locally and saves signed-out, desktop and narrow screenshots in `output/png/` |
| `make stop` | Stops the local stack and retains the data |

## Try a ride

1. Sign into local Dispatch. On the phone select **Local**, approve Driver sign-in on the Mac, then tap **Go online**. The driver appears in the **Drivers** list.
2. Choose **New Booking** in Dispatch. Add a fictional name, phone and pickup, then select that driver and **Book Ride**. Leave email blank. To try an open job instead, leave the driver unassigned.
3. In Driver, tap **Refresh**. Use **My rides** for a direct assignment or **Available** and **Confirm claim** for an open job. In Dispatch, open the row and expand **Notification Logs** to check app delivery for a direct assignment.
4. Record each step through **Complete trip**. Check that Dispatch updates. **Close External billing** records a handoff and takes no payment.

A new database starts empty. **Mock** in Expo Go uses its own sample trips. `make preview` uses browser fixtures for screenshots. Neither populates the local board.

The [API playground](http://127.0.0.1:8190/#/examples) is local only. Sign in first, then open the link. [Developer instructions](src/AGENTS.md) cover ownership and [checks](test/README.md).

## Give an agent a feature

Example request from a phone, in an existing session on your development machine with this checkout and SSH access available.

> In Waygon, show how many rides match the active filters. Work locally. Run the checks, then show me the desktop and narrow screenshots from `make preview`. If they pass, commit, push main, run `make docker-deploy` and report the live revision and health check.

If review is wanted before release, ask for the screenshots and stop there. Keep credentials and session details out of prompts and screenshots.

## Ship an approved change

From a clean checkout on the development machine, push the reviewed branch and deploy. The production server needs anonymous read access to the public repository. Only an authorized developer can publish a branch or connect over SSH.

```sh
git push origin main
make docker-deploy
```

The command verifies the exact pushed commit, connects to `waygon` and builds the release on the server. From an interactive `ssh waygon` session the same Make target pulls the current branch and deploys. See [deployment and recovery](docker/README.md) for setup, verification and rollback. Use [the decision tracker](docs/plan/gemini/tech-decisions.md) for longer-term design questions.
