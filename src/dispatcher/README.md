# Dispatcher

Start in [main.tsx](src/main.tsx). It calls [createRepositories](src/app/bootstrap.ts) once and passes the instances to [App](src/app/App.tsx), which checks the session and chooses [Sign in](src/features/auth/SignIn.tsx) or [Home](src/features/home/Home.tsx).

[Inside App](src/app/README.md) traces a sign-out across two tabs and explains what to keep in App while the feature boundaries are uncertain.

## Rides preview

After signing in, select **Open rides preview** or use [Rides → All](http://127.0.0.1:8190/#/rides/all). Try the green plus for **New Booking** on the left and any trip row for **Reservation** on the right. Both drawers use fixed sample data. The [control inventory](src/features/rides/README.md) explains which buttons and fields are visual only.

## Work in Vite

The whole `src/dispatcher/` folder is the Vite project. In [CoSound](https://github.com/ohjime/cosound/blob/main/src/server/vite/vite.config.js), Vite bundles JavaScript for Django templates and writes an asset manifest. Here Vite starts at [index.html](index.html), which loads [main.tsx](src/main.tsx). React renders the whole page.

1. Run `make dispatcher run=dev` at the monorepo root. Open [port 5173](http://127.0.0.1:5173/). The [Vite proxy](vite.config.ts) forwards HTTP and WebSocket calls under `/api` to the local Go server.
2. Edit a label in [DatabaseDemo.tsx](src/examples/DatabaseDemo.tsx) or a colour in [theme.css](src/core/theme.css). Save and check the Vite tab. The compiled page on port 8190 stays unchanged.
3. Run `make dispatcher` for a build in `tmp/dispatcher-dist/`. To build **and** serve it locally, just run `make server`. Refresh [port 8190](http://127.0.0.1:8190/). Go now serves the new HTML, CSS and JavaScript. Vite can be stopped.

## Where does data live?

- The [browser client](src/core/clients/http.ts) sends same-origin requests and leaves the session cookie with the browser. [Bootstrap](src/app/bootstrap.ts) injects it into the [shared auth provider](../shared/core/providers/auth.ts), which knows the Go routes, HTTP statuses and JSON format.
- The [shared auth repository](../shared/core/repositories/auth.ts) enforces the Dispatcher Admin role when creating the [user model](../shared/core/models/auth.ts). [App](src/app/App.tsx) supplies repositories through React context.
- Web and mobile each own a login form. Both use the same [login reducer](../shared/features/auth/login.ts) for edits, submission and failure.
- The [API playground](src/examples/README.md) and its [generated HTTP types](src/core/generated/examples.d.ts) stay in the dispatcher.

## Try the database examples

Expand **API playground** on Home. [Nearby drivers](src/examples/nearby.md) shows how PostGIS filters three sample positions. [Claim a ride](src/examples/claim.md) runs two competing updates against one scratch row. Both lessons use synthetic records. The [examples panel](src/examples/Playground.tsx) lives beside `features/`. App supplies it as optional content so Home never imports a demonstration.

## Which folders can import each other?

| Inside `src/` | Allowed local imports |
| --- | --- |
| `main.tsx` | Only `app/`. This is the only file at the top level. |
| `app/` | Itself, `core/`, `examples/` and any feature |
| `core/` | Other Core code within the rules below. Shared colors and typography live in [theme.css](src/core/theme.css). |
| Each `features/<name>/` | Itself and `core/` |
| `examples/` | Itself and `core/` |

Put each feature in its own folder under `src/features/`. The grouping folder contains no shared code. No feature list needs updating. The same boundaries apply to the local [shared package](../shared/package.json). For example, `features/auth/` can import `@open-wagon/shared/features/auth/login`. Home can only use shared Core and its own feature. Shared modules have no dependency on React, React Native or either application.

### Inside Core

| Layer | May import |
| --- | --- |
| Models | Models only |
| Repositories | Models, providers and repositories |
| Providers | Models, clients, generated types and providers |
| Clients | Models, generated types and clients. Platform clients can also use libraries. |

These rules apply to type imports as well. For example, a repository can import the provider’s result type. Importing the HTTP client type directly would tie the repository to transport details. Use the specific shared layer inside Core. App and features can use the combined entry point `@open-wagon/shared/core/auth`.

**Trace sign-out.** Home calls the `onSignOut` function that App passes in. App calls the [auth repository](../shared/core/repositories/auth.ts). On success App shows Sign in and informs the other tabs. On failure Home offers another attempt. Home never imports Auth.

## Check the rules

Run `make lint-dispatcher` from the [root](../../README.md). The [local Node script](lint.mjs) uses the [same boundary rules](../../bin/boundaries.mjs) as the native app. It checks the source tree, JS and TypeScript imports, re-exports and CSS imports. It reports violations and exits with a failure code. The dispatcher test and build commands run it automatically, including through `make test` and `make server`.

Run `make test-dispatcher` for the [boundary tests](test/boundaries.test.mjs), type checks and [form and session tests](test/state.test.ts). No Go server is needed.
