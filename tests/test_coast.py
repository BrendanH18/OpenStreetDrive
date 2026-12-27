"""The coast layer (jev/osm/coast.py): sea polygons closed round the box with the water on the coastline's
right, islands as holes, quays where a street runs along the shore, piers kept off the streets, and a
reversed coastline that would drown the streets dropped."""

import unittest

from helpers import osm_from_ways

from jev.osm.coast import COAST_VERSION, _Box, _area, _inside, coast_from_osm, join_chains, sea_polygons
from jev.osm.parse import OsmData
from jev.osm.project import Projection

ORIGIN = {"lat": 44.646, "lon": -63.58}
PROJ = Projection(ORIGIN["lat"], ORIGIN["lon"])


def pack(edges):
    return {
        "name": "test",
        "origin": ORIGIN,
        "extent": [-200.0, -200.0, 200.0, 200.0],
        "nodes": [{"id": "n0", "x": 0.0, "y": 100.0}, {"id": "n1", "x": 50.0, "y": 150.0}],
        "edges": list(edges),
        "buildings": [],
    }


def street(eid, pts, width=8.0):
    return {"id": eid, "pts": pts, "width": width}


def ring(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]


ISLAND = ring(200, 200, 300, 300)
SHORE = [(-2000, -40), (2000, -40)]  # sea to the south
QUAY = ([(-300, -40), (300, -40)], {"man_made": "quay"})
WHARF = (ring(-10, -60, 10, -38), {"man_made": "pier", "name": "Test Wharf"})


class SeaPolygonsTest(unittest.TestCase):
    # (a 1 km box: slivers under 100 m² are dropped)
    def test_water_lies_right_of_the_coastline_and_islands_are_holes(self):
        box = _Box(0, 0, 1000, 1000)
        # east along y=500: land to the north (left), sea to the south (right)
        coast = [(-200.0, 500.0), (1200.0, 500.0)]
        seas, shores = sea_polygons([coast, ISLAND], box)
        self.assertEqual(len(seas), 1)
        self.assertAlmostEqual(abs(_area(seas[0]["outer"])), 500_000.0, places=3)
        self.assertTrue(_inside(seas[0]["outer"], (500, 100)))
        self.assertFalse(_inside(seas[0]["outer"], (500, 900)))
        self.assertEqual(len(seas[0]["holes"]), 1)
        self.assertEqual(len(shores), 2)

    def test_islands_fill_the_box_with_sea_unless_enclosed_by_a_lagoon(self):
        box = _Box(0, 0, 1000, 1000)
        self.assertEqual(sea_polygons([], box), ([], []))  # before the flood guard can hide a spurious sea
        for islands in ([ISLAND], [ISLAND, ring(600, 200, 700, 300)]):
            (sea,), _ = sea_polygons(islands, box)
            self.assertEqual(_area(sea["outer"]), -1_000_000)
            self.assertCountEqual(sea["holes"], [island[:-1] for island in islands])
        lagoon = ring(100, 100, 400, 400)[::-1]
        (sea,), _ = sea_polygons([lagoon, ISLAND], box)
        self.assertEqual(_area(sea["outer"]), -90_000)
        self.assertEqual(sea["holes"], [ISLAND[:-1]])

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
    def build(self, edges, *, shore=SHORE, works=(QUAY,)):
        osm = osm_from_ways(PROJ, [(shore, {"natural": "coastline"}), *works], share_closing_node=True)
        return coast_from_osm(osm, pack(edges))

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
        self.assertEqual(self.build([street("e1", [[-150.0, 0.0], [150.0, 0.0]])], works=())["quays"], [])

    def test_a_beach_must_still_form_a_ring_after_projection(self):
        edges = [street("e1", [[-150, 0], [150, 0]])]
        baseline = self.build(edges)["quays"]
        self.assertTrue(baseline)
        beach = ([(-300, -45), (0, -45), (300, -45), (300, -35), (-300, -35), (-300, -45)], {"natural": "beach"})
        osm = osm_from_ways(PROJ, [(SHORE, {"natural": "coastline"}), QUAY, beach], share_closing_node=True)
        self.assertEqual(coast_from_osm(osm, pack(edges))["quays"], [])
        nodes = osm.nodes
        a, b, c, d, e, _ = osm.ways[-1]["nodes"]
        # Projected to an open line, a closed segment, or no points at all.
        for missing in ((a,), (c, d, e), (a, b, c, d, e)):
            osm.nodes = {n: point for n, point in nodes.items() if n not in missing}
            self.assertEqual(coast_from_osm(osm, pack(edges))["quays"], baseline)

    def test_sea_is_dropped_if_it_floods_the_junctions(self):
        edges = [street("e1", [[0, 100], [50, 150]])]
        self.assertEqual(self.build(edges, shore=SHORE[::-1])["sea"], [])
        self.assertEqual(self.build(edges, shore=ISLAND, works=())["sea"], [])
        self.assertEqual(len(self.build(edges, shore=ring(-25, 75, 75, 175), works=())["sea"]), 1)

    def test_a_pier_across_a_street_is_left_out(self):
        along = street("e1", [[-150, 0], [150, 0]])
        kept = self.build([along], works=(QUAY, WHARF))
        self.assertEqual([p["name"] for p in kept["piers"]], ["Test Wharf"])
        crossed = self.build([along, street("e2", [[0, 0], [0, -70]])], works=(QUAY, WHARF))
        self.assertEqual(crossed["piers"], [])

    def test_parking_on_the_shore_side_blocks_the_quay_and_pier(self):
        road = street("e1", [[-500, -33], [500, -33]], width=6.4)
        for asphalt, gaps, piers in (([-3.2, 5.3], [], []), ([-5.3, 3.2], [7.0], ["Test Wharf"])):
            layer = self.build([{**road, "asphalt": asphalt}], works=(QUAY, WHARF))
            self.assertEqual([q["gap"] for q in layer["quays"]], gaps)
            self.assertEqual([p["name"] for p in layer["piers"]], piers)

    def test_no_coastline_no_coast(self):
        layer = coast_from_osm(OsmData(), pack([street("e1", [[0.0, 0.0], [10.0, 0.0]])]))
        self.assertEqual((layer["sea"], layer["quays"], layer["piers"]), ([], [], []))


if __name__ == "__main__":
    unittest.main()
