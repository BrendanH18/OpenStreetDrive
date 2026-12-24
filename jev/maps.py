"""Bundled Canadian neighbourhood catalogue. Road packs retain OpenStreetMap attribution."""

from __future__ import annotations

import json
import math
import os
import stat
import threading
from copy import deepcopy
from pathlib import Path
from typing import Optional

from . import geometry as g
from .config import PRESET_BBOXES
from .osm.cache import _finite_float, _unique_object
from .osm.coast import coast_path, load_coast
from .osm.fetch import cache_key
from .osm.pack import PACK_VERSION, pack_path
from .osm.parks import load_parks, parks_path

_META_CACHE: dict = {}  # str(path) -> (file stamp, metadata or None)
_META_LOCK = threading.Lock()
MAX_META_ENTRIES = 64
MAX_PREVIEW_PACK_BYTES = 16 * 1024 * 1024
OUTLINE_MIN_M2 = 1500  # a park or pond smaller than this does not show on a map this size
OUTLINE_EPS_M = 5.0
OUTLINE_REACH = 0.6  # how far past the streets the sea is kept, as a share of the map's size

MAP_CATALOG = (
    {
        "id": "kitsilano",
        "name": "Kitsilano",
        "city": "Vancouver",
        "province": "British Columbia",
        "description": "Leafy residential blocks, bike routes and busy avenues.",
        "character": "Residential",
        "accent": "#6ec7a1",
        "utc_offset": -7,
    },
    {
        "id": "mount_pleasant",
        "name": "Mount Pleasant",
        "city": "Vancouver",
        "province": "British Columbia",
        "description": "Main Street traffic, narrow residential blocks and busy east-west crossings.",
        "character": "Mixed urban",
        "accent": "#e0a778",
        "utc_offset": -7,
    },
    {
        "id": "victoria",
        "name": "Old Town",
        "city": "Victoria",
        "province": "British Columbia",
        "description": "Compact downtown streets, frequent signals and one-way turns.",
        "character": "City centre",
        "accent": "#deb988",
        "utc_offset": -7,
    },
    {
        "id": "toronto",
        "name": "The Annex",
        "city": "Toronto",
        "province": "Ontario",
        "description": "A dense street grid with stop-controlled blocks and larger avenues.",
        "character": "Urban grid",
        "accent": "#8cadde",
        "utc_offset": -4,
    },
    {
        "id": "montreal",
        "name": "Le Plateau",
        "city": "Montréal",
        "province": "Québec",
        "description": "Angled streets, one-way connections and a mix of junctions.",
        "character": "One-way streets",
        "accent": "#c29be2",
        "utc_offset": -4,
    },
    {
        "id": "calgary",
        "name": "Beltline",
        "city": "Calgary",
        "province": "Alberta",
        "description": "Wide avenues, frequent signals and a downtown mix of one-way streets.",
        "character": "Downtown avenues",
        "accent": "#dc927d",
        "utc_offset": -6,
    },
    {
        "id": "ottawa",
        "name": "Centretown",
        "city": "Ottawa",
        "province": "Ontario",
        "description": "Bank Street shops, residential side streets and a dense one-way grid.",
        "character": "Capital streets",
        "accent": "#8ebbc0",
        "utc_offset": -4,
    },
    {
        "id": "quebec_city",
        "name": "Saint-Roch",
        "city": "Québec City",
        "province": "Québec",
        "description": "Short lower-town blocks, irregular junctions and Boulevard Charest traffic.",
        "character": "Historic grid",
        "accent": "#c4b27f",
        "utc_offset": -4,
    },
    {
        "id": "halifax",
        "name": "Downtown",
        "city": "Halifax",
        "province": "Nova Scotia",
        "description": "Harbourfront blocks below Citadel Hill, one-way pairs and Spring Garden Road shops.",
        "character": "Harbour town",
        "accent": "#e3928a",
        "utc_offset": -3,
    },
    {
        "id": "winnipeg",
        "name": "Exchange District",
        "city": "Winnipeg",
        "province": "Manitoba",
        "description": "Warehouse-district one-ways, Main Street and the wide avenues around Portage and Main.",
        "character": "Warehouse district",
        "accent": "#d6c26f",
        "utc_offset": -5,
    },
    {
        "id": "edmonton",
        "name": "Old Strathcona",
        "city": "Edmonton",
        "province": "Alberta",
        "description": "Whyte Avenue's signalled main street and quiet residential crossings with few signs.",
        "character": "Main street",
        "accent": "#9cc77c",
        "utc_offset": -6,
    },
    {
        "id": "saskatoon",
        "name": "Downtown & Nutana",
        "city": "Saskatoon",
        "province": "Saskatchewan",
        "description": "Downtown one-way avenues, Broadway Avenue and bridges over the South Saskatchewan River.",
        "character": "River crossings",
        "accent": "#9b93dc",
        "utc_offset": -6,
    },
)


