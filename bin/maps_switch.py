"""Change the Maps switch only, under services.sh's deployment lock."""
import json
import sys

from config_paths import ROOT, keep_private, provider_directory, require_production
from service_config import ConfigError, ServiceEnv, read_activation, validate, write_private


def switch(directory, enabled):
    path = directory / "activation.json"
    config = read_activation(path)
    if enabled:
        credentials = ServiceEnv(directory / "services.env").credentials("maps", legacy=True)
        validate("maps", credentials)
        config["maps"] = "google"
    else:
        config.pop("maps", None)
    write_private(path, json.dumps(config) + "\n", server=True)


if __name__ == "__main__":
    if sys.argv[1:] not in (["maps-on"], ["maps-off"]):
        sys.exit("Run make maps-on or make maps-off for the Waygon host.")
    try:
        require_production()
        keep_private()
        switch(provider_directory(ROOT, True), sys.argv[1] == "maps-on")
    except ConfigError as error:
        sys.exit(str(error))
    except (OSError, ValueError):
        sys.exit("Check the private activation file and Maps configuration.")
