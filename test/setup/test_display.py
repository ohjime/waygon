"""No real browser, Cloud account, network or credentials are used in these checks."""
from contextlib import closing
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
from service_config import ConfigError
from setup_display import SetupDisplay, SkipStep
import setup_google as google

try:
    from rich.console import Console
    from rich.spinner import Spinner
    from textual.widgets import Input, OptionList
    from setup_terminal import LiveDisplay, Question
except ImportError:
    LiveDisplay = None


class ScriptedDisplay(SetupDisplay):
    def __init__(self, *answers):
        super().__init__()
        self.answers = iter(answers)
        self.lines = []
        self.questions = []
        self.choices = []

    def line(self, message, style=""):
        self.lines.append(message)

    def _read(self, label, *, secret=False, choices=()):
        self.questions.append((label, secret))
        self.choices.append(dict(choices))
        return next(self.answers)


class Progress(unittest.TestCase):
    def test_completed_phases_drop_all_detail_and_failures_retain_four_actions(self):
        with ScriptedDisplay() as ui:
            ui.start("Google Maps")
            ui.resources(("Keys", "https://example.test/keys"))
            for i in range(7):
                ui.note(f"Checking {i}")
            self.assertEqual(list(ui.output), [f"Checking {i}" for i in range(3, 7)])
            ui.end()
            self.assertEqual(ui.lines[-1], "✓ Google Maps")
            self.assertFalse(ui.output)
            self.assertFalse(ui.links)
            ui.start("Stripe")
            for i in range(10):
                ui.note(f"Page {i}")
            ui.end("failed")
            self.assertEqual(list(ui.output), [f"Page {i}" for i in range(6, 10)])
            self.assertEqual(ui.lines[-1], "✗ Stripe")

    def test_non_confirmation_never_defaults_to_accept(self):
        ui = ScriptedDisplay("bad value", "")
        ui.start("SendGrid")
        with self.assertRaises(SkipStep):
            ui.confirm("Create a domain?")
        self.assertEqual(len(ui.questions), 2)

    def test_explanatory_choices_accept_full_yes_and_no_in_basic_terminals(self):
        ui = ScriptedDisplay("no", "YES")
        choices = (("n", "No or unsure · back"), ("y", "Yes, verified · create one key"))
        self.assertEqual(ui.choose("Verified?", choices), "n")
        self.assertEqual(ui.choose("Verified?", choices), "y")

    def test_challenges_only_accept_official_links_and_public_device_codes(self):
        for message, expected in [
            (b"Never display this line\nhttps://accounts.google.com/o/oauth2/v2/auth?state=example\n",
             ("https://accounts.google.com/o/oauth2/v2/auth?state=example", None)),
            (b"Visit https://www.google.com/device\nEnter the code: ABCD-1234\n",
             ("https://www.google.com/device", "ABCD-1234")),
            (b"https://accounts.google.com.invalid/o/oauth2/auth?state=bad\n", None),
            (b"https://accounts.google.com/o/oauth2/auth?access_token=private\n", None),
            (b"https://accounts.google.com/o/oauth2/auth?state=unfinished", None),
            (b"Bad input\nhttps://www.google.com/device\naccess_token: sensitive\n", None),
        ]:
            with tempfile.TemporaryFile() as stream:
                stream.write(message)
                stream.seek(0)
                if expected:
                    self.assertEqual(google.challenge(stream), expected)
                else:
                    with self.assertRaises(ConfigError):
                        google.challenge(stream)

    def test_missing_cli_can_be_skipped_without_installing_or_logging_in(self):
        ui = ScriptedDisplay("s")
        ui.start("Firebase")
        with patch.object(google.shutil, "which", return_value=None), \
                patch.object(google.subprocess, "Popen", side_effect=AssertionError("unexpected process")), \
                closing(google.GoogleSession()) as session, self.assertRaises(SkipStep):
            session.project(ui, "firebase")
        self.assertIn("https://cloud.google.com/sdk/docs/install", str(ui.links))
        self.assertFalse(session.temporary)

    def test_temporary_login_is_reused_and_only_its_own_profile_is_removed(self):
        ui = ScriptedDisplay("wrong", "example-project", "example-project")
        ui.start("Firebase")
        account = [{"status": "ACTIVE", "account": "hidden@example.test"}]
        project = {"projectId": "example-project"}
        with patch.object(google.shutil, "which", return_value="fake"), \
                patch.object(google, "cloud", side_effect=[[], account, project, account, project]) as cloud, \
                patch.object(google, "sign_in") as login, closing(google.GoogleSession()) as session:
            self.assertEqual(session.project(ui, "firebase"), "example-project")
            self.assertEqual(session.project(ui, "maps"), "example-project")
            login.assert_called_once()
            profile = Path(login.call_args.args[1])
            self.assertTrue(profile.is_dir())
            self.assertIsNone(cloud.call_args_list[0].kwargs["profile"])
            self.assertTrue(all(call.kwargs["profile"] == str(profile) for call in cloud.call_args_list[1:]))
        self.assertFalse(profile.exists())
        self.assertNotIn("hidden@example.test", str(ui.lines))
        self.assertIn("Verifying Google authentication", str(ui.lines))

    def test_sign_in_hides_browser_reply_and_discards_process_diagnostics(self):
        for reply in ("synthetic-response", ""):
            ui = ScriptedDisplay("y", reply)
            ui.start("Google")
            with patch.object(google.subprocess, "Popen") as popen, \
                    patch.object(google, "challenge", return_value=("https://accounts.google.com/", None)):
                login = popen.return_value.__enter__.return_value
                login.returncode = 0
                login.communicate.return_value = (b"do not display", None)
                if reply:
                    google.sign_in(ui, "/temporary/profile")
                    self.assertTrue(ui.questions[-1][1])
                    self.assertEqual(login.communicate.call_args.args[0], (reply + "\n").encode())
                    self.assertNotIn(reply, str(popen.call_args) + str(ui.lines))
                    self.assertEqual(popen.call_args.kwargs["env"]["CLOUDSDK_CONFIG"], "/temporary/profile")
                else:
                    login.poll.return_value = None
                    with self.assertRaises(SkipStep):
                        google.sign_in(ui, "/temporary/profile")
                    login.kill.assert_called_once()
                self.assertNotIn("do not display", str(ui.lines))
                self.assertIsNone(ui.authorization)

    def test_remote_sign_in_explains_access_without_opening_a_browser(self):
        ui = ScriptedDisplay("")
        ui.start("Google")
        with patch.dict(os.environ, {"SSH_CONNECTION": "remote", "DISPLAY": "synthetic"}), \
                patch.object(google.subprocess, "Popen", side_effect=AssertionError("unexpected sign-in")), \
                self.assertRaises(SkipStep):
            google.sign_in(ui, "/temporary/profile")
        self.assertNotIn("b", ui.choices[0])
        for text in ("broad Cloud SDK", "across projects", "one login", "code here only"):
            self.assertIn(text, str(ui.lines))

    def test_local_browser_is_explicit_and_a_failed_attempt_offers_code_without_leaking_output(self):
        for status in (0, 1):
            ui = ScriptedDisplay("b", "n")
            ui.start("Google")
            with patch.dict(os.environ, {}, clear=True), patch.object(sys, "platform", "darwin"), \
                    patch.object(os, "geteuid", return_value=501), patch.object(google.subprocess, "run") as run, \
                    patch.object(google.subprocess, "Popen", side_effect=AssertionError("unexpected login")):
                run.return_value.returncode = status
                run.return_value.stderr = b"private diagnostics"
                if status:
                    with self.assertRaises(SkipStep):
                        google.sign_in(ui, "/temporary/profile")
                    self.assertIn("hidden code instead", ui.questions[-1][0])
                else:
                    google.sign_in(ui, "/temporary/profile")
                    self.assertEqual(len(ui.questions), 1)
                self.assertEqual(run.call_args.args[0], ["gcloud", "auth", "login", "--launch-browser"])
                self.assertEqual(run.call_args.kwargs["env"]["CLOUDSDK_CONFIG"], "/temporary/profile")
                self.assertNotIn("private diagnostics", str(ui.lines))

    def test_project_access_error_can_be_corrected_without_another_login(self):
        ui = ScriptedDisplay("wrong-project", "example-project")
        ui.start("Firebase")
        replies = [[{"status": "ACTIVE"}], ConfigError("private diagnostic"), {"projectId": "example-project"}]
        with patch.object(google.shutil, "which", return_value="fake"), \
                patch.object(google, "cloud", side_effect=replies), patch.object(google, "sign_in") as sign_in, \
                closing(google.GoogleSession()) as session:
            self.assertEqual(session.project(ui, "firebase"), "example-project")
            sign_in.assert_not_called()
        self.assertNotIn("private diagnostic", str(ui.lines))

    def test_interrupted_login_can_retry_in_the_same_disposable_profile(self):
        ui = ScriptedDisplay("r", "example-project")
        ui.start("Firebase")
        replies = [[], [{"status": "ACTIVE"}], {"projectId": "example-project"}]
        with patch.object(google.shutil, "which", return_value="fake"), \
                patch.object(google, "cloud", side_effect=replies), \
                patch.object(google, "sign_in", side_effect=[ConfigError("Login incomplete"), None]) as login, \
                closing(google.GoogleSession()) as session:
            self.assertEqual(session.project(ui, "firebase"), "example-project")
            self.assertEqual(login.call_count, 2)
            self.assertEqual(login.call_args_list[0], login.call_args_list[1])
            profile = Path(login.call_args.args[1])
            self.assertTrue(profile.is_dir())
        self.assertFalse(profile.exists())

    def test_unreadable_google_response_does_not_print_provider_output(self):
        with patch.object(google.subprocess, "run") as run:
            run.return_value.returncode = 0
            run.return_value.stdout = b"private-diagnostic"
            with self.assertRaisesRegex(ConfigError, "unreadable") as caught:
                google.cloud("example-project", "services", "list")
        self.assertNotIn("private-diagnostic", str(caught.exception))


