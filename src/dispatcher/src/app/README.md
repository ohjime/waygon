# App · Connecting the dispatcher

**App can depend on every feature, Core and its own code.** Start here when you understand what a dispatcher should experience but are still figuring out which feature should own each step. If ownership is already clear, build directly in the feature.

Keep related steps in a named file inside this folder while you work. Extract an independent feature into its own folder under `src/features/` when its job becomes clear. Coordination between features can stay here permanently.

[How to decide when to split a feature](../../../server/src/app/README.md) · [Dispatcher import rules](../../README.md)

## Why Home can sign out without importing Auth

A dispatcher clicks **Sign out** on Home. The button belongs to Home. The Core authentication repository requests sign-out and the Go Auth handler ends the session. Deciding when to replace Home with Sign in and notify other tabs belongs to App.

```mermaid
flowchart LR
    M["main.tsx"] -->|mounts| A["App.tsx"]
    A -->|imports| H["Home"]
    M -->|calls| B["app/bootstrap.ts"]
    B -->|creates| R["Core repositories"]
    A -->|provides| R
    A -->|imports| P["Playground"]
    A -->|imports| S["Auth sign-in screen"]
    A -->|loads| C["Core theme"]
```

The [linter](../../lint.mjs) rejects Home importing a sibling feature such as Auth or reaching into the separate examples folder. It allows Home to use Core. Calling the shared logout operation directly from Home would still leave App responsible for updating the session and notifying other tabs.

[App.tsx](App.tsx) gives [Home](../features/home/Home.tsx) a function to call and supplies the playground as a child. The [playground](../examples/Playground.tsx) owns its disclosure and the selected example. App also supplies a link to [the Rides preview](../features/rides/README.md) and handles its URL. Home and Rides never import each other.

```tsx
<Home onSignOut={signOut}>
  <a href="#/rides/all">Open rides preview</a>
  <Playground />
</Home>
```

**The import and the call point in different directions.** App imports Home. At runtime Home calls the function it received, without importing App or Auth.

```mermaid
sequenceDiagram
    actor D as Dispatcher
    participant H as Home
    participant A as App
    participant R as Auth repository
    participant P as Auth provider
    participant C as Browser client
    participant G as Go API
    D->>H: Click Sign out
    H->>A: Call onSignOut()
    A->>R: Request logout
    R->>P: Request logout
    P->>C: POST /api/auth/logout
    C->>G: Send with the session cookie
    G-->>C: HTTP response
    C-->>P: HTTP response
    alt Session ended or already expired
        P-->>R: 204 or 401 means success
        R-->>A: Success
        A->>A: Show Sign in and notify other tabs
    else Server unavailable
        P-->>R: 503 means failure
        R-->>A: Failure
        A-->>H: Return false
        H-->>D: Show an error and allow retry
    end
```

The [shared provider](../../../shared/core/providers/auth.ts) interprets the HTTP response. It also handles a [browser client](../core/clients/http.ts) network failure as an unsuccessful logout. The [shared repository](../../../shared/core/repositories/auth.ts) returns that outcome to App. Home can offer a retry without knowing whether the server returned an error or the connection failed.

## Try the boundary

From the [repository root](../../../../README.md), run `make lint-dispatcher` to check imports. Run `make test-dispatcher` to see the [boundary tests](../../test/boundaries.test.mjs) reject a Home-to-Auth import without editing working code.

The [browser check](../../../../test/auth/browser.mjs) exercises the visible result. A failed attempt leaves Home available. Retrying successfully returns both tabs to Sign in.
