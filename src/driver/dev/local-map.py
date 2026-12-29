"""Rebuild Driver's keyless offline street preview from public Edmonton geometry.

Run make map-index first, then from the repository root:
uv run --no-project --with shapely==2.1.2 python src/driver/dev/local-map.py

Contains information licensed under the Open Government Licence – City of Edmonton.
https://data.edmonton.ca/stories/s/City-of-Edmonton-Open-Data-Terms-of-Use/msh8-if28/
Adapted from Statistics Canada, National Road Network, Alberta, edition 17.0 (2024).
This does not constitute an endorsement by Statistics Canada of this product.
https://www.statcan.gc.ca/en/terms-conditions/open-licence
No parcel addresses, Google data, GPS or ride records are included.
"""

from collections import defaultdict
from gzip import open as read_gzip
import json
import shutil
import sqlite3
from statistics import median
from zipfile import ZipFile
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

from shapely import MultiLineString, box, from_wkb, get_parts, line_merge
from shapely.geometry import shape
from shapely.affinity import affine_transform


APP = Path(__file__).resolve().parents[1]
ROOT = APP.parents[1]
CACHE = ROOT / 'tmp/driver-map'
SIZE = 1000
REGION = 8000
NETWORK = 'https://geo.statcan.gc.ca/nrn_rrn/ab/nrn_rrn_ab_GPKG.zip'
# A local metre grid shared with LocalMap.tsx, valid for the Edmonton area.
X, Y = 66200, 111200
tiles = defaultdict(lambda: [[], [], [], [], [], []])


def project(lon, lat):
    return (float(lon) + 114) * X, (54 - float(lat)) * Y


def dataset(code, columns):
    CACHE.mkdir(exist_ok=True, parents=True)
    path = CACHE / (code + '.json')
    if not path.exists():
        query = urlencode({'$select': columns, '$limit': 50000})
        with urlopen('https://data.edmonton.ca/resource/' + code + '.json?' + query, timeout=100) as stream:
            data = json.load(stream)
        if not 100 < len(data) < 50000:
            raise ValueError('Unexpected number of records')
        path.write_text(json.dumps(data))
    return json.loads(path.read_text())


