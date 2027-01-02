# Set up Waygon

Run these commands in the checkout that will run Waygon. For local development, use the [tools listed in the README](README.md#run-locally). A new production host also needs the [production marker and host setup](docker/README.md#one-time-host-setup).

```sh
make setup
make setup-check
make server
```

**OpenWagon Setup** checks the installation, then visits Google Maps, Firebase driver push, Stripe sandbox, Twilio SMS, Twilio SendGrid, Resend and SMTP in order. The production host also offers Stripe live. The heading tracks progress, for example **OpenWagon Setup - 2/7**. A green check replaces each completed step. Once the final checks pass, the heading reads **OpenWagon Setup - Complete!** The active step shows the latest four actions and links to the relevant dashboard. A dash marks a skipped service.

- Use the arrow keys and Enter, or press the letter beside a choice. Press Enter on **Skip this service** or press Escape to move on. Choose **Finish setup** to skip all remaining services.
- Choose **Use existing credentials** to enter private values locally. A blank field skips the whole service. **Set up with the provider** opens the [optional provisioning flow](#optional-vendor-provisioning). For push, choose [**Set up with Google · guided**](#firebase-driver-push) or **Import a private JSON file offline**. A provider change has its own confirmation.
- Each complete credential group is saved immediately. Ctrl+C stops the walkthrough. Rerun it to resume. Setup keeps existing credentials and service switches. Skipping does not undo a change already confirmed with a provider.
- Use `make setup ONLY=maps` to go directly to one service. `make setup ONLY=google` covers both Maps and push. Run `make setup </dev/null` to prepare the core files without prompts, downloads or provider calls.

### Checking CLIs

Interactive setup starts with **Checking CLIs**. The progress area shows each check, download, verification and installation. When all required tools can start, the step collapses to **✓ CLIs found.** The service counter starts with the first service.

- A full run and `ONLY=maps`, `ONLY=push PROVISION=1` or `ONLY=google` check for `gcloud` on your PATH, then in `env/tools/google-cloud-sdk/`. If missing, setup downloads a pinned [Google Cloud CLI archive](https://docs.cloud.google.com/sdk/docs/downloads-versioned-archives), checks SHA-256, and tests the executable with an empty temporary profile before installing it in that checkout. Subsequent runs reuse it. There is no shell profile change, sign-in or provider setup during this step.
- The Linux archive includes its Python runtime. If the checkout's macOS SDK cannot launch with the available interpreter, setup can use a verified [temporary Python runtime](https://github.com/astral-sh/python-build-standalone/releases/tag/20261215) for that session. It leaves existing installations intact.
- Git protects private files in Git checkouts. OpenSSL validates Firebase sender keys. If either required command is missing, setup can install it through the host's existing package manager, using APT as root on Debian or Ubuntu, or Homebrew on macOS. These are host packages. Setup never invokes `sudo`. Without an available package manager or the necessary permissions, install the named tool and retry.
- Stripe, Twilio SMS and Twilio SendGrid use HTTPS directly. Selecting only a non-Google service or importing a push file with `ONLY=push` skips the Google download. Checks, resets, environment imports, noninteractive setup and deployments never invoke the CLI installer.

If verification fails, setup stops before creating credentials. Fix the reported problem and rerun `make setup`. The CLI cache stays out of Git, container images, service resets and private configuration backups.

### Terminal requirements

`make setup`, `make setup-check` and `make setup-reset` check the host executable and its inputs before running it. Git ships `bin/setup-linux-x86_64` for Waygon and `bin/setup-darwin-arm64` for Apple silicon. The executables contain Python, Rich, Textual and Typer. No setup build tools or Python packages are installed on the host. A missing or stale build stops with an error before configuration changes. Use `NO_COLOR=1 make setup` for basic prompts.

### Developer setup

From a developer checkout on macOS or Linux, use any of the following. These commands work independently of the packaged builds.

```sh
make setup-dev
python3 bin/setup.py
uv run bin/setup.py --only maps
```

The source wizard uses a patched Python 3.10 or newer with safe tar extraction. In an interactive terminal it checks the [UI requirements](requirements.txt). If needed it automatically installs the libraries in a temporary directory with uv when present, otherwise with pip. The directory is removed on exit. Existing Python environments are left intact. `make setup-dev` can ask before downloading temporary uv and Python when tooling is missing. Running `uv run` itself requires uv. Use `NO_COLOR=1` for basic prompts without installing UI packages. The same CLI checks apply. Developer setup is disabled on production.

### Publishing the setup executables

Build on each supported target OS and architecture in a developer checkout. The [build dependencies](requirements-build.txt) are only for packaging. To build one target with an isolated build environment, run the following on its developer host.

```sh
uv run --no-project --isolated --python 3.13 --with-requirements requirements-build.txt python -B bin/build_setup.py
```

Keep new bundled modules in [the input list](bin/setup.inputs). Bring the two native executables and their matching `.sha256` files together on the same revision. Run `make setup-verify` and `make test-setup`, then commit both builds and manifests with any source changes. The deploy command checks both before leaving the developer checkout and again after the server fast-forwards. Production also tests the Linux executable's help command before release. Checksums detect stale inputs or damaged builds. They do not authenticate an untrusted checkout.

### Private files

- `env/.env` holds database credentials, the session key and the local port. `env/.env.keycloak` holds Keycloak settings. Keep them with their database volume. Restore missing credentials on an existing installation before running setup.
- Each checkout owns its private `env/providers/` directory. Production uses `/opt/waygon-production/env/providers/`. On an existing host, follow the [migration and rollback procedure](docker/provider-migration.md) before the first release with this layout. The redacted `summary.txt` records the last setup. Use `make setup-check` to reread the current files.
- [`services.env`](env/services.env.example) supplies the HTTP server's environment. [`activation.json`](env/activation.json.example) selects which services can run. New installations start with every switch off. Reconfiguring an enabled service preserves its switch.
- Existing developer accounts, staged credentials and Android signing files each have a [separate migration](docker/provider-migration.md#other-private-directories). Preview `make migrate-config GROUP=local` before starting a local stack that still has account files under `~/.local/share/waygon/local/`.
- For a second local checkout, set a unique `WAYGON_LOCAL_PROJECT` and free `PORT` in `env/.env` and a free `KEYCLOAK_PORT` in `env/.env.keycloak` **before first startup**. The defaults are `evertransit-demo`, 8190 and 8191. The project name identifies the database volume. A custom project has separate login files under `env/accounts/local/<project>/`.

## Configure and activate a service

For example, to use an existing restricted Maps key, run the following before starting the server.

```sh
make setup ONLY=maps
make setup-check ONLY=maps
python3 -B bin/setup.py enable maps
```

Use `python3 -B bin/setup.py disable maps` to turn it off while retaining credentials. Enabling one mail or payment provider replaces the selection for that channel. `ONLY=google` groups Maps and push for setup and checks. Activate them separately.

`make setup-check` validates required core values, file permissions, credentials and switches offline. It exits unsuccessfully for a malformed or incomplete group, a selected service without credentials, or a missing group named with `ONLY`. It cannot verify billing, permissions, delivery or whether a credential has been revoked.

To rotate credentials, run `make setup ONLY=maps REPLACE=1`. To import a complete group already exported by a secret manager, use `make setup ONLY=maps FROM_ENV=1`. Add `REPLACE=1` for a rotation. Avoid pasting secrets into shell commands. Use `bin/setup-linux-x86_64 setup --help` on Waygon or `python3 bin/setup.py setup --help` on a developer machine.

`make setup` never deploys or restarts a service. For a running installation, recreate only the HTTP container so it picks up new environment variables. Use the Docker context for that installation.

```sh
sh bin/compose.sh up -d --wait --no-build --no-deps --force-recreate server
sh bin/compose.sh exec -T server /dispatch providers
```

The second command prints status flags. Avoid sharing raw Compose configuration or container inspection output, which can include secrets. `make provider-status`, `make maps-on` and `make maps-off` target **production**.

## Reset optional services

Run `make setup-reset PREVIEW=1` in the checkout you want to reset. For production, use the SSH terminal in `/opt/waygon-production`. The preview lists managed filenames without showing their contents, changing settings or restarting anything.

To start over, run `make setup-reset` and review the target. Press Enter to cancel. Clearing requires a terminal and the exact confirmation printed for that host. It applies to **all** optional services. To change one credential group, use `make setup ONLY=maps REPLACE=1` with the appropriate service name instead.

- Clears optional credentials in `services.env`, the activation switches, older provider JSON files, the setup summary and generated email DNS instructions. This includes inactive services and both Stripe modes. Keep a [verified backup](docker/README.md#native-backup-and-restore) if you need the old settings.
- Keeps the fleet, user accounts, database and session secrets, map data, backups and unrelated files. Vendor accounts, keys, webhooks, DNS and CLI sign-ins remain with their providers. Revoke a key separately if needed.
- On production, finish outstanding payments and deliveries first. The command checks for pending work, briefly stops only the HTTP server and checks again. It recreates that server and verifies every channel is unconfigured and off. If the restart or verification fails, it restores the saved files and attempts to restart with the previous settings.
- In development, the reset works offline. Recreate a running HTTP container as shown above to discard its old settings.

Run `make setup` to enter fresh credentials and `make setup-check` to review them. Enable each service separately and recreate the HTTP container when ready. See [optional vendor provisioning](#optional-vendor-provisioning) for supported sign-in and key workflows.

## Services and server environment

| `ONLY` | Switch in `activation.json` | Server environment |
| --- | --- | --- |
| `maps` | `"maps": "google"` | `GOOGLE_MAPS_WEB_KEY` |
| `push` | `"push": "fcm"` | `FIREBASE_SERVICE_ACCOUNT_JSON` or a private file at `GOOGLE_APPLICATION_CREDENTIALS` |
| `stripe` | `"payment": "stripe-test"` | `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_WEBHOOK_SECRET` |
| `stripe-live` | `"payment": "stripe-live"` | `STRIPE_LIVE_SECRET_KEY`, `STRIPE_LIVE_WEBHOOK_SECRET` |
| `sms` | `"sms": "twilio"` | `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_PHONE_NUMBER` |
| `email` | `"email": "sendgrid"` | `SENDGRID_API_KEY`, `EMAIL_FROM_ADDRESS` |
| `resend` | `"email": "resend"` | `RESEND_API_KEY`, `RESEND_FROM_ADDRESS` |
| `smtp` | `"email": "smtp"` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM_ADDRESS` |

**Maps.** Restrict the [browser key](https://docs.cloud.google.com/sdk/gcloud/reference/services/api-keys/create) to the Dispatch origin and Maps JavaScript, Places API (New) and Routes. For the default local port the referrer is `http://127.0.0.1:8190/*`. Use the actual port if changed. Check restrictions when changing origins. Only authenticated Dispatch users receive this client key when enabled. Set quotas separately.

**[Driver push](#firebase-driver-push).** Use a dedicated [FCM sender](https://firebase.google.com/docs/cloud-messaging/send/v1-api) for the Driver Firebase project. Setup imports the private service account JSON from a file with mode 0600 and checks its RSA key with OpenSSL. The [native build](src/driver/README.md#publish-a-driver-update) uses separate Firebase client files. Keep the sender key off the phone. Waygon stores photos in PostgreSQL. The Android release uses its own restricted Maps SDK key as described in the [Driver build instructions](src/driver/README.md#publish-a-driver-update).

**Stripe.** Use a restricted `rk_test_` key for development. Live credentials belong only on the production host. Waygon uses hosted Checkout in CAD and needs HTTPS for the Dispatch return URL. Review the [saved-card permissions](src/server/README.md#saved-cards-in-test-mode) for sandbox use. Register [Checkout webhooks](https://docs.stripe.com/api/webhook_endpoints/create) at `https://api.waygon.dev/api/hooks/stripe` in production. Use the matching mode, API version `2026-12-16.endive` and events `checkout.session.completed` and `checkout.session.expired`. For local forwarding use the local `/api/hooks/stripe` path and the forwarder's signing secret. Disabling new Checkout sessions keeps both configured verifiers available for pending orders.

**SMS and email.** Twilio needs a [restricted API key](https://www.twilio.com/docs/iam/api-keys/key-resource-v1) with [message creation permission](https://docs-resources.prod.twilio.com/documents/Twilio_Restricted_API_Keys_Permissions_-_Messaging_Permissions.pdf) and an existing approved E.164 number or Messaging Service SID. SendGrid needs a Mail Send key and a verified sender. Resend uses a sending-only key. SMTP uses TLS on 465 or STARTTLS on 587.

## Optional vendor provisioning

Choose **Set up with the provider** in the walkthrough, or go directly to a service with `make setup ONLY=maps PROVISION=1`. Check the account, project and origin at the prompts. This mode can make remote changes after confirmation. Progress describes the current action without printing provider responses, commands or private inputs.

- **Google Cloud.** Maps and [Firebase Driver push](#firebase-driver-push) use an existing project. Maps enables the required APIs and creates or reuses an origin-restricted key. Manage billing separately. Keycloak handles Waygon sign-ins.
- Stripe checks for an existing HTTPS endpoint and offers to create a missing one. Existing endpoints stay intact. Supply a separate temporary webhook management key.
- Twilio can create a restricted sending key for an existing sender. Supply a provisioning key with permission to create keys.
- SendGrid can request [domain authentication](https://www.twilio.com/docs/sendgrid/api-reference/domain-authentication/authenticate-a-domain). Add the records from the private `email-dns-records.txt` at your DNS provider and rerun after propagation if needed. Supply a separate domain management key.

Setup keeps only runtime credentials. Revoke temporary management keys after use. If a request is interrupted, review the account before retrying. Setup does not buy numbers, change billing, send test messages or charge cards. For Resend and SMTP, supply existing credentials.

### Firebase Driver push

Run `make setup ONLY=push PROVISION=1` on the Waygon host or choose **Set up with Google · guided** in the full wizard. You handle Google consent, project selection and approval. Setup checks the project and senders and can create and save a private key without a manual download. Delivery stays off on a new installation. Existing activation switches stay unchanged.

#### Google sign-in

Setup uses an active Google Cloud CLI account if available. Otherwise it offers a temporary [Google Cloud CLI login](https://docs.cloud.google.com/sdk/gcloud/reference/auth/login). The Cloud SDK can request broad OAuth access as the operator, potentially across projects. Selecting a project directs setup commands there but does not narrow that consent. Use an approved operator account with limited access. Only the sender credential goes to Waygon's server.

- **Over SSH**, open the sign-in link on a trusted device and paste Google's verification code only into the wizard's hidden prompt. Never put this code in chat or a shell command. On a local desktop you can choose a browser that returns directly to setup.
- **Check again** reuses the current session. Correct a project ID or file path without restarting. Maps and push share the temporary profile. Setup removes it on exit, so a restart may require sign-in. Local cleanup and [revoking Google authorization](https://docs.cloud.google.com/sdk/docs/authenticate#revoke-credentials) are separate.
- **Without Google sign-in**, run `make setup ONLY=push` with a verified, current private JSON file. This skips the Google CLI. Offline validation cannot detect deleted, disabled or expired keys or missing permissions.

#### Choose a sender

If the IAM API is off, setup asks separately before enabling it to inspect accounts. This change persists even if you later skip push. Review each plan before approval.

| What setup finds | What to do |
| --- | --- |
| No Waygon sender | Review the plan for `waygon-fcm`. Setup can enable FCM, create the sender, grant a send-only role and save one private key. |
| An existing user-managed key | [Verify the sender](#verify-an-existing-sender), then choose **Import this sender's private JSON file**. Setup checks the project, email and key ID against the current key list. Retry a bad path or go back. If FCM is off, enabling it needs separate approval. |
| No user-managed keys | Never import JSON for a [deleted key](https://docs.cloud.google.com/iam/docs/keys-create-delete#deleting). After verifying the sender, choose **Have setup create a key for this sender**. Review what **Yes** authorizes. Setup preserves existing roles and rechecks for keys before creating one. |
| No usable file or uncertain ownership | Choose **Set up a separate sender automatically**. Review the plan for `waygon-fcm-driver`. If both names exist you can review either. **Skip push and continue setup** preserves local credentials. **Check again** refreshes Google's results without restarting. |

Google [supplies the private JSON only once](https://docs.cloud.google.com/iam/docs/keys-create-delete#creating). A key ID, browser key or Android `google-services.json` cannot replace it. For import, place a regular file with mode `0600` on the **setup host**. An SSH session on Waygon cannot read a Mac path. Use an approved secure transfer to a private location outside the checkout if necessary. Enter only the path at the hidden prompt.

Setup never deletes or rotates keys. It will not add another key while any user-managed key is listed, including disabled or expired ones.

If Google cannot confirm a change, choose **Skip push and continue setup** or stop to review the error. Approved changes may have taken effect. Check the enabled APIs, IAM grants and **IAM & Admin → Service Accounts → Keys** before retrying. Setup never automatically repeats a failed write. If policy blocks new keys, ask the IAM administrator about an approved credential path. Leave organization policy intact.

For a new account, setup looks for the project role ID `waygonFcmSender` or title **Waygon FCM Sender** and verifies it grants only [`cloudmessaging.messages.create`](https://docs.cloud.google.com/iam/docs/custom-roles-permissions-support). If missing, the plan includes creating this custom role. Setup never grants the broader [FCM API Admin role](https://docs.cloud.google.com/iam/docs/roles-permissions/firebasecloudmessaging).

#### Verify an existing sender

Choose **How to verify access and usage**. The account name and key count cannot tell you who uses it. Have the responsible owner confirm both checks.

1. **Review permissions.** Find the exact service account email in IAM. Driver needs only `cloudmessaging.messages.create` in the Driver project. The wizard checks direct project grants when available and blocks reuse with a direct Owner or Editor grant. In [Policy Analyzer](https://docs.cloud.google.com/policy-intelligence/docs/analyze-iam-policies), choose **Create custom query**, select the scope and use **Principal** with that email. Leave role and permission filters empty so other grants stay visible. Expand roles, run the query and check for incomplete results.
2. **Verify use.** Ask workload owners to check deployments, scheduled jobs, CI, attached identities and secret references for this email. Review [recent activity](https://docs.cloud.google.com/iam/docs/service-account-monitoring). The wizard links to Logs Explorer with the sender prefilled. To search manually, replace `SENDER_EMAIL` in `protoPayload.authenticationInfo.principalEmail="SENDER_EMAIL"`. Check services, methods and callers over a period that covers infrequent jobs. Missing logs do not establish exclusive use.

**If organization analysis is denied**, a project-only result leaves wider access unresolved. The sender needs no Cloud Asset permissions. Send the account email and project ID to an authorized IAM administrator with this request.

> Please check inherited, group, resource and cross-project grants for this service account. Does it have any access beyond sending FCM messages in the Driver project? Who can impersonate it or use it for other workloads? Please flag any gaps in what you can check.

If either check remains incomplete, **No or unsure** returns to sender options. Choose a separate sender with approval or skip push.

After saving, `make setup-check ONLY=push` verifies local configuration. If an old credential is already saved, review it before adding `REPLACE=1` to the setup command. That replaces only the selected local group and keeps its activation switch. [Activation and applying changes](#configure-and-activate-a-service) are separate decisions.

## Running without the wizard and upgrading

The Go server reads its environment and optional private JSON at startup. Any supervisor can inject the variables above. Set `WAYGON_PROVIDER_DIR` to the directory containing `activation.json`, or supply the same object as `WAYGON_ACTIVATION_JSON` for a mount-free container. An explicitly supplied inline value takes precedence. Missing or invalid selections leave all channels off. The Go binary never parses dotenv or invokes setup.

Existing production files such as `maps.json`, `firebase.json`, `stripe.json` and `stripe-live.json` continue to work. A single supplied variable, even an empty one, overrides the **entire** corresponding legacy credential group. Supply all fields together. To migrate one group use `REPLACE=1` on that host, check readiness and recreate the HTTP container. Legacy files remain untouched. Deploying code never copies local settings to production.

Keep private files out of Git, Docker build contexts, logs and screenshots. Run `make test-setup` for synthetic installations and simulated provisioning. `make check` still runs the isolated browser workflow with service credentials excluded.
