"""Keep the same local Compose configuration between rebuilds."""
import os
from pathlib import Path
import secrets
import sys


def create(path, example, passwords):
    if path.exists():
        values = dict(row.split("=", 1) for row in path.read_text().splitlines()
                      if "=" in row and not row.lstrip().startswith("#"))
        for key in passwords:
            if not values.get(key, "").strip().strip("\"'"):
                sys.exit(f"Missing {key} in {path}. Restore the matching local credentials.")
        return
    template = Path(example).read_text()
    for key in passwords:
        template = template.replace(f"{key}=\n", f"{key}={secrets.token_hex(24)}\n")
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write(template)
    print(f"Created {path} for local Docker. Keep it with its Postgres volume.")


create(Path("env/.env"), "env/.env.dev.example", ("POSTGRES_PASSWORD", "POSTGRES_APP_PASSWORD"))
if "--keycloak" in sys.argv:
    create(Path("env/.env.keycloak"), "env/.env.keycloak.example",
           ("KC_DB_PASSWORD", "KC_BOOTSTRAP_ADMIN_PASSWORD"))
