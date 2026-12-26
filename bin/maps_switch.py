"""Change the Maps switch only, under services.sh's deployment lock."""
import json
import os
from pathlib import Path
import socket
import sys
import tempfile

MODES = {"sms": "twilio", "push": "fcm", "email": "sendgrid resend smtp",
         "payment": "stripe-test stripe-live", "maps": "google"}


def read(path):
    if path.is_symlink():
        raise ValueError
    if not path.exists():
        return {}
    if not path.is_file() or path.stat().st_size > 65536 or path.stat().st_mode & 0o007:
        raise ValueError

    def unique(items):
        result = dict(items)
        if len(items) != len(result):
            raise ValueError
        return result

    result = json.loads(path.read_text(), object_pairs_hook=unique)
    if not isinstance(result, dict) or any(k not in MODES or v not in ["", *MODES[k].split()] for k, v in result.items()):
        raise ValueError
    return result


def switch(directory, enabled):
    path = directory / "activation.json"
    config = read(path)
    if enabled:
        if not (directory / "maps.json").is_file():
            raise ValueError
        config["maps"] = "google"
    else:
        config.pop("maps", None)
    fd, tmp = tempfile.mkstemp(dir=directory)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(config, f)
            f.write("\n")
            f.flush()
            os.fchown(f.fileno(), 0, 65532)
            os.fchmod(f.fileno(), 0o440)
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


if __name__ == "__main__":
    if (socket.gethostname().split(".")[0] != "waygon" or Path.cwd() != Path("/opt/waygon-production")
            or sys.argv[1:] not in (["maps-on"], ["maps-off"])):
        sys.exit("Run make maps-on or make maps-off for the Waygon host.")
    try:
        switch(Path("/opt/waygon-providers"), sys.argv[1] == "maps-on")
    except (OSError, ValueError):
        sys.exit("Check the private activation file and Maps configuration.")
