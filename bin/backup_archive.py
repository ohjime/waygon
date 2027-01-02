"""Version 1 Waygon archives. Never stage plaintext database dumps on disk."""
from contextlib import contextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess as sp
import tarfile
import tempfile


PAYLOADS = ("roles.sql", "identity.dump", "fleet.dump", "configuration.tar")
ENCRYPTED = tuple(name + ".gpg" for name in (*PAYLOADS, "manifest.json"))
TRANSFER = (*ENCRYPTED, "SHA256SUMS")
ENV_FILES = (".env", ".env.keycloak")
LIVE_FILES = (".env.production", ".accounts-ready")
CONFIG_LIMIT = 16 * 1024 * 1024


class BackupError(Exception):
    """Only messages safe for the operator, never raw SQL, GPG output or secrets."""


def require(condition, message):
    if not condition:
        raise BackupError(message)


def copy_hash(source, dest=None):
    digest = hashlib.sha256()
    size = 0
    for block in iter(lambda: source.read(128 * 1024), b""):
        if dest is not None:
            dest.write(block)
        digest.update(block)
        size += len(block)
    return {"sha256": digest.hexdigest(), "bytes": size}


def checksums(folder):
    lines = []
    for name in sorted(ENCRYPTED):
        path = folder / name
        require(path.is_file() and not path.is_symlink(), f"Missing or unsafe {name}.")
        with path.open("rb") as source:
            lines.append(copy_hash(source)["sha256"] + "  " + name + "\n")
    return "".join(lines)


@contextmanager
def process(command, message, **kwargs):
    """Reap both sides of a failed pipeline, including interrupted transfers."""
    kwargs.setdefault("stderr", sp.DEVNULL)
    with sp.Popen(command, **kwargs) as child:
        try:
            yield child
            require(child.wait() == 0, message)
        except BrokenPipeError as exc:
            raise BackupError(message) from exc
        finally:
            if child.poll() is None:
                child.kill()


@contextmanager
def archive(folder, key):
    # Isolate GnuPG from the operator's keyring, preferences and password cache.
    with tempfile.TemporaryDirectory(prefix="wg-", dir="/tmp") as home:
        try:
            yield Archive(folder, key, home)
        finally:
            sp.run(["gpgconf", "--homedir", home, "--kill", "gpg-agent"],
                   stdout=sp.DEVNULL, stderr=sp.DEVNULL, timeout=15)


class Archive:
    def __init__(self, folder, key, home):
        self.folder, self.key, self.home = folder, key, home

    @contextmanager
    def gpg(self, *arguments, **kwargs):
        # A dedicated inherited descriptor keeps the key out of argv and the environment.
        reader, writer = os.pipe()
        with os.fdopen(reader, "rb") as pipe:
            with os.fdopen(writer, "wb") as output:
                output.write(self.key + b"\n")
            command = ["gpg", "--no-options", "--homedir", self.home, "--batch", "--no-tty",
                       "--no-symkey-cache", "--pinentry-mode", "loopback",
                       "--passphrase-fd", str(reader), *arguments]
            with process(command, "GPG failed. Check the key and archive integrity.",
                         pass_fds=(reader,), **kwargs) as child:
                yield child

    def seal(self, name, source):
        with (self.folder / (name + ".gpg")).open("xb") as output:
            with self.gpg("--cipher-algo", "AES256", "--compress-algo", "none",
                          "--symmetric", "--output", "-", stdin=sp.PIPE, stdout=output) as child:
                info = copy_hash(source, child.stdin)
                child.stdin.close()
            require(info["bytes"], f"No data for {name}.")
            os.fsync(output.fileno())
            return info

    def finish(self, manifest):
        self.seal("manifest.json", io.BytesIO(json.dumps(manifest).encode()))
        with (self.folder / "SHA256SUMS").open("x") as output:
            output.write(checksums(self.folder))

    def decrypt(self, name, dest=None, expected=None):
        with self.gpg("--decrypt", str(self.folder / (name + ".gpg")),
                      stdin=sp.DEVNULL, stdout=sp.PIPE) as child:
            info = copy_hash(child.stdout, dest)
        if expected is not None:
            require(info == expected, f"Decrypted {name} does not match the source.")

    def read(self, name, expected=None):
        with self.gpg("--decrypt", str(self.folder / (name + ".gpg")),
                      stdin=sp.DEVNULL, stdout=sp.PIPE) as child:
            data = child.stdout.read(CONFIG_LIMIT + 1)
            require(0 < len(data) <= CONFIG_LIMIT, f"Unexpected size for {name}.")
        if expected is not None:
            require(copy_hash(io.BytesIO(data)) == expected, f"Invalid {name}.")
        return data

    def verify(self):
        path = self.folder / "SHA256SUMS"
        require(path.is_file() and not path.is_symlink() and path.stat().st_size < 1024
                and path.read_text() == checksums(self.folder), "Encrypted checksums failed.")
        meta = json.loads(self.read("manifest.json"))
        require(meta["version"] == 1 and set(meta["files"]) == set(PAYLOADS)
                and meta["excluded_table_data"] == ["public.ride_place_points"],
                "Unsupported Waygon backup format.")
        for name in PAYLOADS:
            expected = meta["files"][name]
            require(isinstance(expected, dict) and expected.get("bytes", 0) > 0
                    and expected.get("sha256"), f"Missing source hash for {name}.")
            self.decrypt(name, expected=expected)
        return meta


