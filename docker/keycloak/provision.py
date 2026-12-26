"""Create the two initial identities privately, never reset an existing account."""
import argparse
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


def provision(env, directory):
    port = int(os.getenv("KEYCLOAK_PORT", env["KEYCLOAK_PORT"]))
    origin = f"http://127.0.0.1:{port}"
    form = urlencode(dict(client_id="admin-cli", grant_type="password",
                          username=os.getenv("KC_BOOTSTRAP_ADMIN_USERNAME", env["KC_BOOTSTRAP_ADMIN_USERNAME"]),
                          password=os.getenv("KC_BOOTSTRAP_ADMIN_PASSWORD", env["KC_BOOTSTRAP_ADMIN_PASSWORD"])))
    # The admin endpoint is reachable on host loopback only. App clients cannot use password grants.
    with urlopen(origin + "/realms/master/protocol/openid-connect/token", form.encode(), timeout=10) as res:
        access = json.load(res)["access_token"]

    def admin(path, body=None):
        request = Request(origin + "/admin/realms/waygon/" + path,
                          data=json.dumps(body).encode() if body is not None else None,
                          headers={"Authorization": "Bearer " + access, "Content-Type": "application/json"})
        with urlopen(request, timeout=10) as response:
            if response.status == 200:
                return json.load(response)

    directory.mkdir(parents=True, mode=0o700, exist_ok=True)
    for name, role in (("dispatch", "dispatch-admin"), ("driver", "driver")):
        query = f"users?username={name}&exact=true"
        users = admin(query)
        path = directory / (name + ".txt")
        if not users:
            if not path.exists():
                with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
                    f.write(secrets.token_urlsafe(24) + "\n")
            password = path.read_text().strip()
            if len(password) < 24:
                sys.exit(f"Check the private {name} password file")
            admin("users", {"username": name, "firstName": "Waygon", "lastName": name.title(),
                            "enabled": True, "email": name + "@example.test", "emailVerified": True,
                            "credentials": [{"type": "password", "value": password, "temporary": False}]})
            users = admin(query)
            if len(users) != 1 or users[0]["username"] != name:
                sys.exit("Unable to confirm new account")
            admin(f"users/{users[0]['id']}/role-mappings/realm", [admin("roles/" + role)])
        if len(users) != 1 or not users[0]["enabled"]:
            sys.exit("Review existing account before continuing")
        roles = {entry["name"] for entry in admin(f"users/{users[0]['id']}/role-mappings/realm")}
        if roles.intersection({"driver", "dispatch-admin"}) != {role}:
            sys.exit(f"Unexpected {name} permissions. No existing identities were changed.")
        print(f"{name} role verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--directory", type=Path, default=Path.home() / ".local/share/waygon/local")
    args = parser.parse_args()
    try:
        provision(read_env(Path("env/.env.keycloak")), args.directory)
    except HTTPError as err:
        sys.exit(f"Keycloak setup failed with HTTP {err.code}. Check the private admin configuration.")
