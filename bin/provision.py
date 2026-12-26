"""Provision the single synthetic dispatcher without putting a password in argv."""
import os
from pathlib import Path
import secrets
import subprocess
import sys

EMAIL = "dispatcher@example.test"
PASSWORD_FILE = Path.home() / ".local/share/evertransit/demo-password.txt"


def provision(container, password):
    subprocess.run(
        [os.environ.get("DOCKER", "docker"), "exec", "-i", container,
         "/dispatch", "init-admin", EMAIL],
        input=password + "\n", text=True, check=True,
    )


if __name__ == "__main__":
    PASSWORD_FILE.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    if not PASSWORD_FILE.exists():
        with os.fdopen(os.open(PASSWORD_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            f.write(secrets.token_urlsafe(24) + "\n")
    provision(sys.argv[1], PASSWORD_FILE.read_text().strip())
    print(f"Local demo only. Sign in as {EMAIL}. Password saved privately at {PASSWORD_FILE}")
