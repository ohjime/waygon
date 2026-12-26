#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
project=${DEMO_NAME:-evertransit-demo}
if [ -f env/.env.production ]; then
    if [ -n "${DEMO_NAME:-}" ]; then echo "Local projects need their own checkout." >&2; exit 1; fi
    project=waygon-production
    set -- --env-file env/.env.production -f docker/docker-compose.yml -f docker/keycloak.yml -f docker/production.yml "$@"
else
    set -- -f docker/docker-compose.yml -f docker/keycloak.yml -f docker/local.yml "$@"
fi
set -- --project-directory . --project-name "$project" --env-file env/.env --env-file env/.env.keycloak "$@"
if docker compose version >/dev/null 2>&1; then
    exec docker compose "$@"
fi
exec docker-compose "$@"