def pack_config(root, production):
    prefix = "waygon-production" if production else "waygon-local"
    files = [(root / "env" / name, f"{prefix}/env/{name}")
             for name in ENV_FILES + (LIVE_FILES if production else ())]
    # Preserve the v1 archive member names for existing backup and restore tools.
    # The live source is always the checkout, never a sibling host directory.
    providers = root / "env/providers"
    if production:
        from config_paths import LEGACY_PROVIDERS
        require(not LEGACY_PROVIDERS.exists() and not LEGACY_PROVIDERS.is_symlink(),
                "The provider migration is pending. Do not back up an incomplete checkout.")
    require(not (root / "env").is_symlink(), "Refusing a linked env directory.")
    require(not providers.is_symlink() and (providers.is_dir() or not production and not providers.exists()),
            "Expected the private provider directory.")
    if providers.exists():
        for path in sorted(providers.rglob("*")):
            require(not path.is_symlink(), "Refusing a provider symlink.")
            if not path.is_dir():
                files.append((path, "waygon-providers/" + path.relative_to(providers).as_posix()))
    data = io.BytesIO()
    with tarfile.open(mode="w", fileobj=data) as tar:
        for path, name in files:
            require(path.is_file() and not path.is_symlink() and path.stat().st_nlink == 1
                    and data.tell() + path.stat().st_size < CONFIG_LIMIT,
                    "Missing, unsafe or oversized private configuration.")
            tar.add(path, arcname=name, recursive=False)
    data.seek(0)
    return data


def unpack_config(data, destination=None):
    # Do not trust paths, links, owners or permissions stored in a tar header.
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as tar:
        for entry in tar:
            name = entry.name
            require(name and not name.startswith("/") and not set(name.split("/")) & {"", ".", ".."}
                    and name not in files, "Unsafe configuration path.")
            if entry.isdir() and name.split("/")[0] == "waygon-providers":
                continue
            require(entry.isfile() and not entry.issparse() and entry.size <= CONFIG_LIMIT,
                    "Unsafe configuration entry.")
            files[name] = tar.extractfile(entry).read()
    live = "waygon-production/env/.env" in files
    prefix = "waygon-production" if live else "waygon-local"
    required = {f"{prefix}/env/{name}" for name in ENV_FILES + (LIVE_FILES if live else ())}
    require(required <= files.keys() and all(files[name] for name in required
            if not name.endswith(".accounts-ready")), "Incomplete private configuration.")
    require(all(name in required or name.startswith("waygon-providers/") for name in files),
            "Unexpected private configuration file.")
    if destination:
        (destination / "waygon-providers").mkdir(mode=0o700)
        for name, contents in files.items():
            path = destination / name
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with path.open("xb") as output:
                output.write(contents)


def send_archive(folder, stream):
    with tarfile.open(fileobj=stream, mode="w|") as tar:
        for name in TRANSFER:
            tar.add(folder / name, arcname=name, recursive=False)


def receive_archive(folder, stream):
    remaining = set(TRANSFER)
    with tarfile.open(fileobj=stream, mode="r|") as tar:
        for entry in tar:
            require(entry.name in remaining and entry.isfile() and not entry.issparse(),
                    "Unexpected SSH archive entry.")
            remaining.remove(entry.name)
            with (folder / entry.name).open("xb") as output:
                shutil.copyfileobj(tar.extractfile(entry), output)
                os.fsync(output.fileno())
    require(not remaining, "Incomplete SSH transfer.")
    # Drain the tar record padding so the sender can finish on a small pipe.
    while stream.read(65536):
        pass
