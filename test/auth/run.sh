#!/bin/sh
# Separate local database and disposable identities for real browser and device flows.
set -eu
cd "$(dirname "$0")/../.."
test ! -f env/.env.production
umask 077
scratch=$(mktemp -d)
export DEMO_NAME="waygon-check-$$" PORT=18190 KEYCLOAK_PORT=18192
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export POSTGRES_APP_PASSWORD=$(openssl rand -hex 24)
export KC_DB_PASSWORD=$(openssl rand -hex 24)
export KC_BOOTSTRAP_ADMIN_PASSWORD=$(openssl rand -hex 24)
export SESSION_KEY=$(openssl rand -hex 32)
export WAYGON_CREDENTIAL_DIR="$scratch"
cleanup() {
    sh bin/compose.sh down --volumes >/dev/null
    rm -rf "$scratch"
}
trap cleanup EXIT
sh bin/compose.sh up -d --wait --wait-timeout 240 --no-build
python3 -B docker/keycloak/provision.py --directory "$scratch"
if [ -f env/map/edmonton-venues-v1.gz ] && [ -f env/map/edmonton-v2.gz ]; then export WAYGON_TEST_MAP=1; fi
if [ -f env/map/postal-v1.zip ]; then export WAYGON_POSTAL_CHECK=1; fi
sh bin/vite.sh browser
