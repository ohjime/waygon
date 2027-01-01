# Set up integrations for your installation

Run [the setup CLI](../bin/integrations.py) from the repository root on a trusted operator workstation. Python 3.11+ on Linux or macOS is sufficient for offline use. No Python packages are required. Each integration is optional. Project IDs, domains, Android package, certificate, resource identifiers and Twilio profile come from the operator.

## Start with a preview

```sh
make setup-integrations
python3 -B bin/integrations.py fresh docs/integrations.example.json
python3 -B bin/integrations.py fresh docs/integrations.example.json --only storage --step bind-role
```

These examples are offline. Copy the [fictional profile](integrations.example.json) to your own protected workspace, replace the public settings and remove unused sections. Keep one JSON object per integration. Unknown fields and duplicate properties are rejected. Do not put secret values, account SIDs, phone numbers, private files or arbitrary CLI flags in the profile. The tool prints its public fields. Review profiles before using them.

**Without `--run`, every command is a preview.** No credentials are read, no provider CLI is launched and no files are written. Preview the exact step first. To execute it later, add `--run` to the same setup command. Do not paste the individual provider argument lists into a shell. Some provider commands return secret material.

| Step | What happens with `--run` |
| --- | --- |
| `plan` | Preview only. Rejects `--run`. |
| `validate` | Reads private local inputs and checks formats and identities. No provider commands or output files. |
| `inspect` | Reads provider metadata using only list, describe and get-IAM-policy operations. Never fetches a key string or SDK config. No configuration output files. |
| `enter` | Prompts without echo to write one new local Maps or Twilio input. |
| `stage` | Validates all selected inputs and writes a new private candidate. Optional `--fetch-clients` retrieves Maps keys and Android Firebase configuration instead of reading those files locally. |
| Individual provisioning steps below | One targeted provider operation, sometimes preceded by metadata checks. `issue-key` also writes a new private file. |

Every write requires **both** `--run` and typing the displayed action and targets in an interactive terminal. Enter cancels before any provider call, including preflight. There is no unattended approval switch. Select a single integration with `--only` for each provisioning operation. A profile with just one integration also works. Use providers independently or share a project explicitly.

The setup tool never installs software, logs in, links billing, buys numbers, sends messages, starts applications, copies bucket data, changes activation, publishes artifacts or deploys. It has no delete, revoke or overwrite operation.

## Fresh installation

1. Choose a new application package, the release certificate's SHA-1 fingerprint and a specific HTTPS Dispatch origin. Use a bare origin without a slash or wildcard. Use the same Android package in both Android sections.
2. Decide which existing resources to adopt. For a new project, choose a globally unique ID. Review the owning organization, account, region, quotas and costs before provisioning anything. Create a project only once even if several services share it.
3. Use the individual steps below for missing resources, or follow the manual paths. Save private inputs outside all checkouts. Review the metadata with `inspect` when available.
4. Validate and stage. Independently review the server, selector and Android candidates. A fresh installation needs no previous profile or historical project input to this tool.

## Change an existing installation

Describe what is currently in use in `current.json`. Create a separate `proposed.json` containing the full definitions of the integrations being changed. Include the other current integrations in `current.json` so package and identity conflicts can be detected. Keep the old files and credentials intact. The CLI trusts the supplied baseline and does not discover a running deployment.

```sh
python3 -B bin/integrations.py change proposed.json --current current.json
python3 -B bin/integrations.py change proposed.json --current current.json --only maps-browser --step create-key
python3 -B bin/integrations.py change proposed.json --current current.json --only maps-browser --step stage --inputs "$PRIVATE/rotation" --out "$PRIVATE/candidate-v2"
```

The preview shows old and new public values. Only the selected integrations are staged. For a credential-only rotation use the same public settings, a fresh inputs directory and another unused output path. For a restriction change, create a replacement key under a new resource ID. Review and switch separately before considering retirement of the old resource. Existing keys, roles, senders and policies are never rewritten in place by a rotation. An explicitly approved `bind-role` adds a binding.

- **Messaging project changes require a migration review.** Keep the original project, sender, signing identity and device registrations. The pending runtime has one historical and one additional sender slot. Its database migration still assumes a specific historical project. An arbitrary existing installation cannot safely use that backfill. Profile comparison and staging do not perform or fix this migration.
- **Storage changes require a data plan.** The server stores object digests without bucket identifiers. Preserve the source, verify all referenced objects in the target and provision the two brand images before a separate cutover. The tool never seeds, copies or deletes objects.
- **Maps changes are independent.** Browser selection is server-side. Changing the native Android key or Firebase application needs a separately reviewed build. A different package cannot update an existing app.
- **Twilio changes require sender review.** Verify the new account, sender pool, compliance and restricted key. Keep the existing sender available until the change is accepted.

## Private input and output

Choose a new, nonsynchronized directory owned by you outside Git, using its physical path. In this example `$HOME/private-integrations` and both child paths must be unused. Run the commands individually and stop if any fails.

