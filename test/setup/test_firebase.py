"""Drive the Firebase wizard with a synthetic sender, local OpenSSL and no Google access."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
import provision_services
from service_config import ConfigError
from setup_display import SetupDisplay, SkipStep
from setup_firebase import import_sender


PROJECT = "example-project"
EMAIL = "waygon-fcm@example-project.iam.gserviceaccount.com"
OTHER = "waygon-fcm-driver@example-project.iam.gserviceaccount.com"
ROLE = "projects/example-project/roles/existingSender"
SEND = "cloudmessaging.messages.create"
KEY_ID = "a" * 40
KEY = {"name": "projects/example-project/serviceAccounts/123/keys/" + KEY_ID, "keyType": "USER_MANAGED",
       "validAfterTime": "2020-01-01T00:00:00Z", "validBeforeTime": "9999-12-31T23:59:59Z"}


class Terminal(SetupDisplay):
    def __init__(self, *answers):
        super().__init__()
        self.log = []
        self.answers = iter(answers)
        self.start("Firebase")

    def line(self, message, style=""):
        self.log.append(message)

    def _read(self, label, *, secret=False, choices=()):
        self.log.append(label)
        self.log.extend(name for _, name in choices)
        if not choices and not secret:
            raise AssertionError("file prompt must be hidden")
        return next(self.answers)


class Firebase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        private = subprocess.check_output(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt",
                                           "rsa_keygen_bits:2048"], stderr=subprocess.DEVNULL, text=True)
        cls.sender = {"type": "service_account", "project_id": PROJECT, "client_email": EMAIL,
                      "token_uri": "https://oauth2.googleapis.com/token", "private_key": private, "private_key_id": KEY_ID}

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.path = self.folder / "confidential-private-file.json"
        self.path.write_text(json.dumps(self.sender, indent=2))
        self.path.chmod(0o600)
        self.accounts = [{"email": EMAIL}]
        self.keys = [KEY]
        self.roles = [{"name": ROLE, "title": "Waygon FCM Sender", "includedPermissions": [SEND]}]
        self.policy = {"bindings": [{"role": ROLE, "members": ["serviceAccount:" + EMAIL]}]}
        self.services = ["iam.googleapis.com", "fcm.googleapis.com"]
        self.writes = []
        self.paths = []
        self.ui = Terminal()
        block = patch.object(provision_services, "cloud", side_effect=AssertionError("unexpected Google access"))
        block.start()
        self.addCleanup(block.stop)

    def tearDown(self):
        log = "\n".join(self.ui.log)
        for secret in ("PRIVATE KEY", KEY_ID, str(self.path), "hidden diagnostic", *(str(p) for p in self.paths)):
            self.assertNotIn(secret, log)
        self.assertTrue(all(not path.exists() for path in self.paths))

    def cloud(self, project, *args):
        self.assertEqual(project, PROJECT)
        if args == ("services", "list", "--enabled"):
            return [{"name": "projects/123/services/" + service} for service in self.services]
        if args == ("iam", "service-accounts", "list"):
            return self.accounts
        if args[:4] == ("iam", "service-accounts", "keys", "list"):
            self.assertIn("--managed-by=user", args)
            self.assertIn(args[4], ("--iam-account=" + EMAIL, "--iam-account=" + OTHER))
            return self.keys if args[4] == "--iam-account=" + EMAIL else []
        if args == ("projects", "get-iam-policy", PROJECT):
            if isinstance(self.policy, Exception):
                raise self.policy
            return self.policy
        if args == ("iam", "roles", "list", "--show-deleted"):
            return self.roles
        if args[:3] == ("iam", "roles", "describe"):
            return next(role for role in self.roles if role["name"].endswith("/" + args[3]))
        self.writes.append(args)
        if args[:3] == ("iam", "roles", "create"):
            self.roles.append({"name": "projects/example-project/roles/" + args[3], "includedPermissions": [SEND]})
        elif args[:4] == ("iam", "service-accounts", "keys", "create"):
            path = Path(args[4])
            self.paths.append(path)
            self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)
            email = args[5].removeprefix("--iam-account=")
            path.write_text(json.dumps(dict(self.sender, client_email=email)))
            path.chmod(0o600)
        elif args[:3] != ("iam", "service-accounts", "create") and args[:2] not in (
                ("projects", "add-iam-policy-binding"), ("services", "enable")):
            self.fail("Unexpected Google command")

    def run_setup(self, *answers, cloud=None):
        self.ui = Terminal(*answers)
        return provision_services.firebase_sender(PROJECT, ui=self.ui, run=cloud or self.cloud)

    def test_existing_key_default_skip_and_unsure_never_change_google(self):
        self.services.remove("fcm.googleapis.com")
        for answers in [("",), ("i", "n", "s"), ("i", "", ""), ("i", "y", ""), ("f", "n", "s")]:
            with self.subTest(answers=answers), self.assertRaises(SkipStep):
                self.run_setup(*answers)
            log = "\n".join(self.ui.log)
            self.assertIn("already has 1 user-managed key", log)
            self.assertIn("Import this sender", log)
            self.assertNotIn("create a key for this sender", log)
            self.assertEqual(self.writes, [])

    def test_existing_key_import_uses_the_matching_current_key_without_writes(self):
        self.keys = [dict(KEY, name="projects/123/serviceAccounts/123/keys/other"), KEY]
        result = self.run_setup("i", "y", str(self.path))
        self.assertEqual(json.loads(result["account"]), self.sender)
        log = "\n".join(self.ui.log)
        self.assertIn("2 user-managed keys", log)
        self.assertIn("Direct project grant is send-only", log)
        self.assertIn("Other access and usage are unknown", log)
        self.assertEqual(self.writes, [])

    def test_import_never_enables_fcm_without_a_separate_approval(self):
        self.services.remove("fcm.googleapis.com")
        for answer in ("", "y"):
            data = self.run_setup("i", "y", str(self.path), answer)
            self.assertEqual(json.loads(data["account"]), self.sender)
            self.assertEqual(self.writes, [("services", "enable", "fcm.googleapis.com")] if answer else [])

    def test_reject_bad_private_files_and_retry_in_place(self):
        other = self.folder / "other.json"
        other.touch(mode=0o600)
        for value in ("{", "[]", '{"type":"service_account","type":"service_account"}',
                      json.dumps(dict(self.sender, private_key="-----BEGIN PRIVATE KEY-----\ninvalid")),
                      json.dumps(dict(self.sender, project_id="other-project",
                                      client_email="waygon-fcm@other-project.iam.gserviceaccount.com")),
                      json.dumps(dict(self.sender, client_email=OTHER)),
                      json.dumps(dict(self.sender, private_key_id="")),
                      json.dumps(dict(self.sender, private_key_id=KEY_ID[1:]))):
            other.write_text(value)
            result = self.run_setup("i", "y", str(other), "i", str(self.path))
            self.assertIn("Try another file", self.ui.log)
            self.assertEqual(json.loads(result["account"]), self.sender)
        other.write_bytes(self.path.read_bytes())
        other.chmod(0o644)
        link = self.folder / "link"
        link.symlink_to(self.path)
        for path in (other, link, self.folder / "missing"):
            with self.assertRaises(SkipStep):
                self.run_setup("i", "y", str(path), "b", "s")
            self.assertIn("Back to sender options", self.ui.log)
        self.assertEqual(self.writes, [])

    def test_offline_import_has_the_same_privacy_and_retry_checks(self):
        self.ui = Terminal(str(self.folder / "missing"), "i", str(self.path))
        result = import_sender(self.ui)
        self.assertEqual(json.loads(result["account"]), self.sender)
        self.assertNotIn("Back to sender options", self.ui.log)

    def test_disabled_expired_future_or_compromised_keys_never_offer_another_key(self):
        for override in [{"disabled": True}, {"validBeforeTime": "2021-02-03T04:05:06Z"},
                         {"validAfterTime": "9999-01-01T00:00:00Z"}, {"validBeforeTime": "invalid"},
                         {"extendedStatus": [{"key": "SERVICE_ACCOUNT_KEY_EXTENDED_STATUS_KEY_EXPOSED"}]}]:
            self.keys = [dict(KEY, **override)]
            with self.assertRaises(SkipStep):
                self.run_setup("s")
            self.assertFalse(any("Import this sender" in line or "create a key for this sender" in line
                                 for line in self.ui.log))
            self.assertEqual(self.writes, [])

    def test_deleted_between_inspection_and_import_is_rejected(self):
        def delete_after_read(project, *args):
            result = self.cloud(project, *args)
            if args[:4] == ("iam", "service-accounts", "keys", "list"):
                self.keys = []
            return result
        with self.assertRaises(SkipStep):
            self.run_setup("i", "y", str(self.path), "b", "s", cloud=delete_after_read)
        log = "\n".join(self.ui.log)
        self.assertIn("No matching active key", log)
        self.assertIn("No user-managed keys", log)
        self.assertEqual(self.writes, [])

    def test_refresh_after_out_of_band_change_keeps_existing_send_only_permissions(self):
        def delete_after_read(project, *args):
            result = self.cloud(project, *args)
            if args[:4] == ("iam", "service-accounts", "keys", "list"):
                self.keys = []
            return result
        result = self.run_setup("r", "c", "y", cloud=delete_after_read)
        self.assertEqual(json.loads(result["account"]), self.sender)
        self.assertEqual(len(self.writes), 1)
        self.assertEqual(self.writes[0][:4], ("iam", "service-accounts", "keys", "create"))
        self.assertIn("--iam-account=" + EMAIL, self.writes[0])

    def test_a_key_appearing_during_review_prevents_duplicate_creation(self):
        self.keys = []
        def appear_after_read(project, *args):
            result = self.cloud(project, *args)
            if args[:4] == ("iam", "service-accounts", "keys", "list"):
                self.keys = [KEY]
            return result
        with self.assertRaises(SkipStep):
            self.run_setup("c", "y", "s", cloud=appear_after_read)
        self.assertIn("Import this sender's private JSON file", self.ui.log)
        self.assertEqual(self.writes, [])

    def test_no_keys_and_uncertain_ownership_returns_to_options_with_help(self):
        self.keys = []
        self.policy = ConfigError("hidden diagnostic")
        with self.assertRaises(SkipStep):
            self.run_setup("c", "n", "h", "b", "s")
        log = "\n".join(self.ui.log)
        for text in ("No or unsure", "Policy Analyzer", "cross-project", "principalEmail", "workloads",
                     "separate sender", SEND, "Can't confirm send-only"):
            self.assertIn(text, log)
        self.assertNotIn("Declined", log)
        self.assertEqual(self.writes, [])

    def test_unknown_key_inventory_is_never_treated_as_empty(self):
        for rows in (None, [{}], [dict(KEY, name=None)]):
            self.keys = rows
            with self.assertRaises(SkipStep):
                self.run_setup("s")
            self.assertIn("couldn't list user-managed keys", str(self.ui.log))
            self.assertEqual(self.writes, [])

    def test_incomplete_discovery_never_offers_to_create_a_sender_or_role(self):
        for field, action in (("services", []), ("accounts", []), ("roles", ["f"])):
            def incomplete(project, *args):
                if args[:2] == ("services", "list") and field == "services":
                    return [{}]
                if args[:3] == ("iam", "service-accounts", "list") and field == "accounts":
                    return [{}]
                if args[:3] == ("iam", "roles", "list") and field == "roles":
                    return [{}]
                return self.cloud(project, *args)
            with self.assertRaisesRegex(SkipStep, "Could not verify"):
                self.run_setup(*action, "s", cloud=incomplete)
            self.assertEqual(self.writes, [])

    def test_project_owner_or_editor_is_never_offered_for_reuse(self):
        for role in ("roles/owner", "roles/editor"):
            self.policy["bindings"][0]["role"] = role
            for keys in ([KEY], []):
                self.keys = keys
                with self.assertRaises(SkipStep):
                    self.run_setup("s")
                log = "\n".join(self.ui.log)
                self.assertIn("too broad", log)
                self.assertNotIn("Import this sender", log)
                self.assertNotIn("create a key for this sender", log)
                self.assertEqual(self.writes, [])

    def test_project_grants_cannot_substitute_for_owner_verification(self):
        grant = self.policy["bindings"][0]
        for grants in ([], [dict(grant, condition={"expression": "true"})],
                       [grant, dict(grant, role="roles/viewer")]):
            self.policy["bindings"] = grants
            with self.assertRaises(SkipStep):
                self.run_setup("i", "n", "s")
            self.assertNotIn("Direct project grant is send-only", str(self.ui.log))
            self.assertIn("No or unsure", str(self.ui.log))
            self.assertEqual(self.writes, [])

    def test_failed_read_can_be_retried_without_an_implicit_write(self):
        attempts = 0
        def flaky(project, *args):
            nonlocal attempts
            if args[:4] == ("iam", "service-accounts", "keys", "list"):
                attempts += 1
                if attempts == 1:
                    raise ConfigError("hidden diagnostic")
            return self.cloud(project, *args)
        with self.assertRaises(SkipStep):
            self.run_setup("r", "s", cloud=flaky)
        self.assertEqual(attempts, 2)
        self.assertIn("already has 1 user-managed key", str(self.ui.log))
        self.assertEqual(self.writes, [])

    def test_separate_sender_reuses_existing_custom_role_without_touching_old_sender(self):
        result = self.run_setup("f", "y")
        self.assertEqual(json.loads(result["account"])["client_email"], OTHER)
        self.assertEqual(len(self.writes), 3)
        self.assertEqual(self.writes[0][:4], ("iam", "service-accounts", "create", "waygon-fcm-driver"))
        self.assertEqual(self.writes[1], ("projects", "add-iam-policy-binding", PROJECT,
                                         "--member=serviceAccount:" + OTHER, "--condition=None", "--role=" + ROLE))
        self.assertIn("--iam-account=" + OTHER, self.writes[2])
        self.assertNotIn(EMAIL, str(self.writes))

    def test_existing_alternate_can_be_reviewed_without_creating_another(self):
        self.accounts.append({"email": OTHER})
        self.accounts[0]["disabled"] = True
        with self.assertRaises(SkipStep):
            self.run_setup("o", "s")
        log = "\n".join(self.ui.log)
        self.assertIn("disabled", log)
        self.assertIn(OTHER, log)
        self.assertNotIn("Set up a separate sender automatically", log)
        self.assertEqual(self.writes, [])

    def test_fresh_sender_exact_plan_requires_approval_and_has_only_send_access(self):
        self.accounts = []
        self.roles = []
        self.keys = []
        self.services.remove("fcm.googleapis.com")
        with self.assertRaises(SkipStep):
            self.run_setup("")
        self.assertEqual(self.writes, [])
        result = self.run_setup("y")
        log = "\n".join(self.ui.log)
        self.assertIn(EMAIL, log)
        self.assertIn("enable FCM", log)
        self.assertIn("create and grant", log)
        self.assertIn(SEND, log)
        self.assertEqual(json.loads(result["account"]), self.sender)
        self.assertEqual(len(self.writes), 5)
        self.assertEqual(self.writes[1], ("iam", "roles", "create", "waygonFcmSender",
                                         "--title=Waygon FCM Sender", "--permissions=" + SEND, "--stage=GA"))
        self.assertIn("--role=projects/example-project/roles/waygonFcmSender", self.writes[3])
        self.assertIn(("services", "enable", "fcm.googleapis.com"), self.writes)
        self.assertNotIn("admin", str(self.writes))

    def test_iam_discovery_enablement_has_separate_consent(self):
        self.services = []
        with self.assertRaises(SkipStep):
            self.run_setup("n")
        self.assertEqual(self.writes, [])
        with self.assertRaises(SkipStep):
            self.run_setup("y", "s")
        self.assertEqual(self.writes, [("services", "enable", "iam.googleapis.com")])

    def test_role_name_is_not_proof_of_permissions(self):
        self.policy = {"bindings": []}
        for changed in ({"includedPermissions": [SEND, "storage.objects.get"]}, {"deleted": True},
                        {"stage": "DISABLED"}, {"name": "projects/example-project/roles/other/invalid"}):
            original = self.roles[0]
            self.roles[0] = dict(original, **changed)
            with self.assertRaises(SkipStep):
                self.run_setup("f", "s")
            self.assertEqual(self.writes, [])
            self.roles[0] = original

    def test_role_changed_during_confirmation_is_never_granted(self):
        def change_role(project, *args):
            result = self.cloud(project, *args)
            if args[:3] == ("iam", "service-accounts", "create"):
                self.roles[0]["includedPermissions"].append("storage.objects.get")
            return result
        with self.assertRaisesRegex(ConfigError, "Could not verify the sender role"):
            self.run_setup("f", "y", "q", cloud=change_role)
        self.assertEqual(len(self.writes), 1)
        self.assertEqual(self.writes[0][:3], ("iam", "service-accounts", "create"))

    def test_created_file_for_the_wrong_sender_is_never_accepted(self):
        self.keys = []
        def unexpected_file(project, *args):
            result = self.cloud(project, *args)
            if self.paths:
                self.paths[-1].write_text(json.dumps(dict(self.sender, client_email=OTHER)))
            return result
        with self.assertRaisesRegex(ConfigError, "A key may have been created"):
            self.run_setup("c", "y", "q", cloud=unexpected_file)
        self.assertEqual(len(self.writes), 1)

    def test_creation_failure_is_not_retried_and_temporary_json_is_removed(self):
        self.keys = []
        def fail_after_create(project, *args):
            result = self.cloud(project, *args)
            if self.paths:
                raise ConfigError("Could not verify creation")
            return result
        with self.assertRaisesRegex(SkipStep, "review Google before retrying"):
            self.run_setup("c", "y", "s", cloud=fail_after_create)
        self.assertIn("A key may have been created", str(self.ui.log))
        self.assertIn("Approved Google changes may still be in place.", str(self.ui.log))
        self.assertEqual(len(self.writes), 1)
        self.assertEqual(len(self.paths), 1)
