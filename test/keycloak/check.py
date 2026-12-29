"""Probe local Keycloak before and after a restart. Never submit credentials."""
import http.client
import json
import os
import secrets
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit

base = sys.argv[1].rstrip("/")
port = urlsplit(base).port
if not port or base != f"http://127.0.0.1:{port}":
    sys.exit("Expected a loopback Keycloak URL with an explicit port")

realm = "/realms/waygon"
oidc = realm + "/protocol/openid-connect"
callback = f"http://127.0.0.1:{int(os.getenv('PORT', '8190'))}/auth/callback"


def get(path, expected=200):
    # Connect directly to the test container. Never follow a redirect to an app.
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        if response.status != expected:
            sys.exit(f"{path.split('?')[0]} returned {response.status}, expected {expected}")
        return response.read(), response.getheader("Location", "")
    finally:
        conn.close()


metadata = json.loads(get(realm + "/.well-known/openid-configuration")[0])
for field, path in (("issuer", realm), ("authorization_endpoint", oidc + "/auth"),
                    ("token_endpoint", oidc + "/token"), ("jwks_uri", oidc + "/certs"),
                    ("device_authorization_endpoint", oidc + "/auth/device")):
    if metadata.get(field) != base + path:
        sys.exit(f"Unexpected Waygon discovery field {field}")

keys = json.loads(get(oidc + "/certs")[0])["keys"]
signers = sorted(k["kid"] for k in keys if k.get("use") == "sig" and k.get("kid"))
if not signers:
    sys.exit("No signing keys published")
if len(sys.argv) > 2:
    snapshot = Path(sys.argv[2])
    if snapshot.exists():
        if json.loads(snapshot.read_text()) != signers:
            sys.exit("Realm signing keys changed across restart")
    else:
        snapshot.write_text(json.dumps(signers))

params = dict(client_id="dispatch", redirect_uri=callback, response_type="code", scope="openid")
auth = oidc + "/auth?" + urlencode(params)
# Only open the login page. No code is exchanged, so a random 43-character challenge suffices.
challenge = secrets.token_urlsafe(32)
body, _ = get(auth + "&code_challenge_method=S256&code_challenge=" + challenge)
if b'id="kc-form-login"' not in body:
    sys.exit("Dispatch login form missing")
if b'waygon-login' not in body or b'/css/waygon.css' not in body or b'/img/waygon.svg' not in body:
    sys.exit("Waygon login theme missing")

for query in ("", "&code_challenge_method=plain&code_challenge=" + challenge):
    _, location = get(auth + query, expected=302)
    error = parse_qs(urlsplit(location).query).get("error")
    if not location.startswith(callback + "?") or error != ["invalid_request"]:
        sys.exit("Expected dispatch to reject missing or plain PKCE")
print("Keycloak discovery, signing keys, dispatch login form and S256 enforcement passed.")
