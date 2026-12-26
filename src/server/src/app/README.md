# App · Where a workflow takes shape

**When the workflow is clear but its feature boundaries are uncertain, start in App.** Build enough of the workflow to see which decisions belong together. Extract a feature when you can describe what it owns and test it independently. The part that coordinates several features can stay in App permanently.

This is our **feature-first** convention for the server and dispatcher. App is the *composition root*, the place where the application connects its parts. It also gives us room to discover those parts as we work.

[Go startup example](#example-2--who-creates-the-auth-tables) · [React sign-out example](../../../dispatcher/src/app/README.md) · [Server overview](../../README.md)

## What may depend on what?

Every folder can use its own code. **App alone may depend on every feature and Core.** It only needs to import the parts a workflow actually uses.

```mermaid
flowchart TD
    M["Main"] -->|starts| A["App"]
    subgraph Features["features/"]
        F["Feature A"]
        G["Feature B"]
    end
    A -->|coordinates| F
    A -->|coordinates| G
    A -->|uses| C["Core"]
    F -->|may use| C
    G -->|may use| C
```

Arrows show allowed dependencies between folders. Self-dependencies are omitted. Each folder under `features/` has its own boundary. Grouping features in one directory lets us collapse them together while keeping App and Core easy to find. Core contains shared pieces that work without knowing which features exist.

Run `make lint` from the [root](../../../../README.md) to check both [Go](../../test/boundaries_test.go) and [React](../../../dispatcher/README.md). The test and build commands enforce the same boundaries.

## Example 1 · When two features keep reaching into each other

Imagine splitting authentication into **Login** and **Sessions** on day one. Login needs Sessions to issue a session. Later, Sessions needs a dispatcher lookup that lives inside Login. Now each package needs the other. Go rejects the import cycle. Even a one-way import would break our feature rule.

```mermaid
flowchart LR
    subgraph Early["Premature split"]
        direction TB
        L["Login"] -->|issue session| S["Sessions"]
        S -->|look up dispatcher| L
    end
    subgraph Later["One feature"]
        direction TB
        A["App"] -->|register routes| F["Auth"]
        F -->|owns| B["Login and session handling"]
    end
```

Work through a successful sign-in and one failure before committing to the split. What should happen if the password is correct but the session cannot be saved? The dispatcher must stay signed out. That gives us a useful responsibility we can name and test together.

In the current Go source, [login.go](../features/auth/login.go) calls the session logic in [session.go](../features/auth/session.go). Both files belong to Auth. Separate files keep the steps readable without creating two features.

## Example 2 · Who creates the Auth tables?

Previously, opening SQLite required Core to import Auth. Adding a feature with its own tables would have meant editing shared database setup.

Now [App](start.go) calls [Core](../core/store.go) to open SQLite, then asks [Auth](../features/auth/auth.go) to prepare its tables. Both server startup and admin setup follow this order. Only the server registers [HTTP routes](routes.go).

```mermaid
sequenceDiagram
    participant Main
    participant App
    participant Core
    participant Auth
    Main->>App: Start the server
    App->>Core: Open and configure SQLite
    Core-->>App: Database connection
    App->>Auth: Prepare dispatcher and session tables
    alt Tables ready
        Auth-->>App: Ready
        App->>Auth: Register HTTP handlers
        App->>App: Start listening for requests
    else Setup fails
        Auth-->>App: Initialization error
        App->>App: Close the connection
        App-->>Main: Stop startup
    end
```

Auth knows which tables it needs. Core knows how to open SQLite. App knows which features must be ready before the server can accept a sign-in. **That last decision belongs in App even when the features are mature.**

## When should code move?

| What you observe | Where the code fits |
| --- | --- |
| The feature already has a clear job, inputs and failure cases. | Start directly in that feature. |
| You keep changing your mind about which feature owns a step. | Keep the step in App. Give the workflow a named file and test its visible result. |
| Two proposed features always change together and rely on each other's internals. | Reconsider the split. They may be one feature with several files. |
| Two independent features need to work together in a specific order. | Keep the order and failure handling in App. Let each feature own its individual operation. |
| A helper works unchanged even if you remove every feature. | Consider Core when the helper is genuinely shared. |

Before extracting code, finish this sentence in plain language. **“This feature owns ___, and App only needs to give it ___ and handle ___.”** If the answer still needs another feature's private details, keep working in App or reconsider the boundary.
