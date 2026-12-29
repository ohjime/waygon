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
# Server access is read-only. This directory stays outside the repository and Docker build context.
install -d -m 0750 -o root -g 65532 /opt/waygon-providers
# The read-only civic map is cached separately from application releases.
python3 -B bin/edmonton.py --ensure
# BuildKit can emit a new manifest even for cached layers. Key the local images
# by their Git inputs to avoid restarting PostgreSQL and Keycloak on app updates.
inputs() { git ls-tree -r HEAD -- "$@" | git hash-object --stdin; }
build() {
    target_image=$1
    cached_image="${target_image%:*}:inputs-$2"
    shift 2
    if [ "${REBUILD:-0}" = 1 ]; then
        docker build --pull=false --no-cache -t "$cached_image" "$@"
    elif ! docker image inspect "$cached_image" >/dev/null 2>&1; then
        docker build -t "$cached_image" "$@"
    else
        echo "Reusing $target_image"
    fi
    docker image tag "$cached_image" "$target_image"
}

build "$WAYGON_IMAGE" "$(inputs docker/Dockerfile.production docker/Dockerfile.production.dockerignore \
    bin/boundaries.mjs src/server/go.mod src/server/go.sum src/server/src src/dispatch)" -f docker/Dockerfile.production .
build waygon-postgis:16 "$(inputs docker/db)" docker/db
build waygon-identity-db:local "$(inputs docker/db docker/keycloak/Dockerfile docker/keycloak/.dockerignore \
    docker/keycloak/bootstrap.sql)" --target provision docker/keycloak
build waygon-keycloak:local "$(inputs docker/keycloak/Dockerfile docker/keycloak/.dockerignore \
    docker/keycloak/waygon-realm.json docker/keycloak/theme)" docker/keycloak
dc config --quiet
dc run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile
dc up -d --wait --wait-timeout 240 --no-build keycloak
if [ ! -f env/.accounts-ready ]; then
    python3 -B docker/keycloak/provision.py --directory "$HOME/.local/share/waygon/initial"
    touch env/.accounts-ready
else
    # Startup import skips existing realms. Do not provision users again on upgrades.
    python3 -B docker/keycloak/provision.py --theme-only
fi
dc up -d --wait --wait-timeout 240 --no-build
dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile
# Only record a release after it is reachable through the TLS gateway.
for url in https://waygon.dev/ https://api.waygon.dev/api/health https://dispatch.waygon.dev/ https://auth.waygon.dev/realms/waygon/.well-known/openid-configuration; do
    curl --fail --silent --show-error --location --proto "=https" --max-redirs 2 --retry 18 --retry-delay 5 --retry-all-errors \
        --connect-timeout 5 --max-time 10 --output /dev/null "$url"
done
sed -i "s|^WAYGON_IMAGE=.*|WAYGON_IMAGE=$WAYGON_IMAGE|" env/.env.production
echo "Deployed $1 on Waygon."
dc ps --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}'
