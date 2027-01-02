#!/usr/bin/env python3
"""Prepare Waygon and configure optional services on this host. No deployment or activation on setup."""

import argparse
from contextlib import closing, contextmanager, nullcontext
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys

from service_config import (ConfigError, FIELDS, SWITCHES, ServiceEnv, read_activation,
                            read_private, unique, validate, write_private)
from provision_services import STRIPE_EVENTS, STRIPE_WEBHOOK_PATH, STRIPE_WEBHOOK_VERSION, hidden, provision
from reset_services import reset
from setup_display import SetupDisplay, SkipStep, display
from setup_google import GoogleSession
from setup_env import ROOT, initialize, read_settings


PRODUCTION_DIR = Path("/opt/waygon-providers")
SERVICES = {
    "maps": "maps", "push": "firebase", "stripe": "stripe", "sms": "twilio",
    "email": "sendgrid", "resend": "resend", "smtp": "smtp", "stripe-live": "stripe-live",
}
LABELS = {
    "maps": "Google Maps", "firebase": "Firebase · Driver push", "twilio": "Twilio SMS",
    "stripe": "Stripe sandbox", "stripe-live": "Stripe live", "sendgrid": "Twilio SendGrid",
    "resend": "Resend", "smtp": "SMTP",
}


def providers(name):
    if name == "google":
        return ["maps", "firebase"]
    return [SERVICES[name]] if name else list(SERVICES.values())


def keep_private():
    """Check the Git boundary before writing the first secret, including on upgrades."""
    if not (ROOT / ".git").exists():
        return
    paths = ["env/.env", "env/.env.keycloak", "env/.env.production", "env/providers/services.env",
             "env/providers/activation.json", "env/providers/summary.txt", "env/providers/email-dns-records.txt"]
    tracked = subprocess.run(["git", "ls-files", "--", *paths], cwd=ROOT, capture_output=True)
    ignored = subprocess.run(["git", "check-ignore", "--", *paths], cwd=ROOT, capture_output=True)
    if tracked.returncode or tracked.stdout or ignored.returncode or len(ignored.stdout.splitlines()) != len(paths):
        raise ConfigError("Private Waygon files must be untracked and ignored by Git.")


@contextmanager
def installation(write, *, create=True):
    production = (ROOT / "env/.env.production").is_file()
    directory = PRODUCTION_DIR if production else ROOT / "env/providers"
    if production and (ROOT != Path("/opt/waygon-production") or socket.gethostname().split(".")[0] != "waygon"):
        raise ConfigError("Use the dedicated Waygon host for production. Keep the production marker out of development.")
    if directory.is_symlink() or (directory.exists() and
            (not directory.is_dir() or directory.stat().st_mode & (0o027 if production else 0o077))):
        raise ConfigError(f"Use a private directory at {directory}.")
    if not write:
        yield directory, production
        return
    keep_private()
    lock = ROOT / "env/.deploy.lock"
    if lock.is_symlink() or (ROOT / "env").is_symlink():
        raise ConfigError("Check the env directory and deploy lock.")
    with lock.open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ConfigError("Another setup or deployment is running. Try again after it finishes.") from None
        if create and not directory.exists():
            directory.mkdir(mode=0o700)
            if production:
                os.chown(directory, 0, 65532)
                directory.chmod(0o750)
        yield directory, production


def dispatch_origin(production):
    path = ROOT / ("env/.env.production" if production else "env/.env")
    values = read_settings(path)
    default = "" if production else "http://127.0.0.1:" + values.get("PORT", "8190")
    origin = values.get("DISPATCH_ORIGIN", default)
    match = re.fullmatch(r"(?:https://[A-Za-z0-9][A-Za-z0-9.-]*|http://127\.0\.0\.1)(?::([0-9]{1,5}))?", origin)
    if (not match or match[1] and not 0 < int(match[1]) <= 65535
            or production and not origin.startswith("https://")):
        raise ConfigError("Check the Dispatch origin and port. Use HTTPS or local HTTP on 127.0.0.1.")
    return origin


