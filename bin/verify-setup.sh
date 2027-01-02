#!/bin/sh
# This check also runs on Waygon. It must not build, install or download anything.
set -efu
cd "$(dirname "$0")/.."
fail() { echo "$*" >&2; exit 1; }

if [ "$#" -eq 0 ]; then
    set -- bin/setup-linux-x86_64 bin/setup-darwin-arm64
fi
checksum() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$@"
    else
        shasum -a 256 "$@"
    fi
}

for binary do
    [ -f "$binary" ] && [ -x "$binary" ] && [ ! -L "$binary" ] ||
        fail "Missing executable $binary. Restore the matching build or use make setup-dev on a developer machine."
    [ -f "$binary.sha256" ] || fail "Missing $binary.sha256. Restore the matching build."
    # Compare the complete list so a truncated manifest cannot omit a changed input.
    expected=$(cat "$binary.sha256")
    actual=$(checksum "$binary" bin/setup.inputs $(cat bin/setup.inputs)) ||
        fail "Cannot verify $binary. Check the setup sources."
    [ "$actual" = "$expected" ] ||
        fail "$binary is stale or damaged. Rebuild on the development host and commit the executable and its checksums. See SETUP.md."
done
