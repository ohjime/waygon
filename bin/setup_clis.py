"""Prepare the interactive wizard's commands without changing login profiles."""

from contextlib import contextmanager, ExitStack
import hashlib
from http.client import HTTPException
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from config_paths import keep_private
from service_config import ConfigError
from setup_env import ROOT
from setup_google import environment


# Pin the versioned files. Google's moving aliases have different gzip headers.
# When updating, check both the official SHA256 for the alias and byte equality
# of its compressed payload with the corresponding versioned download.
GCLOUD = "596.0.2"
DOWNLOADS = "https://dl.google.com/dl/cloudsdk/channels/rapid/downloads"
ARCHIVES = {
    "linux-x86_64": "afa23b16c3c9fafd20eaab4b538d945584d8d5696adcd4a4183f0cc878ca974b",
    "linux-arm": "30a6304684631dde78e612c28a341bb96428b88a119f988f026e5ed8c4212868",
    "darwin-arm": "eed9504e0197f6cd0c49269ddd6118a2dbc0318dcea1aa7596aa108194034be0",
    "darwin-x86_64": "0c09479e1eb3b3ca53ec423d8c2e7f03ee92bee34b5a068f82dcce2f4d7c2cc4",
}
# Unlike Linux, Google's macOS archives omit an interpreter. Use a temporary
# standalone runtime only if the managed SDK cannot launch with the host's.
PYTHON = "https://github.com/astral-sh/python-build-standalone/releases/download/20261215"
PYTHON_ARCHIVES = {
    "arm": "31560ea435133f1f81691492e56a84471e618ce242a835eb87e24c79c57c993c",
    "x86_64": "9e108fdb39f20ebcd1e618c3ece8d34e9b98731429e5f81729c867e94604b191",
}


def run(*command, env=None, timeout=30):
    """Never include tool output, profile information or subprocess arguments in the UI."""
    try:
        return subprocess.run(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, timeout=timeout).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def system_tools(ui, tools):
    """Use the existing OS package manager only for missing host commands."""
    missing = [tool for tool in tools if not shutil.which(tool)]
    if missing:
        ui.note("Installing missing system tools with the host package manager")
        if sys.platform == "linux" and os.geteuid() == 0 and shutil.which("apt-get"):
            env = {**os.environ, "DEBIAN_FRONTEND": "noninteractive", "NEEDRESTART_MODE": "l"}
            if not (run("apt-get", "update", env=env, timeout=180)
                    and run("apt-get", "install", "-y", "--no-install-recommends", "--no-remove",
                            "--no-upgrade", *missing, env=env, timeout=300)):
                raise ConfigError("Could not install " + ", ".join(missing) + ". Check the system package manager.")
        elif sys.platform == "darwin" and shutil.which("brew") and os.geteuid() != 0:
            env = {**os.environ, "HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_INSTALL_CLEANUP": "1",
                   "HOMEBREW_NO_INSTALL_UPGRADE": "1"}
            packages = ["openssl@3" if tool == "openssl" else tool for tool in missing]
            if not run("brew", "install", *packages, env=env, timeout=600):
                raise ConfigError("Could not install " + ", ".join(missing) + ". Check Homebrew.")
            if "openssl" in missing:
                # OpenSSL is keg-only. Keep its search path local to this session.
                brew = Path(shutil.which("brew")).parent.parent
                os.environ["PATH"] += os.pathsep + str(brew / "opt/openssl@3/bin")
        else:
            raise ConfigError("Install " + ", ".join(missing) + " with your system package manager and retry.")
    for tool in tools:
        ui.note("Checking Git for private file exclusions" if tool == "git" else
                "Checking OpenSSL for Firebase sender key validation")
        if not run(tool, "version" if tool == "openssl" else "--version"):
            raise ConfigError(f"Could not run {tool}. Check the installation and retry.")


def download(ui, label, url, checksum, folder):
    """Stream into private staging, verify the entire file, then unpack safely."""
    archive = folder / "download.tar.gz"
    ui.note(f"Downloading {label}")
    digest = hashlib.sha256()
    received = 0
    try:
        with urlopen(url, timeout=45) as response, archive.open("xb") as out:
            if response.status != 200 or not response.geturl().startswith("https://"):
                raise ConfigError(f"Unexpected download response for {label}.")
            while chunk := response.read(1024 * 1024):
                received += len(chunk)
                if received > 128 * 1024 * 1024:
                    raise ConfigError(f"Unexpected download size for {label}.")
                digest.update(chunk)
                out.write(chunk)
                if received % (10 * 1024 * 1024) == 0:
                    ui.note(f"Downloading {label} · {received // (1024 * 1024)} MiB received")
    except (HTTPException, OSError, ValueError):
        raise ConfigError(f"Could not download {label}. Check the connection and retry make setup.") from None
    ui.note(f"Verifying the {label} download against its release checksum")
    if digest.hexdigest() != checksum:
        raise ConfigError(f"{label} failed verification. Nothing from this archive was installed.")
    ui.note(f"Unpacking {label} in a private staging directory")
    if not hasattr(tarfile, "data_filter"):
        raise ConfigError("Update Python to a patched release with safe archive extraction or use make setup.")
    try:
        with tarfile.open(archive, "r:gz") as package:
            package.extractall(folder, filter="data")
    except (OSError, EOFError, tarfile.TarError):
        raise ConfigError(f"Could not safely unpack {label}. Check disk space and retry.") from None
    archive.unlink()


