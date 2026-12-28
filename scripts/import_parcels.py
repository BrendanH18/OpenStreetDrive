"""Make a render-only yard layer from the City of Vancouver's property parcel polygons.

    sfw uv run --locked scripts/import_parcels.py kitsilano parcels.geojson

The input is an offline GeoJSON export in longitude and latitude (docs/maps.md). Only the
outlines of simple house-sized lots are kept. No addresses, assessment IDs or other properties
are read by the game. Contains information licensed under the Open Government Licence – Vancouver.
https://opendata.vancouver.ca/pages/licence/
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jev.config import MAPS_DIR, PRESET_BBOXES  # noqa: E402
from jev.geometry import douglas_peucker, polygon_area  # noqa: E402
from jev.osm.cache import decode_json, write_json  # noqa: E402
from jev.osm.fetch import cache_key  # noqa: E402
from jev.osm.parcels import DISTANCE_EPSILON, PARCELS_VERSION, house_lot, parcels_path  # noqa: E402
from jev.osm.project import Projection  # noqa: E402


def corners(ring, projection):
    """Four actual corners, counterclockwise from the westernmost, or no match."""
    if not isinstance(ring, list) or len(ring) < 4 or ring[0] != ring[-1]:
        raise ValueError("expected a closed parcel ring")
    points = []
    for point in ring[:-1]:
        if not isinstance(point, list) or len(point) != 2 or any(type(v) not in (int, float) for v in point):
            raise ValueError("expected longitude, latitude pairs")
        lon, lat = point
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise ValueError("expected WGS84 longitude and latitude")
        x, y = projection.to_xy(lat, lon)
        # A parcel's id comes from the JSON, which spells -0.0 and 0.0 differently.
        points.append((round(x, 2) or 0.0, round(y, 2) or 0.0))
    if polygon_area(points) < 0:
        points.reverse()
    # Simplification keeps its endpoints. The westernmost marker might be midway
    # down a slightly bowed edge. Its farthest point is a corner on a house lot.
    x, y = min(points)
    corner = max(points, key=lambda p: ((p[0] - x) ** 2 + (p[1] - y) ** 2, p))
    start = points.index(corner)
    points = douglas_peucker(points[start:] + points[: start + 1], 0.12 + DISTANCE_EPSILON)[:-1]
    if not house_lot(points):
        return None
    west = points.index(min(points))
    return tuple(points[west:] + points[:west])


def parcel_layer(bbox, collection):
    if collection.get("type") != "FeatureCollection" or not isinstance(collection.get("features"), list):
        raise ValueError("expected a GeoJSON FeatureCollection")
    projection = Projection.for_bbox(bbox)
    west, south, east, north = projection.bbox_xy(bbox)
    rings = set()
    for feature in collection["features"]:
        geometry = feature.get("geometry") or {}
        if geometry.get("type") != "Polygon" or len(geometry["coordinates"]) != 1:
            continue
        ring = corners(geometry["coordinates"][0], projection)
        if not ring:
            continue
        xs, ys = zip(*ring)
        if min(xs) <= east and max(xs) >= west and min(ys) <= north and max(ys) >= south:
            rings.add(ring)
    if not rings:
        raise ValueError("no suitable parcels for this map")
    parcels = [{"id": hashlib.sha256(json.dumps(r).encode()).hexdigest()[:16], "pts": r} for r in sorted(rings)]
    return {"parcels_version": PARCELS_VERSION, "name": cache_key(bbox), "parcels": parcels}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("city", choices=("kitsilano", "mount_pleasant"))
    parser.add_argument("geojson", type=Path)
    args = parser.parse_args()
    bbox = PRESET_BBOXES[args.city]
    path = parcels_path(MAPS_DIR, bbox)
    try:
        data = parcel_layer(bbox, decode_json(args.geojson.read_bytes()))
        write_json(path, data)
    except (OSError, ValueError, TypeError, AttributeError, KeyError) as error:
        parser.error(str(error))
    print(f"{path.name}: {len(data['parcels'])} parcel outlines")


if __name__ == "__main__":
    main()
