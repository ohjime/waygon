"""Real PostgreSQL and GPG, fake SSH, disposable synthetic data only."""
import io
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "bin"))

from backup_archive import BackupError, ENV_FILES, LIVE_FILES, pack_config, receive_archive, unpack_config
import config_paths


class ArchiveTests(unittest.TestCase):
    def test_production_backup_uses_new_directory_and_restores_v1_member_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            providers = root / "env/providers"
            providers.mkdir(parents=True)
            for name in ENV_FILES + LIVE_FILES:
                (root / "env" / name).write_text("synthetic")
            (providers / "services.env").write_text("synthetic-provider")
            (providers / "activation.json").write_text("{}")
            accounts = root / "env/accounts"
            accounts.mkdir()
            (accounts / "private.txt").write_text("not-an-integration")
            old = root / "old"
            with patch.object(config_paths, "LEGACY_PROVIDERS", old):
                backup = pack_config(root, production=True).getvalue()
                restored = root / "restored"
                restored.mkdir()
                unpack_config(backup, restored)
                self.assertEqual((restored / "waygon-providers/services.env").read_text(), "synthetic-provider")
                self.assertNotIn(b"not-an-integration", backup)
                old.mkdir()
                with self.assertRaises(BackupError):
                    pack_config(root, production=True)
                old.rmdir()
                providers.rename(old)
                with self.assertRaises(BackupError):
                    pack_config(root, production=True)

    def test_unsafe_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name, kind in (("waygon-providers/../unsafe", tarfile.REGTYPE),
                               ("/unsafe", tarfile.REGTYPE),
                               ("waygon-providers/link", tarfile.SYMTYPE),
                               ("fleet.dump.gpg", tarfile.LNKTYPE)):
                data = io.BytesIO()
                with tarfile.open(mode="w", fileobj=data) as tar:
                    entry = tarfile.TarInfo(name)
                    entry.type = kind
                    tar.addfile(entry)
                with self.assertRaises(BackupError):
                    unpack_config(data.getvalue(), Path(tmp))
                with self.assertRaises(BackupError):
                    receive_archive(Path(tmp), io.BytesIO(data.getvalue()))
            self.assertEqual(list(Path(tmp).iterdir()), [])