def works(command):
    # Probe with a disposable profile, never the operator's active sign-in.
    with TemporaryDirectory(prefix="waygon-cli-check-") as profile:
        return run(command, "--version", env=environment(profile))


def verify_sdk(ui, executable, stack, arch):
    ui.note("Verifying that the Google Cloud CLI starts without signing in")
    if works(executable):
        return
    if sys.platform == "darwin" and not os.environ.get("CLOUDSDK_PYTHON"):
        folder = Path(stack.enter_context(TemporaryDirectory(prefix="waygon-cli-runtime-")))
        machine = "aarch64" if arch == "arm" else arch
        package = f"cpython-3.14.11+20261215-{machine}-apple-darwin-install_only_stripped.tar.gz"
        download(ui, "temporary Google CLI runtime", f"{PYTHON}/{package}", PYTHON_ARCHIVES[arch], folder)
        os.environ["CLOUDSDK_PYTHON"] = str(folder / "python/bin/python3")
        if works(executable):
            return
    raise ConfigError("Google Cloud CLI could not start. Check the installation and its Python runtime.")


def google_cli(ui, stack):
    ui.note("Checking the Google Cloud CLI for Maps and Firebase")
    if existing := shutil.which("gcloud"):
        if not works(existing):
            raise ConfigError("The existing Google Cloud CLI could not start. Repair it and retry make setup.")
        ui.note("Using the existing Google Cloud CLI")
        return

    machine = os.uname().machine
    arch = "arm" if machine in ("arm64", "aarch64") else machine
    platform = f"{sys.platform}-{arch}"
    if platform not in ARCHIVES:
        raise ConfigError("Install the Google Cloud CLI for this platform, then retry make setup.")
    tools = ROOT / "env/tools"
    sdk = tools / "google-cloud-sdk"
    command = sdk / "bin/gcloud"
    if tools.is_symlink() or sdk.is_symlink():
        raise ConfigError("Use a real directory for the Google Cloud CLI under env/tools.")
    tools.mkdir(mode=0o700, exist_ok=True)
    if tools.stat().st_uid != os.geteuid() or tools.stat().st_mode & 0o077:
        raise ConfigError("Use a private, owner-only env/tools directory.")
    if sdk.exists():
        if command.is_symlink() or (sdk / "bin").is_symlink() or not command.is_file():
            raise ConfigError("The existing env/tools/google-cloud-sdk is incomplete. Review it before retrying.")
        ui.note("Reusing the Google Cloud CLI from this checkout")
        verify_sdk(ui, command, stack, arch)
    else:
        url = f"{DOWNLOADS}/google-cloud-cli-{GCLOUD}-{platform}.tar.gz"
        with TemporaryDirectory(dir=tools, prefix=".install-") as tmp:
            stage = Path(tmp)
            download(ui, "Google Cloud CLI", url, ARCHIVES[platform], stage)
            candidate = stage / "google-cloud-sdk"
            verify_sdk(ui, candidate / "bin/gcloud", stack, arch)
            ui.note("Installing the verified Google Cloud CLI for this checkout")
            if sdk.exists() or sdk.is_symlink():
                raise ConfigError("The Google Cloud CLI directory changed during installation. Retry make setup.")
            candidate.rename(sdk)
    os.environ["PATH"] += os.pathsep + str(command.parent)


@contextmanager
def check_clis(ui, only, *, provision=False):
    """A separate, unnumbered phase before core settings or any service prompt."""
    ui.start("Checking CLIs")
    with ExitStack() as stack:
        for key in ("PATH", "CLOUDSDK_PYTHON"):
            if key in os.environ:
                stack.callback(os.environ.__setitem__, key, os.environ[key])
            else:
                stack.callback(os.environ.pop, key, None)
        tools = ["git"] if (ROOT / ".git").exists() else []
        if only in (None, "google", "push"):
            tools.append("openssl")
        system_tools(ui, tools)
        keep_private(ROOT)
        if only in (None, "google", "maps") or (only == "push" and provision):
            google_cli(ui, stack)
        ui.end(title="CLIs found.")
        yield
