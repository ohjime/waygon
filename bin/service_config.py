"""Private Waygon service settings shared by the operator tools, never the apps."""

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


class ConfigError(Exception):
    """A diagnostic safe to print without exposing user input."""


@dataclass(frozen=True)
class Field:
    env: str
    label: str
    pattern: str = r"[^\x00-\x1f\x7f-\x9f\u2028\u2029]{1,512}"


MAILBOX = r"[A-Za-z0-9_%+'-]+(?:\.[A-Za-z0-9_%+'-]+)*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+"
SIGNING = r"whsec_[a-zA-Z0-9]{15,}"
# Each entry maps the original private JSON field to the server's environment.
FIELDS = {
    "maps": {
        "browserKey": Field("GOOGLE_MAPS_WEB_KEY", "Restricted Dispatch browser key", r"[a-zA-Z0-9_-]{30,100}"),
    },
    "firebase": {
        "account": Field("FIREBASE_SERVICE_ACCOUNT_JSON", "FCM sender service account JSON"),
    },
    "stripe": {
        "key": Field("STRIPE_TEST_SECRET_KEY", "Restricted sandbox Checkout key", r"rk_test_[a-zA-Z0-9]{15,}"),
        "signingSecret": Field("STRIPE_TEST_WEBHOOK_SECRET", "Sandbox webhook signing secret", SIGNING),
    },
    "stripe-live": {
        "key": Field("STRIPE_LIVE_SECRET_KEY", "Restricted live Checkout key", r"rk_live_[a-zA-Z0-9]{15,}"),
        "signingSecret": Field("STRIPE_LIVE_WEBHOOK_SECRET", "Live webhook signing secret", SIGNING),
    },
    "twilio": {
        "account": Field("TWILIO_ACCOUNT_SID", "Account SID", r"AC[0-9a-fA-F]{32}"),
        "key": Field("TWILIO_API_KEY_SID", "Restricted API key SID", r"SK[0-9a-fA-F]{32}"),
        "secret": Field("TWILIO_API_KEY_SECRET", "API key secret", r"[!-~]{16,200}"),
        "from": Field("TWILIO_PHONE_NUMBER", "Sender number or Messaging Service SID", r"\+[1-9]\d{7,14}|MG[0-9a-fA-F]{32}"),
    },
    "sendgrid": {
        "key": Field("SENDGRID_API_KEY", "Mail Send API key", r"SG\.[\w.\-]{20,}"),
        "from": Field("EMAIL_FROM_ADDRESS", "Verified SendGrid sender address", MAILBOX),
    },
    "resend": {
        "key": Field("RESEND_API_KEY", "Sending-only key", r"re_[a-zA-Z0-9_-]{18,250}"),
        "from": Field("RESEND_FROM_ADDRESS", "Verified Resend sender address", MAILBOX),
    },
    "smtp": {
        "host": Field("SMTP_HOST", "SMTP host", r"[A-Za-z0-9.-]{1,253}"),
        "port": Field("SMTP_PORT", "TLS port (465 or 587)", r"465|587"),
        "username": Field("SMTP_USERNAME", "SMTP username"),
        "password": Field("SMTP_PASSWORD", "SMTP password"),
        "from": Field("SMTP_FROM_ADDRESS", "Verified SMTP sender address", MAILBOX),
    },
}

# These are the existing activation.json values, independent of the credentials.
SWITCHES = {
    "maps": ("maps", "google"), "firebase": ("push", "fcm"),
    "stripe": ("payment", "stripe-test"), "stripe-live": ("payment", "stripe-live"),
    "twilio": ("sms", "twilio"), "sendgrid": ("email", "sendgrid"),
    "resend": ("email", "resend"), "smtp": ("email", "smtp"),
}
MODES = {(channel, "") for channel, _ in SWITCHES.values()} | set(SWITCHES.values())
ENV_FIELDS = {field.env: field for provider in FIELDS.values() for field in provider.values()}


def unique(items):
    result = dict(items)
    if len(items) != len(result):
        raise ConfigError("Duplicate JSON field. Check the private configuration.")
    return result


def read_private(path, *, group=False):
    if path.is_symlink() or not path.is_file():
        raise ConfigError(f"Use a regular private file for {path.name}.")
    st = path.stat()
    if st.st_size > 65536 or st.st_mode & (0o027 if group else 0o077):
        raise ConfigError(f"Check the size and private permissions of {path.name}.")
    return path.read_text(encoding="utf-8")