def map_identity(bbox: tuple) -> dict:
    bbox = tuple(bbox)
    for item in MAP_CATALOG:
        if bbox == PRESET_BBOXES[item["id"]]:
            return {
                "id": item["id"],
                "label": "%s, %s" % (item["name"], item["city"]),
                # (for the loading page, as the static demo's status has them)
                "city": item["city"],
                "province": item["province"],
                "description": item["description"],
                "utc_offset": item["utc_offset"],
            }
    return {"id": "custom", "label": "Custom neighbourhood"}


def _pack_metadata(path: Path) -> Optional[dict]:
    """Cached stats, extent and road preview for a pack file, invalidated on changes."""
    key = str(path)
    try:
        st = path.stat()
    except OSError:
        st = None
    if st is None or not stat.S_ISREG(st.st_mode) or st.st_size > MAX_PREVIEW_PACK_BYTES:
        with _META_LOCK:
            _META_CACHE.pop(key, None)
        return None
    stamp = (st.st_dev, st.st_ino, st.st_ctime_ns, st.st_mtime_ns, st.st_size)
    with _META_LOCK:
        cached = _META_CACHE.pop(key, None)
        if cached is not None and cached[0] == stamp:
            _META_CACHE[key] = cached
            return cached[1]
    try:
        with path.open("rb") as handle:
            data = handle.read(MAX_PREVIEW_PACK_BYTES + 1)
        if len(data) > MAX_PREVIEW_PACK_BYTES:
            raise ValueError("pack exceeds the preview size limit")
        # (the strict decoder the map itself uses: no repeated keys, no NaN or Infinity)
        meta = _preview_metadata(
            json.loads(
                data.decode("utf-8"),
                object_pairs_hook=_unique_object,
                parse_float=_finite_float,
                parse_constant=_finite_float,
            )
        )
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        meta = None
    with _META_LOCK:
        _META_CACHE[key] = (stamp, meta)
        if len(_META_CACHE) > MAX_META_ENTRIES:
            del _META_CACHE[next(iter(_META_CACHE))]
    return meta


def _finite(value) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _preview_metadata(pack: dict) -> dict:
    if not isinstance(pack, dict) or pack.get("pack_version") != PACK_VERSION:
        raise ValueError("unexpected pack version")
    for field in ("edges", "intersections", "stops", "buildings", "extent"):
        if not isinstance(pack[field], list):
            raise ValueError(f"{field} must be an array")
    if len(pack["extent"]) != 4 or not all(_finite(v) for v in pack["extent"]):
        raise ValueError("extent must have four finite coordinates")
    x0, y0, x1, y1 = pack["extent"]
    if x0 >= x1 or y0 >= y1:
        raise ValueError("extent must have positive width and height")
    preview = []
    seen = set()
    for edge in pack["edges"]:
        if not isinstance(edge, dict):
            raise ValueError("each road must be an object")
        start, end = edge["from"], edge["to"]
        if type(start) not in (str, int) or type(start) is not type(end):
            raise ValueError("road endpoint IDs must use the same type")
        pts, kind = edge["pts"], edge["cls"]
        if not isinstance(kind, str):
            raise ValueError("road class must be text")
        if not isinstance(pts, list) or len(pts) < 2:
            raise ValueError("each road must have at least two points")
        if not all(isinstance(pt, list) and len(pt) == 2 and all(_finite(v) for v in pt) for pt in pts):
            raise ValueError("road points must be finite coordinate pairs")
        points = tuple(map(tuple, pts))
        reverse = (end, start, points[::-1])
        edge_key = min((start, end, points), reverse)
        if edge_key in seen:
            continue
        seen.add(edge_key)
        preview.append({"pts": pts, "major": kind in ("primary", "secondary", "tertiary", "trunk")})
    return {
        "stats": {
            "roads": len(pack["edges"]),
            "signals": len(pack["intersections"]),
            "stops": len(pack["stops"]),
            "buildings": len(pack["buildings"]),
        },
        "extent": pack["extent"],
        "preview": preview,
    }


def _clip_ring(ring: list, box: tuple) -> list:
    """The part of a closed ring inside a [west, south, east, north] box (Sutherland-Hodgman)."""
    for axis, limit, keep_above in ((0, box[0], True), (1, box[1], True), (0, box[2], False), (1, box[3], False)):
        out = []
        for i, point in enumerate(ring):
            previous = ring[i - 1]
            inside = point[axis] >= limit if keep_above else point[axis] <= limit
            was_inside = previous[axis] >= limit if keep_above else previous[axis] <= limit
            if inside != was_inside:
                t = (limit - previous[axis]) / (point[axis] - previous[axis])
                out.append([previous[k] + (point[k] - previous[k]) * t for k in (0, 1)])
            if inside:
                out.append(point)
        ring = out
        if len(ring) < 3:
            return []
    return ring


def _ring_area(ring: list) -> float:
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:] + ring[:1]))) / 2


