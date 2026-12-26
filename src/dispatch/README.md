# Waygon Dispatch

Run `make server` and open [Dispatch](http://127.0.0.1:8190/). Use `dispatch` at the local Keycloak page. The private local password is in `~/.local/share/waygon/local/dispatch.txt`. For live editing run `make dispatch run=dev` and use [Vite](http://127.0.0.1:5173/). Use the exact loopback host for cookies and callbacks.

[App](src/app/README.md) confirms the session with Go and renders the [Rides template](src/features/rides/README.md) for **Dispatcher Admin**. The real logout button is in the top bar. The sample list and drawers cannot write rides. The [API playground](src/examples/README.md) is available locally at `/#/examples` after login. Production has no playground route or example endpoints.

## Changing this app

- [main.tsx](src/main.tsx) mounts App. [bootstrap.ts](src/app/bootstrap.ts) builds the browser repositories.
- [Core](src/core/) holds the browser client, providers, models and repositories. Keycloak handles all password entry.
- A feature owns its views. Give it callbacks for operations involving another feature. Avoid importing sibling features or Driver code.
- [Generated types](src/core/generated/examples.d.ts) come from the Go schema. Follow the [generation rules](../AGENTS.md) whenever changing the contract.

Run `make test-dispatch` and `make check`. Use `make preview` for local screenshots in `output/png/`, including the narrow layout. The production image uses the same source and omits the local example client.
