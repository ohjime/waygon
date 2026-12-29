#!/bin/sh
# Build outside the synchronized vault. Only the bundled browser assets return.
set -eu
case "${1:-}" in
  lint|build|test|browser) ;;
  *) echo 'Usage: sh bin/vite.sh lint|build|test|browser' >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
root=$PWD
cd src/dispatch
cache=${XDG_CACHE_HOME:-$HOME/.cache}/evertransit/dispatch-web
mkdir -p "$cache"
work=$(mktemp -d "$cache/work.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/src/dispatch"
cp "$root/bin/boundaries.mjs" "$work/bin/"
cp -R lint.mjs package.json package-lock.json tsconfig.json vite.config.ts index.html src test "$work/src/dispatch"
if [ "$1" = browser ]; then
  cp "$root/test/auth/browser.mjs" "$root/test/auth/platform.mjs" \
    "$root/test/auth/recovery.mjs" "$root/test/auth/maps.mjs" "$root/test/auth/sheets.mjs" \
    "$root/test/auth/mobile.mjs" "$root/test/auth/rides.mjs" \
    "$root/src/driver/dev/auth-bridge.cjs" "$work/src/dispatch/test/"
fi
cd "$work/src/dispatch"
npm ci --ignore-scripts --no-audit --no-fund </dev/null
if [ "$1" = browser ]; then
  ./node_modules/.bin/rolldown "$root/test/auth/driver-flow.mjs" --platform node -f esm -o test/driver-flow.mjs
  node test/browser.mjs
  exit 0
fi
npm run "$1"
if [ "$1" = build ]; then
  mkdir -p "$root/tmp"
  rm -rf "$root/tmp/dispatch-dist"
  cp -R dist "$root/tmp/dispatch-dist"
fi