def write_private(path, text, *, server=False):
    """Replace a complete file atomically. Only mounted production JSON needs group access."""
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ConfigError(f"Expected a regular file for {path.name}.")
    if len(text.encode()) > 65536:
        raise ConfigError(f"{path.name} is too large.")
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".setup-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            if server:
                os.fchown(f.fileno(), 0, 65532)
                os.fchmod(f.fileno(), 0o440)
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def read_activation(path):
    if not path.exists() and not path.is_symlink():
        return {}
    data = json.loads(read_private(path, group=True), object_pairs_hook=unique)
    if not isinstance(data, dict) or any(
            not isinstance(value, str) or (key, value) not in MODES for key, value in data.items()):
        raise ConfigError("Unknown service selection in activation.json.")
    return data


def validate_sender(raw):
    """Check the same sender identity and key format as the Go FCM client, offline."""
    account = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(account, dict):
        raise ValueError
    project, email, key = (account.get(k) for k in ("project_id", "client_email", "private_key"))
    if (account.get("type") != "service_account" or account.get("token_uri") != "https://oauth2.googleapis.com/token"
            or not isinstance(account.get("private_key_id", ""), str)
            or not all(isinstance(v, str) for v in (project, email, key))
            or not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project)
            or not email.endswith("@" + project + ".iam.gserviceaccount.com")
            or not key.startswith("-----BEGIN PRIVATE KEY-----\n")):
        raise ValueError
    # Never pass key material in argv, diagnostics, or an additional disk file.
    try:
        check = subprocess.run(["openssl", "rsa", "-check", "-noout", "-passin", "pass:"],
                               input=key.encode(), capture_output=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        raise ConfigError("OpenSSL is required to verify the FCM sender.") from None
    if check.returncode:
        raise ValueError
    return account


def validate(provider, data, *, partial=False):
    if not isinstance(data, dict) or data.keys() != FIELDS[provider].keys():
        raise ValueError
    for name, field in FIELDS[provider].items():
        value = data[name]
        if not isinstance(value, str):
            raise ValueError
        if partial and not value and name in {"from", "signingSecret"}:
            continue
        if provider == "firebase":
            validate_sender(value)
        elif not re.fullmatch(field.pattern, value, re.ASCII):
            raise ValueError


def literal(value):
    # A trailing backslash can escape the closing single quote in Compose.
    # Double-quoted values also require escaping interpolation.
    if "'" in value or value.endswith("\\"):
        return json.dumps(value, ensure_ascii=False).replace("$", "$$")
    return "'" + value + "'"


class ServiceEnv:
    """Update one credential set without reformatting the rest of the env file."""

    def __init__(self, path):
        self.path = path
        self.lines = []
        self.values = {}
        self.positions = {}
        if not path.exists() and not path.is_symlink():
            return
        self.lines = read_private(path).splitlines()
        for index, line in enumerate(self.lines):
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            key, eq, raw = line.partition("=")
            if not eq or key not in ENV_FIELDS or key in self.values:
                raise ConfigError(f"Unknown or duplicate setting on services.env line {index+1}.")
            # Literal Compose single quotes preserve dollar signs, hashes and JSON escapes.
            if re.fullmatch(r"'(?:[^']|\\')*'", raw) and not raw.endswith("\\'"):
                value = raw[1:-1].replace("\\'", "'")
            elif raw.startswith('"') and '$' not in raw.replace('$$', ''):
                value = json.loads(raw).replace("$$", "$")
            elif re.fullmatch(r"[A-Za-z0-9_@%+=:,./-]*", raw):
                value = raw
            else:
                raise ConfigError(f"Use one single-quoted value on services.env line {index+1}.")
            self.positions[key] = index
            self.values[key] = value

    def credentials(self, provider, *, legacy=False):
        fields = FIELDS[provider]
        if any(field.env in self.values for field in fields.values()):
            return {name: self.values.get(field.env, "") for name, field in fields.items()}
        path = self.path.with_name(provider + ".json")
        if not legacy or (not path.exists() and not path.is_symlink()):
            return None
        raw = read_private(path, group=True)
        if provider == "firebase":
            return {"account": raw}
        return json.loads(raw, object_pairs_hook=unique)

    def save(self, provider, data):
        validate(provider, data)
        lines = self.lines.copy()
        for name, field in FIELDS[provider].items():
            key, value = field.env, data[name]
            line = key + "=" + literal(value)
            if key in self.positions:
                lines[self.positions[key]] = line
            else:
                pos = next((i for i, text in enumerate(lines) if text.startswith("# " + key + "=")), None)
                if pos is None:
                    lines.extend(["", "# " + field.label, line])
                else:
                    lines[pos] = line
        write_private(self.path, "\n".join(lines).lstrip("\n") + "\n")
        return ServiceEnv(self.path)
