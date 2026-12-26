"""Build Waygon's local map from two public City of Edmonton datasets.

Contains information licensed under the Open Government Licence – City of Edmonton.
https://data.edmonton.ca/stories/s/City-of-Edmonton-Open-Data-Terms-of-Use/msh8-if28/
No customer input is sent to the data portal. Download only public road
geometry and the civic address of each parcel. Omit individual suites.
"""

import argparse
from datetime import date
import gzip
import json
import os
from pathlib import Path
import tempfile
import time
from urllib import error, parse, request


def rows(dataset, select, where, order):
    size = 20000
    for offset in range(0, 1000000, size):
        params = parse.urlencode({
            "$select": select, "$where": where, "$order": order,
            "$limit": size, "$offset": offset,
        })
        url = "https://data.edmonton.ca/resource/" + dataset + ".json?" + params
        for attempt in range(4):
            try:
                with request.urlopen(url, timeout=60) as response:
                    page = json.load(response)
                break
            except (error.URLError, TimeoutError, ValueError):
                if attempt == 3:
                    raise
                time.sleep(2 ** attempt)
        yield from page
        if len(page) < size:
            return
    raise ValueError("Unexpected dataset size")


def clean(text):
    return " ".join(str(text or "").split())[:140]


def coords(lat, lon):
    a, b = round(float(lat) * 1000000), round(float(lon) * 1000000)
    if 53000000 < a < 54000000 and -114500000 < b < -112500000:
        return f"{a},{b}"
    return ""


def roads():
    fields = ("digitizing_code_description,"
              "functional_class_code,street_name_full_abbrev,geometry")
    for row in rows("9j8t-zm52", fields, "centerline_type='Road'", "centerlineid"):
        line = row.get("geometry") or {}
        if line.get("type") != "LineString":
            continue
        points = [coords(y, x) for x, y, *_ in line["coordinates"]]
        if len(points) < 2 or not all(points):
            continue
        name = clean(row.get("street_name_full_abbrev"))
        classification = row.get("functional_class_code", "")
        level = next((rank for rank, kind in enumerate(
            ("Freeway", "Expressway", "Arterial", "Collector")
        ) if classification.startswith(kind)), 4)
        direction = row.get("digitizing_code_description", "")
        if "opposite" in direction:
            points.reverse()
        one_way = int("1-way" in direction)
        yield f"R\t{one_way}\t{level}\t{name}\t{','.join(points)}\n"


def addresses():
    fields = "house_number,street_name,latitude,longitude"
    where = ("object_type='PARCEL' AND status='OFFICIAL' AND house_number IS NOT NULL "
             "AND latitude IS NOT NULL AND longitude IS NOT NULL")
    for row in rows("ut27-nrpn", fields, where, "record_id, :id"):
        name = clean(row.get("street_name"))
        number = clean(row.get("house_number"))
        point = coords(row["latitude"], row["longitude"])
        if number and name and point:
            yield f"A\t{point}\t{number} {name}\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ensure", action="store_true", help="Keep the current index if present.")
    args = parser.parse_args()
    folder = Path(__file__).resolve().parents[1] / "env" / "map"
    folder.mkdir(exist_ok=True)
    folder.chmod(0o755)
    target = folder / "edmonton-v2.gz"
    if args.ensure and target.is_file():
        return
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as temp:
        path = Path(temp.name)
    try:
        with gzip.open(path, "wt", compresslevel=5, encoding="utf8") as out:
            out.write(f"Waygon-Edmonton-2\t{date.today().isoformat()}\n")
            for label, source, minimum in [("roads", roads, 30000), ("addresses", addresses, 200000)]:
                count = 0
                for line in source():
                    out.write(line)
                    count += 1
                if count < minimum:
                    raise ValueError(f"Incomplete {label} dataset. Kept the previous map.")
                print(f"Indexed {count} {label}", flush=True)
        path.chmod(0o644)
        os.replace(path, target)
        print(f"Index size {target.stat().st_size:,} bytes")
    finally:
        path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
