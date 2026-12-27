"""Equirectangular projection around the bounding-box center. Good to well under a meter over a
few kilometers, which is all a one-neighbourhood map needs. x east, y north, meters."""

from __future__ import annotations

import math
from typing import Tuple

from .. import geometry as g

M_PER_DEG_LAT = 110574.0
M_PER_DEG_LON_EQUATOR = 111320.0


class Projection:
    def __init__(self, lat0: float, lon0: float):
        self.lat0 = lat0
        self.lon0 = lon0
        self.kx = M_PER_DEG_LON_EQUATOR * math.cos(math.radians(lat0))
        self.ky = M_PER_DEG_LAT

    @classmethod
    def for_bbox(cls, bbox: Tuple[float, float, float, float]) -> "Projection":
        w, s, e, n = bbox
        return cls((s + n) / 2.0, (w + e) / 2.0)

    @classmethod
    def for_pack(cls, pack: dict) -> "Projection":
        origin = pack.get("origin") or {}
        return cls(origin.get("lat", 0.0), origin.get("lon", 0.0))

    def to_xy(self, lat: float, lon: float) -> Tuple[float, float]:
        return ((lon - self.lon0) * self.kx, (lat - self.lat0) * self.ky)

    def to_latlon(self, x: float, y: float) -> Tuple[float, float]:
        return (self.lat0 + y / self.ky, self.lon0 + x / self.kx)

    def bbox_xy(self, bbox: Tuple[float, float, float, float]) -> Tuple[float, float, float, float]:
        """(min_x, min_y, max_x, max_y) of the bbox in meters."""
        w, s, e, n = bbox
        x0, y0 = self.to_xy(s, w)
        x1, y1 = self.to_xy(n, e)
        return (x0, y0, x1, y1)

    def as_dict(self) -> dict:
        return {"lat": self.lat0, "lon": self.lon0}


def bounds(points, pad=0):
    xs, ys = zip(*points)
    return min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad


def _edge_samples(pts, cum, length, step):
    scale = length / cum[-1]
    n = max(1, math.ceil(cum[-1] / step))
    for i in range(n + 1):
        s = cum[-1] * i / n
        yield s * scale, g.point_at(pts, s, cum), g.heading_at(pts, s, cum)


def nearby_edge_samples(edges, candidates, step):
    """Sample non-ring streets beside a feature. Distances use the pack's edge length."""
    for edge in edges:
        if edge.get("ring"):
            continue
        pts = [tuple(q) for q in edge["pts"]]
        cum = g.cumulative_s(pts)
        if cum[-1] <= 0:
            continue
        x0, y0, x1, y1 = bounds(pts)
        near = [
            item
            for item, (left, bottom, right, top) in candidates
            if left <= x1 and right >= x0 and bottom <= y1 and top >= y0
        ]
        if near:
            yield edge, near, _edge_samples(pts, cum, edge["length"], step)
