# EverTransit · Dispatcher authentication

Run `make server` from this folder and open [the local app](http://127.0.0.1:8190/). Sign in with `dispatcher@example.test` and the password in `~/.local/share/evertransit/demo-password.txt`. **Home** has one action, **Sign out**.

## Start here

1. [App](src/dispatcher/src/app/App.tsx) checks the current session and chooses a screen.
2. [The dispatcher sends the login request](src/dispatcher/src/features/auth/repository.ts).
3. [Go verifies the credentials](src/server/src/features/auth/login.go) and [stores a session](src/server/src/features/auth/session.go).
4. React displays [Home](src/dispatcher/src/features/home/Home.tsx). Refresh to check that you stay signed in.

[Sequence diagram and review notes](docs/plan/gemini/02-dispatcher-authentication.md)

## Where should a new workflow live?

Both applications use the same three source folders. Expand `features/` to see the individual features.

```text
src/server/src/             src/dispatcher/src/
├── app/                    ├── app/
├── core/                   ├── core/
├── features/               ├── features/
│   └── auth/               │   ├── auth/
└── main.go                 │   └── home/
                            └── main.tsx
```

Main starts App. App can import every feature and Core. Each feature can use its own code and Core. Core stays independent of App and the features.

If the feature boundaries are unclear, start in App. Extract the parts that have a clear owner and keep cross-feature coordination in App.

- [App design guide](src/server/src/app/README.md) — how a premature split creates circular dependencies and who should initialize the database
- [Dispatcher walkthrough](src/dispatcher/src/app/README.md) — how Home signs out without importing Auth

## Applications

| Folder | Responsibility |
| --- | --- |
| [src/server](src/server/README.md) | Go API and SQLite |
| [src/dispatcher](src/dispatcher/README.md) | React and TypeScript |
| [src/driver](src/driver/README.md) | Reserved for later, no implementation |

The apps have separate source and dependencies. The [Docker build](docker/Dockerfile) packages the Go executable and the compiled dispatcher together in one 1 GB container. The browser runs React.

## Root commands

| Command | Result |
| --- | --- |
| `make server` | Build and start the local app |
| `make dispatcher` | Build only React into `tmp/dispatcher-dist/` |
| `make lint` | Check folder and import rules in Go and React |
| `make server run='go test ./...'` | Run a command inside the Go module |
| `make lint-server` / `make lint-dispatcher` | Check one application |
| `make test` | Run [Go and React tests](test/README.md) |
| `make check` | Verify the full sign-in flow in Chrome with a disposable account |
| `make stats` | Inspect container memory |
| `make docker-down` | Stop and remove the container, keeping the database |

Use Go 1.26+, Node 24+ with npm, Make, Python 3 and Docker with Compose. On this Mac, start the VM with `colima start evertransit --activate=false` if needed. Make selects that profile by default.
