"""Parking lanes, bike routes, roundabouts (ring geometry, yield lines, route instructions), and
sharp-turn avoidance in the router."""

import math
import unittest

import helpers

from jev.osm import fetch
from jev.osm.graph import PARKING_LANE_M, is_bike_route, parking_sides
from jev.osm.pack import pack_from_osm
from jev.osm.parse import OsmData
from jev.osm.project import Projection
from jev.routing import Router
from test_parity import pack_of


def cached_street_layer(test, name, build, load, *ways):
    """Build from a local OSM extract, then read the layer with the extract gone."""
    maps = helpers.temp_dir(test)
    bbox = (-123.01, 48.99, -122.99, 49.01)
    osm = helpers.osm_from_ways(Projection.for_bbox(bbox), ways, share_closing_node=True)
    key = fetch.cache_key(bbox)
    pack = pack_from_osm(osm, bbox, name=key)
    raw = fetch.cache_path(maps, bbox)
    path = maps / f"{key}.{name}.v1.json"
    test.assertIsNone(build(bbox, maps, pack))
    test.assertFalse(path.exists())
    helpers.write_osm(osm, raw)
    built = build(bbox, maps, pack)
    test.assertTrue(path.is_file())
    raw.unlink()
    test.assertEqual(load(bbox, maps), built)
    test.assertEqual(build(bbox, maps, pack), built)
    return built


def roundabout_osm(ring_r=3.5, arm=80.0):
    """A small traffic circle (ring radius `ring_r`) with four two-way residential arms."""
    proj = Projection(49.0, -123.0)
    osm = OsmData()
    ring = []
    n = 12
    for k in range(n):
        a = 2 * math.pi * k / n  # counter-clockwise
        lat, lon = proj.to_latlon(ring_r * math.cos(a), ring_r * math.sin(a))
        osm.add_node(100 + k, lat, lon)
        ring.append(100 + k)
    osm.add_way(1, ring + [ring[0]], {"highway": "residential", "junction": "roundabout"})
    for i, k in enumerate((0, 3, 6, 9)):
        a = 2 * math.pi * k / n
        lat, lon = proj.to_latlon(arm * math.cos(a), arm * math.sin(a))
        osm.add_node(200 + i, lat, lon)
        osm.add_way(10 + i, [200 + i, 100 + k], {"highway": "residential", "name": "Arm %d" % i})
    s, w = proj.to_latlon(-arm - 20, -arm - 20)
    nn, e = proj.to_latlon(arm + 20, arm + 20)
    return osm, (w, s, e, nn)


class ParkingTests(unittest.TestCase):
    def test_defaults_and_tags(self):
        self.assertEqual(parking_sides({}, "residential", False), (PARKING_LANE_M, PARKING_LANE_M))
        self.assertEqual(parking_sides({}, "secondary", False), (0.0, 0.0))
        self.assertEqual(parking_sides({}, "residential", True), (0.0, 0.0))  # one-way: none unless tagged
        self.assertEqual(parking_sides({"parking:both": "no"}, "residential", False), (0.0, 0.0))
        self.assertEqual(
            parking_sides({"parking:right": "lane", "parking:left": "no"}, "tertiary", False), (0.0, PARKING_LANE_M)
        )
        self.assertEqual(
            parking_sides({"parking:both": "lane", "parking:both:orientation": "perpendicular"}, "residential", False),
            (0.0, 0.0),
        )

    def test_asphalt_includes_parking(self):
        pack = helpers.grid_pack()
        for e in pack["edges"]:
            left, right = e["parking"]
            self.assertAlmostEqual(e["asphalt"][1], e["width"] / 2 + right, places=1)
            self.assertAlmostEqual(e["asphalt"][0], -e["width"] / 2 - left, places=1)
        residential = [e for e in pack["edges"] if e["cls"] == "residential" and not e["oneway"]]
        self.assertTrue(residential and all(e["parking"] == [PARKING_LANE_M, PARKING_LANE_M] for e in residential))

    def test_asphalt_follows_lanes_on_an_asymmetric_street(self):
        # Two lanes one way and one the other: each direction's curb sits beyond its own lanes.
        proj = Projection(49.0, -123.0)
        osm = OsmData()
        for i, x in enumerate((-100.0, 0.0, 100.0)):
            lat, lon = proj.to_latlon(x, 0.0)
            osm.add_node(1 + i, lat, lon)
        osm.add_way(
            1,
            [1, 2, 3],
            {"highway": "secondary", "lanes": "3", "lanes:forward": "2", "lanes:backward": "1", "name": "Wide Street"},
        )
        s, w = proj.to_latlon(-150, -150)
        n, e = proj.to_latlon(150, 150)
        pack = pack_from_osm(osm, (w, s, e, n))
        edges = {(edge["from"], edge["to"]): edge for edge in pack["edges"]}
        for direction, lanes, offsets, asphalt in (
            (("n1", "n3"), 2, [1.75, 5.25], [-3.5, 7.0]),
            (("n3", "n1"), 1, [1.75], [-7.0, 3.5]),
        ):
            with self.subTest(direction=direction):
                edge = edges[direction]
                self.assertEqual((edge["lanes"], edge["lane_width"]), (lanes, 3.5))
                self.assertEqual(edge["lane_offsets"], offsets)
                self.assertEqual(edge["asphalt"], asphalt)

    def test_bike_routes(self):
        self.assertTrue(is_bike_route({"cycleway": "shared_lane"}))
        self.assertTrue(is_bike_route({"lcn": "yes"}))
        self.assertFalse(is_bike_route({"cycleway:both": "no"}))


class RoundaboutTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        osm, bbox = roundabout_osm()
        cls.pack = pack_from_osm(osm, bbox, name="circle")

    def test_ring_lane_is_drivable(self):
        self.assertEqual(len(self.pack["roundabouts"]), 1)
        rb = self.pack["roundabouts"][0]
        self.assertGreaterEqual(rb["lane_r"], 5.0)  # a car (min turning radius 3.9 m) can drive it
        self.assertLess(rb["island_r"], rb["lane_r"])
        self.assertTrue(rb["ccw"])
        lanes = [
            l for l in self.pack["lanes"] if any(e["id"] == l["edge"] and e.get("ring") for e in self.pack["edges"])
        ]
        self.assertTrue(lanes)
        for lane in lanes:
            for x, y in lane["pts"]:
                self.assertAlmostEqual(math.hypot(x - rb["x"], y - rb["y"]), rb["lane_r"], delta=0.4)

    def test_every_entry_yields(self):
        entries = [
            e for e in self.pack["edges"] if not e.get("ring") and e["to"] in self.pack["roundabouts"][0]["vertices"]
        ]
        self.assertEqual(len(entries), 4)
        for e in entries:
            self.assertEqual(e["control"]["type"], "yield")
            self.assertEqual(e["control"]["roundabout"], "rb0")
        self.assertEqual(len(self.pack["yields"]), 4)
        self.assertFalse(any(e.get("control") for e in self.pack["edges"] if e.get("ring")))

    def test_route_through_the_circle_is_one_instruction(self):
        router = Router(self.pack)
        start = {"x": 60.0, "y": 1.6, "heading": math.pi}
        for x, y, arm in ((1.6, 60.0, 1), (-1.6, -60.0, 3)):
            with self.subTest(arm=arm):
                routes = router.routes(start, {"x": x, "y": y})
                self.assertTrue(routes)
                turns = [(t["dir"], t["exit"], t["street"]) for t in routes[0]["turns"]]
                self.assertEqual(turns, [("roundabout", arm, f"Arm {arm}")])


class SharpTurnTests(unittest.TestCase):
    def test_turns_that_double_back_are_avoided(self):
        # At (50, 0) e2 doubles back 170 degrees around a traffic island. Only e3 carries on east.
        pack = pack_of({"e1": [(0, 0), (50, 0)], "e2": [(50, 0), (0, 8.8)], "e3": [(50, 0), (100, 0)]})
        router = Router(pack)
        self.assertGreaterEqual(router.turn_penalty("e1", "e2"), 1e5)
        self.assertEqual(router.turn_penalty("e1", "e3"), 0.0)


if __name__ == "__main__":
    unittest.main()
