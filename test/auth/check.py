"""Exercise authentication and API examples against a disposable container."""
import http.client
import json
import secrets
import subprocess
import sys
import time

from provision import EMAIL, provision

container = sys.argv[1]
password = secrets.token_urlsafe(24)
provision(container, password)


def session(cookie):
    for _ in range(60):
        conn = http.client.HTTPConnection("127.0.0.1", 18190, timeout=5)
        try:
            conn.request("GET", "/api/auth/session", headers={"Cookie": cookie})
            return conn.getresponse().status
        except (OSError, http.client.HTTPException):
            time.sleep(0.15)
        finally:
            conn.close()
    raise RuntimeError("Authentication server unavailable")


assert session("") == 401
with_password = json.dumps({"email": EMAIL, "password": password})
conn = http.client.HTTPConnection("127.0.0.1", 18190, timeout=5)
conn.request("POST", "/api/auth/login", with_password, {"Content-Type": "application/json"})
response = conn.getresponse()
assert response.status == 200
cookie = response.getheader("Set-Cookie").split(";", 1)[0]
conn.close()
subprocess.run(["docker", "restart", container], check=True)
assert session(cookie) == 200
print("Go restored the session after restart.")
subprocess.run(["sh", "bin/vite.sh", "browser"], input=password, text=True, check=True)

subprocess.run(["node", "test/auth/mobile.mjs"], input=password, text=True, check=True)
