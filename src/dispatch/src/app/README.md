# Connecting Dispatch

[App](App.tsx) coordinates screens. [Bootstrap](bootstrap.ts) creates the app's repositories once. A feature can call App through a callback without importing App or another feature.

## Follow Log out

1. [Rides](../features/rides/Rides.tsx) disables **Log out** while the request runs.
2. App calls the [authentication repository](../core/repositories/auth.ts). Its [provider](../core/providers/auth.ts) asks the browser to post to `/api/auth/logout` with the session cookie.
3. [Go](../../../server/src/features/auth/session.go) deletes the session, expires the cookie and asks Keycloak to end single sign-on.
4. App removes the signed-in view and notifies other tabs. A failed connection leaves a retry button. If only the local logout succeeded, the sign-in view warns about the remaining browser session.

App also rechecks the session on return to the tab and once a minute while it is visible. The [local playground](../examples/README.md) receives its examples through context and its logout callback through [Home](../features/home/Home.tsx). Production opens Rides directly.
