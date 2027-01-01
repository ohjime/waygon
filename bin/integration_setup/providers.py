"""Build the same narrowly scoped argument lists for preview and execution."""
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import NamedTuple

from .profile import MAPS, Problem, account, fingerprint, require, unique


APIS = {
    "maps-browser": ("maps-backend.googleapis.com", "places.googleapis.com", "routes.googleapis.com"),
    "maps-android": ("maps-android-backend.googleapis.com",),
    "messaging": ("fcm.googleapis.com", "iam.googleapis.com"),
    "storage": ("storage.googleapis.com", "iam.googleapis.com"),
}
PERMISSIONS = {
    "messaging": ("cloudmessaging.messages.create",),
    "storage": ("storage.objects.create", "storage.objects.get"),
}
PREFIX = "dispatch/images/v1/"
GOOGLE = ("create-project", "enable-apis")
IAM = ("create-identity", "create-role", "bind-role", "issue-key")
STEPS = {
    "maps-browser": GOOGLE + ("create-key",),
    "maps-android": GOOGLE + ("create-key",),
    "messaging": GOOGLE + ("add-firebase", "create-app") + IAM,
    "storage": GOOGLE + ("create-bucket",) + IAM,
    "twilio": ("create-service",),
}
# Keep inspection explicitly read-only even if a provisioning recipe changes.
# Neither credential export command belongs in this list.
INSPECTION = (
    ("gcloud", "services", "list", "--enabled"),
    ("gcloud", "services", "api-keys", "describe"),
    ("gcloud", "iam", "service-accounts", "describe"),
    ("gcloud", "iam", "roles", "describe"),
    ("gcloud", "projects", "get-iam-policy"),
    ("gcloud", "projects", "describe"),
    ("gcloud", "storage", "buckets", "describe"),
    ("gcloud", "storage", "buckets", "get-iam-policy"),
    ("firebase", "apps:list", "ANDROID"),
    ("twilio", "api:messaging:v1:services:list"),
    ("twilio", "api:core:incoming-phone-numbers:list"),
)


class Call(NamedTuple):
    argv: tuple
    check: str = ""


def object_condition(bucket):
    return f"resource.name.startsWith('projects/_/buckets/{bucket}/objects/{PREFIX}')"


