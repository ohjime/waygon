# Find nearby drivers and claim one ride

Sign in to the [local playground](http://127.0.0.1:8190/#/examples), expand **API playground** and open the browser's Network panel. These two lessons use synthetic drivers and a scratch table. They run independently. The pickup and driver positions are fixed, and no request goes to EverTransit.

[App](../app/routes.go) checks the session before a request reaches [the example routes](http.go). Without a valid session both endpoints return HTTP 401. [React](../../../dispatch/src/examples/DatabaseDemo.tsx) displays the results. You can check each response in Network without copying any session headers.

## Lesson 1 · Which drivers are within 5 km?

Choose **Nearby drivers** and click **Find nearby drivers**. Look for `GET /api/examples/nearby`. Expect HTTP 200 and this body.

```json
{"drivers":[{"id":"D1","meters":1113},{"id":"D2","meters":3340}]}
```

Start with D3. Why does a query with three drivers return only two?

| Point | Longitude | Latitude | Distance from pickup, rounded | Within 5,000 m? |
| --- | ---: | ---: | ---: | --- |
| Pickup | 0° | 0° | 0 m | — |
| D1 | 0.01° | 0° | 1,113 m | Yes |
| D2 | 0.03° | 0° | 3,340 m | Yes |
| D3 | 0.05° | 0° | 5,566 m | No |

[Read the query in nearby.go](nearby.go) in three steps.

1. **Create the points.** The two `WITH` clauses give the pickup and the three drivers names for this query only. `POINT(0.01 0)` means longitude first, then latitude. Casting each point to PostGIS `geography` lets us use metres for distance.
2. **Filter the drivers.** [ST_DWithin](https://postgis.net/docs/ST_DWithin.html) tests the distance from each point to the pickup against 5,000 metres. D3 lies beyond that radius. The filter uses the full distance before the display value is rounded.
3. **Prepare the result.** [ST_Distance](https://postgis.net/docs/ST_Distance.html) measures the surface distance. PostgreSQL rounds to whole metres and sorts by that number, breaking ties by driver ID. Go reads each result row into a `NearbyDriver` and returns the list.

**Proposed dispatch use.** Use this radius to narrow a candidate list. A close driver might be across a river or lack the right vehicle. Fleet eligibility, accessibility and road travel time would still need separate checks.

## Lesson 2 · What if two drivers claim one ride?

Choose **Claim a ride** and click **Run claim race**. The browser sends one `POST /api/examples/claim` with the JSON body `{}`. Go creates a fresh sample job, then starts two attempts. One possible HTTP 200 response is shown below.

```json
{
  "winner": "D2",
  "attempts": [
    {"driver": "D1", "claimed": false},
    {"driver": "D2", "claimed": true}
  ]
}
```

The attempts always appear in driver ID order. Either driver can win, including the same driver in consecutive runs. Each click uses a new job ID, so two tabs can run separate races.

[Read the race in claim.go](claim.go). Both attempts run the same statement. Go binds the driver's ID to `$1` and the job's ID to `$2`.

```sql
UPDATE example_claims SET driver = $1
WHERE id = $2 AND driver IS NULL
RETURNING driver
```

The important condition is `driver IS NULL`. A new job has no driver. The first successful update fills that field. If the other update reaches the row while it is locked, PostgreSQL waits. At PostgreSQL's default [Read Committed isolation](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED), it checks the condition again after the first update commits. The row now has a driver, so the second update returns zero rows. The same condition protects the job if the second attempt starts later.

```mermaid
sequenceDiagram
    participant B as Dispatcher browser
    participant G as Go
    participant P as PostgreSQL
    B->>G: POST /api/examples/claim
    G->>P: Insert one unclaimed job
    P-->>G: New job ID
    par D1 tries to claim
        G->>P: Update only if still unclaimed
        P-->>G: No matching row in this run
    and D2 tries to claim
        G->>P: Update only if still unclaimed
        P-->>G: D2 in this run
    end
    G->>P: Delete this sample row and return its driver
    P-->>G: D2
    G-->>B: Winner and both outcomes
```

Go treats `sql.ErrNoRows` from a claim as a lost race. A database failure produces an error. After both attempts finish, `DELETE ... RETURNING driver` reads the saved winner as it removes this run's row. The handler checks that exactly one attempt succeeded and that the winner agrees with PostgreSQL.

The race has a three-second deadline. Cleanup gets another two seconds even if the browser disconnects. If the process stops partway through, the next call to `Prepare` clears abandoned sample rows older than one minute.

**Proposed dispatch use.** A real job would have a persistent ID. Each authenticated driver would submit a separate claim. Keep the winning assignment and its audit record. Deleting the row belongs only to this demonstration.

## How to check the result

From the [repository root](../../../../README.md), use `make test-server` for [the Go integration test](../../test/examples_test.go). It checks the signed-out paths, compares the live schema with [the generated OpenAPI document](../../openapi.json), verifies the two distances and runs six independent claim races. Every race must return one winner and leave no scratch rows after the batch finishes. The test does not require the winners to alternate.

For the other lessons see [the greeting handlers](http.go), [the WebSocket echo](socket.go) and [the dispatcher walkthrough](../../../dispatch/src/examples/README.md). HTTP request and response types come from Huma. The WebSocket carries plain text frames.