def _stamp(path: Path) -> Optional[tuple]:
    try:
        st = path.stat()
    except OSError:
        return None
    return (st.st_dev, st.st_ino, st.st_ctime_ns, st.st_mtime_ns, st.st_size)


def _map_outline(maps_dir: Path, bbox: tuple, extent: list) -> dict:
    """The water and the larger parks of a prepared map as plain rings, for a picture of it a few hundred
    pixels wide: {"water": [ring], "parks": [ring]}. A map without those layers has empty lists."""
    key = f"outline:{coast_path(maps_dir, bbox)}"
    stamp = (_stamp(parks_path(maps_dir, bbox)), _stamp(coast_path(maps_dir, bbox)))
    with _META_LOCK:
        cached = _META_CACHE.pop(key, None)
        if cached is not None and cached[0] == stamp:
            _META_CACHE[key] = cached
            return cached[1]
    x0, y0, x1, y1 = extent
    out = (x1 - x0) * OUTLINE_REACH, (y1 - y0) * OUTLINE_REACH
    box = (x0 - out[0], y0 - out[1], x1 + out[0], y1 + out[1])
    outline = {"water": [], "parks": []}
    areas = (load_parks(bbox, maps_dir) or {}).get("areas", [])
    rings = [
        ("water" if a["kind"] == "water" else "parks", r) for a in areas if a.get("closed") for r in a["rings"][:1]
    ]
    rings += [("water", sea["outer"]) for sea in (load_coast(bbox, maps_dir) or {}).get("sea", [])]
    for kind, ring in rings:
        ring = _clip_ring(ring, box)
        if len(ring) < 3 or _ring_area(ring) < OUTLINE_MIN_M2:
            continue
        line = g.douglas_peucker([*ring, ring[0]], OUTLINE_EPS_M)[:-1]
        if len(line) >= 3:
            outline[kind].append([[round(x), round(y)] for x, y in line])
    with _META_LOCK:
        _META_CACHE[key] = (stamp, outline)
        if len(_META_CACHE) > MAX_META_ENTRIES:
            del _META_CACHE[next(iter(_META_CACHE))]
    return outline


# Every layer that can sit beside a pack, in server.py's map_layers() order, with its file versions.
LAYER_FILES = (
    ("transit", ("1",)),
    ("crossings", ("2", "1")),
    ("zones", ("1",)),
    ("rail", ("1",)),
    ("buslanes", ("1",)),
    ("calming", ("1",)),
    ("scrambles", ("1",)),
    ("restrictions", ("1",)),
    ("contraflow", ("1",)),
    ("driveways", ("1",)),
    ("parks", ("1",)),
    ("bridges", ("1",)),
    ("coast", ("1",)),
)
EARTH_RADIUS_KM = 6371.0088


def layers_on_disk(maps_dir: Path, bbox: tuple) -> list:
    """The layers prepared beside a map's pack (whatever their content), in the order maps load them."""
    key = cache_key(bbox)
    found = []
    for name, versions in LAYER_FILES:
        if any((maps_dir / f"{key}.{name}.v{version}.json").is_file() for version in versions):
            found.append(name)
    return found


def _file_size(path: Path) -> Optional[int]:
    try:
        return path.stat().st_size
    except OSError:
        return None


def bbox_area_km2(bbox: tuple) -> float:
    """The area a W,S,E,N box covers on the globe, in square kilometres (to 0.01)."""
    west, south, east, north = bbox
    width = math.radians(east - west)
    band = math.sin(math.radians(north)) - math.sin(math.radians(south))
    return round(EARTH_RADIUS_KM**2 * width * band, 2)


def catalog_stamp(maps_dir: Path) -> Optional[tuple]:
    """The state of the files `catalog` reads, or None if they cannot be listed."""
    try:
        names = sorted(os.listdir(maps_dir))
    except OSError:
        return None  # Known files may still be readable and may change between requests.
    return str(maps_dir), *((name, _stamp(maps_dir / name)) for name in names)


def catalog(maps_dir: Path) -> list:
    result = []
    for item in MAP_CATALOG:
        bbox = PRESET_BBOXES[item["id"]]
        meta = _pack_metadata(pack_path(maps_dir, bbox))
        result.append(
            {
                **item,
                "bbox": list(bbox),
                "cached": meta is not None,
                "stats": dict(meta["stats"]) if meta else {},
                "extent": deepcopy(meta["extent"]) if meta else None,
                "preview": deepcopy(meta["preview"]) if meta else [],
                **(deepcopy(_map_outline(maps_dir, bbox, meta["extent"])) if meta else {"water": [], "parks": []}),
                "layers": layers_on_disk(maps_dir, bbox) if meta else [],
                # (what choosing the map downloads before layers, so the picker can show it)
                "pack_bytes": _file_size(pack_path(maps_dir, bbox)) if meta else None,
                "area_km2": bbox_area_km2(bbox),
            }
        )
    return result
