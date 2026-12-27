"""The sea and its harbour edges around a map pack, from OpenStreetMap's coastline: render-only scenery.

    coast = build_coast(bbox, maps_dir, pack)              # cached beside the pack; None without a download
    coast = coast_from_osm(osm, pack)

OSM draws the sea's edge as `natural=coastline` ways, each with the land on its left and the water on
its right, and leaves the sea itself unmapped. The street download (fetch.py) has neither, and the
shore of a harbour town often lies just past the map's edge, so the coast comes from its own small
download of a wider box (fetch.fetch_coast_xml): the coastline, harbour works and beaches within MARGIN_M of the
pack's extent and a little beyond.

The layer keeps:

- `sea`: the water as polygons ({id, outer, holes}, open rings in pack metres), clipped to the extent
  grown by MARGIN_M. Coastline ways are joined head to tail, cut where they cross that box, and each
  piece is closed round the box clockwise, so the water stays on the right; an island inside is a hole.
  A sea that would cover more than MAX_FLOODED of the pack's junctions (a broken or reversed
  coastline) is dropped rather than drowning the streets.
- `shores`: the coastline inside the box ({id, pts}, land on the left), for the shallows' tint.
- `quays`: the stretches of coastline within REACH_M of a pack street's centreline and within HARBOUR_M of
  harbour works (`man_made` pier, quay or breakwater), at least SHORE_CLEAR_M from the asphalt, out of
  buildings and away from a beach ({id, edge, gap, pts, widths}; land on the left): where a street runs
  along a harbour, the edge the renderer dresses with a quay, a railing, bollards and lamps. A park
  shore or a beach with no works by it stays as it was, and so does coastline under a bridge or along
  a causeway's kerb (the street's own footway is there). `edge` is the nearest street and
  `gap` how far its centreline comes. `widths` is the room inland of each point for a boardwalk, up to
  BOARDWALK_M, stopping short of a street's asphalt and footway or a building.
- `piers`: wharves and piers (`man_made=pier`) within PIER_REACH_M of a street, as deck outlines ({id,
  name, ring}); a pier drawn as a line is widened by its `width` tag or PIER_WIDTH_M. A pier that a
  street crosses is left out: the deck would cover the road.

Nothing in the simulation reads it: the coast is scenery (static/js/render/harbour.js), and it is left
out of the map's fingerprint (static/js/brain/recording.js), so adding it leaves every recording,
benchmark and replay as it was. The file is separate from the pack (`<key>.coast.v1.json`).
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple

from .. import geometry as g
from . import fetch
from .cache import read_layer, write_json
from .parse import OsmData
from .project import Projection
from .zones import _to_segment as _seg_dist

COAST_VERSION = "1"
MARGIN_M = 1500.0  # how far past the map's extent the sea is kept (a harbour's far shore)
SIMPLIFY_M = 1.5
REACH_M = 120.0  # coastline this near a street's centreline is the street's waterfront
HARBOUR_M = 150.0  # ... and a harbour's, with a pier, quay or breakwater this near
PIER_REACH_M = 150.0
QUAY_STEP_M = 3.0
MIN_QUAY_M = 12.0
BEACH_M = 15.0  # coastline this near a beach is a beach, not a quay
BOARDWALK_M = 6.0
FOOTWAY_M = 2.5  # kept clear beside a street's asphalt
SHORE_CLEAR_M = 3.0  # a shore nearer a street's asphalt than this is the street's own edge
PIER_WIDTH_M = 3.0
MAX_FLOODED = 0.2

Bbox = Tuple[float, float, float, float]
Point = Tuple[float, float]


def coast_path(maps_dir: Path, bbox: Bbox) -> Path:
    return maps_dir / ("%s.coast.v%s.json" % (fetch.cache_key(bbox), COAST_VERSION))


def load_coast(bbox: Bbox, maps_dir: Path, *, log=lambda _msg: None) -> Optional[dict]:
    return read_layer(coast_path(maps_dir, bbox), "coast", COAST_VERSION, ("sea", "shores", "quays", "piers"), log)


def coast_bbox(bbox: Bbox, margin_m: float = MARGIN_M + 300.0) -> Bbox:
    """The box the coast is downloaded for: the map's, grown by `margin_m` on every side."""
    w, s, e, n = bbox
    lat = math.radians((s + n) / 2)
    dlat = margin_m / 110574.0
    dlon = margin_m / (111320.0 * max(0.1, math.cos(lat)))
    return (w - dlon, s - dlat, e + dlon, n + dlat)


