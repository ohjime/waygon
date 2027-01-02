"""Operator commands for native Waygon recovery. See docker/README.md."""
import argparse
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile

from backup_archive import (BackupError, archive, process, receive_archive,
                            require, send_archive, unpack_config)
from backup_db import DATABASES, LIVE, ROOT, capture, check_production, restore


KEYS = Path.home() / ".local/share/waygon/backup-keys"
HELP = """\
make backup                      Back up this checkout's running fleet and sign-ins.
make backup-live                 Back up production over SSH into this computer's Downloads.
make backup-verify BACKUP=...    Check encrypted files, key and source hashes without Docker.
make backup-check BACKUP=...     Test a restore in a temporary offline database.
make restore BACKUP=...          Keep a new detached database volume and private configuration.

Backups include a test restore. Restore never switches the running fleet.
Use a backup directory, with KEY_FILE=/path/to/key if the key was moved.
Add SSH=1 to backup-check or restore to run the isolated database on Waygon.
Use only trusted backups. See docker/README.md for recovery and key storage."""


def progress(message):
    print(message, file=sys.stderr, flush=True)


def validate_key(key):
    require(re.fullmatch(rb"[A-Za-z0-9_-]{40,128}", key), "Invalid backup key file.")
    return key


def load_key(folder):
    path = Path(os.environ.get("KEY_FILE") or KEYS / (folder.name + ".key")).expanduser()
    require(path.is_file() and not path.is_symlink() and path.stat().st_size < 256
            and not path.stat().st_mode & 0o077, "Use the matching private KEY_FILE with mode 600.")
    return validate_key(path.read_bytes().strip())


def report(meta):
    total = sum(len(meta["databases"][db]["counts"]) for db in DATABASES)
    progress(f"Verified both databases, {total} tables, roles and private configuration.")


def run_here(bundle, action):
    if action == "backup":
        progress("Capturing consistent fleet and sign-in snapshots.")
        capture(bundle)
    meta = bundle.verify()
    require(re.fullmatch("[0-9a-f]{40}", meta["revision"]), "Invalid release in backup.")
    captured = datetime.fromisoformat(meta["capture_started_utc"])
    progress(f"Source release {meta['revision']} captured {captured.isoformat()}.")
    if action == "verify":
        unpack_config(bundle.read("configuration.tar", meta["files"]["configuration.tar"]))
        progress("All encrypted files and source hashes match. No database was started.")
        return
    progress("Testing recovery in a fresh offline PostgreSQL container.")
    result = restore(bundle, meta, keep=action == "restore")
    report(meta)
    if result:
        volume, directory = result
        print(f"Detached Docker volume: {volume}\nPrivate configuration: {directory}")
        print("Running services are unchanged.")


def run_remote(bundle, action):
    # Only a fixed operation crosses the shell boundary. No key, filename,
    # user-supplied path or decrypted archive content goes into the command.
    require(action in ("backup", "check", "restore"), "Invalid remote operation.")
    command = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
               "-o", "RemoteCommand=none", "-o", "ServerAliveInterval=15",
               "-o", "ConnectTimeout=15", "waygon",
               "cd /opt/waygon-production && test -f env/.env.production && "
               "python3 -B bin/backup.py --worker " + action]
    if action != "backup":
        bundle.verify()
    output = sp.PIPE if action == "backup" else None
    with process(command, "Waygon SSH operation failed.", stdin=sp.PIPE, stdout=output,
                 stderr=None) as remote:
        remote.stdin.write(bundle.key + b"\n")
        if action != "backup":
            send_archive(bundle.folder, remote.stdin)
        remote.stdin.close()
        if action == "backup":
            receive_archive(bundle.folder, remote.stdout)
    if action == "backup":
        bundle.verify()
        progress("Downloaded files match the encrypted source manifest.")


def worker(action):
    check_production()
    key = validate_key(sys.stdin.buffer.readline(256).rstrip(b"\n"))
    with tempfile.TemporaryDirectory(prefix="waygon-transfer-") as tmp:
        folder = Path(tmp)
        if action != "backup":
            receive_archive(folder, sys.stdin.buffer)
        with archive(folder, key) as bundle:
            run_here(bundle, action)
        if action == "backup":
            send_archive(folder, sys.stdout.buffer)


def create(remote):
    live = remote or LIVE.is_file()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name = f"Waygon-{'Live' if live else 'Local'}-{stamp}-{secrets.token_hex(4)}"
    downloads = Path.home() / "Downloads"
    downloads.mkdir(mode=0o700, exist_ok=True)
    KEYS.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(not downloads.is_symlink() and not KEYS.is_symlink()
            and not KEYS.stat().st_mode & 0o077, "Use private, real backup and key directories.")
    folder, keyfile = downloads / name, KEYS / (name + ".key")
    key = secrets.token_urlsafe(42).encode()
    with tempfile.TemporaryDirectory(prefix=".waygon-", dir=downloads) as tmp:
        with keyfile.open("xb") as output:
            output.write(key + b"\n")
            output.flush()
            os.fsync(output.fileno())
        try:
            with archive(Path(tmp), key) as bundle:
                (run_remote if remote else run_here)(bundle, "backup")
            require(not folder.exists(), "Refusing to overwrite a backup.")
            Path(tmp).rename(folder)
        except BaseException:
            if not folder.exists():
                keyfile.unlink()
            raise
    print(f"Encrypted backup: {folder}\nSeparate recovery key: {keyfile}")
    print("Store the key securely away from the backup.")


def main():
    parser = argparse.ArgumentParser(description=HELP, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["backup", "verify", "check", "restore", "help"])
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--ssh", action="store_true", help="Use the Waygon production host")
    mode.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.action == "help":
        print(HELP)
        return
    os.umask(0o077)
    os.chdir(ROOT)
    require(shutil.which("gpg") and shutil.which("gpgconf"), "Install GnuPG first.")
    if args.worker:
        worker(args.action)
    elif args.action == "backup":
        create(args.ssh)
    else:
        require(os.environ.get("BACKUP"), "Specify BACKUP=/path/to/a/Waygon-backup-directory.")
        folder = Path(os.environ["BACKUP"]).expanduser()
        require(folder.is_dir() and not folder.is_symlink(), "Expected a Waygon backup directory.")
        with archive(folder, load_key(folder)) as bundle:
            (run_remote if args.ssh else run_here)(bundle, args.action)


if __name__ == "__main__":
    try:
        main()
    except BackupError as exc:
        sys.exit(str(exc))
    except KeyboardInterrupt:
        sys.exit("Interrupted. Check for incomplete recovery resources.")
    except (OSError, sp.SubprocessError, tarfile.TarError, ValueError, KeyError, TypeError, IndexError) as exc:
        # Never print subprocess arguments, decrypted configuration or database errors.
        sys.exit(f"Backup operation failed ({type(exc).__name__}). Check files, tools and disk space.")
