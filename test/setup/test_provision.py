"""Exercise the optional remote steps with fake HTTP, gcloud and terminal responses only."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
import provision_services as provision
from service_config import ConfigError, validate


class Provision(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.origin = "https://dispatch.example.test"
        self.ui = Mock(spec=provision.SetupDisplay)
        for name in ("provision_services.http.client.HTTPSConnection", "setup_google.subprocess.run",
                     "setup_google.subprocess.Popen"):
            blocked = patch(name, side_effect=AssertionError("external access"))
            blocked.start()
            self.addCleanup(blocked.stop)

    def test_checkout_creates_only_the_wanted_events(self):
        accounts = ["rk_test_" + "x" * 24, "rk_test_" + "y" * 24]
        hook = {"url": "https://api.waygon.dev/api/hooks/stripe", "status": "enabled",
                "livemode": False, "api_version": "2026-12-16.endive",
                "enabled_events": ["checkout.session.completed", "checkout.session.expired"],
                "secret": "whsec_" + "z" * 24}
        replies = [{"data": [{"id": "we_page1", "url": "https://old.example.test"}], "has_more": True},
                   {"data": [], "has_more": False}, hook]
        with patch.object(provision, "request", side_effect=replies) as send, \
                patch.object(provision, "hidden", side_effect=accounts), patch("builtins.input", return_value="yes"):
            data = provision.provision("stripe", self.directory, self.origin, True, ui=self.ui)
        notes = str(self.ui.note.call_args_list)
        self.assertIn("page 2", notes)
        self.assertIn("Registering Checkout", notes)
        self.assertIn("subscribed events", notes)
        for value in (*accounts, hook["secret"], "we_page1", "/v1/webhook_endpoints"):
            self.assertNotIn(value, notes)
        validate("stripe", data)
        self.assertEqual(data, {"key": accounts[0], "signingSecret": hook["secret"]})
        self.assertEqual(send.call_count, 3)
        self.assertIn("starting_after=we_page1", send.call_args_list[1].args[1])
        self.assertEqual(send.call_args.args, ("api.stripe.com", "/v1/webhook_endpoints", "Bearer " + accounts[1]))
        self.assertEqual(send.call_args.kwargs["form"]["url"], hook["url"])
        self.assertEqual(send.call_args.kwargs["form"]["api_version"], hook["api_version"])
        self.assertEqual(list(send.call_args.kwargs["form"]["enabled_events[]"]), hook["enabled_events"])
        self.assertEqual(send.call_args.kwargs["headers"]["Stripe-Version"], hook["api_version"])

    def test_existing_checkout_is_never_replaced_or_enabled(self):
        hook = {"url": self.origin + "/api/hooks/stripe", "status": "enabled", "livemode": False,
                "api_version": provision.STRIPE_WEBHOOK_VERSION, "enabled_events": list(provision.STRIPE_EVENTS)}
        for override in ({}, {"status": "disabled"}, {"livemode": True}, {"api_version": None}, {"enabled_events": []}):
            with patch.object(provision, "request", return_value={"data": [{**hook, **override}], "has_more": False}) as send, \
                    patch.object(provision, "hidden", side_effect=["runtime", "admin", "existing secret"]):
                if override:
                    with self.assertRaises(ConfigError):
                        provision.stripe_webhook("stripe", self.origin)
                else:
                    self.assertEqual(provision.stripe_webhook("stripe", self.origin)["signingSecret"], "existing secret")
                self.assertEqual(send.call_count, 1)
                self.assertNotIn("form", send.call_args.kwargs)
        with self.assertRaises(ConfigError):
            provision.stripe_webhook("stripe", "http://127.0.0.1:8190")

    def test_sms_key_is_restricted_and_no_message_or_number_is_requested(self):
        values = ["AC" + "1" * 32, "+17805550100", "SK" + "2" * 32, "a" * 25]
        policy = {"allow": ["/twilio/messaging/messages/create"]}
        result = {"sid": "SK" + "3" * 32, "secret": "b" * 22, "policy": policy}
        with patch.object(provision, "hidden", side_effect=values), patch("builtins.input", return_value="y"), \
                patch.object(provision, "request", return_value=result) as send:
            data = provision.twilio_key(ui=self.ui)
        notes = str(self.ui.note.call_args_list)
        self.assertIn("Creating the restricted SMS key", notes)
        self.assertIn("messaging permission", notes)
        for value in (*values, result["secret"], "/v1/Keys"):
            self.assertNotIn(value, notes)
        validate("twilio", data)
        self.assertEqual(send.call_count, 1)
        self.assertEqual(send.call_args.args[:2], ("iam.twilio.com", "/v1/Keys"))
        form = send.call_args.kwargs["form"]
        self.assertEqual(form["KeyType"], "restricted")
        self.assertEqual(json.loads(form["Policy"]), policy)
        self.assertNotIn(values[-1], data.values())

    def test_sendgrid_records_can_resume_without_sending_mail(self):
        sender = "ops@example.test"
        domain = {"domain": "example.test", "id": 5, "valid": False,
                  "dns": {"dkim": {"type": "cname", "host": "mail.example.test", "data": "sample.example.test"}}}
        with patch.object(provision, "hidden", side_effect=[sender, "admin"]), \
                patch.object(provision, "request", side_effect=[[], domain, {"valid": False}]) as send, \
                patch("builtins.input", return_value="yes"), redirect_stdout(io.StringIO()):
            with self.assertRaises(ConfigError):
                provision.sendgrid_domain(self.directory, ui=self.ui)
        notes = str(self.ui.note.call_args_list)
        self.assertIn("Requesting DNS records", notes)
        self.assertIn("check the published DNS", notes)
        for value in (sender, "sample.example.test", "/whitelabel/domains"):
            self.assertNotIn(value, notes)
        self.assertFalse(send.call_args_list[1].kwargs["body"]["default"])
        self.assertTrue(send.call_args.args[1].endswith("/5/validate"))
        dns = self.directory / "email-dns-records.txt"
        self.assertEqual(dns.stat().st_mode & 0o777, 0o600)
        self.assertIn("CNAME\tmail.example.test\tsample.example.test", dns.read_text())
        with patch.object(provision, "hidden", side_effect=[sender, "admin", "SG." + "x" * 25]), \
                patch.object(provision, "request", return_value=[dict(domain, valid=True)]) as send:
            data = provision.sendgrid_domain(self.directory)
        validate("sendgrid", data)
        self.assertEqual(send.call_count, 1)
        self.assertNotIn("admin", data.values())

    def test_maps_lock_and_reuse(self):
        info = {"restrictions": {"browserKeyRestrictions": {"allowedReferrers": [self.origin + "/*"]},
                                 "apiTargets": [{"service": s} for s in provision.MAP_APIS]}}
        key = "browser_" + "g" * 30
        project = "sample-project"
        with patch.object(provision, "cloud", side_effect=[None, [], None, info, {"keyString": key}]) as cloud, \
                patch("builtins.input", return_value="y"):
            self.assertEqual(provision.maps_key(project, self.origin, ui=self.ui), {"browserKey": key})
        notes = str(self.ui.note.call_args_list)
        self.assertIn("Enabling API Keys", notes)
        self.assertIn("Creating a browser key", notes)
        self.assertIn("Verifying the allowed website", notes)
        self.assertNotIn(key, notes)
        self.assertNotIn("api-keys", notes)
        self.assertEqual(cloud.call_args_list[1].args, (project, "services", "api-keys", "list"))
        create = cloud.call_args_list[2].args
        self.assertIn("--allowed-referrers=" + self.origin + "/*", create)
        self.assertEqual(sum(arg.startswith("--api-target=service=") for arg in create), 3)
        name = next(arg.split("=")[1] for arg in create if arg.startswith("--key-id"))
        entries = [{"name": "projects/sample-project/locations/global/keys/" + name}]
        with patch.object(provision, "cloud", side_effect=[None, entries, info, {"keyString": key}]) as cloud, \
                patch("builtins.input", return_value="y"):
            provision.maps_key(project, self.origin)
            self.assertFalse(any("create" in call.args for call in cloud.call_args_list))
        with patch.object(provision, "cloud", side_effect=[None, entries, {}]), patch("builtins.input", return_value="yes"):
            with self.assertRaises(ConfigError):
                provision.maps_key(project, self.origin)

    def test_no_unrequested_cloud_changes_or_key_rotation(self):
        project = "sample-project"
        with patch("builtins.input", return_value=""), patch.object(provision, "cloud") as cloud:
            with self.assertRaises(ConfigError):
                provision.maps_key(project, self.origin)
            cloud.assert_not_called()
        accounts = [{"email": "waygon-fcm@sample-project.iam.gserviceaccount.com"}]
        with patch.object(provision, "cloud", side_effect=[None, accounts, [{"name": "existing"}]]) as cloud, \
                patch("builtins.input", return_value="yes"):
            with self.assertRaises(ConfigError):
                provision.firebase_sender(project)
            self.assertEqual(cloud.call_count, 3)
            self.assertIn("--managed-by=user", cloud.call_args.args)

    def test_declining_a_provider_change_never_makes_a_write_request(self):
        for provider, values, response in [
            ("stripe", ["runtime", "admin"], {"data": [], "has_more": False}),
            ("twilio", ["acct", "sender", "key", "secret"], None),
            ("sendgrid", ["ops@example.test", "admin"], []),
        ]:
            with self.subTest(provider=provider), patch.object(provision, "hidden", side_effect=values), \
                    patch.object(provision, "request", return_value=response) as send, \
                    patch("builtins.input", return_value=""), self.assertRaises(ConfigError):
                provision.provision(provider, self.directory, self.origin, False)
            self.assertEqual(send.call_count, 0 if provider == "twilio" else 1)
            for call in send.call_args_list:
                self.assertFalse({"body", "form"} & call.kwargs.keys())

    def test_fcm_provisioning_uses_a_dedicated_sender(self):
        project = "sample-project"
        email = "waygon-fcm@" + project + ".iam.gserviceaccount.com"
        account = {"project_id": project, "client_email": email}
        paths = []

        def fake_cloud(name, *args):
            self.assertEqual(name, project)
            if args[-1] == "list":
                return []
            if args[:4] == ("iam", "service-accounts", "keys", "create"):
                paths.append(Path(args[4]))
                self.assertIn("--iam-account=" + email, args)
                paths[0].write_text(json.dumps(account))
                paths[0].chmod(0o600)

        with patch.object(provision, "cloud", side_effect=fake_cloud) as cloud, \
                patch("builtins.input", return_value="yes"):
            result = provision.firebase_sender(project, ui=self.ui)
        notes = str(self.ui.note.call_args_list)
        self.assertIn("Enabling Identity", notes)
        self.assertIn("Creating a dedicated Firebase sender", notes)
        self.assertIn("Granting the sender", notes)
        self.assertIn("Creating a private sender key", notes)
        self.assertIn("Verifying the Firebase project", notes)
        for value in (email, str(paths[0]), "add-iam-policy-binding"):
            self.assertNotIn(value, notes)
        self.assertEqual(json.loads(result["account"]), account)
        self.assertFalse(paths[0].exists())
        cloud.assert_any_call(project, "projects", "add-iam-policy-binding", project,
                              "--member=serviceAccount:" + email, "--condition=None",
                              "--role=roles/firebasecloudmessaging.admin")
        self.assertEqual(cloud.call_count, 5)

    def test_http_errors_do_not_echo_secrets_or_follow_redirects(self):
        for status in (302, 403, 500):
            with patch.object(provision.http.client, "HTTPSConnection") as make:
                conn = make.return_value
                conn.getresponse.return_value.status = status
                conn.getresponse.return_value.read.return_value = b"sensitive error"
                with self.assertRaises(ConfigError) as err:
                    provision.request("example.test", "/test", "Bearer token")
                self.assertNotIn("sensitive", str(err.exception))
                self.assertNotIn("token", str(err.exception))
                conn.getresponse.return_value.read.assert_not_called()
                self.assertEqual(conn.request.call_count, 1)
                conn.close.assert_called_once()
