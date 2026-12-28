"""Optional render-only parcel outlines, already projected in the map's coordinates."""

from math import dist
from pathlib import Path

from .audit_schema import Issue, LAYER_SCHEMAS
from .cache import Bbox, read_layer
from .fetch import cache_key

PARCELS_VERSION = "1"
# A subtraction of two projected coordinates can land either side of an exact
# centimetre. Keep the inclusive survey limits stable across map origins.
DISTANCE_EPSILON = 1e-9


def parcels_path(maps_dir: Path, bbox: Bbox) -> Path:
    return maps_dir / f"{cache_key(bbox)}.parcels.v{PARCELS_VERSION}.json"


def house_lot(pts):
    """A small, nearly rectangular quadrilateral, in either winding order."""
    if len(pts) != 4:
        return False
    winding = None
    for i, b in enumerate(pts):
        a, c = pts[i - 1], pts[(i + 1) % 4]
        u, v = dist(a, b), dist(b, c)
        if not 4 - DISTANCE_EPSILON <= u <= 60 + DISTANCE_EPSILON:
            return False
        cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
        if abs(cross) < 0.99 * u * v or (winding is not None and (cross > 0) != winding):
            return False
        winding = cross > 0
    return True


def parcel_issues(layer: dict):
    """Check a structurally valid layer without needing a street pack or its source."""
    if not layer.get("name"):
        yield Issue("$.name", "expected a map key")
    if layer.keys() - {"parcels_version", "name", "parcels"}:
        yield Issue("$", "expected only parcels_version, name and parcels")
    for i, parcel in enumerate(layer["parcels"]):
        path = f"$.parcels[{i}]"
        if parcel.keys() != {"id", "pts"}:
            yield Issue(path, "expected only id and pts")
        if not house_lot(parcel["pts"]):
            yield Issue(f"{path}.pts", "expected a nearly rectangular lot with sides of 4 to 60 metres")


def load_parcels(bbox: Bbox, maps_dir: Path, *, log=lambda _msg: None) -> dict | None:
    path = parcels_path(maps_dir, bbox)
    layer = read_layer(path, "parcels", PARCELS_VERSION, ("parcels",), log)
    if layer is None:
        return None
    issue = next(LAYER_SCHEMAS["parcels"].check(layer, "$"), None) or next(parcel_issues(layer), None)
    if issue:
        log(f"map: ignoring invalid layer {path.name} ({issue.path} {issue.message})")
        return None
    if len({p["id"] for p in layer["parcels"]}) != len(layer["parcels"]):
        log(f"map: ignoring invalid layer {path.name} (duplicate parcel id)")
        return None
    return layer
