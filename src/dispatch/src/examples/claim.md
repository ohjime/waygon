# Claim a ride · Two drivers, one winner

Open **API playground → Claim a ride** in the [local playground](http://127.0.0.1:8190/#/examples). Select **Run claim race** twice. Each click starts a fresh simulation. Both rounds can have the same winner. Check that each round has exactly one **Claimed** and one **Already taken**.

![A completed race shows exactly one successful claim.](figures/claim.png)

## Follow one click

The browser sends one authenticated `POST /api/examples/claim` with an empty JSON object `{}`. [Go](../../../server/src/examples/claim.go) creates one unassigned row in the scratch table and starts two competing updates. The diagram shows one possible outcome.

```mermaid
sequenceDiagram
    participant R as React
    participant G as Go
    participant P as PostgreSQL
    R->>G: POST /api/examples/claim
    G->>G: Check the signed-in session
    G->>P: Insert one unassigned sample ride
    P-->>G: New row ID
    par D1 attempts the claim
        G->>P: Set driver to D1 if unassigned
    and D2 attempts the claim
        G->>P: Set driver to D2 if unassigned
    end
    P-->>G: One update changes the row, the other changes none
    G->>P: Delete that row and return its driver
    P-->>G: D1
    G-->>R: D1 claimed, D2 already taken
```

Each attempt runs the same statement with a different driver ID in `$1` and the same row ID in `$2`.

```sql
UPDATE example_claims SET driver = $1
WHERE id = $2 AND driver IS NULL
RETURNING driver
```

The condition and the write happen together. After one update succeeds, the row no longer matches `driver IS NULL`. The second attempt gets no row. Go reads the winner as it removes that round’s scratch row. A missing result or database failure must never produce a winner on screen.

## Verify the result

Open **Network → Fetch/XHR → claim → Response**. One possible reply is

```json
{
  "winner": "D1",
  "attempts": [
    {"driver":"D1","claimed":true},
    {"driver":"D2","claimed":false}
  ]
}
```

[The provider](../core/providers/examples.ts) checks the JSON shape. [The repository](../core/repositories/examples.ts) verifies that two different drivers attempted the claim and that the sole successful attempt matches the winner. [ClaimDemo](DatabaseDemo.tsx) shows both outcomes. The [browser test](../../../../test/auth/browser.mjs) checks two rounds without assuming D1 or D2 will win.

Only the sample row changes. No ride is dispatched, and no driver receives a notification. If the request times out, starting another round creates a different row.

[Playground](README.md) · [Nearby drivers](nearby.md) · [Server examples](../../../server/src/examples/README.md)
