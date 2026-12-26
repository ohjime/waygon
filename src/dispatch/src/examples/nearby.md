# Nearby drivers · A 5 km PostGIS query

Sign in to the [local playground](http://127.0.0.1:8190/#/examples) and open **API playground → Nearby drivers**. Select **Find nearby drivers**. The bars show how far each result is from the pickup, using 5 km as the full scale.

![The dispatcher shows D1 and D2 within the 5 km radius.](figures/nearby.png)

| Sample driver | Distance | In the results? |
| --- | ---: | --- |
| D1 | 1,113 m | Yes |
| D2 | 3,340 m | Yes |
| D3 | Over 5,000 m | No |

## Follow one click

```mermaid
sequenceDiagram
    actor D as Dispatcher
    participant R as React
    participant G as Go
    participant P as PostGIS
    D->>R: Find nearby drivers
    R->>G: GET /api/examples/nearby
    G->>G: Check the signed-in session
    G->>P: Filter the three synthetic positions within 5000 m
    P-->>G: D1 and D2, nearest first
    G-->>R: Driver IDs and distances in metres
    R-->>D: Two rows on a 5 km scale
```

[NearbyDemo](DatabaseDemo.tsx) calls [the repository](../core/repositories/examples.ts). The [provider](../core/providers/examples.ts) uses the [typed client](../core/clients/examples.ts) to send the GET request and checks the JSON fields. [Go](../../../server/src/examples/nearby.go) supplies the pickup and three sample coordinates inside a single query. No device location or real driver record is involved.

The key part of the query is

```sql
SELECT id, round(ST_Distance(position, origin))::int AS meters
FROM drivers CROSS JOIN pickup
WHERE ST_DWithin(position, origin, 5000)
ORDER BY meters, id
```

PostGIS uses the geography coordinates to test the radius before rounding distances for display. D3 never appears in the response. The database discards all four sample positions at the end of the query.

## Verify the result

Open **Network → Fetch/XHR → nearby → Response**. Compare the two IDs and distances with the list on screen.

```json
{"drivers":[{"id":"D1","meters":1113},{"id":"D2","meters":3340}]}
```

The [browser test](../../../../test/auth/browser.mjs) first simulates an unavailable service, then retries the real search. A failed request shows an error and clears the previous results. A retry repeats the same read.

[Playground](README.md) · [Claim a ride](claim.md) · [Server examples](../../../server/src/examples/README.md)