def build_coast(
    bbox: Bbox,
    maps_dir: Path,
    pack: dict,
    force: bool = False,
    log: Callable[[str], None] = lambda m: None,
    *,
    load_osm: Callable[[], OsmData | None] | None = None,
) -> Optional[dict]:
    """The cached coast for a bbox, built from its coast download if that is on disk (`load_osm`, when
    given, supplies it instead: scripts/fetch_map.py downloads it). None when there is neither."""
    path = coast_path(maps_dir, bbox)
    if not force:
        cached = load_coast(bbox, maps_dir, log=log)
        if cached is not None:
            return cached
    osm = fetch.read_cached_coast(bbox, maps_dir, log) if load_osm is None else load_osm()
    if osm is None:
        if force and path.is_file():
            # The old quays refer to edge ids in the previous street pack.
            path.unlink()
            log(f"map: removed {path.name} (no saved coast download for the replacement pack)")
        return None
    layer = coast_from_osm(osm, pack)
    write_json(path, layer)
    log(
        "map: built %s (%d sea polygons, %d quays, %d piers)"
        % (path.name, len(layer["sea"]), len(layer["quays"]), len(layer["piers"]))
    )
    return layer


# --- geometry ---


def _inside(ring: Sequence[Point], p: Point) -> bool:
    """Point in polygon; the ring may be open or closed."""
    c = False
    n = len(ring)
    for i in range(n):
        (ax, ay), (bx, by) = ring[i - 1], ring[i]
        if (ay > p[1]) != (by > p[1]) and p[0] < ax + (p[1] - ay) * (bx - ax) / (by - ay):
            c = not c
    return c


def _area(ring: Sequence[Point]) -> float:
    a = 0.0
    for i in range(len(ring)):
        (ax, ay), (bx, by) = ring[i - 1], ring[i]
        a += ax * by - bx * ay
    return a / 2


class _Box:
    """An axis-aligned box and the clockwise walk round its edge (sim y is north, so clockwise runs
    east along the top, south down the right, west along the bottom and north up the left)."""

    def __init__(self, x0: float, y0: float, x1: float, y1: float):
        self.x0, self.y0, self.x1, self.y1 = x0, y0, x1, y1
        self.w, self.h = x1 - x0, y1 - y0
        self.perimeter = 2 * (self.w + self.h)
        self.corners = [
            (0.0, (x0, y1)),
            (self.w, (x1, y1)),
            (self.w + self.h, (x1, y0)),
            (2 * self.w + self.h, (x0, y0)),
        ]

    def contains(self, p: Point) -> bool:
        return self.x0 <= p[0] <= self.x1 and self.y0 <= p[1] <= self.y1

    def on_edge(self, p: Point, eps: float = 1e-6) -> bool:
        return self.contains(p) and min(p[0] - self.x0, self.x1 - p[0], p[1] - self.y0, self.y1 - p[1]) <= eps

    def param(self, p: Point) -> float:
        """Where a point on (or snapped to) the edge lies along the clockwise walk from the top left."""
        x, y = p
        d = {
            "top": abs(y - self.y1),
            "right": abs(x - self.x1),
            "bottom": abs(y - self.y0),
            "left": abs(x - self.x0),
        }
        side = min(d, key=d.get)
        if side == "top":
            return x - self.x0
        if side == "right":
            return self.w + (self.y1 - y)
        if side == "bottom":
            return self.w + self.h + (self.x1 - x)
        return (2 * self.w + self.h + (y - self.y0)) % self.perimeter

    def snap(self, p: Point) -> Point:
        """The nearest point of the edge."""
        x, y = min(max(p[0], self.x0), self.x1), min(max(p[1], self.y0), self.y1)
        d = [x - self.x0, self.x1 - x, y - self.y0, self.y1 - y]
        k = d.index(min(d))
        return [(self.x0, y), (self.x1, y), (x, self.y0), (x, self.y1)][k]

    def walk(self, a: float, b: float) -> List[Point]:
        """The corners passed going clockwise from edge position a to b."""
        span = (b - a) % self.perimeter
        out = []
        for offset in sorted(((c - a) % self.perimeter, xy) for c, xy in self.corners):
            if 0 < offset[0] < span:
                out.append(offset[1])
        return out

    def clip(self, a: Point, b: Point) -> Optional[Tuple[Point, Point, float, float]]:
        """Liang-Barsky: the part of segment ab inside the box and its parameters, or None."""
        t0, t1 = 0.0, 1.0
        dx, dy = b[0] - a[0], b[1] - a[1]
        for p, q in ((-dx, a[0] - self.x0), (dx, self.x1 - a[0]), (-dy, a[1] - self.y0), (dy, self.y1 - a[1])):
            if p == 0:
                if q < 0:
                    return None
                continue
            r = q / p
            if p < 0:
                if r > t1:
                    return None
                t0 = max(t0, r)
            elif r < t0:
                return None
            else:
                t1 = min(t1, r)
        return (a[0] + dx * t0, a[1] + dy * t0), (a[0] + dx * t1, a[1] + dy * t1), t0, t1


