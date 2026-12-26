# Expo Go handoff

Start with [Waygon Driver](../../../src/driver/README.md). Its sign-in screen offers three modes in Expo Go. A release bundle uses Production automatically. The QR code starts the mobile bundle through Metro. A phone still needs to reach Metro even when the API is remote.

| Mode | What to do | What to look for |
| --- | --- | --- |
| Mock | Open the mock driver and go online. Complete the assigned ride, confirm External close and claim a job under Available. | The app performs the full loop using in-memory data. It sends no API requests and asks for no GPS permission. |
| Local | Run `make driver MODE=local`. Approve the displayed code in a browser on the Mac. Go online, then create a fictional ride in [local Dispatch](http://127.0.0.1:8190/). | A direct assignment appears under My rides. An unassigned booking appears under Available. Tap Refresh twice and inspect Notification Logs in Dispatch for a direct assignment. |
| Production | Use only after approval for the deployed revision. Confirm the label, approve in the system browser at `auth.waygon.dev` and return to Expo Go. | Check the Driver session, then sign out. Going online, sharing location, claims, progress and closing billing all change live state. |

## Physical phone acceptance

On a trusted network, open the project on the iPhone with Expo Go. Use the same Expo account as the Mac. Start in Mock, then use Local with synthetic data. Keep the phone awake during the first run.

1. Confirm the connection label and choose **Go online**. Leave location off. Verify that Dispatch sees availability. Deny an optional location request and verify the ride is still accessible.
2. Open the assigned ride. After the bundle has loaded, briefly interrupt the API connection and record **Mark en route** and **Mark arrived**. Wait for the saved-on-phone indicator. Restore the connection, refresh and verify both steps in Dispatch in order. Expect one record per step.
3. Background and reopen the app. Verify the latest assignment and any cancellation. When a shift is active, a short interruption should recover automatically. After a restart sign in and choose **Go online** with the same account.
4. On the synthetic trip, record **Start trip**, **Complete trip** and **Confirm external close**. The assigned card should disappear. Verify closed billing in the reservation. Sign out before switching environments.

Run `make check-generated`, `make test-driver`, `make bundle-driver` and `make check`. The [integration harness](../../../test/auth/driver-flow.mjs) uses the real Driver sync code through the [local bridge](../../../src/driver/dev/auth-bridge.cjs). It substitutes storage, location and the native cookie jar. These checks cannot establish physical device behavior. Record only redacted outcomes and keep QR codes, approval codes and account credentials private.

See [the implemented workflow](05-ride-workflow.md) for timing and recovery. Use [the signed production APK](../../../src/driver/README.md#install-on-android) for Android access away from Metro. Native push registration needs a configured build and an explicit opt-in. iOS remote delivery is deferred until Apple push credentials are available.
