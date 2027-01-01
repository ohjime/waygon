# Sent as a single noninteractive sh command by the Mac. No server-side installation.
set -euC
umask 077
phase=$1 host=$2 directory=$3 record=$4 lock=$5 owner=$6 group=$7 name=$8 action=$9
shift 9
credential=$1 nonce=$2 revision=$3
history=${record%/*}
file=$directory/$name
incoming=$record/incoming-$nonce

canonical() {
    test "$(realpath -e -- "$1")" = "$1" || exit 42
}
private_dir() {
    canonical "$1"
    test -d "$1" && test "$(stat -c '%u:%a' -- "$1")" = "$owner:700" || exit 42
}
regular() {
    test ! -L "$1" && test -f "$1" && test -s "$1" &&
        test "$(stat -c %s -- "$1")" -le 65536 &&
        test "$(stat -c '%u:%a:%h' -- "$1")" = "$owner:$2:1" || exit 42
}
installed() {
    regular "$1" 440
    test "$(stat -c %g -- "$1")" = "$group" || exit 42
}
digest() {
    result=$(sha256sum < "$1") || exit 48
    printf '%s\n' "${result%% *}"
}
state() {
    if test -e "$file" || test -L "$file"; then
        installed "$file"
        digest "$file"
    else
        printf '%s\n' -
    fi
}

test "$(hostname -s)" = "$host" && test "$(id -u)" = "$owner" || exit 41
canonical "$directory"
test -d "$directory" && test "$(stat -c '%u:%g:%a' -- "$directory")" = "$owner:$group:750" || exit 42
test -f "$lock" && test ! -L "$lock" || exit 43
canonical "$lock"
exec 9<"$lock"
flock -n 9 || exit 43

if test "$phase" = check && test "$revision" = -; then
    if test -e "$file" || test -L "$file"; then
        installed "$file"
        echo present
    else
        echo absent
    fi
    exit 0
fi

if test "$phase" = prepare && test ! -e "$history" && test ! -L "$history"; then
    parent=${history%/*}
    canonical "$parent"
    test "$(stat -c %u -- "$parent")" = "$owner" || exit 42
    test -z "$(find "$parent" -maxdepth 0 -perm /022 -print)" || exit 42
    mkdir -m 700 -- "$history"
fi
private_dir "$history"
if test "$phase" != prepare; then
    private_dir "$record"
fi
if test "$phase" = check; then
    if test -e "$record/rolled-back"; then
        echo rolled-back
    elif test ! -e "$record/after"; then
        echo incomplete
    else
        regular "$record/after" 600
        actual=$(state)
        if test "$actual" = "$(cat "$record/after")"; then echo matches; else echo changed; fi
    fi
    exit 0
fi
if test "$phase" = cleanup || test "$phase" = commit; then
    regular "$record/transaction" 600
    test "$(cat "$record/transaction")" = "$nonce" || exit 48
    if test "$phase" = cleanup; then
        rm -f -- "$incoming"
        echo clean
        exit 0
    fi
fi

actual=$(state)
if test "$phase" = prepare || test "$phase" = commit; then
    read -r approved
    read -r companion
    if test "$name" != "$credential"; then
        installed "$directory/$credential"
        test "$(digest "$directory/$credential")" = "$companion" || exit 47
    fi
fi
if test "$phase" = prepare; then
    case "$action" in
        create) test "$actual" = - || exit 44 ;;
        replace) test "$actual" != - || exit 45 ;;
        *) exit 42 ;;
    esac
    mkdir -m 700 -- "$record" || exit 46
    printf '%s\n' "$actual" > "$record/before"
    printf '%s\n' "$nonce" > "$record/transaction"
    echo ready
    exit 0
fi

regular "$record/before" 600
before=$(cat "$record/before")
case "$phase" in
    commit)
        test "$actual" = "$before" || exit 48
        regular "$incoming" 600
        test "$(digest "$incoming")" = "$approved" || exit 48
        if test "$before" != -; then
            cat "$file" > "$record/previous"
            test "$(digest "$record/previous")" = "$before" || exit 48
        fi
        source=$incoming
        expected=$approved
        ;;
    rollback)
        test ! -e "$record/rolled-back" && test -f "$record/after" || exit 49
        regular "$record/after" 600
        test "$actual" != - && test "$actual" = "$(cat "$record/after")" || exit 49
        if test "$before" != -; then
            regular "$record/previous" 600
            test "$(digest "$record/previous")" = "$before" || exit 49
        fi
        cat "$file" > "$record/withdrawn"
        test "$(digest "$record/withdrawn")" = "$actual" || exit 49
        source=$record/previous
        expected=$before
        ;;
    *) exit 42 ;;
esac

# Only the selected destination is published. Leave a usable receipt even if
# the SSH session closes after the atomic filesystem operation.
if test "$expected" = -; then
    test "$phase" = rollback && test "$(state)" = "$actual" || exit 49
    rm -- "$file"
else
    temp=$(mktemp "$directory/.integration-XXXXXXXX")
    trap 'rm -f -- "$temp"' EXIT
    cat "$source" >| "$temp"
    test "$(digest "$temp")" = "$expected" || exit 48
    chgrp "$group" "$temp"
    chmod 0440 "$temp"
    installed "$temp"
    test "$(state)" = "$actual" || exit 48
    if test "$phase" = commit; then
        printf '%s\n' "$expected" > "$record/after"
        rm -- "$incoming"
    fi
    if test "$actual" = -; then
        ln -T -- "$temp" "$file"
        rm -- "$temp"
    else
        mv -fT -- "$temp" "$file"
    fi
    trap - EXIT
fi
test "$(state)" = "$expected" || exit 48
if test "$phase" = rollback; then
    printf '%s\n' done > "$record/rolled-back"
    echo restored
else
    echo stored
fi
