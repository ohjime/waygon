"""Opt-in, metadata-only migration of one private directory. Never restart a service."""
import argparse
import ctypes
import os
from pathlib import Path
import stat
import sys

from config_paths import LEGACY_PROVIDERS, ROOT, SERVER_GID, config_lock, keep_private, require_production
from reset_services import MANAGED
from service_config import ConfigError


# Fixed locations only. No user-supplied path is accepted by the command.
TARGETS = {
    "providers": "providers", "initial": "accounts/initial", "local": "accounts/local",
    "staging": "provider-staging", "android": "driver/android", "firebase": "driver/firebase",
}


def require(ok, message):
    if not ok:
        raise ConfigError(message)


def locations(group):
    live = group in ("providers", "initial")
    if live:
        require_production()
    else:
        require(not (ROOT / "env/.env.production").exists(), "Use a developer checkout for this group.")
    if group == "providers":
        old = LEGACY_PROVIDERS
    else:
        base = Path("/root") if live else Path.home()
        old = base / ".local/share/waygon" / ("providers" if group == "staging" else group)
    return old, ROOT / "env" / TARGETS[group]


def check_path(path):
    require(not any(p.is_symlink() for p in (path, *path.parents)), "Refusing a linked configuration path.")
    parent = path.parent
    # Some new groups have one private parent (accounts or driver) to create.
    if not parent.exists():
        parent = parent.parent
    require(parent.is_dir(), "Missing parent directory.")
    info = parent.stat()
    require(info.st_uid == os.geteuid() and not info.st_mode & 0o022,
            f"Unsafe parent {parent}. It must belong to the operator and allow only that owner to write.")
    return info.st_dev


def snapshot(directory, group):
    """No file opens, credential parsing, hashes or secret-bearing diagnostics."""
    result = {}
    expected_uid = os.geteuid()
    provider = group == "providers"

    def visit(path):
        record = path.lstat()
        mode = stat.S_IMODE(record.st_mode)
        require(record.st_uid == expected_uid, "Unexpected owner. Review metadata before migrating.")
        if stat.S_ISDIR(record.st_mode):
            if provider:
                require(path == directory and mode == 0o750 and record.st_gid == SERVER_GID,
                        "Expected one provider directory with mode 0750 and server group.")
            else:
                require(mode == 0o700, "Expected private directories with mode 0700.")
            for child in path.iterdir():
                visit(child)
        else:
            require(stat.S_ISREG(record.st_mode) and record.st_nlink == 1,
                    "Refusing a link, special file or shared inode.")
            if provider:
                require(path.name in MANAGED, "Unexpected provider file. Review the source before migrating.")
            if provider and path.suffix == ".json":
                require(mode in (0o440, 0o640) and record.st_gid == SERVER_GID,
                        "Expected server-readable JSON with a private group.")
            else:
                require(mode in (0o400, 0o600), "Expected owner-only private files.")
        result[path.relative_to(directory)] = (
            record.st_dev, record.st_ino, record.st_mode, record.st_uid,
            record.st_gid, record.st_nlink, record.st_size, record.st_mtime_ns,
        )

    require(directory.is_dir() and not directory.is_symlink(), "Expected a real configuration directory.")
    visit(directory)
    return result


def rename_exclusive(source, destination):
    # os.rename can silently overwrite an empty directory. Use an exclusive,
    # same-filesystem rename with no copy, merge, delete or overwrite fallback.
    libc = ctypes.CDLL(None, use_errno=True)
    src, dst = os.fsencode(source), os.fsencode(destination)
    if sys.platform == "linux" and hasattr(libc, "renameat2"):
        result = libc.renameat2(-100, src, -100, dst, 1)  # AT_FDCWD, RENAME_NOREPLACE
    elif sys.platform == "darwin" and hasattr(libc, "renamex_np"):
        result = libc.renamex_np(src, dst, 4)  # RENAME_EXCL
    else:
        raise ConfigError("Exclusive directory rename is unavailable on this host.")
    if result != 0:
        raise ConfigError("Exclusive rename failed. Check for a conflicting path, mount or permission change.")


def move(source, destination, group, expected):
    require(check_path(source) == check_path(destination), "Both directories must be on one filesystem.")
    require(not destination.exists(), "Destination already exists. Never merge credential directories.")
    require(snapshot(source, group) == expected, "Source changed after the preview. Start over.")
    destination.parent.mkdir(mode=0o700, exist_ok=True)
    rename_exclusive(source, destination)
    try:
        require(not source.exists() and not source.is_symlink()
                and snapshot(destination, group) == expected,
                "The moved directory did not match the original metadata.")
    except (OSError, ConfigError, KeyboardInterrupt):
        try:
            rename_exclusive(destination, source)
            require(snapshot(source, group) == expected, "Restoration could not be verified.")
        except (OSError, ConfigError):
            raise ConfigError("Verification and rollback failed. Stop and review both locations before proceeding.") from None
        raise ConfigError("Verification failed. The original directory was restored and verified.") from None


def migrate(group, *, rollback=False, apply=False, verify=False):
    old, new = locations(group)
    source, target = (new, old) if rollback else (old, new)
    require(check_path(source) == check_path(target), "A cross-filesystem move is not supported.")
    keep_private()
    if target.exists():
        require(not source.exists(), "Both locations exist. Do not deploy, merge or overwrite either one.")
        state = snapshot(target, group)
        print(f"Verified {target} ({len(state)-1} entries). The previous path is absent.")
        return
    require(not verify, "Destination not found. Migration has not been verified.")
    before = snapshot(source, group)
    print(f"{source} -> {target}")
    print(f"Checked {len(before)-1} entries. One exclusive rename preserves ownership and permissions.")
    if not apply:
        print("Preview only. No files moved and no services restarted.")
        return
    require(sys.stdin.isatty(), "Applying a migration requires an interactive terminal.")
    phrase = ("ROLL BACK " if rollback else "MOVE ") + group.upper()
    if input(f"Type {phrase} to continue or press Enter to cancel > ") != phrase:
        print("Cancelled. No files moved.")
        return
    with config_lock():
        keep_private()
        move(source, target, group, before)
    print("Verified the same files, owners, permissions and inodes. Old path absent. No services restarted.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", choices=TARGETS)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--apply", action="store_true")
    action.add_argument("--verify", action="store_true")
    parser.add_argument("--rollback", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    migrate(**vars(args))


if __name__ == "__main__":
    try:
        main()
    except ConfigError as error:
        sys.exit(str(error))
    except (OSError, EOFError, KeyboardInterrupt):
        sys.exit("Migration stopped. Verify the directory locations before continuing.")
