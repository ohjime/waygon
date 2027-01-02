#!/bin/sh
# Keep activation, check, reset and unattended setup independent of terminal packages.
set -eu
cd "$(dirname "$0")/.."
umask 077

run_installed() {
    exec python3 -B bin/setup.py setup "$@"
}

for flag in "$@"; do
    case "$flag" in --from-env|--non-interactive|--help|-h) run_installed "$@" ;; esac
done
if ! [ -t 0 ] || ! [ -t 1 ] || ! [ -t 2 ] || [ -n "${NO_COLOR:-}" ]; then
    run_installed "$@"
fi
case "${TERM:-}" in ''|dumb|unknown) run_installed "$@" ;; esac

python=$(command -v python3 || true)
if [ -n "$python" ] && "$python" -B bin/setup_terminal.py >/dev/null 2>&1; then
    run_installed "$@"
fi

# The operator chooses whether to install anything. Never modify their active environment.
uv=$(command -v uv || true)
runtime=
if [ -z "$python" ] || ! "$python" -B -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
    runtime=" Python 3.13,"
fi
packages="Rich, Textual and Typer"
if [ -z "$uv" ]; then
    packages="uv from Astral,$runtime $packages"
elif [ -n "$runtime" ]; then
    packages="Python 3.13, $packages"
fi
printf '\033[1mOpenWagon setup\033[0m\n'
printf '   The full terminal interface needs %s.\n' "$packages"
printf '   Setup removes its temporary tools on exit. Existing installations stay in place.\n'
if [ -n "$python" ]; then
    printf '   Press Enter to use basic prompts instead.\n'
fi
printf '   Allow a temporary download and installation? [y/N] '
read -r answer || exit 1
export WAYGON_SETUP_HEADING_SHOWN=1
case "$answer" in
    y|Y|yes|YES|Yes) ;;
    *) if [ -n "$python" ]; then export NO_COLOR=1; run_installed "$@"; fi
       echo 'Python is required. Setup stopped without installing anything.' >&2
       exit 1 ;;
esac

work=$(mktemp -d "${TMPDIR:-/tmp}/waygon-setup.XXXXXXXX")
worker=
cleanup() {
    if [ -n "$worker" ]; then
        kill "$worker" 2>/dev/null || true
        wait "$worker" 2>/dev/null || true
    fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 129' HUP
trap 'exit 143' TERM
prepare() {
    title=$1
    shift
    "$@" </dev/null >/dev/null 2>&1 &
    worker=$!
    while kill -0 "$worker" 2>/dev/null; do
        for frame in ⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏; do
            printf '\r\033[36m%s %s\033[0m' "$frame" "$title"
            sleep 0.1
            kill -0 "$worker" 2>/dev/null || break
        done
    done
    if ! wait "$worker"; then
        worker=
        printf '\r\033[K✗ %s failed. See SETUP.md for manual setup.\n' "$title" >&2
        exit 1
    fi
    worker=
    printf '\r\033[K\033[1;32m✓ %s\033[0m\n' "$title"
}

if [ -z "$uv" ]; then
    prepare "Downloading the uv installer from Astral" curl -fsSL --proto '=https' --proto-redir '=https' \
        --max-time 60 https://astral.sh/uv/install.sh -o "$work/install.sh"
    prepare "Preparing temporary uv" env UV_UNMANAGED_INSTALL="$work/bin" sh "$work/install.sh"
    uv="$work/bin/uv"
fi
if [ -n "$runtime" ]; then
    prepare "Preparing temporary Python 3.13" env UV_PYTHON_INSTALL_DIR="$work/python" \
        UV_PYTHON_BIN_DIR="$work/bin" "$uv" --no-cache venv --no-project --python 3.13 "$work/env"
else
    prepare "Preparing the setup environment" "$uv" --no-cache venv --no-project \
        --no-python-downloads --python "$python" "$work/env"
fi
prepare "Preparing Rich, Textual and Typer" "$uv" --no-cache pip install --no-build \
    --no-python-downloads --python "$work/env/bin/python" -r requirements.txt
"$work/env/bin/python" -B bin/setup.py setup "$@"
