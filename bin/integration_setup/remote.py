"""Mac-side, single-file handoff using the operator's installed OpenSSH client."""
from pathlib import Path, PurePosixPath
import re
import secrets
import shlex
import subprocess
import tempfile

from . import staging
from .profile import Problem, decode, require


STEPS = ("ssh-check", "upload", "rollback")
SERVER = ("maps-browser", "messaging", "storage")
OPTIONS = (
    "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oUpdateHostKeys=no",
    "-oRemoteCommand=none", "-oClearAllForwardings=yes", "-oForwardAgent=no",
    "-oForwardX11=no", "-oPermitLocalCommand=no", "-oControlPath=none",
    "-oConnectTimeout=12", "-oConnectionAttempts=1",
)
ERRORS = {
    41: "Wrong server hostname or login UID.",
    42: "Unsafe path, ownership, permissions or file type.",
    43: "Server configuration lock missing or busy.",
    44: "Destination exists. Replacement requires change mode and --replace.",
    45: "Replacement requires an existing destination.",
    46: "Revision already used. Check its status before choosing another label.",
    47: "The installed credential does not match this routing candidate.",
    48: "File changed during transfer or failed integrity verification.",
    49: "Rollback refused. Check the revision, backup and current file.",
}


def target(path):
    with path.open("rb") as f:
        obj = decode(f.read(65537))
    require(isinstance(obj, dict) and set(obj) == {"ssh", "hostname", "directory", "history", "lock", "uid", "gid"},
            "Use the documented SSH target fields and no credentials.")
    for field in ("uid", "gid"):
        require(type(obj[field]) is int and 0 <= obj[field] < 2**32 - 1, "Expected numeric UID and GID.")
    require(re.fullmatch(r"(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9][A-Za-z0-9_.-]{0,252}", obj["ssh"])
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,62}", obj["hostname"]),
            "Specify an SSH alias or user@host and the expected short hostname.")
    paths = []
    for key in ("directory", "history", "lock"):
        path = PurePosixPath(obj[key])
        require(re.fullmatch(r"(?:/[A-Za-z0-9_.-]+){2,}", obj[key]) and str(path) == obj[key]
                and ".." not in path.parts, "Use canonical absolute server paths, without traversal or shell syntax.")
        require(all(p != path and p not in path.parents and path not in p.parents for p in paths),
                "The provider directory, private history and lock must be separate.")
        paths.append(path)
    return obj


def arguments(parser):
    parser.add_argument("--target", type=Path, help="Public JSON describing an explicit SSH destination")
    parser.add_argument("--candidate", type=Path, help="Completed private Mac candidate for upload")
    parser.add_argument("--part", choices=("credential", "routing"), help="One file, default credential")
    parser.add_argument("--revision", help="Unique operator label for this file's rollback record")
    parser.add_argument("--replace", action="store_true", help="Explicitly replace one existing file in change mode")


def validate(args):
    if args.step not in STEPS:
        require(all(v is None for v in (args.target, args.candidate, args.part, args.revision)) and not args.replace,
                "Remote options require ssh-check, upload or rollback.")
        return
    require(args.target, "Specify --target with your own SSH destination.")
    require((args.step == "upload") == bool(args.candidate), "Supply --candidate only for upload.")
    require(not args.replace or (args.step == "upload" and args.mode == "change"),
            "Only a change upload can explicitly replace an existing file.")
    require(args.step != "rollback" or args.mode == "change", "Rollback requires change mode.")
    require((args.step == "ssh-check" and args.revision is None) or
            re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}", args.revision or ""),
            "Choose a short, non-secret --revision label using letters, numbers, dash or underscore.")
    args.part = args.part or "credential"


