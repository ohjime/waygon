# Waygon sign-in and logout

[Dispatch](https://dispatch.waygon.dev/) · [Run locally](../../../README.md) · [Decisions](tech-decisions.md) · [Sign-in preview](figures/dispatch-sign-in.png)

A Dispatcher Admin chooses **Sign in**, authenticates on the Waygon Keycloak page and lands on the [Rides board](../../../src/dispatch/src/features/rides/README.md). Reloading restores the session. **Log out** returns the open tabs to sign-in.

## Follow the browser

```mermaid
sequenceDiagram
    actor D as Dispatcher Admin
    participant W as Dispatch
    participant G as Go
    participant K as Keycloak
    participant P as PostgreSQL
    W->>G: GET /api/auth/session
    G-->>W: 401 if signed out
    D->>W: Sign in
    W->>G: GET /auth/login
    G-->>W: Short-lived state cookie and redirect
    W->>K: Authorize with S256 PKCE
    K-->>W: Redirect to /auth/callback with code and state
    W->>G: Return code and state
    G->>K: Exchange code with verifier
    G->>G: Verify ID token, nonce, client and role
    G->>P: Store session digest and encrypted grant
    G-->>W: Host-only session cookie and redirect
    W->>G: Confirm Dispatcher Admin
    W->>G: Search for rides and open the event stream
    W-->>D: Show the current board
    D->>W: Log out
    W->>G: POST /api/auth/logout
    G->>P: Revoke application session
    G->>K: End SSO with signed ID token hint
    G-->>W: Clear cookie and confirm result
```

[Login](../../../src/server/src/features/auth/login.go) binds the callback to the browser that started it. [Sessions](../../../src/server/src/features/auth/session.go) expire after at most eight hours. Go refreshes on demand and checks the role again. A Driver-only identity receives no Dispatch session. The [web app](../../../src/dispatch/src/app/App.tsx) retries a failed logout and distinguishes it from a revoked local session with uncertain provider logout.

## Driver

The [Driver app](../../../src/driver/README.md) uses the same realm with a separate client. [Device authorization](../../../src/server/src/features/auth/device.go) lets Expo Go open the browser without a custom scheme. The phone checks the API session after approval. Neither application stores Keycloak tokens in JavaScript. See [Expo authentication guidance](https://docs.expo.dev/guides/authentication/) and [Keycloak endpoints](https://www.keycloak.org/securing-apps/oidc-layers).

## Evidence

**Observed (C), local Waygon** · The [Chrome check](../../../test/auth/browser.mjs) verifies a reload, re-entry with the existing Keycloak session, denied Driver access, logout failure and retry, two-tab sign-out and both booking and reservation drawers. The [device check](../../../test/auth/mobile.mjs) uses independent browser and native HTTP cookies. [Go tests](../../../src/server/test/auth_http_test.go) cover invalid identity claims, expiration, refresh and persistence across a server restart.

**Unknown (U)** · The current Driver ride workflow still needs a physical iPhone observation. Earlier phone results apply to the previous app version.
