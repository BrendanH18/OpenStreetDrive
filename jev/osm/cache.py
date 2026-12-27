"""Read map caches and publish files only once their contents are complete."""

from __future__ import annotations

import json
import os
from math import isfinite
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Callable, Optional, Tuple

from .parse import OsmData


Bbox = Tuple[float, float, float, float]


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key[:80]!r}")
        result[key] = value
    return result


def _finite_float(token):
    value = float(token)
    if not isfinite(value):
        raise ValueError("non-finite JSON number")
    return value


def decode_json(raw: bytes) -> dict:
    """Decode the UTF-8 format used by current and legacy map artifacts."""
    return json.loads(
        raw.decode("utf-8"),
        object_pairs_hook=_unique_object,
        parse_float=_finite_float,
        parse_constant=_finite_float,
    )


def read_layer(
    path: Path,
    layer: str,
    version: str,
    fields: tuple[str, ...],
    log: Callable[[str], None],
    *,
    optional: tuple[str, ...] = (),
) -> dict | None:
    """Read a derived layer, treating corrupt data as a cache miss."""
    try:
        if not path.is_file():
            return None
        data = decode_json(path.read_bytes())
        extract = path.name.split(".", 1)[0]
        if not isinstance(data, dict) or data.get(f"{layer}_version") != version:
            raise ValueError(f"expected a v{version} {layer} object")
        if "name" in data and data["name"] not in ("", extract):
            raise ValueError("layer belongs to a different extract")
        for field in (*fields, *(name for name in optional if name in data)):
            records = data.get(field)
            if not isinstance(records, list) or any(not isinstance(record, dict) for record in records):
                raise ValueError(f"{field} must be an array of objects")
        return data
    except (OSError, ValueError, RecursionError) as err:
        log(f"map: ignoring invalid layer {path.name} ({err})")
        return None


def layer_reader(module: str, layer: str, version: str, fields: tuple[str, ...]):
    """Bind the file name and cache validation to the same layer version."""

    def path_for(maps_dir: Path, bbox: Bbox) -> Path:
        from .fetch import cache_key

        return maps_dir / f"{cache_key(bbox)}.{layer}.v{version}.json"

    def load(bbox: Bbox, maps_dir: Path, *, log=lambda _msg: None) -> Optional[dict]:
        return read_layer(path_for(maps_dir, bbox), layer, version, fields, log)

    for fn, name in ((path_for, f"{layer}_path"), (load, f"load_{layer}")):
        fn.__module__ = module
        fn.__name__ = fn.__qualname__ = name
    return path_for, load


def layer_input(load_layer, bbox, maps_dir, force, log, load_osm):
    """Return (cached layer, raw OSM), reading the source only for a rebuild."""
    cached = None if force else load_layer(bbox, maps_dir, log=log)
    if cached is not None:
        return cached, None
    if load_osm is not None:
        return None, load_osm()
    from .fetch import read_cached_osm

    return None, read_cached_osm(bbox, maps_dir, log)


def layer_builder(path_for, load_layer, derive, describe):
    """Bind the layer-specific operations to the shared offline map cache."""

    def build(
        bbox: tuple[float, float, float, float],
        maps_dir: Path,
        pack: dict,
        force: bool = False,
        log: Callable[[str], None] = lambda _msg: None,
        *,
        load_osm: Callable[[], OsmData | None] | None = None,
    ) -> dict | None:
        """Use a cached layer or derive it from the local OSM extract. Never download a map."""
        cached, osm = layer_input(load_layer, bbox, maps_dir, force, log, load_osm)
        if osm is None:
            return cached
        path = path_for(maps_dir, bbox)
        layer = derive(osm, pack)
        write_json(path, layer)
        log(f"map: built {path.name} ({describe(layer)})")
        return layer

    # Keep builders importable by name, including across worker processes.
    build.__module__ = derive.__module__
    build.__name__ = build.__qualname__ = "build_" + derive.__name__.removesuffix("_from_osm")
    return build


def write_bytes(path: Path, data: bytes, *, replace: bool = True) -> None:
    with TemporaryDirectory(prefix=".map-write-", dir=path.parent) as work:
        temporary = Path(work) / path.name
        with temporary.open("wb") as handle:
            handle.write(data)
            handle.flush()
            # On disk before it is published: a crash right after the rename must not leave a
            # truncated pack or layer under its final name.
            os.fsync(handle.fileno())
        if replace:
            temporary.replace(path)
        else:
            path.hardlink_to(temporary)


def write_json(path: Path, data: dict, *, replace: bool = True) -> None:
    write_bytes(path, json.dumps(data, separators=(",", ":"), allow_nan=False).encode("utf-8"), replace=replace)
