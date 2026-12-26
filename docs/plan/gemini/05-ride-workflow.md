# Waygon · One ride from booking to External close

[Run locally](../../../README.md#try-a-ride) · [Sign-in](02-dispatch-authentication.md) · [Phone handoff](03-expo-agent-brief.md) · [Decisions](tech-decisions.md)

**Outcome** · Given a signed-in Dispatcher Admin and an online driver, when Dispatch books a guest trip for that driver, the driver can load it, record each step and close External billing. Dispatch can see the change and the app receipt. With an open job, exactly one driver can claim it. If the phone loses signal after loading the ride, the saved times survive until the same driver reconnects.

**Scope** · This describes the working checkout. Release to a live server is a separate action. Use synthetic records for review.

## What the investigation established

| Evidence | Implication for Waygon |
| --- | --- |
| **Observed (C)** · The approved reference shows a dense table, a booking drawer and reservation controls. The prior investigation recorded a status selection that could take effect immediately. | Keep the three views. Make a cancellation a separate, explicitly confirmed action with a delivery explanation. |
| **Inferred (I)** · The reviewed client behavior suggests availability, ride state and payment state can change at different times. | Model and test assignment, progress and billing separately. |
| **Unknown (U)** · Live vendor persistence, internal locking, paging and notification guarantees were not established. The current Chrome visit reached sign-in. | Use Waygon's own acceptance checks. No vendor records, credentials or payment paths are needed. |

**Decided for Waygon** · One full-access web role, direct assignment and open claims, guest booking by phone, separate applications and generated contracts. A registered rider cannot acquire old guest trips by matching a phone number. Timed offers, automatic dispatch, affiliates and a separate manager role are outside this workflow. Firebase is deferred.

## Where the code runs

```mermaid
flowchart LR
    D[Dispatcher Admin] --> W[Dispatch in Chrome]
    A[Driver] --> M[Expo Go]
    W -->|Same-origin JSON| G[Go application]
    M -->|JSON via local bridge or HTTPS API| G
    G -->|Refetch signal over SSE| W
    G -->|Verify identity and renew grant| K[Keycloak]
    G -->|Session and ride transactions| P[(Application database)]
    K --> I[(Identity database)]
```

[Go App](../../../src/server/src/app/api.go) connects Auth and Rides. Auth supplies a verified subject and role. Rides checks the current assignment and owns every ride write. Core opens the database pool. The [release step](../../../src/server/src/app/start.go) runs each feature's setup before serving requests. One process publishes in-memory notifications after commits. PostgreSQL remains authoritative across process restarts.

In [Dispatch](../../../src/dispatch/src/app/bootstrap.ts) and [Driver](../../../src/driver/src/app/bootstrap.ts), App assembles feature screens and their own Core dependencies. A feature calls its repository. The repository presents app models, the provider handles the generated wire contract and clients perform network or device operations. Features never import each other. The two clients share no runtime code. Go produces [OpenAPI](../../../src/server/openapi.json) and `make generate` writes separate [web](../../../src/dispatch/src/core/generated/examples.d.ts) and [mobile](../../../src/driver/src/core/generated/api.d.ts) declarations.

## Follow a booking

```mermaid
sequenceDiagram
    actor Admin as Dispatcher Admin
    participant W as Dispatch
    participant G as Go
    participant P as PostgreSQL
    participant D as Driver
    D->>G: Read work, then go online
    G->>P: Create or update roster and presence version
    Admin->>W: Book a guest without email
    W->>G: POST /api/dispatch/rides with retry key
    G->>P: Save ride and event in one transaction
    alt Driver selected
        G->>P: Record assignment notice in the same transaction
    else Open job
        Note over G,P: Driver is empty until a claim wins
    end
    P-->>G: Commit
    G-->>W: Reservation ID and version
    G-->>W: Server-sent refresh signal
    W->>G: Refetch board and open ride
    D->>G: GET /api/driver/work
    alt Direct assignment
        G-->>D: Assigned ride and notice
        D->>G: Acknowledge loaded notice on next heartbeat
        G->>P: Save this driver’s receipt
    else Open job
        G-->>D: Pickup, time, service and passenger count
        D->>G: Claim with current version
        G->>P: Check version and claim if open
        G-->>D: New revision or 409 if the job changed
        D->>G: Read current work again
    end
```

For example, the left drawer can send the following fictional booking to `POST /api/dispatch/rides`. The server interprets `pickupLocal` in Edmonton. Omitting `driverId` leaves the job open. Choosing an existing roster ID includes the assignment in the first write.

```json
{
  "requestId": "synthetic-booking-001",
  "booking": {
    "guest": { "firstName": "Passenger", "lastName": "P1", "phone": "555-0100" },
    "pickupLocal": "2027-01-04T10:30",
    "pickup": "Sample Station",
    "destination": "Example Centre",
    "passengers": 1,
    "service": "Accessible Van",
    "payment": "External"
  }
}
```

An example result is `{"id":"RES-OW1001","version":1}`. The actual ID comes from PostgreSQL. [The board](../../../src/dispatch/src/features/rides/RideTable.tsx) derives **Unassigned** or **Assigned** from a scheduled ride. The assigned driver receives contact details, destination, customer notes and driver notes. Internal notes, external identifiers and rates remain in Dispatch.

## Timing and recovery

**Proposed defaults implemented for review** · The intervals below trade freshness for fewer requests on one small host. They are configurable in the referenced code. They are not measured service guarantees.

| Trigger | Behavior |
| --- | --- |
| A write commits | [Go](../../../src/server/src/features/rides/stream.go) sends a refresh signal without passenger data. [Dispatch](../../../src/dispatch/src/features/rides/useBoard.ts) coalesces bursts, refreshes on reconnection and checks every 20 seconds while visible. |
| The driver has the app open | [Driver](../../../src/driver/src/features/rides/Rides.tsx) refreshes every 12 seconds, on return and on demand. No operating-system push is sent. |
| A notice remains unacknowledged | A clock appears on the row. After 30 seconds the next board read includes the overdue count. The latest delivery to the current assignee drives the warning. Older notices remain in the history. |
| The phone stops sending heartbeats | After 45 seconds [Go](../../../src/server/src/features/rides/driver.go) treats the driver as offline. Dispatch sees this on its next read. A ride command can resume after the same account restores presence. A permission denial clears private work from the phone immediately. Location is optional. Offline drivers and fixes older than two minutes have no visible coordinates. |
| The operator edits an old version | Go refuses the change. Dispatch retains the draft until the operator chooses to reload or discard it. A failed response offers a retry of the same operation and key. |

```mermaid
sequenceDiagram
    participant D as Driver
    participant Q as Device queue
    participant G as Go
    participant P as PostgreSQL
    participant W as Dispatch
    D->>Q: Save each step with time and key
    Note over D,Q: Queue omits passenger, route and GPS data
    D->>G: Reconnect and confirm the signed-in roster ID
    D->>G: Send en route with the previous version
    G->>P: Commit one version and one event
    G--xD: Response lost
    D->>G: Repeat the original request
    G-->>D: Original saved revision
    D->>Q: Remove just the confirmed key
    D->>G: Send arrived with the next version
    G->>P: Check owner, order and time
    G-->>W: Refresh
    D->>G: Start trip, then complete trip
    G->>P: Keep billing open after completion
    D->>G: Confirm External close while connected
    G->>P: Close billing exactly once
```

The [queue](../../../src/driver/src/core/repositories/progress.ts) saves a command before presenting it as recorded. A slow request leaves local steps usable. The [server](../../../src/server/src/features/rides/commands.go) checks the authenticated actor and request ID against the original payload and records each result in [ride events](../../../src/server/src/features/rides/schema.sql). A lost reply can be retried. A new command needs the current version. The [progress rules](../../../src/server/src/features/rides/progress.go) require ordered device times and store the server receipt time separately.

When a dispatcher cancels or reassigns a ride before queued events arrive, the server refuses stale or unauthorized progress. The phone keeps those steps for explicit review and allows other rides to sync. A changed account cannot inherit them. Cancellation is available before the passenger trip starts and changes billing to void. Completed rides close separately. An External close records a handoff, a cash close records driver confirmation, and an Invoice close posts a ledger entry. Hosted card payment has its own authorization and processor checks.

## Verification and remaining work

- [Go tests](../../../src/server/test/rides_test.go) exercise claim races, competing cancellations, receipt ownership, retries, clock checks, privacy, migration and the stream across server timeouts.
- [Chrome and Driver integration](../../../test/auth/rides.mjs) uses real Keycloak, Go and PostgreSQL in an isolated local project. The Driver core runs with a separate cookie jar, simulated storage and a synthetic location. The [shift tests](../../../src/driver/test/shift.test.ts) exercise restarts and interrupted uploads. The [mobile UI tests](../../../src/driver/test/rides.test.tsx) cover account switching and permission denial.
- **Observed (C), local Waygon** · In one [timed Chrome check](../../../test/README.md), Dispatch flagged a missing app receipt after 31 seconds and the driver as offline after 51 seconds. No intervening write or manual reload was needed. The reconnect restored availability. The next receipt cleared the warning. Actual display times depend on the board refresh interval.
- Check a signed [Android build](../../../src/driver/README.md) on a physical phone separately from [Expo Go](03-expo-agent-brief.md). Firebase can prompt the native app to refresh. Push acceptance, an app receipt and a driver reading a message are distinct events.
- When enabled, Google Maps supplies the fleet view and Google Places supplies inline suggestions in the two ride drawers. Staff can preview driving directions after selecting the stops. The local Edmonton street index and manual entry remain available. Price calculations use the booked service terms, discounts and adjustments. Provider activation is independent of saving the trip. The server queues authorized communications and checks hosted payment events separately.
- Before operational use, confirm roster size and active workload, backup and restore, data retention and the [release plan](../../../docker/README.md). Driver currently fetches the active work set in one response. Dispatch retrieves pages of 40. A second Go instance would require cross-process invalidations.
