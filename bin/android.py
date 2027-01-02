"""Create a signed ARM64 release without checking generated Android or signing files into Git."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile


ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "src" / "driver"
PRIVATE = ROOT / "env/driver"
KEYS = PRIVATE / "android"
MAPS = KEYS / "maps.key"
FIREBASE = PRIVATE / "firebase/google-services.json"
OUTPUT = ROOT / "output/release"
NAME = "waygon-driver.apk"
REPO = "ohjime/waygon"
PACKAGE = "com.openwagon.mobile"
CONFIG = json.loads((APP / "app.json").read_text())["expo"]
VERSION = CONFIG["version"]
CODE = CONFIG["android"]["versionCode"]
TAG = "driver-v" + VERSION
INPUTS = ("package.json", "package-lock.json", "app.json", "app.config.js", "metro.config.js",
          "firebase.json", "assets", "dev", "modules", "src")


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def capture(*args, cwd=ROOT):
    return subprocess.check_output(args, cwd=cwd, text=True).strip()


def source():
    digest = hashlib.sha256()
    for name in INPUTS:
        entry = APP / name
        for path in sorted(entry.rglob("*")) if entry.is_dir() else [entry]:
            if path.name == ".DS_Store" or (name == "modules" and "build" in path.relative_to(entry).parts):
                continue
            require(not path.is_symlink(), "Symlinks are not allowed in the APK inputs.")
            if path.is_file():
                digest.update(path.relative_to(APP).as_posix().encode() + b"\0")
                digest.update(hashlib.sha256(path.read_bytes()).digest())
    digest.update(hashlib.sha256(Path(__file__).read_bytes()).digest())
    digest.update(hashlib.sha256(FIREBASE.read_bytes()).digest())
    digest.update(hashlib.sha256(MAPS.read_bytes()).digest())
    return digest.hexdigest()


def tools():
    if not os.environ.get("JAVA_HOME") and (Path.home() / "development/jdk17").is_dir():
        os.environ["JAVA_HOME"] = str(Path.home() / "development/jdk17")
        os.environ["PATH"] = os.environ["JAVA_HOME"] + "/bin:" + os.environ["PATH"]
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not sdk:
        sdk = next((str(p) for p in (Path.home() / "development/android-sdk",
                    Path.home() / "Library/Android/sdk", Path("/opt/homebrew/share/android-commandlinetools"))
                    if p.is_dir()), "")
    require(sdk and Path(sdk).is_dir(), "Set ANDROID_HOME to the Android SDK path.")
    os.environ["ANDROID_HOME"] = os.environ["ANDROID_SDK_ROOT"] = sdk
    build = Path(sdk) / "build-tools/37.0.0"
    require((build / "apksigner").exists(), "Install Android build tools 37.0.0.")
    return build


def validate_private():
    for directory in (ROOT / "env", PRIVATE, KEYS, FIREBASE.parent):
        require(not directory.is_symlink(), "Use real project directories for private build inputs.")
    inputs = [KEYS / "driver.pass", KEYS / "driver.p12", FIREBASE, MAPS]
    for path in inputs:
        require(path.is_file() and not path.is_symlink() and not path.stat().st_mode & 0o077,
                "Missing or insecure private build input " + path.name + ". See src/driver/README.md.")
    data = json.loads(FIREBASE.read_text())
    require("private_key" not in data and any(
        x["client_info"]["android_client_info"]["package_name"] == PACKAGE for x in data["client"]),
        "Use the Waygon Android client configuration.")
    key = MAPS.read_text().strip()
    require(MAPS.stat().st_mode & 0o777 == 0o600 and re.fullmatch(r"[A-Za-z0-9_-]{30,100}", key)
            and key not in FIREBASE.read_text(), "Use a separate restricted Android Maps SDK key with mode 0600.")
    require(CONFIG["android"]["package"] == PACKAGE and type(CODE) is int and CODE > 0 and
            re.fullmatch(r"\d+\.\d+\.\d+", VERSION), "Check the Android package and version.")


def verify_work_database(apk, sdk):
    # A class name in DEX isn't enough. Room calls the public no-arg constructor
    # during provider startup, before any JavaScript or sign-in UI can run.
    exported = subprocess.check_output([sdk / "dexdump", "-e", "-l", "xml", apk])
    api = ET.fromstring(b"<dex>" + exported + b"</dex>")
    constructors = api.findall(".//constructor[@type='androidx.work.impl.WorkDatabase_Impl']"
                               "[@static='false'][@visibility='public']")
    require(any(c.find("parameter") is None for c in constructors),
            "Missing WorkDatabase_Impl() in the release APK. Check the Room constructor keep rule.")


def verify(apk, sdk):
    # Only the owner of the previously provisioned key can publish an update.
    signed = capture(sdk / "apksigner", "verify", "--verbose", "--print-certs", apk)
    fingerprint = re.search(r"\bSigner(?: #1|:) certificate SHA-256 digest: ([\da-f]{64})\b", signed)
    certificate = subprocess.check_output([
        "keytool", "-exportcert", "-keystore", KEYS / "driver.p12", "-alias", "waygon-driver",
        "-storepass:file", KEYS / "driver.pass"])
    require(fingerprint and fingerprint[1] == hashlib.sha256(certificate).hexdigest()
            and "Number of signers: 1" in signed, "Unexpected APK signer.")
    subprocess.run([sdk / "zipalign", "-c", "-P", "16", "4", apk], check=True)
    verify_contents(apk, sdk)
    print("Verified ARM64 release", VERSION, "build", CODE, "certificate SHA256", fingerprint[1])
    return hashlib.sha256(apk.read_bytes()).hexdigest()


def verify_contents(apk, sdk):
    details = capture(sdk / "aapt2", "dump", "badging", apk)
    require(f"name='{PACKAGE}' versionCode='{CODE}' versionName='{VERSION}'" in details
            and "native-code: 'arm64-v8a'" in details and "application-debuggable" not in details
            and "launchable-activity:" in details and "Waygon Driver" in details,
            "Unexpected Android package, launcher or architecture.")
    for permission in CONFIG["android"]["blockedPermissions"]:
        require(permission not in details, "Unexpected permission " + permission)
    require("android.permission.INTERNET" in details and "android.permission.POST_NOTIFICATIONS" in details,
            "Missing network or notification permissions.")
    # Read the final merged manifest privately. Never print the tree or key.
    tree = capture(sdk / "aapt2", "dump", "xmltree", apk, "--file", "AndroidManifest.xml")
    key = MAPS.read_text().strip()
    entries = [entry for entry in re.split(r"\n\s*E: ", tree)
               if entry.startswith("meta-data ") and '"com.google.android.geo.API_KEY"' in entry]
    require(len(entries) == 1 and f'"{key}"' in entries[0],
            "The merged manifest needs the intended Android Maps SDK key.")
    require("com.google.android.maps.v2.API_KEY" not in tree and "MAP_ID" not in tree,
            "Unexpected legacy Maps key or map ID.")
    with zipfile.ZipFile(apk) as file:
        bundle = file.read("assets/index.android.bundle")
        manifest = file.read("AndroidManifest.xml")
        public = file.read("assets/app.config")
        require(json.loads(public).get("extra", {}).get("waygonMaps", {}).get("android") is True,
                "The Android release must enable the native Google map.")
        require(all(key.encode(codec) not in blob for codec in ("utf-8", "utf-16-le") for blob in (bundle, public)),
                "Android Maps SDK key leaked into JavaScript or Expo configuration.")
        # Android resource optimization can rename PNG entries. Check the
        # bundled marker at each density using its PNG header dimensions.
        marker = APP / "src/features/rides/map"
        sizes = {path.read_bytes()[16:24] for path in marker.glob("driver-car*.png")}
        packaged = {file.read(name)[16:24] for name in file.namelist() if name.endswith(".png")}
        require(len(sizes) == 3 and sizes <= packaged, "Missing driver marker assets.")
        # The library itself declares a googleMapId prop even when unused.
        # Reject an app setting, a demo ID or a native manifest override.
        require(b"DEMO_MAP_ID" not in bundle and b"googleMapId" not in public and not any(
            re.search(r"\b(?:googleMapId|mapId|DEMO_MAP_ID)\b", path.read_text())
            for path in (APP / "src").rglob("*.ts*") if path.is_file()),
            "Use the standard Android base map without a map ID.")
        require(all(s in bundle for s in (b"https://api.waygon.dev", b"https://auth.waygon.dev", b"/api/driver/work")),
                "The release must use the production sign-in and driver API.")
        require(all(marker in bundle for marker in (b"Local trip map", b"Google trip map", b"googlePlacePoints",
                                                    b"Go to Google Maps", b"query_place_id=", b"destination_place_id=")),
                "Missing the map, coordinate fallback or Google Maps handoff.")
        require(b"region/3,6" not in bundle and b"City of Edmonton" not in bundle,
                "Driver must not bundle municipal map data.")
        require(b"WaygonSignIn" in bundle, "Missing private sign-in in the Driver bundle.")
        # Check the Room startup path whenever a native dependency includes WorkManager.
        work = any("androidx.work.".encode(codec) in manifest for codec in ("utf-8", "utf-16-le"))
        sign_in = False
        maps = False
        for path in file.namelist():
            if re.fullmatch(r"classes[0-9]*\.dex", path):
                dex = file.read(path)
                sign_in |= b"Lcom/openwagon/signin/WaygonSignInModule;" in dex
                work |= b"Landroidx/work/" in dex
                maps |= b"Lcom/rnmaps/maps/" in dex
        require(maps, "Missing native Android map component.")
        require(sign_in, "Missing Android private sign-in module.")
        if work:
            verify_work_database(apk, sdk)
        require(not any(s in bundle for s in (b"Open mock driver", b"Northview Centre", b"RES-OW1001",
                        b"Explore sample trips", b"/api/examples/", b"X-Waygon", b"Local \xc2\xb7 Mac server")),
                "Found a development client in the release.")
        require(not any(s.endswith((".p12", ".pass", ".keystore", ".jks", ".pem", "sender.json",
                                    "google-services.json", ".key", ".env", ".map")) for s in file.namelist()),
                "Unexpected private or debug file inside APK.")


def build(sdk):
    start = source()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    # Keep native builds outside the repo and any synced personal directory.
    cache = Path.home() / ".cache/waygon"
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache, prefix="apk-") as tmp:
        project = Path(tmp)
        for name in INPUTS:
            if (APP / name).is_dir():
                omit = [".DS_Store", "build"] if name == "modules" else [".DS_Store"]
                shutil.copytree(APP / name, project / name, ignore=shutil.ignore_patterns(*omit))
            else:
                shutil.copyfile(APP / name, project / name)
        environment = {k: v for k, v in os.environ.items()
                       if k in ("HOME", "USER", "PATH", "JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT",
                                "LANG", "SHELL", "TMPDIR", "LC_ALL")}
        environment.update(CI="1", EXPO_NO_TELEMETRY="1", EXPO_PUBLIC_WAYGON_MODE="production",
                           WAYGON_FIREBASE_ANDROID=str(FIREBASE))
        subprocess.run(["npm", "ci", "--prefer-offline", "--no-fund", "--no-audit"],
                       cwd=project, env=environment, check=True)
        environment["NODE_ENV"] = "production"
        environment["WAYGON_MAPS_ANDROID"] = str(MAPS)
        subprocess.run(["node_modules/.bin/expo", "prebuild", "-p", "android", "--no-install"],
                       cwd=project, env=environment, check=True)
        android = project / "android"
        # Expo's Android template otherwise signs the release with its debug key.
        gradle = android / "app/build.gradle"
        text = gradle.read_text()
        release = text.index("release {", text.index("buildTypes {"))
        line = "signingConfig signingConfigs.debug"
        require(text[release:].count(line) == 1, "Review Android template signing settings.")
        gradle.write_text(text[:release] + text[release:].replace(line, "signingConfig null"))
        subprocess.run(["./gradlew", "--no-daemon", "--max-workers=5", "--console=plain",
                        "-Dorg.gradle.jvmargs=-Xmx5g -XX:MaxMetaspaceSize=1408m -Dfile.encoding=UTF-8",
                        "-PreactNativeArchitectures=arm64-v8a", ":waygon-sign-in:testDebugUnitTest",
                        ":app:assembleRelease"],
                       cwd=android, env=environment, check=True)
        unsigned = android / "app/build/outputs/apk/release/app-release-unsigned.apk"
        require(unsigned.is_file(), "Missing unsigned Android release.")
        artifact = project / NAME
        subprocess.run([sdk / "apksigner", "sign", "--ks", KEYS / "driver.p12",
                        "--ks-key-alias", "waygon-driver", "--ks-pass", "file:" + str(KEYS / "driver.pass"),
                        "--v4-signing-enabled", "false", "--out", artifact, unsigned], check=True)
        digest = verify(artifact, sdk)
        require(source() == start, "Build inputs changed. Rebuild before publishing.")
        shutil.copyfile(artifact, OUTPUT / NAME)
        (OUTPUT / (NAME + ".sha256")).write_text(f"{digest}  {NAME}\n")
        (OUTPUT / "driver-build.json").write_text(json.dumps({"source": start, "sha256": digest}))
        print("Ready", OUTPUT / NAME, digest)


def publish(sdk):
    branch = capture("git", "branch", "--show-current")
    head = capture("git", "rev-parse", "HEAD")
    require(branch == "main" and not capture("git", "status", "--porcelain") and
            capture("git", "remote", "get-url", "origin") in (
                "https://github.com/ohjime/waygon.git", "git@github.com:ohjime/waygon.git") and
            capture("git", "ls-remote", "origin", "refs/heads/main").split()[0] == head,
            "Publish from a clean checkout matching the pushed Waygon main branch.")
    digest = verify(OUTPUT / NAME, sdk)
    checksums = OUTPUT / (NAME + ".sha256")
    require(json.loads((OUTPUT / "driver-build.json").read_text()) == {"source": source(), "sha256": digest}
            and checksums.read_text() == f"{digest}  {NAME}\n", "Rebuild the APK from this revision.")
    require(not capture("git", "ls-remote", "--tags", "origin", "refs/tags/" + TAG),
            "That version already exists. Bump the app version and Android versionCode for a new build.")
    previous = json.loads(capture("gh", "release", "list", "--repo", REPO, "--limit", "100",
                                  "--exclude-drafts", "--json", "tagName"))
    for row in previous:
        tag = row["tagName"]
        if not re.fullmatch(r"driver-v\d+\.\d+\.\d+", tag):
            continue
        old = json.loads(capture("gh", "api", f"repos/{REPO}/contents/src/driver/app.json?ref={tag}",
                                 "-H", "Accept: application/vnd.github.raw+json"))["expo"]
        require(CODE > old["android"]["versionCode"] and
                tuple(map(int, VERSION.split("."))) > tuple(map(int, old["version"].split("."))),
                "Increase both the app version and the Android versionCode for updates.")
        break
    notes = (f"Waygon Driver {VERSION} for ARM64 Android, build {CODE}.\n\n"
             "Open an assigned ride to see your car and the current pickup, stop or drop-off on Google Maps. "
             "Start route opens directions for that stop. Showing your car does not enable sharing with Dispatch.\n\n"
             "Download **waygon-driver.apk** on your phone and install it over the existing app. "
             "Keep the existing app installed to preserve any unsent trip updates.\n\n"
             "Tap **Sign in** and use your Waygon Driver account in the private sign-in window. "
             "Choose **Approve**. Driver closes the sheet when the server confirms sign-in. "
             "If your browser lacks private sign-in support, "
             "follow the on-screen instructions in a private tab or on another device. "
             "Only approve a sign-in you started.\n\n"
             "You may need to sign in once after updating. An approved device stays signed in across shifts "
             "and asks you to sign in again after seven days of inactivity. Signing out or losing access "
             "can end the session earlier. Background updates do not extend it.\n\n"
             "This build connects directly to production over HTTPS.\n\n"
             f"APK SHA-256\n\n`{digest}`\n")
    subprocess.run(["gh", "release", "create", TAG, "--repo", REPO, "--target", head,
                    "--title", "Waygon Driver " + VERSION, "--notes", notes, "--latest",
                    OUTPUT / NAME, checksums], check=True)
    release = json.loads(capture("gh", "release", "view", TAG, "--repo", REPO,
                                 "--json", "assets,isDraft,url"))
    require(not release["isDraft"] and any(
        a["name"] == NAME and a["digest"] == "sha256:" + digest for a in release["assets"]),
        "Check the published asset against the local checksum.")
    print("Published", release["url"])


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("build", "verify", "publish"))
    options = parser.parse_args()
    try:
        validate_private()
        directory = tools()
        if options.action == "build":
            build(directory)
        elif options.action == "verify":
            print(verify(OUTPUT / NAME, directory))
        else:
            publish(directory)
    except subprocess.CalledProcessError as error:
        sys.exit(f"Android step failed with exit code {error.returncode}. See the preceding diagnostic.")
