# Trip estimates and Driver pins

**Local change, December 30, 2026.** Google Routes is the only automatic provider of driving distance and duration in this revision. No trip reset, schema cleanup or backfill is required. The running server and installed phones keep their previous behavior until updated.

## Why the same trip showed two estimates

The earlier Southgate to Northgate example showed **14.79 km / about 31 min** in New Booking and **13.99 km / about 21 min** on reopening. These are the reported values. This review did not rerun that trip against Google.

Before this change, three paths used the City of Edmonton index.

| Former path | Input and effect | Current behavior |
| --- | --- | --- |
| Reservation plan in `rides/drive.go` | On save, missing measurements could trigger a separate calculation over street centre lines using travel direction and speed assumptions. It used the booking points, Places cache or a civic match. It supplied the saved display and Driver fallback, independently of the agreed price. | Removed. The server ignores the old plan even when the columns still contain values. |
| Optional Dispatch provider | Selecting local maps enabled street search and a local routing endpoint. The resulting distance and duration could be saved as ordinary booking fields and used for pricing. Google failures did not select that provider automatically. | Removed from settings, clients and server. The typed route estimate only accepts `source=google`. |
| Driver address matching | The server searched parcel addresses, landmarks and commercial addresses for a display pin. It used the same index as routing but a different lookup. A match at Northgate never established that the exact entrance was found. Driver also carried a separate street drawing. | Removed the matcher, preview list and bundled drawing. The app no longer guesses a position from a name. |

## When measurements appear

| Action | Result |
| --- | --- |
| Create a trip or change the itinerary | [Dispatch](../src/dispatch/src/features/rides/useTripRoute.ts) requests a driving estimate if measurements are missing and pickup, destination and each ordered stop have a point or place ID. [Google Routes](../src/dispatch/src/core/clients/google.ts) returns metres and duration. Minutes round up. The estimate excludes traffic. No route geometry is requested. |
| Open a saved trip | Dispatch shows pins and any measurements recorded in the booking. Opening alone does not call Compute Routes. The Google map can still load. Missing or expired points and abbreviated legacy labels may require Place Details. |
| Request an estimate or quote | **Estimate distance and duration** requests a fresh estimate on a linked trip with missing values. **Get Quote** or a fare-relevant change can also request one. With both recorded values present, neither needs Routes. Reading an estimate does not change a saved price. |
| Copy or return | Both start with empty measurement fields and request their own estimate when linked. A known outbound duration can still inform the suggested return time. The original stays intact. |
| Google fails, is disabled, or a stop is missing | No alternative router runs. Retry or link the stop. Flat fares can proceed. Dispatch can save an unresolved metered fare for review. Driver cannot close it until it is priced. |
| Inspect the trip in Driver | Driver shows recorded values when present. It receives zero for each missing value and reports when neither is saved. It does not request Google Routes. |

The [server](../src/server/src/features/rides/booking.go) uses the estimate only for missing fare inputs. Rate formulas, zone rules, driver earnings and recorded charges are unchanged. The estimate is supplied by the authenticated client. Checking the source does not independently authenticate the origin of a submitted number.

### Records and imports

- Explicit `booking.distanceMeters` and `booking.durationMinutes` take precedence separately. A previously stored number has no reliable provenance tag. Older local results saved in these ordinary fields can still appear. The normal New Booking form has no manual distance or duration boxes.
- [Bulk uploads](../src/dispatch/src/features/uploads/parse.ts) can provide kilometres and minutes. The [legacy importer](../src/server/src/app/tripimport/csv.go) reads `ride_kilometers` and `ride_duration_minutes`. Neither computes a route. Existing import and metered-input validation still applies.
- Ordinary itinerary edits clear stale measurements. Undo restores the saved inputs. Fixed historical import records keep their original measurements. The retired `rides.planned_meters` and `rides.planned_minutes` columns, if present, are left untouched. New databases do not create them.
- GPS samples, odometer readings, elapsed time, wait time, postal zones, eligibility radii and the grid projection never calculate an estimated drive. Existing distance-limit checks can report a missing distance where no measurement is recorded.

## Pin sources and limitations

[Driver](../src/driver/src/core/models/rides.ts) keeps the pickup through Arrived and switches to the next stop or drop-off on Start trip. Readable labels and notes stay in the trip details. Since 0.4.4 the [Android map](../src/driver/src/features/rides/map/NativeMap.tsx) uses the selected point for the current place ID and the optional foreground phone position. The offline grid still accepts only independent points. Driver draws no route line.

