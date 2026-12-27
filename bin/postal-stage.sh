#!/bin/sh
# Stage only the reviewed public boundary index. Deployment mounts it read-only.
set -eu
cd "$(dirname "$0")/.."
index=env/map/postal-v1.zip
test -f "$index" && test ! -L "$index" || { echo 'Run make postal-index first.' >&2; exit 1; }
digest=$(sha256sum "$index" | cut -d' ' -f1)
test "$digest" = '21c9e8f77eae3c2249f78de273da98a8dc165ef6cd817278f56f91b9c9f9b365' ||
    { echo 'Boundary edition changed. Check both sources before staging.' >&2; exit 1; }
ssh -T -o RemoteCommand=none -o StrictHostKeyChecking=yes -o BatchMode=yes waygon "
set -eu
cd /opt/waygon-production
test -f env/.env.production
test \"\$(hostname -s)\" = waygon
exec 9>env/.deploy.lock
flock -n 9
test ! -L env/map
mkdir -p env/map
temp=\$(mktemp env/map/.postal-XXXXXXXX)
trap 'rm -f \"\$temp\"' EXIT
cat > \"\$temp\"
echo '$digest  '\"\$temp\" | sha256sum -c -
chmod 644 \"\$temp\"
test ! -L $index
if test ! -e $index; then mv \"\$temp\" $index; fi
echo '$digest  $index' | sha256sum -c -
" < "$index"
