#!/bin/sh
# Run a disposable copy with the same resource limits. Restore the demo on exit.
set -eu
cd "$(dirname "$0")/../.."
resume=$(docker inspect --format '{{.State.Running}}' evertransit-demo 2>/dev/null || true)
export DEMO_NAME="evertransit-check-$$" PORT=18190
DEMO_VOLUME=$(docker volume create)
export DEMO_VOLUME
cleanup() {
    sh bin/compose.sh down >/dev/null
    docker volume rm "$DEMO_VOLUME" >/dev/null
    if [ "$resume" = true ]; then docker start evertransit-demo >/dev/null; fi
}
trap cleanup EXIT
if [ "$resume" = true ]; then docker stop evertransit-demo >/dev/null; fi
sh bin/compose.sh up -d
PYTHONPATH="$PWD/bin" python3 -B test/auth/check.py "$DEMO_NAME"
