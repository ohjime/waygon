"""Strict, public installation descriptions. No credential fields or executable options."""
import ipaddress
import json
from pathlib import Path
import re


class Problem(Exception):
    """Only messages constructed from trusted labels may reach the terminal."""


def require(ok, message):
    if not ok:
        raise Problem(message)


def unique(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON field.")
    return result


def decode(data):
    require(len(data) <= 65536, "Input exceeds 64 KiB.")
    try:
        return json.loads(data.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise Problem("Invalid UTF-8 JSON input.") from None


MAPS = ("maps-browser", "maps-android")
IDENTITIES = ("messaging", "storage")
FIELDS = {
    "maps-browser": ("project", "key_id", "origin"),
    "maps-android": ("project", "key_id", "package", "sha1"),
    "messaging": ("project", "identity", "role", "package"),
    "storage": ("project", "identity", "role", "bucket", "location"),
    "twilio": ("profile", "sender"),
}
PATTERNS = {
    "project": r"[a-z][a-z0-9-]{4,28}[a-z0-9]",
    "identity": r"[a-z][a-z0-9-]{4,28}[a-z0-9]",
    "role": r"[a-zA-Z][a-zA-Z0-9_.]{2,63}",
    "package": r"[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+",
    "key_id": r"[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}",
    "slot": r"original|alternate",
    "bucket": r"[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]",
    "location": r"[a-z][a-z0-9-]{1,30}",
    "sha1": r"(?:[0-9a-fA-F]{40}|(?:[0-9a-fA-F]{2}:){19}[0-9a-fA-F]{2})",
    "origin": r"https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::[1-9][0-9]{0,4})?",
    "profile": r"[a-zA-Z][a-zA-Z0-9_-]{0,49}",
    "sender": r"number|service",
    "service_name": r"[a-zA-Z][a-zA-Z0-9 _-]{0,62}",
}


def fingerprint(text):
    return text.replace(":", "").upper()


def account(cfg):
    return f"{cfg['identity']}@{cfg['project']}.iam.gserviceaccount.com"


def consistent(items):
    if all(k in items for k in MAPS):
        web, app = (items[k] for k in MAPS)
        require((web["project"], web["key_id"]) != (app["project"], app["key_id"]),
                "Use separate browser and Android key resources.")
    if all(k in items for k in IDENTITIES):
        msg, store = (items[k] for k in IDENTITIES)
        require(account(msg) != account(store), "Use different messaging and storage identities.")
        require((msg["project"], msg["role"]) != (store["project"], store["role"]),
                "Use separate custom roles.")
    if "messaging" in items and "maps-android" in items:
        require(items["messaging"]["package"] == items["maps-android"]["package"],
                "The two Android integrations must target the same package.")


def load(path):
    with Path(path).open("rb") as f:
        items = decode(f.read(65537))
    require(isinstance(items, dict) and items and items.keys() <= FIELDS.keys(),
            "Expected one or more supported integrations. See the example profile.")
    for name, obj in items.items():
        require(isinstance(obj, dict), f"{name} needs an object.")
        fields = FIELDS[name]
        if name in MAPS and "slot" in obj:
            fields += ("slot",)
        if name == "twilio" and obj.get("sender") == "service":
            fields += ("service_name",)
        require(set(fields) == obj.keys(), f"{name} requires exactly {', '.join(fields)}.")
        for key in fields:
            value = obj[key]
            require(isinstance(value, str) and len(value) <= 253
                    and re.fullmatch(PATTERNS[key], value, re.ASCII)
                    and not re.fullmatch(r"(?:AC|SK|MG)[a-fA-F0-9]{32}|AIza[\w-]{30,}", value),
                    f"Invalid public field {name}.{key}. Never put secrets in a profile.")
        if name == "maps-android":
            obj["sha1"] = fingerprint(obj["sha1"])
        if name == "maps-browser":
            port = obj["origin"][8:].split(":")
            require(len(port) == 1 or int(port[1]) <= 65535, "Invalid browser port.")
        if name in IDENTITIES:
            require(not obj["identity"].startswith("firebase-adminsdk"),
                    "Select a dedicated, limited service account.")
        if name == "storage":
            b = obj["bucket"]
            require(not any(part in b for part in ("..", ".-", "-.")) and not b.startswith("goog"),
                    "Invalid or reserved bucket name.")
            try:
                ipaddress.ip_address(b)
            except ValueError:
                pass
            else:
                raise Problem("An IP address cannot be a bucket name.")
    consistent(items)
    return items
