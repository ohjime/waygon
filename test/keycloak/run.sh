#!/bin/sh
# Fresh, disposable project. Exercise adding Keycloak to an existing app volume.
set -eu
cd "$(dirname "$0")/../.."
mkdir -p tmp
scratch=$(mktemp -d "$PWD/tmp/identity.XXXXXXXX")
export DEMO_NAME="open-wagon-identity-test-$$"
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
        dc --profile keycloak logs --tail 20 keycloak-db keycloak |
            sed -E 's/[a-f0-9]{48}/[redacted]/g' >&2
    fi
    dc --profile keycloak down --volumes >/dev/null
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
# Recreate the identity containers only. The original database must survive.
dc stop keycloak
dc rm -f keycloak keycloak-db
dc up -d --wait --wait-timeout 180 keycloak
probe
echo 'SELECT id FROM before_identity' | app_sql | grep -qx 42
echo 'Database isolation, repeat setup and signing key persistence passed.'
