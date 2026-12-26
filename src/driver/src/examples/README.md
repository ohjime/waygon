# Two lessons on the Driver phone

In [Waygon Driver](../../README.md) choose **Mock** for offline fixtures or **Local** for the Go examples. On Home, expand **Examples**. No location permission is required. The steps below follow Local. Production hides these controls.

## 1. Find nearby drivers

Tap **Find nearby drivers**. D1 should read **1.11 km**, followed by D2 at **3.34 km**.

1. [Examples.tsx](Examples.tsx) disables the buttons while a request is pending.
2. [The provider](../core/providers/examples.ts) sends `GET /api/examples/nearby` through the [native client](../core/clients/http.ts). The [development bridge](../../dev/auth-bridge.cjs) forwards only allowlisted requests and the session cookie.
3. The [PostGIS query](../../../server/src/examples/nearby.go) checks the 5,000 metre radius. D3 is farther away, so it never reaches the phone.
4. The provider checks that each ID is a string and each distance is a valid number. [The repository](../core/repositories/examples.ts) divides metres by 1,000. The view rounds the result to two decimal places.

Compare D1 on the [web dispatcher](../../../dispatch/src/examples/nearby.md). The web app displays 1,113 m. That difference is presentation. Both clients read the same response.

## 2. Run a claim race

Tap **Run a claim race**. The phone sends a single `POST /api/examples/claim` containing `{}`. Go creates one scratch job and starts two competing database updates. [Read the SQL](../../../server/src/examples/claim.go). D1 and D2 are fictional competitors. Your signed-in account starts the demonstration and does not own the sample job.

The repository checks that the returned winner agrees with the two attempts. The screen names the winner and the driver who missed it. Tap again. Both runs may produce the same winner. The invariant is exactly one winner **per run**. Starting another run on the web creates a separate sample job.

## Follow an error

If the session expires, Go returns 401. The provider reports that the session expired and [App](../app/App.tsx) returns to sign-in. A network or database failure should let you retry. A temporarily unavailable database says nothing about who won a race. The [component tests](../../test/auth.test.tsx) and [bridge test](../../../../test/auth/mobile.mjs) exercise these boundaries with synthetic data.

[Database walkthrough](../../../server/src/examples/README.md) · [Web examples](../../../dispatch/src/examples/README.md)
