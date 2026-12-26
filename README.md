# Waygon

[Dispatch](https://dispatch.waygon.dev/) opens a sample ride list after Keycloak sign-in. Open **New Booking** or select a row for a read-only drawer. **Log out** ends the session. Driver has its own account and a minimal signed-in screen. All displayed trips are fictional. This release has no live ride, notification or payment integrations.

| Component | Responsibility |
| --- | --- |
| [Dispatch](src/dispatch/README.md) | React and TypeScript web app served by Go |
| [Driver](src/driver/README.md) | React Native app for Expo Go |
| [Server](src/server/README.md) | Go API, session handling and PostgreSQL with PostGIS |
| [Docker](docker/README.md) | Keycloak, database, HTTPS and direct production deployment |

## Run locally

Use Docker with Compose v2.20.2 or newer, Python 3, Go 1.27, Node 24 or newer, npm and Make. Browser checks use a locally installed Chrome. In a non-interactive SSH shell, Make can find Go in `~/.local/bin` and the default Node from nvm when they are missing from PATH.

```sh
make server
```

Open [local Dispatch](http://127.0.0.1:8190/). Use the username `dispatch`. First startup writes random **local** passwords to `~/.local/share/waygon/local/dispatch.txt` and `driver.txt`. Keep them outside Git. Enter the password on the Keycloak page. The Go application never receives it.

| Command | What it does |
| --- | --- |
| `make dispatch run=dev` | Runs Vite at [127.0.0.1:5173](http://127.0.0.1:5173/) with the local API |
| `make driver` | Starts Expo Go with Mock selected. Switch on the sign-in screen |
| `make driver MODE=local` | Starts the local API and Expo Go with Local selected |
| `make driver MODE=production` | Starts Expo Go using [api.waygon.dev](https://api.waygon.dev/) |
| `make preview` | Builds locally and saves signed-out, desktop and narrow screenshots in `output/png/` |
| `make stop` | Stops the local stack and retains the data |

The [API playground](http://127.0.0.1:8190/#/examples) is local only. Sign in first, then open the link. [Developer instructions](src/AGENTS.md) cover ownership and [checks](test/README.md).

## Give an agent a feature

Example request from a phone, in an existing session on your development machine with this checkout and SSH access available.

> In Waygon, show the number of sample rides beside the list. Work locally. Run the checks, then show me the desktop and narrow screenshots from `make preview`. If they pass, commit, push main, run `make docker-deploy` and report the live revision and health check.

If review is wanted before release, ask for the screenshots and stop there. Keep credentials and session details out of prompts and screenshots.

## Ship an approved change

From a clean checkout on the development machine, push the reviewed branch and deploy. The production server needs anonymous read access to the public repository. Only an authorized developer can publish a branch or connect over SSH.

```sh
git push origin main
make docker-deploy
```

The command verifies the exact pushed commit, connects to `waygon` and builds the release on the server. From an interactive `ssh waygon` session the same Make target pulls the current branch and deploys. See [deployment and recovery](docker/README.md) for setup, verification and rollback. Use [the decision tracker](docs/plan/gemini/tech-decisions.md) for longer-term design questions.
