# Waygon Driver

Run from the repository root. On the Mac and iPhone, use the same Expo account and trusted Wi-Fi. For the first CLI sign-in use `make driver-login`. Open the QR code with the iPhone camera and select Expo Go.

| Expo Go selection | Start command | Behavior |
| --- | --- | --- |
| **Mock** | `make driver` | Open mock driver. Uses in-memory trips and performs no API requests |
| **Local** | `make driver MODE=local` | Starts the Mac API and sends requests through Metro. Approve on the Mac |
| **Production** | `make driver MODE=production` | Calls [api.waygon.dev](https://api.waygon.dev/) directly. Approve in the phone browser |

Change the selection on the sign-in screen. Sign out to switch from Home. When switching from Mock to Local, run `make server` in another terminal if necessary and tap **Retry**. Each switch creates a new set of repositories and discards the previous view. A session belongs to its original server. A release build starts in Production and hides the selector. The QR code still needs a connection to Metro when using Expo Go, even if the API is remote.

## Sign in

Local and Production display a short code. Only approve codes you initiated. In Local, open the indicated loopback address **on the Mac**, enter the code, sign in as `driver` using `~/.local/share/waygon/local/driver.txt` and grant access. In Production, tap **Open browser**, use the production Driver account, check the code and approve. Return to Expo Go. The app confirms the Driver session before showing Home.

[DeviceLogin](src/features/auth/DeviceLogin.tsx) polls at the interval from Go, backs off when requested and stops on cancellation, expiry or a mode change. Only Keycloak receives the password. The production client accepts the verification page on `auth.waygon.dev`. [The local bridge](dev/auth-bridge.cjs) forwards a short list of API routes to loopback and restricts the cookies to `/api`. Avoid public Wi-Fi or public tunnels for Local.

[Examples](src/examples/README.md) appear only for Mock and Local. The production Home screen shows the active connection and Sign out. No background tracking, trips or notifications run.

## Verify

Run `make test-driver`, `make bundle-driver` and `make check`. The last check uses the real local Keycloak device flow through the Metro adapter, with separate browser and API cookie jars. A physical device check additionally requires opening Expo Go on the phone and confirming the return from the system browser. See [the mobile handoff](../../docs/plan/gemini/03-expo-agent-brief.md).
