"""Capture the active Waygon databases. Restore only into a fresh, offline cluster."""
from contextlib import contextmanager, ExitStack
from datetime import datetime, timezone
import fcntl
from pathlib import Path
import re
import secrets
import shutil
import socket
import subprocess as sp
import time

from backup_archive import BackupError, pack_config, process, require, unpack_config


ROOT = Path(__file__).resolve().parents[1]
LIVE = ROOT / "env/.env.production"
DATABASES = {"open_wagon_identity": "identity.dump", "open_wagon": "fleet.dump"}
ROLES = "SELECT rolname FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY 1;"
POSTGIS = "SELECT extversion FROM pg_extension WHERE extname='postgis';"
COUNTS = r"""SELECT format('SELECT %L, count(*) FROM ONLY %I.%I',
n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
WHERE c.relkind IN ('r','p') AND n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
ORDER BY n.nspname,c.relname
\gexec
SELECT count(*) FROM pg_largeobject_metadata;"""
ACCESS = """SELECT has_database_privilege('wagon','open_wagon','CONNECT'),
has_database_privilege('wagon_identity','open_wagon_identity','CONNECT'),
has_database_privilege('wagon','open_wagon_identity','CONNECT'),
has_database_privilege('wagon_identity','open_wagon','CONNECT');"""


def now():
    return datetime.now(timezone.utc).isoformat()


def run(*command, data=None, timeout=60):
    result = sp.run(command, input=data, stdout=sp.PIPE, stderr=sp.DEVNULL, timeout=timeout)
    require(result.returncode == 0, f"{command[0]} {command[1]} failed. Check the host and Docker state.")
    return result.stdout.decode().strip()


def check_production():
    require(LIVE.is_file() and ROOT == Path("/opt/waygon-production")
            and socket.gethostname().split(".")[0] == "waygon", "Expected the Waygon production host.")


def inspect(container, template):
    return run("docker", "inspect", "-f", template, container)


def source():
    production = LIVE.is_file()
    if production:
        check_production()
    images = {}
    revision = run("git", "rev-parse", "HEAD")
    meta = {"version": 1, "capture_started_utc": now(), "revision": revision,
            "checkout_revision": revision, "images": images, "databases": {}, "files": {},
            "excluded_table_data": ["public.ride_place_points"]}
    for service in ("db", "server", "keycloak"):
        cid = run("sh", "bin/compose.sh", "ps", "-q", service)
        if not cid and service != "db" and not production:
            continue
        require(re.fullmatch("[0-9a-f]{12,64}", cid), f"Expected one running {service} container.")
        project = inspect(cid, '{{index .Config.Labels "com.docker.compose.project"}}')
        directory = inspect(cid, '{{index .Config.Labels "com.docker.compose.project.working_dir"}}')
        require(project and (project == "waygon-production") == production
                and Path(directory).is_absolute() and Path(directory).resolve() == ROOT,
                "The running stack belongs to another checkout.")
        images[service] = inspect(cid, "{{.Image}}")
        if service == "db":
            db = cid
            meta["db_image_name"] = inspect(cid, "{{.Config.Image}}")
            meta["version_postgres"] = run("docker", "exec", cid, "pg_dump", "--version")
        if service == "server" and production:
            tag = inspect(cid, "{{.Config.Image}}")
            require(re.fullmatch("waygon-server:[0-9a-f]{40}", tag), "Unknown production release.")
            meta["revision"] = tag.split(":")[1]
    return db, meta


