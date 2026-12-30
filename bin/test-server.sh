#!/bin/sh
# Real PostGIS on a private random loopback port. Never attach the demo volume.
set -eu
cd "$(dirname "$0")/../src/server"
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export POSTGRES_APP_PASSWORD=$(openssl rand -hex 24)
# Leave room for every isolated test schema and the PostgreSQL write-ahead log.
# This limit applies only to the disposable test container.
db=$(docker run -d --rm --memory=800m --memory-swap=800m \
    --tmpfs /var/lib/postgresql/data:rw,size=512m -p 127.0.0.1::5432 \
    -e POSTGRES_DB=wagon_tests -e POSTGRES_PASSWORD -e POSTGRES_APP_PASSWORD waygon-postgis:16)
trap 'docker stop -t 2 "$db" >/dev/null' EXIT
tries=0
until docker exec "$db" pg_isready -h 127.0.0.1 -U postgres -d wagon_tests >/dev/null; do
    tries=$((tries + 1))
    if [ "$tries" -ge 45 ]; then echo 'Test PostGIS startup failed' >&2; exit 1; fi
    sleep 1
done
docker exec "$db" psql -U postgres -d wagon_tests -v ON_ERROR_STOP=1 -c 'GRANT CREATE ON DATABASE wagon_tests TO wagon'
address=$(docker port "$db" 5432)
export PGHOST=127.0.0.1 PGPORT=${address##*:} PGSSLMODE=disable
export PGUSER=wagon PGPASSWORD=$POSTGRES_APP_PASSWORD PGDATABASE=wagon_tests
go test -buildvcs=false -race -count=1 ./...
