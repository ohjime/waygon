#!/bin/sh
# Only developers opt into this launcher. The binaries never invoke it.
set -eu
cd "$(dirname "$0")/.."
umask 077
if [ -e env/.env.production ] || [ "$(hostname -s)" = waygon ]; then
    echo "Run make setup on the production host. Developer setup is disabled there." >&2
    exit 1
fi

install_uv() {
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
        --max-time 60 https://astral.sh/uv/install.sh -o "$1/install.sh"
    UV_UNMANAGED_INSTALL="$1/bin" sh "$1/install.sh" >/dev/null
}
confirm() {
    [ -t 0 ] || { echo "Missing $1. Run make setup-dev in a terminal." >&2; exit 1; }
    printf 'Allow a temporary download and installation of %s? [y/N] ' "$1"
    read -r answer || exit 1
    case "$answer" in y|Y|yes|YES|Yes) ;; *) exit 1 ;; esac
}

if [ "${1:-}" = --temporary-uv ]; then
    confirm "uv from Astral"
    install_uv "$2"
    exit
fi
if command -v python3 >/dev/null && python3 -B -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
    exec python3 -B bin/setup.py setup "$@"
fi

uv=$(command -v uv || true)
tools="Python 3.13 and the setup libraries"
if [ -z "$uv" ]; then tools="uv from Astral, $tools"; fi
confirm "$tools"
work=$(mktemp -d "${TMPDIR:-/tmp}/waygon-setup-dev.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT HUP TERM
if [ -z "$uv" ]; then
    install_uv "$work"
    uv="$work/bin/uv"
fi
export UV_PYTHON_INSTALL_DIR="$work/python" UV_PYTHON_BIN_DIR="$work/bin"
"$uv" --no-cache run --no-project --isolated --python 3.13 --no-build \
    --with-requirements requirements.txt python -B bin/setup.py setup "$@"
