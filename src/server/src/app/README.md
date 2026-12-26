# App · Where a workflow takes shape

**When the workflow is clear but its feature boundaries are uncertain, start in App.** Build enough of the workflow to see which decisions belong together. Extract a feature when you can describe what it owns and test it independently. The part that coordinates several features can stay in App permanently.

This is our **feature-first** convention for the server and dispatcher. App is the *composition root*, the place where the application connects its parts. It also gives us room to discover those parts as we work.

[Go startup example](#example-2--who-creates-the-auth-tables) · [React logout example](../../../dispatch/src/app/README.md) · [Server overview](../../README.md)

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

Run `make lint` from the [root](../../../../README.md) to check both [Go](../../test/boundaries_test.go) and [React](../../../dispatch/README.md). The test and build commands enforce the same boundaries.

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

Imagine that Core creates the session tables every time someone opens a connection. The next feature with its own table would force Core to learn about that feature too. Even a command that only verifies an identity would need schema setup.

Here [Compose](../../../../docker/docker-compose.yml) starts a short-lived release process. [App](start.go) gets a PostgreSQL connection from [Core](../core/store.go) and asks [Auth](../features/auth/session.go) to prepare sessions. [Rides](../features/rides/rides.go) prepares its own tables and indexes. Only local development adds [Examples](../examples/claim.go). Core imports neither package.

```mermaid
sequenceDiagram
    participant Compose
    participant App
    participant Core
    participant Auth
    participant Rides
    participant Examples
    Compose->>App: Run migrate after PostgreSQL is healthy
    App->>Core: Open PostgreSQL
    Core-->>App: Connection pool
    App->>Auth: Prepare sessions
    App->>Rides: Prepare rides, events, receipts and closures
    opt Local examples enabled
        App->>Examples: Prepare sample claims
    end
    alt Setup succeeded
        App-->>Compose: Exit successfully
        Compose->>App: Start the Go server
        App->>Core: Open the server pool
        App->>App: Register routes and listen
    else Any setup step fails
        App-->>Compose: Exit with an error
        Note over Compose: Keep the new server stopped
    end
```

Keycloak owns a separate database. [App](api.go) checks the role through Auth and gives Rides a verified actor. Rides can then check ownership during a write without importing Auth. The same route registrations produce [the generated contract](../../openapi.json). App also connects authentication to local example routes. A signed-in driver can run the two database lessons, while only a dispatcher can open the echo socket. Examples never needs to import Auth to make this work.

## When should code move?

| What you observe | Where the code fits |
| --- | --- |
| The feature already has a clear job, inputs and failure cases. | Start directly in that feature. |
| You keep changing your mind about which feature owns a step. | Keep the step in App. Give the workflow a named file and test its visible result. |
| Two proposed features always change together and rely on each other's internals. | Reconsider the split. They may be one feature with several files. |
| Two independent features need to work together in a specific order. | Keep the order and failure handling in App. Let each feature own its individual operation. |
| A helper works unchanged even if you remove every feature. | Consider Core when the helper is genuinely shared. |

Before extracting code, finish this sentence in plain language. **“This feature owns ___, and App only needs to give it ___ and handle ___.”** If the answer still needs another feature's private details, keep working in App or reconsider the boundary.
