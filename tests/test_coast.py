"""The coast layer (jev/osm/coast.py): sea polygons closed round the box with the water on the coastline's
right, islands as holes, quays where a street runs along the shore, piers kept off the streets, and a
reversed coastline that would drown the streets dropped."""

import unittest

import helpers  # noqa: F401

from jev.osm.coast import COAST_VERSION, _Box, _area, _inside, coast_from_osm, join_chains, sea_polygons
from jev.osm.parse import OsmData
from jev.osm.project import Projection

ORIGIN = {"lat": 44.646, "lon": -63.58}
PROJ = Projection(ORIGIN["lat"], ORIGIN["lon"])


def pack(edges=(), nodes=None):
    return {
        "name": "test",
        "origin": ORIGIN,
        "extent": [-200.0, -200.0, 200.0, 200.0],
        "nodes": nodes
        if nodes is not None
        else [{"id": "n0", "x": 0.0, "y": 100.0}, {"id": "n1", "x": 50.0, "y": 150.0}],
        "edges": list(edges),
        "buildings": [],
    }


def street(eid, pts, width=8.0):
    return {"id": eid, "pts": pts, "width": width}


class Osm:
    def __init__(self):
        self.data = OsmData()
        self.next = 1

    def way(self, pts, tags, closed=False):
        ids = []
        for x, y in pts:
            lat, lon = PROJ.to_latlon(x, y)
            self.data.add_node(self.next, lat, lon)
            ids.append(self.next)
            self.next += 1
        if closed:
            ids.append(ids[0])
        self.data.add_way(self.next, ids, tags)
        self.next += 1
        return ids


class SeaPolygonsTest(unittest.TestCase):
    # (a 1 km box: slivers under 100 m² are dropped)
    def test_water_lies_right_of_the_coastline_and_islands_are_holes(self):
        box = _Box(0, 0, 1000, 1000)
        # east along y=500: land to the north (left), sea to the south (right)
        coast = [(-200.0, 500.0), (1200.0, 500.0)]
        island = [(200.0, 200.0), (300.0, 200.0), (300.0, 300.0), (200.0, 300.0), (200.0, 200.0)]  # land inside
        seas, shores = sea_polygons([coast, island], box)
        self.assertEqual(len(seas), 1)
        self.assertAlmostEqual(abs(_area(seas[0]["outer"])), 500_000.0, places=3)
        self.assertTrue(_inside(seas[0]["outer"], (500, 100)))
        self.assertFalse(_inside(seas[0]["outer"], (500, 900)))
        self.assertEqual(len(seas[0]["holes"]), 1)
        self.assertEqual(len(shores), 2)

    def test_reversed_coastline_puts_the_sea_on_the_other_side(self):
        seas, _ = sea_polygons([[(1200.0, 500.0), (-200.0, 500.0)]], _Box(0, 0, 1000, 1000))
        self.assertTrue(_inside(seas[0]["outer"], (500, 900)))

    def test_an_inlet_entering_and_leaving_the_same_side(self):
        # in through the south edge with the land to the west, round the head of the inlet and out again
        # with the land to the east: the water is the inlet between
        seas, _ = sea_polygons(
            [[(300.0, -100.0), (300.0, 600.0), (700.0, 600.0), (700.0, -100.0)]], _Box(0, 0, 1000, 1000)
        )
        self.assertEqual(len(seas), 1)
        self.assertTrue(_inside(seas[0]["outer"], (500, 300)))
        self.assertFalse(_inside(seas[0]["outer"], (100, 500)))
        self.assertAlmostEqual(abs(_area(seas[0]["outer"])), 240_000.0, places=3)

    def test_ways_join_head_to_tail_only(self):
        self.assertEqual(join_chains([[3, 4], [1, 2, 3]]), [[1, 2, 3, 4]])
        self.assertEqual(sorted(join_chains([[1, 2], [3, 2]])), [[1, 2], [3, 2]])


