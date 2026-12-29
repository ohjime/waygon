#!/bin/sh
# Send only the executable, compiled assets and optional public street index.
set -eu
cd "$(dirname "$0")/.."
mkdir -p tmp
context=$(mktemp -d "$PWD/tmp/image.XXXXXXXX")
trap 'rm -rf "$context"' EXIT
cp -R tmp/dispatch-dist "$context/web"
for certs in /etc/ssl/certs/ca-certificates.crt /etc/ssl/cert.pem; do
    if test -s "$certs"; then cp "$certs" "$context/ca-certificates.crt"; break; fi
done
test -s "$context/ca-certificates.crt" || { echo "Install a system CA certificate bundle" >&2; exit 1; }
# Colima can run with all host directory mounts disabled.
mkdir "$context/map"
if [ -f env/map/edmonton-v2.gz ] && [ ! -L env/map/edmonton-v2.gz ]; then
    cp env/map/edmonton-v2.gz "$context/map/"
    chmod 644 "$context/map/edmonton-v2.gz"
fi
if [ -f env/map/edmonton-venues-v1.gz ] && [ ! -L env/map/edmonton-venues-v1.gz ]; then
    cp env/map/edmonton-venues-v1.gz "$context/map/"
    chmod 644 "$context/map/edmonton-venues-v1.gz"
fi
if [ -f env/map/postal-v1.zip ] && [ ! -L env/map/postal-v1.zip ]; then
    cp env/map/postal-v1.zip "$context/map/"
    chmod 644 "$context/map/postal-v1.zip"
fi
chmod 755 "$context/map"
cd src/server
GOOS=linux CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags='-s -w' -o "$context/dispatch" ./src
docker build -f ../../docker/Dockerfile -t waygon-server:local "$context"