def commands(name, cfg, step, fetch=False):
    """At most one provider mutation. Reads before writes are safety checks."""
    if step == "stage" and (not fetch or name in ("storage", "twilio")):
        return []
    require(step in ("inspect", "stage") or step in STEPS[name],
            f"Unsupported operation for {name}.")
    if name == "twilio":
        is_service = cfg["sender"] == "service"
        require(step == "inspect" or is_service, "A number cannot be provisioned by this tool.")
        resource = "api:messaging:v1:services" if is_service else "api:core:incoming-phone-numbers"
        flags = ("-p", cfg["profile"], "-o", "json")
        calls = [Call(("twilio", resource + ":list", "--limit", "100", *flags), "twilio")]
        if step == "create-service":
            calls.append(Call(("twilio", resource + ":create", "--friendly-name", cfg["service_name"], *flags)))
        return calls

    project = cfg["project"]

    def cloud(*args, check=""):
        return Call(("gcloud", *args, "--project=" + project, "--quiet", "--format=json"), check)

    def firebase(*args, check=""):
        return Call(("firebase", *args, "--project=" + project, "--non-interactive", "--json"), check)

    if step == "create-project":
        return [Call(("gcloud", "projects", "create", project, "--no-enable-cloud-apis", "--quiet"))]
    if step == "enable-apis":
        extra = ("apikeys.googleapis.com",) if name in MAPS else ()
        return [cloud("services", "enable", *APIS[name], *extra)]
    services = [cloud("services", "list", "--enabled", check="apis")] if step == "inspect" else []
    if name in MAPS:
        keys = ("services", "api-keys")
        key = cfg["key_id"]
        if step == "create-key":
            require(re.fullmatch(r"[a-z][a-z0-9-]{1,61}[a-z0-9]", key)
                    and not re.fullmatch(r"[a-f0-9-]{36}", key), "Use a new readable key ID.")
            restriction = ("--allowed-referrers=" + cfg["origin"] + "/*" if name == "maps-browser"
                           else f"--allowed-application=sha1_fingerprint={cfg['sha1']},package_name={cfg['package']}")
            targets = ["--api-target=service=" + api for api in APIS[name]]
            return [cloud(*keys, "create", "--key-id=" + key, restriction, *targets)]
        calls = [cloud(*keys, "describe", key, "--location=global", check="restrictions")]
        if step == "stage":
            calls.append(cloud(*keys, "get-key-string", key, "--location=global", check="client-key"))
        return services + calls

    if step == "add-firebase":
        return [firebase("projects:addfirebase", project)]
    app = firebase("apps:list", "ANDROID", check="apps")
    if step == "create-app":
        return [app, firebase("apps:create", "ANDROID", cfg["package"], "--package-name", cfg["package"])]
    if step == "stage":
        return [app, firebase("apps:sdkconfig", "ANDROID", "<matched-app-id>", check="client-app")]
    if step == "create-bucket":
        return [cloud("storage", "buckets", "create", "gs://" + cfg["bucket"],
                      "--location=" + cfg["location"], "--uniform-bucket-level-access",
                      "--public-access-prevention")]
    if step == "create-identity":
        return [cloud("iam", "service-accounts", "create", cfg["identity"])]
    if step == "create-role":
        return [cloud("iam", "roles", "create", cfg["role"], "--title=" + cfg["role"],
                      "--permissions=" + ",".join(PERMISSIONS[name]), "--stage=GA")]

    email = account(cfg)
    checks = services + [
        cloud("iam", "service-accounts", "describe", email, check="principal"),
        cloud("iam", "roles", "describe", cfg["role"], check="role"),
        cloud("projects", "get-iam-policy", project, check="project-policy"),
    ]
    binding = ("--member=serviceAccount:" + email, f"--role=projects/{project}/roles/{cfg['role']}")
    if name == "storage":
        bucket = cfg["bucket"]
        checks += [cloud("projects", "describe", project, check="owner"),
                   cloud("storage", "buckets", "describe", "gs://" + bucket, "--raw", check="bucket"),
                   cloud("storage", "buckets", "get-iam-policy", "gs://" + bucket, check="bucket-policy")]
        grant = cloud("storage", "buckets", "add-iam-policy-binding", "gs://" + bucket, *binding,
                      "--condition=title=PrivateImageObjects,expression=" + object_condition(bucket))
    else:
        grant = cloud("projects", "add-iam-policy-binding", project, *binding, "--condition=None")
        if step == "inspect":
            checks.append(app)
    if step == "bind-role":
        checks.append(grant)
    if step == "issue-key":
        checks.append(cloud("iam", "service-accounts", "keys", "create", "credential.json",
                            "--key-file-type=json", "--iam-account=" + email, check="issued"))
    return checks


def matches_maps(name, cfg, rules):
    targets = rules.get("apiTargets", [])
    if any(set(target) != {"service"} for target in targets):
        return False
    if sorted(target["service"] for target in targets) != sorted(APIS[name]):
        return False
    if name == "maps-browser":
        return (set(rules) == {"apiTargets", "browserKeyRestrictions"} and
                rules["browserKeyRestrictions"] == {"allowedReferrers": [cfg["origin"] + "/*"]})
    if set(rules) != {"apiTargets", "androidKeyRestrictions"}:
        return False
    apps = rules["androidKeyRestrictions"]["allowedApplications"]
    return (len(apps) == 1 and apps[0]["packageName"] == cfg["package"]
            and fingerprint(apps[0]["sha1Fingerprint"]) == cfg["sha1"])


