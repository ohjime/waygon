"""Build one native setup executable on a developer machine. See SETUP.md."""
import hashlib
from importlib.metadata import distribution
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import sysconfig
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def checksum(path, name):
    return hashlib.sha256(path.read_bytes()).hexdigest() + "  " + name + "\n"


def main():
    os.chdir(ROOT)
    if Path("env/.env.production").exists() or socket.gethostname().split(".")[0] == "waygon":
        sys.exit("Setup builds are disabled on the production host.")
    if sys.version_info[:2] != (3, 13):
        sys.exit("Build with Python 3.13 and requirements-build.txt.")
    from packaging.requirements import Requirement

    for line in Path("requirements-build.txt").read_text().splitlines():
        if not line.strip() or line.startswith(("#", "-r ")):
            continue
        req = Requirement(line)
        if req.marker is None or req.marker.evaluate():
            if distribution(req.name).version not in req.specifier:
                sys.exit(f"Install the pinned build version of {req.name} before rebuilding.")
    platform = f"{sys.platform}-{os.uname().machine}"
    if platform not in ("linux-x86_64", "darwin-arm64"):
        sys.exit("Build on Linux x86_64 or macOS arm64. Use make setup-dev to run the source elsewhere.")
    binary = Path("bin") / ("setup-" + platform)
    manifest = Path(str(binary) + ".sha256")
    inputs = Path("bin/setup.inputs")
    files = [inputs, *map(Path, inputs.read_text().splitlines())]
    checks = "".join(checksum(path, str(path)) for path in files)
    Path("tmp").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT / "tmp", prefix="setup-build-") as tmp:
        work = Path(tmp)
        # Expose only the declared runtime modules to the freezer. Never package
        # the checkout, env/, the developer installer or a local virtualenv.
        for path in files:
            if path.suffix == ".py" and path.name != "build_setup.py":
                shutil.copyfile(path, work / path.name)
        license_path = Path(sysconfig.get_path("stdlib")) / "LICENSE.txt"
        bootloader = distribution("pyinstaller")
        copying = next(p for p in bootloader.files if p.name == "COPYING.txt")
        subprocess.run([
            sys.executable, "-B", "-m", "PyInstaller", "--onefile", "--noupx",
            "--log-level", "WARN", "--name", binary.name, "--exclude-module", "setup_dev",
            "--collect-submodules", "textual.widgets", "--collect-data", "textual",
            "--collect-data", "typer", "--recursive-copy-metadata", "textual",
            "--recursive-copy-metadata", "typer", "--add-data", f"{license_path}:licenses/python",
            "--add-data", f"{bootloader.locate_file(copying)}:licenses/pyinstaller", "setup.py",
        ], cwd=work, env={**os.environ, "PYINSTALLER_CONFIG_DIR": tmp, "PYTHONHASHSEED": "0",
                         "PYTHONPATH": "", "PYTHONDONTWRITEBYTECODE": "1"}, check=True)
        built = work / "dist" / binary.name
        subprocess.run([built, "setup", "--help"], stdout=subprocess.DEVNULL, check=True)
        if checks != "".join(checksum(path, str(path)) for path in files):
            sys.exit("The setup sources changed during the build. Rerun the build.")
        stamp = work / manifest.name
        stamp.write_text(checksum(built, str(binary)) + checks)
        built.replace(binary)
        stamp.replace(manifest)
    subprocess.run(["sh", "bin/verify-setup.sh", binary], check=True)
    print(f"Built and verified {binary}")


if __name__ == "__main__":
    main()
