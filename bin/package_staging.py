"""Build a private Linux staging release and stamp the matching Skydive guide."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

os.chdir(Path(__file__).resolve().parents[1])
archive = Path("output/release/open-wagon-examples-linux-amd64.tar.gz")
guide = Path("docs/plan/gemini/04-skydive-deployment.md")
handoff = Path("output/markdown/open-wagon-skydive-handoff.md")
for folder in (archive.parent, handoff.parent, Path("tmp")):
    folder.mkdir(parents=True, exist_ok=True)


def adapt(path, *changes):
    """Fail if an upstream rename would silently leave a development setting."""
    data = path.read_text()
    for old, new in changes:
        if old not in data:
            raise ValueError(f"Review staging substitution for {old} in {path.name}")
        data = data.replace(old, new)
    path.write_text(data)


with tempfile.TemporaryDirectory(dir="tmp") as work:
    root = Path(work).resolve() / "open-wagon-examples"
    # Allowlist inputs. Never copy the working directory, env files or database.
    for name in (
        "bin/compose.sh", "bin/setup_env.py", "bin/staging.sh",
        "docker/docker-compose.yml", "docker/keycloak.yml",
        "docker/db/Dockerfile", "docker/db/init.sh",
        "env/.env.dev.example", "env/.env.keycloak.example",
        "src/keycloak/Dockerfile", "src/keycloak/.dockerignore",
        "src/keycloak/open-wagon-realm.json", "src/keycloak/bootstrap.sql",
        "test/keycloak/check.py",
    ):
        (root / name).parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(name, root / name)

    static = Path("tmp/dispatcher-dist")
    web = root / "app/web"
    (web / "assets").mkdir(parents=True)
    shutil.copyfile("docker/Dockerfile", root / "app/Dockerfile")
    shutil.copyfile(static / "index.html", web / "index.html")
    for asset in (static / "assets").iterdir():
        if asset.is_symlink() or asset.suffix not in {".js", ".css", ".svg", ".png", ".woff2"}:
            raise ValueError(f"Review unexpected browser asset {asset.name}")
        shutil.copyfile(asset, web / "assets" / asset.name)

    subprocess.run(["go", "build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w",
                    "-o", str(root / "app/dispatch"), "./src"], check=True, cwd="src/server",
                   env=dict(os.environ, GOOS="linux", GOARCH="amd64", GOAMD64="v1", CGO_ENABLED="0"))

    stage = ("evertransit-demo", "open-wagon-examples")
    db = ("open-wagon-postgis:16", "open-wagon-examples-postgis:16")
    adapt(root / "docker/docker-compose.yml", stage, db,
          ("image: evertransit-local:v1", "image: open-wagon-examples-go:stage2\n    platform: linux/amd64"))
    adapt(root / "src/keycloak/Dockerfile", db)
    adapt(root / "docker/keycloak.yml",
          ("open-wagon-identity-db:local", "open-wagon-examples-identity-db:stage2"),
          ("open-wagon-keycloak:local", "open-wagon-examples-keycloak:stage2"),
          ("Local only.", "Private staging through SSH only."))
    adapt(root / "bin/compose.sh", stage,
          ("defaults=env/.env.dev.example",
           "export OPEN_WAGON_KEYCLOAK=1\nset -- --profile keycloak \"$@\"\ndefaults=env/.env.dev.example"))
    adapt(root / "env/.env.keycloak.example",
          ("KEYCLOAK_PORT=8191", "KEYCLOAK_PORT=18192"),
          ("KEYCLOAK_MEMORY_LIMIT=1000000000", "KEYCLOAK_MEMORY_LIMIT=2000000000"),
          ("local-admin", "stage-admin"))
    # Only the forwarded browser origin belongs in this realm. Vite stays local.
    origin = "http://127.0.0.1:18191"
    seed = root / "src/keycloak/open-wagon-realm.json"
    realm = json.loads(seed.read_text())
    client, = realm["clients"]
    if client["clientId"] != "dispatcher":
        raise ValueError("Review staging clients before packaging")
    client.update(redirectUris=[origin + "/auth/callback"], webOrigins=[origin])
    seed.write_text(json.dumps(realm, indent=2) + "\n")
    adapt(root / "test/keycloak/check.py", ("http://127.0.0.1:8190", origin))

    # Normalize archive metadata for repeatable checksums on the same toolchain.
    candidate = Path(work) / archive.name
    with gzip.GzipFile(str(candidate), "wb", mtime=0) as out, tarfile.open(fileobj=out, mode="w") as tar:
        for file in sorted(root.rglob("*")):
            info = tar.gettarinfo(str(file), arcname=str(file.relative_to(root.parent)))
            info.uid = info.gid = info.mtime = 0
            info.uname = info.gname = ""
            info.mode = 0o755 if file.is_dir() or file.name == "dispatch" else 0o644
            if file.is_dir():
                tar.addfile(info)
            else:
                with file.open("rb") as stream:
                    tar.addfile(info, stream)
    digest = hashlib.sha256(candidate.read_bytes()).hexdigest()
    text, count = re.subn(r"(?<![a-f0-9])[0-9a-f]{64}(?![a-f0-9])", digest, guide.read_text())
    if count != 2:
        raise ValueError("Check both checksum locations in the deployment guide")
    candidate.replace(archive)
    guide.write_text(text)
    handoff.write_text(text)
    print(f"{digest}  {archive}\n{handoff}")