@unittest.skipUnless(LiveDisplay, "Requires Waygon's terminal packages")
class Terminal(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.log = io.StringIO()
        self.console = Console(file=self.log, width=80, force_terminal=True, color_system="standard", no_color=False)
        self.ui = LiveDisplay(self.console)
        self.ui.title = "Firebase"

    def test_rolling_lines_spinner_and_centered_authorization_panel(self):
        self.ui.output.extend(f"Action {n}" for n in range(9))
        self.ui.authorization = ("https://www.google.com/device", "ABCD-1234")
        self.ui.links.append(("Project", "https://console.firebase.google.com/"))
        view = self.ui.render()
        self.assertIsInstance(view.renderables[1], Spinner)
        with self.console.capture() as capture:
            self.console.print(view)
        raw = capture.get()
        self.assertIn("https://www.google.com/device", raw)
        self.assertIn("]8;", raw)
        self.assertIn("https://console.firebase.google.com/", raw)
        self.assertIn("AUTHORIZATION CODE", raw)
        self.assertIn("ABCD-1234", raw)
        self.assertEqual(raw.count("Action "), 4)
        self.assertNotIn("Action 4", raw)
        with self.ui:
            self.ui.end()
        self.assertIn("✓ Firebase", self.log.getvalue())
        self.assertNotIn("ABCD-1234", self.log.getvalue())
        self.assertIsNone(self.ui.authorization)

    def test_live_heading_replaces_the_counter_and_colors_only_the_completion_text(self):
        with self.ui, patch.object(self.ui, "update"):
            self.ui.start("Google Maps", progress="1/7")
            self.assertEqual(self.ui.render().renderables[0].plain, "OpenWagon Setup - 1/7")
            self.ui.end()
            self.ui.start("Firebase", progress="2/7")
            with self.console.capture() as capture:
                self.console.print(self.ui.render(waiting=True))
            frame = capture.get()
            self.assertIn("2/7", frame)
            self.assertNotIn("1/7", frame)
            self.assertIn("✓ Google Maps", frame)
            self.ui.end("skipped", "Skipped")
            self.ui.show_heading(self.ui.complete)
        self.assertEqual(self.ui.header.plain, "OpenWagon Setup - Complete!")
        self.assertIsNone(self.ui.header.get_style_at_offset(self.console, 0).color)
        self.assertEqual(self.ui.header.get_style_at_offset(self.console, -1).color.name, "green")
        self.assertEqual(self.log.getvalue().count("OpenWagon Setup"), 1)
        self.assertNotRegex(self.log.getvalue(), r"\d+/\d+")

    async def test_arrow_keys_skip_and_cancel(self):
        for keys, expected, code in [(["enter"], "s", 0), (["down", "enter"], "y", 0),
                                     (["p"], "p", 0), (["escape"], None, 0), (["ctrl+c"], None, 1)]:
            prompt = Question(self.ui.render(waiting=True), "Configure?",
                              choices=[("s", "Skip"), ("y", "Existing"), ("p", "Provision")])
            async with prompt.run_test(size=(55, 18)) as pilot:
                await pilot.press(*keys)
            self.assertEqual((prompt.return_value, prompt.return_code), (expected, code))

    async def test_secret_field_is_masked_and_never_copied(self):
        prompt = Question(self.ui.render(waiting=True), "Enter a key", secret=True)
        async with prompt.run_test(size=(60, 20)) as pilot:
            field = prompt.query_one(Input)
            self.assertTrue(field.password)
            await pilot.press("a", "b", "c")
            prompt.copy_to_clipboard(field.value)
            self.assertFalse(prompt.clipboard)
            self.assertNotIn("abc", field.render_line(0).text)
            await pilot.press("enter")
        self.assertEqual(prompt.return_value, "abc")

    async def test_small_terminals_keep_the_choices_visible(self):
        self.ui.show_heading("6/7")
        self.ui.output.extend(["Waiting for input"] * 4)
        self.ui.links.append(("Cloud", "https://console.cloud.google.com/"))
        prompt = Question(self.ui.render(waiting=True), "Configure Google Maps?",
                          choices=[("s", "Skip"), ("y", "Existing"), ("p", "Provision"), ("q", "Finish")])
        async with prompt.run_test(size=(50, 12)) as pilot:
            await pilot.pause()
            self.assertEqual(prompt.query_one("#heading").region.y, 0)
            self.assertEqual(prompt.query_one("#heading").content.plain, "OpenWagon Setup - 6/7")
            region = prompt.query_one(OptionList).region
            self.assertGreaterEqual(region.y, 0)
            self.assertLessEqual(region.bottom, 12)
            await pilot.press("escape")

    async def test_sender_warning_stays_with_the_choices_on_a_narrow_ssh_terminal(self):
        from setup_firebase import FirebaseSetup
        self.ui.show_heading("2/8")
        self.ui.history.extend([self.ui.header] * 3)
        email = "waygon-fcm@example-project.iam.gserviceaccount.com"
        key = {"name": "projects/example-project/serviceAccounts/123/keys/sample"}
        with patch.object(self.ui, "update"), patch.object(self.ui, "choose", return_value="s") as choose:
            flow = FirebaseSetup("example-project", self.ui, lambda *args: [key])
            with self.assertRaises(SkipStep):
                flow.existing(email, "other", {email: {}}, True)
        label, choices = choose.call_args.args
        self.assertIn("already has 1 user-managed key", label)
        prompt = Question(self.ui.render(waiting=True), label, choices=choices)
        async with prompt.run_test(size=(56, 17)) as pilot:
            await pilot.pause()
            self.assertGreaterEqual(prompt.query_one("#question").region.y, 1)
            self.assertLessEqual(prompt.query_one(OptionList).region.bottom, 17)
            await pilot.press("enter")
        self.assertEqual(prompt.return_value, "s")
