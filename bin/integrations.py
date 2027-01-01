"""Prepare integrations on the operator's Mac. See docs/integrations.md."""
import argparse
import getpass
import os
from pathlib import Path
import shlex
import sys
import warnings

from integration_setup import providers, remote, staging
from integration_setup.profile import FIELDS, MAPS, Problem, consistent, load, require


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse's default error echoes unrecognized values, including pasted credentials.
        self.exit(2, "Invalid arguments. Use --help. Never supply secrets on the command line.\n")


def options(argv):
    p = Parser(description=__doc__, allow_abbrev=False)
    p.add_argument("mode", choices=("fresh", "change"))
    p.add_argument("profile", type=Path, help="Public JSON description of the requested integrations")
    p.add_argument("--current", type=Path, help="Required for change. Public profile of the current installation")
    p.add_argument("--only", choices=FIELDS, help="Limit the plan to one integration")
    steps = sorted({step for actions in providers.STEPS.values() for step in actions})
    p.add_argument("--step", default="plan", choices=["plan", "inspect", "enter", "validate", "stage",
                                                      *remote.STEPS, *steps],
                   help="Select one operation. Default is offline planning")
    remote.arguments(p)
    p.add_argument("--inputs", type=Path, help="Private operator directory with the documented input filenames")
    p.add_argument("--out", type=Path, help="New private candidate directory for stage")
    p.add_argument("--fetch-clients", action="store_true",
                   help="During stage, retrieve selected Maps and Android client inputs via CLI")
    p.add_argument("--run", action="store_true", help="Run this step after review. Without it, preview only")
    args = p.parse_args(argv)
    remote.validate(args)
    require((args.mode == "change") == bool(args.current), "Change requires --current. Fresh omits it.")
    require(not args.run or args.step != "plan", "Choose a specific step before --run.")
    require((args.step == "stage") == bool(args.out), "Specify --out only and always for stage.")
    require(not args.fetch_clients or args.step == "stage", "--fetch-clients applies only to stage.")
    require(not args.inputs or args.step in ("enter", "validate", "stage", "issue-key", "inspect"),
            "This step does not take private inputs.")
    return args


def describe(name, cfg, current):
    print(f"\n{name}")
    before = current.get(name, {})
    for field in sorted(before.keys() | cfg.keys()):
        old, new = before.get(field), cfg.get(field)
        text = f"{old} -> {new or '(removed)'}" if old and old != new else new
        print(f"  {field} = {text}")
    if current and not before:
        print("  Adding a previously unconfigured integration.")
    if before and before.get("package") != cfg.get("package"):
        print("  WARNING  A different Android package needs a separate app installation.")
    if name == "messaging":
        print("  Confirm the app package, sender number, dedicated identity and signing continuity.")
        if before and before["project"] != cfg["project"]:
            print("  STOP before cutover. Preserve the original sender and registrations.")
            print("  Historical project backfill and sender coexistence require a separate migration review.")
    elif name == "storage":
        print(f"  Private object prefix = {providers.PREFIX}  Check inherited access separately.")
        if before and before["bucket"] != cfg["bucket"]:
            print("  STOP before switching. Existing objects and brand assets are not copied.")
    elif name == "twilio":
        print("  Manually verify account, restricted API key, sender ownership and registration.")
    else:
        print("  Confirm billing, quota headroom and matching client restrictions.")