def guidance(ui, provider, origin, production):
    """Show the resources for this step without opening a browser or contacting a provider."""
    if provider == "maps":
        ui.note("Use a Google Cloud project with billing enabled for Maps.")
        ui.note("Allow only Maps JavaScript, Places (New) and Routes.")
        ui.note(f"Restrict the browser key to {origin}/*")
        ui.resources(("Google Cloud", "https://console.cloud.google.com/"),
                     ("Billing", "https://console.cloud.google.com/billing"),
                     ("API keys", "https://console.cloud.google.com/apis/credentials"))
    elif provider == "firebase":
        ui.note("Use the Driver app’s Firebase project for Cloud Messaging.")
        ui.note("The server needs a dedicated sender. The phone uses its own client settings.")
        ui.resources(("Firebase console", "https://console.firebase.google.com/"))
    elif provider.startswith("stripe"):
        mode = "live" if provider == "stripe-live" else "test"
        ui.note(f"Restricted {mode} key · Checkout in CAD · Version {STRIPE_WEBHOOK_VERSION}")
        endpoint = "https://api.waygon.dev" if production else origin
        ui.note(f"Webhook URL  {endpoint}{STRIPE_WEBHOOK_PATH}")
        ui.note("Events  " + ", ".join(STRIPE_EVENTS))
        if not origin.startswith("https://"):
            ui.note("Local signatures can be checked. Checkout needs HTTPS.")
        ui.resources(("API keys", "https://dashboard.stripe.com/apikeys"),
                     ("Webhooks", "https://dashboard.stripe.com/webhooks"))
    elif provider == "twilio":
        ui.note("Use a restricted messaging key and an approved number or Messaging Service SID.")
        ui.note("Keep the account Auth Token out of this setup.")
        ui.resources(("Twilio console", "https://console.twilio.com/"))
    elif provider == "sendgrid":
        ui.note("Verify your sending domain or address and use a Mail Send key.")
        ui.resources(("Sender authentication", "https://app.sendgrid.com/settings/sender_auth"),
                     ("API keys", "https://app.sendgrid.com/settings/api_keys"))
    elif provider == "resend":
        ui.note("Use a verified address and a sending-only API key.")
        ui.resources(("API keys", "https://resend.com/api-keys"))
    else:
        ui.note("Use a TLS relay on port 465 or STARTTLS on port 587.")


def firebase_data(path):
    try:
        raw = read_private(Path(path).expanduser())
        return json.dumps(json.loads(raw, object_pairs_hook=unique), separators=(",", ":"))
    except (OSError, ValueError, ConfigError, RuntimeError):
        raise ConfigError("Check the Firebase sender JSON file and its private permissions.") from None


def collect(provider, from_env, ui=None):
    data = {}
    for name, field in FIELDS[provider].items():
        if from_env:
            value = os.environ.get(field.env, "")
            if provider == "firebase":
                if value:
                    value = json.dumps(json.loads(value, object_pairs_hook=unique), separators=(",", ":"))
                elif field.env not in os.environ and os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
                    value = firebase_data(os.environ["GOOGLE_APPLICATION_CREDENTIALS"])
        elif provider == "firebase":
            path = ui.ask("Path to the private Firebase sender JSON file").strip()
            ui.note("Checking private file permissions and reading the sender identity")
            value = firebase_data(path)
        else:
            value = hidden(field, ui=ui)
        data[name] = value
    if ui:
        ui.note("Checking the project, sender address and private signing key" if provider == "firebase"
                else f"Checking the {LABELS[provider]} credential formats")
    try:
        validate(provider, data)
    except ValueError:
        raise ConfigError("Check the complete set of values for " + LABELS[provider] + ".") from None
    return data


def valid(provider, data):
    try:
        validate(provider, data)
        return True
    except ValueError:
        return False


def report(env, active, origin, production, only=None, *, require_selected=True):
    lines = ["Waygon service configuration (local checks only)"]
    errors = False
    for provider in providers(only):
        channel, mode = SWITCHES[provider]
        on = active.get(channel) == mode
        data = env.credentials(provider, legacy=production)
        if data is None:
            required = on or bool(only and require_selected)
            state = "missing" if required else "optional, off"
            errors |= required
        elif provider == "stripe-live" and not production:
            state = "remove live credentials from development"
            errors = True
        elif not valid(provider, data):
            state = "invalid or incomplete"
            errors = True
        elif provider.startswith("stripe") and not origin.startswith("https://"):
            state = "keys saved, Checkout needs HTTPS"
            errors |= on
        else:
            state = "configured, " + ("enabled" if on else "off")
        lines.append(f"  {LABELS[provider]:23} {state}")
    return "\n".join(lines) + "\n", errors