```sh
umask 077
PRIVATE="$HOME/private-integrations"
mkdir -m 700 "$PRIVATE"
mkdir -m 700 "$PRIVATE/inputs"
```

Use directories with mode `0700` and regular files with mode `0600`. Symlinks, multiply linked inputs, wrong owners and pre-existing destinations are rejected. Keep the files out of source control, shell history, environment variables, shared folders, CI logs and chat. Never pass secret values on the command line.

| Integration | Input under `--inputs` | How to supply it |
| --- | --- | --- |
| `maps-browser` | `maps-browser.key` | Raw restricted browser key. Use `enter` or retrieve it with `stage --fetch-clients`. |
| `maps-android` | `maps-android.key` | Raw restricted Android key. Use `enter` or retrieve it with `stage --fetch-clients`. |
| `messaging` | `messaging.json` and `google-services.json` | Dedicated sender service-account JSON and Android client JSON. Only the latter can be fetched by `stage`. |
| `storage` | `storage.json` | Separate Storage service-account JSON. |
| `twilio` | `twilio.json` | Use `enter` for hidden entry of all four fields. |

Preview these steps with your own profile. Append `--run` individually after review.

```sh
python3 -B bin/integrations.py fresh profile.json --only twilio --step enter --inputs "$PRIVATE/inputs"
python3 -B bin/integrations.py fresh profile.json --step validate --inputs "$PRIVATE/inputs"
python3 -B bin/integrations.py fresh profile.json --step stage --inputs "$PRIVATE/inputs" --out "$PRIVATE/candidate-v1"
```

For a CLI-assisted stage add `--fetch-clients`. It applies to all selected Maps and Firebase clients. Use `--only` to narrow that scope. When fetching only Maps there is no need for an input directory. A manual `validate` always expects local files. It checks metadata, identifiers, file modes and the key envelope. It cannot prove cryptographic validity, current grants, key restrictions or deliverability.

## Provider-assisted setup and manual alternatives

