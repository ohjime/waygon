"""Google Cloud operator authentication, separate from the Firebase sender Waygon saves."""

import json
import os
import re
import select
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import parse_qsl, urlsplit

from service_config import ConfigError
from setup_display import SkipStep


def environment(profile=None):
    env = {**os.environ, "CLOUDSDK_CORE_DISABLE_FILE_LOGGING": "true",
           "CLOUDSDK_CORE_LOG_HTTP": "false", "CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK": "true",
           "CLOUDSDK_CORE_DISABLE_USAGE_REPORTING": "true", "CLOUDSDK_CORE_DISABLE_COLOR": "true"}
    if profile:
        env["CLOUDSDK_CONFIG"] = profile
    return env


def cloud(project, *args, profile=None):
    command = ["gcloud", *args, "--format=json", "--quiet"]
    if project:
        command.append("--project=" + project)
    try:
        result = subprocess.run(command, env=environment(profile), stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=180)
    except (OSError, subprocess.TimeoutExpired):
        raise ConfigError("Check the Google Cloud CLI installation and sign-in before retrying.") from None
    if result.returncode:
        raise ConfigError("Google Cloud could not complete the request. Check project permissions, billing and policies.")
    try:
        return json.loads(result.stdout or "null")
    except ValueError:
        raise ConfigError("Google Cloud returned an unreadable response. Check the project before retrying.") from None


def challenge(stream):
    """Read only an official sign-in URL and an optional public device challenge."""
    deadline = time.monotonic() + 45
    data = b""
    while len(data) < 65536:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([stream], [], [], remaining)[0]:
            break
        chunk = os.read(stream.fileno(), 4096)
        if not chunk:
            break
        data += chunk
        # Require the URL terminator. Otherwise a partial read can truncate the sign-in URL.
        url = re.search(rb"https://accounts\.google\.com/o/oauth2/(?:v2/)?auth\?[!-~]+(?=\s)", data)
        if url:
            link = url[0].decode("ascii")
            target = urlsplit(link)
            sensitive = {"code", "client_secret", "access_token", "refresh_token", "id_token", "token"}
            if target.fragment or any(key.lower() in sensitive for key, _ in parse_qsl(target.query)):
                break
            return link, None
        device = re.search(rb"https://(?:www|accounts)\.google\.com/device(?=\s)", data)
        code = re.search(rb"(?:user code|enter the code):?\s+([A-Z0-9]{4}-[A-Z0-9]{4})(?=\s)", data, re.I)
        if device and code:
            return device[0].decode("ascii"), code[1].decode("ascii")
    raise ConfigError("Google did not provide a sign-in link. Sign in separately and retry.")


