"""Offline integration setup tests. Every provider executable and secret is fictional."""
from contextlib import redirect_stderr, redirect_stdout
import copy
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import warnings

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "bin"))
import integrations as cli
from integration_setup import profile, providers, staging


EXAMPLE = ROOT / "docs/integrations.example.json"
APP_ID = "1:123456789:android:abcdef0123456789"
PRIVATE = "fictional-private-value-do-not-print"
WEB, ANDROID, CLIENT = ("sample-" + c * 32 for c in "xyz")
TWILIO = {"account": "AC" + "a" * 32, "key": "SK" + "b" * 32, "secret": PRIVATE, "from": "MG" + "c" * 32}


def fake_identity(cfg):
    return {
        "type": "service_account", "project_id": cfg["project"], "client_email": profile.account(cfg),
        "token_uri": "https://oauth2.googleapis.com/token", "private_key_id": "f" * 40,
        "private_key": "-----BEGIN PRIVATE KEY-----\nRklDVElPTkFM\n-----END PRIVATE KEY-----\n",
    }


def fake_client(cfg):
    return {
        "project_info": {"project_id": cfg["project"], "project_number": "123456789"},
        "client": [{"client_info": {"android_client_info": {"package_name": cfg["package"]},
                                    "mobilesdk_app_id": APP_ID}, "api_key": [{"current_key": CLIENT}]}],
    }


