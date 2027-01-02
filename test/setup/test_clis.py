"""Exercise the CLI phase with an in-memory archive and synthetic executables only."""
from contextlib import ExitStack, redirect_stdout
import hashlib
import io
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
import config_paths
import setup_clis as clis
from service_config import ConfigError
from setup_display import SetupDisplay


class Response(io.BytesIO):
    status = 200

    def geturl(self):
        return "https://dl.google.com/archive.tar.gz"


def sdk_archive(*, broken=False, escape=False):
    buf = io.BytesIO()
    with tarfile.open(mode="w:gz", fileobj=buf) as package:
        member = tarfile.TarInfo("../escape" if escape else "google-cloud-sdk/bin/gcloud")
        script = b'#!/bin/sh\necho hidden-diagnostic >&2\ntest "$1" = "--version" && test -d "$CLOUDSDK_CONFIG"\n'
        if broken:
            script += b"exit 1\n"
        member.size = len(script)
        member.mode = 0o755
        package.addfile(member, io.BytesIO(script))
    return buf.getvalue()


class CliStep(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        self.bin = self.root / "commands"
        self.bin.mkdir()
        self.env = self.root / "env"
        self.env.mkdir()
        self.tools = self.env / "tools"
        self.sdk = self.tools / "google-cloud-sdk"
        self.openssl = self.bin / "openssl"
        self.openssl.write_text('#!/bin/sh\ntest "$1" = version\n')
        self.openssl.chmod(0o700)
        self.stack.enter_context(patch.dict(os.environ, {"PATH": str(self.bin), "HOME": str(self.root)}, clear=True))
        self.stack.enter_context(patch.object(clis, "ROOT", self.root))
        self.stack.enter_context(patch.object(clis.sys, "platform", "linux"))
        self.stack.enter_context(patch.object(os, "uname", return_value=SimpleNamespace(machine="x86_64")))
        self.open = self.stack.enter_context(patch.object(clis, "urlopen", side_effect=AssertionError("unexpected download")))
        self.log = self.stack.enter_context(redirect_stdout(io.StringIO()))
        self.ui = SetupDisplay()

    def archive(self, body):
        self.stack.enter_context(patch.dict(clis.ARCHIVES, {"linux-x86_64": hashlib.sha256(body).hexdigest()}))
        self.open.side_effect = None
        self.open.return_value = Response(body)

    def test_install_and_reuse_without_global_path_or_profile_changes(self):
        self.archive(sdk_archive())
        for selected in (None, "maps", "push", "google"):
            with clis.check_clis(self.ui, selected, provision=True):
                self.assertEqual(shutil.which("gcloud"), str(self.sdk / "bin/gcloud"))
                self.assertEqual(os.environ["HOME"], str(self.root))
            self.assertEqual(os.environ["PATH"], str(self.bin))
            self.assertNotIn("CLOUDSDK_CONFIG", os.environ)
            self.assertEqual(list(self.tools.iterdir()), [self.sdk])
            self.assertEqual(self.tools.stat().st_mode & 0o777, 0o700)
        self.open.assert_called_once_with(f"{clis.DOWNLOADS}/google-cloud-cli-{clis.GCLOUD}-linux-x86_64.tar.gz", timeout=45)
        output = self.log.getvalue()
        self.assertEqual(output.count("✓ CLIs found."), 4)
        self.assertLess(output.index("Checking CLIs"), output.index("Downloading Google Cloud CLI"))
        self.assertLess(output.index("Installing the verified"), output.index("✓ CLIs found."))
        self.assertNotIn("hidden-diagnostic", output)

    def test_unrelated_services_never_use_the_google_cli(self):
        self.openssl.unlink()
        with patch.object(clis, "run", side_effect=AssertionError("unexpected CLI")):
            for selected in ("sms", "stripe", "stripe-live", "email", "smtp", "resend"):
                with clis.check_clis(self.ui, selected):
                    pass
        self.assertFalse(self.tools.exists())

    def test_corrupt_unsafe_and_broken_archives_fail_before_wizard_and_clean_up(self):
        for body, reason in ((b"changed", "failed verification"), (sdk_archive(escape=True), "safely unpack"),
                             (sdk_archive(broken=True), "could not start")):
            with self.subTest(reason=reason):
                self.archive(body if body != b"changed" else sdk_archive())
                self.open.return_value = Response(body)
                with self.assertRaisesRegex(ConfigError, reason), clis.check_clis(self.ui, None):
                    self.fail("wizard entered")
                self.assertEqual(list(self.tools.iterdir()), [])
                self.assertFalse((self.tools / "escape").exists())
                self.assertNotIn("CLIs found.", self.log.getvalue())
                self.assertEqual(os.environ["PATH"], str(self.bin))

    def test_timeout_and_interruption_remove_partial_download(self):
        for error, expected in [(TimeoutError("hidden-diagnostic"), ConfigError), (KeyboardInterrupt(), KeyboardInterrupt)]:
            self.open.side_effect = error
            with self.assertRaises(expected) as caught, clis.check_clis(self.ui, "maps"):
                self.fail("wizard entered")
            self.assertEqual(list(self.tools.iterdir()), [])
            self.assertNotIn("hidden-diagnostic", str(caught.exception) + self.log.getvalue())

    def test_refuse_linked_or_incomplete_checkout_tools(self):
        self.tools.symlink_to(self.bin, target_is_directory=True)
        with self.assertRaises(ConfigError), clis.check_clis(self.ui, None):
            self.fail("wizard entered")
        self.tools.unlink()
        self.tools.mkdir(mode=0o700)
        self.sdk.mkdir()
        with self.assertRaises(ConfigError), clis.check_clis(self.ui, None):
            self.fail("wizard entered")
        self.assertTrue(self.sdk.is_dir())

    def test_existing_broken_cli_is_never_replaced(self):
        command = self.bin / "gcloud"
        command.write_text("#!/bin/sh\necho hidden-diagnostic >&2\nexit 1\n")
        command.chmod(0o700)
        before = command.stat().st_ino
        with self.assertRaisesRegex(ConfigError, "existing Google Cloud CLI"), clis.check_clis(self.ui, None):
            self.fail("wizard entered")
        self.assertEqual(command.stat().st_ino, before)
        self.assertFalse(self.tools.exists())
        self.assertNotIn("hidden-diagnostic", self.log.getvalue())

    def test_deployment_lock_and_pending_migration_block_tool_preparation(self):
        lock = config_paths.config_lock
        with patch.object(config_paths, "ROOT", self.root), \
                patch.object(config_paths, "config_lock", lambda: lock(self.root)), \
                patch.object(clis, "system_tools", side_effect=AssertionError("unexpected installer")):
            with lock(self.root), self.assertRaisesRegex(ConfigError, "running"):
                with config_paths.installation(True, prerequisites=clis.check_clis(self.ui, None)):
                    self.fail("wizard entered")
            (self.env / ".env.production").touch()
            with patch.object(config_paths, "require_production"), \
                    patch.object(config_paths, "LEGACY_PROVIDERS", self.bin), \
                    self.assertRaisesRegex(ConfigError, "migrate-providers"), \
                    config_paths.installation(True, prerequisites=clis.check_clis(self.ui, None)):
                self.fail("wizard entered")
        self.assertFalse((self.env / "providers").exists())

    def test_system_install_is_limited_to_missing_packages_and_never_uses_sudo(self):
        with patch.object(clis.shutil, "which", side_effect=lambda name: name if name in ("git", "apt-get") else None), \
                patch.object(clis.os, "geteuid", return_value=0), patch.object(clis, "run", return_value=True) as run:
            clis.system_tools(self.ui, ["git", "openssl"])
        commands = [c.args for c in run.call_args_list]
        self.assertIn("openssl", commands[1])
        self.assertNotIn("git", commands[1])
        self.assertNotIn("sudo", str(commands))
        self.assertIn("--no-remove", commands[1])
        self.assertIn("--no-upgrade", commands[1])
        self.openssl.unlink()
        with patch.object(clis.os, "geteuid", return_value=1000), patch.object(clis, "run") as run, \
                self.assertRaisesRegex(ConfigError, "Install openssl"):
            clis.system_tools(self.ui, ["openssl"])
        run.assert_not_called()

    def test_temporary_mac_runtime_is_scoped_to_the_setup_session(self):
        downloaded = []
        def unpack(ui, label, url, checksum, folder):
            downloaded.append(folder)
        target = self.sdk / "bin/gcloud"
        target.parent.mkdir(parents=True)
        self.tools.chmod(0o700)
        target.touch()
        with patch.object(clis.sys, "platform", "darwin"), patch.object(clis, "download", side_effect=unpack), \
                patch.object(clis, "works", side_effect=[False, True]):
            with clis.check_clis(self.ui, "maps"):
                self.assertTrue(downloaded[0].exists())
                self.assertTrue(os.environ["CLOUDSDK_PYTHON"].startswith(str(downloaded[0])))
        self.assertFalse(downloaded[0].exists())
        self.assertNotIn("CLOUDSDK_PYTHON", os.environ)

    def test_homebrew_installs_only_missing_openssl_and_restores_path(self):
        self.openssl.unlink()
        brew = self.bin / "brew"
        brew.write_text("#!/bin/sh\nexit 1\n")
        brew.chmod(0o700)
        openssl = self.root / "opt/openssl@3/bin/openssl"
        openssl.parent.mkdir(parents=True)
        openssl.write_text('#!/bin/sh\ntest "$1" = version\n')
        openssl.chmod(0o700)
        with patch.object(clis.sys, "platform", "darwin"), patch.object(os, "geteuid", return_value=1000), \
                patch.object(clis, "run", wraps=clis.run) as run, patch.object(clis, "google_cli"):
            with self.assertRaisesRegex(ConfigError, "Check Homebrew"), clis.check_clis(self.ui, "push", provision=True):
                self.fail("wizard entered after a failed install")
            brew.write_text('#!/bin/sh\ntest "$*" = "install openssl@3" && test "$HOMEBREW_NO_AUTO_UPDATE" = 1\n')
            with clis.check_clis(self.ui, "push", provision=True):
                self.assertEqual(shutil.which("openssl"), str(openssl))
        self.assertEqual(run.call_args_list[0].args, ("brew", "install", "openssl@3"))
        self.assertEqual(os.environ["PATH"], str(self.bin))

    def test_unsupported_platforms_and_insecure_downloads_do_not_publish_an_sdk(self):
        self.archive(sdk_archive())
        self.open.return_value.geturl = lambda: "http://example.test/redirect"
        with self.assertRaisesRegex(ConfigError, "Unexpected download response"), clis.check_clis(self.ui, "push", provision=True):
            self.fail("wizard entered")
        self.assertFalse(self.sdk.exists())
        with patch.object(os, "uname", return_value=SimpleNamespace(machine="unknown")), \
                self.assertRaisesRegex(ConfigError, "this platform"), clis.check_clis(self.ui, "maps"):
            self.fail("wizard entered")
        self.assertEqual(self.open.call_count, 1)
