"""One-way streets that cyclists may ride both ways, beside unchanged packs.

Montréal's Plateau, Toronto's Annex and many other neighbourhoods let bicycles ride against a
one-way street's traffic: with a painted contraflow lane (`cycleway=opposite_lane`,
`cycleway:left=lane` + `cycleway:left:oneway=-1`, ...) or just by sharing the street
(`oneway:bicycle=no`, `cycleway=opposite`). This layer maps those ways onto the pack's one-way
edges. `kind` is "lane" for a painted lane, "track" for a cycle track or "shared" for mixed traffic.
`side` is the side the cyclist rides on as seen by a driver following the one-way direction
(the driver's left in Canada, unless the tags put the lane on the right). The sim
(static/js/sim/contraflow.js) puts cyclists on these edges. The renderer and map reports use them too.
"""

from __future__ import annotations

import math

from . import fetch
from .cache import layer_input, read_layer, write_json

LANE_VALUES = {"lane", "track", "opposite_lane", "opposite_track"}
SHARED_VALUES = {"opposite", "opposite_share_busway", "shared_lane", "share_busway"}
WAY_DIR = {"yes": 1, "1": 1, "true": 1, "-1": -1, "reverse": -1}


def contraflow_path(maps_dir, bbox):
    return maps_dir / (fetch.cache_key(bbox) + ".contraflow.v1.json")


def load_contraflow(bbox, maps_dir, *, log=lambda _msg: None):
    return read_layer(contraflow_path(maps_dir, bbox), "contraflow", "1", ("edges",), log)


def build_contraflow(bbox, maps_dir, pack, force=False, log=lambda m: None, *, load_osm=None):
    path = contraflow_path(maps_dir, bbox)
    cached, osm = layer_input(load_contraflow, bbox, maps_dir, force, log, load_osm)
    if osm is None:
        return cached
    layer = contraflow_from_osm(osm, pack)
    write_json(path, layer)
    log("map: built %s (%d contraflow edges)" % (path.name, len(layer["edges"])))
    return layer


def way_contraflow(tags):
    """How bicycles may ride against a one-way way's traffic: (kind, side of the way, the tag that
    says so), or None. `side` is "left"/"right" of the way's own direction; contraflow is the
    direction against the traffic (the way's direction for `oneway=-1`)."""
    traffic = WAY_DIR.get((tags.get("oneway") or "").strip().lower())
    if traffic is None:
        if tags.get("junction") in ("roundabout", "circular"):
            return None
        traffic = 1  # (a one-way edge from a way with no oneway tag: implied, as on a motorway ramp)
    if (tags.get("bicycle") or "").strip().lower() in ("no", "use_sidepath"):
        return None
    default_side = "left" if traffic == 1 else "right"
    # a lane or track against the traffic, on one side
    for side in ("left", "right", "both"):
        val = (tags.get("cycleway:" + side) or "").strip()
        if val not in LANE_VALUES:
            continue
        lane_dir = WAY_DIR.get((tags.get("cycleway:%s:oneway" % side) or "").strip().lower())
        two_way = (tags.get("cycleway:%s:oneway" % side) or "").strip().lower() == "no"
        if val.startswith("opposite") or two_way or (lane_dir is not None and lane_dir != traffic):
            kind = "track" if "track" in val else "lane"
            # (`both` lanes that run both ways: the contraflow one is on the driver's left)
            where = default_side if side == "both" else side
            return kind, where, "cycleway:%s=%s" % (side, val)
    val = (tags.get("cycleway") or "").strip()
    if val in LANE_VALUES and val.startswith("opposite"):
        return ("track" if "track" in val else "lane"), default_side, "cycleway=" + val
    if val in SHARED_VALUES and val.startswith("opposite"):
        return "shared", default_side, "cycleway=" + val
    if (tags.get("oneway:bicycle") or "").strip().lower() == "no":
        return "shared", default_side, "oneway:bicycle=no"
    against = "bicycle:backward" if traffic == 1 else "bicycle:forward"
    if (tags.get(against) or "").strip().lower() in ("yes", "designated", "permissive"):
        return "shared", default_side, "%s=%s" % (against, tags[against])
    return None


def contraflow_from_osm(osm, pack):
    """The pack's one-way edges that cyclists may ride against: [{edge, kind, side, tag, name}],
    `side` relative to the edge's (the traffic's) direction."""
    from .crossings import _snap
    from .project import Projection

    proj = Projection(pack["origin"]["lat"], pack["origin"]["lon"])
    tagged = []
    for w in osm.ways:
        if "highway" not in w["tags"]:
            continue
        found = way_contraflow(w["tags"])
        if not found:
            continue
        pts = [proj.to_xy(*osm.nodes[n][:2]) for n in w["nodes"] if n in osm.nodes]
        if len(pts) > 1:
            tagged.append((w, found, {"pts": pts, "length": sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))}))
    out = []
    for edge in pack["edges"]:
        if not edge.get("oneway") or edge.get("ring"):
            continue
        a, b = edge["from"][1:], edge["to"][1:]
        try:
            a, b = int(a), int(b)
        except ValueError:
            continue
        match = None
        for w, found, geom in tagged:
            nodes = w["nodes"]
            if a in nodes and b in nodes:
                match = (w, found, nodes.index(a) < nodes.index(b))
                break
        if match is None:
            # (an edge merged across ways, or a way split differently today: its centreline)
            for w, found, geom in tagged:
                if w["tags"].get("name", "") != edge.get("name", ""):
                    continue
                hits = [_snap([geom], p, 2) for p in (edge["pts"][0], edge["pts"][-1])]
                if all(hits) and abs(hits[1][1] - hits[0][1]) > edge["length"] * 0.8:
                    match = (w, found, hits[1][1] > hits[0][1])
                    break
        if match is None:
            continue
        w, (kind, side, tag), forward = match
        # A loop's closing node also occurs at station zero. Its first index reverses the last edge.
        if w["nodes"][0] == w["nodes"][-1]:
            forward = WAY_DIR.get((w["tags"].get("oneway") or "").strip().lower()) != -1
        # (the side is the way's; along an edge drawn against the way, it is the other one)
        if not forward:
            side = "right" if side == "left" else "left"
        out.append(
            {"edge": edge["id"], "kind": kind, "side": side, "tag": tag, "way": w["id"], "name": edge.get("name", "")}
        )
    return {"contraflow_version": "1", "name": pack.get("name", ""), "edges": out}