def review(args):
    current = load(args.current) if args.current else {}
    items = load(args.profile)
    if args.only:
        require(args.only in items, "The selected integration is absent from this profile.")
        items = {args.only: items[args.only]}
    consistent(current | items)
    step = args.step
    if step not in ("plan", "inspect", "validate", "stage", *remote.STEPS):
        require(len(items) == 1, "Choose just one integration with --only for provider changes.")
    if step == "inspect" and args.inputs:
        require(set(items) == {"twilio"}, "Private inspection is only for --only twilio.")
    if args.fetch_clients:
        require(any(n in (*MAPS, "messaging") for n in items), "No selected client configuration to fetch.")
    print(f"PREVIEW  {args.mode} / {step}")
    if args.mode == "change":
        print("Only selected integrations are in scope. Local files are never replaced.")
    if step in remote.STEPS:
        transfer = remote.Transfer(args, items, current)
        describe(transfer.name, transfer.cfg, current)
        transfer.preview()
        return items, transfer
    calls = {}
    for name, cfg in items.items():
        describe(name, cfg, current)
        if step == "plan":
            steps = providers.STEPS[name]
            if name == "twilio" and cfg["sender"] == "number":
                steps = ()
            print("  Adopt existing resources with inspect, validate and stage.")
            if name in (*MAPS, "twilio"):
                print("  Enter private inputs with enter or supply the files directly.")
            if steps:
                print("  Optional individual provisioning steps  " + ", ".join(steps))
        elif step == "enter":
            require(name in (*MAPS, "twilio"), "Enter accepts Maps or Twilio only.")
            require(args.inputs, "Choose a private --inputs directory.")
            print("  Hidden entry into a new private file  " + staging.INPUTS[name][0])
        elif step != "validate":
            calls[name] = providers.commands(name, cfg, step, args.fetch_clients)
            for command in calls[name]:
                print("  CLI  " + shlex.join(command.argv))
        if step in ("plan", "validate", "stage"):
            needed = list(staging.INPUTS[name])
            if args.fetch_clients and calls[name]:
                needed.pop()
            require(not needed or step == "plan" or args.inputs, "Provide the private --inputs directory.")
            if needed:
                print("  Operator files  " + ", ".join(needed))
            if step != "validate":
                print("  Candidate files  " + ", ".join(staging.layout(name, cfg)))
        if step == "issue-key":
            require(args.inputs, "Choose a private --inputs directory for the new credential.")
            print("  WARNING  Creates a long-lived private key. Keep the old key until separate retirement.")
            print("  New private file  " + staging.INPUTS[name][0])
    if args.out:
        print(f"New directory  {str(args.out.absolute())!r}")
    if args.inputs:
        print(f"Private directory  {str(args.inputs.absolute())!r}")
    if step == "plan" and any(name in remote.SERVER for name in items):
        print("Mac handoff  Select one integration with --only and review ssh-check, upload or rollback with --target.")
    if step == "inspect":
        print("Metadata checks only. They cannot verify effective access, billing or delivery.")
        if args.inputs:
            print("Check the private Twilio account and sender against the selected profile.")
    if step == "add-firebase":
        print("This enrolls the project in Firebase and may provision managed resources.")
    if step in ("create-project", "create-bucket", "enable-apis", "create-service", "create-key"):
        print("Review account, cost and quota prerequisites. No billing changes are requested.")
    if step in ("bind-role", "issue-key"):
        print("Direct bindings are checked. Review group membership and inherited grants manually.")
    print("No activation, data movement between projects, deployment or delivery.")
    return items, calls


def confirm(args, items, transfer=None):
    require(sys.stdin.isatty() and sys.stdout.isatty(), "Run interactively to approve a change.")
    targets = ", ".join(f"{name}@{cfg.get('project') or cfg['profile']}" for name, cfg in items.items())
    phrase = transfer.approval() if transfer else f"{args.step} {targets}"
    require(input(f"Type {phrase!r} to continue, or press Enter to cancel\n> ") == phrase,
            "Cancelled before execution.")


def collect(name, cfg):
    # Never fall back to visible input, even if terminal controls are unavailable.
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            if name in MAPS:
                return staging.maps_key(getpass.getpass("Restricted Maps key: ").encode()) + b"\n"
            labels = ("Account SID", "Restricted key SID", "API secret",
                      "Messaging Service SID" if cfg["sender"] == "service" else "Approved sender number")
            values = {key: getpass.getpass(label + ": ") for key, label in
                      zip(("account", "key", "secret", "from"), labels)}
            return staging.twilio(staging.encoded(values), cfg)
        except getpass.GetPassWarning:
            raise Problem("A terminal with hidden input is required.") from None


def execute(args, items, calls):
    if args.step in remote.STEPS:
        if args.step != "ssh-check":
            confirm(args, items, calls)
        calls.execute()
        return
    if args.inputs:
        staging.private_dir(args.inputs)
    if args.out:
        staging.new_path(args.out)
    if args.step in ("enter", "issue-key"):
        name = next(iter(items))
        destination = args.inputs / staging.INPUTS[name][0]
        staging.new_path(destination)
    if args.step not in ("validate", "inspect"):
        confirm(args, items)
    if args.step == "enter":
        staging.write_new(destination, collect(name, items[name]))
        print("New private input saved. No provider CLI used.")
        return
    sender = None
    if args.step == "inspect" and args.inputs:
        sender = staging.sender_identity(args.inputs, items["twilio"])
    fetched = {name: providers.run(name, items[name], args.step, steps, sender)
               for name, steps in calls.items() if steps}
    if args.step == "issue-key":
        staging.write_new(destination, staging.identity(fetched[name]["content"], items[name]))
    if args.step in ("validate", "stage"):
        files = staging.assemble(items, args.inputs, fetched)
        if args.step == "stage":
            staging.save(args.out, files, items)
            print("Private candidate complete. Keep selectors separate until rollout review.")
        else:
            print("Local format and identity checks passed. Live authorization was not tested.")
    elif args.step == "inspect":
        print("Selected metadata checks passed. Review the remaining manual checks.")
    else:
        print("One provider operation completed. Verify it before planning the next step.")


def main(argv=None):
    args = options(argv)
    items, calls = review(args)
    if not args.run:
        print("Preview only. No provider CLI, SSH, SCP or private input was used.")
        return
    old = os.umask(0o077)
    try:
        execute(args, items, calls)
    finally:
        os.umask(old)


if __name__ == "__main__":
    try:
        main()
    except Problem as error:
        sys.exit(str(error))
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RuntimeError, EOFError, KeyboardInterrupt):
        sys.exit("Stopped. Check input files and permissions. Inspect possible partial results before retrying.")
