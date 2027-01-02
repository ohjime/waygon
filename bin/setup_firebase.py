"""Guided Driver push setup. Keep discovery separate from approved Google changes."""

from datetime import datetime, timezone
import json
from pathlib import Path
import re
import tempfile
from urllib.parse import quote

from service_config import ConfigError, read_private, validate_sender
from setup_display import SkipStep


ACCOUNTS = ("iam", "service-accounts")
SEND = "cloudmessaging.messages.create"
ROLE_ID = "waygonFcmSender"
ROLE_TITLE = "Waygon FCM Sender"
SENDERS = ("waygon-fcm", "waygon-fcm-driver")
SKIP = ("s", "Skip push and continue setup")
REFRESH = ("r", "Check again with this Google sign-in")


def sender_file(path):
    """Use the same private-file and offline checks for import and provisioning."""
    try:
        return validate_sender(read_private(Path(path).expanduser()))
    except (OSError, RuntimeError, ValueError, ConfigError):
        raise ConfigError("Check the service account JSON, file permissions and RSA key.") from None


def credentials(account):
    return {"account": json.dumps(account, separators=(",", ":"))}


def import_sender(ui, verify=None):
    while True:
        ui.note("Use a private service account JSON file on this host (chmod 600).")
        ui.note("Enter its path only. A key ID or phone configuration won't work.")
        path = ui.ask("Path to the private Firebase sender JSON file", secret=True).strip()
        try:
            account = sender_file(path)
            if verify:
                verify(account)
            return credentials(account)
        except SkipStep:
            raise
        except ConfigError as error:
            ui.note(str(error))
        choices = [SKIP, ("i", "Try another file")]
        if verify:
            choices.append(("b", "Back to sender options"))
        action = ui.choose("No credentials saved. What next?", choices)
        if action == "s":
            raise SkipStep("Skipped")
        if action == "b":
            return None


def active_key_id(key):
    """Never infer that a listed key can be used just because it exists."""
    if (key.get("disabled", False) is not False or key.get("extendedStatus")
            or key.get("keyType", "USER_MANAGED") != "USER_MANAGED"):
        return None
    now = datetime.now(timezone.utc)
    try:
        if "validAfterTime" in key and now < datetime.fromisoformat(key["validAfterTime"].replace("Z", "+00:00")):
            return None
        if "validBeforeTime" in key and now >= datetime.fromisoformat(key["validBeforeTime"].replace("Z", "+00:00")):
            return None
    except (TypeError, ValueError, AttributeError):
        return None
    name = key.get("name")
    if isinstance(name, str):
        match = re.fullmatch(r"projects/[^/]+/serviceAccounts/[^/]+/keys/([^/]+)", name)
        if match:
            return match[1]
    return None