def caption(x, y, rank, rotate, name):
    for size in (SIZE, REGION):
        if size == REGION and rank < 2:
            continue
        tiles[size, int(x // size), int(y // size)][5].append([round(x), round(y), rank, rotate, name])


def clip(geometry, layer, size):
    x0, y0, x1, y1 = geometry.bounds
    for i in range(int(x0 // size), int(x1 // size) + 1):
        for j in range(int(y0 // size), int(y1 // size) + 1):
            left, top = i * size, j * size
            crop = geometry.intersection(box(left, top, left + size, top + size))
            for part in get_parts(crop):
                if part.is_empty:
                    continue
                if part.geom_type == 'Polygon':
                    rings = [part.exterior, *part.interiors]
                elif part.geom_type == 'LineString':
                    rings = [part]
                else:
                    continue
                for path in rings:
                    points = [(round(x-left), round(y-top)) for x, y in path.coords]
                    tiles[size, i, j][layer].append('M' + ' '.join(f'{x},{y}' for x, y in points) + ('Z' if layer < 2 else ''))


def draw(geometry, layer):
    clip(geometry, layer, SIZE)
    # At city scale render only large areas and through roads. This bounds
    # the number of native paths for a trip to a different municipality.
    if (layer < 2 and geometry.area >= 30000) or (layer > 2 and geometry.length > 350):
        clip(geometry.simplify(16), layer, REGION)


def regional_roads(families):
    # Read only street geometry, the municipality, road class and street name.
    # The GPKG is cached outside Git for rebuilding. No addresses go to Driver.
    index = CACHE / 'ab.gpkg'
    if not index.exists():
        archive = CACHE / 'nrn-ab.zip'
        if not archive.exists():
            with urlopen(NETWORK, timeout=180) as stream, archive.open('wb') as out:
                shutil.copyfileobj(stream, out)
        with ZipFile(archive) as source:
            with source.open('NRN_RRN_AB_GPKG/NRN_AB_17_0_GPKG_en.gpkg') as stream, index.open('wb') as out:
                shutil.copyfileobj(stream, out)
    area = (-113.96, 53.204, -113.08, 53.80)
    bounds = box(*area)
    centers = defaultdict(list)
    classes = {'Freeway': 3, 'Expressway / Highway': 3, 'Arterial': 2, 'Collector': 1, 'Ramp': 1}
    with sqlite3.connect(index.as_uri() + '?mode=ro', uri=True) as db:
        rows = db.execute('''
            SELECT geom, ROADCLASS, L_STNAME_C, L_PLACENAM FROM NRN_AB_17_0_ROADSEG
            JOIN rtree_NRN_AB_17_0_ROADSEG_geom ON id = fid
            WHERE maxx > ? AND maxy > ? AND minx < ? AND miny < ?
              AND L_PLACENAM <> 'Edmonton' ORDER BY fid''', area)
        for geom, road, name, town in rows:
            if road in ('Winter', 'Resource / Recreation', 'Rapid Transit', 'Alleyway / Lane'):
                continue
            # GPKG geometry header followed by a standard WKB line.
            envelope = (geom[3] >> 1) & 7
            offset = 8 + (0, 32, 48, 48, 64)[envelope]
            street = from_wkb(geom[offset:])
            if not bounds.contains(street):
                street = street.intersection(bounds)
            for line in get_parts(street):
                if line.is_empty or line.geom_type != 'LineString':
                    continue
                points = [project(*pair[:2]) for pair in line.coords]
                if town and 'County' not in town:
                    centers[town].append(points[0])
                label = '' if name in ('None', 'Unknown', None) else name.replace(' Street', ' St').replace(' Avenue', ' Ave')
                families[classes.get(road, 0), label].append(points)
    for town, points in centers.items():
        if len(points) > 150:
            x, y = map(median, zip(*points))
            caption(x, y, 4, 0, town)


def polygons(code, columns, layer):
    for obj in dataset(code, columns):
        if obj.get('status', 'Active') != 'Active' or not obj.get('geometry_multipolygon'):
            continue
        area = affine_transform(shape(obj['geometry_multipolygon']), [X, 0, 0, -Y, 114*X, 54*Y])
        if area.area > 1000:
            draw(area.buffer(0).simplify(5), layer)


def roads():
    families = defaultdict(list)
    with read_gzip(ROOT / 'env/map/edmonton-v2.gz', 'rt') as stream:
        if not next(stream).startswith('Waygon-Edmonton-2'):
            raise ValueError('Unexpected road index')
        for line in stream:
            if not line.startswith('R\t'):
                break
            _, _, rank, name, geometry = line.split('\t')
            parts = iter(int(n)/1e6 for n in geometry.split(','))
            points = [project(lon, lat) for lat, lon in zip(parts, parts)]
            families[max(0, 4-int(rank)), name].append(points)
    if len(families) < 500:
        raise ValueError('Incomplete street index')
    regional_roads(families)
    for (level, name), lines in sorted(families.items()):
        for path in get_parts(line_merge(MultiLineString(lines))):
            path = path.simplify(2.5)
            draw(path, 2 + min(2, level))
            if path.length < 350 or not name or len(name) > 24:
                continue
            for distance in range(170, int(path.length), 700):
                point = path.interpolate(distance)
                x, y = round(point.x), round(point.y)
                before = path.interpolate(distance - 50)
                after = path.interpolate(distance + 50)
                vertical = abs(after.y - before.y) > abs(after.x - before.x)
                caption(x, y, min(level, 2), int(vertical), name.removesuffix(' NW'))


if __name__ == '__main__':
    polygons('gdd9-eqv9', 'geometry_multipolygon,status', 0)
    polygons('ndtw-vdfy', 'geometry_multipolygon', 1)
    roads()
    for region in dataset('3b6m-fezs', 'name_mixed,latitude,longitude'):
        name = region.get('name_mixed', '')
        if not name or len(name) > 22 or not region.get('longitude'):
            continue
        a, b = project(region['longitude'], region['latitude'])
        caption(a, b, 3, 0, name)
    target = APP / 'src/features/rides/map/edmonton.json'
    data = {}
    for (size, i, j), row in sorted(tiles.items()):
        key = ('region/' if size == REGION else '') + f'{i},{j}'
        data[key] = [''.join(paths) for paths in row[:5]] + [row[5]]
    rows = [json.dumps(key) + ':' + json.dumps(row, separators=(',', ':'), ensure_ascii=False) for key, row in data.items()]
    target.write_text('{\n' + ',\n'.join(rows) + '\n}\n')
    print(len(data), 'tiles,', target.stat().st_size, 'bytes')
