#!/bin/sh
# Export from Go without opening a database or starting an HTTP server.
set -eu
cd "$(dirname "$0")/.."
root=$PWD
cache=${XDG_CACHE_HOME:-$HOME/.cache}/evertransit/dispatch-web
mkdir -p "$cache"
work=$(mktemp -d "$cache/schema.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
(cd src/server && go run -buildvcs=false ./src openapi) > "$work/openapi.json"
cp src/dispatch/codegen/package*.json "$work"
cd "$work"
npm ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/openapi-typescript openapi.json -o examples.d.ts
sync_file() {
    if [ "$1" = write ]; then
        mkdir -p "$(dirname "$root/$3")"
        cp "$2" "$root/$3"
    elif ! cmp -s "$2" "$root/$3"; then
        echo "$3 is stale. Run make generate." >&2
        exit 1
    fi
}
sync_file "$1" openapi.json src/server/openapi.json
sync_file "$1" examples.d.ts src/dispatch/src/core/generated/examples.d.ts
sync_file "$1" examples.d.ts src/driver/src/core/generated/api.d.ts