class FirebaseSetup:
    def __init__(self, project, ui, run):
        self.project = project
        self.ui = ui
        self.run = run

    def read(self, resource, *args, field="name"):
        """Only retry list operations, never an ambiguous provider write."""
        while True:
            try:
                rows = self.run(self.project, *args)
                if isinstance(rows, list) and all(
                        isinstance(row, dict) and isinstance(row.get(field), str) and row[field] for row in rows):
                    return rows
            except ConfigError:
                pass
            self.ui.note("Check access with the project owner. Missing results do not mean an empty list.")
            if self.ui.choose(f"Google couldn't list {resource} in {self.project}.", (SKIP, REFRESH)) != "r":
                raise SkipStep("Could not verify Google access")

    def keys(self, email):
        return self.read("user-managed keys", *ACCOUNTS, "keys", "list", "--iam-account=" + email, "--managed-by=user")

    def verify_import(self, email, account):
        if account["project_id"] != self.project or account["client_email"] != email:
            raise ConfigError("That JSON belongs to another project or service account.")
        self.ui.note("Checking the key ID against Google's current user-managed keys")
        key_id = account.get("private_key_id")
        if not key_id or key_id not in map(active_key_id, self.keys(email)):
            raise ConfigError("No matching active key. Check for a deleted, disabled or expired key.")

    def import_key(self, email, fcm_enabled):
        data = import_sender(self.ui, lambda account: self.verify_import(email, account))
        if data and not fcm_enabled:
            self.ui.note("The file matches. Push delivery requires the FCM API.")
            choice = self.ui.choose(f"Enable FCM in {self.project} as well?",
                                    (("n", "No · only save the file"), ("y", "Yes · enable FCM and save")))
            if choice == "y":
                self.enable_fcm()
        return data

    def send_only(self, role):
        prefix = f"projects/{self.project}/roles/"
        if (not isinstance(role, str) or not role.startswith(prefix)
                or not re.fullmatch(r"[\w.]+", role[len(prefix):], re.ASCII)):
            return False
        try:
            info = self.run(self.project, "iam", "roles", "describe", role[len(prefix):])
        except ConfigError:
            return False
        return (isinstance(info, dict) and info.get("name") == role and not info.get("deleted")
                and info.get("stage") != "DISABLED" and info.get("includedPermissions") == [SEND])

    def project_access(self, email):
        """Direct project bindings are useful evidence, never an ownership check."""
        try:
            policy = self.run(self.project, "projects", "get-iam-policy", self.project)
            grants = [b for b in policy["bindings"] if "serviceAccount:" + email in b["members"]]
            if any(b["role"] in {"roles/owner", "roles/editor"} for b in grants):
                return "Project Owner or Editor access is too broad. Do not reuse this sender.", False
            if not grants:
                return "No direct project grant. Ask the IAM owner to verify send access.", True
            if len(grants) == 1 and "condition" not in grants[0] and self.send_only(grants[0]["role"]):
                return "Direct project grant is send-only. Other access and usage are unknown.", True
        except (ConfigError, KeyError, TypeError, AttributeError):
            pass
        return "Can't confirm send-only project access. Ask the IAM owner to review.", True

    def guidance(self, email):
        console = "https://console.cloud.google.com/"
        query = quote(f'protoPayload.authenticationInfo.principalEmail="{email}"')
        self.ui.resources(("IAM", console + "iam-admin/iam?project=" + self.project),
                          ("Policy Analyzer", console + "iam-admin/analyzer?project=" + self.project),
                          ("Logs Explorer", console + "logs/query;query=" + query + "?project=" + self.project))
        self.ui.note("Check IAM for this principal. Expect only " + SEND + ".")
        self.ui.note("Organization query denied? Ask an admin to check groups, inherited and cross-project grants.")
        self.ui.note("Check logs by principalEmail. Ask owners about workloads, jobs and secrets.")
        self.ui.note("Empty logs don't prove exclusive use. If unsure, use a separate sender or skip.")
        self.ui.choose("Verify " + email, (("b", "Back to sender options"),))

    def existing(self, email, other, accounts, fcm_enabled):
        ui = self.ui
        ui.note("Checking user-managed keys and direct project access")
        keys = self.keys(email)
        eligible = sum(1 for key in keys if active_key_id(key))
        access, can_review = self.project_access(email)
        while True:
            ui.resources(("Service accounts", "https://console.cloud.google.com/iam-admin/serviceaccounts?project="
                          + self.project))
            choices = [SKIP]
            if accounts[email].get("disabled"):
                status = "This sender is disabled."
            elif keys:
                noun = "key" if len(keys) == 1 else "keys"
                status = f"Sender already has {len(keys)} user-managed {noun}."
                ui.note("Google only supplies the private JSON once. Keep existing keys intact.")
                if not eligible:
                    ui.note("No usable keys. Disabled or expired keys cannot be imported.")
                if eligible and can_review:
                    ui.note(f"{eligible} eligible for import. Setup won't rotate or delete keys.")
                    choices.append(("i", "Import this sender's private JSON file"))
            else:
                status = "No user-managed keys."
                ui.note("Any JSON from a deleted key is unusable.")
                if can_review:
                    choices.append(("c", "Have setup create a key for this sender"))
            ui.note(access)
            if other in accounts:
                ui.note("Reuse only a verified push-only account. If unsure, skip push.")
                choices.append(("o", "Review " + other.split("@")[0] + " instead"))
            else:
                ui.note("Unsure who uses it? Choose a separate sender or skip push.")
                choices.append(("f", "Set up a separate sender automatically"))
            choices.extend([("h", "How to verify access and usage"), REFRESH])
            choice = ui.choose(f"{status}\nWhat next for {email}?", choices)
            if choice == "s":
                raise SkipStep("Skipped")
            if choice == "h":
                self.guidance(email)
                continue
            if choice in ("r", "o", "f"):
                return choice
            if choice == "i":
                action = "import matching JSON"
            else:
                action = "create one key" if fcm_enabled else "enable FCM and create one key"
            ui.note("Roles stay unchanged. Verify the sender has " + SEND + ".")
            answer = ui.choose(f"Has the owner confirmed {email} is used only for Waygon push and has no unrelated access?",
                               (("n", "No or unsure · back to sender options"),
                                ("y", "Yes, verified · " + action),
                                ("h", "How to verify access and usage")))
            if answer == "h":
                self.guidance(email)
            elif answer == "y":
                return choice

    def new_sender(self, email, fcm_enabled, *, alternative):
        ui = self.ui
        ui.note("Looking for the project's Waygon send-only role")
        role = f"projects/{self.project}/roles/{ROLE_ID}"
        roles = self.read("custom roles", "iam", "roles", "list", "--show-deleted")
        matches = [r["name"] for r in roles if r["name"] == role or r.get("title") == ROLE_TITLE]
        if matches:
            if len(matches) != 1 or not self.send_only(matches[0]):
                ui.note("Ask the IAM owner to verify one active Waygon FCM Sender role with only " + SEND + ".")
                if ui.choose("Cannot safely grant this role", (SKIP, REFRESH)) == "r":
                    return False
                raise SkipStep("Sender role needs review")
            role = matches[0]
        ui.note("This leaves all existing service accounts and keys untouched.")
        ui.note("Waygon will store the new key privately on this host. Activation stays unchanged.")
        plan = ("enable FCM, " if not fcm_enabled else "") + ("create and grant" if not matches else "grant")
        prompt = f"Create {email},\n{plan} {role} ({SEND} only),\nand save one new private key?"
        if alternative:
            if ui.choose(prompt, (("n", "No · back to sender options"), ("y", "Yes · apply this plan"))) != "y":
                return False
        else:
            ui.confirm(prompt)
        if not fcm_enabled:
            self.enable_fcm()
        if not matches:
            ui.note("Creating a project role limited to sending FCM messages")
            self.run(self.project, "iam", "roles", "create", ROLE_ID, "--title=" + ROLE_TITLE,
                     "--permissions=" + SEND, "--stage=GA")
        ui.note("Creating a dedicated Firebase sender identity")
        self.run(self.project, *ACCOUNTS, "create", email.split("@")[0], "--display-name=Waygon Driver push")
        if not self.send_only(role):
            raise ConfigError("Could not verify the sender role. Review its permissions before retrying.")
        ui.note("Granting the sender only the reviewed FCM role")
        self.run(self.project, "projects", "add-iam-policy-binding", self.project,
                 "--member=serviceAccount:" + email, "--condition=None", "--role=" + role)
        return True

    def enable_fcm(self):
        self.ui.note("Enabling Firebase Cloud Messaging")
        self.run(self.project, "services", "enable", "fcm.googleapis.com")

    def create_key(self, email):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sender.json"
            self.ui.note("Creating a private sender key in temporary storage")
            try:
                self.run(self.project, *ACCOUNTS, "keys", "create", str(path), "--iam-account=" + email)
                self.ui.note("Verifying the Firebase project, sender and private key")
                account = sender_file(path)
                if (account["project_id"] != self.project or account["client_email"] != email
                        or not account.get("private_key_id")):
                    raise ConfigError("The Google sender did not match the selected project.")
            except (ConfigError, OSError, ValueError):
                raise ConfigError("No sender saved. A key may have been created. Check Service Accounts → Keys "
                                  "and your organization's key policy before retrying.") from None
            return credentials(account)

    def check_apis(self):
        ui = self.ui
        ui.note("Checking enabled Google APIs before proposing changes")
        services = self.read("enabled APIs", "services", "list", "--enabled")
        enabled = {service["name"].split("/")[-1] for service in services}
        if "iam.googleapis.com" not in enabled:
            ui.confirm(f"Enable the IAM API in {self.project} to check senders? It stays on even if you skip push.")
            self.run(self.project, "services", "enable", "iam.googleapis.com")
        return "fcm.googleapis.com" in enabled

    def configure(self):
        try:
            return self.choose_sender()
        except SkipStep:
            raise
        except ConfigError as error:
            # A failed command can still have taken effect. Never repeat a write
            # or undo one automatically, even if the operator continues setup.
            self.ui.note(str(error))
            self.ui.note("Approved Google changes may still be in place.")
            self.ui.note("Review the project's APIs, IAM grants and sender keys before retrying.")
            if self.ui.choose("No new push credentials saved. What next?",
                              (SKIP, ("q", "Stop setup and report the error"))) == "s":
                raise SkipStep("Skipped · review Google before retrying") from None
            raise

    def choose_sender(self):
        ui = self.ui
        fcm_enabled = self.check_apis()
        email, other = (f"{name}@{self.project}.iam.gserviceaccount.com" for name in SENDERS)
        while True:
            ui.note("Checking for existing Waygon service accounts")
            accounts = {a["email"]: a for a in self.read("service accounts", *ACCOUNTS, "list", field="email")}
            if email not in accounts and other in accounts:
                email, other = other, email
            if email in accounts:
                choice = self.existing(email, other, accounts, fcm_enabled)
                if choice == "r":
                    fcm_enabled = self.check_apis()
                    continue
                if choice == "o":
                    email, other = other, email
                    continue
                if choice == "i":
                    data = self.import_key(email, fcm_enabled)
                    if data:
                        return data
                    continue
                if choice == "f":
                    email, other = other, email
                elif choice != "c":
                    raise SkipStep("Skipped")
            if email not in accounts:
                if not self.new_sender(email, fcm_enabled, alternative=other in accounts):
                    continue
                fcm_enabled = True
            elif not fcm_enabled:
                if self.keys(email):
                    continue
                self.enable_fcm()
                fcm_enabled = True
            # Another operator may have created a key while the owner was reviewing access.
            ui.note("Rechecking for keys before creating one")
            if not self.keys(email):
                return self.create_key(email)