def sign_in(ui, profile):
    ui.note("Use an approved operator account. Waygon never saves this login for the server.")
    ui.note("This run shares one login across Maps, push and rechecks. Restarting may require sign-in.")
    ui.note("Over SSH, open Google's link on a trusted device and enter the code here only.")
    ui.note("Google may request broad Cloud SDK access as you, across projects.")
    choices = [("n", "No · skip this service"), ("y", "Yes · use a link and a hidden code")]
    if (not any(os.environ.get(key) for key in ("SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"))
            and os.geteuid() != 0 and (sys.platform == "darwin" or os.environ.get("DISPLAY"))):
        choices.insert(1, ("b", "Open a browser on this computer · automatic return"))
    action = ui.choose("Sign in to Google? The temporary profile will be removed when setup ends.", choices)
    if action == "n":
        raise SkipStep("Google sign-in skipped")
    if action == "b":
        ui.note("Approve Google Cloud CLI in this computer's browser. Waiting for Google…")
        try:
            login = subprocess.run(["gcloud", "auth", "login", "--launch-browser"],
                                   env=environment(profile), stdin=subprocess.DEVNULL, capture_output=True, timeout=300)
            if not login.returncode:
                return
        except (OSError, subprocess.TimeoutExpired):
            pass
        ui.note("The browser did not complete sign-in.")
        ui.confirm("Try a Google sign-in link and hidden code instead?")
    ui.note("Requesting a Google sign-in link for this terminal")
    try:
        with subprocess.Popen(["gcloud", "auth", "login", "--no-launch-browser"],
                              env=environment(profile), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, start_new_session=True) as login:
            try:
                url, code = challenge(login.stdout)
                ui.note("Open Google's link on a trusted device. Keep the reply out of chat and shell commands.")
                ui.authorize(url, code)
                reply = None if code else ui.ask("Authorization code from Google", secret=True)
                if reply and not re.fullmatch(r"[!-~]{1,4096}", reply):
                    raise ConfigError("Check the Google authorization code and retry.")
                if reply:
                    ui.clear_authorization()
                ui.note("Waiting for Google to verify the sign-in")
                login.communicate((reply + "\n").encode() if reply else None, timeout=300)
                if login.returncode:
                    raise ConfigError("Google sign-in was not completed. Check your account and retry.")
            finally:
                if login.poll() is None:
                    login.kill()
                ui.clear_authorization()
    except (OSError, subprocess.TimeoutExpired):
        raise ConfigError("Google sign-in was interrupted. Check your connection and retry.") from None


class GoogleSession:
    """Reuse a temporary login across Maps and push. Never change an existing CLI profile."""

    def __init__(self):
        self.temporary = None

    def close(self):
        if self.temporary:
            self.temporary.cleanup()
            self.temporary = None

    def run(self, project, *args):
        profile = self.temporary.name if self.temporary else None
        return cloud(project, *args, profile=profile)

    def project(self, ui, provider):
        ui.note("Checking for the Google Cloud CLI")
        while not shutil.which("gcloud"):
            ui.note("Google Cloud CLI is missing. Install it separately or use existing credentials.")
            ui.resources(("Installation guide", "https://cloud.google.com/sdk/docs/install"))
            if ui.choose("Google Cloud CLI", (("s", "Skip this service"), ("r", "Check again"))) == "s":
                raise SkipStep("Google Cloud CLI unavailable")
        ui.resources(("Google Cloud", "https://console.cloud.google.com/"),
                     ("Firebase", "https://console.firebase.google.com/") if provider == "firebase" else
                     ("Billing", "https://console.cloud.google.com/billing"))
        ui.note("Checking which Google Cloud account is active")
        if not self.run(None, "auth", "list", "--filter=status:ACTIVE"):
            if not self.temporary:
                self.temporary = tempfile.TemporaryDirectory(prefix="waygon-google-")
            while True:
                try:
                    sign_in(ui, self.temporary.name)
                    if self.run(None, "auth", "list", "--filter=status:ACTIVE"):
                        break
                    ui.note("Google sign-in did not select an active account.")
                except SkipStep:
                    raise
                except ConfigError as error:
                    ui.note(str(error))
                if ui.choose("Google sign-in incomplete", (("s", "Skip this service"), ("r", "Try again"))) != "r":
                    raise SkipStep("Google sign-in incomplete")
        ui.note("Using the signed-in Google account for project access")
        if provider == "firebase":
            ui.note("Select the existing Firebase project used by the Driver app.")
        else:
            ui.note("Check that billing is linked to your Maps project. Setup never changes billing.")
        while True:
            project = ui.ask("Existing Google Cloud project ID").strip()
            if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project):
                ui.note("Enter the project ID shown in Google Cloud project settings.")
                continue
            ui.note("Verifying Google authentication and access to the selected project")
            try:
                info = self.run(project, "projects", "describe", project)
            except ConfigError:
                ui.note("Check the project ID and your access. Try again here or leave blank to skip.")
                continue
            if info.get("projectId") != project:
                raise ConfigError("Google returned a different project. Check the project ID.")
            return project
