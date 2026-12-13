#!/usr/bin/env python3
"""Find mapped buildings whose footprint reaches onto a street's asphalt, in every bundled map pack.

Each directed edge's asphalt runs from `asphalt[0]` to `asphalt[1]` metres right of its centreline
(jev/osm/graph.py asphalt_span: the pack's own lane count, lane width, width and parking). Along each
centreline segment, every building footprint is clipped to that band. A building intrudes when the
clipped part has an area; its depth is how far it reaches past the nearer asphalt edge, and it reaches
a travel lane when it crosses the outer edge of the outermost lane on that side. A two-way street is
two directed edges over one centreline, so a building is reported once, at its deepest edge.

    uv run scripts/audit_building_clearance.py                 # every bundled map, summary
    uv run scripts/audit_building_clearance.py --map victoria  # one map
    uv run scripts/audit_building_clearance.py --json out.json # also write the full report
    uv run scripts/audit_building_clearance.py --cleared       # after the load-time clearance rule

With --cleared the footprints are first passed through the clearance rule the browser applies when it
loads a pack (static/js/map/building-clearance.js), read from scripts/building_clearance_node.mjs's
output; without it the committed pack is measured as stored.
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.config import MAPS_DIR, PRESET_BBOXES  # noqa: E402
from jev.maps import MAP_CATALOG  # noqa: E402
from jev.osm.bridges import bridges_path  # noqa: E402
from jev.osm.cache import decode_json  # noqa: E402
from jev.osm.pack import pack_path  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
MIN_AREA_M2 = 0.01  # a clipped sliver smaller than this is rounding, not an intrusion
CELL = 50.0
BUCKETS = (0.25, 0.5, 1.0, 2.0)


def _clip(poly, axis, bound, keep_below):
    """Sutherland-Hodgman against one axis-aligned half-plane (axis 0 = s, 1 = lateral)."""
    out = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        ina = a[axis] <= bound if keep_below else a[axis] >= bound
        inb = b[axis] <= bound if keep_below else b[axis] >= bound
        if ina:
            out.append(a)
        if ina != inb:
            t = (bound - a[axis]) / (b[axis] - a[axis])
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def _area(poly):
    return abs(sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(poly, poly[1:] + poly[:1]))) / 2.0


def _bounds(pts):
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


class Grid:
    def __init__(self, buildings):
        self.cells = {}
        self.bounds = []
        for i, b in enumerate(buildings):
            if len(b["pts"]) < 3:  # left out by the clearance rule, its index kept
                self.bounds.append(None)
                continue
            box = _bounds(b["pts"])
            self.bounds.append(box)
            for key in self._keys(box):
                self.cells.setdefault(key, []).append(i)

    @staticmethod
    def _keys(box):
        for cx in range(math.floor(box[0] / CELL), math.floor(box[2] / CELL) + 1):
            for cy in range(math.floor(box[1] / CELL), math.floor(box[3] / CELL) + 1):
                yield cx, cy

    def query(self, box):
        seen = set()
        for key in self._keys(box):
            for i in self.cells.get(key, ()):
                if i in seen:
                    continue
                seen.add(i)
                b = self.bounds[i]
                if b[0] <= box[2] and b[2] >= box[0] and b[1] <= box[3] and b[3] >= box[1]:
                    yield i


def _lane_edges(edge):
    """Outer edges of the travel lanes, (left, right) of the centreline."""
    offsets, w = edge["lane_offsets"], edge["lane_width"]
    right = max(offsets) + w / 2.0
    if edge["oneway"]:
        left = min(offsets) - w / 2.0
    else:  # the oncoming lanes fill the rest of the street's width to the left
        left = -(edge["width"] - edge["lanes"] * w)
    return left, right


def _bridge_spans(path):
    if not path.is_file():
        return {}
    spans = {}
    for span in json.loads(path.read_text()).get("spans", []):
        spans.setdefault(span["edge"], []).append((span["from"], span["to"]))
    return spans


def intrusions(pack, bridges=None):
    """Every building that reaches the asphalt, at its deepest edge, deepest first."""
    buildings = pack["buildings"]
    grid = Grid(buildings)
    bridges = bridges or {}
    worst = {}
    for edge in pack["edges"]:
        a0, a1 = edge["asphalt"]
        left_lane, right_lane = _lane_edges(edge)
        reach = max(abs(a0), abs(a1))
        pts = edge["pts"]
        s_start = 0.0
        for p, q in zip(pts, pts[1:]):
            dx, dy = q[0] - p[0], q[1] - p[1]
            length = math.hypot(dx, dy)
            if length < 1e-9:
                continue
            ux, uy = dx / length, dy / length
            box = (
                min(p[0], q[0]) - reach,
                min(p[1], q[1]) - reach,
                max(p[0], q[0]) + reach,
                max(p[1], q[1]) + reach,
            )
            for i in grid.query(box):
                local = [
                    ((x - p[0]) * ux + (y - p[1]) * uy, (x - p[0]) * uy - (y - p[1]) * ux)
                    for x, y in buildings[i]["pts"]
                ]
                part = _clip(local, 0, 0.0, False)
                part = part and _clip(part, 0, length, True)
                part = part and _clip(part, 1, a0, False)
                part = part and _clip(part, 1, a1, True)
                if len(part) < 3:
                    continue
                area = _area(part)
                if area < MIN_AREA_M2:
                    continue
                lmin = min(v[1] for v in part)
                lmax = max(v[1] for v in part)
                right_depth, left_depth = a1 - lmin, lmax - a0
                side = "right" if right_depth <= left_depth else "left"
                depth = min(right_depth, left_depth)
                nearest = lmin if side == "right" else lmax
                lane = nearest < right_lane if side == "right" else nearest > left_lane
                s_at = s_start + min(v[0] for v in part)
                on_bridge = any(lo - 1.0 <= s_at <= hi + 1.0 for lo, hi in bridges.get(edge["id"], ()))
                record = {
                    "building": i,
                    "edge": edge["id"],
                    "street": edge["name"],
                    "cls": edge["cls"],
                    "station": round(s_at, 1),
                    "side": side,
                    "lateral": round(nearest, 2),
                    "asphalt_edge": round(a1 if side == "right" else a0, 2),
                    "depth": round(depth, 2),
                    "area": round(area, 2),
                    "travel_lane": lane,
                    "on_bridge": on_bridge,
                    "height": buildings[i]["h"],
                }
                best = worst.get(i)
                if best is None or (record["depth"], record["area"]) > (best["depth"], best["area"]):
                    worst[i] = record
            s_start += length
    return sorted(worst.values(), key=lambda r: (-r["depth"], -r["area"], r["building"]))


def summary(map_id, pack_file, rows):
    out = {
        "map": map_id,
        "pack": pack_file,
        "buildings": None,
        "intruding": len(rows),
        "into_travel_lane": sum(1 for r in rows if r["travel_lane"]),
        "on_bridge": sum(1 for r in rows if r["on_bridge"]),
        "deeper_than": {str(b): sum(1 for r in rows if r["depth"] > b) for b in BUCKETS},
        "worst": rows[0] if rows else None,
        "ids": [r["building"] for r in rows],
        "rows": rows,
    }
    return out


def rule_summary(changed):
    """What the clearance rule did to one map: buildings cut back, split and left out, and the area."""
    return {
        "changed": len(changed),
        "cut_back": sum(1 for c in changed if len(c["parts"]) == 1),
        "split": sum(1 for c in changed if len(c["parts"]) > 1),
        "left_out": [c["index"] for c in changed if not c["parts"]],
        "area_before_m2": round(sum(c["area"] for c in changed), 1),
        "area_after_m2": round(sum(sum(c["parts"]) for c in changed), 1),
        "buildings": changed,
    }


def cleared_packs(map_ids):
    """Footprints after the browser's load-time clearance rule, from the Node helper."""
    result = subprocess.run(
        ["node", "--experimental-default-type=module", str(ROOT / "scripts" / "building_clearance_node.mjs"), *map_ids],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(result.stdout)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--map", action="append", choices=[m["id"] for m in MAP_CATALOG], help="only this map")
    parser.add_argument("--json", type=Path, help="write the full report here")
    parser.add_argument("--cleared", action="store_true", help="measure after the load-time clearance rule")
    args = parser.parse_args(argv)
    ids = args.map or [m["id"] for m in MAP_CATALOG]
    cleared = cleared_packs(ids) if args.cleared else {}
    maps = []
    for map_id in ids:
        bbox = PRESET_BBOXES[map_id]
        path = pack_path(MAPS_DIR, bbox)
        pack = decode_json(path.read_bytes())
        stored = len(pack["buildings"])
        if args.cleared:
            pack = dict(pack, buildings=cleared[map_id]["buildings"])
        rows = intrusions(pack, _bridge_spans(bridges_path(MAPS_DIR, bbox)))
        report = summary(map_id, path.name, rows)
        report["buildings"] = stored
        if args.cleared:
            report["rule"] = rule_summary(cleared[map_id]["cleared"])
        maps.append(report)
        worst = report["worst"]
        where = (
            "building %d, %.2f m into %s %s (%s) at %.1f m%s"
            % (
                worst["building"],
                worst["depth"],
                worst["street"] or "unnamed",
                worst["edge"],
                worst["side"],
                worst["station"],
                ", bridge" if worst["on_bridge"] else "",
            )
            if worst
            else "none"
        )
        print(
            "%-15s %4d buildings  %3d intruding  %3d into a travel lane  worst: %s"
            % (map_id, report["buildings"], report["intruding"], report["into_travel_lane"], where)
        )
        if args.cleared:
            rule = report["rule"]
            print(
                "%-15s rule changed %d (%d cut back, %d split, %d left out), %.1f of %.1f m2 kept"
                % (
                    "",
                    rule["changed"],
                    rule["cut_back"],
                    rule["split"],
                    len(rule["left_out"]),
                    rule["area_after_m2"],
                    rule["area_before_m2"],
                )
            )
    if args.json:
        doc = {
            "rule": "cleared" if args.cleared else "as stored",
            "min_area_m2": MIN_AREA_M2,
            "maps": maps,
        }
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(doc, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
