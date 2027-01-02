# Move production provider settings into the checkout

The destination is `/opt/waygon-production/env/providers/`. The previous path is `/opt/waygon-providers/`. A successful migration leaves **no directory or symlink** at the previous path. Keep the provider files separate from `env/.env`, which holds the database and session settings. The only directory mounted at `/providers` in the HTTP container is `env/providers/`, read-only. Compose passes `services.env` to that container alone.

The [migration tool](../bin/migrate_config.py) runs on the host using the standard Python library. It never runs Docker, reads file contents, contacts a provider or changes activation. On a fresh installation with no legacy directory, setup or release creates the new private directory. Existing installations must migrate explicitly. No deployment or setup step migrates files automatically.

## Before the move

1. Schedule a maintenance window. Pause other configuration work and check for pending deliveries and payments. Keep the existing server running until a restart has been approved. Record the deployed revision, active image, and redacted `make provider-status` output. Record only status flags. Avoid raw environment dumps and unfiltered Docker inspection.
2. **Before pulling the new code**, take a fresh `make backup-live` from the operator's trusted checkout. Confirm that the restore test passed and the recovery key is stored separately. The old code captures the old directory. New backups use the new directory and keep the same archive member names, so earlier backups remain readable. The database backup excludes the one-time account handoff files. Preserve those separately.
3. After code review and approval, fast-forward the clean production checkout to the reviewed commit without deploying. Work as the release operator in `/opt/waygon-production` on `waygon`. Run the following checks.

```sh
make setup-verify
make migrate-providers
```

The second command is a preview. It checks the host, Git exclusions, directory ownership, permissions, links, entry types, destination and filesystem. It prints only the paths and entry count. Expect ownership `root:65532` and mode `0750` for the directory, root-only `0600` for `services.env` and `0440` with group 65532 for `activation.json` and any server-readable legacy JSON.

Stop if both locations exist, the checkout is dirty, permissions are unexpected or the source is missing. Both parent directories must be owned by the operator and must not allow group or public writes. Some developer checkouts use a group-writable `env/` by default. Review access with the owner before changing permissions. Never merge two sets of credentials or run setup to recreate missing ones. A cross-filesystem move is refused.

## Apply and verify

Only after approval, run the following and enter `MOVE PROVIDERS` at the prompt. Pressing Enter cancels.

```sh
make migrate-providers APPLY=1
make migrate-providers VERIFY=1
make setup-check
sh bin/compose.sh config --quiet
```

The command acquires the deployment lock, rechecks the preview, and uses one exclusive directory rename. It compares the original and resulting file identities, ownership, modes, sizes and modification times. If verification fails it attempts to rename the directory back and verify the original. A failed rollback requires manual review of both paths. The separate verification command confirms the intended location exists, the old path is absent and the metadata is safe.

**The running container still has its previous environment.** Compare the offline flags with the recorded runtime status before any restart. If a previous release omitted the optional services overlay, a restart could load credentials or activate a previously unavailable service. Stop for review if the states disagree. Keep deployment and restart separate from the move. Once approved, a normal release uses the new bind mount. For a configuration-only cutover, pin the running image and recreate only the HTTP service.

```sh
(
set -eu
WAYGON_IMAGE=$(docker inspect --format '{{.Config.Image}}' waygon-production-server-1)
export WAYGON_IMAGE
test -n "$WAYGON_IMAGE"
test "$(docker image inspect --format '{{.Id}}' "$WAYGON_IMAGE")" = \
  "$(docker inspect --format '{{.Image}}' waygon-production-server-1)"
sh bin/compose.sh up -d --wait --wait-timeout 90 --no-build --pull never --no-deps --force-recreate server
docker inspect --format '{{range .Mounts}}{{if eq .Destination "/providers"}}{{.Source}} read-write={{.RW}}{{end}}{{end}}' waygon-production-server-1
make provider-status
curl --fail --silent --show-error --output /dev/null https://api.waygon.dev/api/health
)
```

Confirm the source is `/opt/waygon-production/env/providers`, read-write is false, and service states match the approved baseline. Investigate any difference before accepting traffic. Avoid a second restart when the release already updated the mount. Take a fresh verified backup after cutover.

## Roll back

Keep the new checkout in place until the reverse move has been verified. Stop any concurrent changes. If the forward command already restored the original path, verify it before continuing.

```sh
make migrate-providers ROLLBACK=1
make migrate-providers ROLLBACK=1 APPLY=1
make migrate-providers ROLLBACK=1 VERIFY=1
```

The second command requires `ROLL BACK PROVIDERS`. It moves the same directory back, including any changes since migration. It does not restore an earlier point in time. For content recovery use the verified backup. If the old directory has been recreated by another process, stop for review instead of overwriting it.

Return to the previously recorded, reviewed revision of the deployment tooling. After approval, recreate only the HTTP container with the recorded image and old mount when needed. Recheck health, the read-only mount and provider status. Leave database volumes, Keycloak and system services intact.

## Other private directories

Each group moves independently. The provider command never moves these directories. Preview a group with `make migrate-config GROUP=initial`, for example. The same `APPLY=1`, `VERIFY=1` and `ROLLBACK=1` flags apply. Only migrate a whole directory when all its contents belong to this checkout. Private directories must have mode `0700`, files must be owner-only, and the command never follows links.

| Group | Host | Previous directory | Project directory |
| --- | --- | --- | --- |
| `initial` | Production | `/root/.local/share/waygon/initial` | `env/accounts/initial` |
| `local` | Developer | `~/.local/share/waygon/local` | `env/accounts/local` |
| `staging` | Developer | `~/.local/share/waygon/providers` | `env/provider-staging` |
| `android` | Authorized mobile builder | `~/.local/share/waygon/android` | `env/driver/android` |
| `firebase` | Authorized mobile builder | `~/.local/share/waygon/firebase` | `env/driver/firebase` |

Account files are initial or temporary passwords. Moving them never resets a Keycloak identity. Staging files remain separate from runtime settings, and mobile build inputs never enter server images or runtime backups. Keep the checkout private, exclude `env/` from version control and avoid cleanup commands that delete ignored files. Back up signing credentials independently.

Encrypted exports, recovery keys, offline restores, retired copies and system-managed runtimes stay separate. The old application in `/opt/waygon`, its volumes, Docker, containerd and DigitalOcean agents are outside this migration.
