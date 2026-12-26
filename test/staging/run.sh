#!/bin/sh
# Run the actual release in a disposable project. Never target the development DB.
set -eu
cd "$(dirname "$0")/../.."
root=$PWD
archive=output/release/open-wagon-examples-linux-amd64.tar.gz
digest=$(shasum -a 256 "$archive" | cut -d' ' -f1)
grep -Fq "$digest" output/markdown/open-wagon-skydive-handoff.md
mkdir -p tmp
work=$(mktemp -d "$root/tmp/staging.XXXXXXXX")
export DEMO_NAME="open-wagon-stage-check-$$" PORT=18190
unset POSTGRES_USER POSTGRES_DB POSTGRES_PASSWORD POSTGRES_APP_PASSWORD
unset KEYCLOAK_PORT KEYCLOAK_MEMORY_LIMIT KC_DB_PASSWORD KC_BOOTSTRAP_ADMIN_USERNAME KC_BOOTSTRAP_ADMIN_PASSWORD
release=$work/open-wagon-examples
cleanup() {
    if [ -f "$release/env/.env.keycloak" ]; then
        (cd "$release" && sh bin/compose.sh down --volumes)
    fi
    rm -rf "$work"
}
trap cleanup EXIT
tar -xzf "$archive" -C "$work"
cd "$release"
test ! -e env/.env && test ! -e env/.env.keycloak
file app/dispatch | grep 'ELF 64-bit.*x86-64'
sh bin/staging.sh build
sh bin/staging.sh up
sh bin/staging.sh verify
(cd "$root" && PYTHONPATH="$root/bin" python3 -B test/auth/check.py "$DEMO_NAME")
sh bin/compose.sh stop
sh bin/staging.sh up
sh bin/staging.sh verify
sh bin/compose.sh exec -T db psql -U wagon -d open_wagon -XAt -v ON_ERROR_STOP=1 \
    -c 'SELECT count(*) FROM accounts;' | grep -qx 2
echo 'Packaged staging restart preserved both accounts and the realm signing keys.'
