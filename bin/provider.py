"""Add or rotate a legacy provider file in ignored, private project directories.

Run locally, once, for a particular provider. Secrets travel in an ordinary
loopback form body and over SSH stdin, never in a URL or command argument.
Nothing here enables a delivery channel, creates a charge or restarts a service.
"""
import argparse
import html
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler
from socketserver import TCPServer
from urllib.parse import parse_qs

from config_paths import ROOT, installation, keep_private, require_production
from service_config import ConfigError, FIELDS, ServiceEnv, validate, write_private

DIRECTORY = ROOT / "env/provider-staging"


def save(path, data, replace):
    fd, name = tempfile.mkstemp(dir=DIRECTORY)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(data, stream)
            stream.flush()
            os.fsync(stream.fileno())
        if replace:
            os.replace(name, path)
        else:
            os.link(name, path)  # fail without overwriting a concurrent save
    finally:
        Path(name).unlink(missing_ok=True)


def collect(provider, path, replace):
    if path.exists() and not replace:
        sys.exit("A private file already exists. Use --replace to update it.")
    known = json.loads(path.read_text()) if path.exists() else {}
    fields = FIELDS[provider]
    token = secrets.token_urlsafe(32)

    class Form(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, code, body):
            self.send_response(code)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Referrer-Policy", "same-origin")
            self.send_header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'unsafe-inline'")
            self.end_headers()
            self.wfile.write(body.encode())

        def valid(self):
            return self.headers.get("Host") == host and self.path == "/"

        def do_GET(self):
            if not self.valid():
                return self.reply(404, "Unavailable")
            inputs = "".join(
                f'<label>{html.escape(field.label)}<input type="password" name="{key}" autocomplete="new-password"></label>'
                for key, field in fields.items()
            )
            self.reply(200, f"""<!doctype html><title>Waygon · {provider}</title>
            <style>body{{margin:6vh auto;width:min(480px,92%);font:16px system-ui;color:#162b42}}
            label,input{{display:block}}input,button{{width:100%;padding:12px;border:1px solid #bcc9d7;
            border-radius:6px;box-sizing:border-box;margin:6px 0 20px}}button{{color:white;background:#1558ad;font:inherit}}</style>
            <h1>Waygon · {provider}</h1><p>Save privately in this checkout. Delivery stays off.
            Leave fields blank to keep their current values. No existing values are displayed.</p>
            <form method="post" action="/" autocomplete="off">
            <input type="hidden" name="form" value="{token}">{inputs}<button>Save in this checkout</button></form>""")

        def do_POST(self):
            if not self.valid() or self.headers.get("Origin") != "http://" + host:
                return self.reply(403, "Access requires the local form.")
            if self.headers.get_content_type() != "application/x-www-form-urlencoded":
                return self.reply(415, "Check the form type.")
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size < 16384:
                    raise ValueError
                raw = parse_qs(self.rfile.read(size).decode(), strict_parsing=True, max_num_fields=8)
                if raw.pop("form", []) != [token] or not raw or not raw.keys() <= fields.keys() or any(len(v) != 1 for v in raw.values()):
                    raise ValueError
                data = {k: raw.get(k, [known.get(k, "")])[0] for k in fields}
                validate(provider, data, partial=True)
                save(path, data, replace)
            except (ValueError, OSError):
                return self.reply(400, "Check the fields, then go back and try again.")
            self.server.done = True
            self.reply(200, "<h1>Saved privately</h1><p>No services were enabled.</p>")

    class Local(TCPServer):
        def get_request(self):
            connection, peer = super().get_request()
            connection.settimeout(5)
            return connection, peer

        def handle_error(self, *args):
            pass

    with Local(("127.0.0.1", 0), Form) as server:
        host = f"127.0.0.1:{server.server_address[1]}"
        print(f"Open http://{host}/ on this computer within ten minutes.", flush=True)
        server.timeout = 2
        server.done = False
        stop = time.monotonic() + 600
        while not server.done and time.monotonic() < stop:
            server.handle_request()
        if not server.done:
            sys.exit("Expired. No changes saved.")


def install(provider, path, replace):
    data = json.loads(path.read_text())
    validate(provider, data, partial=True)
    # Only fixed choices enter the remote shell. Validate paths and ownership
    # using the receiving checkout's setup rules, under its deployment lock.
    remote = ("cd /opt/waygon-production && test -f env/.env.production && "
              f"python3 -B bin/provider.py receive {provider}" + (" --replace" if replace else ""))
    subprocess.run(["ssh", "-T", "-o", "BatchMode=yes", "-o", "RemoteCommand=none",
                    "-o", "StrictHostKeyChecking=yes", "waygon", remote],
                   input=json.dumps(data).encode(), check=True)


def receive(provider, replace):
    require_production()
    with installation(True) as (directory, production):
        if not production:
            raise ConfigError("Expected the production checkout.")
        env = ServiceEnv(directory / "services.env")
        if env.credentials(provider) is not None:
            raise ConfigError("This service uses environment settings. Rotate it with make setup on Waygon.")
        path = directory / f"{provider}.json"
        if path.is_symlink() or (path.exists() and not replace):
            raise ConfigError("Refusing to overwrite a provider file. Check the target or use --replace.")
        data = json.loads(sys.stdin.buffer.read(65537))
        if not isinstance(data, dict):
            raise ConfigError("Expected a provider object.")
        validate(provider, data, partial=True)
        write_private(path, json.dumps(data), server=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["save", "install", "receive"])
    parser.add_argument("provider", choices=[name for name in FIELDS if name != "firebase"])
    parser.add_argument("--replace", action="store_true", help="Update a previously saved file")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.action == "receive":
            receive(args.provider, args.replace)
            return
        if (ROOT / "env").is_symlink() or (ROOT / "env/.env.production").exists():
            raise ConfigError("Use a local developer checkout to stage credentials.")
        keep_private()
        old = Path.home() / ".local/share/waygon/providers"
        if (old.exists() or old.is_symlink()) and not DIRECTORY.exists():
            raise ConfigError("Review make migrate-config GROUP=staging before staging another upload.")
        DIRECTORY.mkdir(exist_ok=True, mode=0o700)
        path = DIRECTORY / (args.provider + ".json")
        if (DIRECTORY.is_symlink() or path.is_symlink() or DIRECTORY.stat().st_mode & 0o077
                or (path.exists() and (not path.is_file() or path.stat().st_mode & 0o077))):
            raise ConfigError("Use a private directory (0700) and regular files (0600).")
        (collect if args.action == "save" else install)(args.provider, path, args.replace)
    except ConfigError as error:
        sys.exit(str(error))
    except (OSError, ValueError, subprocess.CalledProcessError):
        sys.exit("Check the private file and the Waygon host. No credentials were printed.")
    print("Saved. No activation or delivery was requested.")


if __name__ == "__main__":
    main()
