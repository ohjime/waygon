"""Optional operator-run provisioning. Keep management credentials out of the runtime."""

import base64
import getpass
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlencode
import warnings

from service_config import ConfigError, FIELDS, read_private, unique, write_private


STRIPE_WEBHOOK_PATH = "/api/hooks/stripe"
STRIPE_WEBHOOK_VERSION = "2026-12-16.endive"
STRIPE_EVENTS = ("checkout.session.completed", "checkout.session.expired")
MAP_APIS = ("maps-backend.googleapis.com", "places.googleapis.com", "routes.googleapis.com")


def confirm(action):
    if input(action + " [y/N] ").strip().lower() not in ("y", "yes"):
        raise ConfigError("Stopped. No further changes requested.")


def hidden(field, label=None):
    while True:
        # getpass otherwise falls back to reading visible plaintext.
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            try:
                value = getpass.getpass((label or field.label) + " (hidden) > ")
            except getpass.GetPassWarning:
                raise ConfigError("Could not hide input. Use a private terminal or --from-env.") from None
        if re.fullmatch(field.pattern, value, re.ASCII):
            return value
        print("Check the format of " + (label or field.env) + ".")


def request(host, path, authorization, *, form=None, body=None, headers=None):
    """One HTTPS request to a fixed provider. No redirect, body logging or write retry."""
    headers = {**(headers or {}), "Authorization": authorization}
    data = None
    if form is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
        data = urlencode(form, doseq=True).encode()
    elif body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    connection = http.client.HTTPSConnection(host, timeout=30)
    try:
        connection.request("POST" if data is not None else "GET", path, data, headers)
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            raise ConfigError(f"{host} returned HTTP {response.status}. Check the account and permissions.")
        raw = response.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise ConfigError("Unexpectedly large provider response.")
        return json.loads(raw)
    except (http.client.HTTPException, OSError, ValueError):
        raise ConfigError(f"Could not confirm the response from {host}. Check the provider before retrying.") from None
    finally:
        connection.close()


def stripe_webhook(provider, endpoint):
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::\d{1,5})?", endpoint):
        raise ConfigError("Webhook registration needs a public HTTPS origin. For local forwarding use manual setup.")
    url = endpoint + STRIPE_WEBHOOK_PATH
    fields = FIELDS[provider]
    runtime = hidden(fields["key"])
    admin = hidden(fields["key"], "Temporary restricted key with webhook access in the same Stripe account")
    if runtime == admin:
        raise ConfigError("Keep webhook management separate from the server key.")
    headers = {"Stripe-Version": STRIPE_WEBHOOK_VERSION}
    path = "/v1/webhook_endpoints"
    auth = "Bearer " + admin
    cursor = {}
    matches = []
    for _ in range(100):
        page = request("api.stripe.com", path + "?" + urlencode({"limit": 100, **cursor}), auth, headers=headers)
        matches.extend(hook for hook in page["data"] if hook["url"] == url)
        if not page["has_more"]:
            break
        cursor = {"starting_after": page["data"][-1]["id"]}
    else:
        raise ConfigError("Could not safely check all existing Stripe endpoints.")
    if len(matches) > 1:
        raise ConfigError("Multiple Stripe endpoints match. Review them in the dashboard.")
    if matches:
        hook = matches[0]
    else:
        confirm(f"Create the Checkout webhook at {url}?")
        hook = request("api.stripe.com", path, auth, headers=headers, form={
            "url": url, "description": "Waygon Checkout", "api_version": STRIPE_WEBHOOK_VERSION,
            "enabled_events[]": STRIPE_EVENTS,
        })
    if (hook["url"] != url or hook["status"] != "enabled" or hook["livemode"] != (provider == "stripe-live")
            or hook.get("api_version") != STRIPE_WEBHOOK_VERSION
            or not set(STRIPE_EVENTS).issubset(hook["enabled_events"])):
        raise ConfigError("Check the existing Stripe endpoint's URL, version, events and mode in the dashboard.")
    signing = hidden(fields["signingSecret"]) if matches else hook["secret"]
    return {"key": runtime, "signingSecret": signing}


def twilio_key():
    fields = FIELDS["twilio"]
    account = hidden(fields["account"])
    sender = hidden(fields["from"])
    key = hidden(fields["key"], "Temporary provisioning key SID with API key creation permission")
    secret = hidden(fields["secret"], "Temporary provisioning key secret")
    auth = base64.b64encode(f"{key}:{secret}".encode()).decode()
    policy = {"allow": ["/twilio/messaging/messages/create"]}
    confirm("Create a restricted Twilio key for sending messages from this account?")
    result = request("iam.twilio.com", "/v1/Keys", "Basic " + auth, form={
        "AccountSid": account, "FriendlyName": "Waygon SMS", "KeyType": "restricted", "Policy": json.dumps(policy),
    })
    if result.get("policy") != policy:
        raise ConfigError("Unexpected Twilio key permissions. Review the key in the console before retrying.")
    return {"account": account, "key": result["sid"], "secret": result["secret"], "from": sender}


