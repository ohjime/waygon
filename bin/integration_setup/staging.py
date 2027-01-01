"""Build a candidate outside Git. Bind each file to the reviewed configuration."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat

from .profile import MAPS, account, decode, require


ROOT = Path(__file__).resolve().parents[2]
INPUTS = {
    "maps-browser": ("maps-browser.key",),
    "maps-android": ("maps-android.key",),
    "messaging": ("messaging.json", "google-services.json"),
    "storage": ("storage.json",),
    "twilio": ("twilio.json",),
}
# Only this adapter knows the two slots accepted by the current runtime.
# Never infer a project's ID from a filename or from a missing profile.
LEGACY_SLOT = "waygon-c852d"
OLD_BUCKET = LEGACY_SLOT + ".firebasestorage.app"


def layout(name, cfg):
    legacy = cfg.get("project") == LEGACY_SLOT
    if name == "storage":
        require((cfg["bucket"] == OLD_BUCKET) == legacy,
                "The current runtime cannot select this bucket with that project. Stop before cutover.")
        if legacy:
            return ["server/images.json"]
        return ["server/images-openwagon.json", "selectors/storage-routing.json"]
    if name == "messaging":
        if legacy:
            return ["server/firebase.json", "build/firebase/google-services.json"]
        return ["server/firebase-openwagon.json", "build/firebase/openwagon/google-services.json",
                "selectors/firebase-routing.json"]
    suffix = "" if cfg.get("slot") == "original" else "-openwagon"
    return {
        "maps-browser": [f"server/maps{suffix}.json", "selectors/maps-routing.json"],
        "maps-android": [f"build/android/maps{suffix}.key"],
        "twilio": ["server/twilio.json"],
    }[name]


def private_dir(path):
    path = path.absolute()
    require(path.resolve(strict=True) == path and not path.is_relative_to(ROOT)
            and not any((p / ".git").exists() for p in (path, *path.parents)),
            "Use a physical private directory outside any checkout.")
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
            and stat.S_IMODE(info.st_mode) == 0o700, "Use your own directory with mode 0700.")


def new_path(path):
    private_dir(path.parent)
    require(path.name not in ("", ".", "..") and not os.path.lexists(path),
            "Destination exists or is unsafe. Choose a new name. Nothing will be replaced.")


def read_private(path):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        st = os.fstat(stream.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_uid == os.geteuid() and st.st_nlink == 1
                and stat.S_IMODE(st.st_mode) == 0o600 and 0 < st.st_size <= 65536,
                "Use private, non-linked, regular input files with mode 0600 (up to 64 KiB).")
        data = stream.read(65537)
        require(len(data) == st.st_size, "Input changed during setup.")
        return data


def encoded(value):
    data = (json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n").encode()
    require(len(data) <= 65536, "Provider JSON exceeds 64 KiB.")
    return data


def identity(data, cfg):
    obj = decode(data)
    require(isinstance(obj, dict) and obj.get("type") == "service_account"
            and obj.get("project_id") == cfg["project"] and obj.get("client_email") == account(cfg)
            and obj.get("token_uri") == "https://oauth2.googleapis.com/token"
            and re.fullmatch(r"[0-9a-fA-F]{40}", obj.get("private_key_id", ""))
            and re.fullmatch(r"-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PRIVATE KEY-----\s*",
                             obj.get("private_key", "")),
            "Service account metadata or key envelope mismatch. Check the dedicated identity.")
    return data


def contains_server_key(value):
    if isinstance(value, dict):
        return bool({"private_key", "private_key_id", "client_email"} & value.keys()) or any(
            contains_server_key(child) for child in value.values())
    if isinstance(value, list):
        return any(contains_server_key(child) for child in value)
    return isinstance(value, str) and "-----BEGIN PRIVATE KEY-----" in value


def android_client(data, cfg, app_id):
    obj = decode(data)
    require(isinstance(obj, dict) and not contains_server_key(obj),
            "Expected an Android client file.")
    project = obj.get("project_info", {})
    number = project.get("project_number", "")
    matches = [c for c in obj.get("client", []) if
               c.get("client_info", {}).get("android_client_info", {}).get("package_name") == cfg["package"]]
    require(project.get("project_id") == cfg["project"] and re.fullmatch(r"[0-9]+", number)
            and len(matches) == 1, "Check the Android client project, project number and package.")
    client = matches[0]
    found_id = client["client_info"].get("mobilesdk_app_id", "")
    require(re.fullmatch(r"1:" + number + r":android:[a-f0-9]+", found_id)
            and (app_id is None or app_id == found_id)
            and any(re.fullmatch(r"[A-Za-z0-9_-]{30,100}", k.get("current_key", ""))
                    for k in client.get("api_key", [])), "Android client identifiers or API key missing.")
    return data


def twilio(data, cfg):
    obj = decode(data)
    sender = r"MG[0-9A-Fa-f]{32}" if cfg["sender"] == "service" else r"\+[1-9][0-9]{7,14}"
    require(isinstance(obj, dict) and set(obj) == {"account", "key", "secret", "from"}
            and re.fullmatch(r"AC[0-9A-Fa-f]{32}", obj["account"])
            and re.fullmatch(r"SK[0-9A-Fa-f]{32}", obj["key"])
            and re.fullmatch(r"[!-~]{16,200}", obj["secret"])
            and re.fullmatch(sender, obj["from"]),
            "Check the Twilio account, restricted key pair and approved sender type.")
    return encoded(obj)


def sender_identity(directory, cfg):
    obj = decode(twilio(read_private(directory / "twilio.json"), cfg))
    return obj["account"], obj["from"]


def maps_key(raw):
    key = raw.strip()
    require(re.fullmatch(rb"[A-Za-z0-9_-]{30,100}", key), "Invalid Maps key file.")
    return key


def routing(name, cfg):
    if name == "maps-browser":
        return encoded({"profile": "legacy" if cfg.get("slot") == "original" else "openwagon"})
    if name == "messaging":
        return encoded({"projectId": cfg["project"], "enabled": False})
    require(name == "storage", "No routing file for this integration.")
    return encoded({"projectId": cfg["project"], "bucket": cfg["bucket"]})


def assemble(selected, inputs, fetched):
    files, keys = {}, []
    client = b""
    for name, cfg in selected.items():
        paths = layout(name, cfg)
        state = fetched.get(name, {})
        if name in MAPS:
            raw = state["content"] if state else read_private(inputs / INPUTS[name][0])
            key = maps_key(raw)
            keys.append(key)
            if name == "maps-browser":
                files[paths[0]] = encoded({"browserKey": key.decode("ascii")})
                files[paths[1]] = routing(name, cfg)
            else:
                files[paths[0]] = key + b"\n"
            continue
        raw = read_private(inputs / INPUTS[name][0])
        if name == "twilio":
            files[paths[0]] = twilio(raw, cfg)
            continue
        files[paths[0]] = identity(raw, cfg)
        if name == "messaging":
            data = state["content"] if state else read_private(inputs / "google-services.json")
            client = files[paths[1]] = android_client(data, cfg, state.get("app_id"))
            if len(paths) == 3:
                files[paths[2]] = routing(name, cfg)
        elif len(paths) == 2:
            files[paths[1]] = routing(name, cfg)
    require(len(set(keys)) == len(keys) and not any(k in client for k in keys),
            "Maps keys must be separate from each other and the Firebase client.")
    return files


def write_new(path, data):
    with path.open("xb") as stream:
        os.fchmod(stream.fileno(), 0o600)
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def save(directory, files, selected):
    # All content has been validated. Claim the destination once, including
    # against a concurrent stage. Never clean or reuse someone else's path.
    directory.mkdir(mode=0o700)
    for relative, data in files.items():
        dest = directory / relative
        dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        write_new(dest, data)
    hashes = {path: hashlib.sha256(data).hexdigest() for path, data in files.items()}
    write_new(directory / "COMPLETE", encoded({"version": 1, "profiles": selected, "sha256": hashes}))


def transfer_file(directory, name, cfg, relative):
    """Use the selected, validated server payload only. Never enumerate the build tree."""
    private_dir(directory)
    private_dir((directory / relative).parent)
    marker = decode(read_private(directory / "COMPLETE"))
    require(marker.get("version") == 1 and marker["profiles"].get(name) == cfg,
            "Restage this integration with the reviewed profile.")
    data = read_private(directory / relative)
    hashes = marker["sha256"]
    digest = hashlib.sha256(data).hexdigest()
    require(hashes.get(relative) == digest, "Candidate changed. Restage before transfer.")
    credential = layout(name, cfg)[0]
    expected = "-"
    if relative.startswith("selectors/"):
        require(data == routing(name, cfg), "Routing candidate does not match the profile.")
        expected = hashes[credential]
        require(re.fullmatch("[a-f0-9]{64}", expected), "Invalid credential reference.")
    elif name == "maps-browser":
        obj = decode(data)
        require(set(obj) == {"browserKey"}, "Unexpected browser credential fields.")
        maps_key(obj["browserKey"].encode())
    else:
        identity(data, cfg)
    return data, (digest + "\n" + expected + "\n").encode("ascii")
