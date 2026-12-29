#!/bin/sh
# Fresh, disposable project. Exercise adding Keycloak to an existing app volume.
set -eu
cd "$(dirname "$0")/../.."
test ! -f env/.env.production
mkdir -p tmp
scratch=$(mktemp -d "$PWD/tmp/identity.XXXXXXXX")
export DEMO_NAME="waygon-identity-test-$$" PORT=18190
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export POSTGRES_APP_PASSWORD=$(openssl rand -hex 24)
export KC_DB_PASSWORD=$(openssl rand -hex 24)
export KC_BOOTSTRAP_ADMIN_PASSWORD=$(openssl rand -hex 24)
export KEYCLOAK_PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
dc() { sh bin/compose.sh "$@"; }
app_sql() {
    dc exec -T db sh -ec 'PGPASSWORD=$POSTGRES_APP_PASSWORD psql -h 127.0.0.1 -U wagon -d "$POSTGRES_DB" -XAt -v ON_ERROR_STOP=1'
}
cleanup() {
    if [ "$?" -ne 0 ]; then
        dc logs --tail 20 keycloak-db keycloak |
            sed -E 's/[a-f0-9]{48}/[redacted]/g' >&2
    fi
    dc down --volumes >/dev/null
    rm -rf "$scratch/members"
    rm -f "$scratch/signers.json"
    rmdir "$scratch"
}
trap cleanup EXIT
dc up -d --wait db
app_sql <<'SQL'
CREATE TABLE before_identity (id integer PRIMARY KEY);
INSERT INTO before_identity VALUES (42);
SQL
dc up -d --wait --wait-timeout 180 keycloak
probe() {
    test "$(dc port keycloak 8080)" = "127.0.0.1:$KEYCLOAK_PORT"
    python3 -B test/keycloak/check.py "http://127.0.0.1:$KEYCLOAK_PORT" "$scratch/signers.json"
}
probe
# Provision a disposable driver. A second call must leave the password and role alone.
member() {
    printf '%s\n%s\n' test-login "$1" | python3 -B docker/keycloak/provision.py --directory "$scratch" --member
}
member driver
test "$(find "$scratch/members" -type f -perm 600 | wc -l)" -eq 1
cp "$scratch/members/"*.txt "$scratch/members/first"
member driver
cmp "$scratch/members/first" "$scratch/members/"*.txt
if member dispatch-admin >/dev/null 2>&1; then
    echo 'Existing driver received a conflicting role' >&2
    exit 1
fi
if dc run --rm -T --no-deps -e KC_DB_PASSWORD=mismatch keycloak-db >/dev/null 2>&1; then
    echo 'Setup accepted or overwrote a mismatched database password' >&2
    exit 1
fi
dc exec -T db sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -XAt -v ON_ERROR_STOP=1' <<'SQL' | grep -qx t
SELECT has_database_privilege('wagon', current_database(), 'CONNECT')
   AND NOT has_database_privilege('wagon', 'open_wagon_identity', 'CONNECT')
   AND NOT has_database_privilege('wagon_identity', current_database(), 'CONNECT')
   AND has_database_privilege('wagon_identity', 'open_wagon_identity', 'CONNECT')
   AND EXISTS (SELECT FROM pg_extension WHERE extname = 'postgis');
SQL
# Simulate upgrading a realm that predates the theme. Only touch this disposable
# identity project. The production upgrade path must leave provisioning alone.
python3 -B - <<'PYTEST'
from pathlib import Path
import os
from docker.keycloak.provision import administrator, read_env

if not os.environ["DEMO_NAME"].startswith("waygon-identity-test-"):
    raise SystemExit("Expected a disposable identity project.")
admin = administrator(read_env(Path("env/.env.keycloak")))
admin("", {"loginTheme": "keycloak.v2"}, method="PUT")
assert admin("")["loginTheme"] == "keycloak.v2"
PYTEST
python3 -B docker/keycloak/provision.py --directory "$scratch/unused" --theme-only
python3 -B docker/keycloak/provision.py --directory "$scratch/unused" --theme-only
test ! -e "$scratch/unused"
probe
member driver
cmp "$scratch/members/first" "$scratch/members/"*.txt
echo 'Existing realm upgraded to the Waygon login theme without provisioning accounts.'
# Recreate the identity containers only. The original database must survive.
dc stop keycloak
dc rm -f keycloak keycloak-db
dc up -d --wait --wait-timeout 180 keycloak
probe
member driver
echo 'SELECT id FROM before_identity' | app_sql | grep -qx 42
echo 'Database isolation, repeat setup and signing key persistence passed.'
