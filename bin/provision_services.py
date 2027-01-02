"""Optional operator-run provisioning. Keep management credentials out of the runtime."""

import base64
import hashlib
import http.client
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import urlencode

from service_config import ConfigError, FIELDS, read_private, unique, write_private
from setup_display import SetupDisplay
from setup_google import GoogleSession, cloud


STRIPE_WEBHOOK_PATH = "/api/hooks/stripe"
STRIPE_WEBHOOK_VERSION = "2026-12-16.endive"
STRIPE_EVENTS = ("checkout.session.completed", "checkout.session.expired")
MAP_APIS = ("maps-backend.googleapis.com", "places.googleapis.com", "routes.googleapis.com")


def hidden(field, label=None, *, ui=None):
    ui = ui or SetupDisplay()
    label = label or field.label
    while True:
        value = ui.ask(label, secret=True)
        if re.fullmatch(field.pattern, value, re.ASCII):
            return value
        ui.note(f"Check the format of {label}.")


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


def stripe_webhook(provider, endpoint, *, ui=None):
    ui = ui or SetupDisplay()
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::\d{1,5})?", endpoint):
        raise ConfigError("Webhook registration needs a public HTTPS origin. For local forwarding use manual setup.")
    url = endpoint + STRIPE_WEBHOOK_PATH
    fields = FIELDS[provider]
    ui.note("Checking the restricted Checkout key for the selected Stripe mode")
    runtime = hidden(fields["key"], ui=ui)
    ui.note("Requesting a separate, temporary key to manage webhooks")
    admin = hidden(fields["key"], "Temporary restricted key with webhook access in the same Stripe account", ui=ui)
    if runtime == admin:
        raise ConfigError("Keep webhook management separate from the server key.")
    headers = {"Stripe-Version": STRIPE_WEBHOOK_VERSION}
    path = "/v1/webhook_endpoints"
    auth = "Bearer " + admin
    cursor = {}
    matches = []
    ui.note("Looking for a matching Checkout webhook in Stripe")
    for number in range(1, 101):
        ui.note(f"Reading Stripe webhook endpoints · page {number}")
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
        ui.note("Reusing the existing endpoint without changing it")
        hook = matches[0]
    else:
        ui.note("No matching endpoint exists. The new webhook would receive two Checkout events.")
        ui.confirm(f"Create the Checkout webhook at {url}?")
        ui.note("Registering Checkout completion and expiration notifications")
        hook = request("api.stripe.com", path, auth, headers=headers, form={
            "url": url, "description": "Waygon Checkout", "api_version": STRIPE_WEBHOOK_VERSION,
            "enabled_events[]": STRIPE_EVENTS,
        })
    ui.note("Checking the destination, enabled status, payment mode, version and subscribed events")
    if (hook["url"] != url or hook["status"] != "enabled" or hook["livemode"] != (provider == "stripe-live")
            or hook.get("api_version") != STRIPE_WEBHOOK_VERSION
            or not set(STRIPE_EVENTS).issubset(hook["enabled_events"])):
        raise ConfigError("Check the existing Stripe endpoint's URL, version, events and mode in the dashboard.")
    ui.note("Preparing the signing secret for webhook verification")
    signing = hidden(fields["signingSecret"], ui=ui) if matches else hook["secret"]
    return {"key": runtime, "signingSecret": signing}


def twilio_key(*, ui=None):
    ui = ui or SetupDisplay()
    fields = FIELDS["twilio"]
    ui.note("Checking the Twilio account identifier")
    account = hidden(fields["account"], ui=ui)
    ui.note("Checking the approved number or Messaging Service identifier")
    sender = hidden(fields["from"], ui=ui)
    ui.note("Requesting temporary authorization to create a messaging key")
    key = hidden(fields["key"], "Temporary provisioning key SID with API key creation permission", ui=ui)
    secret = hidden(fields["secret"], "Temporary provisioning key secret", ui=ui)
    auth = base64.b64encode(f"{key}:{secret}".encode()).decode()
    policy = {"allow": ["/twilio/messaging/messages/create"]}
    ui.note("Limiting the new key to sending SMS. No number will be purchased or text sent.")
    ui.confirm("Create a restricted Twilio key for sending messages from this account?")
    ui.note("Creating the restricted SMS key in Twilio")
    result = request("iam.twilio.com", "/v1/Keys", "Basic " + auth, form={
        "AccountSid": account, "FriendlyName": "Waygon SMS", "KeyType": "restricted", "Policy": json.dumps(policy),
    })
    ui.note("Checking that the key has only the requested messaging permission")
    if result.get("policy") != policy:
        raise ConfigError("Unexpected Twilio key permissions. Review the key in the console before retrying.")
    return {"account": account, "key": result["sid"], "secret": result["secret"], "from": sender}


