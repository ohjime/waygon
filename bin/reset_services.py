"""Reset only the optional service files managed by the Waygon installer."""
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import tempfile

from service_config import ConfigError, FIELDS
from setup_env import ROOT


# Old JSON files are still used when a credential group is absent from services.env.
# Never sweep the provider directory or follow a path supplied by the operator.
MANAGED = ("activation.json", "services.env", "summary.txt", "email-dns-records.txt",
           *(name + ".json" for name in FIELDS))
PENDING = """BEGIN READ ONLY;
SELECT EXISTS (SELECT 1 FROM hosted_payments WHERE state IN ('creating','open'))
    OR EXISTS (SELECT 1 FROM sandbox_card_payments WHERE state IN ('preparing','pending'))
    OR EXISTS (SELECT 1 FROM deliveries WHERE state IN ('queued','retry','sending'));
ROLLBACK;"""


def managed_files(directory):
    files = {}
    for name in MANAGED:
        path = directory / name
        try:
            details = path.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISREG(details.st_mode) or details.st_nlink != 1:
            raise ConfigError(f"Expected a regular file without links for {name}.")
        files[path] = (details.st_dev, details.st_ino, details.st_size, details.st_ctime_ns)
    return files


def compose(*args, data=b""):
    try:
        result = subprocess.run(["sh", "bin/compose.sh", *args], cwd=ROOT, input=data,
                                capture_output=True, check=True, timeout=150)
    except (OSError, subprocess.SubprocessError):
        raise ConfigError("Could not confirm the production service state. Check Docker and service health.") from None
    return result.stdout.strip()


def check_pending():
    pending = compose("exec", "-T", "db", "psql", "-XqAtw", "-v", "ON_ERROR_STOP=1",
                      "-U", "wagon", "-d", "open_wagon", data=PENDING.encode())
    if pending != b"f":
        raise ConfigError("Resolve pending payments and deliveries before resetting services.")


def restart_server():
    compose("up", "-d", "--wait", "--wait-timeout", "90", "--no-build",
            "--no-deps", "--force-recreate", "server")


def verify_off():
    try:
        status = json.loads(compose("exec", "-T", "server", "/dispatch", "providers"))
        if status["livePayments"] is False and all(
                status[channel][field] is False
                for channel in ("email", "sms", "push", "payment", "maps")
                for field in ("credential", "configured", "enabled")):
            return
    except (KeyError, TypeError, ValueError):
        pass
    raise ConfigError("Could not verify that all optional services are off.")


def clear(directory, files, production):
    # Save the originals outside the mounted directory until the replacement
    # server is healthy. Renaming on the same filesystem preserves permissions.
    holding = Path(tempfile.mkdtemp(prefix=".waygon-reset-", dir=directory.parent))
    try:
        if production:
            # Recheck after the only process accepting new jobs has stopped.
            # A request may have arrived since the initial preflight.
            compose("stop", "--timeout", "30", "server")
            check_pending()
        if managed_files(directory) != files:
            raise ConfigError("Settings changed during the preview. Review them again.")
        for path in files:
            os.replace(path, holding / path.name)
        if production:
            restart_server()
            verify_off()
    except (Exception, KeyboardInterrupt) as error:
        try:
            for path in reversed(files):
                original = holding / path.name
                if original.exists():
                    os.replace(original, path)
            holding.rmdir()
        except OSError:
            raise ConfigError(f"Incomplete rollback. Check the private recovery directory {holding}.") from None
        if production:
            try:
                restart_server()
            except (ConfigError, KeyboardInterrupt):
                raise ConfigError("Settings restored. Check HTTP server health before continuing.") from None
        cause = str(error) if isinstance(error, ConfigError) else "Reset interrupted."
        raise ConfigError(f"{cause} Previous service files restored.") from None
    try:
        for path in files:
            (holding / path.name).unlink()
        holding.rmdir()
    except OSError:
        raise ConfigError(f"Services cleared. Check remaining private files in {holding}.") from None


def reset(directory, production, preview):
    if os.environ.get("DEMO_NAME"):
        raise ConfigError("Run the reset in the checkout that owns the settings.")
    if os.environ.get("ONLY"):
        raise ConfigError("Reset covers all optional services. Use make setup ONLY=... REPLACE=1 to rotate one.")
    files = managed_files(directory)
    target = "PRODUCTION" if production else "LOCAL"
    print(f"Reset all optional Waygon services on {target} ({directory}).")
    print("Clears Maps, driver push, Stripe, SMS and email settings, including disabled credentials.")
    print("Keeps the fleet, sign-ins, session keys, backups and vendor accounts. No vendor keys are revoked.")
    if not files:
        print("No saved service files to clear. Run make setup to configure services.")
        return
    print("Files to remove: " + ", ".join(path.name for path in files))
    if production:
        print("The HTTP server will restart briefly. Check for unfinished payments and messages first.")
    if preview:
        print("Preview only. No changes made.")
        return
    if not sys.stdin.isatty():
        raise ConfigError("Reset requires an interactive terminal. Use PREVIEW=1 to inspect only.")
    phrase = "RESET " + target
    if input(f"Type {phrase} to clear all service settings, or press Enter to cancel > ").strip() != phrase:
        print("Cancelled. No service settings changed.")
        return
    if production:
        check_pending()
    # A dropped SSH terminal must not strand the HTTP server mid-restart.
    previous = signal.signal(signal.SIGHUP, signal.SIG_IGN)
    try:
        clear(directory, files, production)
    finally:
        signal.signal(signal.SIGHUP, previous)
    if production:
        print("The HTTP server is healthy with all optional services off.")
    else:
        print("Local files cleared. A running server keeps its old settings until recreated.")
    print("Run make setup to configure services again. Activation is separate.")