class RecoveryTests(unittest.TestCase):
    def command(self, *args, data=None, success=True):
        done = sp.run(args, cwd=self.root, env=self.env, input=data, text=True,
                      stdout=sp.PIPE, stderr=sp.PIPE, timeout=180)
        if success:
            self.assertEqual(done.returncode, 0, f"{args[:2]} failed: {done.stderr[-1000:]}")
        else:
            self.assertNotEqual(done.returncode, 0)
        return done.stdout.strip()

    def sql(self, cid, database, statement):
        return self.command("docker", "exec", "-i", cid, "psql", "-XqAt", "-U", "postgres",
                            "-v", "ON_ERROR_STOP=1", "-d", database, data=statement)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.home = self.root / "test home"
        self.home.mkdir()
        for name in ("Makefile", "bin/compose.sh", "bin/setup_env.py", "bin/backup.py",
                     "bin/backup_archive.py", "bin/backup_db.py", "docker/docker-compose.yml",
                     "docker/local.yml", "docker/keycloak.yml", "env/.env.dev.example",
                     "env/.env.keycloak.example"):
            path = self.root / name
            path.parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / name, path)
        self.project = "waygon-backup-test-" + secrets.token_hex(6)
        self.env = {k: os.environ[k] for k in ("DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG")
                    if k in os.environ}
        self.env.setdefault("DOCKER_CONFIG", str(Path.home() / ".docker"))
        self.env.update(HOME=str(self.home), DEMO_NAME=self.project,
                        PATH=str(self.root / "bin") + ":" + os.environ["PATH"])
        # Exercise real worker streams without making a network connection.
        fake = self.root / "bin/ssh"
        fake.write_text("""#!/usr/bin/env python3
import sys
import backup
assert sys.argv[-2] == 'waygon' and 'StrictHostKeyChecking=yes' in sys.argv
action = sys.argv[-1].split()[-1]
assert action in ('backup', 'check', 'restore')
backup.check_production = lambda: None
sys.argv = ['backup.py', '--worker', action]
backup.main()
""")
        fake.chmod(0o700)
        self.assertEqual(shutil.which("ssh", path=self.env["PATH"]), str(fake))
        self.command("git", "init", "-q")
        self.command("git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                     "commit", "-qm", "fixture", "--allow-empty")
        self.command("python3", "-B", "bin/setup_env.py")
        with (self.root / "env/.env").open("a") as settings:
            settings.write(f"\nWAYGON_LOCAL_PROJECT={self.project}\n")
        (self.root / "env/providers").mkdir()
        (self.root / "env/providers/activation.json").write_text('{"test":true}')
        self.compose = ("sh", "bin/compose.sh")
        self.addCleanup(self.command, *self.compose, "down", "--volumes")
        self.command(*self.compose, "up", "-d", "--no-build", "--wait", "db")
        self.db = self.command(*self.compose, "ps", "-q", "db")
        label = self.command("docker", "inspect", "-f",
                             '{{index .Config.Labels "com.docker.compose.project"}}', self.db)
        self.assertEqual(label, self.project)
        self.sql(self.db, "open_wagon", """
            CREATE ROLE wagon_identity LOGIN;
            CREATE DATABASE open_wagon_identity OWNER wagon_identity;
            GRANT CONNECT ON DATABASE open_wagon TO wagon;
            REVOKE CONNECT ON DATABASE open_wagon FROM PUBLIC;
            REVOKE CONNECT ON DATABASE open_wagon_identity FROM PUBLIC;
            SET ROLE wagon;
            CREATE TABLE ride_drivers(id serial PRIMARY KEY);
            INSERT INTO ride_drivers DEFAULT VALUES;
            CREATE TABLE rides(id serial PRIMARY KEY, driver integer REFERENCES ride_drivers,
                               place_id text);
            INSERT INTO rides(driver, place_id) VALUES (1, 'kept-place-id');
            CREATE TABLE ride_place_points(id integer PRIMARY KEY REFERENCES rides);
            INSERT INTO ride_place_points VALUES (1);
            SELECT lo_from_bytea(0, 'synthetic');
        """)
        self.sql(self.db, "open_wagon_identity", """
            SET ROLE wagon_identity;
            CREATE TABLE realm(name text PRIMARY KEY);
            INSERT INTO realm VALUES ('waygon');
            CREATE TABLE user_entity(id serial PRIMARY KEY);
            INSERT INTO user_entity DEFAULT VALUES;
        """)

    def test_native_round_trip(self):
        self.command("make", "restore", success=False)
        self.command("make", "backup")
        folder, = (self.home / "Downloads").glob("Waygon-Local-*")
        key = self.home / ".local/share/waygon/backup-keys" / (folder.name + ".key")
        self.assertEqual(key.stat().st_mode & 0o777, 0o600)
        self.assertEqual(folder.stat().st_mode & 0o777, 0o700)
        self.assertEqual(len(list(folder.glob("*.gpg"))), 5)
        self.assertFalse(any(path.name.endswith(".key") for path in folder.iterdir()))
        self.assertTrue(all(path.stat().st_mode & 0o077 == 0 for path in folder.iterdir()))
        arg = f"BACKUP={folder}"
        self.command("make", "backup-verify", arg)
        self.command("make", "backup-check", arg, "SSH=1")
        self.command("make", "backup-live")
        remote, = (self.home / "Downloads").glob("Waygon-Live-*")
        self.command("make", "backup-verify", f"BACKUP={remote}")
        self.command("make", "backup-verify", f"BACKUP={remote}", f"KEY_FILE={key}", success=False)
        with (remote / "fleet.dump.gpg").open("ab") as output:
            output.write(b"damaged")
        self.command("make", "restore", f"BACKUP={remote}", success=False)

        self.sql(self.db, "open_wagon", "INSERT INTO rides(driver) VALUES (1);")
        output = self.command("make", "restore", arg)
        volume = re.search(r"Detached Docker volume: (waygon-recovery-[a-f0-9]+)", output)[1]
        label = self.command("docker", "volume", "inspect", "-f", '{{index .Labels "waygon.recovery"}}', volume)
        self.assertEqual(label, volume)
        self.addCleanup(self.command, "docker", "volume", "rm", volume)
        directory = self.home / ".local/share/waygon/recoveries" / volume
        for source, target in (("env/.env", "waygon-local/env/.env"),
                               ("env/.env.keycloak", "waygon-local/env/.env.keycloak"),
                               ("env/providers/activation.json", "waygon-providers/activation.json")):
            self.assertTrue((directory / target).read_bytes() == (self.root / source).read_bytes())
            self.assertEqual((directory / target).stat().st_mode & 0o777, 0o600)
        # Wait for the test container to be removed before deleting its volume.
        # With --rm the daemon can still hold the mount after docker stop returns.
        cid = self.command("docker", "run", "-d", "--network", "none", "--log-driver", "none",
                           "--mount", f"type=volume,src={volume},dst=/var/lib/postgresql/data",
                           "waygon-postgis:16")
        self.addCleanup(self.command, "docker", "rm", cid)
        self.addCleanup(self.command, "docker", "stop", cid)
        self.command("docker", "exec", cid, "sh", "-ec",
                     "until pg_isready -U postgres; do sleep 1; done")
        self.assertEqual(self.sql(cid, "open_wagon", "SELECT place_id FROM rides;"), "kept-place-id")
        self.assertEqual(self.sql(cid, "open_wagon", "SELECT count(*) FROM ride_place_points;"), "0")
        self.assertEqual(self.sql(cid, "open_wagon_identity", "SELECT count(*) FROM user_entity;"), "1")
        self.assertEqual(self.sql(self.db, "open_wagon", "SELECT count(*) FROM rides;"), "2")
        self.assertEqual(self.sql(self.db, "open_wagon", "SELECT count(*) FROM ride_place_points;"), "1")