def join_chains(ways: Sequence[List[int]]) -> List[List[int]]:
    """Coastline ways joined head to tail at shared nodes (never reversed: the land stays on the left)."""
    left = [list(w) for w in ways if len(w) >= 2]
    by_head: Dict[int, List[int]] = {}
    for i, w in enumerate(left):
        by_head.setdefault(w[0], []).append(i)
    used = [False] * len(left)
    chains = []
    # start from ways nothing runs into, so an open chain is joined from its first way
    tails = {w[-1] for w in left}
    order = sorted(range(len(left)), key=lambda i: left[i][0] in tails)
    for i in order:
        if used[i]:
            continue
        used[i] = True
        chain = list(left[i])
        while chain[-1] != chain[0]:
            nxt = next((j for j in by_head.get(chain[-1], ()) if not used[j]), None)
            if nxt is None:
                break
            used[nxt] = True
            chain += left[nxt][1:]
        chains.append(chain)
    return chains


def clip_chain(pts: Sequence[Point], box: _Box) -> List[List[Point]]:
    """The pieces of a polyline inside the box, in order. A piece that starts or ends inside the box
    (the coastline stops there) is carried straight on to the box's nearest edge."""
    pieces: List[List[Point]] = []
    cur: Optional[List[Point]] = None
    for a, b in zip(pts, pts[1:]):
        c = box.clip(a, b)
        if c is None:
            if cur:
                pieces.append(cur)
            cur = None
            continue
        p, q, _t0, t1 = c
        if cur is None:
            cur = [p]
        elif math.hypot(cur[-1][0] - p[0], cur[-1][1] - p[1]) > 1e-6:
            cur.append(p)
        cur.append(q)
        if t1 < 1:
            pieces.append(cur)
            cur = None
    if cur:
        pieces.append(cur)
    closed = len(pts) > 3 and pts[0] == pts[-1]
    if closed and len(pieces) > 1 and not box.on_edge(pieces[0][0]) and not box.on_edge(pieces[-1][-1]):
        pieces[0] = pieces.pop() + pieces[0][1:]
    if closed and len(pieces) == 1 and pieces[0][0] == pieces[0][-1] and not box.on_edge(pieces[0][0]):
        return [pieces[0]]  # a whole ring inside: an island (or a lagoon)
    out = []
    for piece in pieces:
        if not box.on_edge(piece[0]):
            piece = [box.snap(piece[0]), *piece]
        if not box.on_edge(piece[-1]):
            piece = [*piece, box.snap(piece[-1])]
        out.append(piece)
    return out


