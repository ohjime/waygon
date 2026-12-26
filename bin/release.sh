#!/bin/sh
# Internal second half of make docker-deploy. All long-lived secrets stay outside images.
set -eu
umask 077
test -f env/.env.production
test "$(git rev-parse HEAD)" = "$1"
test "$(hostname -s)" = waygon
test "$PWD" = /opt/waygon-production
test -z "$(git status --porcelain)"
dc() { sh bin/compose.sh "$@"; }

export WAYGON_IMAGE="waygon-server:$1"
python3 -B bin/setup_env.py --production
docker build -t "$WAYGON_IMAGE" -f docker/Dockerfile.production .
docker build -t waygon-postgis:16 docker/db
docker build --target provision -t waygon-identity-db:local docker/keycloak
docker build -t waygon-keycloak:local docker/keycloak
dc config --quiet
dc run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile
dc up -d --wait --wait-timeout 240 --no-build keycloak
if [ ! -f env/.accounts-ready ]; then
    python3 -B docker/keycloak/provision.py --directory "$HOME/.local/share/waygon/initial"
    touch env/.accounts-ready
fi
dc up -d --wait --wait-timeout 240 --no-build
dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile
# Only record a release after it is reachable through the TLS gateway.
for url in https://api.waygon.dev/api/health https://dispatch.waygon.dev/ https://auth.waygon.dev/realms/waygon/.well-known/openid-configuration; do
    curl --fail --silent --show-error --retry 18 --retry-delay 5 --retry-all-errors \
        --connect-timeout 5 --max-time 10 --output /dev/null "$url"
done
sed -i "s|^WAYGON_IMAGE=.*|WAYGON_IMAGE=$WAYGON_IMAGE|" env/.env.production
echo "Deployed $1 on Waygon."
dc ps --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}'
