"""Initialize secrets once. Never silently reset credentials on an existing host."""
import os
from pathlib import Path
import secrets
import sys


def create(path, example, passwords, settings=None):
    if path.exists():
        values = dict(row.split("=", 1) for row in path.read_text().splitlines()
                      if "=" in row and not row.lstrip().startswith("#"))
        for key in passwords:
            # Upgrade the original local stack without touching its passwords.
            if key == "SESSION_KEY" and key not in values and not production:
                with path.open("a") as f:
                    f.write("\nSESSION_KEY=" + secrets.token_hex(32) + "\n")
                continue
            if not values.get(key, "").strip().strip("\"'"):
                sys.exit(f"Missing {key} in {path}. Restore the matching credentials.")
        return
    template = Path(example).read_text()
    for key in passwords:
        template = template.replace(f"{key}=\n", f"{key}={secrets.token_hex(32)}\n")
    for old, new in (settings or {}).items():
        template = template.replace(old, new)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write(template)
    print(f"Created {path}. Keep it with its Postgres volume.")


production = "--production" in sys.argv
marker = Path("env/.env.production")
if production != marker.exists():
    sys.exit("Use a separate checkout for the production stack.")
create(Path("env/.env"), "env/.env.dev.example", ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD", "SESSION_KEY"))
create(Path("env/.env.keycloak"), "env/.env.keycloak.example",
       ("KC_DB_PASSWORD", "KC_BOOTSTRAP_ADMIN_PASSWORD"),
       {"local-admin": "waygon-admin", "8191": "18193", "1000000000": "2000000000"} if production else {})