def sea_polygons(chains: Sequence[List[Point]], box: _Box) -> Tuple[List[dict], List[List[Point]]]:
    """The water inside the box, from coastline chains with the land on their left: ([{outer, holes}],
    the clipped shore pieces)."""
    pieces, rings = [], []
    for chain in chains:
        for piece in clip_chain(chain, box):
            if piece[0] == piece[-1] and not box.on_edge(piece[0]):
                rings.append(piece[:-1])
            else:
                pieces.append(piece)
    polygons: List[List[Point]] = []
    used = [False] * len(pieces)
    starts = [box.param(p[0]) for p in pieces]
    ends = [box.param(p[-1]) for p in pieces]
    for i in range(len(pieces)):
        if used[i]:
            continue
        used[i] = True
        ring, cur, start = list(pieces[i]), ends[i], i
        for _guard in range(len(pieces) + 1):
            candidates = [k for k in range(len(pieces)) if not used[k] or k == start]
            # the next piece to come in, clockwise round the box (one at the very point comes first)
            j = min(candidates, key=lambda k: ((starts[k] - cur) % box.perimeter, k != start))
            ring += box.walk(cur, starts[j])
            if j == start:
                break
            used[j] = True
            ring += pieces[j]
            cur = ends[j]
        polygons.append(ring)
    islands = []
    for ring in rings:
        area = _area(ring)
        if area < 0:  # clockwise: water enclosed by land
            polygons.append(ring)
        elif area > 0:
            islands.append(ring)
    if not pieces and any(not any(_inside(outer, island[0]) for outer in polygons) for island in islands):
        # With only offshore islands, the sea extends to all four edges.
        polygons.append([point for _, point in box.corners])
    seas = []
    for outer in polygons:
        if abs(_area(outer)) < 100:
            continue
        holes = [r for r in islands if _inside(outer, r[0])]
        seas.append({"outer": outer, "holes": holes})
    shores = pieces + [r + [r[0]] for r in rings]
    return seas, shores


