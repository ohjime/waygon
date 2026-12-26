"""Add or rotate one Waygon provider file outside Git.

Run locally, once, for a particular provider. Secrets travel in an ordinary
loopback form body and over SSH stdin, never in a URL or command argument.
Nothing here enables a delivery channel, creates a charge or restarts a service.
"""
import argparse
import html
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler
from socketserver import TCPServer
from urllib.parse import parse_qs

DIRECTORY = Path.home() / ".local/share/waygon/providers"
# A sender or webhook may be provisioned separately, after the one-time key.
# A blank field is preserved on update. The application checks completeness.
FIELDS = {
    "twilio": {"account": "Account SID", "key": "Restricted key SID", "secret": "API secret", "from": "Sender number or Messaging Service SID"},
    "sendgrid": {"key": "Mail Send API key", "from": "Verified sender email"},
    "resend": {"key": "Sending-only key", "from": "Verified sender email"},
    "smtp": {"host": "SMTP host", "port": "TLS port (465 or 587)", "username": "Username", "password": "Password", "from": "Verified sender email"},
    "stripe": {"key": "Restricted sandbox Checkout key", "signingSecret": "Webhook signing secret"},
    "stripe-live": {"key": "Restricted live Checkout key", "signingSecret": "Live webhook signing secret"},
    "maps": {"browserKey": "Restricted browser key"},
}
FORMATS = {
    ("twilio", "account"): r"AC[0-9a-fA-F]{32}",
    ("twilio", "key"): r"SK[0-9a-fA-F]{32}",
    ("twilio", "secret"): r"[!-~]{16,200}",
    ("twilio", "from"): r"(?:\+[1-9]\d{7,14}|MG[0-9a-fA-F]{32})",
    ("resend", "key"): r"re_[a-zA-Z0-9_-]{18,250}",
    ("sendgrid", "key"): r"SG\.[\w.\-]{20,}",
    ("stripe", "key"): r"rk_test_[a-zA-Z0-9]{15,}",
    ("stripe-live", "key"): r"rk_live_[a-zA-Z0-9]{15,}",
    ("stripe-live", "signingSecret"): r"whsec_[a-zA-Z0-9]{15,}",
    ("stripe", "signingSecret"): r"whsec_[a-zA-Z0-9]{15,}",
    ("smtp", "port"): r"465|587",
    ("maps", "browserKey"): r"[a-zA-Z0-9_-]{30,100}",
}


def check(provider, data):
    if set(data) != set(FIELDS[provider]):
        raise ValueError
    for name, value in data.items():
        if not value and name in {"from", "signingSecret"}:
            continue
        if not re.fullmatch(FORMATS.get((provider, name), r"[^\x00-\x1f]{1,512}"), value, re.ASCII):
            raise ValueError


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
                f'<label>{html.escape(label)}<input type="password" name="{key}" autocomplete="new-password"></label>'
                for key, label in fields.items()
            )
            self.reply(200, f"""<!doctype html><title>Waygon · {provider}</title>
            <style>body{{margin:6vh auto;width:min(480px,92%);font:16px system-ui;color:#162b42}}
            label,input{{display:block}}input,button{{width:100%;padding:12px;border:1px solid #bcc9d7;
            border-radius:6px;box-sizing:border-box;margin:6px 0 20px}}button{{color:white;background:#1558ad;font:inherit}}</style>
            <h1>Waygon · {provider}</h1><p>Save privately on this Mac. Delivery stays off.
            Leave fields blank to keep their current values. No existing values are displayed.</p>
            <form method="post" action="/" autocomplete="off">
            <input type="hidden" name="form" value="{token}">{inputs}<button>Save on this Mac</button></form>""")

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
                check(provider, data)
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
        print(f"Open http://{host}/ on this Mac within ten minutes.", flush=True)
        server.timeout = 2
        server.done = False
        stop = time.monotonic() + 600
        while not server.done and time.monotonic() < stop:
            server.handle_request()
        if not server.done:
            sys.exit("Expired. No changes saved.")


def install(provider, path, replace):
    data = json.loads(path.read_text())
    check(provider, data)
    # Only fixed choices enter the remote shell. Do not reuse a development host.
    target = f"/opt/waygon-providers/{provider}.json"
    remote = f"""set -eu
    test "$(hostname -s)" = waygon
    test -f /opt/waygon-production/env/.env.production
    umask 077
    install -d -o root -g 65532 -m 0750 /opt/waygon-providers
    f=$(mktemp /opt/waygon-providers/.provider-XXXXXX)
    trap 'rm -f -- "$f"' EXIT
    cat > "$f"
    chown root:65532 "$f"
    chmod 0440 "$f"
    {"mv -T" if replace else "ln -T"} "$f" {target}
    """
    subprocess.run(["ssh", "-T", "-o", "BatchMode=yes", "-o", "RemoteCommand=none",
                    "-o", "StrictHostKeyChecking=yes", "waygon", remote],
                   input=json.dumps(data).encode(), check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["save", "install"])
    parser.add_argument("provider", choices=FIELDS)
    parser.add_argument("--replace", action="store_true", help="Update a previously saved file")
    args = parser.parse_args()
    os.umask(0o077)
    DIRECTORY.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = DIRECTORY / (args.provider + ".json")
    if DIRECTORY.is_symlink() or path.is_symlink() or DIRECTORY.stat().st_mode & 0o077 or (path.exists() and path.stat().st_mode & 0o077):
        sys.exit("Use a private directory (0700) and regular files (0600).")
    try:
        (collect if args.action == "save" else install)(args.provider, path, args.replace)
    except (OSError, ValueError, subprocess.CalledProcessError):
        sys.exit("Check the private file and the Waygon host. No credentials were printed.")
    print("Saved. No activation or delivery was requested.")


if __name__ == "__main__":
    main()
