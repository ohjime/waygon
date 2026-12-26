# Open Wagon Driver on iPhone

**Driver sign-in → Home → Sign out.** On Home, open **Examples** to try a nearby search or a claim race. Both lessons use synthetic data. The phone never asks for GPS access or claims a real ride.

[Follow both taps from the phone to PostgreSQL](src/examples/README.md)

## Run wirelessly

1. Install [Expo Go for iPhone](https://apps.apple.com/ca/app/expo-go/id982107779). Connect the iPhone and Mac to the same trusted, private Wi-Fi network. Run `make driver-login` at the monorepo root and complete sign-in in the Mac browser. In Expo Go, tap the profile icon on Home and use **the same Expo account**. [Create a free Expo account](https://expo.dev/signup) if needed.
2. With Docker running, use `make driver` at the [monorepo root](../../README.md). This installs locked mobile dependencies when needed, starts the Go demo if stopped, and starts Metro, Expo's development server. Leave it running. No simulator or native build is required.
3. Scan the terminal QR with Camera. Choose **Open in Expo Go** and allow local network access. Look for **Open Wagon Driver** and **Driver sign in**.
4. Use `driver@example.test` and the local demo password from `~/.local/share/evertransit/demo-password.txt` on the Mac. **Only use synthetic credentials.** This development connection uses plain HTTP on your LAN. Do not use a real password or a public tunnel.
5. Sign in, reload in Expo Go, and check that **Home** returns. Sign out, reload again, and confirm that the form returns. Press Ctrl+C in the launching terminal when done. This stops Metro and leaves the local demo running.

**Upgrading from the earlier demo?** Run `make server` once at the root to rebuild the local Go service and provision the PostgreSQL accounts, then restart `make driver`. Sign in again. The phone now requires the **Driver** account. The browser uses `dispatcher@example.test` with the **Dispatcher Admin** role. Both synthetic accounts use the same local demo password. They have independent sessions.

**If Expo Go asks for sign-in before Open Wagon appears**, keep Metro running. Run `make driver-login` in another terminal at the repo root, finish both Expo sign-ins, then tap **Try Again**. To check the Mac account, run `cd src/driver && npx expo whoami` from the root. Restart Metro if switching accounts. See [Expo’s physical iPhone sign-in guide](https://docs.expo.dev/troubleshooting/expo-go-sign-in-required/).

If the network changes, restart `make driver` and use the new QR. If the bundle opens but session checking fails, check `make docker-ps` and use **Retry**. Start through Make so the restricted login bridge is enabled. A phone on guest Wi-Fi may be blocked from connecting to the Mac. See [Expo's device guide](https://docs.expo.dev/get-started/start-developing/).

## Try two examples from Home

Open **Examples**. Expanding the panel makes no network request. Tap a button to run that lesson on the local Go server.

| Action | Request | What to look for |
| --- | --- | --- |
| **Find nearby drivers** | `GET /api/examples/nearby` | PostGIS returns D1 at 1,113 m and D2 at 3,340 m. The phone shows 1.11 km and 3.34 km. D3 is outside the 5 km radius. |
| **Run a claim race** | `POST /api/examples/claim` with `{}` | Go creates one sample job and races D1 and D2. Exactly one wins. Tap again to start a fresh round. The same driver can win twice. |

Follow one result from [Go and PostGIS](../server/src/examples/README.md) through the [native client](src/core/clients/http.ts), [provider](src/core/providers/examples.ts), [repository](src/core/repositories/examples.ts) and [panel](src/examples/Examples.tsx). The provider checks the response shape. The repository converts metres to kilometres and checks that only one driver won. The panel formats the result. [App](src/app/App.tsx) passes the panel to Home as a child, so Home has no dependency on the examples. HTTP 401 takes you back to sign-in.

## How much is actually shared?

Both platforms import **one implementation of all three auth operations** and the same form reducer. Five small source files cover the transport interface, models, provider, repository and reducer. No React, React Native or DOM dependency is required to run this logic. The control rendering and lifecycle handling differ.

| Responsibility | Shared source or platform difference |
| --- | --- |
| Model definitions | [User, Credentials, Failure, Session and Result](../shared/core/models/auth.ts) are handwritten. No generated or SDK imports. |
| Network interface | [HttpClient](../shared/core/clients/http.ts) is the function each platform supplies. |
| Provider | [Auth provider](../shared/core/providers/auth.ts) sends login, session and logout requests, decodes JSON and interprets HTTP statuses. |
| Repository | [Auth repository](../shared/core/repositories/auth.ts) trims email, preserves password whitespace and checks the role requested by each app. Go enforces access. |
| Login state | [Login reducer](../shared/features/auth/login.ts) handles edits, duplicate submissions, clearing passwords on rejection and retry eligibility. |
| Connection | [Browser](../dispatcher/src/core/clients/http.ts) uses relative URLs. [iPhone](src/core/clients/http.ts) gets the Mac address from Expo Go and includes cookies. |
| View | [Web form](../dispatcher/src/features/auth/LoginForm.tsx) uses HTML and CSS. [Native form](src/features/auth/LoginForm.tsx) uses TextInput, Pressable, password autofill and native focus handling. [SignIn](src/features/auth/SignIn.tsx) accounts for the keyboard and safe area. |
| Session lifetime | [Web App](../dispatcher/src/app/App.tsx) broadcasts logout across tabs. [Native App](src/app/App.tsx) rechecks the session after login and on return to the foreground. |
| Generated types | The generated OpenAPI types stay in the dispatcher. Native auth and example providers check responses directly. |

Compare the two composition roots in [web](../dispatcher/src/app/bootstrap.ts) and [mobile](src/app/bootstrap.ts). Each picks its own client and account role.

```ts
// Web
createAuthRepository(createAuthProvider(browserClient))

// Expo Go
createAuthRepository(createAuthProvider(nativeClient), 'Driver')
```

[Main](src/main.tsx) calls the factory once. App supplies the result through [Core context](src/core/context.ts). Each application has its own instances and session cookie. Sharing the code does not synchronize the devices.

## What happens when you press Sign in?

```mermaid
sequenceDiagram
    actor D as Driver
    participant M as Native form and App
    participant R as Shared repository
    participant P as Shared provider
    participant C as Native client
    participant B as Metro on the Mac
    participant G as Go and PostgreSQL
    D->>M: Tap Sign in
    M->>R: login(credentials)
    R->>P: Trim email and submit
    P->>C: Prepare login JSON
    C->>B: POST /api/auth/login
    B->>G: Forward to loopback
    G-->>B: Identity and session cookie, or rejection
    B-->>C: Scope cookie to /api
    C-->>P: HTTP response
    P-->>R: Validated identity or failure
    R-->>M: User or error
    alt Login accepted
        M->>G: Confirm session through the same chain
        G-->>M: Current user or missing session
        M-->>D: Home only on confirmed session
    else Rejected
        M-->>D: Retain email and clear password
    end
```

The [development bridge](dev/auth-bridge.cjs) sits inside the [Metro process](metro.config.js). It permits the three auth operations and the two example requests above. It forwards only the demo session cookie to the loopback Docker port. Scoping the cookie to `/api` covers both groups of requests while keeping it off bundle and asset requests. The custom header filters requests. Go verifies the session and role. The app has no release backend configured. The bundle command checks compilation only.

## Development choices · 26 December 2026

- **Selected** · Expo 58.1.5, React Native 0.88.2, React 19.3, strict TypeScript, React Compiler, Fast Refresh, Expo ESLint and Jest with React Native Testing Library. SDK 58 is the stable npm line compatible with App Store Expo Go. [Expo's SDK 59 beta announcement](https://expo.dev/changelog/sdk-59-beta) explains the transition. Recheck the supported SDK on a later upgrade.
- **Navigation** · A session gate renders one of two screens. There is no history stack that can navigate back to Home after logout. Revisit routing when there are independent destinations.
- **Community feedback** · [Expo developers discussing SDK 58](https://www.reddit.com/r/expo/comments/1xpw7ll/anyone_using_expo_sdk_58_in_production_on_ios/) reported different experiences across configurations. [Developers discussing Expo Go](https://www.reddit.com/r/expo/comments/1ynszr7/why_does_every_tutorial_assume_you_already_know/) highlighted the limits of its built-in modules. These are anecdotes. The installed SDK and local checks determine compatibility here.
- **Proposed later** · Use a development build on a physical iPhone to evaluate background GPS and battery use before implementing tracking. [Expo Location](https://docs.expo.dev/versions/latest/sdk/location/#background-location) requires a development build for iOS background tracking. No GPS capability is implied by this sign-in demo.

## Verification and agent review

[Gemini Carbon High through AGY](../../docs/plan/gemini/03-expo-agent-brief.md) supplied the native screens, artwork, theme, context and session gate. Codex integrated the shared package, network client, local bridge and tests. Review corrected the input ref type, Core import, package resolution and session checks. The [agent instructions](../AGENTS.md) cover contract changes.

| Command from root | What it checks |
| --- | --- |
| `make lint` | Schema drift, app and Core imports, native ESLint and TypeScript |
| `make test` | Go race tests, browser-side logic, native components, shared code and bridge restrictions |
| `make check` | Disposable database, real driver login, both examples and logout via the bridge, Chrome flows and WebSockets |
| `make bundle-driver` | Export the iOS JavaScript to `tmp/driver-ios` |
| `cd src/driver && npx expo-doctor` | Expo project and dependency compatibility |

**Test boundary** · [Native UI tests](test/auth.test.tsx) use controlled HTTP responses. The [bridge integration](../../test/auth/mobile.mjs) uses real Go and supplies the cookie explicitly. The physical phone steps above verify iOS cookie behavior, keyboard layout and network access. A physical iPhone run remains unverified. [React Native documents limitations with cookie authentication](https://reactnative.dev/docs/network#known-issues-with-fetch-and-cookie-based-authentication).
