#!/bin/sh
# Same entry point from a developer's checkout and over SSH on the Droplet.
set -eu
cd "$(dirname "$0")/.."
fail() { echo "$*" >&2; exit 1; }

rebuild=${REBUILD:-0}
case "$rebuild" in 0|1) ;; *) fail 'REBUILD must be 0 or 1.' ;; esac
branch=${BRANCH:-$(git branch --show-current)}
case "$branch" in ''|-*|*[!a-zA-Z0-9._/-]*) fail 'Invalid branch.';; esac
git check-ref-format --branch "$branch" >/dev/null || fail 'Invalid branch.'
case "$(git remote get-url origin)" in
    https://github.com/ohjime/waygon.git|git@github.com:ohjime/waygon.git) ;;
    *) fail 'Expected origin ohjime/waygon. Check this checkout before deploying.' ;;
esac
test -z "$(git status --porcelain)" || fail 'Commit your changes or move unrelated work to a separate checkout first.'

if [ ! -f env/.env.production ]; then
    test "$(git branch --show-current)" = "$branch" || fail 'Deploy from the matching local branch.'
    sh bin/verify-setup.sh
    revision=$(git rev-parse HEAD)
    test "$(git ls-remote --exit-code origin "refs/heads/$branch" | cut -f1)" = "$revision" ||
        fail 'Push the reviewed commit first. The branch on GitHub does not match HEAD.'
    exec ssh -nT -o BatchMode=yes -o StrictHostKeyChecking=yes -o RemoteCommand=none waygon \
        "cd /opt/waygon-production && test -f env/.env.production && make docker-deploy BRANCH=$branch EXPECTED_REVISION=$revision REBUILD=$rebuild"
fi

test "$(hostname -s)" = waygon || fail 'Expected the dedicated Waygon host.'
test "$PWD" = /opt/waygon-production || fail 'Expected /opt/waygon-production.'
exec 9>env/.deploy.lock
flock -n 9 || fail 'A release is already running.'
# Execute the just-fetched release script only after the branch fast-forwards.
{
    export GIT_TERMINAL_PROMPT=0
    git fetch origin --prune
    target=$(git rev-parse --verify "refs/remotes/origin/$branch^{commit}")
    test "${EXPECTED_REVISION:-$target}" = "$target" || fail 'Remote branch changed during deployment.'
    git switch "$branch"
    git merge --ff-only "$target"
    test "$(git rev-parse HEAD)" = "$target" || fail 'The server has unpushed commits.'
    exec sh bin/release.sh "$target"
}
