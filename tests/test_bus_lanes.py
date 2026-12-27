import unittest
import helpers
from jev.osm.bus_lanes import parse_hours, buslanes_from_osm
from jev.osm.parse import OsmData


class BusLaneTests(unittest.TestCase):
    def test_hours(self):
        windows = parse_hours("designated @ (Mo - Fr 07:00 - 09:00,15:30-18:30)")
        self.assertEqual(
            windows,
            [{"days": [0, 1, 2, 3, 4], "start": 420, "end": 540}, {"days": [0, 1, 2, 3, 4], "start": 930, "end": 1110}],
        )
        for condition in ("(PH off)", "(Mo,,Fr 07:00-09:00)", "(Mo 07:00-09:00,15:30-)", "(Mo 07:00-09:00) AND PH"):
            self.assertIsNone(parse_hours("designated @ " + condition), condition)

    def build(self, tags, forward=True):
        osm = OsmData()
        osm.add_node(1, 49, -123)
        osm.add_node(2, 49, -122.999)
        osm.add_way(10, [1, 2], tags)
        frm, to = ("n1", "n2") if forward else ("n2", "n1")
        pts = [(0, 0), (73, 0)]
        edge = helpers.street(frm=frm, to=to, pts=pts if forward else pts[::-1], lanes=2)
        return buslanes_from_osm(osm, {"origin": {"lat": 49, "lon": -123}, "edges": [edge]})["lanes"]

    def test_directional_conditional_count(self):
        tags = {"lanes:bus:forward:conditional": "1 @ (Mo-Fr 07:00-09:00)"}
        lanes = self.build(tags)
        self.assertEqual(len(lanes), 1)
        self.assertEqual(lanes[0]["lane"], 1)
        self.assertEqual(lanes[0]["hours"][0]["start"], 420)
        self.assertEqual(self.build(tags, False), [])

    def test_lane_list_and_permissions(self):
        for forward, cells in ((True, "no|no|no|yes"), (False, "yes|no|no|no")):
            tags = {"bus:lanes": "designated|yes|yes|designated", "taxi:lanes": cells, "bicycle:lanes": cells}
            (shared,) = self.build(tags, forward)
            (other,) = self.build(tags, not forward)
            self.assertEqual((shared["lane"], shared["allowed"]), (1, ["bus", "taxi", "bicycle"]))
            self.assertEqual((other["lane"], other["allowed"]), (1, ["bus"]))
        # A directional list already runs left to right for that driver.
        for direction, bikes, allowed in (
            ("forward", {"cycleway": "share_busway"}, ["bus", "taxi", "bicycle"]),
            ("backward", {"bicycle:lanes": "yes|no|no|no", "bicycle:lanes:backward": "yes|no"}, ["bus", "taxi"]),
        ):
            tags = {
                f"bus:lanes:{direction}": "yes|designated",
                "taxi:lanes": "no|no|no|no",
                f"taxi:lanes:{direction}": "no|yes",
                **bikes,
            }
            (lane,) = self.build(tags, direction == "forward")
            self.assertEqual((lane["lane"], lane["allowed"]), (1, allowed))

    def test_conditional_windows_belong_to_the_designated_lane(self):
        condition = (
            "yes|yes|designated|yes @ (Mo-Fr 07:00-09:00); "
            "yes|yes|yes|designated @ (Tu 15:30-18:30); "
            "yes|yes|designated|yes @ (Sa 10:00-11:00)"
        )
        left, right = self.build({"bus:lanes:conditional": condition})
        self.assertEqual((left["lane"], right["lane"]), (0, 1))
        self.assertEqual((left["conditional"], right["conditional"]), (condition, condition))
        self.assertEqual(
            left["hours"],
            [{"days": [0, 1, 2, 3, 4], "start": 420, "end": 540}, {"days": [5], "start": 600, "end": 660}],
        )
        self.assertEqual(right["hours"], [{"days": [1], "start": 930, "end": 1110}])

    def test_busway_sides_and_lane_list_precedence(self):
        count = {"lanes:bus": "2"}
        for tags, forward, backward in (
            ({"busway": "lane"}, [1], [1]),
            ({"busway:left": "lane"}, [], [1]),
            ({"bus:lanes:forward": "yes|yes"}, [], []),
            (count, [1], [1]),
            ({**count, "bus:lanes:forward": "designated|yes", "bus:lanes:backward": "designated|yes"}, [0], [0]),
            ({**count, "bus:lanes": "designated|designated|no|no"}, [], [0, 1]),
        ):
            with self.subTest(tags=tags):
                self.assertEqual([row["lane"] for row in self.build(tags)], forward)
                self.assertEqual([row["lane"] for row in self.build(tags, False)], backward)
