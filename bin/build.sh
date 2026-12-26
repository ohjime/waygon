#!/bin/sh
# Send only the executable and compiled assets to the Docker daemon.
set -eu
cd "$(dirname "$0")/.."
mkdir -p tmp
context=$(mktemp -d "$PWD/tmp/image.XXXXXXXX")
trap 'rm -rf "$context"' EXIT
mkdir "$context/data"
touch "$context/data/.keep"
cp -R tmp/dispatcher-dist "$context/web"
cd src/server
GOOS=linux CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags='-s -w' -o "$context/dispatch" ./src
docker build -f ../../docker/Dockerfile -t evertransit-local:v1 "$context"
