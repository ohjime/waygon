#!/bin/sh
# Use Docker Desktop's plugin or the standalone Homebrew Compose command.
set -eu
cd "$(dirname "$0")/.."
defaults=env/.env.dev.example
if [ -f env/.env ]; then defaults=env/.env; fi
# Include the optional identity services when their overlay is present.
if [ -f docker/keycloak.yml ]; then set -- -f docker/keycloak.yml "$@"; fi
set -- --env-file "$defaults" -f docker/docker-compose.yml "$@"
# Only the identity startup needs its secrets. Base values always win collisions.
if [ "${OPEN_WAGON_KEYCLOAK:-}" = 1 ]; then set -- --env-file env/.env.keycloak "$@"; fi
set -- --project-directory . --project-name "${DEMO_NAME:-evertransit-demo}" \
    "$@"
if docker compose version >/dev/null 2>&1; then
    exec docker compose "$@"
fi
exec docker-compose "$@"
