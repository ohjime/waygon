# Waygon Driver

## Install on Android

Download [waygon-driver.apk](https://github.com/ohjime/waygon/releases/latest/download/waygon-driver.apk) from [GitHub Releases](https://github.com/ohjime/waygon/releases). The ARM64 release contacts the production API directly and works away from the development computer. It uses a real Waygon Driver account. Open the APK on the phone, install it, tap **Sign in**, and select **Open browser**. Check the code in the browser, approve it and return to Waygon Driver. Sign out when changing drivers. Install a newer release over the existing application to keep any unsent steps.

## Expo Go development

Run from the repository root. On the Mac and iPhone, use the same Expo account and trusted Wi-Fi. For the first CLI sign-in use `make driver-login`. Open the QR code with the iPhone camera and select Expo Go.

| Expo Go selection | Start command | Behavior |
| --- | --- | --- |
| **Mock** | `make driver` | Open mock driver. Uses in-memory trips and performs no API requests |
| **Local** | `make driver MODE=local` | Starts the Mac API and sends requests through Metro. Approve on the Mac |
| **Production** | `make driver MODE=production` | Calls [api.waygon.dev](https://api.waygon.dev/) directly. Approve in the phone browser |

Change the selection on the sign-in screen. Sign out to switch from Home. When switching from Mock to Local, run `make server` in another terminal if necessary and tap **Retry**. Each switch creates a new set of repositories and discards the previous view. A session belongs to its original server. A release build starts in Production and hides the selector. The QR code still needs a connection to Metro when using Expo Go, even if the API is remote.

## Sign in

Local and Production display a short code. Only approve codes you initiated. In Local, open the indicated loopback address **on the Mac**, enter the code, sign in as `driver` using `~/.local/share/waygon/local/driver.txt` and grant access. In Production, tap **Open browser**, use the production Driver account, check the code and approve. Return to the app. The app confirms the Driver session before showing Home.

[DeviceLogin](src/features/auth/DeviceLogin.tsx) polls at the interval from Go, backs off when requested and stops on cancellation, expiry or a mode change. Only Keycloak receives the password. The production client accepts the verification page on `auth.waygon.dev`. [The local bridge](dev/auth-bridge.cjs) forwards a short list of API routes to loopback and restricts the cookies to `/api`. Avoid public Wi-Fi or public tunnels for Local.

## Work a shift

1. **Go online** with the app open. The first successful connection creates the roster entry that Dispatch can assign to. **My rides** shows direct assignments and claimed rides. **Available** shows the fields permitted by the fleet. Destination visibility, job acceptance, proximity and lead time are configurable. Choose **Claim job** and **Confirm claim** while connected. A competing driver may win, in which case the list refreshes.
2. Use **Mark en route**, **Mark arrived**, **Start trip** and **Complete trip** in order. Pickup labels use Edmonton time. Finish intermediate stops in order. A completed ride stays in **My rides** until billing closes. A cash confirmation records money already collected. Invoice adds the charge for invoicing and External records a handoff. Route edits flag the fare for Dispatch review.
3. **Refresh** fetches current work. Automatic checks run every 12 seconds in the foreground and on return. The next heartbeat acknowledges notices the app loaded. Dismissing an update only hides the local banner. Open **Messages** to talk to Dispatch. Configured native builds can register for Firebase updates in **My profile**. Foreground refresh continues even if notifications are unavailable.
4. **Share location** is optional. Only a button press requests permission. A denial leaves rides usable. The app pauses its watch in the background and asks Go to clear the live fix. Loss of signal can delay clearing. Starting with 0.2.0, sharing also saves the most recent sample for Dispatch. After sharing stops, the fix expires or the shift ends, the map shows that point in gray with its timestamp. A new shared fix replaces it. Suspension erases it. A historical fix never makes a driver eligible to claim a nearby job. Mock supplies a fictional fix without requesting permission.
5. **Go offline** ends availability. **Sign out** also ends the session. If the phone disappears, Go treats the driver as offline after 45 seconds. Allow for the next Dispatch refresh. A confirmed heartbeat timeout reconnects on refresh. Losing permission during a claim, progress update or closure clears the screen immediately. Unsent steps remain scoped to their original account.

In **My profile**, drivers with a staff-managed email address can opt in to assignment and pickup email. Reminders also require the reminder preference. The fleet needs to enable email separately. Changing the staff email or suspending the driver clears that consent.

Service levels can limit vehicle types and require equipment such as wheelchair access. Select a matching vehicle before starting the shift. At close, enter the meter reading and confirm passengers when required. If the passenger count changed or the price needs an override outside your permissions, have Dispatch review the ride. Editable surcharges appear separately from fixed fees.

## Recovery and privacy

[Shift](src/features/rides/shift.ts) keeps one network operation active while the [progress queue](src/core/repositories/progress.ts) serializes local writes separately. A saved step contains a ride ID, previous version, progress, timestamp and retry key. The storage key includes the mode and the driver ID returned by Go. Passenger details and GPS are kept out of that queue. Mock uses memory. Local and Production use the device's AsyncStorage.

During a signal loss, only already loaded trips can progress. Wait for the saved indicator. After a restart, reconnect and go online with the same account to recover unsent steps. A stale assignment or rejected time blocks just that ride. Check with Dispatch before discarding rejected steps. Temporary server failures retry the same keys. Claims, edits and billing require a current connection. If a reply is lost, reconnect and retry the same confirmation. If a stored queue cannot be read, consult Dispatch before choosing **Set aside unsent steps**. This preserves a separate copy on the original phone and starts a clean queue for that account. Device storage errors do not offer this recovery.

[App](src/app/App.tsx) composes authentication, Home and Rides. [Bootstrap](src/app/bootstrap.ts) creates separate repositories per mode. The [provider](src/core/providers/rides.ts) consumes the [generated contract](src/core/generated/api.d.ts). [Examples](src/examples/README.md) appear only for Mock and Local. Production requires a server with the same ride API.

## Verify

Run `make test-driver`, `make bundle-driver` and `make check`. The last check uses the real local Keycloak device flow through the Metro adapter, with separate browser and API cookie jars. A physical device check additionally requires opening Expo Go on the phone and confirming the return from the system browser. See [the mobile handoff](../../docs/plan/gemini/03-expo-agent-brief.md).

## Publish a Driver update

Use the authorized build machine. [The release tool](../../bin/android.py) expects Node 24+, Java 17, the Android SDK with platform 37, build tools 37.0.0, NDK 27.1.12297006, CMake 3.22.1 and GitHub CLI. On Linux it can use `~/development/jdk17` and `~/development/android-sdk`. The public repository contains no signing keys.

1. Keep the existing PKCS12 file `~/.local/share/waygon/android/driver.p12`, alias `waygon-driver`, password file `driver.pass` beside it, and Android client configuration `~/.local/share/waygon/firebase/google-services.json` private, with mode 0600. Preserve the signing identity for updates. The server sender credential must stay out of the APK.
2. For each new mobile release, increase **both** `expo.version` and `expo.android.versionCode` in [app.json](app.json). Run `make driver-apk` from the repository root. It checks generated files, tests Driver, builds the Android production bundle in a disposable directory, signs it and checks the certificate and contents. Recheck with `make driver-verify`.
3. Review and commit the changes, push main and deploy the matching server before announcing the mobile release. From a clean checkout run `make driver-publish` to publish the APK and SHA-256 file for that commit. This creates a GitHub release tagged `driver-v<version>`. It refuses reused versions and changed inputs. Link the release and state whether a phone update is needed. A web-only change does not require a new APK.

For local native configuration, `WAYGON_FIREBASE_ANDROID` and `WAYGON_FIREBASE_IOS` point to platform-specific Firebase client files. The Android release tool supplies its own path. Expo Go never loads native Firebase. Apple push requires a signing team and separate APNs setup. See [the Firebase client](src/core/clients/notifications.ts) and [app configuration](app.config.js).
