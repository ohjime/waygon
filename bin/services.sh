#!/bin/sh
# Read only redacted provider status or toggle the optional Google map.
# Scope every operation to the production checkout on the Waygon host.
set -eu
cd "$(dirname "$0")/.."
action=${1:-status}
case "$action" in status|maps-on|maps-off) ;; *) echo "Use status, maps-on or maps-off." >&2; exit 2;; esac
if [ ! -f env/.env.production ]; then
    exec ssh -nT -o BatchMode=yes -o StrictHostKeyChecking=yes -o RemoteCommand=none waygon \
        "cd /opt/waygon-production && test -f env/.env.production && sh bin/services.sh $action"
fi
test "$(hostname -s)" = waygon
test "$PWD" = /opt/waygon-production
dc() { sh bin/compose.sh "$@"; }
exec 9>env/.deploy.lock
flock -n 9 || { echo "Wait for the active deployment." >&2; exit 1; }
if [ "$action" != status ]; then
    python3 -B bin/maps_switch.py "$action"
    # Configuration is loaded once, so replace only the HTTP server, keeping
    # the current release image and the database and identity processes.
    dc up -d --wait --wait-timeout 90 --no-build --no-deps --force-recreate server
fi
dc exec -T server /dispatch providers | python3 -Bc '
import json,sys
config=json.load(sys.stdin)
for name in ("maps","email","sms","push","payment"):
    c=config[name]
    state="ON" if c["enabled"] else "configured, off" if c["configured"] else "incomplete, off" if c["credential"] else "not configured, off"
    if name=="payment" and c["enabled"]:
        state+=" (live)" if config["livePayments"] else " (sandbox)"
    print("{:8} {:26} {}".format(name, c["provider"], state))
if sys.argv[1]!="status" and config["maps"]["enabled"]!=(sys.argv[1]=="maps-on"):
    sys.exit("Google Maps did not reach the requested state. Check the restricted browser key.")
' "$action"