class Transfer:
    def __init__(self, args, items, current):
        require(len(items) == 1 and next(iter(items)) in SERVER,
                "Select exactly one server integration with --only maps-browser, messaging or storage.")
        self.name, self.cfg = next(iter(items.items()))
        self.host = target(args.target)
        self.args = args
        paths = staging.layout(self.name, self.cfg)
        self.credential = Path(paths[0]).name
        if args.part == "routing":
            paths = [p for p in paths if p.startswith("selectors/")]
            require(paths, "This compatibility slot has no routing file.")
        self.relative = paths[0]
        self.file = Path(self.relative).name
        if args.replace:
            require(self.name in current and self.relative in staging.layout(self.name, current[self.name]),
                    "Replacement requires the matching file in the current profile.")
        self.action = ("replace" if args.replace else "create") if args.step == "upload" else args.step
        self.archive = f"{self.host['history']}/{self.file}.{args.revision or 'check'}"
        self.destination = f"{self.host['ssh']}:{self.host['directory']}/{self.file}"

    def preview(self):
        h = self.host
        print(f"  {self.action.upper()}  {self.destination}")
        print(f"  Expected host  {h['hostname']}   File owner  {h['uid']}:{h['gid']}  mode 0440")
        print(f"  Deployment lock  {h['lock']}")
        if self.args.revision:
            print(f"  Private rollback record  {self.archive}")
        if self.args.candidate:
            print(f"  Mac source  {str(self.args.candidate.absolute() / self.relative)!r}")
        if self.args.part == "routing":
            print("  Routing change. Review the effect on already enabled services before reloading.")
            if self.name == "messaging" and self.args.step == "upload":
                print("  This candidate disables the additional sender. Skip routing for a credential rotation.")
        if self.args.step == "rollback":
            print("  Restore only this revision's previous file or withdraw its first installation.")
        print("  No Android files, activation file, service restart or deployment.")

    def approval(self):
        return f"{self.action} {self.name} {self.destination} {self.args.revision}"

    def ssh(self, phase, nonce, hashes=b""):
        h = self.host
        script = Path(__file__).with_name("transfer.sh").read_text()
        # Only public, validated metadata travels in argv. No executable is installed remotely.
        cmd = shlex.join(("sh", "-c", script, "provider-file", phase, h["hostname"], h["directory"],
                          self.archive, h["lock"], str(h["uid"]), str(h["gid"]), self.file,
                          self.action, self.credential, nonce, self.args.revision or "-"))
        return invoke(["/usr/bin/ssh", "-T", *OPTIONS, h["ssh"], cmd], hashes)

    def execute(self):
        if self.args.step == "ssh-check":
            status = self.ssh("check", "-")
            require(status in (b"present", b"absent", b"matches", b"changed", b"rolled-back", b"incomplete"),
                    "Unexpected SSH status. No provider contents displayed.")
            print("Remote file status  " + status.decode())
            return
        nonce = secrets.token_hex(16)
        if self.args.step == "rollback":
            require(self.ssh("rollback", nonce) == b"restored", "Rollback outcome unknown. Check the revision.")
            print("Previous file state restored. No services restarted.")
            return
        data, hashes = staging.transfer_file(self.args.candidate, self.name, self.cfg, self.relative)
        # Freeze the exact bytes reviewed and validated. SCP never follows an operator-supplied
        # filename or recursively copies a directory. The remote reservation is exclusive.
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "payload"
            staging.write_new(source, data)
            require(self.ssh("prepare", nonce, hashes) == b"ready", "SSH preflight did not return ready.")
            try:
                dest = f"{self.host['ssh']}:{self.archive}/incoming-{nonce}"
                invoke(["/usr/bin/scp", "-B", "-q", "-p", *OPTIONS, str(source), dest])
                require(self.ssh("commit", nonce, hashes) == b"stored", "Upload outcome unknown. Check the revision.")
            except (Problem, KeyboardInterrupt):
                try:
                    require(self.ssh("cleanup", nonce) == b"clean", "Cleanup was not confirmed.")
                except Problem:
                    raise Problem("Transfer interrupted. Cleanup unconfirmed. Inspect the private revision before retrying.") from None
                raise
        print("One remote file installed and verified. Activation and running processes are unchanged.")


def invoke(argv, data=b""):
    try:
        result = subprocess.run(argv, input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=75, check=True)
    except subprocess.CalledProcessError as error:
        reason = ERRORS.get(error.returncode) if argv[0].endswith("/ssh") else None
        raise Problem(reason or "SSH/SCP failed. Check the trusted host, existing access and revision state.") from None
    except (OSError, subprocess.TimeoutExpired):
        raise Problem("SSH/SCP unavailable or timed out. Check the revision before retrying.") from None
    return result.stdout.strip()