def service_action(ui, provider, args, origin):
    if args.only:
        return "p" if args.provision else "y"
    choices = [("s", "Skip this service"), ("y", "Use existing credentials")]
    if provider not in {"resend", "smtp"} and (not provider.startswith("stripe") or origin.startswith("https://")):
        choices.append(("p", "Set up with the provider"))
    choices.append(("q", "Finish setup"))
    return ui.choose(f"Configure {LABELS[provider]}?", choices)


def setup(args, directory, production, env, active, origin, ui=None, google=None):
    if ui:
        ui.note("Preparing private service settings and reading activation switches")
    if not (directory / "activation.json").exists():
        write_private(directory / "activation.json", "{}\n", server=production)
    if not env.path.exists():
        write_private(env.path, (ROOT / "env/services.env.example").read_text())
        env = ServiceEnv(env.path)
    if args.only == "stripe-live" and not production:
        raise ConfigError("Keep live Stripe credentials on the production host.")
    if ui:
        ui.end()
    elif not args.from_env:
        return env

    targets = [p for p in providers(args.only) if production or p != "stripe-live"]
    # Validate the full group before writing anything in a non-interactive import.
    imported = {}
    if args.from_env:
        for provider in targets:
            imported[provider] = collect(provider, True)
            known = env.credentials(provider, legacy=production)
            if known is not None and known != imported[provider] and not args.replace:
                raise ConfigError(f"{LABELS[provider]} already has credentials. Use REPLACE=1 to rotate them.")
    for index, provider in enumerate(targets, 1):
        label = LABELS[provider]
        if ui:
            ui.start(label, progress=f"{index}/{len(targets)}" if len(targets) > 1 else None)
            ui.note("Looking for saved credentials")
        known = env.credentials(provider, legacy=production)
        if args.from_env:
            data = imported[provider]
        else:
            if known is not None and not args.replace:
                if valid(provider, known):
                    ui.end(detail="Already configured")
                else:
                    name = next(name for name, value in SERVICES.items() if value == provider)
                    ui.note(f"Replace incomplete settings with make setup ONLY={name} REPLACE=1")
                    ui.end("failed", "Incomplete settings")
                continue
            guidance(ui, provider, origin, production)
            try:
                action = service_action(ui, provider, args, origin)
                if action == "q":
                    ui.end("skipped", "Finished early")
                    break
                if action == "s":
                    raise SkipStep("Skipped")
                if action == "p":
                    data = provision(provider, directory, origin, production, ui=ui, google=google)
                else:
                    data = collect(provider, False, ui)
            except SkipStep as skipped:
                ui.end("skipped", str(skipped))
                continue
        # A deliberate migration can use the same values as a legacy file.
        if known == data and (not args.replace or env.credentials(provider) is not None):
            if ui:
                ui.end(detail="Unchanged")
            continue
        if ui:
            ui.note("Validating the complete group and saving only the server credentials")
        env = env.save(provider, data)
        if ui:
            ui.note("Updating the private summary without any secret values")
        write_private(directory / "summary.txt", report(env, active, origin, production)[0])
        if ui:
            ui.end(detail="Saved")
        else:
            print(f"Saved {label}. Activation unchanged.")
    return env