Use trusted, previously authenticated installations of the [Google Cloud CLI](https://docs.cloud.google.com/sdk/gcloud), [Firebase CLI](https://firebase.google.com/docs/cli) or [Twilio CLI](https://www.twilio.com/docs/twilio-cli/general-usage/profiles). Check the selected administrator account privately before each run. Google project IDs are explicit. Twilio commands use the named profile and ignore ambient Twilio environment credentials. Use an isolated CLI configuration without debug, HTTP or session recording. External CLIs may maintain their own local authentication caches.

The operator identity that provisions resources is separate from each runtime identity. CLI subprocesses have a 120-second timeout and private working directory. Output is captured and errors are sanitized. A timeout or failure can leave a remote operation complete. Check the provider before retrying, particularly after issuing a key. Local staging writes `COMPLETE` last. Discard incomplete candidates after private inspection and use a new output path.

### Shared Google steps

For any selected Google integration, `create-project` requests a new Cloud project using the specified ID without enabling the default Cloud API set. If a folder, organization or special project policy is required, create it in Cloud Console instead. Confirm billing and API prerequisites yourself. `enable-apis` requests the selected APIs and, for Maps, API Keys management. Skip both operations where resources already exist.

For messaging and storage, `identity` is a dedicated service account ID and `role` is a project custom role ID. Choose unique IDs for both integrations. The following steps are individually approved.

1. `create-identity` creates the service account. `create-role` creates the [custom role](https://docs.cloud.google.com/sdk/gcloud/reference/iam/roles/create) with only the permissions listed below.
2. `bind-role` checks the principal, exact role permissions, direct grants and relevant bucket controls before adding one scoped grant. An existing direct grant to that identity in the checked policy stops the operation. Use `inspect` to review existing setups.
3. `inspect` checks enabled service APIs, expected principal, custom role and direct grant. For Storage it reads both project and bucket policies. Other principals can retain inherited access. Check groups, organization and folder policies, other projects and effective permissions independently. The tool does not claim exclusive access.
4. Prefer an existing approved credential when appropriate. Only if long-lived keys are permitted and needed, `issue-key --inputs "$PRIVATE/inputs"` creates one new [JSON credential](https://docs.cloud.google.com/sdk/gcloud/reference/iam/service-accounts/keys/create) after direct grant checks. Check for an existing key in IAM first. A new local filename does not mean the identity has no keys. Never loosen an organization policy to make this step work.

In Cloud Console the equivalent sequence is **IAM & Admin → Service Accounts**, **Roles**, then a project grant for messaging or bucket grant for storage. Verify the exact principal email before saving a JSON key outside Git. Use separate, dedicated runtime identities. The current server expects service-account JSON.

### Maps

Use `create-key` once per platform. Give each new key a unique lowercase resource ID such as `browser-map-v2`. Existing keys can be referenced by their resource ID, including a generated UUID. Never enter a key string in `key_id`. `inspect` checks the enabled APIs and exact application and API restrictions. Assisted retrieval first verifies the restrictions and then captures the key privately.

For manual setup, in **Google Cloud → APIs & Services → Credentials** create two [restricted keys](https://developers.google.com/maps/api-security-best-practices). Restrict the browser key to the single configured origin followed by `/*` and only Maps JavaScript API, Places API (New) and Routes API. Restrict the Android key to the package, release signing certificate SHA-1 and only Maps SDK for Android. Review quotas for each service. Supply the values separately using hidden entry. Client keys are extractable, so restrictions remain essential.

### Firebase Messaging for Android

For an existing Cloud project without Firebase, `add-firebase` enrolls it. Review any managed resources first. `create-app` lists Android apps and refuses an existing package before requesting registration. `inspect` needs exactly one matching Android app and the Firebase Cloud Messaging API. Use a dedicated sender with only `cloudmessaging.messages.create` at project scope. `stage --fetch-clients` retrieves the matched app configuration and verifies its package, project number and Firebase app ID.

Alternatively, in **Firebase Console → Project settings → Your apps**, register or select the Android package and download its `google-services.json`. Confirm the project and sender number. Use the Cloud IAM steps above for the separate server credential. Keep it off Android devices.

### Private Cloud Storage

`create-bucket` requests the supplied bucket name and location with uniform bucket-level access and public access prevention enforced. `inspect` also verifies the owning project number. Manually use **Cloud Storage → Buckets → Create**, choose the location, enable both protections, then grant the custom role in **Permissions** with the condition below.

**The object prefix is fixed at `dispatch/images/v1/`.** The [Go runtime](../src/server/src/features/connectors/images.go) appends the content digest. A different prefix would break access. The CLI rejects a profile override. Use only `storage.objects.create` and `storage.objects.get` on the bucket with this [IAM condition](https://docs.cloud.google.com/iam/docs/conditions-attribute-reference), replacing `BUCKET` with the bare bucket name.

```text
resource.name.startsWith('projects/_/buckets/BUCKET/objects/dispatch/images/v1/')
```

Keep the trailing slash. The CLI accepts this exact expression with single or double quotes. Review alternative expressions manually. Review [project and bucket policies together](https://docs.cloud.google.com/storage/docs/access-control/iam). No listing, deletion, ACL modification or public read is required by the application.

### Twilio

Use an existing named Twilio CLI profile for the intended account. A service sender uses the example's `sender` and `service_name`. For an approved phone number use just `{"profile":"fleet-team","sender":"number"}`.

- `create-service` lists services first, then requests a [Messaging Service](https://www.twilio.com/docs/messaging/api/service-resource) only if the friendly name is unused. It does not add a number. Number senders have no creation operation.
- `inspect` checks for a unique service name or an SMS-capable incoming number. With `--only twilio --inputs "$PRIVATE/inputs"` it also matches the private account SID and exact sender against the profile in memory. At 100 or more results the tool stops to avoid decisions on a truncated inventory. Use the Console instead.
- In **Twilio Console → Messaging → Services**, verify the sender pool, SMS capability, any required registrations, recipient consent and account limitations. For a number, verify ownership under **Phone Numbers → Manage → Active Numbers**. Handle account creation, number acquisition and compliance manually.
- Under **API keys & tokens** create a [Restricted API key](https://www.twilio.com/docs/iam/api-keys/keys-in-console) with just the [message creation permission](https://www.twilio.com/docs/documents/592/Twilio_Restricted_API_Keys_Permissions_-_Messaging_Permissions.pdf) `twilio/messaging/messages/create`. The tool intentionally leaves creation of this restricted one-time secret to the operator. Use `enter` for the account SID, key SID, one-time API secret and approved E.164 number or Messaging Service SID. These become `account`, `key`, `secret` and `from`. Do not use the account Auth Token.

## Candidate handoff and limitations

The output is private staging only. File names reflect [the pending server loader](../src/server/src/features/connectors/google.go) and [the Android helper](../bin/android.py). The word `openwagon` in a filename identifies the existing secondary slot. It does not select the operator's project.

| Directory | Purpose |
| --- | --- |
| `server/` | Restricted browser key, messaging and storage service accounts, Twilio input as selected. Keep these off the build host. |
| `build/` | Android client configuration and Maps input relative to the private build input root. Never copy the other directories into an APK. |
| `selectors/` | Candidate routing JSON. Secondary messaging is disabled. Maps and Storage selectors can redirect an already enabled service if installed. Keep separate until authorized. |

There is no activation file. The current loader reserves its original project for the legacy filenames and default bucket. The adapter selects those paths only for that explicitly supplied project and rejects an incompatible bucket. Other projects use the additional slot. More than one non-historical messaging sender at a time is currently unsupported.

For an independent fork, review the existing package, backend origins, sign-in, signing and deployment checks before building. These application-specific restrictions remain in place. Keep the old bundle for rollback. A server configuration switch cannot change client inputs baked into a released APK.

Run `make test-integrations` for fictional local tests. Provider calls are mocked. Live CLI compatibility, organizational policies, key validity, charges and real delivery require separate verification.
