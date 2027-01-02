"""Create initial or named identities privately. Never reset an existing account."""
import argparse
import hashlib
import re
import json
import os
from pathlib import Path
import secrets
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def read_env(path):
    return dict(row.split("=", 1) for row in path.read_text().splitlines()
                if "=" in row and not row.lstrip().startswith("#"))


def credential_directory():
    base = Path("env/accounts")
    if Path("env/.env.production").exists():
        return base / "initial"
    env = Path("env/.env")
    project = read_env(env).get("WAYGON_LOCAL_PROJECT", "") if env.exists() else ""
    if project and not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", project):
        sys.exit("Use a simple Compose name for WAYGON_LOCAL_PROJECT.")
    return base / "local" / project


def check_handoff_path():
    group = "initial" if Path("env/.env.production").exists() else "local"
    old = Path.home() / ".local/share/waygon" / group
    if (old.exists() or old.is_symlink()) and not (Path("env/accounts") / group).exists():
        sys.exit(f"Review make migrate-config GROUP={group} before issuing new credentials.")


def administrator(env):
    port = int(os.getenv("KEYCLOAK_PORT", env["KEYCLOAK_PORT"]))
    origin = f"http://127.0.0.1:{port}"
    form = urlencode(dict(client_id="admin-cli", grant_type="password",
                          username=os.getenv("KC_BOOTSTRAP_ADMIN_USERNAME", env["KC_BOOTSTRAP_ADMIN_USERNAME"]),
                          password=os.getenv("KC_BOOTSTRAP_ADMIN_PASSWORD", env["KC_BOOTSTRAP_ADMIN_PASSWORD"])))
    # The admin endpoint is reachable on host loopback only. App clients cannot use password grants.
    with urlopen(origin + "/realms/master/protocol/openid-connect/token", form.encode(), timeout=10) as res:
        access = json.load(res)["access_token"]

    def admin(path, body=None, method=None):
        request = Request(origin + "/admin/realms/waygon" + ("/" + path if path else ""),
                          method=method,
                          data=json.dumps(body).encode() if body is not None else None,
                          headers={"Authorization": "Bearer " + access, "Content-Type": "application/json"})
        with urlopen(request, timeout=10) as response:
            if response.status == 200:
                return json.load(response)

    return admin


def provision(env, directory, member=None, *, theme_only=False):
    admin = administrator(env)
    # Import is skipped on an existing database. Update only the Waygon login theme.
    if member is None and admin("").get("loginTheme") != "waygon":
        admin("", {"loginTheme": "waygon"}, method="PUT")
        if admin("").get("loginTheme") != "waygon":
            sys.exit("Waygon login theme was not applied.")
    if theme_only:
        return

    if directory.is_symlink() or (not directory.is_absolute() and any(p.is_symlink() for p in directory.parents)):
        sys.exit("Use a private account directory without links.")
    directory.mkdir(parents=True, mode=0o700, exist_ok=True)
    if not directory.is_dir() or directory.stat().st_mode & 0o077:
        sys.exit("Account directories must be private (0700).")
    accounts = [member] if member else [("dispatch", "dispatch-admin"), ("driver", "driver")]
    for name, role in accounts:
        query = "users?" + urlencode({"username": name, "exact": "true"})
        users = admin(query)
        # Keep even email-shaped usernames out of file names and shell output.
        tag = hashlib.sha256(name.encode()).hexdigest()[:32] if member else name
        path = directory / (tag + ".txt")
        created = not users
        if created:
            if member and path.exists():
                sys.exit("A private file already exists without a matching identity. Review before issuing a new password.")
            if not path.exists():
                with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
                    f.write(secrets.token_urlsafe(24) + "\n")
            if path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
                sys.exit("Check password file ownership and mode 0600.")
            password = path.read_text().strip()
            if len(password) < 24:
                sys.exit(f"Check the private {name} password file")
            admin("users", {"username": name, "firstName": "Waygon", "lastName": "Member" if member else name.title(),
                            "enabled": True, "email": tag + "@example.test", "emailVerified": not member,
                            "credentials": [{"type": "password", "value": password, "temporary": bool(member)}]})
            users = admin(query)
            if len(users) != 1 or users[0]["username"] != name:
                sys.exit("Unable to confirm new account")
            admin(f"users/{users[0]['id']}/role-mappings/realm", [admin("roles/" + role)])
        if len(users) != 1 or not users[0]["enabled"]:
            sys.exit("Review existing account before continuing")
        roles = {entry["name"] for entry in admin(f"users/{users[0]['id']}/role-mappings/realm")}
        if roles.intersection({"driver", "dispatch-admin"}) != {role}:
            sys.exit("Unexpected permissions. No existing identities were changed.")
        if member:
            print(f"Created {role}. Private one-time password file {path}" if created
                  else f"Existing {role} role verified. No changes.")
        else:
            print(f"{name} role verified")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--theme-only", action="store_true", help="Apply the login theme without provisioning any users")
    mode.add_argument("--member", action="store_true", help="Provision one named member with a temporary password")
    args = parser.parse_args()
    if args.directory is None:
        if not args.theme_only:
            check_handoff_path()
        args.directory = credential_directory()
    account = None
    if args.member:
        username = input("Keycloak username from the pending profile: ").strip().lower()
        role = input("Realm role (driver or dispatch-admin): ").strip()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._@+-]{0,253}", username) or username in ("dispatch", "driver"):
            sys.exit("Enter a valid, separate username.")
        if role not in ("driver", "dispatch-admin"):
            sys.exit("Invalid role.")
        account = (username, role)
        args.directory = args.directory / "members"
    try:
        provision(read_env(Path("env/.env.keycloak")), args.directory, account, theme_only=args.theme_only)
    except HTTPError as err:
        sys.exit(f"Keycloak setup failed with HTTP {err.code}. Check the private admin configuration.")
