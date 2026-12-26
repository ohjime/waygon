"""Provision two synthetic demo accounts without putting a password in argv."""
import os
from pathlib import Path
import secrets
import subprocess
import sys

EMAIL = "dispatcher@example.test"
PASSWORD_FILE = Path.home() / ".local/share/evertransit/demo-password.txt"


def provision(container, password):
    for command, email in (("init-admin", EMAIL), ("init-driver", "driver@example.test")):
        subprocess.run(
            [os.environ.get("DOCKER", "docker"), "exec", "-i", container,
             "/dispatch", command, email],
            input=password + "\n", text=True, check=True,
        )


if __name__ == "__main__":
    PASSWORD_FILE.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    if not PASSWORD_FILE.exists():
        with os.fdopen(os.open(PASSWORD_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            f.write(f"demo{secrets.randbelow(10000):04d}\n")
    provision(sys.argv[1], PASSWORD_FILE.read_text().strip())
    print(f"Local demo only. Sign in as {EMAIL} or driver@example.test. Password saved privately at {PASSWORD_FILE}")
