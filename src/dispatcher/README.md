# Dispatcher

Start in [main.tsx](src/main.tsx). It mounts [App](src/app/App.tsx), which checks the session and chooses [Sign in](src/features/auth/SignIn.tsx) or [Home](src/features/home/Home.tsx).

[Inside App](src/app/README.md) traces a sign-out across two tabs and explains what to keep in App while the feature boundaries are uncertain.

## Which folders can import each other?

| Inside `src/` | Allowed local imports |
| --- | --- |
| `main.tsx` | Only `app/`. This is the only file at the top level. |
| `app/` | Itself, `core/` and any feature |
| `core/` | Itself. Shared colors and typography live in [theme.css](src/core/theme.css). |
| `features/auth/`, `features/home/` and every new feature | Itself and `core/` |

Put each feature in its own folder under `src/features/`. The grouping folder contains no shared code. No feature list needs updating. These rules apply to local code. Declared packages such as React are available throughout.

**Trace sign-out.** Home calls the `onSignOut` function that App passes in. App calls the [Auth repository](src/features/auth/repository.ts). On success App shows Sign in and informs the other tabs. On failure Home offers another attempt. Home never imports Auth.

## Check the rules

Run `make lint-dispatcher` from the [root](../../README.md). The [local Node script](lint.mjs) checks the source tree, JS and TypeScript imports, re-exports and CSS imports. It reports violations and exits with a failure code. The dispatcher test and build commands run it automatically, including through `make test` and `make server`.

Run `make test-dispatcher` for the [boundary tests](test/boundaries.test.mjs), type checks and [form and session tests](test/state.test.ts). No Go server is needed.
