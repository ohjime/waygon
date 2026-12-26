#!/bin/sh
# Use Docker Desktop's plugin or the standalone Homebrew Compose command.
set -eu
cd "$(dirname "$0")/.."
defaults=env/.env.dev.example
if [ -f env/.env ]; then defaults=env/.env; fi
set -- --project-directory . --project-name "${DEMO_NAME:-evertransit-demo}" \
    --env-file "$defaults" -f docker/docker-compose.yml "$@"
if docker compose version >/dev/null 2>&1; then
    exec docker compose "$@"
fi
exec docker-compose "$@"