For a Google-linked stop, **View pin in Google Maps** opens the chosen place by label and place ID. **Start route** opens Google directions for the current stop. Only that selected stop is handed off. The [official Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) can open the browser when the native app is unavailable. Both actions remain available when a linked point expires.

One separate [import hint](../src/server/src/features/rides/import_pins.go) remains. A missing, unlinked imported drop-off may use a matching imported pickup for the same customer and exact address. Multiple candidates must agree within 75 metres at least 75% of the time. This is marked approximate. A Google preview or read-only quote can use it. It cannot set a booking point, saved price, zone or navigation destination.

[Google’s service terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) §§1, 15 and 20 distinguish place IDs, temporary coordinates and other content. The separate [Dispatch Places cache](../src/server/src/features/rides/places.go) keeps coordinates for 28 days and preserves their original age on copies. Driver does not receive those coordinates for its offline grid. The standard [caching restriction](https://cloud.google.com/maps-platform/terms) §3.2.3(b) and the Routes exception do not provide general permission to save route kilometres and minutes. Waygon retains the fare and rate terms. The existing selected-label behavior is unchanged. Google’s [street address exception](https://developers.google.com/maps/documentation/places/web-service/policies#autocomplete_for_end_user_addresses) is transaction-specific and does not grant blanket retention of business listings.

## Dependency and API audit

- No active City of Edmonton data loader, street graph, venue directory, municipal route service or bundled street layer remains. The downloader, build target, release fetch and packaging were removed. Existing server files may remain in the read-only map directory. No production files were inspected or deleted for this change.
- [Postal boundaries](../bin/postal.py) from Statistics Canada and the U.S. Census still support [pricing zones](../src/server/src/features/pricing/zones.go) via `WAYGON_POSTAL_FILE`. These files and operator-defined shapes supply neither road routing nor Driver pins. Edmonton time, initial map centre and example addresses are independent of the municipal datasets.
- Removed `/api/dispatch/places`, `/api/dispatch/streets` and `/api/dispatch/route`. The Google Maps configuration endpoint remains. Settings no longer offer `useLocalMaps`. Create and update reject local route estimates. Reservation details omit `plannedDrive`. Reservation details and Driver work replace `localPins` with an optional `importedDestinationHint`. [OpenAPI](../src/server/openapi.json) and both client contracts were regenerated. Older clients should refresh or update with the matching release.

## Verification

| Check | Evidence |
| --- | --- |
| Passed · server | Go race suite on disposable PostgreSQL/PostGIS, vet and build. [Upgrade test](../src/server/test/planned_drive_test.go) seeded 13,992 m and 21 min. Both APIs ignored the plan and edits preserved the old columns. [Fare tests](../src/server/test/estimate_test.go) covered pricing, partial inputs, recovery and rejection of local estimates. |
| Passed · Dispatch | Generated contract check, lint, 50 tests and production build. [Browser tests](../test/auth/maps.mjs) used simulated Google responses, including failure and retry, a stale local setting, ordered stops, fresh and expired pins, zero route calls on reopening, a recorded 4.10 km / 9 min quote and a fresh estimate for its copy. Mobile touch selection and desktop and phone-width fleet, profile and zone views passed. |
| Passed · Driver | 95 tests under the configured iOS Jest preset, 7 Node tests and 61 Android-preset ride, board and shift tests. [Driver tests](../src/driver/test/board.test.tsx) used fictional trips in both directions, checked labels, preview pins, stage changes and outgoing Google URLs. Even a mixed response containing a Google ID and older coordinates kept the linked pin off the offline grid. Both Expo bundles exported. The server binary, Dispatch assets and Driver bundles passed a scan for retired runtime references. |
| Passed · configuration | Both local and production Compose files rendered offline with placeholder input and only the independent postal file configured. No containers were started. |
| Failed · extra full Android Jest preset | The sign-in mock lacks Expo’s `requireNativeModule`. A reminder switch test assumes the iOS property. Both failures reproduced on unchanged revision `e68f109`. No device result is inferred from them. |
| Unverified | No live Google, phone, emulator, signed APK, production rollout or complete Docker/Keycloak run. Browser checks used an isolated local test session. No software was installed and no existing trip or database was reset. |
