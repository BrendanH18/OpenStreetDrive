"""Reserved lanes from way tags, independent of the street pack.

Lane indices run left to right in each direction. Conditional schedules use weekday
indices (Monday=0) and minutes since midnight; unsupported conditions are retained
and conservatively treated as always active by the sim rather than silently opened.
"""

from __future__ import annotations
import re
from . import fetch
from .cache import layer_input, read_layer, write_json
from .graph import parse_digits

DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]


def parse_hours(value):
    windows = []
    for clause in value.split(";"):
        match = re.fullmatch(r"[^@]+@\s*\(([^\d()]*)(\d[^()]*)\)\s*", clause)
        if not match:
            return None
        weekdays = match[1].strip()
        days = set()
        for span in weekdays.split(",") if weekdays else []:
            bounds = [day.strip() for day in span.split("-")]
            if len(bounds) > 2 or any(day not in DAYS for day in bounds):
                return None
            i, j = DAYS.index(bounds[0]), DAYS.index(bounds[-1])
            days.update((i + k) % 7 for k in range((j - i) % 7 + 1))
        for span in match[2].split(","):
            time = re.fullmatch(r"(\d\d?):(\d\d)\s*-\s*(\d\d?):(\d\d)", span.strip())
            if not time:
                return None
            h, m, eh, em = map(int, time.groups())
            start, end = h * 60 + m, eh * 60 + em
            if start >= 1440 or end > 1440 or m > 59 or em > 59:
                return None
            windows.append({"days": sorted(days or range(7)), "start": start, "end": end})
    return windows or None


def _lane_cells(value, edge, forward, directional):
    cells = [cell.strip() for cell in value.split("|")]
    n = edge["lanes"]
    if directional or edge.get("oneway"):
        return cells[:n]
    # A two-way list runs left to right in the OSM way's direction.
    return cells[-n:] if forward else cells[:n][::-1]


def _reservation_tags(tags, direction):
    chosen = {}
    for keys in (("bus:lanes", "psv:lanes"), ("lanes:bus", "lanes:psv")):
        for base in keys:
            for key in (base + ":" + direction, base):
                value = tags.get(key + ":conditional") or tags.get(key, "")
                if not value.strip():
                    continue
                chosen[key] = value
                break
        if chosen:
            break  # Explicit lists take precedence over counts, even when all cells are open.
    for key in ("busway:right", "busway:left", "busway"):
        value = tags.get(key + ":conditional") or tags.get(key)
        if value:
            chosen[key] = value
    return chosen


def _reserved_indexes(key, base, edge, forward):
    directional = key.endswith((":forward", ":backward"))
    if key.startswith(("bus:lanes", "psv:lanes")):
        cells = _lane_cells(base, edge, forward, directional)
        return [i for i, cell in enumerate(cells) if cell in ("designated", "exclusive")]
    n = edge["lanes"]
    oneway = edge.get("oneway")
    if key.startswith("lanes:"):
        count = parse_digits(base) if base.isdecimal() else None
        if count is None:
            return []
        if not oneway and not directional:
            count //= 2  # an undirected count on a two-way street is both ways together
        return range(max(0, n - count), n)
    side = key.partition(":")[2]
    applies = oneway or not side or side == ("right" if forward else "left")
    if (base in ("lane", "designated") and applies) or (base == "opposite_lane" and not forward):
        return [0 if oneway and side == "left" else n - 1]
    return []


def buslanes_path(maps_dir, bbox):
    return maps_dir / (fetch.cache_key(bbox) + ".buslanes.v1.json")


def load_buslanes(bbox, maps_dir, *, log=lambda _msg: None):
    return read_layer(buslanes_path(maps_dir, bbox), "buslanes", "1", ("lanes",), log)


def build_buslanes(bbox, maps_dir, pack, force=False, log=lambda m: None, *, load_osm=None):
    path = buslanes_path(maps_dir, bbox)
    cached, osm = layer_input(load_buslanes, bbox, maps_dir, force, log, load_osm)
    if osm is None:
        return cached
    layer = buslanes_from_osm(osm, pack)
    write_json(path, layer)
    log("map: built %s (%d reserved lanes)" % (path.name, len(layer["lanes"])))
    return layer


def buslanes_from_osm(osm, pack):
    ways = {w["id"]: w for w in osm.ways}
    from .project import Projection
    from .crossings import _snap

    proj = Projection(pack["origin"]["lat"], pack["origin"]["lon"])
    tagged = []
    for w in osm.ways:
        if any("bus" in k or "psv" in k for k in w["tags"]):
            pts = [proj.to_xy(*osm.nodes[n][:2]) for n in w["nodes"] if n in osm.nodes]
            if len(pts) > 1:
                tagged.append(
                    (w, {"pts": pts, "length": sum(__import__("math").dist(a, b) for a, b in zip(pts, pts[1:]))})
                )
    result = []
    for edge in pack["edges"]:
        way = ways.get(edge.get("osm_way"))
        forward = edge.get("forward", True)
        if not way:
            # Packs deliberately omit source way ids. Match a way containing both
            # endpoint nodes, or its centreline if today's OSM has split that way.
            a, b = int(edge["from"][1:]), int(edge["to"][1:])
            for w, geom in tagged:
                if a in w["nodes"] and b in w["nodes"]:
                    way, forward = w, w["nodes"].index(a) < w["nodes"].index(b)
                    break
                if w["tags"].get("name") != edge.get("name"):
                    continue
                hits = [_snap([geom], p, 2) for p in (edge["pts"][0], edge["pts"][-1])]
                if all(hits) and abs(hits[1][1] - hits[0][1]) > edge["length"] * 0.8:
                    way, forward = w, hits[1][1] > hits[0][1]
                    break
        tags = way["tags"] if way else {}
        direction = "forward" if forward else "backward"
        reserved = {}
        for key, value in _reservation_tags(tags, direction).items():
            conditional = value if tags.get(key + ":conditional") or "@" in value else None
            by_lane = {}
            for clause in value.split(";") if conditional else [value]:
                base = clause.partition("@")[0].strip()
                for lane in _reserved_indexes(key, base, edge, forward):
                    by_lane.setdefault(lane, []).append(clause)
            for lane, clauses in by_lane.items():
                hours = parse_hours(";".join(clauses)) if conditional else None
                reserved[lane] = (key, conditional, hours)
        for lane, (key, conditional, hours) in sorted(reserved.items()):
            allowed = ["bus"]
            if "psv" in key:
                allowed.append("taxi")
            for mode in ("taxi", "bicycle"):
                local = mode + ":lanes:" + direction
                val = tags.get(local, tags.get(mode + ":lanes", ""))
                cells = _lane_cells(val, edge, forward, local in tags)
                if (
                    (
                        mode == "bicycle"
                        and any(
                            tags.get(k, "").startswith("share_busway")
                            for k in (
                                "cycleway",
                                "cycleway:both",
                                "cycleway:" + ("right" if forward else "left"),
                                "cycleway:" + ("right" if forward else "left") + ":conditional",
                            )
                        )
                    )
                    or tags.get(mode) in ("yes", "designated")
                    or (lane < len(cells) and cells[lane] in ("yes", "designated"))
                ):
                    if mode not in allowed:
                        allowed.append(mode)
            result.append(
                {
                    "edge": edge["id"],
                    "lane": lane,
                    "allowed": allowed,
                    "hours": hours,
                    **({"conditional": conditional} if conditional else {}),
                }
            )
    return {"buslanes_version": "1", "name": pack.get("name", ""), "lanes": result}