def sendgrid_domain(directory):
    fields = FIELDS["sendgrid"]
    sender = hidden(fields["from"])
    domain = sender.split("@")[1].lower()
    admin = hidden(fields["key"], "Temporary SendGrid key with domain authentication access")
    host, path, auth = "api.sendgrid.com", "/v3/whitelabel/domains", "Bearer " + admin
    query = urlencode({"domain": domain, "exclude_subusers": "true", "limit": 100})
    records = request(host, path + "?" + query, auth)
    record = next((item for item in records if item["domain"].lower() == domain and item["valid"]), None)
    if not record:
        record = next((item for item in records if item["domain"].lower() == domain), None)
    if not record:
        if len(records) == 100:
            raise ConfigError("Review the paginated domains in SendGrid before adding another.")
        confirm(f"Request DNS records for {domain} in SendGrid?")
        record = request(host, path, auth, body={"domain": domain, "automatic_security": True, "default": False})
    if record["domain"].lower() != domain:
        raise ConfigError("The domain returned by SendGrid did not match the sender.")
    if not record["valid"]:
        lines = ["Type\tHost\tValue"]
        for item in record["dns"].values():
            if item and item.get("host"):
                lines.append("\t".join((item["type"].upper(), item["host"], item["data"])))
        if len(lines) == 1:
            raise ConfigError("Check the requested DNS records in SendGrid.")
        write_private(directory / "email-dns-records.txt", "\n".join(lines) + "\n")
        print(f"Add the records listed in {directory / 'email-dns-records.txt'} at your DNS provider.")
        confirm("Ask SendGrid to verify the records now?")
        result = request(host, path + "/" + str(int(record["id"])) + "/validate", auth, body={})
        if not result.get("valid"):
            raise ConfigError("DNS is pending. Rerun setup for email after the records propagate.")
    runtime = hidden(fields["key"])
    if runtime == admin:
        raise ConfigError("Use a separate Mail Send key for the server.")
    return {"key": runtime, "from": sender}


def cloud(project, *args):
    try:
        result = subprocess.run(["gcloud", *args, "--project=" + project, "--format=json", "--quiet"],
                                env={**os.environ, "CLOUDSDK_CORE_DISABLE_FILE_LOGGING": "true",
                                     "CLOUDSDK_CORE_LOG_HTTP": "false"},
                                capture_output=True, timeout=180)
    except (OSError, subprocess.TimeoutExpired):
        raise ConfigError("Check the Google Cloud CLI installation and sign-in before retrying.") from None
    if result.returncode:
        raise ConfigError("Google Cloud could not complete the request. Check project permissions, billing and policies.")
    return json.loads(result.stdout or "null")


def maps_key(project, origin):
    if not re.fullmatch(r"(?:https://[a-zA-Z0-9.-]+|http://(?:localhost|127\.0\.0\.1))(?::\d{1,5})?", origin):
        raise ConfigError("A valid Dispatch origin is required for a restricted key.")
    confirm(f"Enable Maps JavaScript, Places (New) and Routes in {project} and prepare a key for {origin}?")
    cloud(project, "services", "enable", "apikeys.googleapis.com", *MAP_APIS)
    key_id = "waygon-dispatch-" + hashlib.sha256(origin.encode()).hexdigest()[:12]
    referrers = [origin + "/*"]
    group = ("services", "api-keys")
    entries = cloud(project, *group, "list")
    if not any(entry["name"].endswith("/keys/" + key_id) for entry in entries):
        cloud(project, *group, "create", "--key-id=" + key_id, "--display-name=Waygon Dispatch",
              "--allowed-referrers=" + ",".join(referrers),
              *("--api-target=service=" + service for service in MAP_APIS))
    info = cloud(project, *group, "describe", key_id, "--location=global")
    limits = info.get("restrictions", {})
    if (limits.get("browserKeyRestrictions", {}).get("allowedReferrers") != referrers or
            {target["service"] for target in limits.get("apiTargets", [])} != set(MAP_APIS)):
        raise ConfigError("The existing Maps key has different restrictions. Review them in Google Cloud.")
    return {"browserKey": cloud(project, *group, "get-key-string", key_id, "--location=global")["keyString"]}


def firebase_sender(project):
    name = "waygon-fcm"
    email = f"{name}@{project}.iam.gserviceaccount.com"
    confirm(f"Enable FCM in {project}, grant its FCM API Admin role to {email} and create a sender key?")
    cloud(project, "services", "enable", "iam.googleapis.com", "fcm.googleapis.com")
    group = ("iam", "service-accounts")
    accounts = cloud(project, *group, "list")
    if any(account["email"] == email for account in accounts):
        if cloud(project, *group, "keys", "list", "--iam-account=" + email, "--managed-by=user"):
            raise ConfigError("The sender already has a key. Import its private file using make setup ONLY=push.")
        confirm(f"Have you verified {email} is dedicated to Waygon push and has no unrelated privileges?")
    else:
        cloud(project, *group, "create", name, "--display-name=Waygon Driver push")
    cloud(project, "projects", "add-iam-policy-binding", project, "--member=serviceAccount:" + email,
          "--condition=None", "--role=roles/firebasecloudmessaging.admin")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "sender.json"
        cloud(project, *group, "keys", "create", str(path), "--iam-account=" + email)
        account = json.loads(read_private(path), object_pairs_hook=unique)
        if account["project_id"] != project or account["client_email"] != email:
            raise ConfigError("The Google sender did not match the selected project.")
        return {"account": json.dumps(account, separators=(",", ":"))}


def provision(provider, directory, origin, production):
    """Each management credential lives only for this operation."""
    try:
        if provider in {"maps", "firebase"}:
            project = input("Existing Google Cloud project ID (signed-in gcloud CLI required) > ").strip()
            if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project):
                raise ConfigError("Check the project ID.")
            return maps_key(project, origin) if provider == "maps" else firebase_sender(project)
        if provider.startswith("stripe"):
            return stripe_webhook(provider, "https://api.waygon.dev" if production else origin)
        if provider == "twilio":
            return twilio_key()
        if provider == "sendgrid":
            return sendgrid_domain(directory)
        raise ConfigError("Supply existing credentials for this service.")
    except (KeyError, TypeError, AttributeError, IndexError, ValueError):
        raise ConfigError("Unexpected provider response. Check the account before retrying.") from None
