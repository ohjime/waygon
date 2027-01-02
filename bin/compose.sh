#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
providers="$PWD/env/providers"
if [ -L env ] || [ -L "$providers" ] || [ -L "$providers/services.env" ]; then
    echo 'Refusing a linked environment or provider path.' >&2
    exit 1
fi
if [ -f env/.env.production ]; then
    if [ -n "${DEMO_NAME:-}" ]; then echo "Local projects need their own checkout." >&2; exit 1; fi
    project=waygon-production
    if [ -e /opt/waygon-providers ] || [ -L /opt/waygon-providers ] || [ ! -d "$providers" ]; then
        echo 'Production requires env/providers. Review make migrate-providers before continuing.' >&2
        exit 1
    fi
    overlay=docker/production.yml
else
    local_project=$(sed -n 's/^WAYGON_LOCAL_PROJECT=//p' env/.env)
    project=${DEMO_NAME:-${local_project:-evertransit-demo}}
    if [ "$project" = waygon-production ]; then echo "Use a separate local project." >&2; exit 1; fi
    overlay=docker/local.yml
    # Local VMs need no host mounts. Never load real switches in a disposable project.
    export WAYGON_ACTIVATION_JSON=
    if [ -z "${DEMO_NAME:-}" ] && [ -f "$providers/activation.json" ]; then
        WAYGON_ACTIVATION_JSON=$(cat "$providers/activation.json")
    fi
fi
if [ -z "${DEMO_NAME:-}" ] && [ -f "$providers/services.env" ]; then
    export WAYGON_SERVICES_ENV="$providers/services.env"
    set -- -f docker/services.yml "$@"
fi
set -- -f docker/docker-compose.yml -f docker/keycloak.yml -f "$overlay" "$@"
if [ "$overlay" = docker/production.yml ]; then
    set -- --env-file env/.env.production "$@"
fi
set -- --project-directory . --project-name "$project" --env-file env/.env --env-file env/.env.keycloak "$@"
if docker compose version >/dev/null 2>&1; then
    exec docker compose "$@"
fi
exec docker-compose "$@"
