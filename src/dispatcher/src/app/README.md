# App · Connecting the dispatcher

**App can depend on every feature, Core and its own code.** Start here when you understand what a dispatcher should experience but are still figuring out which feature should own each step. If ownership is already clear, build directly in the feature.

Keep related steps in a named file inside this folder while you work. Extract an independent feature into its own folder under `src/features/` when its job becomes clear. Coordination between features can stay here permanently.

[How to decide when to split a feature](../../../server/src/app/README.md) · [Dispatcher import rules](../../README.md)

## Why Home can sign out without importing Auth

A dispatcher clicks **Sign out** on Home. The button belongs to Home. Ending the session belongs to Auth. Deciding when to replace Home with Sign in and notify other tabs belongs to App.

```mermaid
flowchart LR
    M["main.tsx"] -->|mounts| A["App.tsx"]
    A -->|imports| H["Home"]
    A -->|imports| R["Auth repository"]
    A -->|imports| S["Auth sign-in screen"]
    A -->|loads| C["Core theme"]
```

A tempting shortcut is to import the Auth repository inside Home. That makes Home responsible for how the session ends. The [linter](../../lint.mjs) rejects that import. Moving logout into Core would put an Auth decision into shared code.

Instead, [App.tsx](App.tsx) gives [Home](../features/home/Home.tsx) a function to call.

```tsx
<Home onSignOut={signOut} />
```

**The import and the call point in different directions.** App imports Home. At runtime Home calls the function it received, without importing App or Auth.

```mermaid
sequenceDiagram
    actor D as Dispatcher
    participant H as Home
    participant A as App
    participant R as Auth repository
    participant G as Go API
    D->>H: Click Sign out
    H->>A: Call onSignOut()
    A->>R: Request logout
    R->>G: POST /api/auth/logout
    alt Session ended or already expired
        G-->>R: 204 or 401
        R-->>A: Success
        A->>A: Show Sign in and notify other tabs
    else Server unavailable
        G-->>R: 503
        R-->>A: Failure
        A-->>H: Return false
        H-->>D: Show an error and allow retry
    end
```

The [repository](../features/auth/repository.ts) also treats a network failure as an unsuccessful logout. Home can offer a retry without knowing whether the server returned an error or the connection failed.

## Try the boundary

From the [repository root](../../../../README.md), run `make lint-dispatcher` to check imports. Run `make test-dispatcher` to see the [boundary tests](../../test/boundaries.test.mjs) reject a Home-to-Auth import without editing working code.

The [browser check](../../../../test/auth/browser.mjs) exercises the visible result. A failed attempt leaves Home available. Retrying successfully returns both tabs to Sign in.