def sendgrid_domain(directory, *, ui=None):
    ui = ui or SetupDisplay()
    fields = FIELDS["sendgrid"]
    ui.note("Reading the sender address and identifying its domain")
    sender = hidden(fields["from"], ui=ui)
    domain = sender.split("@")[1].lower()
    ui.note("Requesting temporary authorization to check SendGrid domain authentication")
    admin = hidden(fields["key"], "Temporary SendGrid key with domain authentication access", ui=ui)
    host, path, auth = "api.sendgrid.com", "/v3/whitelabel/domains", "Bearer " + admin
    query = urlencode({"domain": domain, "exclude_subusers": "true", "limit": 100})
    ui.note("Looking for a verified SendGrid domain for this sender")
    records = request(host, path + "?" + query, auth)
    record = next((item for item in records if item["domain"].lower() == domain and item["valid"]), None)
    if not record:
        record = next((item for item in records if item["domain"].lower() == domain), None)
    if not record:
        if len(records) == 100:
            raise ConfigError("Review the paginated domains in SendGrid before adding another.")
        ui.note("No matching domain was found. SendGrid can prepare DNS records.")
        ui.confirm(f"Request DNS records for {domain} in SendGrid?")
        ui.note("Requesting DNS records without changing the default sender")
        record = request(host, path, auth, body={"domain": domain, "automatic_security": True, "default": False})
    ui.note("Checking that SendGrid returned the requested sender domain")
    if record["domain"].lower() != domain:
        raise ConfigError("The domain returned by SendGrid did not match the sender.")
    if not record["valid"]:
        ui.note("Preparing the DNS entries for domain verification")
        lines = ["Type\tHost\tValue"]
        for item in record["dns"].values():
            if item and item.get("host"):
                lines.append("\t".join((item["type"].upper(), item["host"], item["data"])))
        if len(lines) == 1:
            raise ConfigError("Check the requested DNS records in SendGrid.")
        write_private(directory / "email-dns-records.txt", "\n".join(lines) + "\n")
        ui.note(f"Add the records from {directory / 'email-dns-records.txt'} at your DNS provider.")
        ui.confirm("Ask SendGrid to verify the records now?")
        ui.note("Asking SendGrid to check the published DNS records")
        result = request(host, path + "/" + str(int(record["id"])) + "/validate", auth, body={})
        if not result.get("valid"):
            raise ConfigError("DNS is pending. Rerun setup for email after the records propagate.")
    ui.note("Domain authenticated. Requesting a separate Mail Send key.")
    runtime = hidden(fields["key"], ui=ui)
    if runtime == admin:
        raise ConfigError("Use a separate Mail Send key for the server.")
    return {"key": runtime, "from": sender}


