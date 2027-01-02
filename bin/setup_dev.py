"""Source-only terminal dependencies. Excluded from both setup executables."""
from importlib.util import find_spec
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from service_config import ConfigError
from setup_env import ROOT


def ready(target=None):
    # Probe in a child so an incomplete installation cannot leave partially
    # imported UI modules in the process that will use the temporary packages.
    env = os.environ.copy()
    if target:
        env["PYTHONPATH"] = str(target)
    return subprocess.run([sys.executable, "-B", __file__], env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


def prepare_terminal(stack):
    if ready():
        return
    work = Path(stack.enter_context(tempfile.TemporaryDirectory(prefix="waygon-setup-dev-")))
    target = work / "packages"
    uv = shutil.which("uv")
    if not uv and not find_spec("pip"):
        # A minimal Python may have neither installer. Ask before fetching uv.
        result = subprocess.run(["sh", ROOT / "bin/setup-dev.sh", "--temporary-uv", work])
        if result.returncode:
            raise ConfigError("Run NO_COLOR=1 make setup-dev for basic prompts without extra tools.")
        uv = work / "bin/uv"
    if uv:
        install = [uv, "pip", "install", "--no-build", "--no-python-downloads", "--python", sys.executable]
    else:
        install = [sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                   "--no-input", "--only-binary=:all:"]
    print("Preparing Rich, Textual and Typer for this developer session…", flush=True)
    result = subprocess.run([*install, "--target", target, "-r", ROOT / "requirements.txt"],
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if result.returncode or not ready(target):
        raise ConfigError("Could not prepare the terminal libraries. Check requirements.txt or use NO_COLOR=1.")
    sys.path.insert(0, str(target))
    stack.callback(sys.path.remove, str(target))


if __name__ == "__main__":
    from importlib.metadata import version
    import typer
    from setup_terminal import LiveDisplay

    def release(name):
        return tuple(int(part) for part in version(name).split(".")[:3])

    if not (release("rich") >= (13, 7, 0) and (8, 2, 8) <= release("textual") < (9,)
            and release("typer") >= (0, 16, 0)):
        sys.exit(1)
