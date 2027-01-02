"""Production layout checks with synthetic credentials. No live files, SSH or Docker daemon."""
from contextlib import ExitStack, redirect_stdout
import io
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))
import config_paths
import migrate_config as migration
from service_config import ConfigError


class Migration(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "checkout"
        self.env = self.root / "env"
        self.env.mkdir(parents=True, mode=0o755)
        self.old = self.base / "outside"
        self.new = self.env / "providers"
        self.old.mkdir()
        self.old.chmod(0o750)
        self.content = b"synthetic-sensitive-content"
        for name, mode in (("services.env", 0o600), ("activation.json", 0o440),
                           ("maps.json", 0o440), ("summary.txt", 0o600)):
            path = self.old / name
            path.write_bytes(self.content)
            path.chmod(mode)
        self.log = io.StringIO()
        stack = ExitStack()
        self.addCleanup(stack.close)
        stack.enter_context(redirect_stdout(self.log))
        stack.enter_context(patch.object(migration, "SERVER_GID", self.old.stat().st_gid))
        stack.enter_context(patch.object(migration, "locations", return_value=(self.old, self.new)))
        stack.enter_context(patch.object(migration, "config_lock", lambda: config_paths.config_lock(self.root)))
        stack.enter_context(patch.object(migration, "keep_private", lambda: config_paths.keep_private(self.root)))
        stack.enter_context(patch.object(config_paths, "LEGACY_PROVIDERS", self.old))
        stack.enter_context(patch.object(sys.stdin, "isatty", return_value=True))

    def tearDown(self):
        self.assertNotIn(self.content.decode(), self.log.getvalue())

    def apply(self, rollback=False):
        with patch("builtins.input", return_value="ROLL BACK PROVIDERS" if rollback else "MOVE PROVIDERS"):
            migration.migrate("providers", apply=True, rollback=rollback)

    def test_preview_confirm_verify_and_rollback_preserve_inodes_and_modes(self):
        before = migration.snapshot(self.old, "providers")
        with patch.object(Path, "open", side_effect=AssertionError("Preview opened a file")):
            migration.migrate("providers")
        self.assertIn("Preview only", self.log.getvalue())
        self.assertFalse((self.env / ".deploy.lock").exists())
        with self.assertRaises(ConfigError):
            migration.migrate("providers", verify=True)
        with patch("builtins.input", return_value=""):
            migration.migrate("providers", apply=True)
        self.assertFalse(self.new.exists())
        with patch.object(sys.stdin, "isatty", return_value=False), self.assertRaises(ConfigError):
            migration.migrate("providers", apply=True)
        self.apply()
        self.assertFalse(os.path.lexists(self.old))
        self.assertEqual(migration.snapshot(self.new, "providers"), before)
        self.assertTrue(all(f.read_bytes() == self.content for f in self.new.iterdir()))
        self.assertEqual(stat.S_IMODE((self.new / "services.env").stat().st_mode), 0o600)
        migration.migrate("providers", verify=True)
        migration.migrate("providers", apply=True)  # safe to repeat, no prompt
        migration.migrate("providers", rollback=True)
        self.assertTrue(self.new.exists())
        self.apply(rollback=True)
        migration.migrate("providers", verify=True, rollback=True)
        self.assertFalse(os.path.lexists(self.new))
        self.assertEqual(migration.snapshot(self.old, "providers"), before)

    def test_bad_destination_links_mode_and_cross_filesystem_are_refused(self):
        self.env.chmod(0o775)
        with self.assertRaisesRegex(ConfigError, "Unsafe parent"):
            self.apply()
        self.env.chmod(0o755)
        self.new.mkdir()
        with self.assertRaises(ConfigError):
            self.apply()
        with self.assertRaises(ConfigError):
            migration.rename_exclusive(self.old, self.new)
        self.assertTrue(self.old.is_dir() and self.new.is_dir())
        self.new.rmdir()
        self.new.symlink_to(self.base / "missing")
        with self.assertRaises(ConfigError):
            self.apply()
        self.new.unlink()
        shared = self.old / "smtp.json"
        shared.symlink_to(self.old / "services.env")
        with self.assertRaises(ConfigError):
            self.apply()
        shared.unlink()
        os.link(self.old / "activation.json", shared)
        with self.assertRaises(ConfigError):
            self.apply()
        shared.unlink()
        with patch.object(migration, "check_path", side_effect=[1, 2]), self.assertRaises(ConfigError):
            self.apply()
        (self.old / "services.env").chmod(0o640)
        with self.assertRaises(ConfigError):
            self.apply()
        self.assertFalse(self.new.exists())

    def test_deployment_lock_and_changed_input_abort_before_rename(self):
        with config_paths.config_lock(self.root), self.assertRaisesRegex(ConfigError, "running"):
            self.apply()
        def change(_):
            (self.old / "services.env").write_bytes(b"new synthetic material")
            return "MOVE PROVIDERS"
        with patch("builtins.input", side_effect=change), self.assertRaisesRegex(ConfigError, "changed"):
            migration.migrate("providers", apply=True)
        self.assertTrue(self.old.is_dir())
        self.assertFalse(self.new.exists())

    def test_failed_verification_automatically_restores_source(self):
        before = migration.snapshot(self.old, "providers")
        snapshot = migration.snapshot
        def mismatch(path, group):
            return {} if path == self.new else snapshot(path, group)
        with patch.object(migration, "snapshot", side_effect=mismatch), self.assertRaisesRegex(ConfigError, "restored"):
            self.apply()
        self.assertFalse(self.new.exists())
        self.assertEqual(migration.snapshot(self.old, "providers"), before)

    def test_pending_or_lost_production_files_never_seed_an_empty_directory(self):
        with self.assertRaisesRegex(ConfigError, "migrate-providers"):
            config_paths.provider_directory(self.root, True, create=True)
        (self.env / ".accounts-ready").touch()
        with patch.object(config_paths, "LEGACY_PROVIDERS", self.base / "absent"), self.assertRaises(ConfigError):
            config_paths.provider_directory(self.root, True, create=True)
        self.assertFalse(self.new.exists())

    def test_production_compose_only_exposes_provider_mount_and_server_environment(self):
        (self.root / "docker").mkdir()
        (self.root / "bin").mkdir()
        shutil.copy(ROOT / "bin/compose.sh", self.root / "bin")
        for name in ("docker-compose", "keycloak", "production", "services"):
            shutil.copy(ROOT / f"docker/{name}.yml", self.root / "docker")
        for name in (".env.dev", ".env.production", ".env.keycloak"):
            template = (ROOT / f"env/{name}.example").read_text()
            path = self.env / name.removesuffix(".dev")
            path.write_text(template.replace("=\n", "=synthetic\n"))
        (self.env / ".env.production").write_text("DISPATCH_ORIGIN=https://test.invalid\n"
                                                "AUTH_ORIGIN=https://auth.test.invalid\nWAYGON_IMAGE=synthetic:local\n")
        self.new.mkdir()
        (self.new / "services.env").write_text("GOOGLE_MAPS_WEB_KEY=synthetic-value\n")
        # Compose config expands the fake inputs offline. Never print its raw output.
        result = subprocess.run(["sh", "bin/compose.sh", "config", "--format", "json"],
                                cwd=self.root, env={"PATH": os.environ["PATH"], "HOME": str(self.root)},
                                capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode()[:280])
        services = json.loads(result.stdout)["services"]
        self.assertEqual([k for k,v in services.items() if "GOOGLE_MAPS_WEB_KEY" in v.get("environment", {})], ["server"])
        volumes = services["server"]["volumes"]
        mount, = [v for v in volumes if v["target"] == "/providers"]
        self.assertTrue(mount["read_only"])
        self.assertEqual(Path(mount["source"]).resolve(), self.new.resolve())
        self.assertFalse(mount.get("bind", {}).get("create_host_path", False))
        self.assertFalse(any(v.get("source") == str(self.env) for v in volumes))
        self.assertNotIn("KC_DB_PASSWORD", services["server"]["environment"])
        self.assertNotIn("POSTGRES_PASSWORD", services["server"]["environment"])
