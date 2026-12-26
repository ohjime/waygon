#!/bin/sh
# Run only inside a verified, unpacked Open Wagon staging release.
set -eu
umask 077
cd "$(dirname "$0")/.."
if [ ! -f app/dispatch ]; then
    echo 'Use this command in the extracted staging package.' >&2
    exit 1
fi
dc() { sh bin/compose.sh "$@"; }
case "${1:-}" in
    build)
        python3 -B bin/setup_env.py --keycloak
        dc config --quiet
        docker build -t open-wagon-examples-postgis:16 docker/db
        docker build --platform linux/amd64 -t open-wagon-examples-go:stage2 app
        docker build --target provision -t open-wagon-examples-identity-db:stage2 src/keycloak
        docker build -t open-wagon-examples-keycloak:stage2 src/keycloak
        ;;
    up)
        dc up --no-build -d --wait --wait-timeout 240
        dc ps -a
        ;;
    verify)
        for job in release keycloak-db; do
            state=$(docker inspect --format '{{.State.Status}}/{{.State.ExitCode}}' "$(dc ps -aq "$job")")
            echo "$job $state"
            test "$state" = exited/0
        done
        test "$(dc port server 8090)" = "127.0.0.1:${PORT:-8190}"
        test "$(dc port keycloak 8080)" = "127.0.0.1:18192"
        test "$(docker inspect --format '{{.HostConfig.Memory}}' "$(dc ps -q keycloak)")" = 2000000000
        for service in db server keycloak; do
            docker port "$(dc ps -q "$service")"
        done
        dc exec -T db psql -U wagon -d open_wagon -XAt -v ON_ERROR_STOP=1 <<'SQL' | grep -qx t
SELECT has_database_privilege('wagon', current_database(), 'CONNECT')
   AND NOT has_database_privilege('wagon', 'open_wagon_identity', 'CONNECT')
   AND NOT has_database_privilege('wagon_identity', current_database(), 'CONNECT')
   AND has_database_privilege('wagon_identity', 'open_wagon_identity', 'CONNECT')
   AND EXISTS (SELECT FROM pg_extension WHERE extname = 'postgis')
   AND to_regclass('public.accounts') IS NOT NULL;
SQL
        python3 -B test/keycloak/check.py http://127.0.0.1:18192 env/staging-signers.json
        echo 'Staging jobs, bindings, memory cap and database permissions passed.'
        ;;
    *)
        echo 'Usage: sh bin/staging.sh build|up|verify' >&2
        exit 2
        ;;
esac
