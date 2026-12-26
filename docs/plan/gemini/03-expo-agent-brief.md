# Expo Go handoff

Start with [Driver](../../../src/driver/README.md). The client owns its React Native UI, models, transport and mock state. Keep generated contracts with their consumer. The three modes are visible on the sign-in screen in development builds.

| Choice | Acceptance check |
| --- | --- |
| Mock | Open the mock driver with the API offline, view sample distances and sign out |
| Local | Approve the displayed code in a browser on the Mac, return to Home and use the two local database examples |
| Production | Approve in the system browser at `auth.waygon.dev`, return to Expo Go, confirm the production label and sign out |

If Local is unavailable, the sign-in screen offers Retry and the other modes. A failed, declined or expired login must leave Home closed. A release bundle uses Production automatically.

Run `make check-generated`, `make test-driver`, `make bundle-driver` and `make check`. Report physical iPhone results separately from automated checks. Never publish an Expo QR code, device authorization code or account details.
