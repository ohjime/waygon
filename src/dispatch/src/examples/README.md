# Dispatch API playground

Run `make server` at the [monorepo root](../../../../README.md). Sign in to [local Dispatch](http://127.0.0.1:8190/), open the [local playground](http://127.0.0.1:8190/#/examples) and expand **API playground**. Open the browser’s **Network** panel.

Choose one example at a time. The controls live in [Playground.tsx](Playground.tsx), outside the production features. Opening an example does not run a request. Switching examples or collapsing the panel closes an active socket.

| Example | What to try |
| --- | --- |
| [HTTP](#seven-requests-to-one-url) | Replace a greeting and change one field. |
| [WebSocket](#one-websocket-connection-several-messages) | Send two messages on the same connection. |
| [Nearby drivers](nearby.md) | Find which sample drivers fall within a 5 km radius. |
| [Claim a ride](claim.md) | Watch two SQL updates compete for one sample ride. |

**Try PUT, PATCH, then GET.** Send `{"word":"Hi","name":"Alex"}` with PUT. Switch to PATCH, change the name to Sam and send. GET now returns `{"message":"Hi, Sam!"}`. The server kept the word even though PATCH sent only a name.

## Seven requests to one URL

All seven use `/api/examples/greeting`. The [Go handlers](../../../server/src/examples/http.go) keep a single greeting in memory. All signed-in tabs share it. A server restart resets it. Use sample text only.

| Method | Request body | What to look for |
| --- | --- | --- |
| GET | None | 200 and the current greeting |
| POST | `{"name":"Alex"}` | 200 and a preview of “Hello, Alex!” without changing the stored greeting |
| PUT | `{"word":"Hi","name":"Alex"}` | 200 and the replacement greeting |
| PATCH | `{"name":"Sam"}` | 200 with just the recipient changed |
| DELETE | None | 204 with no body. The next GET returns “Hello, World!” |
| HEAD | None | 200 with the JSON content type and no body |
| OPTIONS | None | 204 with the supported methods in `Allow` |

These are the [HTTP methods](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Methods) used in this browser example. The [Fetch standard](https://fetch.spec.whatwg.org/#forbidden-method) blocks CONNECT, TRACE and TRACK.

## How the client gets its types

`make generate` runs [bin/generate.sh](../../../../bin/generate.sh). It works with the server stopped. Start with the `Greeting` and `Recipient` structs in Go.

```mermaid
flowchart TD
    G["Go structs and registered operations"] -->|Huma| O["server/openapi.json"]
    O -->|openapi-typescript| T["core/generated/examples.d.ts"]
    T -->|paths| C["core/clients/examples.ts · openapi-fetch"]
    P["core/providers/examples.ts"] -->|calls| C
    R["core/repositories/examples.ts"] -->|calls| P
    F["examples/HttpDemo.tsx"] -->|uses| R
```

1. [Go exports](../../../server/src/app/start.go) the same routes [Huma](https://huma.rocks/features/operations/) registers at runtime. The [OpenAPI document](../../../server/openapi.json) lists methods, body schemas, response types and status codes. A signed-in browser can also view the [live schema](http://127.0.0.1:8190/api/examples/openapi.json).
2. [openapi-typescript](https://openapi-ts.dev/cli) generates [TypeScript declarations](../core/generated/examples.d.ts). The [client](../core/clients/examples.ts) passes the generated `paths` type to [openapi-fetch](https://openapi-ts.dev/openapi-fetch/) with `createClient<paths>()`. This gives us a typed HTTP client without generating a second copy of the request logic.
3. The [provider](../core/providers/examples.ts) calls `api.PATCH(greetingPath, { body: request.body })`. The [repository](../core/repositories/examples.ts) prepares the response preview. The [screen](HttpDemo.tsx) chooses the method, collects input and displays the reply. TypeScript catches a missing `word` on PUT. Go also validates incoming data at runtime and returns 422 for that mistake.

After changing a Go field, run `make generate`, review both generated files, then run `make test`. `make check-generated` compares a fresh export to both files without rewriting them. Generated types cover these HTTP examples. Dispatch handles authentication through [its own provider](../core/providers/auth.ts). The WebSocket uses a separate text protocol.

## How two agents handle a field rename

**Observed before the Core split in a temporary copy** · The greeting response changed from `{"message":"Hello, World!"}` to `{"text":"Hello, World!"}`. The working app still uses `message`. The two agent roles below describe how to divide the work.

```mermaid
sequenceDiagram
    participant G as Go agent
    participant T as Build tools
    participant R as React agent
    Note over G: Rename message to text
    G->>T: make check-generated
    T-->>G: openapi.json is stale
    G->>T: make generate
    T-->>G: Rebuild openapi.json and examples.d.ts
    rect rgb(255, 241, 213)
        Note over G,R: Proposed manual handoff
        G->>R: Share one revision with the Go change and both generated files
    end
    R->>T: make test-dispatch
    T-->>R: TS2339 in core/repositories/examples.ts, line 33
    Note over R: Map data?.text to message
    R->>T: make test-dispatch and make check-generated
    T-->>R: Both pass
```

**What caught the change?** The first check compared the Go export with the saved contract. At the time of the experiment, the repository read `data?.message` directly. Today the [provider](../core/providers/examples.ts) checks the response field and the [repository](../core/repositories/examples.ts) displays the decoded JSON. The same rename now flags the provider.

**Proposed handoff** · With separate checkouts, the React agent must pull the revision containing both generated files before running its checks. An old checkout can still pass against the old contract.

**Proposed final check** · For a real rename, update the [Go response test](../../../server/test/examples_test.go) to expect `text`. The [playground](HttpDemo.tsx) now shows the returned JSON key. Verify the preview matches the actual response key in the [browser test](../../../../test/auth/browser.mjs), then run `make test` and `make check`. The temporary experiment stopped at the dispatcher and generation checks.

## Where Flutter BLoC fits

The [BLoC architecture guide](https://bloclibrary.dev/architecture/) separates providers, repositories and feature logic. [Firebase Login](https://github.com/felangel/bloc/blob/master/examples/flutter_firebase_login/lib/main.dart) creates its repository in main and passes it to App. [Weather](https://github.com/felangel/bloc/blob/master/examples/flutter_weather/lib/app.dart) creates one inside a RepositoryProvider. We use the first lifetime and put both data layers in Core.

- [main.tsx](../main.tsx) calls [createRepositories](../app/bootstrap.ts) once per page load. [App](../app/App.tsx) supplies those instances through [React context](../core/context.ts).
- A client handles transport. A provider handles HTTP operations and decoding. A repository exposes operations and translates the results. The playground owns the selected method, input fields, pending state and recent messages.
- App passes the playground into Home as a child. Home stays independent of the examples. On the server [App](../../../server/src/app/routes.go) checks the session before dispatching to Examples. Examples never imports Auth.

## One WebSocket connection, several messages

Select **WebSocket**, click **Connect**, then send two different messages. In **Network → WS**, inspect the single request, then its **Messages**. The on-screen log illustrates the [HTTP/1.1 upgrade](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API/Writing_WebSocket_servers) when the browser reports that the socket is open. The Network panel shows the actual handshake.

```mermaid
sequenceDiagram
    participant D as Dispatcher
    participant B as Browser
    participant G as Go
    D->>B: Connect
    B->>G: GET /api/examples/socket with Upgrade, Origin and session cookie
    G->>G: Check session and origin
    G-->>B: 101 Switching Protocols
    loop Same connection
        B->>G: Text frame
        G->>G: Recheck session
        G-->>B: Echo text frame
    end
    D->>B: Disconnect or collapse
    B->>G: Close frame
    G-->>B: Close frame
```

The [client](../core/clients/examples.ts) opens the connection when [SocketDemo](SocketDemo.tsx) requests it. The [Go echo handler](../../../server/src/examples/socket.go) accepts text up to 1,024 bytes and times out after two idle minutes. If the session is revoked, the next message causes a close with code 1008. The [Go test](../../../server/test/examples_test.go) checks the handshake and revocation. `make check` runs the [browser flow](../../../../test/auth/browser.mjs).

**Proposed next use** · A dispatcher could load an initial driver position over HTTP and then receive new positions on a socket. The echo demonstrates the connection only. It does not implement tracking or contact the vendor.
