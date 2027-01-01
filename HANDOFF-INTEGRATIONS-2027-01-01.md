# Open Wagon handoff · 1 January 2027

**Stopped at the owner's request.** No further implementation, testing, cloud work, transfer, cutover, publication or deployment is authorized by this handoff.

## What is on this branch

- `handoff/openwagon-integrations-2027-01-01` starts at `53bcaa2978b975115b889401dfdc3d8dd93614c8`. The owner requested publication of this handoff branch only. No merge, release or deployment. The root `HANDOFF.md` is older.
- The branch contains the [Mac setup guide](docs/integrations.md), operator CLI, fictional example, mock tests, Make targets and six Dispatch Maps files. No private profiles, credentials, build artifacts or production configuration are included. Do not run real provider or server actions.
- [Routing work in progress](docs/handoff/openwagon-routing-wip.patch) is an **inert review snapshot**, separate from the application. It preserves the proposed Firebase routing, paused SQL, selectors, relevant Android and Driver changes, Storage excerpts and mock tests against the base. Do not apply it wholesale. The notification changes overlap other work. The generated contracts, image routes, brand assets and moderation implementation are excluded. The Storage mock still refers to an excluded interface method. Reconcile dependencies and regenerate contracts from an approved source set before considering a release.
- The original developer checkout contained 136 modifications, 2 deletions and 48 untracked files before the handoff. The mixed work remains there. Preserve it. Do not reset, clean or stage everything. No new tests were run for publication.

## Integration status

1. **Dispatch Maps.** The Mac CLI is `bin/integrations.py` plus `bin/integration_setup/`. Both Maps-only profiles must explicitly select `"slot": "original"` for direct replacement of `/opt/waygon-providers/maps.json`. The last recorded release reads the single `browserKey` field. An approved replacement would target the credential only with a verified SSH target, revision and explicit replacement approval. The prior file goes into private revision history. Reloading the server and browser is separate. No alternate selector is required for this path. SSH/SCP replacement and rollback remain unverified. The live baseline, current and proposed key resource IDs, Mac route, ownership and history path remain unconfirmed.
2. **Street View.** A six-file Dispatch patch and mock changes remove the panorama lookup and disable the control. It has not been deployed. Switching keys alone cannot remove Street View from the previous UI.
3. **Firebase Messaging.** The proposed dual-sender changes are incomplete for release. Preserve the original sender, registration bindings and session key. Migration work is paused. The patch for `src/server/src/features/delivery/schema.sql` contains a hard-coded historical default. Do not infer provenance from that value. The separate Compose release service runs migrations. An empty database has no rows to backfill. Do not put the older worker over project-bound tokens because it can discard registrations.
4. **Storage and Android.** The target is a separate private bucket with uniform access and public access prevention. Confirm the project, bucket, identity and scoped grants from private operator records. The object prefix is `dispatch/images/v1/`. No credentials are included. The pending adapter, image routes, generated contracts and Android changes overlap other edits. Keep Vision and Street View excluded, Twilio deferred, and iOS/APNs and payments out of scope.
5. **Other work.** The working tree also includes substantial billing, fleet, UI, location and other edits. Ownership and release scope must be reviewed separately. Testing was paused. Do not treat the offline recording or review package as proof of live compatibility.

## Interrupted full-reset planning

The owner selected Option B for planning only, covering both fleet and Keycloak. **No volume overlay or cutover runbook was saved, applied or deployed. No reset occurred.** Production uses one shared PostgreSQL volume. See `docker/README.md` under recovery, `bin/compose.sh`, `bin/release.sh`, `docker/docker-compose.yml`, and `docker/keycloak/provision.py`.

The design considered an explicit external volume selected by a final Compose overlay. The normal wrapper fixes the project and Compose file list, so a one-off overlay could be bypassed on the next release. Resolve that before any cutover. Preserve the actual original volume, its matching environment, account marker, private initial-account files and provider state. A fresh generation needs separate private state. Require a fresh encrypted off-host backup and isolated restore of both databases, roles and matching configuration, excluding temporary ride_place_points rows. No destructive volume cleanup.

## Existing local artifacts

The following review materials remain outside Git on the developer host.

- `openwagon-mac-dispatch-original.zip` is the latest direct Maps bundle with placeholders and rollback instructions. The earlier generic Mac bundle and the copy inside the RC use alternate slots.
- `openwagon-rc-53bcaa2.zip`, `openwagon-rc-review.html` and `openwagon-rc-notes.md` are review materials. Only the six-file Maps patch is included for application.
- `cedar-cab-setup.mp4` is a fictional preview recorded on Linux.

If separately asked to resume, first inspect the local working tree and agree on the exact scope to preserve or release. No deployment, branch publication or database action follows automatically.
