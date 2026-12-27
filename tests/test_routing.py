import math
import unittest
from itertools import pairwise

from helpers import grid_pack, street
from test_parity import pack_of

from jev import geometry as g
from jev.routing import Router


def one_way_pack(lines):
    pack = pack_of(lines)
    for edge in pack["edges"]:
        edge["limit"] = 10
    return pack


class RouterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pack = grid_pack()
        cls.router = Router(cls.pack)

    def test_route_reports_the_lane_it_follows_on_each_edge(self):
        # Ottawa: a three-lane street, straight on, then a left turn; the polyline blends from the
        # right lane to the left one across the junction, so the lanes cannot be read off it
        import json
        from pathlib import Path

        pack = json.loads((Path(__file__).resolve().parent.parent / "data/maps/8e99888cb743.v7.pack.json").read_text())
        route = Router(pack).build_route(["e668", "e142", "e125", "e123"], {"s": 63.14}, {"s": 20.68})
        self.assertEqual(route["lanes"], [2, 0, 0, 0])

    def test_both_endpoints_are_projected_onto_the_selected_lane_after_a_bend(self):
        edge = street(pts=((0, 0), (100, 0), (100, 100)), lanes=2, lane_width=3.2, oneway=True, limit=10)
        lanes = [
            {"edge": "e0", "idx": i, "pts": g.offset_polyline(edge["pts"], offset)}
            for i, offset in enumerate((-1.6, 1.6))
        ]
        router = Router({"edges": [edge], "lanes": lanes})
        start = router.snap(98.4, 50)
        (goal,) = router.snap_all(98.4, 80)
        self.assertEqual((start["lane"], goal["lane"]), (0, 0))
        route = router.build_route(["e0"], start, goal)
        self.assertEqual(route["lanes"], [1])
        self.assertEqual((route["start_s"], route["goal_s"]), (150, 180))
        self.assertEqual(route["polyline"][0], (101.6, 50))
        self.assertEqual(route["polyline"][-1], (101.6, 80))
        direct = router.build_route(["e0"], {"s": 153.2}, {"s": 183.2})
        self.assertEqual(direct["polyline"], route["polyline"])

    def test_snap_prefers_matching_heading(self):
        # a point on Row 0 St (y = -180), between the first two vertices, heading east
        snap = self.router.snap(-120.0, -180.0, heading=0.0)
        e = self.router.edges[snap["edge"]]
        self.assertEqual(e["name"], "Row 0 St")
        self.assertGreater(e["pts"][-1][0], e["pts"][0][0])  # eastbound edge chosen
        west = self.router.snap(-120.0, -180.0, heading=math.pi)
        e2 = self.router.edges[west["edge"]]
        self.assertLess(e2["pts"][-1][0], e2["pts"][0][0])

    def test_snap_breaks_ties_by_edge_then_lane_index(self):
        east = [(0.0, -1.0), (20.0, -1.0)]
        west = [(20.0, 1.0), (0.0, 1.0)]
        pack = {
            "edges": [
                {"id": "west", "from": "b", "to": "a", "pts": west},
                {"id": "east", "from": "a", "to": "b", "pts": east},
            ],
            "lanes": [
                {"edge": "west", "idx": 0, "pts": west},
                {"edge": "east", "idx": 1, "pts": east},
                {"edge": "east", "idx": 0, "pts": east},
            ],
        }
        for lanes in (pack["lanes"], pack["lanes"][::-1]):
            with self.subTest(lanes=lanes):
                router = Router(dict(pack, lanes=lanes))
                snap = router.snap(10.0, 0.0)
                self.assertEqual((snap["edge"], snap["lane"]), ("east", 0))
                heading_match = router.snap(10.0, 0.0, heading=math.pi)
                self.assertEqual((heading_match["edge"], heading_match["lane"]), ("west", 0))
                fallback = router.snap(10.0, 0.0, heading=math.pi / 2)
                self.assertEqual((fallback["edge"], fallback["lane"]), ("east", 0))
                self.assertEqual(
                    [(p["edge"], p["lane"]) for p in router.snap_all(10.0, 0.0)],
                    [("east", 0), ("west", 0)],
                )

    def assert_forward_turns(self, points):
        self.assertGreaterEqual(len(points), 3)
        headings = (math.atan2(y2 - y1, x2 - x1) for (x1, y1), (x2, y2) in pairwise(points))
        worst = max(abs(g.wrap_angle(b - a)) for a, b in pairwise(headings))
        self.assertLess(math.degrees(worst), 60)

    def test_route_never_backs_up_at_turns(self):
        # Lanes sit right of each street's centerline, so a naive end-to-start join at a right turn
        # makes the path step backwards. Every consecutive 1 m step must keep going forward.
        for start, goal in [
            ((-120.0, -180.0, 0.0), (60.0, 100.0)),
            ((-120.0, -180.0, 0.0), (-180.0, 100.0)),
            ((60.0, 150.0, -math.pi / 2), (-150.0, -60.0)),
            ((-60.0, 60.0, 0.0), (60.0, -150.0)),
        ]:
            routes = self.router.routes(
                {"x": start[0], "y": start[1], "heading": start[2]}, {"x": goal[0], "y": goal[1]}
            )
            self.assertTrue(routes)
            self.assertTrue(any(t["dir"] in ("left", "right") for t in routes[0]["turns"]))
            self.assert_forward_turns(routes[0]["polyline"])

    def test_route_reaches_goal_and_respects_oneway(self):
        # Oneway Ave runs north on the east column (x = 180). Start south-bound on the two-way column
        # next to it and ask for its south end: the only legal way in is from the south, heading north.
        routes = self.router.routes({"x": 60.0, "y": 150.0, "heading": -math.pi / 2}, {"x": 180.0, "y": -150.0})
        self.assertTrue(routes)
        r = routes[0]
        used = [self.router.edges[eid] for eid in r["edges"]]
        oneway = [e for e in used if e["name"] == "Oneway Ave"]
        self.assertTrue(oneway)
        for e in oneway:
            self.assertGreater(e["pts"][-1][1], e["pts"][0][1])  # every one-way edge traversed northbound
        self.assertGreater(r["length_m"], 400)
        self.assertAlmostEqual(r["polyline"][-1][0], 180.0, delta=3.0)
        self.assertAlmostEqual(r["polyline"][-1][1], -150.0, delta=3.0)

    def test_polyline_is_continuous(self):
        routes = self.router.routes({"x": -150.0, "y": -180.0, "heading": 0.0}, {"x": 60.0, "y": 180.0})
        r = routes[0]
        pts = r["polyline"]
        gaps = [g.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
        self.assertLessEqual(max(gaps), 1.1)
        self.assertGreater(len(r["turns"]), 0)
        self.assertIn(r["turns"][0]["dir"], ("left", "right"))
        # the lane the polyline follows on each edge, for lane changes beside it
        self.assertEqual(len(r["lanes"]), len(r["edges"]))
        for eid, idx in zip(r["edges"], r["lanes"]):
            self.assertIn((eid, idx), self.router.lanes)
        self.assertTrue(r["summary"].startswith("turn ") or r["summary"].startswith("make a U-turn"))

    def test_alternatives_are_distinct(self):
        routes = self.router.routes({"x": -150.0, "y": -180.0, "heading": 0.0}, {"x": 150.0, "y": 180.0}, k=3)
        self.assertGreaterEqual(len(routes), 2)
        self.assertEqual(routes[0]["id"], "current")
        self.assertEqual(routes[1]["id"], "alt_1")
        self.assertEqual(len({tuple(r["edges"]) for r in routes}), len(routes))
        self.assertLessEqual(routes[0]["length_m"], routes[1]["length_m"] + 200)

    def test_alternatives_exhaust_distinct_parallel_edges(self):
        # With just two equal-cost branches the third search ties again and finds the first path.
        for branches in ("ab", "abc"):
            with self.subTest(branches=branches):
                lines = {eid: [(100, 0), (200, 0)] for eid in branches}
                lines.update(start=[(0, 0), (100, 0)], end=[(200, 0), (300, 0)])
                routes = Router(one_way_pack(lines)).routes({"x": 50, "y": 0}, {"x": 250, "y": 0}, k=3)
                self.assertCountEqual([tuple(r["edges"]) for r in routes], [("start", eid, "end") for eid in branches])

    def test_same_edge_route(self):
        routes = self.router.routes({"x": -150.0, "y": -180.0, "heading": 0.0}, {"x": -80.0, "y": -180.0})
        self.assertEqual(len(routes[0]["edges"]), 1)
        self.assertAlmostEqual(routes[0]["length_m"], 70.0, delta=2.0)
        self.assertEqual(routes[0]["turns"], [])

    def test_same_edge_return_uses_the_whole_one_way_block(self):
        lines = {
            "a": [(0, 0), (100, 0)],
            "b": [(100, 0), (100, -100)],
            "c": [(100, -100), (0, -100)],
            "d": [(0, -100), (0, 0)],
        }
        pack = one_way_pack(lines)
        pack["restrictions"] = {"restrictions": [{"from": "d", "to": ["a"], "kind": "no_right_turn"}]}
        router = Router(pack)
        start, goal = {"x": 75, "y": 0}, {"x": 25, "y": 0}
        (route,) = router.routes(start, goal)
        self.assertEqual(route["edges"], list("abcda"))
        self.assertEqual((route["polyline"][0], route["polyline"][-1]), ((75, 0), (25, 0)))
        # Before rounding the corners, 350 m at 10 m/s plus four right turns.
        self.assertEqual(router.astar("a", 75, "a", 25), (list("abcda"), 35 + 4 * 2))
        self.assertEqual(router.routes(start, goal, restrictions=True), [])
        self.assertEqual(router.routes(start, goal, avoid=["c"]), [])
        self.assertIsNone(router.astar("a", 75, "a", 25, avoid=["a"]))
        del lines["d"]
        self.assertEqual(Router(one_way_pack(lines)).routes(start, goal), [])

    def test_uturn_only_at_dead_end(self):
        lines = {"in": [(0, 0), (100, 0)], "back": [(100, 0), (0, 0)]}
        dead_end = Router(one_way_pack(lines))
        junction = Router(one_way_pack({**lines, "ahead": [(100, 0), (200, 0)]}))
        for router in (dead_end, junction):
            self.assertEqual(router.turn("in", "back"), "uturn")
        self.assertEqual(dead_end.turn_penalty("in", "back"), 20)
        self.assertGreaterEqual(junction.turn_penalty("in", "back"), 1e5)

    # A block closed for an event (static/js/sim/road-closures.js): the route request lists its edges in
    # `avoid`, and no route enters them; an empty list changes nothing.
    def test_avoid_empty_leaves_routes_unchanged(self):
        for start, goal in [((-150.0, -180.0, 0.0), (60.0, 180.0)), ((60.0, 150.0, -math.pi / 2), (-150.0, -60.0))]:
            a = self.router.routes(
                {"x": start[0], "y": start[1], "heading": start[2]}, {"x": goal[0], "y": goal[1]}, k=3
            )
            for avoid in (None, [], ()):
                b = self.router.routes(
                    {"x": start[0], "y": start[1], "heading": start[2]}, {"x": goal[0], "y": goal[1]}, k=3, avoid=avoid
                )
                self.assertEqual(a, b)

    def test_avoid_routes_round_a_closed_block(self):
        start, goal = {"x": -150.0, "y": -180.0, "heading": 0.0}, {"x": 60.0, "y": 180.0}
        first = self.router.routes(start, goal)[0]
        # close the second street of the best route, both ways
        closed = first["edges"][1]
        e = self.router.edges[closed]
        both = [x["id"] for x in self.pack["edges"] if {x["from"], x["to"]} == {e["from"], e["to"]}]
        detour = self.router.routes(start, goal, k=3, avoid=both)
        self.assertTrue(detour)
        for r in detour:
            self.assertFalse(set(r["edges"]) & set(both))
            self.assertAlmostEqual(r["polyline"][-1][0], 60.0, delta=3.0)
            self.assertAlmostEqual(r["polyline"][-1][1], 180.0, delta=3.0)
        self.assertNotEqual(detour[0]["edges"], first["edges"])
        self.assert_forward_turns(detour[0]["polyline"])

    def test_avoid_everything_out_leaves_no_route(self):
        start, goal = {"x": -150.0, "y": -180.0, "heading": 0.0}, {"x": 60.0, "y": 180.0}
        s = self.router.snap(start["x"], start["y"], start["heading"])
        out = self.router.successors(s["edge"])
        self.assertEqual(self.router.routes(start, goal, avoid=out), [])
        # (a destination on a closed block is never routed to)
        goal_edges = {c["edge"] for c in self.router.snap_all(goal["x"], goal["y"])}
        self.assertEqual(self.router.routes(start, goal, avoid=sorted(goal_edges)), [])


if __name__ == "__main__":
    unittest.main()
