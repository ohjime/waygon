"""Check the source-only bootstrap and checkout boundaries without downloads."""
from contextlib import ExitStack, redirect_stdout
import importlib.util
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
import android
import config_paths
import migrate_config as migration
import provider
import setup_dev
from service_config import ConfigError

spec = importlib.util.spec_from_file_location("keycloak_provision", ROOT / "docker/keycloak/provision.py")
keycloak = importlib.util.module_from_spec(spec)
spec.loader.exec_module(keycloak)


class DeveloperSetup(unittest.TestCase):
    def test_ready_environment_never_runs_an_installer(self):
        with patch.object(setup_dev, "ready", return_value=True), patch.object(subprocess, "run") as run:
            with ExitStack() as stack:
                setup_dev.prepare_terminal(stack)
            run.assert_not_called()

    def test_temporary_uv_and_pip_targets_are_removed_on_exit_or_failure(self):
        for installer, success in (("uv", True), (None, True), ("uv", False), (None, False)):
            with self.subTest(installer=installer, success=success), ExitStack() as mocks:
                mocks.enter_context(patch.object(setup_dev, "ready", side_effect=[False, True]))
                mocks.enter_context(patch.object(setup_dev.shutil, "which", return_value=installer))
                mocks.enter_context(patch.object(setup_dev, "find_spec", return_value=True))
                run = mocks.enter_context(patch.object(subprocess, "run"))
                run.return_value.returncode = 0 if success else 1
                mocks.enter_context(redirect_stdout(io.StringIO()))
                with ExitStack() as stack:
                    if success:
                        setup_dev.prepare_terminal(stack)
                    else:
                        with self.assertRaises(ConfigError):
                            setup_dev.prepare_terminal(stack)
                    command = run.call_args.args[0]
                    target = command[command.index("--target") + 1]
                    self.assertTrue(target.parent.exists())
                    self.assertEqual(str(target) in sys.path, success)
                    self.assertEqual(command[-1], ROOT / "requirements.txt")
                    self.assertEqual(command[0], installer or sys.executable)
                    self.assertNotIn("pyinstaller", str(command).lower())
                self.assertFalse(target.parent.exists())
                self.assertNotIn(str(target), sys.path)

    def test_no_installer_without_confirmation_if_both_uv_and_pip_are_missing(self):
        with patch.object(setup_dev, "ready", return_value=False), \
                patch.object(setup_dev.shutil, "which", return_value=None), \
                patch.object(setup_dev, "find_spec", return_value=None), \
                patch.object(subprocess, "run") as run, ExitStack() as stack:
            run.return_value.returncode = 1
            with self.assertRaises(ConfigError):
                setup_dev.prepare_terminal(stack)
            self.assertEqual(run.call_count, 1)
            self.assertIn("--temporary-uv", run.call_args.args[0])


class ProjectPaths(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "project"
        self.home = self.base / "home"
        (self.root / "env").mkdir(parents=True, mode=0o755)
        self.home.mkdir()
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(patch.object(Path, "home", return_value=self.home))
        stack.enter_context(patch.object(migration, "ROOT", self.root))
        stack.enter_context(patch.object(migration, "config_lock", lambda: config_paths.config_lock(self.root)))
        stack.enter_context(patch.object(migration, "keep_private", lambda: config_paths.keep_private(self.root)))
        stack.enter_context(patch.object(sys.stdin, "isatty", return_value=True))
        stack.enter_context(redirect_stdout(io.StringIO()))
        stack.callback(os.chdir, Path.cwd())
        os.chdir(self.root)

    def test_default_handoff_staging_and_mobile_paths(self):
        self.assertEqual(keycloak.credential_directory(), Path("env/accounts/local"))
        Path("env/.env").write_text("WAYGON_LOCAL_PROJECT=demo-42\n")
        self.assertEqual(keycloak.credential_directory(), Path("env/accounts/local/demo-42"))
        Path("env/.env.production").touch()
        self.assertEqual(keycloak.credential_directory(), Path("env/accounts/initial"))
        self.assertEqual(provider.DIRECTORY, ROOT / "env/provider-staging")
        self.assertEqual(android.KEYS, ROOT / "env/driver/android")
        self.assertEqual(android.FIREBASE, ROOT / "env/driver/firebase/google-services.json")
        with self.assertRaises(ConfigError):
            migration.locations("android")
        with self.assertRaises(ConfigError):
            migration.locations("providers")

    def test_private_handoff_creates_one_file_per_role_without_reissuing_passwords(self):
        users = {}
        roles = {}

        def admin(path, body=None, method=None):
            if path == "":
                return {"loginTheme": "waygon"}
            if path.startswith("users?"):
                return [u for u in users.values() if f"username={u['username']}&" in path]
            if path == "users":
                name = body["username"]
                self.assertNotIn(name, users)
                users[name] = {"username": name, "id": name, "enabled": True}
            elif path.startswith("roles/"):
                return {"name": path.split("/")[1]}
            else:
                name = path.split("/")[1]
                if body is not None:
                    roles[name] = body
                return roles[name]

        with patch.object(keycloak, "administrator", return_value=admin):
            directory = keycloak.credential_directory()
            keycloak.provision({}, directory)
            before = {p.name: p.stat() for p in directory.iterdir()}
            self.assertEqual(set(before), {"dispatch.txt", "driver.txt"})
            self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
            self.assertTrue(all(st.st_mode & 0o777 == 0o600 for st in before.values()))
            keycloak.provision({}, directory)
            self.assertEqual({p.name: p.stat() for p in directory.iterdir()}, before)

    def test_moving_one_developer_group_never_touches_another(self):
        legacy = self.home / ".local/share/waygon"
        legacy.mkdir(parents=True, mode=0o700)
        for group in ("local", "providers", "android", "firebase"):
            original = legacy / group
            original.mkdir(parents=True, mode=0o700)
            (original / "private").touch(mode=0o600)
        with self.assertRaisesRegex(SystemExit, "migrate-config"):
            keycloak.check_handoff_path()
        for group, target in (("local", "accounts/local"), ("staging", "provider-staging"),
                              ("android", "driver/android"), ("firebase", "driver/firebase")):
            old, new = migration.locations(group)
            self.assertEqual(new, self.root / "env" / target)
            before = (old / "private").stat().st_ino
            with patch("builtins.input", return_value="MOVE " + group.upper()):
                migration.migrate(group, apply=True)
            self.assertFalse(old.exists())
            self.assertEqual((new / "private").stat().st_ino, before)
            self.assertFalse((self.root / "env/providers").exists())
        keycloak.check_handoff_path()

    def test_deploy_rejects_incomplete_artifacts_before_any_network_call(self):
        (self.root / "bin").mkdir()
        for name in ("deploy.sh", "verify-setup.sh"):
            shutil.copyfile(ROOT / "bin" / name, self.root / "bin" / name)
        git = self.root / "bin/git"
        git.write_text("""#!/bin/sh
case "$1" in
  branch) echo main ;;
  check-ref-format|status) ;;
  remote) echo https://github.com/ohjime/waygon.git ;;
  *) echo unexpected > attempted-network; exit 1 ;;
esac
""")
        git.chmod(0o700)
        result = subprocess.run(["sh", "bin/deploy.sh"], capture_output=True,
                                env={"PATH": str(git.parent) + os.pathsep + os.environ["PATH"]})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"Missing executable", result.stderr)
        self.assertFalse((self.root / "attempted-network").exists())