def verify(check, data, name, cfg, step, state):
    """Fail closed on unrecognized provider output. Never echo a provider value."""
    if check == "apis":
        return isinstance(data, list) and set(APIS[name]) <= {api["config"]["name"] for api in data}
    if check == "restrictions":
        return matches_maps(name, cfg, data["restrictions"])
    if check == "client-key":
        state["content"] = data["keyString"].encode()
        return True
    if check == "apps":
        apps = data["result"]
        if not isinstance(apps, list) or not all(a.get("packageName") for a in apps):
            return False
        matches = [a["appId"] for a in apps if a["packageName"] == cfg["package"]]
        if step == "create-app":
            return not matches
        if len(matches) != 1 or not re.fullmatch(r"1:[0-9]+:android:[0-9a-f]+", matches[0]):
            return False
        state["app_id"] = matches[0]
        return True
    if check == "client-app":
        state["content"] = data["result"]["fileContents"].encode()
        return True
    if check == "principal":
        return data["email"] == account(cfg) and not data.get("disabled")
    if check == "role":
        return (data["name"] == f"projects/{cfg['project']}/roles/{cfg['role']}"
                and not data.get("deleted") and data.get("stage") != "DISABLED"
                and set(data["includedPermissions"]) == set(PERMISSIONS[name]))
    if check in ("project-policy", "bucket-policy"):
        # A role definition alone says nothing about the principal's grants.
        # Never add a second grant or issue a key for a directly overprivileged identity.
        member = "serviceAccount:" + account(cfg)
        if "bindings" not in data and not data.get("etag"):
            return False
        direct = [b for b in data.get("bindings", []) if member in b["members"]]
        if step == "bind-role" or (name == "storage" and check == "project-policy"):
            return not direct
        if len(direct) != 1 or direct[0]["role"] != f"projects/{cfg['project']}/roles/{cfg['role']}":
            return False
        if name == "messaging":
            return "condition" not in direct[0]
        expected = object_condition(cfg["bucket"])
        return direct[0]["condition"]["expression"] in (expected, expected.replace("'", '"'))
    if check == "owner":
        state["owner"] = str(data["projectNumber"])
        return data["projectId"] == cfg["project"] and state["owner"].isdigit()
    if check == "bucket":
        iam = data["iamConfiguration"]
        return (data["name"] == cfg["bucket"] and data["location"].lower() == cfg["location"]
                and str(data["projectNumber"]) == state["owner"]
                and iam["uniformBucketLevelAccess"]["enabled"] is True
                and iam["publicAccessPrevention"] == "enforced")
    if check == "twilio":
        if not isinstance(data, list) or len(data) >= 100:
            return False
        expected = state.get("sender")
        if cfg["sender"] == "number":
            for row in data:
                capabilities = row.get("capabilities", {})
                if capabilities.get("sms", capabilities.get("SMS")) is True:
                    actual = (row.get("accountSid", row.get("account_sid")),
                              row.get("phoneNumber", row.get("phone_number")))
                    if expected is None or expected == actual:
                        return True
            return False
        names = [row.get("friendlyName", row.get("friendly_name")) for row in data]
        if not all(names):
            return False
        if step == "create-service":
            return cfg["service_name"] not in names
        if names.count(cfg["service_name"]) != 1:
            return False
        row = data[names.index(cfg["service_name"])]
        return expected is None or expected == (row.get("accountSid", row.get("account_sid")), row["sid"])
    return False


def run(name, cfg, step, calls, sender=None):
    """A trusted installed CLI runs in an isolated working directory with no TTY or shell."""
    if step == "inspect":
        require(all(any(c.argv[:len(prefix)] == prefix for prefix in INSPECTION) for c in calls),
                "Inspection permits metadata reads only.")
    # Use local authenticated CLI profiles. Avoid ambient tokens, credentials for
    # unrelated services and environment overrides of the target or endpoint.
    allowed = ("HOME", "USER", "PATH", "LANG", "LC_ALL", "TMPDIR", "XDG_CONFIG_HOME",
               "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS",
               "CLOUDSDK_CONFIG", "CLOUDSDK_ACTIVE_CONFIG_NAME")
    env = {k: os.environ[k] for k in allowed if k in os.environ}
    env.update(CLOUDSDK_CORE_DISABLE_FILE_LOGGING="true", CLOUDSDK_CORE_LOG_HTTP="false",
               CLOUDSDK_CORE_DISABLE_USAGE_REPORTING="true", CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK="true",
               NO_COLOR="1", CI="true")
    state = {"sender": sender} if sender else {}
    with tempfile.TemporaryDirectory() as cwd:
        for call in calls:
            tool = call.argv[0]
            executable = shutil.which(tool)
            require(executable and os.path.isabs(executable), f"Missing trusted {tool} on PATH. See manual setup.")
            args = [state["app_id"] if arg == "<matched-app-id>" else arg for arg in call.argv[1:]]
            try:
                result = subprocess.run([executable, *args], cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120, check=True)
                if call.check == "issued":
                    path = Path(cwd) / "credential.json"
                    require(not path.is_symlink() and path.is_file(), "Missing credential output.")
                    state["content"] = path.read_bytes()
                elif call.check:
                    data = json.loads(result.stdout, object_pairs_hook=unique)
                    require(verify(call.check, data, name, cfg, step, state),
                            f"{name} check failed ({call.check}). Review the target and configuration.")
            except (OSError, subprocess.SubprocessError, KeyError, TypeError, AttributeError,
                    ValueError, RecursionError):
                raise Problem(f"{tool} failed or returned unexpected data for {name}. Check CLI access and version.") from None
    return state