class Setup(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.inputs = self.root / "private"
        self.inputs.mkdir(mode=0o700)
        self.out = self.root / "candidate"
        self.config = profile.load(EXAMPLE)
        self.proposal = self.root / "requested.json"
        self.proposal.write_text(json.dumps(self.config))
        self.console = io.StringIO()
        self.spawn = self.enterContext(patch.object(providers.subprocess, "run"))
        self.spawn.side_effect = AssertionError("unexpected provider invocation")
        self.which = self.enterContext(patch.object(providers.shutil, "which", side_effect=lambda n: "/mock/" + n))
        self.prompt = self.enterContext(patch("builtins.input", return_value=""))
        self.enterContext(patch.object(sys.stdin, "isatty", return_value=True))
        self.enterContext(patch.object(self.console, "isatty", return_value=True))
        self.stage = ("--step", "stage", "--inputs", self.inputs, "--out", self.out)

    def tearDown(self):
        visible = self.console.getvalue() + repr([c.args for c in self.spawn.call_args_list])
        for secret in [PRIVATE, WEB, ANDROID, CLIENT, "RklDVElPTkFM", *TWILIO.values()]:
            self.assertNotIn(secret, visible)

    def invoke(self, *opts, change=False):
        args = (["change", self.proposal, "--current", EXAMPLE] if change else ["fresh", self.proposal])
        with redirect_stdout(self.console), redirect_stderr(self.console):
            cli.main([str(a) for a in [*args, *opts]])
        return self.console.getvalue()

    def accept(self, step, *names):
        items = json.loads(self.proposal.read_text())
        self.prompt.return_value = step + " " + ", ".join(
            f"{n}@{items[n].get('project', items[n].get('profile'))}" for n in (names or items))

    def inputs_for_all(self):
        for name, data in {
            "maps-browser.key": WEB, "maps-android.key": ANDROID,
            "messaging.json": json.dumps(fake_identity(self.config["messaging"])),
            "storage.json": json.dumps(fake_identity(self.config["storage"])),
            "google-services.json": json.dumps(fake_client(self.config["messaging"])),
            "twilio.json": json.dumps(TWILIO),
        }.items():
            staging.write_new(self.inputs / name, data.encode())

    def responses(self, *values):
        replies = iter(values)

        def fake(argv, **opts):
            self.assertEqual(opts["stdin"], subprocess.DEVNULL)
            self.assertEqual(opts["stderr"], subprocess.DEVNULL)
            self.assertEqual(opts["stdout"], subprocess.PIPE)
            self.assertFalse(opts.get("shell"))
            self.assertLessEqual(opts["timeout"], 120)
            self.assertEqual(stat.S_IMODE(Path(opts["cwd"]).stat().st_mode), 0o700)
            self.assertFalse(any(k.startswith("TWILIO_") for k in opts["env"]))
            self.assertNotIn("FIREBASE_TOKEN", opts["env"])
            self.assertNotIn("GOOGLE_APPLICATION_CREDENTIALS", opts["env"])
            value = next(replies)
            if callable(value):
                value = value(argv, opts)
            return subprocess.CompletedProcess(argv, 0, json.dumps(value).encode())
        self.spawn.side_effect = fake

    def test_preview_is_offline_including_individual_mutations(self):
        with patch.object(staging, "read_private", side_effect=AssertionError):
            self.assertIn("Preview only", self.invoke())
            self.invoke(*self.stage, "--fetch-clients")
            for name, steps in providers.STEPS.items():
                for step in steps:
                    extra = ("--inputs", self.inputs) if step == "issue-key" else ()
                    self.invoke("--step", step, "--only", name, *extra)
        self.spawn.assert_not_called()
        self.which.assert_not_called()
        self.prompt.assert_not_called()
        self.assertEqual(list(self.inputs.iterdir()), [])
        self.assertFalse(self.out.exists())

    def test_change_requires_current_and_shows_risks(self):
        with self.assertRaises(profile.Problem):
            cli.main(["change", str(EXAMPLE)])
        with self.assertRaises(profile.Problem):
            self.invoke("--current", EXAMPLE)
        changed = copy.deepcopy(self.config)
        changed["messaging"]["project"] = "another-fleet"
        changed["storage"]["bucket"] = "another-private-bucket"
        self.proposal.write_text(json.dumps(changed))
        text = self.invoke(change=True)
        self.assertIn("fictional-mobile-123 -> another-fleet", text)
        self.assertIn("Historical project backfill", text)
        self.assertIn("not copied", text)

    def test_untrusted_profile_rejected_without_echo(self):
        for invalid in [
            {"unsupported": {}}, {"twilio": dict(self.config["twilio"], secret=PRIVATE)},
            {"twilio": dict(self.config["twilio"], profile=TWILIO["account"])},
            {"storage": dict(self.config["storage"], bucket="other/../../bucket")},
            {"storage": dict(self.config["storage"], identity="firebase-adminsdk-abcd")},
            {"storage": dict(self.config["storage"], project="--project=victim")},
            {"messaging": dict(self.config["messaging"], role="roles/owner")},
            {"maps-android": dict(self.config["maps-android"], sha1="bad")},
            *[{"maps-browser": dict(self.config["maps-browser"], origin=origin)}
              for origin in ("*", "http://a.test", "https://*.test", "https://a.test;cmd", "https://a.test:65536")],
        ]:
            self.proposal.write_text(json.dumps(invalid))
            with self.assertRaises(profile.Problem) as err:
                self.invoke()
            self.assertNotIn(PRIVATE, str(err.exception))
        self.proposal.write_text('{"twilio":{},"twilio":{}}')
        with self.assertRaises(profile.Problem):
            self.invoke()
        with self.assertRaises(SystemExit):
            self.invoke("--secret", PRIVATE)

    def test_patch_checked_against_untouched_integrations(self):
        for field, value in [
            ("storage", dict(self.config["storage"], project=self.config["messaging"]["project"],
                             identity=self.config["messaging"]["identity"])),
            ("maps-android", dict(self.config["maps-android"], package="net.another.driver")),
            ("maps-browser", dict(self.config["maps-browser"], project=self.config["maps-android"]["project"],
                                  key_id=self.config["maps-android"]["key_id"])),
        ]:
            self.proposal.write_text(json.dumps({field: value}))
            with self.assertRaises(profile.Problem):
                self.invoke(change=True)

    def test_mutations_require_interactive_explicit_choice(self):
        for args in (self.stage, ("--only", "twilio", "--step", "create-service"),
                     ("--only", "storage", "--step", "issue-key", "--inputs", self.inputs)):
            with self.assertRaisesRegex(profile.Problem, "Cancelled"):
                self.invoke(*args, "--run")
        with patch.object(sys.stdin, "isatty", return_value=False), self.assertRaisesRegex(profile.Problem, "interactively"):
            self.invoke(*self.stage, "--run")
        with self.assertRaises(profile.Problem):
            self.invoke("--step", "create-role", "--run")
        self.spawn.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_cancel_every_write_before_provider_preflight_or_secret_access(self):
        requests = [(*self.stage, "--fetch-clients")]
        for name, steps in providers.STEPS.items():
            for step in steps:
                extra = ("--inputs", self.inputs) if step == "issue-key" else ()
                requests.append(("--only", name, "--step", step, *extra))
        for name in (*profile.MAPS, "twilio"):
            requests.append(("--only", name, "--step", "enter", "--inputs", self.inputs))
        with patch.object(cli.getpass, "getpass", side_effect=AssertionError), \
                patch.object(staging, "read_private", side_effect=AssertionError):
            for args in requests:
                with self.subTest(args=args), self.assertRaisesRegex(profile.Problem, "Cancelled"):
                    self.invoke(*args, "--run")
            with self.assertRaisesRegex(profile.Problem, "Cancelled"):
                self.invoke(*self.stage, "--fetch-clients", "--run", change=True)
        self.which.assert_not_called()
        self.spawn.assert_not_called()
        self.assertEqual(list(self.inputs.iterdir()), [])
        self.assertFalse(self.out.exists())

    def test_inspection_only_reads_metadata_across_every_integration(self):
        web, phone = (self.config[k] for k in profile.MAPS)
        def apis(name):
            return [{"config": {"name": api}} for api in providers.APIS[name]]
        self.responses(
            apis("maps-browser"),
            {"restrictions": {"apiTargets": [{"service": api} for api in providers.APIS["maps-browser"]],
                              "browserKeyRestrictions": {"allowedReferrers": [web["origin"] + "/*"]}}},
            apis("maps-android"),
            {"restrictions": {"apiTargets": [{"service": "maps-android-backend.googleapis.com"}],
                              "androidKeyRestrictions": {"allowedApplications": [
                                  {"packageName": phone["package"], "sha1Fingerprint": phone["sha1"]}]}}},
            apis("messaging"), *self.iam_checks("messaging", bound=True),
            {"result": [{"appId": APP_ID, "packageName": phone["package"]}]},
            apis("storage"), *self.iam_checks("storage", bound=True),
            [{"friendlyName": self.config["twilio"]["service_name"]}],
        )
        before = list(self.root.rglob("*"))
        with patch.object(staging, "read_private", side_effect=AssertionError), \
                patch.object(staging, "write_new", side_effect=AssertionError):
            self.invoke("--step", "inspect", "--run", change=True)
        self.prompt.assert_not_called()
        self.assertEqual(before, list(self.root.rglob("*")))
        verbs = []
        for invocation in self.spawn.call_args_list:
            cmd = invocation.args[0]
            verbs.append(next(arg for arg in cmd[1:] if arg in ("list", "describe", "get-iam-policy")
                              or arg.endswith(":list")))
        self.assertEqual(verbs, ["list", "describe", "list", "describe", "list", "describe", "describe",
                                 "get-iam-policy", "apps:list", "list", "describe", "describe",
                                 "get-iam-policy", "describe", "describe", "get-iam-policy",
                                 "api:messaging:v1:services:list"])

    def test_inspection_rejects_unexpected_provider_operations(self):
        for cmd in [("gcloud", "services", "enable"), ("firebase", "apps:sdkconfig"),
                    ("gcloud", "services", "api-keys", "get-key-string"),
                    ("twilio", "api:messaging:v1:services:create")]:
            with self.assertRaisesRegex(profile.Problem, "metadata reads only"):
                providers.run("twilio", self.config["twilio"], "inspect", [providers.Call(cmd)])
        self.spawn.assert_not_called()

    def test_storage_prefix_agrees_with_runtime_and_operator_guide(self):
        runtime = (ROOT / "src/server/src/features/connectors/images.go").read_text()
        prefix = re.search(r'func objectName\(hash string\) string\s*\{\s*return "([^"]+)" \+ hash', runtime)[1]
        self.assertEqual(prefix, "dispatch/images/v1/")
        self.assertEqual(providers.PREFIX, prefix)
        guide = (ROOT / "docs/integrations.md").read_text()
        self.assertIn(f"prefix is fixed at `{prefix}`", guide)
        self.assertIn(providers.object_condition("BUCKET"), guide)
        self.proposal.write_text(json.dumps({"storage": dict(self.config["storage"], prefix="elsewhere/")}))
        with self.assertRaises(profile.Problem):
            self.invoke()

    def test_stage_and_validate_are_local_private_and_inactive(self):
        self.inputs_for_all()
        self.invoke("--step", "validate", "--inputs", self.inputs, "--run")
        self.assertFalse(self.out.exists())
        self.accept("stage")
        self.invoke(*self.stage, "--run")
        self.spawn.assert_not_called()
        for item in self.out.rglob("*"):
            self.assertEqual(stat.S_IMODE(item.stat().st_mode), 0o700 if item.is_dir() else 0o600)
        self.assertFalse(list(self.out.rglob("activation.json")))
        self.assertTrue((self.out / "COMPLETE").is_file())
        def parsed(name):
            return json.loads((self.out / name).read_bytes())
        self.assertEqual(parsed("selectors/firebase-routing.json"),
                         {"projectId": self.config["messaging"]["project"], "enabled": False})
        self.assertEqual(parsed("selectors/storage-routing.json")["bucket"], self.config["storage"]["bucket"])
        self.assertEqual(parsed("server/twilio.json"), TWILIO)
        self.assertEqual(parsed("server/maps-openwagon.json"), {"browserKey": WEB})
        self.assertEqual(parsed("server/images-openwagon.json"), fake_identity(self.config["storage"]))
        self.assertEqual(parsed("server/firebase-openwagon.json"), fake_identity(self.config["messaging"]))
        self.assertEqual(parsed("build/firebase/openwagon/google-services.json"), fake_client(self.config["messaging"]))
        self.assertEqual((self.out / "build/android/maps-openwagon.key").read_text().strip(), ANDROID)
        with self.assertRaises(profile.Problem):
            self.invoke(*self.stage, "--run")

    def test_rotating_one_private_input_leaves_others_alone(self):
        self.inputs_for_all()
        before = EXAMPLE.read_bytes()
        self.accept("stage", "twilio")
        self.invoke(*self.stage, "--only", "twilio", "--run", change=True)
        self.assertEqual({f.name for f in self.out.rglob("*") if f.is_file()}, {"twilio.json", "COMPLETE"})
        self.assertEqual(EXAMPLE.read_bytes(), before)

    def test_reject_invalid_credentials_before_any_publication(self):
        self.inputs_for_all()
        self.accept("stage")
        for filename, value in [
            ("messaging.json", fake_identity(self.config["storage"])),
            ("storage.json", dict(fake_identity(self.config["storage"]), token_uri="https://evil.example/")),
            ("google-services.json", fake_client(dict(self.config["messaging"], project="different-project"))),
            ("google-services.json", fake_client(dict(self.config["messaging"], package="org.example.wrong"))),
            ("google-services.json", dict(fake_client(self.config["messaging"]), private_key=PRIVATE)),
            ("google-services.json", dict(fake_client(self.config["messaging"]),
                                          extra=[fake_identity(self.config["storage"])])),
            ("twilio.json", dict(TWILIO, key=TWILIO["account"])),
            ("twilio.json", dict(TWILIO, **{"from": "+12025550123"})),
            ("maps-browser.key", ANDROID), ("maps-android.key", CLIENT),
        ]:
            f = self.inputs / filename
            before = f.read_bytes()
            f.write_text(value if isinstance(value, str) else json.dumps(value))
            with self.assertRaises(profile.Problem):
                self.invoke(*self.stage, "--run")
            self.assertFalse(self.out.exists())
            f.write_bytes(before)

    def test_permissions_links_and_destination_collision(self):
        self.inputs_for_all()
        self.accept("stage")
        f = self.inputs / "maps-browser.key"
        for target, public, private in [(f, 0o644, 0o600), (self.inputs, 0o750, 0o700)]:
            target.chmod(public)
            with self.assertRaises(profile.Problem):
                self.invoke(*self.stage, "--run")
            target.chmod(private)
        f.rename(self.root / "other")
        f.symlink_to(self.root / "other")
        with self.assertRaises(OSError):
            self.invoke(*self.stage, "--run")
        f.unlink()
        os.link(self.root / "other", f)
        with self.assertRaises(profile.Problem):
            self.invoke(*self.stage, "--run")
        self.out.symlink_to(self.root / "absent")
        with self.assertRaises(profile.Problem):
            self.invoke(*self.stage, "--run")
        with self.assertRaises(profile.Problem):
            staging.private_dir(ROOT)
        with self.assertRaises(FileExistsError):
            staging.write_new(self.root / "other", b"overwrite")
        self.assertEqual((self.root / "other").read_text(), WEB)

    def test_hidden_entry_never_falls_back_to_echo_or_overwrites(self):
        self.accept("enter", "twilio")
        args = ("--only", "twilio", "--step", "enter", "--inputs", self.inputs, "--run")
        def unsafe(prompt):
            warnings.warn("unsafe", cli.getpass.GetPassWarning)
        with patch.object(cli.getpass, "getpass", side_effect=unsafe), self.assertRaises(profile.Problem):
            self.invoke(*args)
        with patch.object(cli.getpass, "getpass", side_effect=TWILIO.values()):
            self.invoke(*args)
        self.assertEqual(json.loads((self.inputs / "twilio.json").read_text()), TWILIO)
        with self.assertRaisesRegex(profile.Problem, "Destination exists"):
            self.invoke(*args)

    def test_number_sender_requires_e164_and_cannot_create_service(self):
        cfg = {"profile": "fictional", "sender": "number"}
        self.proposal.write_text(json.dumps({"twilio": cfg}))
        with self.assertRaises(profile.Problem):
            self.invoke("--step", "create-service")
        raw = json.dumps(dict(TWILIO, **{"from": "+12025550123"})).encode()
        self.assertEqual(json.loads(staging.twilio(raw, cfg))["from"], "+12025550123")
        with self.assertRaises(profile.Problem):
            staging.twilio(raw.replace(b"+1", b"00"), cfg)

    def run_for(self, name, step, *rest):
        self.accept(step, name)
        return self.invoke("--only", name, "--step", step, "--run", *rest)

    def iam_checks(self, name, bound=False):
        cfg = self.config[name]
        grant = {"role": f"projects/{cfg['project']}/roles/{cfg['role']}",
                 "members": ["serviceAccount:" + profile.account(cfg)]}
        results = [{"email": profile.account(cfg)},
                   {"name": f"projects/{cfg['project']}/roles/{cfg['role']}",
                    "includedPermissions": list(providers.PERMISSIONS[name])},
                   {"bindings": [grant] if bound and name == "messaging" else []}]
        if name == "storage":
            grant["condition"] = {"expression": providers.object_condition(cfg["bucket"])}
            results += [
                {"projectId": cfg["project"], "projectNumber": "123"},
                {"name": cfg["bucket"], "location": "US-EAST1", "projectNumber": "123",
                 "iamConfiguration": {"uniformBucketLevelAccess": {"enabled": True},
                                      "publicAccessPrevention": "enforced"}},
                {"bindings": [grant] if bound else []},
            ]
        return results

    def test_one_create_per_approval_with_explicit_project_and_api_scope(self):
        self.responses(*([{}] * 25))
        for name in providers.APIS:
            project = self.config[name]["project"]
            self.run_for(name, "create-project")
            self.assertEqual(self.spawn.call_args.args[0][1:4], ["projects", "create", project])
            self.run_for(name, "enable-apis")
            cmd = self.spawn.call_args.args[0]
            self.assertIn("--project=" + project, cmd)
            self.assertEqual({v for v in cmd if v.endswith(".googleapis.com")},
                             set(providers.APIS[name]) | ({"apikeys.googleapis.com"} if name in profile.MAPS else set()))
            if name in profile.IDENTITIES:
                self.run_for(name, "create-identity")
                self.assertIn(self.config[name]["identity"], self.spawn.call_args.args[0])
                self.run_for(name, "create-role")
                permissions = ("cloudmessaging.messages.create" if name == "messaging" else
                               "storage.objects.create,storage.objects.get")
                self.assertIn("--permissions=" + permissions, self.spawn.call_args.args[0])
        self.run_for("messaging", "add-firebase")
        self.assertIn("projects:addfirebase", self.spawn.call_args.args[0])
        self.run_for("storage", "create-bucket")
        cmd = self.spawn.call_args.args[0]
        self.assertIn("--uniform-bucket-level-access", cmd)
        self.assertIn("--public-access-prevention", cmd)
        self.assertIn("--location=us-east1", cmd)
        self.assertEqual(self.spawn.call_count, 14)

    def test_maps_keys_restricted_at_creation(self):
        self.responses({}, {})
        for name in profile.MAPS:
            self.run_for(name, "create-key")
            cmd = self.spawn.call_args.args[0]
            self.assertIn("--project=" + self.config[name]["project"], cmd)
            self.assertIn("--key-id=" + self.config[name]["key_id"], cmd)
            self.assertEqual([v for v in cmd if v.startswith("--api-target")],
                             ["--api-target=service=" + api for api in providers.APIS[name]])
            if name == "maps-browser":
                self.assertIn("--allowed-referrers=https://dispatch.example.org/*", cmd)
            else:
                self.assertIn("--allowed-application=sha1_fingerprint=" + self.config[name]["sha1"]
                              + ",package_name=org.example.driver", cmd)

    def test_fetch_rejects_unrestricted_maps_before_reading_key(self):
        web = {"apiTargets": [{"service": x} for x in providers.APIS["maps-browser"]],
               "browserKeyRestrictions": {"allowedReferrers": ["https://dispatch.example.org/*"]}}
        for invalid in [{}, dict(web, apiTargets=[]), dict(web, ipRestrictions={}),
                        dict(web, browserKeyRestrictions={"allowedReferrers": ["*"]})]:
            self.responses({"restrictions": invalid})
            with self.assertRaises(profile.Problem):
                self.run_for("maps-browser", "stage", "--out", self.out, "--fetch-clients")
            self.assertFalse(self.out.exists())
            self.assertNotIn("get-key-string", self.spawn.call_args.args[0])
        self.responses({"restrictions": web}, {"keyString": WEB})
        self.run_for("maps-browser", "stage", "--out", self.out, "--fetch-clients")
        self.assertIn("get-key-string", self.spawn.call_args.args[0])
        self.assertEqual(json.loads((self.out / "server/maps-openwagon.json").read_bytes()), {"browserKey": WEB})

    def test_android_restrictions_require_exact_certificate_package_pair(self):
        cfg = self.config["maps-android"]
        app = {"packageName": cfg["package"], "sha1Fingerprint": cfg["sha1"]}
        for applications in [[dict(app, packageName="org.other")], [dict(app, sha1Fingerprint="A" * 40)],
                             [app, app], [app]]:
            self.responses([{"config": {"name": "maps-android-backend.googleapis.com"}}], {"restrictions": {
                "apiTargets": [{"service": "maps-android-backend.googleapis.com"}],
                "androidKeyRestrictions": {"allowedApplications": applications}}})
            if applications == [app]:
                self.run_for("maps-android", "inspect")
            else:
                with self.assertRaises(profile.Problem):
                    self.run_for("maps-android", "inspect")

    def test_register_and_fetch_only_matching_android_client(self):
        cfg = self.config["messaging"]
        app = {"packageName": cfg["package"], "appId": APP_ID}
        self.responses({"result": []}, {})
        self.run_for("messaging", "create-app")
        cmd = self.spawn.call_args.args[0]
        self.assertIn("apps:create", cmd)
        self.assertIn("--project=" + cfg["project"], cmd)
        self.assertIn("--non-interactive", cmd)
        self.assertEqual(cmd[cmd.index("--package-name") + 1], cfg["package"])
        self.responses({"result": [app]})
        with self.assertRaises(profile.Problem):
            self.run_for("messaging", "create-app")
        self.inputs_for_all()
        for apps in [[], [app, app], [dict(app, appId="--malicious")]]:
            self.responses({"result": apps})
            with self.assertRaises(profile.Problem):
                self.run_for("messaging", "stage", "--inputs", self.inputs, "--out", self.out, "--fetch-clients")
        self.responses({"result": [app]}, {"result": {"fileContents": json.dumps(fake_client(cfg))}})
        self.run_for("messaging", "stage", "--inputs", self.inputs, "--out", self.out, "--fetch-clients")
        self.assertEqual(self.spawn.call_args.args[0][1:4], ["apps:sdkconfig", "ANDROID", APP_ID])
        self.assertEqual(json.loads((self.out / "build/firebase/openwagon/google-services.json").read_bytes()),
                         fake_client(cfg))

    def test_least_privilege_conditional_grant_and_project_ownership(self):
        for name in profile.IDENTITIES:
            cfg = self.config[name]
            self.responses(*self.iam_checks(name), {})
            self.run_for(name, "bind-role")
            cmd = self.spawn.call_args.args[0]
            self.assertIn("--member=serviceAccount:" + profile.account(cfg), cmd)
            self.assertIn(f"--role=projects/{cfg['project']}/roles/{cfg['role']}", cmd)
            if name == "storage":
                self.assertIn("gs://" + cfg["bucket"], cmd)
                self.assertIn("--condition=title=PrivateImageObjects,expression=resource.name.startsWith("
                              "'projects/_/buckets/fictional-private-images-123/objects/dispatch/images/v1/')", cmd)
            else:
                self.assertEqual(cmd[1:4], ["projects", "add-iam-policy-binding", cfg["project"]])

    def test_no_binding_with_wrong_principal_role_or_bucket_protections(self):
        for bad in ("principal", "disabled", "role", "project", "uniform", "public", "region"):
            values = self.iam_checks("storage")
            if bad == "principal":
                values[0]["email"] = "other@example.org"
            if bad == "disabled":
                values[0]["disabled"] = True
            if bad == "role":
                values[1]["includedPermissions"].append("storage.objects.delete")
            if bad == "project":
                values[4]["projectNumber"] = 456
            if bad == "uniform":
                values[4]["iamConfiguration"]["uniformBucketLevelAccess"]["enabled"] = False
            if bad == "public":
                values[4]["iamConfiguration"]["publicAccessPrevention"] = "inherited"
            if bad == "region":
                values[4]["location"] = "other"
            self.responses(*values)
            with self.assertRaises(profile.Problem):
                self.run_for("storage", "bind-role")
        self.assertFalse(any("add-iam-policy-binding" in call.args[0] for call in self.spawn.call_args_list))

    def test_issue_key_only_as_separate_operation_without_replacement(self):
        cfg = self.config["messaging"]
        def issue(argv, opts):
            self.assertIn("--iam-account=" + profile.account(cfg), argv)
            (Path(opts["cwd"]) / "credential.json").write_text(json.dumps(fake_identity(cfg)))
        self.responses(*self.iam_checks("messaging", bound=True), issue)
        self.run_for("messaging", "issue-key", "--inputs", self.inputs)
        self.assertEqual(json.loads(staging.read_private(self.inputs / "messaging.json")), fake_identity(cfg))
        self.assertFalse(Path(self.spawn.call_args.kwargs["cwd"]).exists())
        with self.assertRaises(profile.Problem):
            self.run_for("messaging", "issue-key", "--inputs", self.inputs)
        self.assertEqual(self.spawn.call_count, 4)

    def test_no_credential_with_missing_excess_or_unconditional_grants(self):
        for bad in ("project-wide", "missing", "unconditional", "other-prefix"):
            values = self.iam_checks("storage", bound=True)
            grant = values[-1]["bindings"][0]
            if bad == "project-wide":
                values[2]["bindings"].append({"members": grant["members"], "role": "roles/storage.admin"})
            if bad == "missing":
                values[-1]["bindings"].clear()
            if bad == "unconditional":
                del grant["condition"]
            if bad == "other-prefix":
                grant["condition"]["expression"] = "true"
            self.responses(*values)
            with self.assertRaises(profile.Problem):
                self.run_for("storage", "issue-key", "--inputs", self.inputs)
        self.assertFalse(any("keys" in c.args[0] for c in self.spawn.call_args_list))

    def test_existing_cloud_metadata_and_missing_api(self):
        services = [{"config": {"name": api}} for api in providers.APIS["storage"]]
        self.responses(services, *self.iam_checks("storage", bound=True))
        self.run_for("storage", "inspect")
        self.responses(services[1:])
        with self.assertRaises(profile.Problem):
            self.run_for("storage", "inspect")
        self.responses(*self.iam_checks("storage", bound=True))
        with self.assertRaises(profile.Problem):
            self.run_for("storage", "bind-role")

    def test_twilio_checks_named_profile_and_never_sends(self):
        name = self.config["twilio"]["service_name"]
        self.responses([{"friendly_name": name}])
        with self.assertRaises(profile.Problem):
            self.run_for("twilio", "create-service")
        self.responses([], {})
        with patch.dict(os.environ, {"TWILIO_ACCOUNT_SID": TWILIO["account"], "TWILIO_AUTH_TOKEN": PRIVATE,
                                     "FIREBASE_TOKEN": PRIVATE, "GOOGLE_APPLICATION_CREDENTIALS": PRIVATE}):
            self.run_for("twilio", "create-service")
        cmd = self.spawn.call_args.args[0]
        self.assertEqual(cmd[1:4], ["api:messaging:v1:services:create", "--friendly-name", name])
        for call in self.spawn.call_args_list:
            argv = call.args[0]
            self.assertEqual(argv[argv.index("-p") + 1], "fictional-fleet")
            self.assertIn(argv[1], ["api:messaging:v1:services:create", "api:messaging:v1:services:list"])

    def test_inspect_twilio_matches_private_account_and_sender_in_memory(self):
        self.inputs_for_all()
        record = {"friendlyName": self.config["twilio"]["service_name"],
                  "accountSid": TWILIO["account"], "sid": TWILIO["from"]}
        self.responses([record], [dict(record, accountSid="different")], [dict(record, sid="wrong")])
        self.run_for("twilio", "inspect", "--inputs", self.inputs)
        for _ in range(2):
            with self.assertRaises(profile.Problem):
                self.run_for("twilio", "inspect", "--inputs", self.inputs)
        self.proposal.write_text(json.dumps({"twilio": {"profile": "fictional", "sender": "number"}}))
        number = "+12025550123"
        (self.inputs / "twilio.json").write_text(json.dumps(dict(TWILIO, **{"from": number})))
        self.responses([{"account_sid": TWILIO["account"], "phone_number": number, "capabilities": {"sms": True}}])
        self.run_for("twilio", "inspect", "--inputs", self.inputs)
        self.assertNotIn(number, self.console.getvalue() + repr(self.spawn.call_args.args[0]))

    def test_missing_cli_timeout_and_provider_output_are_redacted(self):
        self.which.side_effect = None
        self.which.return_value = None
        with self.assertRaisesRegex(profile.Problem, "manual setup"):
            self.run_for("twilio", "inspect")
        self.spawn.assert_not_called()
        self.which.return_value = "/mock/twilio"
        for failure in (subprocess.CalledProcessError(1, PRIVATE, stderr=PRIVATE),
                        subprocess.TimeoutExpired(PRIVATE, 120), OSError(PRIVATE)):
            self.spawn.side_effect = failure
            with self.assertRaises(profile.Problem) as error:
                self.run_for("twilio", "inspect")
            self.assertNotIn(PRIVATE, str(error.exception))
        self.responses({"error": PRIVATE})
        with self.assertRaises(profile.Problem):
            self.run_for("twilio", "inspect")


if __name__ == "__main__":
    unittest.main()
