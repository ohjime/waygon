"""Disposable installations with synthetic credentials. No vendor requests or live Docker stack."""
from contextlib import redirect_stdout
import fcntl
import time
import io
import json
import os
from pathlib import Path
import select
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
import service_config as config
import setup
import maps_switch
import reset_services
from setup_display import SetupDisplay


MAPS = {"GOOGLE_MAPS_WEB_KEY": "synthetic_" + "b" * 32}
MAIL = {"SENDGRID_API_KEY": "SG." + "g" * 30, "EMAIL_FROM_ADDRESS": "ops@example.test"}
STRIPE = {"STRIPE_TEST_SECRET_KEY": "rk_test_" + "s" * 25, "STRIPE_TEST_WEBHOOK_SECRET": "whsec_" + "h" * 26}
SMS = {"TWILIO_ACCOUNT_SID": "AC" + "0" * 32, "TWILIO_API_KEY_SID": "SK" + "1" * 32,
       "TWILIO_API_KEY_SECRET": "t" * 25, "TWILIO_PHONE_NUMBER": "+17805550100"}


class Installation(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "test checkout"
        self.env = self.root / "env"
        self.providers = self.env / "providers"
        self.settings = self.providers / "services.env"
        self.switches = self.providers / "activation.json"
        self.summary = self.providers / "summary.txt"
        self.env.mkdir(parents=True)
        (self.root / "bin").mkdir()
        (self.root / "docker").mkdir()
        self.native = Path("bin") / f"setup-{sys.platform}-{os.uname().machine}"
        inputs = (ROOT / "bin/setup.inputs").read_text().splitlines()
        for source in ("Makefile", ".gitignore", "bin/verify-setup.sh", "bin/setup.inputs", *inputs,
                       "bin/setup-dev.sh", "bin/setup_dev.py", "bin/compose.sh", self.native, f"{self.native}.sha256"):
            shutil.copy(ROOT / source, self.root / source)
        for example in (ROOT / "env").glob("*.example"):
            shutil.copy(example, self.env)
        for compose in (ROOT / "docker").glob("*.yml"):
            shutil.copy(compose, self.root / "docker")
        # Interactive tests must never reach a real SDK or start a download.
        self.gcloud = self.root / "bin/gcloud"
        self.gcloud.write_text('#!/bin/sh\ntest "$1" = --version\n')
        self.gcloud.chmod(0o700)
        self.shell = {"PATH": str(self.gcloud.parent) + os.pathsep + os.environ["PATH"], "HOME": str(self.root)}

    def call(self, *command, extra=None, fail=False, cwd=None):
        result = subprocess.run(command, cwd=cwd or self.root,
                                env={**self.shell, **(extra or {})}, stdin=subprocess.DEVNULL,
                                text=True, capture_output=True, timeout=30)
        for name, value in (extra or {}).items():
            if name in config.ENV_FIELDS and len(value) > 15:
                self.assertFalse(value in result.stdout + result.stderr, "private input echoed")
        self.assertEqual(result.returncode != 0, fail, f"{command[0]} returned {result.returncode}")
        return result.stdout

    def cli(self, *args, **kwargs):
        return self.call(sys.executable, "-B", str(self.root / "bin/setup.py"), *args, **kwargs)

    def save(self, name, env, *args, **kwargs):
        self.cli("setup", "--only", name, "--from-env", *args, extra=env, **kwargs)

    def snapshot(self):
        return {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.env.rglob("*") if p.is_file()}

    def test_make_setup_is_repeatable_and_check_is_read_only(self):
        self.cli("check", fail=True)
        self.assertFalse(self.providers.exists())
        self.call("git", "init", "-q")
        self.call("make", "setup", extra=MAPS)
        self.assertNotIn(MAPS["GOOGLE_MAPS_WEB_KEY"], self.settings.read_text())
        self.assertEqual(json.loads(self.switches.read_text()), {})
        initial = self.snapshot()
        for path in [self.env / ".env", self.env / ".env.keycloak", self.settings, self.switches, self.summary]:
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.call("git", "check-ignore", "-q", str(path))
        self.assertEqual(self.providers.stat().st_mode & 0o777, 0o700)
        self.assertEqual((self.env / "map").stat().st_mode & 0o777, 0o755)
        self.call("make", "setup-check")
        self.call("make", "setup-check", "ONLY=maps", fail=True)
        self.assertEqual(initial, self.snapshot())
        self.cli("setup", "--non-interactive", cwd=self.root.parent)
        self.call("make", "docker-env")
        for path, data in initial.items():
            if path != self.summary:
                self.assertEqual(data, self.snapshot()[path])
        self.assertFalse((self.root / "bin/env").exists())

    def reset_terminal(self, answer):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        with subprocess.Popen(["make", "setup-reset"], cwd=self.root, env=self.shell,
                              stdin=slave, stdout=slave, stderr=slave, start_new_session=True) as child:
            try:
                output = b""
                while b"press Enter to cancel > " not in output:
                    self.assertTrue(select.select([master], [], [], 10)[0], "Missing reset prompt")
                    output += os.read(master, 4096)
                self.assertIn(b"RESET LOCAL", output)
                os.write(master, answer.encode() + b"\n")
                self.assertEqual(child.wait(timeout=10), 0)
                while select.select([master], [], [], 0)[0]:
                    output += os.read(master, 4096)
                return output.decode()
            finally:
                if child.poll() is None:
                    child.terminate()

    def test_reset_confirmation_preview_and_fresh_setup(self):
        self.save("maps", MAPS)
        self.save("email", MAIL)
        self.cli("enable", "maps")
        for provider in config.FIELDS:
            (self.providers / f"{provider}.json").write_text("legacy-private-value")
        (self.providers / "email-dns-records.txt").write_text("dns-private-value")
        (self.providers / "unrelated.json").write_text("untouched")
        (self.env / ".accounts-ready").touch()
        (self.env / "map/postal-v1.zip").write_bytes(b"map")
        before = self.snapshot()
        preview = self.call("make", "setup-reset", "PREVIEW=1")
        self.assertIn("Preview only", preview)
        self.call("make", "setup-reset", fail=True)
        self.call("make", "setup-reset", "PREVIEW=1", "ONLY=maps", fail=True)
        with (self.env / ".deploy.lock").open() as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.cli("reset", fail=True)
        self.assertIn("Cancelled", self.reset_terminal("RESET PRODUCTION"))
        self.assertEqual(self.snapshot(), before)
        # A damaged provider file must not prevent a fresh start.
        self.switches.write_text("{")
        self.settings.write_text("invalid credential file")
        output = self.reset_terminal("RESET LOCAL")
        for key in [*MAPS.values(), *MAIL.values(), "legacy-private-value", "dns-private-value"]:
            self.assertNotIn(key, preview + output)
        self.assertEqual(self.snapshot(), {p: v for p, v in before.items()
                                           if p.parent != self.providers or p.name == "unrelated.json"})
        self.assertIn("No saved service files", self.cli("reset"))
        self.call("make", "setup-check")
        self.call("make", "setup")
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.assertEqual(config.read_activation(self.switches), {})
        self.save("maps", MAPS)
        self.assertIn("configured, off", self.cli("check", "--only", "maps"))

    def test_reset_rejects_links_before_moving_any_files(self):
        self.save("maps", MAPS)
        legacy = self.providers / "maps.json"
        legacy.symlink_to(self.env / ".env")
        before = self.snapshot()
        self.cli("reset", "--preview", fail=True)
        self.assertEqual(before, self.snapshot())
        legacy.unlink()
        os.link(self.env / ".env", legacy)
        self.cli("reset", "--preview", fail=True)
        self.assertEqual(before, self.snapshot())

    def test_reset_preserves_concurrent_changes_and_recovers_partial_moves(self):
        self.save("maps", MAPS)
        files = reset_services.managed_files(self.providers)
        self.switches.write_text('{"maps":"google"}')
        before = self.snapshot()
        with self.assertRaisesRegex(config.ConfigError, "changed during the preview"):
            reset_services.clear(self.providers, files, False)
        self.assertEqual(before, self.snapshot())
        replace = os.replace

        def fail_second_move(source, target):
            if source == self.settings:
                raise OSError("simulated disk error")
            return replace(source, target)

        files = reset_services.managed_files(self.providers)
        with patch.object(os, "replace", side_effect=fail_second_move):
            with self.assertRaisesRegex(config.ConfigError, "Previous service files restored"):
                reset_services.clear(self.providers, files, False)
        self.assertEqual(before, self.snapshot())
        self.assertFalse(list(self.env.glob(".waygon-reset-*")))

    def test_production_reset_preflight_rollback_and_restart(self):
        self.save("maps", MAPS)
        self.cli("enable", "maps")
        (self.providers / "stripe-live.json").write_text("legacy-private-value")
        original = self.snapshot()
        off = {field: False for field in ("enabled", "configured", "credential")}
        status = {key: off for key in ("push", "sms", "payment", "maps", "email")}
        status["livePayments"] = False
        with patch("sys.stdin.isatty", return_value=True), patch("builtins.input", return_value="RESET PRODUCTION"), \
                patch.object(reset_services, "compose") as compose, redirect_stdout(io.StringIO()):
            reset_services.reset(self.providers, True, True)
            compose.assert_not_called()
            compose.return_value = b"t"
            with self.assertRaisesRegex(config.ConfigError, "pending"):
                reset_services.reset(self.providers, True, False)
            self.assertEqual(self.snapshot(), original)
            self.assertIn(b"BEGIN READ ONLY", compose.call_args.kwargs["data"])
            restart = config.ConfigError("restart failed")
            for responses in ([b"f", b"", b"t", b""], [b"f", b"", b"f", restart, b""],
                              [b"f", b"", b"f", b"", b"{}", b""],
                              [b"f", b"", b"f", b"", json.dumps(dict(status, livePayments=True)), b""]):
                compose.side_effect = responses
                with self.assertRaisesRegex(config.ConfigError, "Previous service files restored"):
                    reset_services.reset(self.providers, True, False)
                self.assertEqual(self.snapshot(), original)
                self.assertIn("--no-deps", compose.call_args.args)
                self.assertEqual(compose.call_args.args[-1], "server")
            compose.reset_mock()
            compose.side_effect = [b"f", b"", b"f", b"", json.dumps(status)]
            reset_services.reset(self.providers, True, False)
            self.assertEqual([call.args[0] for call in compose.call_args_list], ["exec", "stop", "exec", "up", "exec"])
            self.assertFalse(list(self.providers.iterdir()))
            self.assertFalse(list(self.env.glob(".waygon-reset-*")))
            self.assertEqual(self.snapshot(), {p: v for p, v in original.items() if p.parent != self.providers})

    def test_legacy_db_upgrade_keeps_passwords_and_aborts_on_blanks(self):
        db = self.env / ".env"
        db.write_text("# preserved\nPOSTGRES_PASSWORD=example1\nPOSTGRES_APP_PASSWORD=example2\n")
        db.chmod(0o600)
        original = db.read_bytes()
        self.cli("setup")
        self.assertTrue(db.read_bytes().startswith(original))
        self.assertEqual(db.read_text().count("SESSION_KEY="), 1)
        db.write_text("POSTGRES_PASSWORD=\nPOSTGRES_APP_PASSWORD=example2\n")
        old = db.read_bytes()
        self.cli("setup", fail=True)
        self.assertEqual(old, db.read_bytes())
        db.unlink()
        self.cli("setup", fail=True)
        self.assertFalse(db.exists())

    def setup_terminal(self, responses, *options, fail=False, command=("make", "setup")):
        master, slave = os.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        cmd = [*command, *options]
        process = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, start_new_session=True,
                                   cwd=self.root, env=self.shell)
        try:
            log = b""
            for prompt, answer in responses:
                output = b""
                while prompt.encode() not in output:
                    self.assertTrue(select.select([master], [], [], 10)[0], f"Missing prompt {prompt}")
                    output += os.read(master, 4096)
                log += output
                os.write(master, answer.encode())
            # A full-screen redraw may fill the PTY while the last answer is handled.
            deadline = time.monotonic() + 10
            while process.poll() is None or select.select([master], [], [], 0)[0]:
                self.assertLess(time.monotonic(), deadline, "Setup did not finish")
                if select.select([master], [], [], 0.05)[0]:
                    log += os.read(master, 16384)
            self.assertEqual(process.returncode != 0, fail)
            return log.decode()
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=5)

    def test_interactive_input_is_hidden_and_resumable(self):
        key = MAPS["GOOGLE_MAPS_WEB_KEY"]
        # Save Maps, skip three services, then interrupt during SendGrid credential entry.
        log = self.setup_terminal([
            ("Configure Google Maps? > ", "y\n"), ("(hidden) > ", key + "\n"),
            ("Configure Firebase · Driver push? > ", "\n"), ("Configure Stripe sandbox? > ", "s\n"),
            ("Configure Twilio SMS? > ", "\n"), ("Configure Twilio SendGrid? > ", "y\n"),
            ("(hidden) > ", "\x04")], fail=True)
        self.assertNotIn(key, log + self.summary.read_text())
        self.assertNotIn("Complete!", log)
        self.assertIn("configured, off", self.summary.read_text())
        self.assertEqual(config.ServiceEnv(self.settings).values, MAPS)
        log = self.setup_terminal([("Configure Firebase · Driver push? > ", "q\n")])
        self.assertIn("Already configured", log)
        self.assertNotIn("Configure Google Maps?", log)
        self.save("email", MAIL)
        self.assertEqual(config.ServiceEnv(self.settings).values, {**MAPS, **MAIL})

    def test_setup_walks_all_local_services_and_allows_skipping(self):
        labels = ["Google Maps", "Firebase · Driver push", "Stripe sandbox", "Twilio SMS",
                  "Twilio SendGrid", "Resend", "SMTP"]
        log = self.setup_terminal([("Configure Google Maps? > ", "bogus\n")] +
                                  [(f"Configure {label}? > ", "\n") for label in labels])
        self.assertLess(log.index("› Checking CLIs"), log.index("✓ CLIs found."))
        self.assertLess(log.index("✓ CLIs found."), log.index("› Local settings"))
        self.assertLess(log.index("› Local settings"), log.index("OpenWagon Setup - 1/7"))
        self.assertNotIn("Downloading", log)
        headings = [row for row in log.splitlines() if row.startswith("OpenWagon Setup")]
        self.assertEqual(headings, ["OpenWagon Setup", *(f"OpenWagon Setup - {n}/7" for n in range(1, 8)),
                                    "OpenWagon Setup - Complete!"])
        self.assertNotRegex(log, r"[›✓–✗!] \d+/\d+")
        self.assertLess(log.index("✓ Review settings"), log.index("OpenWagon Setup - Complete!"))
        self.assertNotIn("Services >", log)
        self.assertNotIn("Stripe live", log)
        self.assertEqual(log.count("· Skipped"), 7)
        self.assertIn("✓ Review settings", log)
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.assertEqual(config.read_activation(self.switches), {})

    def test_only_goes_straight_to_one_service_and_can_skip_a_partial_group(self):
        self.gcloud.write_text("#!/bin/sh\nexit 1\n")
        log = self.setup_terminal([("(hidden) > ", MAIL["SENDGRID_API_KEY"] + "\n"),
                                   ("(hidden) > ", "\n")], "ONLY=email")
        self.assertNotIn("Google Cloud CLI", log)
        self.assertNotIn("Google Maps", log)
        self.assertNotIn("1/1", log)
        self.assertIn("OpenWagon Setup - Complete!", log)
        self.assertNotIn(MAIL["SENDGRID_API_KEY"], log)
        self.assertIn("Twilio SendGrid · Skipped", log)
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.call("make", "setup-check", "ONLY=email", fail=True)

    def test_failed_cli_stops_before_credentials_and_offline_commands_never_probe_it(self):
        self.gcloud.write_text('#!/bin/sh\necho called >> "$HOME/probes"\necho private-diagnostic >&2\nexit 1\n')
        log = self.setup_terminal([], fail=True)
        self.assertIn("Checking CLIs", log)
        for text in ("CLIs found.", "Local settings", "private-diagnostic", "Complete!"):
            self.assertNotIn(text, log)
        self.assertFalse((self.env / ".env").exists())
        self.assertFalse(self.providers.exists())
        self.call("make", "setup")
        self.call("make", "setup", "ONLY=maps", "FROM_ENV=1", extra=MAPS)
        self.call("make", "setup-check")
        self.call("make", "setup-reset", "PREVIEW=1")
        self.assertEqual((self.root / "probes").read_text(), "called\n")
        self.assertFalse((self.env / "tools").exists())

    def test_production_walkthrough_keeps_enabled_services_and_offers_live_stripe_last(self):
        self.save("maps", MAPS)
        self.cli("enable", "maps")
        before = self.snapshot()
        args = SimpleNamespace(only=None, replace=False, from_env=False, provision=False)
        ui = SetupDisplay()
        log = io.StringIO()
        with redirect_stdout(log), patch.object(ui, "choose", return_value="s") as choose, \
                patch.object(setup, "provision", side_effect=AssertionError("unexpected provider request")):
            ui.start("Production settings")
            setup.setup(args, self.providers, True, config.ServiceEnv(self.settings),
                        config.read_activation(self.switches), "https://dispatch.example.test", ui)
        self.assertIn("OpenWagon Setup - 1/8", log.getvalue())
        self.assertIn("✓ Google Maps · Already configured", log.getvalue())
        self.assertIn("OpenWagon Setup - 8/8", log.getvalue())
        self.assertNotRegex(log.getvalue(), r"[›✓–✗!] \d+/\d+")
        self.assertEqual(choose.call_count, 7)
        self.assertEqual(choose.call_args.args[0], "Configure Stripe live?")
        self.assertEqual(before, self.snapshot())

    def test_guided_google_setup_with_a_disposable_cli_and_operator_profile(self):
        # This CLI is the only Google executable on the test path. Its diagnostics
        # and the browser reply must never pass through to the operator's screen.
        fake = self.root / "bin/gcloud"
        fake.write_text("""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
profile = os.environ.get("CLOUDSDK_CONFIG")
print("unfiltered diagnostics", file=sys.stderr)
if args == ["--version"]:
    assert profile
elif args[:2] == ["auth", "login"]:
    assert profile and "--no-launch-browser" in args
    print("https://accounts.google.com/o/oauth2/auth?state=synthetic", flush=True)
    assert input() == "synthetic-browser-reply"
    Path("temporary-profile").write_text(profile)
    Path(profile, "login").touch()
elif args[:2] == ["auth", "list"]:
    print('[{"status":"ACTIVE"}]' if profile and Path(profile, "login").exists() else '[]')
elif args[:2] == ["projects", "describe"]:
    print(json.dumps({"projectId": "example-project"}))
elif args[:3] == ["services", "api-keys", "list"]:
    print("[]")
elif args[:3] == ["services", "api-keys", "describe"]:
    services = ["maps-backend.googleapis.com", "places.googleapis.com", "routes.googleapis.com"]
    print(json.dumps({"restrictions": {"browserKeyRestrictions": {"allowedReferrers": ["http://127.0.0.1:8190/*"]},
                                     "apiTargets": [{"service": item} for item in services]}}))
elif args[:3] == ["services", "api-keys", "get-key-string"]:
    print(json.dumps({"keyString": "synthetic_" + "b" * 32}))
else:
    assert args[:2] == ["services", "enable"] or args[:3] == ["services", "api-keys", "create"]
""")
        fake.chmod(0o700)
        self.shell["PATH"] = str(fake.parent) + os.pathsep + self.shell["PATH"]
        self.assertEqual(shutil.which("gcloud", path=self.shell["PATH"]), str(fake))
        log = self.setup_terminal([
            ("removed when setup ends. > ", "y\n"),
            ("Authorization code from Google (hidden) > ", "synthetic-browser-reply\n"),
            ("Existing Google Cloud project ID > ", "example-project\n"),
            ("for http://127.0.0.1:8190? > ", "y\n")], "ONLY=maps", "PROVISION=1")
        self.assertFalse(Path((self.root / "temporary-profile").read_text()).exists())
        self.assertEqual(config.ServiceEnv(self.settings).values, MAPS)
        self.assertEqual(config.read_activation(self.switches), {})
        self.assertIn("Verifying Google authentication", log)
        self.assertIn("Creating a browser key", log)
        self.assertIn("✓ Google Maps · Saved", log)
        for item in ("unfiltered diagnostics", "synthetic-browser-reply", MAPS["GOOGLE_MAPS_WEB_KEY"],
                     "--no-launch-browser", "--project=", "get-key-string"):
            self.assertNotIn(item, log + self.summary.read_text())

    def firebase_terminal(self, answers, *options, with_key=True):
        # Only this disposable CLI runs. Any unlisted verb (including a write)
        # is a failure, even if setup would have ignored the provider error.
        self.gcloud.write_text("""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
profile = os.environ.get("CLOUDSDK_CONFIG")
print("hidden SDK diagnostic", file=sys.stderr)
if args == ["--version"]:
    assert profile
elif args[:2] == ["auth", "login"]:
    assert profile and "--no-launch-browser" in args
    print("https://accounts.google.com/o/oauth2/auth?state=synthetic", flush=True)
    assert input() == "synthetic-reply"
    Path("login").open("x").write(profile)
    Path(profile, "login").touch()
elif args[:2] == ["auth", "list"]:
    print('[{"status":"ACTIVE"}]' if profile and Path(profile, "login").exists() else '[]')
else:
    assert profile == Path("login").read_text()
    assert "--project=example-project" in args
    if args[:2] == ["projects", "describe"]:
        print('{"projectId":"example-project"}')
    elif args[:2] == ["services", "list"]:
        print('[{"name":"projects/123/services/iam.googleapis.com"},{"name":"projects/123/services/fcm.googleapis.com"}]')
    elif args[:3] == ["iam", "service-accounts", "list"]:
        print('[{"email":"waygon-fcm@example-project.iam.gserviceaccount.com"}]')
    elif args[:4] == ["iam", "service-accounts", "keys", "list"]:
        assert "--managed-by=user" in args
        print(json.dumps([{"name":"projects/example-project/serviceAccounts/123/keys/" + "a"*40}]
                         if Path("has-key").exists() else []))
    elif args[:4] == ["iam", "service-accounts", "keys", "create"] and Path("reject-creation").exists():
        with Path("key-attempts").open("a") as attempts:
            print("attempt", file=attempts)
        sys.exit(1)
    elif args[:2] == ["projects", "get-iam-policy"]:
        sys.exit(1)
    else:
        Path("unexpected-request").touch()
        sys.exit(1)
""")
        if with_key:
            (self.root / "has-key").touch()
        self.shell["SSH_TTY"] = "synthetic"
        self.shell["NO_COLOR"] = "1"
        start = [] if options else [("Configure Google Maps? > ", "s\n"), ("Configure Firebase · Driver push? > ", "p\n")]
        login = [("removed when setup ends. > ", "y\n"),
                 ("Authorization code from Google (hidden) > ", "synthetic-reply\n"),
                 ("Existing Google Cloud project ID > ", "example-project\n")]
        log = self.setup_terminal(start + login + answers, *options)
        self.assertFalse(Path((self.root / "login").read_text()).exists())
        self.assertFalse((self.root / "unexpected-request").exists())
        self.assertIn("OpenWagon Setup - Complete!", log)
        self.assertIn("broad Cloud SDK access", log)
        for text in ("hidden SDK diagnostic", "synthetic-reply", "a" * 40, "PRIVATE KEY"):
            self.assertNotIn(text, log + self.summary.read_text())
        return log

    def test_existing_fcm_key_can_skip_just_push_and_reach_stripe(self):
        log = self.firebase_terminal([("iam.gserviceaccount.com? > ", "\n"), ("Configure Stripe sandbox? > ", "q\n")])
        self.assertIn("already has 1 user-managed key", log)
        self.assertIn("Import this sender", log)
        self.assertIn("Firebase · Driver push · Skipped", log)
        self.assertIn("Stripe sandbox · Finished early", log)
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.assertEqual(config.read_activation(self.switches), {})

    def test_existing_fcm_key_can_recheck_and_import_in_same_login(self):
        sender = self.root / "confidential sender.json"
        private = subprocess.check_output(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt",
                                           "rsa_keygen_bits:2048"], stderr=subprocess.DEVNULL, text=True)
        data = {"type": "service_account", "project_id": "example-project", "private_key": private,
                "client_email": "waygon-fcm@example-project.iam.gserviceaccount.com", "private_key_id": "a" * 40,
                "token_uri": "https://oauth2.googleapis.com/token"}
        sender.write_text(json.dumps(data))
        sender.chmod(0o600)
        log = self.firebase_terminal([("iam.gserviceaccount.com? > ", "r\n"),
                                      ("iam.gserviceaccount.com? > ", "i\n"),
                                      ("no unrelated access? > ", "y\n"),
                                      ("JSON file (hidden) > ", "bad-path\n"),
                                      ("What next? > ", "i\n"),
                                      ("JSON file (hidden) > ", str(sender) + "\n")], "ONLY=push", "PROVISION=1")
        self.assertNotIn(str(sender), log + self.summary.read_text())
        self.assertNotIn("bad-path", log)
        self.assertIn("Firebase · Driver push · Saved", log)
        self.assertEqual(config.read_activation(self.switches), {})
        self.assertEqual(json.loads(config.ServiceEnv(self.settings).values["FIREBASE_SERVICE_ACCOUNT_JSON"]), data)
        self.assertEqual(self.settings.stat().st_mode & 0o777, 0o600)
        self.call("make", "setup-check", "ONLY=push")

    def test_keyless_account_no_returns_to_choices_and_leaves_push_alone(self):
        log = self.firebase_terminal([("iam.gserviceaccount.com? > ", "c\n"),
                                      ("no unrelated access? > ", "n\n"),
                                      ("iam.gserviceaccount.com? > ", "s\n")], "ONLY=push", "PROVISION=1", with_key=False)
        self.assertIn("No or unsure", log)
        self.assertNotIn("Declined", log)
        self.assertIn("separate sender", log)
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.call("make", "setup-check", "ONLY=push", fail=True)

    def test_uncertain_key_creation_allows_continuing_without_a_write_retry(self):
        (self.root / "reject-creation").touch()
        log = self.firebase_terminal([("iam.gserviceaccount.com? > ", "c\n"),
                                      ("no unrelated access? > ", "y\n"),
                                      ("No new push credentials saved. What next? > ", "s\n"),
                                      ("Configure Stripe sandbox? > ", "q\n")], with_key=False)
        self.assertEqual((self.root / "key-attempts").read_text().splitlines(), ["attempt"])
        self.assertIn("A key may have been created", log)
        self.assertIn("Skipped · review Google before retrying", log)
        self.assertIn("Stripe sandbox · Finished early", log)
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.assertEqual(config.read_activation(self.switches), {})

    def test_manual_push_import_never_runs_google_cli(self):
        self.gcloud.write_text('#!/bin/sh\ntouch "$HOME/unexpected-request"\nexit 1\n')
        log = self.setup_terminal([("JSON file (hidden) > ", "\n")], "ONLY=push")
        self.assertIn("Offline checks cannot detect revoked keys", log)
        self.assertFalse((self.root / "unexpected-request").exists())
        self.assertEqual(config.ServiceEnv(self.settings).values, {})

    def test_native_wizard_needs_no_python_uv_or_installer(self):
        tools = self.root / "tools"
        tools.mkdir()
        for name in ("make", "git", "sh", "cat", "dirname", "tr", "uname", "sha256sum", "shasum", "openssl"):
            if exe := shutil.which(name):
                (tools / name).symlink_to(exe)
        (tools / "gcloud").symlink_to(self.gcloud)
        self.shell.update(PATH=str(tools), TERM="xterm-256color", TMPDIR=str(self.root))
        self.call("git", "init", "-q")
        for name in ("setup-dev.sh", "setup_dev.py"):
            (self.root / "bin" / name).unlink()
        log = self.setup_terminal([("Skip this service", "q")])
        self.assertIn("OpenWagon Setup", log)
        self.assertIn("Checking CLIs", log)
        self.assertIn("CLIs found.", log)
        self.assertIn("1/7", log)
        self.assertIn("Complete!", log)
        self.assertNotIn("download", log.lower())
        self.assertNotIn("Preparing Rich", log)
        self.call("make", "setup-check")
        self.assertIn("Preview only", self.call("make", "setup-reset", "PREVIEW=1"))
        self.assertFalse(list(self.root.glob("_MEI*")))

    def test_binary_checks_block_incomplete_damaged_and_stale_checkouts_before_writes(self):
        binary = self.root / self.native
        manifest = self.root / f"{self.native}.sha256"
        before = self.snapshot()
        self.call("make", "require-setup-binary")
        for path in (binary, manifest, self.root / "bin/setup_google.py", self.root / "bin/setup_clis.py",
                     self.root / "requirements.txt"):
            initial = path.read_bytes()
            path.write_bytes(initial + b"changed")
            self.call("make", "setup", fail=True)
            path.write_bytes(initial)
        binary.chmod(0o600)
        self.call("make", "setup", fail=True)
        binary.unlink()
        self.call("make", "setup", fail=True)
        self.assertEqual(self.snapshot(), before)

    def test_developer_commands_run_without_a_binary_and_refuse_production(self):
        (self.root / self.native).unlink()
        self.shell["NO_COLOR"] = "1"
        finish = ("Configure Google Maps? > ", "q\n")
        for cmd in (("make", "setup-dev"), (sys.executable, "-B", "bin/setup.py")):
            log = self.setup_terminal([finish], command=cmd)
            self.assertIn("OpenWagon Setup - Complete!", log)
        self.call("make", "setup-dev", "ONLY=maps", "FROM_ENV=1", extra=MAPS)
        self.assertEqual(config.ServiceEnv(self.settings).values, MAPS)
        (self.env / ".env.production").touch()
        before = self.snapshot()
        self.call("make", "setup-dev", fail=True)
        self.cli(fail=True)
        self.assertEqual(self.snapshot(), before)

    def test_make_flags_and_noninteractive_import_guards(self):
        self.call("make", "setup", "PROVISION=1", "ONLY=maps", fail=True)
        self.call("make", "setup", "FROM_ENV=1", fail=True)
        self.assertFalse(self.settings.exists())
        self.call("make", "setup", "ONLY=google", "FROM_ENV=1", extra=MAPS, fail=True)
        self.assertEqual(config.ServiceEnv(self.settings).values, {})
        self.call("make", "setup", "ONLY=maps", "FROM_ENV=1", extra={**MAPS, **MAIL})
        self.assertEqual(config.ServiceEnv(self.settings).values, MAPS)
        changed = {"GOOGLE_MAPS_WEB_KEY": "changed_" + "a" * 30}
        self.call("make", "setup", "ONLY=maps", "FROM_ENV=1", "REPLACE=1", extra=changed)
        self.assertEqual(config.ServiceEnv(self.settings).values, changed)
        self.call("make", "setup-check", "ONLY=maps")

    def test_setup_honors_deployment_lock_and_private_core_settings(self):
        self.cli("setup")
        before = self.snapshot()
        with (self.env / ".deploy.lock").open() as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.save("maps", MAPS, fail=True)
        self.assertEqual(before, self.snapshot())
        db = self.env / ".env"
        db.chmod(0o644)
        self.cli("check", fail=True)
        db.chmod(0o600)
        for extra in ("SESSION_KEY=other", "WAYGON_LOCAL_PROJECT=waygon-production",
                      "WAYGON_LOCAL_PROJECT=../other", "DISPATCH_ORIGIN=https://user@example.test",
                      "DISPATCH_ORIGIN=http://127.0.0.1:70001"):
            db.write_bytes(before[db][0] + b"\n" + extra.encode())
            self.cli("check", fail=True)
        db.write_text("POSTGRES_PASSWORD=test\nPOSTGRES_APP_PASSWORD=test2\nSESSION_KEY=malformed\n")
        self.cli("check", fail=True)
        self.cli("setup", fail=True)
        self.assertIn("SESSION_KEY=malformed", db.read_text())

    def test_redacted_independent_service_updates_and_activation(self):
        self.save("maps", MAPS)
        self.save("email", MAIL)
        self.save("sms", SMS)
        self.save("stripe", STRIPE)
        self.assertEqual(json.loads(self.switches.read_text()), {})
        self.cli("enable", "stripe", fail=True)  # local HTTP
        self.cli("enable", "maps")
        self.cli("enable", "email")
        self.assertEqual(json.loads(self.switches.read_text()), {"maps": "google", "email": "sendgrid"})
        original = self.settings.read_bytes()
        self.save("email", MAIL)
        rotated = dict(MAIL, SENDGRID_API_KEY="SG." + "w" * 30)
        self.save("email", rotated, fail=True)
        self.save("email", {"SENDGRID_API_KEY": rotated["SENDGRID_API_KEY"]}, "--replace", fail=True)
        self.save("sms", dict(SMS, TWILIO_API_KEY_SID=SMS["TWILIO_ACCOUNT_SID"]), "--replace", fail=True)
        self.save("stripe", dict(STRIPE, STRIPE_TEST_SECRET_KEY="sk_test_" + "x" * 25), "--replace", fail=True)
        self.save("stripe-live", {}, fail=True)
        self.assertEqual(original, self.settings.read_bytes())
        self.save("email", rotated, "--replace")
        self.assertEqual(self.settings.read_bytes(), original.replace(MAIL["SENDGRID_API_KEY"].encode(),
                                                                      rotated["SENDGRID_API_KEY"].encode()))
        self.cli("disable", "maps")
        self.assertEqual(json.loads(self.switches.read_text()), {"email": "sendgrid"})
        output = self.cli("check") + self.summary.read_text()
        for secret in {**MAPS, **SMS, **STRIPE, **rotated}.values():
            self.assertFalse(secret in output)
        self.cli("check", "--only", "google", fail=True)
        self.cli("check", "--only", "maps")

    def test_fail_closed_on_invalid_config_and_symlinks(self):
        self.cli("setup")
        self.cli("enable", "maps", fail=True)
        for value in ['{"maps":"google","maps":""}', '{"unknown":"google"}', '{"maps":null}',
                      '{"maps":"google"}', '{"maps":["google"]}', 'null']:
            self.switches.write_text(value)
            self.cli("check", fail=True)
            self.assertEqual(self.switches.read_text(), value)
        self.switches.write_text("{}")
        self.settings.write_text("UNSUPPORTED_SETTING=secret\n")
        self.cli("setup", fail=True)
        self.settings.write_text("GOOGLE_MAPS_WEB_KEY='first'\nGOOGLE_MAPS_WEB_KEY='second'\n")
        self.cli("check", fail=True)
        self.settings.chmod(0o644)
        self.cli("check", fail=True)
        self.settings.unlink()
        other = self.root / "other"
        other.write_text("unrelated")
        self.settings.symlink_to(other)
        self.save("maps", MAPS, fail=True)
        self.assertEqual(other.read_text(), "unrelated")

    def test_git_and_production_guards_before_credentials(self):
        (self.env / ".env.production").touch(mode=0o600)
        self.cli("setup", fail=True)
        (self.env / ".env.production").unlink()
        self.call("git", "init", "-q")
        (self.root / ".gitignore").write_text("")
        self.cli("setup", fail=True)
        self.assertFalse((self.env / ".env").exists())

    def test_mail_alternatives_and_literal_round_trip(self):
        self.save("resend", {"RESEND_API_KEY": "re_" + "a" * 20, "RESEND_FROM_ADDRESS": "sender@example.test"})
        self.cli("enable", "resend")
        for password in ["a #$b! c", "synthetic'pass", "quote\\", "a'\"$b\\"]:
            self.save("smtp", {"SMTP_HOST": "relay.example.test", "SMTP_PORT": "587",
                               "SMTP_USERNAME": "relay", "SMTP_PASSWORD": password,
                               "SMTP_FROM_ADDRESS": "o'neill@example.test"}, "--replace")
            self.assertEqual(config.ServiceEnv(self.settings).values["SMTP_PASSWORD"], password)
        self.cli("enable", "smtp")
        self.cli("disable", "resend")
        self.assertEqual(json.loads(self.switches.read_text()), {"email": "smtp"})

    def test_legacy_files_and_production_maps_switch(self):
        self.cli("setup")
        legacy = self.providers / "maps.json"
        legacy.write_text(json.dumps({"browserKey": MAPS["GOOGLE_MAPS_WEB_KEY"]}))
        legacy.chmod(0o440)
        self.assertIsNone(config.ServiceEnv(self.settings).credentials("maps"))
        with patch.object(os, "fchown"):
            maps_switch.switch(self.providers, True)
            self.assertEqual(self.switches.stat().st_mode & 0o777, 0o440)
            self.assertEqual(config.read_activation(self.switches), {"maps": "google"})
            maps_switch.switch(self.providers, False)
            legacy.unlink()
            self.save("maps", MAPS)
            maps_switch.switch(self.providers, True)
            self.assertEqual(config.read_activation(self.switches), {"maps": "google"})

    def test_existing_production_values_can_migrate_without_rotating(self):
        self.cli("setup")
        legacy = self.providers / "maps.json"
        value = json.dumps({"browserKey": MAPS["GOOGLE_MAPS_WEB_KEY"]})
        legacy.write_text(value)
        legacy.chmod(0o440)
        self.switches.write_text('{"maps":"google"}')
        original = self.switches.read_bytes()
        args = SimpleNamespace(only="maps", from_env=True, non_interactive=True, replace=True)
        live = {"STRIPE_LIVE_SECRET_KEY": "rk_live_" + "l" * 24,
                "STRIPE_LIVE_WEBHOOK_SECRET": "whsec_" + "y" * 24}
        active = config.read_activation(self.switches)
        origin = "https://dispatch.example.test"
        with patch.dict(os.environ, {**MAPS, **live}, clear=True), redirect_stdout(io.StringIO()):
            env = setup.setup(args, self.providers, True, config.ServiceEnv(self.settings), active, origin)
            self.assertEqual(env.values, MAPS)
            self.assertEqual(legacy.read_text(), value)
            args.only = "stripe-live"
            env = setup.setup(args, self.providers, True, env, active, origin)
            self.assertEqual(self.switches.read_bytes(), original)
            with patch.object(os, "fchown") as owner:
                setup.switch(SimpleNamespace(command="enable", service="stripe-live"), env, active, origin, True)
                owner.assert_called_once()
                self.assertEqual(owner.call_args.args[1:], (0, 65532))
            self.assertEqual(config.read_activation(self.switches), {"maps": "google", "payment": "stripe-live"})
            self.assertTrue(setup.report(env, active, origin, False)[1])
            self.assertFalse(setup.report(env, active, origin, True)[1])

    def test_compose_to_server_contract(self):
        if not shutil.which("go") or not (shutil.which("docker-compose") or shutil.which("docker")):
            self.skipTest("Requires Go and Compose")
        self.cli("setup")
        with (self.env / ".env").open("a") as f:
            f.write("WAYGON_LOCAL_PROJECT=isolated-waygon\nDISPATCH_ORIGIN=https://dispatch.example.test\n")
        key = subprocess.check_output(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt",
                                       "rsa_keygen_bits:2048"], stderr=subprocess.DEVNULL, text=True)
        account = self.root / "sender.json"
        account.write_text(json.dumps({"type": "service_account", "project_id": "demo-project",
                                       "client_email": "sender@demo-project.iam.gserviceaccount.com",
                                       "token_uri": "https://oauth2.googleapis.com/token", "private_key": key}))
        account.chmod(0o600)
        self.save("push", {"GOOGLE_APPLICATION_CREDENTIALS": str(account),
                           "FIREBASE_SERVICE_ACCOUNT_JSON": ""}, fail=True)
        self.save("google", {**MAPS, "GOOGLE_APPLICATION_CREDENTIALS": str(account)})
        self.save("stripe", STRIPE)
        self.save("sms", SMS)
        self.save("email", MAIL)
        for name in ("maps", "push", "sms", "stripe", "email"):
            self.cli("enable", name)

        def compose(**variables):
            return json.loads(self.call("sh", "bin/compose.sh", "config", "--format", "json", extra=variables))

        model = compose()
        self.assertEqual(model["name"], "isolated-waygon")
        server = model["services"]["server"]["environment"]
        self.assertEqual(json.loads(server["FIREBASE_SERVICE_ACCOUNT_JSON"])["private_key"], key)
        private = set(config.ENV_FIELDS)
        for name, service in model["services"].items():
            if name != "server":
                self.assertFalse(private.intersection(service["environment"]))
        self.assertFalse({"POSTGRES_PASSWORD", "KC_BOOTSTRAP_ADMIN_PASSWORD"} & server.keys())
        isolated = compose(DEMO_NAME="waygon-check-local")["services"]["server"]
        self.assertEqual(isolated["container_name"], "waygon-check-local")
        self.assertFalse(private.intersection(isolated["environment"]))
        self.assertFalse(isolated["environment"].get("WAYGON_ACTIVATION_JSON"))

        binary = self.root / "dispatch"
        subprocess.run(["go", "build", "-buildvcs=false", "-o", binary, "./src"],
                       cwd=ROOT / "src/server", check=True)
        result = subprocess.run([binary, "providers"], env=server, capture_output=True, text=True, check=True)
        for secret in config.ServiceEnv(self.settings).values.values():
            self.assertFalse(secret in result.stdout + result.stderr)
        status = json.loads(result.stdout)
        self.assertFalse(status["livePayments"])
        for name in ["maps", "email", "sms", "push", "payment"]:
            self.assertTrue(status[name]["enabled"], name)
        self.assertFalse(any("PRIVATE KEY" in p.read_text() for p in (self.summary, self.switches)))
        self.reset_terminal("RESET LOCAL")
        clean = compose()["services"]["server"]["environment"]
        self.assertFalse(private.intersection(clean))
        self.assertTrue(account.exists())
        result = subprocess.run([binary, "providers"], env=clean, capture_output=True, text=True, check=True)
        status = json.loads(result.stdout)
        for name in ["maps", "email", "sms", "push", "payment"]:
            for field in ["credential", "configured", "enabled"]:
                self.assertIs(status[name][field], False, name)
        self.assertEqual(set(setup.STRIPE_EVENTS), {"checkout.session.completed", "checkout.session.expired"})
        sdk = subprocess.check_output(["go", "doc", "github.com/stripe/stripe-go/v87.APIVersion"],
                                      cwd=ROOT / "src/server", text=True)
        self.assertIn('"' + setup.STRIPE_WEBHOOK_VERSION + '"', sdk)


if __name__ == "__main__":
    unittest.main()
