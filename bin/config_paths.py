"""Private, checkout-relative configuration and the shared deployment lock."""
from contextlib import contextmanager, nullcontext
import fcntl
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys

from service_config import ConfigError
from setup_env import ROOT


PRODUCTION = Path("/opt/waygon-production")
LEGACY_PROVIDERS = Path("/opt/waygon-providers")
SERVER_GID = 65532


def require_production():
    marker = ROOT / "env/.env.production"
    if (ROOT != PRODUCTION or socket.gethostname().split(".")[0] != "waygon"
            or not marker.is_file() or marker.is_symlink() or os.geteuid() != 0):
        raise ConfigError("Use the dedicated production checkout as the Waygon release operator.")


def keep_private(root=ROOT):
    """Check the Git boundary before writing secrets, including on upgrades."""
    if not (root / ".git").exists():
        return
    paths = ["env/.env", "env/.env.keycloak", "env/.env.production", "env/providers",
             "env/providers/services.env", "env/providers/activation.json", "env/providers/summary.txt",
             "env/providers/email-dns-records.txt", "env/accounts", "env/provider-staging", "env/driver",
             "env/tools"]
    tracked = subprocess.run(["git", "ls-files", "--", *paths], cwd=root, capture_output=True)
    ignored = subprocess.run(["git", "check-ignore", "--", *paths], cwd=root, capture_output=True)
    if tracked.returncode or tracked.stdout or ignored.returncode or len(ignored.stdout.splitlines()) != len(paths):
        raise ConfigError("Private Waygon files must be untracked and ignored by Git.")


@contextmanager
def config_lock(root=ROOT):
    lock = root / "env/.deploy.lock"
    if ((root / "env").is_symlink() or lock.is_symlink()
            or (lock.exists() and (not lock.is_file() or lock.stat().st_nlink != 1))):
        raise ConfigError("Check the env directory and deploy lock.")
    with os.fdopen(os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600), "a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ConfigError("Another setup or deployment is running. Try again after it finishes.") from None
        yield


def provider_directory(root, production, *, create=False):
    """The legacy location is only a migration guard, never a configuration fallback."""
    env = root / "env"
    directory = env / "providers"
    if env.is_symlink() or directory.is_symlink():
        raise ConfigError("The env and provider directories must not be links.")
    if production and (LEGACY_PROVIDERS.exists() or LEGACY_PROVIDERS.is_symlink()):
        raise ConfigError("Legacy provider files detected. Review make migrate-providers before continuing.")
    if not directory.exists():
        if production and (env / ".accounts-ready").exists():
            raise ConfigError("Missing env/providers on an existing production stack. Restore it before continuing.")
        if create:
            directory.mkdir(mode=0o700)
            if production:
                os.chown(directory, 0, SERVER_GID)
                directory.chmod(0o750)
        return directory
    info = directory.stat()
    live_access = (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode)) == (0, SERVER_GID, 0o750)
    if not stat.S_ISDIR(info.st_mode) or (not live_access if production else info.st_mode & 0o077):
        raise ConfigError("Check ownership and permissions on env/providers.")
    return directory


@contextmanager
def installation(write, *, create=True, prerequisites=None):
    production = (ROOT / "env/.env.production").is_file()
    if production:
        require_production()
    if not write:
        yield provider_directory(ROOT, production), production
        return
    with config_lock():
        # Reject a pending migration before any download. Keep the same lock
        # through tool preparation and the wizard, including first-time setup.
        provider_directory(ROOT, production)
        with prerequisites or nullcontext():
            keep_private()
            yield provider_directory(ROOT, production, create=create), production


if __name__ == "__main__":
    # Called inside the release lock. No existing directory is chmod'ed or replaced.
    try:
        require_production()
        keep_private()
        provider_directory(ROOT, True, create=True)
    except ConfigError as error:
        sys.exit(str(error))
    except OSError:
        sys.exit("Could not prepare env/providers. Check the directory and permissions.")