class _Streets:
    """Street centrelines for gaps, and the asphalt on either side for clearances."""

    CELL = 50.0

    def __init__(self, pack: dict):
        self.segs: Dict[Tuple[int, int], List[tuple]] = {}
        self.asphalt: List[tuple] = []
        for e in pack.get("edges", []):
            half = float(e.get("width", 7.0)) / 2
            left, right = e.get("asphalt") or (-half, half)
            pts = e.get("pts") or []
            middle = g.offset_polyline(pts, (left + right) / 2)
            for a, b, u, v in zip(pts, pts[1:], middle, middle[1:]):
                surface = (u, v, (right - left) / 2)
                self.asphalt.append(surface)
                seg = (a, b, e["id"], surface)
                for key in self._cells(a, b):
                    self.segs.setdefault(key, []).append(seg)

    def _cells(self, a, b):
        c = self.CELL
        x0, x1 = sorted((a[0], b[0]))
        y0, y1 = sorted((a[1], b[1]))
        return {(i, j) for i in range(int(x0 // c), int(x1 // c) + 1) for j in range(int(y0 // c), int(y1 // c) + 1)}

    def _nearby(self, p: Point, reach: float):
        c = self.CELL
        r = int(math.ceil(reach / c))
        gx, gy = int(p[0] // c), int(p[1] // c)
        seen = set()
        for i in range(gx - r, gx + r + 1):
            for j in range(gy - r, gy + r + 1):
                for seg in self.segs.get((i, j), ()):
                    if id(seg) in seen:
                        continue
                    seen.add(id(seg))
                    yield seg

    def nearest(self, p: Point, reach: float) -> Tuple[float, Optional[str]]:
        """Distance to the nearest centreline and its edge id."""
        best = (math.inf, None)
        for a, b, edge, _ in self._nearby(p, reach):
            d = _seg_dist(p, a, b)
            if d < best[0]:
                best = (d, edge)
        return best

    def clearance(self, p: Point) -> float:
        """How far p is from the nearest street's asphalt edge (negative on the road)."""
        return min((_seg_dist(p, a, b) - half for _, _, _, (a, b, half) in self._nearby(p, 20.0)), default=math.inf)


class _Segments:
    """Line segments bucketed for "is any within r" queries."""

    CELL = 50.0

    def __init__(self, lines: Sequence[Sequence[Point]]):
        self.cells: Dict[Tuple[int, int], List[Tuple[Point, Point]]] = {}
        c = self.CELL
        for line in lines:
            for a, b in zip(line, line[1:]):
                for i in range(int(min(a[0], b[0]) // c), int(max(a[0], b[0]) // c) + 1):
                    for j in range(int(min(a[1], b[1]) // c), int(max(a[1], b[1]) // c) + 1):
                        self.cells.setdefault((i, j), []).append((a, b))

    def within(self, p: Point, r: float) -> bool:
        c, k = self.CELL, int(math.ceil(r / self.CELL))
        gx, gy = int(p[0] // c), int(p[1] // c)
        return any(
            _seg_dist(p, a, b) <= r
            for i in range(gx - k, gx + k + 1)
            for j in range(gy - k, gy + k + 1)
            for a, b in self.cells.get((i, j), ())
        )


class _Buildings:
    CELL = 40.0

    def __init__(self, pack: dict):
        self.cells: Dict[Tuple[int, int], List[List[Point]]] = {}
        for b in pack.get("buildings", []):
            pts = b.get("pts") if isinstance(b, dict) else None
            if not pts or len(pts) < 3:
                continue
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            for i in range(int(min(xs) // self.CELL), int(max(xs) // self.CELL) + 1):
                for j in range(int(min(ys) // self.CELL), int(max(ys) // self.CELL) + 1):
                    self.cells.setdefault((i, j), []).append(pts)

    def inside(self, p: Point) -> bool:
        return any(_inside(r, p) for r in self.cells.get((int(p[0] // self.CELL), int(p[1] // self.CELL)), ()))


def _quays(
    shores: Sequence[List[Point]], streets: _Streets, buildings: _Buildings, beaches, works: _Segments
) -> List[dict]:
    quays = []
    for shore in shores:
        if len(shore) < 2:
            continue
        pts = g.resample(shore, QUAY_STEP_M)
        run: List[tuple] = []

        def close():
            if len(run) >= 2 and (len(run) - 1) * QUAY_STEP_M >= MIN_QUAY_M:
                gap = min(r[2] for r in run)
                edge = min(run, key=lambda r: r[2])[3]
                quays.append(
                    {
                        "id": "q%d" % len(quays),
                        "edge": edge,
                        "gap": g.r1(gap),
                        "pts": [[g.r1(r[0][0]), g.r1(r[0][1])] for r in run],
                        "widths": [r[1] for r in run],
                    }
                )
            run.clear()

        for k, p in enumerate(pts):
            a, b = pts[max(0, k - 1)], pts[min(len(pts) - 1, k + 1)]
            d, edge = streets.nearest(p, REACH_M)
            near_beach = any(
                _inside(r, p) or min(_seg_dist(p, r[i - 1], r[i]) for i in range(len(r))) < BEACH_M for r in beaches
            )
            length = math.hypot(b[0] - a[0], b[1] - a[1]) or 1.0
            nx, ny = -(b[1] - a[1]) / length, (b[0] - a[0]) / length  # inland: left of the shore
            if (
                d > REACH_M
                or edge is None
                or near_beach
                or not works.within(p, HARBOUR_M)
                or streets.clearance(p) < SHORE_CLEAR_M
                or buildings.inside(p)
                or buildings.inside((p[0] + nx, p[1] + ny))
            ):
                close()
                continue
            width = 0.0
            step = 0.5
            while width + step <= BOARDWALK_M:
                q = (p[0] + nx * (width + step), p[1] + ny * (width + step))
                if streets.clearance(q) < FOOTWAY_M or buildings.inside(q):
                    break
                width += step
            run.append((p, round(width, 1), d, edge))
        close()
    return quays


def _pier_rings(osm: OsmData, proj: Projection) -> List[dict]:
    piers = []
    for way in osm.ways:
        tags = way["tags"]
        if tags.get("man_made") != "pier":
            continue
        pts = [proj.to_xy(*osm.nodes[n][:2]) for n in way["nodes"] if n in osm.nodes]
        if len(pts) < 2:
            continue
        name = tags.get("name", "")
        if len(pts) >= 4 and way["nodes"][0] == way["nodes"][-1] and tags.get("area") != "no":
            ring = g.douglas_peucker(pts, 0.5)[:-1]
        else:
            try:
                width = float(str(tags.get("width", "")).replace("m", "").strip())
            except ValueError:
                width = PIER_WIDTH_M
            width = min(max(width, 1.5), 20.0) if math.isfinite(width) else PIER_WIDTH_M
            line = g.dedupe_consecutive(pts)
            if len(line) < 2 or g.polyline_length(line) < 2:
                continue
            ring = g.offset_polyline(line, width / 2) + g.offset_polyline(line, -width / 2)[::-1]
        if len(ring) >= 3 and abs(_area(ring)) >= 4:
            piers.append({"id": "w%d" % way["id"], "name": name, "ring": ring})
    return piers


def _crosses(ring: Sequence[Point], segs: Sequence[tuple]) -> bool:
    """Does any street's asphalt reach into the deck outline?"""
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    for a, b, half in segs:
        pad = half + 0.5
        if max(a[0], b[0]) < x0 - pad or min(a[0], b[0]) > x1 + pad:
            continue
        if max(a[1], b[1]) < y0 - pad or min(a[1], b[1]) > y1 + pad:
            continue
        n = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) // 2))
        for k in range(n + 1):
            p = (a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)
            if _inside(ring, p) or min(_seg_dist(p, ring[i - 1], ring[i]) for i in range(len(ring))) < pad:
                return True
    return False


def coast_from_osm(osm: OsmData, pack: dict) -> dict:
    origin = pack["origin"]
    proj = Projection(origin["lat"], origin["lon"])
    x0, y0, x1, y1 = pack["extent"]
    box = _Box(x0 - MARGIN_M, y0 - MARGIN_M, x1 + MARGIN_M, y1 + MARGIN_M)

    def xy(node_ids):
        return [proj.to_xy(*osm.nodes[n][:2]) for n in node_ids if n in osm.nodes]

    coast_ways = [w["nodes"] for w in osm.ways if w["tags"].get("natural") == "coastline"]
    chains = []
    for chain in join_chains(coast_ways):
        pts = g.dedupe_consecutive(xy(chain))
        if len(pts) >= 2:
            chains.append(g.douglas_peucker(pts, SIMPLIFY_M))
    seas, shores = sea_polygons(chains, box)
    junctions = [(n["x"], n["y"]) for n in pack.get("nodes", [])]
    if seas and junctions:
        wet = sum(
            1
            for p in junctions
            if any(_inside(s["outer"], p) and not any(_inside(h, p) for h in s["holes"]) for s in seas)
        )
        if wet > MAX_FLOODED * len(junctions):
            seas = []  # (a coastline that would put the streets under water is broken, or reversed)
    beaches = []
    for way in osm.ways:
        if way["tags"].get("natural") == "beach":
            ring = xy(way["nodes"])
            if len(ring) >= 4 and ring[0] == ring[-1]:
                beaches.append(ring)
    streets, buildings = _Streets(pack), _Buildings(pack)
    works = _Segments(
        [
            xy(w["nodes"])
            for w in osm.ways
            if w["tags"].get("man_made") in ("pier", "quay", "breakwater") and len(w["nodes"]) >= 2
        ]
    )
    quays = _quays(shores, streets, buildings, beaches, works)
    piers = []
    for pier in _pier_rings(osm, proj):
        ring = pier["ring"]
        if not any(box.contains(p) for p in ring):
            continue
        near = min(streets.nearest(p, PIER_REACH_M)[0] for p in ring)
        if near > PIER_REACH_M:
            continue
        if not _crosses(ring, streets.asphalt):  # a street across the deck: the deck would cover the road
            piers.append(pier)

    def ring_out(ring):
        return [[g.r1(x), g.r1(y)] for x, y in ring]

    return {
        "coast_version": COAST_VERSION,
        "name": pack.get("name", ""),
        "sea": [
            {"id": "s%d" % i, "outer": ring_out(s["outer"]), "holes": [ring_out(h) for h in s["holes"]]}
            for i, s in enumerate(seas)
        ],
        "shores": [{"id": "c%d" % i, "pts": ring_out(s)} for i, s in enumerate(shores) if len(s) >= 2],
        "quays": quays,
        "piers": [{"id": p["id"], "name": p["name"], "ring": ring_out(p["ring"])} for p in piers],
    }