def switch(args, env, active, origin, production):
    provider = SERVICES[args.service]
    channel, mode = SWITCHES[provider]
    if args.command == "enable":
        if not valid(provider, env.credentials(provider, legacy=production)):
            raise ConfigError("Configure the requested service before enabling it.")
        if provider.startswith("stripe") and not origin.startswith("https://"):
            raise ConfigError("Checkout requires an HTTPS Dispatch origin.")
        if provider == "stripe-live" and not production:
            raise ConfigError("Live Checkout is production-only.")
        if active.get(channel) == mode:
            return
        active[channel] = mode
    elif active.get(channel) == mode:
        active.pop(channel)
    else:
        return
    write_private(env.path.with_name("activation.json"), json.dumps(active, indent=2) + "\n", server=production)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    configure = commands.add_parser("setup", help="Initialize the stack and save optional credentials.")
    check = commands.add_parser("check", help="Check the saved files offline, without changing anything.")
    clear = commands.add_parser("reset", help="Clear all optional service settings after interactive confirmation.")
    clear.add_argument("--preview", action="store_true", help="Show affected files without changing anything.")
    for command in (configure, check):
        command.add_argument("--only", choices=[*SERVICES, "google"], help="Select one service. Google includes maps and push.")
    configure.add_argument("--from-env", action="store_true", help="Import a complete --only group from the current environment.")
    configure.add_argument("--provision", action="store_true", help="Interactively configure the selected vendor account.")
    configure.add_argument("--replace", action="store_true", help="Replace the selected service's complete credential set.")
    configure.add_argument("--non-interactive", action="store_true", help="Prepare core settings without prompting.")
    for action in ("enable", "disable"):
        command = commands.add_parser(action, help=f"Explicitly {action} a service on the next server start.")
        command.add_argument("service", choices=SERVICES)
    args = parser.parse_args()
    if args.command == "setup":
        if (args.from_env or args.replace or args.provision) and not args.only:
            parser.error("--from-env, --provision and --replace require --only")
        if args.provision and (not sys.stdin.isatty() or args.from_env or args.non_interactive):
            parser.error("--provision requires an interactive terminal and cannot import environment credentials")
        if args.provision and args.only in {"smtp", "resend"}:
            parser.error("Use existing credentials for SMTP or Resend.")
    os.umask(0o077)
    write = args.command != "check" and not getattr(args, "preview", False)
    interactive = (args.command == "setup" and sys.stdin.isatty()
                   and not args.non_interactive and not args.from_env)
    if args.command == "setup" and not interactive:
        print(SetupDisplay.heading)
    with (display() if interactive else nullcontext()) as ui, \
            installation(write, create=args.command != "reset") as (directory, production):
        if ui:
            ui.start("Production settings" if production else "Local settings")
            ui.note("Checking the installation and private directories")
        initialize(production, check=args.command != "setup", progress=ui.note if ui else None)
        if args.command == "reset":
            reset(directory, production, args.preview)
            return 0
        origin = dispatch_origin(production)
        env = ServiceEnv(directory / "services.env")
        active = read_activation(directory / "activation.json")
        if args.command == "setup":
            # This directory holds only public postal data. A new production
            # bind mount must be traversable by the non-root server process.
            maps = ROOT / "env/map"
            if maps.is_symlink() or (maps.exists() and not maps.is_dir()):
                raise ConfigError("Use a regular directory for env/map.")
            if not maps.exists():
                maps.mkdir()
                maps.chmod(0o755)
            with closing(GoogleSession()) as google:
                env = setup(args, directory, production, env, active, origin, ui, google)
            if ui:
                ui.start("Review settings")
                ui.note("Checking saved credentials and service selections offline")
        elif args.command != "check":
            switch(args, env, active, origin, production)
        # Interactive setup may deliberately skip a selected service. Checks still require it.
        only = getattr(args, "only", None)
        summary, errors = report(env, active, origin, production, only, require_selected=ui is None)
        if not ui:
            print(summary, end="")
        if args.command != "check":
            full = report(env, active, origin, production)[0] if only else summary
            path = directory / "summary.txt"
            if not path.exists() or read_private(path) != full:
                write_private(path, full)
            if ui:
                if errors:
                    ui.note("Run make setup-check to review incomplete or invalid settings.")
                    ui.end("failed", "Some settings need attention")
                else:
                    ui.end()
                    ui.show_heading(ui.complete)
                ui.line("Service switches are unchanged. No services were restarted.", "dim")
                ui.line("Run make setup-check to review settings. See SETUP.md for activation.", "dim")
                return int(errors)
            print(f"Settings saved in {directory}. No services were restarted.")
            if args.command == "setup" and not production:
                print("Run make server to start local Dispatch.")
            print("See SETUP.md for activation and how to apply changes to a running server.")
            if args.command == "setup" and not errors:
                print(f"{SetupDisplay.heading} - {SetupDisplay.complete}")
        return int(errors)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyboardInterrupt, EOFError):
        sys.exit("\nSetup stopped. Completed services are saved. Run make setup to resume.")
    except ConfigError as error:
        sys.exit(str(error))
    except (OSError, ValueError):
        sys.exit("Could not read or write the private configuration. Check file contents and permissions.")
