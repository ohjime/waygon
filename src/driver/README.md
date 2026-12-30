# Waygon Driver

## Install on Android

Download [waygon-driver.apk](https://github.com/ohjime/waygon/releases/latest/download/waygon-driver.apk) from [GitHub Releases](https://github.com/ohjime/waygon/releases). The ARM64 release contacts the production API directly and works away from the development computer. It uses a real Waygon Driver account. Open the APK on the phone, install it, tap **Sign in** and approve the request in the Waygon sign-in window. Sign out when changing drivers. Install a newer release over the existing application to keep any unsent steps.

## Expo Go development

Run from the repository root. On the Mac and iPhone, use the same Expo account and trusted Wi-Fi. For the first CLI sign-in use `make driver-login`. Open the QR code with the iPhone camera and select Expo Go.

| Expo Go selection | Start command | Behavior |
| --- | --- | --- |
| **Mock** | `make driver` | Open mock driver. Uses in-memory trips and performs no API requests |
| **Local** | `make driver MODE=local` | Starts the Mac API and sends requests through Metro. Approve on the Mac |
| **Production** | `make driver MODE=production` | Calls [api.waygon.dev](https://api.waygon.dev/) directly. Use private sign-in or manual approval |

Change the selection on the sign-in screen. Open **Settings** and sign out to switch from the ride board. When switching from Mock to Local, run `make server` in another terminal if necessary and tap **Retry**. Each switch creates a new set of repositories and discards the previous view. A session belongs to its original server. A release build starts in Production and hides the selector. The QR code still needs a connection to Metro when using Expo Go, even if the API is remote.

## Sign in

**Production** opens the Waygon sign-in page over Driver. Sign in with your Driver account and choose **Approve**. Only approve a request you started. Driver dismisses the sign-in sheet immediately when Go confirms approval. Home opens after a second check of the session cookie. If you dismiss it early, **Continue sign-in** reopens the same request. **Cancel** stops checking it.

The [Android module](modules/waygon-sign-in/) requests an [ephemeral Custom Tab](https://developer.chrome.com/docs/android/custom-tabs/guide-ephemeral-tab) at 82% of the app window height. The browser controls the [sheet size](https://developer.chrome.com/docs/android/custom-tabs/guide-partial-custom-tabs) and may use the full screen. Android Expo Go and browsers without ephemeral support show manual approval instructions. Use a private tab or another device in that case. On iOS, [Expo WebBrowser](https://docs.expo.dev/versions/latest/sdk/webbrowser/) requests an ephemeral system authentication session.

**Local** displays a short code. Open the indicated loopback address on the Mac, enter the code, sign in with the local Driver account and grant access. [The local bridge](dev/auth-bridge.cjs) forwards a short list of API routes to loopback and restricts cookies to `/api`. Use trusted Wi-Fi.

[DeviceApproval](src/features/auth/DeviceApproval.tsx) polls at the interval from Go, backs off on network failures and slow-down responses, and stops on cancellation, expiry or a mode change. Only Keycloak receives the password. The production app accepts the verification page at `auth.waygon.dev`. The app stores its own HTTP-only Waygon session cookie separately from the approval window.

With an approved device, sign in again after seven consecutive days without using Driver. Opening or resuming Driver checks the session. On or off shift, interacting with Home after five minutes can renew the window. An unattended phone stays idle even if the app receives a notification, refreshes assignments or reports a position. Signing out, clearing app data or losing access can end the session earlier. The previous short session may require one new approval after upgrading.

When Keycloak grants [offline access](https://www.keycloak.org/docs/latest/server_admin/index.html#_offline-access), only the server holds the encrypted refresh grant. A temporary network failure allows a retry. Going offline ends availability and keeps the login.

## Ride board and appearance

Open the gear in the upper left for **Settings**. Tap your profile to change contact details or choose a vehicle. **Ride history** shows service, reservation, date and the authorized amounts. The history API omits passenger contacts and street addresses. **Ratings** shows feedback received from Dispatch. A driver can rate a completed ride separately. Account deletion is managed by the fleet administrator.

In **Settings → Appearance**, **System** follows the device by default. **Light** and **Dark** override it. Connected modes remember only the preference on the phone. Mock keeps it in memory. The app uses the system text size, safe areas and platform symbols. On supported iPhones, floating map controls use [Liquid Glass](https://docs.expo.dev/versions/latest/sdk/glass-effect/) unless Reduce Transparency is enabled. Other devices show solid controls.

## Work a shift

1. **Go online** with the app open. The first successful connection creates the roster entry that Dispatch can assign to. **My Rides** groups all assignments by pickup date. **Available** includes unclaimed pickups through today and **Future** includes later openings. Dates and countdowns use Edmonton time. Fleet rules control job visibility, destination visibility, acceptance, proximity and lead time. Choose **Claim job** and **Confirm claim** while connected. If another driver claims it first, the list refreshes.
2. Open an assignment. Tap the note to dismiss it. Pull up the rider panel or tap the rider name to see the itinerary, service, notes and authorized fare information. The chat bubble opens the private thread with **Dispatch**. The phone button opens the rider’s number in the dialer. Mock keeps calls and navigation inside the app. The overflow menu includes permitted edits, release and cancellation, each with a separate review.
3. Slide the bottom handle to record **Mark en route**, **Mark arrived**, **Start trip** and **Complete trip**. The fleet can skip the en route step. A tap or screen reader activation opens a separate confirmation. Complete intermediate stops in order. The finished ride stays in **My Rides** until billing closes. A cash confirmation records money already collected. Invoice adds the charge for invoicing and External records a handoff. Route edits flag the fare for Dispatch review.
4. Pull down or use **Refresh** for current work. Driver also checks every 12 seconds in the foreground and on return. The next heartbeat acknowledges notices the app loaded. Dismissing an update only hides the local banner. New openings can appear in the app without enabling any outbound channel. If an assignment is withdrawn, the ride, map and conversation close.
5. **Go offline** ends availability after confirmation. **Sign out** in Settings also ends the session. After 45 seconds without a heartbeat, Go marks the driver offline. Allow for the next Dispatch refresh. A confirmed heartbeat timeout reconnects on refresh. Losing permission during a claim, progress update or closure clears the screen immediately. Unsent steps remain scoped to their original account.

**Settings → Ride reminders** contains the existing reminder, email consent and device notification controls. A staff-managed email can receive assignment notices only when the driver opts in and the fleet enables delivery. Changing the staff email or suspending the driver clears consent.

## Maps and location

Open an assigned ride on Android to see the [Google map](src/features/rides/map/NativeMap.tsx). The blue car follows your phone. A green pin marks pickup through **Mark arrived**. **Start trip** switches to the first unfinished stop in purple, then the drop-off in red. Pan or zoom freely. Tap **Recenter** to fit both markers again. Names, addresses, notes and any warning about an approximate imported point stay in the ride details. The map shows recorded positions without calculating directions.

Driver matches temporary Google points by the selected place ID on this assignment. The position expires 28 days after the original lookup, even on a copy or during signal loss. An expired or missing position leaves the address and Google actions available. The progress queue contains no positions. Mock, iOS and builds without Google support use a grid for independent coordinates only. Android Expo Go uses its own Maps configuration and cannot validate a release key.

**Show me** requests foreground permission if needed. With permission, opening a mapped ride starts the local watch. Closing the ride, leaving the foreground or losing the fix clears the local marker. No GPS is needed to use the other ride controls. Mock uses a fictional location and makes no permission request.

**Share location** on the board is a separate opt-in. While sharing, Dispatch receives updates from the same foreground watch. Sharing pauses in the background and the app asks Go to clear the live fix. Loss of signal can delay clearing. Dispatch keeps a timestamped last-known point until replaced or erased by suspension. Online cars stay green even with an older fix. Offline cars are gray. This historical fix never qualifies the driver for a nearby job.

**Start route** opens Google Maps outside Driver for the current pickup, intermediate stop or drop-off. **Settings → Directions** still selects the app for the separate **Navigate** action. For a linked place, **View pin in Google Maps** opens the selected place without starting directions. These links use the label and place ID. Cached Google positions stay off the offline grid under [Places terms §15](https://cloud.google.com/maps-platform/terms/maps-service-terms). A matching imported pickup can preview a missing drop-off without replacing the navigation address. An unlinked text-only stop offers directions by address.

## Vehicles and fares

Service levels can limit vehicle types and require equipment such as wheelchair access. Select a matching vehicle before starting the shift. At close, enter the meter reading and confirm passengers when required. If the passenger count changed or the price needs an override outside your permissions, have Dispatch review the ride. Editable surcharges appear separately from fixed fees.

## Recovery and privacy

[Shift](src/features/rides/shift.ts) keeps one network operation active while the [progress queue](src/core/repositories/progress.ts) serializes local writes separately. A saved step contains a ride ID, previous version, progress, timestamp and retry key. The storage key includes the mode and the driver ID returned by Go. Passenger details and GPS are kept out of that queue. Mock uses memory. Local and Production use the device's AsyncStorage.

During a signal loss, only already loaded trips can progress. Wait for the saved indicator. After a restart, reconnect and go online with the same account to recover unsent steps. A stale assignment or rejected time blocks just that ride. Check with Dispatch before discarding rejected steps. Temporary server failures retry the same keys. Claims, edits and billing require a current connection. If a reply is lost, reconnect and retry the same confirmation. If a stored queue cannot be read, consult Dispatch before choosing **Set aside unsent steps**. This preserves a separate copy on the original phone and starts a clean queue for that account. Device storage errors do not offer this recovery.

[App](src/app/App.tsx) composes authentication, Home and Rides. [Bootstrap](src/app/bootstrap.ts) creates separate repositories per mode. The [provider](src/core/providers/rides.ts) consumes the [generated contract](src/core/generated/api.d.ts). [Examples](src/examples/README.md) appear only for Mock and Local. Production requires a server with the same ride API.

## Verify

Run `make test-driver`, `make bundle-driver` and `make check`. Use `WAYGON_CHECK_DRIVER_RENEWAL=1 make check` to include a wait beyond the five-minute token lifetime, then validate identity and work before logout. The check uses the real local Keycloak device flow through the Metro adapter, with separate browser and API cookie jars. For the private Android sheet, test the installed signed build on an authorized phone. Verify cancellation, completion, app restart and separation from any existing browser sign-in. On iOS, check the system session in Expo Go. See [the mobile handoff](../../docs/plan/gemini/03-expo-agent-brief.md).

## Publish a Driver update

Use the authorized build machine. [The release tool](../../bin/android.py) expects Node 24+, Java 17, the Android SDK with platform 37, build tools 37.0.0, NDK 27.1.12297006, CMake 3.22.1 and GitHub CLI. On Linux it can use `~/development/jdk17` and `~/development/android-sdk`. The public repository contains no signing keys.

1. Keep the existing PKCS12 file `~/.local/share/waygon/android/driver.p12`, alias `waygon-driver`, password file `driver.pass` beside it, and Android client configuration `~/.local/share/waygon/firebase/google-services.json` private, with mode 0600. Preserve the signing identity for updates. The server sender credential must stay out of the APK.
2. Store the dedicated Android Maps key in `~/.local/share/waygon/android/maps.key` with mode 0600. Follow [Google’s Android setup](https://developers.google.com/maps/documentation/android-sdk/get-api-key) in the billing-enabled project. Restrict a dedicated key to **Maps SDK for Android**, the Android package `com.openwagon.mobile` and the release certificate SHA-1. Leave the browser, server and Firebase keys separate. The [config plugin](dev/native-maps.cjs) reads the file specified by `WAYGON_MAPS_ANDROID` during prebuild. Only a capability flag goes to Expo. Use the standard base map without a map ID.
3. For each new mobile release, increase **both** `expo.version` and `expo.android.versionCode` in [app.json](app.json). Run `make driver-apk` from the repository root. It checks generated files, tests Driver and the Android sign-in module, builds the Android production bundle in a disposable directory, signs it and checks the certificate and contents. Recheck with `make driver-verify`.
4. Review and commit the changes, push main and deploy the matching server before announcing the mobile release. From a clean checkout run `make driver-publish` to publish the APK and SHA-256 file for that commit. This creates a GitHub release tagged `driver-v<version>`. It refuses reused versions and changed inputs. Link the release and state whether a phone update is needed. A web-only change does not require a new APK.

`make driver-verify` checks the signed manifest, native Maps and sign-in modules, production bundle and absence of the Maps key in JavaScript. A client key is extractable from the native manifest. Confirm its Cloud restrictions and test tile loading on an authorized release phone. When WorkManager is present, verify its public `WorkDatabase_Impl` constructor protected by the [Android keep rule](app.config.js). Room uses this constructor at startup.

For local native configuration, `WAYGON_FIREBASE_ANDROID` and `WAYGON_FIREBASE_IOS` point to platform-specific Firebase client files. The Android release tool supplies its own path. Expo Go never loads native Firebase. Apple push requires a signing team and separate APNs setup. See [the Firebase client](src/core/clients/notifications.ts) and [app configuration](app.config.js).
