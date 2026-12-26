#!/bin/sh
# Separate Compose project, ports and PG volume. Leave the development demo running.
set -eu
cd "$(dirname "$0")/../.."
export DEMO_NAME="evertransit-check-$$" PORT=18190
cleanup() { sh bin/compose.sh down --volumes >/dev/null; }
trap cleanup EXIT
sh bin/compose.sh up --no-build -d
PYTHONPATH="$PWD/bin" python3 -B test/auth/check.py "$DEMO_NAME"