class CoastFromOsmTest(unittest.TestCase):
    def build(self, edges, *, reverse=False, pier=None, works=True):
        osm = Osm()
        line = [(-2000.0, -40.0), (2000.0, -40.0)]  # the shore 40 m south of the street, sea south of it
        osm.way(line[::-1] if reverse else line, {"natural": "coastline"})
        if works:
            osm.way([(-300.0, -40.0), (300.0, -40.0)], {"man_made": "quay"})
        if pier:
            osm.way(pier, {"man_made": "pier", "name": "Test Wharf"}, closed=True)
        return coast_from_osm(osm.data, pack(edges))

    def test_a_street_along_the_shore_gets_a_quay_with_a_boardwalk(self):
        layer = self.build([street("e1", [[-150.0, 0.0], [150.0, 0.0]])])
        self.assertEqual(layer["coast_version"], COAST_VERSION)
        self.assertEqual(len(layer["sea"]), 1)
        self.assertEqual(len(layer["quays"]), 1)
        quay = layer["quays"][0]
        self.assertEqual(quay["edge"], "e1")
        self.assertAlmostEqual(quay["gap"], 40.0, delta=0.2)
        self.assertEqual(len(quay["widths"]), len(quay["pts"]))
        self.assertTrue(all(w == 6.0 for w in quay["widths"]))  # 40 m of open ground behind it
        # the quay only runs as far as the street is within reach
        xs = [p[0] for p in quay["pts"]]
        self.assertLess(min(xs), -150)
        self.assertGreater(min(xs), -150 - 120)

    def test_a_close_street_narrows_the_boardwalk(self):
        layer = self.build([street("e1", [[-150.0, -32.0], [150.0, -32.0]])])
        alongside = [w for q in layer["quays"] for (x, _), w in zip(q["pts"], q["widths"]) if abs(x) < 140]
        # 8 m to the centreline, 4 m half width, 2.5 m footway: 1.5 m of room
        self.assertTrue(alongside and all(w <= 1.5 for w in alongside))

    def test_a_shore_at_the_kerb_or_without_harbour_works_is_no_quay(self):
        # the coastline 5 m from the centreline, 1 m from the asphalt (the street's own footway): no quay
        # alongside, only past the street's ends
        kerb = self.build([street("e1", [[-150.0, -35.0], [150.0, -35.0]])])["quays"]
        self.assertFalse([p for q in kerb for p in q["pts"] if abs(p[0]) < 150])
        # a park or beach shore with no pier, quay or breakwater near it
        self.assertEqual(self.build([street("e1", [[-150.0, 0.0], [150.0, 0.0]])], works=False)["quays"], [])

    def test_a_reversed_coastline_that_floods_the_streets_is_dropped(self):
        layer = self.build([street("e1", [[-150.0, 0.0], [150.0, 0.0]])], reverse=True)
        self.assertEqual(layer["sea"], [])

    def test_a_pier_across_a_street_is_left_out(self):
        wharf = [(-10.0, -60.0), (10.0, -60.0), (10.0, -38.0), (-10.0, -38.0)]
        kept = self.build([street("e1", [[-150.0, 0.0], [150.0, 0.0]])], pier=wharf)
        self.assertEqual([p["name"] for p in kept["piers"]], ["Test Wharf"])
        crossed = self.build(
            [street("e1", [[-150.0, 0.0], [150.0, 0.0]]), street("e2", [[0.0, 0.0], [0.0, -70.0]])], pier=wharf
        )
        self.assertEqual(crossed["piers"], [])

    def test_no_coastline_no_coast(self):
        layer = coast_from_osm(OsmData(), pack([street("e1", [[0.0, 0.0], [10.0, 0.0]])]))
        self.assertEqual((layer["sea"], layer["quays"], layer["piers"]), ([], [], []))


if __name__ == "__main__":
    unittest.main()
