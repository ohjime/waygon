"""Initialize secrets once. Never silently reset credentials on an existing host."""
import os
from pathlib import Path
import re
import secrets
import sys


# A bundled module's __file__ lives in a temporary extraction directory.
# Anchor private files and the production-host check to the executable in bin/.
ROOT = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parents[1]


def read_settings(path):
    values = {}
    for row in path.read_text(encoding="utf-8").splitlines():
        if "=" not in row or row.lstrip().startswith("#"):
            continue
        name, value = row.split("=", 1)
        if name in values:
            sys.exit(f"Duplicate setting in {path.name}. Keep one assignment per key.")
        values[name] = value.strip().strip("\"'")
    return values


def create(path, example, passwords, production, settings=None, *, check=False, notify=print):
    if path.is_symlink() or (path.exists() and not path.is_file()):
        sys.exit(f"Expected a regular file at {path}.")
    if path.exists():
        if path.stat().st_mode & 0o077:
            sys.exit(f"Keep {path.name} private. Use chmod 600 on the file.")
        values = read_settings(path)
        project = values.get("WAYGON_LOCAL_PROJECT")
        if project and (project == "waygon-production" or not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", project)):
            sys.exit("Choose a valid, separate local Compose name for WAYGON_LOCAL_PROJECT.")
        for key in passwords:
            # Upgrade the original local stack without touching its passwords.
            if key == "SESSION_KEY" and key not in values and not production and not check:
                with path.open("a") as f:
                    f.write("\nSESSION_KEY=" + secrets.token_hex(32) + "\n")
                continue
            if not values.get(key):
                sys.exit(f"Missing {key} in {path}. Restore the matching credentials.")
            if key == "SESSION_KEY" and not re.fullmatch("[0-9a-fA-F]{64}", values[key]):
                sys.exit("Restore the original 64-character hexadecimal SESSION_KEY.")
        return
    if check:
        sys.exit(f"Missing {path.name}. Run make setup or restore the original credentials.")
    template = Path(example).read_text()
    for key in passwords:
        template = template.replace(f"{key}=\n", f"{key}={secrets.token_hex(32)}\n")
    for old, new in (settings or {}).items():
        template = template.replace(old, new)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write(template)
    notify(f"Created {path.name}. Keep it with its Postgres volume.")


def initialize(production=False, *, check=False, progress=None):
    env = ROOT / "env"
    marker = env / ".env.production"
    if env.is_symlink() or marker.is_symlink() or production != marker.is_file():
        sys.exit("Use a separate checkout for the production stack.")
    if (env / ".env.keycloak").exists() and not (env / ".env").exists():
        sys.exit("Restore env/.env for the existing stack before continuing.")
    if production and (env / ".accounts-ready").exists() and not (env / ".env.keycloak").exists():
        sys.exit("Restore the production Keycloak credentials before continuing.")
    if progress:
        progress("Checking the database passwords and session key")
    create(env / ".env", env / ".env.dev.example",
           ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD", "SESSION_KEY"), production,
           check=check, notify=progress or print)
    if progress:
        progress("Checking the Keycloak database and administrator settings")
    create(env / ".env.keycloak", env / ".env.keycloak.example",
           ("KC_DB_PASSWORD", "KC_BOOTSTRAP_ADMIN_PASSWORD"), production,
           {"local-admin": "waygon-admin", "8191": "18193", "1000000000": "2000000000"}
           if production else {}, check=check, notify=progress or print)


if __name__ == "__main__":
    initialize("--production" in sys.argv)