def psql(cid, database):
    return ["docker", "exec", "-i", cid, "stdbuf", "-oL", "psql", "-XqAt", "-w",
            "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database]


def counts(lines):
    tables = {}
    for row in lines[:-1]:
        table, value = row.rsplit("|", 1)
        tables[table] = int(value)
    return {"counts": tables, "large_objects": int(lines[-1])}


@contextmanager
def snapshot(cid, database, details):
    # Hold the exporting transaction open until pg_dump finishes. Row counts and
    # the dump see the same committed rows even when Dispatch is taking writes.
    command = psql(cid, database)
    with process(command, f"Snapshot failed for {database}.", stdin=sp.PIPE,
                 stdout=sp.PIPE, text=True) as connection:
        def query(sql):
            connection.stdin.write(sql + "\n\\echo WAYGON_QUERY_DONE\n")
            connection.stdin.flush()
            lines = []
            for row in connection.stdout:
                if row == "WAYGON_QUERY_DONE\n":
                    return lines
                lines.append(row.rstrip("\n"))
            raise BackupError(f"Read-only query failed for {database}.")

        result = query("""BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='180s';
SET LOCAL idle_in_transaction_session_timeout='15min';
SELECT pg_export_snapshot(),transaction_timestamp() AT TIME ZONE 'UTC',current_database();""")
        token, timestamp, current = result[0].split("|")
        require(current == database and re.fullmatch("[0-9a-fA-F-]+", token), "Wrong snapshot.")
        details.update(snapshot=token, snapshot_utc=timestamp)
        yield query
        connection.stdin.write("ROLLBACK;\n\\q\n")
        connection.stdin.close()


def capture(bundle):
    with ExitStack() as stack:
        if LIVE.is_file():
            lock = stack.enter_context((ROOT / "env/.deploy.lock").open("a"))
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise BackupError("The production deployment lock is busy. Retry later.") from exc
        db, meta = source()
        config = pack_config(ROOT, LIVE.is_file())
        details = meta["databases"]
        queries = {}
        for name in DATABASES:
            details[name] = {}
            queries[name] = stack.enter_context(snapshot(db, name, details[name]))
        app = queries["open_wagon"]
        meta["roles"] = app(ROLES)
        meta["postgis"] = app(POSTGIS)[0]
        require(app(ACCESS) == ["t|t|f|f"], "Unexpected database access grants.")
        for name, query in queries.items():
            details[name].update(counts(query(COUNTS)))
        tables = details["open_wagon"]["counts"]
        require("public.rides" in tables and "public.ride_place_points" in tables
                and "public.user_entity" in details["open_wagon_identity"]["counts"],
                "Expected initialized fleet and Keycloak databases.")
        tables["public.ride_place_points"] = 0

        def dump(filename, *command):
            with process(["docker", "exec", db, *command], f"Export failed for {filename}.",
                         stdin=sp.DEVNULL, stdout=sp.PIPE) as child:
                meta["files"][filename] = bundle.seal(filename, child.stdout)

        dump("roles.sql", "pg_dumpall", "--globals-only", "-U", "postgres", "--no-password")
        for name, filename in DATABASES.items():
            exclude = ["--exclude-table-data=public.ride_place_points"] if name == "open_wagon" else []
            dump(filename, "pg_dump", "-Fc", "-Z", "5", "--create", "-U", "postgres", "-w",
                 "--lock-wait-timeout=10s", "--snapshot=" + details[name]["snapshot"], "-d", name, *exclude)
        meta["files"]["configuration.tar"] = bundle.seal("configuration.tar", config)
    meta["capture_completed_utc"] = now()
    bundle.finish(meta)


# Hide the normal first-boot role creation script. Use only the local socket.
START = r"""export POSTGRES_PASSWORD="$(head -c 42 /dev/urandom | base64)"
exec timeout -s INT -k 30s 3600s /usr/local/bin/docker-entrypoint.sh postgres \
 -c listen_addresses='' -c shared_buffers=24MB -c maintenance_work_mem=24MB \
 -c max_parallel_maintenance_workers=0 -c max_connections=8 -c max_wal_size=128MB \
 -c log_min_messages=panic -c log_min_error_statement=panic -c log_statement=none"""
READY = r"""pid=$(head -n 1 "$PGDATA/postmaster.pid")
test "$(awk '/^PPid:/ { print $2 }' /proc/$pid/status)" = 1
exec pg_isready -U postgres -d postgres"""


@contextmanager
def isolated(image, name, keep):
    # Never select a container by Compose name or attach an existing data volume.
    command = ["docker", "run", "--rm", "-d", "--pull=never", "--name", name,
               "--label", "waygon.recovery=" + name, "--network", "none", "--log-driver", "none",
               "--pids-limit", "85", "--memory", "480m", "--memory-swap", "480m", "--cpus", "0.75",
               "--tmpfs", "/docker-entrypoint-initdb.d:rw,nosuid,nodev,noexec,size=1m",
               "--env", "POSTGRES_DB=postgres", "--entrypoint", "sh"]
    if keep:
        command += ["--mount", f"type=volume,src={name},dst=/var/lib/postgresql/data"]
    cid = run(*command, image, "-ec", START)
    require(re.fullmatch("[0-9a-f]{64}", cid), "Could not identify the recovery container.")
    try:
        for _ in range(90):
            status = sp.run(["docker", "exec", cid, "sh", "-ec", READY],
                            stdout=sp.DEVNULL, stderr=sp.DEVNULL, timeout=10)
            if status.returncode == 0:
                break
            require(inspect(cid, "{{.State.Running}}") == "true", "Recovery database stopped.")
            time.sleep(1)
        else:
            raise BackupError("Recovery database did not become ready.")
        yield cid
    finally:
        run("docker", "stop", "--time", "30", cid)
        for _ in range(50):
            if not run("docker", "ps", "-aq", "--filter", "id=" + cid):
                break
            time.sleep(0.2)
        else:
            raise BackupError(f"Check cleanup of {name}.")


def load_databases(bundle, meta, cid):
    # initdb owns the postgres role. Retain its exported ALTER ROLE (including
    # the original password verifier) and skip only its duplicate CREATE.
    roles = bundle.read("roles.sql", meta["files"]["roles.sql"])
    create = b"\nCREATE ROLE postgres;\n"
    require(roles.count(create) == 1, "Unexpected PostgreSQL role dump.")
    run(*psql(cid, "postgres"), data=roles.replace(create, b"\n", 1))

    def sql(database, statement):
        data = ("BEGIN READ ONLY;\n" + statement + "\nROLLBACK;\n").encode()
        return run(*psql(cid, database), data=data, timeout=240).splitlines()

    require(sql("postgres", ROLES) == meta["roles"], "Restored roles differ.")
    for name, filename in DATABASES.items():
        command = ["docker", "exec", "-i", cid, "pg_restore", "-U", "postgres", "-w",
                   "--create", "--exit-on-error", "-d", "postgres"]
        with process(command, f"Restore failed for {name}. Check the image and disk space.",
                     stdin=sp.PIPE, stdout=sp.DEVNULL) as child:
            bundle.decrypt(filename, child.stdin, meta["files"][filename])
            child.stdin.close()
        actual = counts(sql(name, COUNTS))
        expected = meta["databases"][name]
        require(all(value == expected[key] for key, value in actual.items()),
                f"Restored table or large-object counts differ in {name}.")
        require(sql(name, "SELECT count(*) FROM pg_index WHERE NOT indisvalid;") == ["0"],
                f"Invalid indexes in {name}.")
    require(sql("open_wagon", ACCESS) == ["t|t|f|f"], "Unexpected restored access grants.")
    require(sql("open_wagon", POSTGIS) == [meta["postgis"]], "PostGIS versions differ.")
    require(sql("open_wagon", "SELECT count(*) FROM public.ride_place_points;") == ["0"],
            "Unexpected temporary coordinates in the archive.")
    require(sql("open_wagon_identity", "SELECT count(*) FROM realm WHERE name='waygon';") == ["1"],
            "Missing Waygon realm.")


def restore(bundle, meta, keep=False):
    # The archive is never allowed to choose an executable Docker image.
    image = run("docker", "image", "inspect", "-f", "{{.Id}}", "waygon-postgis:16")
    require(re.fullmatch("sha256:[0-9a-f]{64}", image), "Build the Waygon PostGIS image first.")
    config = bundle.read("configuration.tar", meta["files"]["configuration.tar"])
    unpack_config(config)
    name = "waygon-recovery-" + secrets.token_hex(12)
    directory = Path.home() / ".local/share/waygon/recoveries" / name
    created = False
    try:
        if keep:
            directory.mkdir(mode=0o700, parents=True)
            created = True
            unpack_config(config, directory)
            run("docker", "volume", "create", "--label", "waygon.recovery=" + name, name)
            label = run("docker", "volume", "inspect", "-f",
                        '{{index .Labels "waygon.recovery"}}', name)
            require(label == name, "Refusing to attach an existing volume.")
        with isolated(image, name, keep) as cid:
            load_databases(bundle, meta, cid)
    except BaseException:
        if created:
            shutil.rmtree(directory)
            if run("docker", "volume", "ls", "-q", "--filter", "label=waygon.recovery=" + name) == name:
                run("docker", "volume", "rm", name)
        raise
    if keep:
        return name, directory
