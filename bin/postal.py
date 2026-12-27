"""Build a public offline postcode index for dispatch. Run make postal-index.

Statistics Canada, Census Forward Sortation Area Boundary File, 2021 Census.
Adapted and simplified under the Statistics Canada Open Licence.
https://www.statcan.gc.ca/en/reference/licence
https://www150.statcan.gc.ca/n1/pub/92-179-g/92-179-g2021001-eng.htm
U.S. Census Bureau, 2020 1:500,000 ZIP Code Tabulation Areas (May 2023).
https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.2020.html

These statistical boundaries approximate delivery areas.
Only public datasets enter the cache. No user query goes to a data provider.
"""

import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

import shapefile
from shapely import from_geojson, get_parts, make_valid, simplify, to_geojson, union_all
from shapely.geometry import MultiPolygon, shape

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "tmp" / "postal"
INDEX = ROOT / "env" / "map" / "postal-v1.zip"
USA = "https://www2.census.gov/geo/tiger/GENZ2020/shp/cb_2020_us_zcta520_500k.zip"
CANADA = "https://geo.statcan.gc.ca/geo_wa/rest/services/2021/Cartographic_boundary_files/MapServer/14/query"


def fetch(file, url, **params):
    if file.is_file():
        return
    with tempfile.TemporaryDirectory(dir=CACHE) as pending:
        cmd = ["curl", "--proto", "=https", "--fail", "--silent", "--show-error",
               "--max-time", "240", "--retry", "2", "--compressed", "--get", url]
        for key, val in params.items():
            cmd.extend(["--data-urlencode", f"{key}={val}"])
        tmp = Path(pending) / file.name
        with tmp.open("wb") as stream:
            subprocess.run(cmd, stdout=stream, check=True)
        tmp.replace(file)


def canada():
    for province in (10, 11, 12, 13, 24, 35, 46, 47, 48, 59, 60, 61, 62):
        file = CACHE / f"ca-{province}.geojson"
        fetch(file, CANADA, where=f"PRUID='{province}'", outFields="CFSAUID",
              outSR=4326, geometryPrecision=6, maxAllowableOffset=("0.001" if province == 62 else "0.00003"), f="geojson")
        yield from json.loads(file.read_bytes())["features"]


def polygons(geom):
    if geom.is_empty:
        return
    if geom.geom_type == "Polygon":
        yield geom
    elif geom.geom_type in ("MultiPolygon", "GeometryCollection"):
        for part in get_parts(geom):
            yield from polygons(part)


def put(out, key, geom):
    if not re.fullmatch(r"CA/[A-Z][0-9][A-Z]|US/[0-9]{5}", key) or key in out.NameToInfo:
        raise ValueError(f"Unexpected or repeated region {key}")
    if not geom.is_valid:
        geom = make_valid(geom)
    # Cap very large rural regions without rounding or shifting city boundaries.
    tolerance = 0.00001
    while True:
        reduced = simplify(geom, tolerance, preserve_topology=(tolerance < .0004))
        area = MultiPolygon(list(polygons(reduced)))
        if not area.is_valid:
            area = MultiPolygon(list(polygons(union_all(list(polygons(area))))))
        raw = to_geojson(area)
        if len(raw) < 1_200_000 or tolerance > .005:
            break
        tolerance *= 2
    if area.is_empty or not area.is_valid or len(raw) >= 2_000_000:
        raise ValueError(f"Invalid boundary for {key}")
    out.writestr(zipfile.ZipInfo(key, date_time=(2021, 1, 1, 0, 0, 0)), raw, zipfile.ZIP_DEFLATED)


def main():
    INDEX.parent.mkdir(parents=True, exist_ok=True)
    CACHE.mkdir(parents=True, exist_ok=True)
    source = CACHE / "us.zip"
    fetch(source, USA)
    if hashlib.sha256(source.read_bytes()).hexdigest() != "c69a4ede8aebebfc7ed3a98a9075c6aaa1b75d514a129bc5c662fd806d2f3d17":
        raise ValueError("US boundary archive changed. Review the data edition first.")
    with tempfile.TemporaryDirectory(dir=INDEX.parent) as folder:
        result = Path(folder) / INDEX.name
        with zipfile.ZipFile(result, "w") as out:
            with shapefile.Reader(str(source)) as rows:
                for row in rows.iterShapeRecords():
                    put(out, "US/" + row.record["ZCTA5CE20"], shape(row.shape.__geo_interface__))
            if len(out.filelist) != 33791:
                raise ValueError("Incomplete ZIP areas")
            data = {}
            for feature in canada():
                code = feature["properties"]["CFSAUID"]
                data.setdefault(code, []).append(from_geojson(json.dumps(feature["geometry"])))
            if len(data) != 1643:
                raise ValueError(f"Incomplete Canadian areas ({len(data)})")
            for code in sorted(data):
                items = data[code]
                put(out, "CA/" + code, items[0] if len(items) == 1 else union_all(items))
        with zipfile.ZipFile(result) as check:
            if check.testzip():
                raise ValueError("Index checksum error")
        result.chmod(0o644)
        result.replace(INDEX)
    print("Indexed 1,643 Canadian postal areas and 33,791 U.S. ZIP areas.")


if __name__ == "__main__":
    main()
