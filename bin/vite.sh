#!/bin/sh
# Build outside the synchronized vault. Only the bundled browser assets return.
set -eu
case "${1:-}" in
  lint|build|test|browser) ;;
  *) echo 'Usage: sh bin/vite.sh lint|build|test|browser' >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
root=$PWD
cd src/dispatcher
cache=${XDG_CACHE_HOME:-$HOME/.cache}/evertransit/dispatcher-web
mkdir -p "$cache"
work=$(mktemp -d "$cache/work.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/src/dispatcher"
cp "$root/bin/boundaries.mjs" "$work/bin/"
cp -R ../shared "$work/src/shared"
cp -R lint.mjs package.json package-lock.json tsconfig.json vite.config.ts index.html src test "$work/src/dispatcher"
if [ "$1" = browser ]; then cp "$root/test/auth/browser.mjs" "$work/src/dispatcher/test/"; fi
cd "$work/src/dispatcher"
npm ci --ignore-scripts --no-audit --no-fund </dev/null
if [ "$1" = browser ]; then
  node test/browser.mjs
  exit 0
fi
npm run "$1"
if [ "$1" = build ]; then
  mkdir -p "$root/tmp"
  rm -rf "$root/tmp/dispatcher-dist"
  cp -R dist "$root/tmp/dispatcher-dist"
fi