def maps_key(project, origin, *, ui=None, run=None):
    run = run or cloud
    ui = ui or SetupDisplay()
    if not re.fullmatch(r"(?:https://[a-zA-Z0-9.-]+|http://(?:localhost|127\.0\.0\.1))(?::\d{1,5})?", origin):
        raise ConfigError("A valid Dispatch origin is required for a restricted key.")
    ui.note("Checking the Dispatch origin for browser restrictions")
    ui.confirm(f"Enable Maps JavaScript, Places (New) and Routes in {project} and prepare a key for {origin}?")
    ui.note("Enabling API Keys, Maps JavaScript, Places (New) and Routes")
    run(project, "services", "enable", "apikeys.googleapis.com", *MAP_APIS)
    key_id = "waygon-dispatch-" + hashlib.sha256(origin.encode()).hexdigest()[:12]
    referrers = [origin + "/*"]
    group = ("services", "api-keys")
    ui.note("Looking for the browser key assigned to this Dispatch origin")
    entries = run(project, *group, "list")
    if not any(entry["name"].endswith("/keys/" + key_id) for entry in entries):
        ui.note("Creating a browser key restricted to Dispatch and the three Maps APIs")
        run(project, *group, "create", "--key-id=" + key_id, "--display-name=Waygon Dispatch",
              "--allowed-referrers=" + ",".join(referrers),
              *("--api-target=service=" + service for service in MAP_APIS))
    else:
        ui.note("Reusing the existing browser key")
    ui.note("Verifying the allowed website and API restrictions")
    info = run(project, *group, "describe", key_id, "--location=global")
    limits = info.get("restrictions", {})
    if (limits.get("browserKeyRestrictions", {}).get("allowedReferrers") != referrers or
            {target["service"] for target in limits.get("apiTargets", [])} != set(MAP_APIS)):
        raise ConfigError("The existing Maps key has different restrictions. Review them in Google Cloud.")
    ui.note("Retrieving the verified browser key for Dispatch")
    return {"browserKey": run(project, *group, "get-key-string", key_id, "--location=global")["keyString"]}


def firebase_sender(project, *, ui=None, run=None):
    run = run or cloud
    ui = ui or SetupDisplay()
    name = "waygon-fcm"
    email = f"{name}@{project}.iam.gserviceaccount.com"
    ui.note("Preparing a dedicated Cloud Messaging sender for the Driver app")
    ui.confirm(f"Enable FCM in {project}, grant its FCM API Admin role to {email} and create a sender key?")
    ui.note("Enabling Identity and Access Management and Firebase Cloud Messaging")
    run(project, "services", "enable", "iam.googleapis.com", "fcm.googleapis.com")
    group = ("iam", "service-accounts")
    ui.note("Looking for the dedicated Driver push service account")
    accounts = run(project, *group, "list")
    if any(account["email"] == email for account in accounts):
        ui.note("Checking for an existing sender key to avoid rotating it")
        if run(project, *group, "keys", "list", "--iam-account=" + email, "--managed-by=user"):
            raise ConfigError("The sender already has a key. Import its private file using make setup ONLY=push.")
        ui.confirm(f"Have you verified {email} is dedicated to Waygon push and has no unrelated privileges?")
    else:
        ui.note("Creating a dedicated Firebase sender identity")
        run(project, *group, "create", name, "--display-name=Waygon Driver push")
    ui.note("Granting the sender the Firebase Cloud Messaging API Admin role")
    run(project, "projects", "add-iam-policy-binding", project, "--member=serviceAccount:" + email,
          "--condition=None", "--role=roles/firebasecloudmessaging.admin")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "sender.json"
        ui.note("Creating a private sender key in temporary storage")
        run(project, *group, "keys", "create", str(path), "--iam-account=" + email)
        ui.note("Verifying the Firebase project and sender identity before removing the temporary file")
        account = json.loads(read_private(path), object_pairs_hook=unique)
        if account["project_id"] != project or account["client_email"] != email:
            raise ConfigError("The Google sender did not match the selected project.")
        return {"account": json.dumps(account, separators=(",", ":"))}


def provision(provider, directory, origin, production, *, ui=None, google=None):
    """Each management credential lives only for this operation."""
    ui = ui or SetupDisplay()
    try:
        if provider in {"maps", "firebase"}:
            session = google or GoogleSession()
            try:
                project = session.project(ui, provider)
                if provider == "maps":
                    return maps_key(project, origin, ui=ui, run=session.run)
                return firebase_sender(project, ui=ui, run=session.run)
            finally:
                if not google:
                    session.close()
        if provider.startswith("stripe"):
            return stripe_webhook(provider, "https://api.waygon.dev" if production else origin, ui=ui)
        if provider == "twilio":
            return twilio_key(ui=ui)
        if provider == "sendgrid":
            return sendgrid_domain(directory, ui=ui)
        raise ConfigError("Supply existing credentials for this service.")
    except (KeyError, TypeError, AttributeError, IndexError, ValueError):
        raise ConfigError("Unexpected provider response. Check the account before retrying.") from None
