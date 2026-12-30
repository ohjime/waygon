# Waygon Driver · Google Maps handoff

**30 December 2026 · Original implementation plan.** Driver 0.4.4 implements the [native map](../src/driver/src/features/rides/map/NativeMap.tsx) and [assigned ride coordinates](../src/server/src/features/rides/places.go). The notes below describe the starting revision and acceptance criteria. Use the [Driver release instructions](../src/driver/README.md#publish-a-driver-update) for the current build requirements. A published APK and a successful phone test require separate verification.

## Start here

Use the existing checkout on `master`. It was clean at `e68f109` before this push. Inspect any intervening edits before pulling. Run Make from the repository root. Keep **all Android builds, signing and release work on master**.

```sh
cd ~/apps/open-wagon
git status --short --branch
git pull --ff-only origin main
git merge-base --is-ancestor 3b3c999 HEAD
git log -2 --oneline
```

Read [the source rules](../src/AGENTS.md) and [Driver release procedure](../src/driver/README.md#publish-a-driver-update). Preserve existing trips, tariffs, billing, provider switches and remote work. No data reset is needed. The owner requested a Git push and a server-side handoff. This revision has no deployment, Android version bump or published APK. Keep deployment separate until authorized. Obtain approval before installing software or changing credentials, access or Cloud settings.

## What the driver should see

Show one native Google map in the selected assigned ride. Use a driver marker for the most recent valid foreground location, plus **one** marker for the active target. Keep names, full selected addresses, notes and stop descriptions in the existing inline panels. Keep the map free of trip text overlays, polylines, route previews and turn instructions. Keep Google's logo and attribution visible around the drawer.

| State | Target |
| --- | --- |
| Scheduled, En route, Arrived | Pickup A, including while waiting for the rider |
| In progress | First unfinished intermediate stop, then drop-off B |
| Completed, canceled, withdrawn, signed out | Remove the active target and end the map-only location watch |

**Start route** should keep opening the official Google Maps directions URL for that same target. Preserve the place ID and readable address for linked stops and the existing coordinate or address fallback for other stops. Keep the separate navigation preference and [View pin action](../src/driver/src/core/clients/actions.ts). Driver should make zero Routes, autocomplete, geocoding or Place Details calls to show the map. Dispatch continues to request only distance and duration from Google Routes.

## Recommended implementation and cost

Use **`react-native-maps` 1.29.11 with `PROVIDER_GOOGLE`**, the [Expo SDK 58 recommendation](https://docs.expo.dev/versions/v58.0.0/sdk/map-view/) and the version previously used by Waygon. Driver currently uses Expo 58 and React Native 0.88.2. This is the best starting point for this app. No head-to-head device benchmark has been run.

| Option | Assessment |
| --- | --- |
| Full native Google MapView | Preferred for a moving driver. Use two standard native markers or small bundled images and update their coordinates in place. |
| Android [Lite Mode](https://developers.google.com/maps/documentation/android-sdk/lite) | Bitmap preview with limited interaction. Compare on a low-end phone only if profiling shows a problem. This is a rendering tradeoff, with no extra saving on the standard native SKU. |
| [expo-maps](https://docs.expo.dev/versions/v58.0.0/sdk/maps/) | Also native. Google on Android and Apple Maps on iOS. The latter cannot display the Google Places points. |
| WebView with Maps JavaScript | Avoids the existing native components and adds web rendering overhead. JavaScript map loads use Dynamic Maps even without a map ID. |

### Keep the cost predictable

- Use a restricted **API key** and **omit the map ID**. Those are different settings. Google's [SKU rules](https://developers.google.com/maps/billing-and-pricing/sku-details/maps) and [global price list](https://developers.google.com/maps/billing-and-pricing/pricing) currently give standard native Maps SDK loads unlimited no-charge usage. Even 60,000 such loads per month would be **US$0 for the base map**. [Billing and the Android SDK](https://developers.google.com/maps/documentation/android-sdk/usage-and-billing) still need to be enabled.
- Avoid `googleMapId`, demo IDs, cloud styling, advanced markers and Street View. [Map IDs](https://developers.google.com/maps/documentation/get-map-id) move native loads to Dynamic Maps. That SKU currently includes 10,000 monthly loads, then US$7 per 1,000 in its first paid tier. Usage pools across projects on the billing account per SKU. Dispatch web maps, Places and Routes have separate usage considerations.
- Android counts creation of the native map. Panning and zooming do not create more loads. Reopening a destroyed view can count again. Keep one map mounted through GPS, trip state, board refresh and drawer updates. Stable keys must survive coordinate and stage changes. Release the view on leaving the ride. Avoid a hidden map per row or a global map retaining a previous passenger.
- Leave tile management to the SDK. [Google's Android policies](https://developers.google.com/maps/documentation/android-sdk/policies) restrict prefetch and storage. Do not build a tile cache, store screenshots for reuse, or promise offline coverage. Preserve the existing 28-day Places coordinate expiry under [service terms §15](https://cloud.google.com/maps-platform/terms/maps-service-terms). No Google-derived point may be drawn on the offline grid or Apple Maps.

## Implementation order

1. **Resolve the native setup.** The SSH host has Node 24, Java 17, Android platform 37.0, build tools 37.0.0, the NDK, CMake and existing signing inputs. Neither maps dependency was present. The previous `~/.local/share/waygon/android/maps.key` path had no usable file. Cloud enablement and alternative key locations are unverified. Confirm Maps SDK for Android and a [key restricted](https://developers.google.com/maps/api-security-best-practices) to that API, package `com.openwagon.mobile` and the release signer SHA-1. Never reuse the browser, server or Firebase credentials. Keep key values out of Git, JS, logs and chat. An Android key in the native manifest is extractable, so enforce the restrictions in Cloud.
2. **Recover the useful pieces selectively.** The [0.4.1 revision](https://github.com/ohjime/waygon/tree/d7fc026/src/driver) has `dev/native-maps.cjs`, `test/maps.test.mjs`, `src/features/rides/map/NativeMap.tsx` and relevant sections of `app.config.js` and `bin/android.py`. Use `git show d7fc026:<path>`. Avoid restoring entire files, municipal assets or the old camera effect on every fix. Preserve the current sign-in, Firebase, WorkManager/Room and production build checks. [The APK verifier](../bin/android.py) currently rejects the native SDK and Maps key. Update its input digest, restricted file injection, manifest and bundle checks together. Retain signing and production-only checks.
3. **Deliver the selected coordinates.** The [Places cache](../src/server/src/features/rides/places.go) stores `ride_place_points` separately. [Driver work](../src/server/src/features/rides/driver.go) currently omits them. Add an optional, distinct field on assigned [MyRide](../src/server/src/features/rides/rides.go), for example `googlePlacePoints` with `placeId`, `latitude`, `longitude` and `fetchedAt`. Batch by authorized ride IDs in the current transaction. Match both ride and linked place ID, enforce the existing 672-hour limit and never expose points on available jobs. Preserve the original timestamp across copies. Leave permanent booking points, zones and pricing untouched. Run `make generate` then `make check-generated` and review all three outputs.
4. **Use the current target.** Validate the optional field in the [Driver provider](../src/driver/src/core/providers/rides.ts). Keep [nextStop](../src/driver/src/core/models/rides.ts) as the single stage selector. Resolve the active station's place ID against that ride's unexpired points. Keep the Google marker input distinct from `previewPoint`, which feeds the offline grid. Drop expired or superseded points even while the drawer is open. Keep cached Google positions out of device storage, progress queues, logs, navigation overrides and edits. For missing positions show the address and existing Google actions. Never substitute another location or an approximate import hint for a linked place.
5. **Reuse GPS and render efficiently.** Update the `onMap` condition in [Rides](../src/driver/src/features/rides/Rides.tsx), currently gated on `previewPoint`. Reuse the [foreground watch](../src/driver/src/features/rides/map/usePosition.ts). Disable the SDK's own location layer and toolbar. Preserve separate consent for sharing with Dispatch. If GPS is unavailable, show just the target and leave navigation usable. In [TripMap](../src/driver/src/features/rides/map/TripMap.tsx), wait for layout and map readiness before [fitting the points](https://github.com/react-native-maps/react-native-maps/blob/v1.29.11/docs/mapview.md). Fit initially, on target change or recenter. Avoid refitting on every fix. Respect manual panning, drawer padding and overlapping points. Prefer [image markers](https://github.com/react-native-maps/react-native-maps/blob/v1.29.11/docs/marker.md) over custom React views that redraw continuously.

## Acceptance and release

- Reproduce Southgate to Northgate, the copy and reverse direction with **fictional fixtures**. Previously, the server had both Google coordinates but sent neither in Driver work. The previous Northgate preview was a municipal match. The new embedded map must use the actual selected positions. Do not advance existing reservations.
- Extend [server coverage](../src/server/test/reservation_edit_test.go), [import isolation](../src/server/test/import_review_test.go) and [Driver tests](../src/driver/test/board.test.tsx). Include out-of-order rows, expiry, stop edits, multiple stops, account and assignment changes, offline return, GPS denial and canceled rides. Verify the exact outbound Google destination and preservation of the labels. No driver fix may be published without sharing consent.
- Measure time to first visible map, dropped frames, memory after repeated opens, native mount count and Google SKU usage on an authorized release device. Expect one view for an uninterrupted trip screen and no remount on state or GPS updates. Check the native APK for a stray map ID. Verify attribution and cold start after an in-place upgrade. Expo Go cannot establish release-key validity.
- Baseline checks passed for Go race tests, 50 Dispatch tests, 95 default Driver tests, 7 Node tests and 61 targeted Android-preset tests. The full Android Jest preset has two known baseline issues in sign-in and reminder mocks. No physical-phone verification of the proposed implementation has occurred.
- Latest published version at handoff was **0.4.3, build 7**. Recheck tags. If still current, use **0.4.4, build 8** in [app.json](../src/driver/app.json). On `master` run the repository checks, `make driver-apk` and `make driver-verify`. Coordinate matching server deployment before `make driver-publish`. Verify the downloaded APK checksum and release tag. Do not build on the Mac or install on a phone without separate permission.
