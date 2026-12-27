import json
import unittest

from helpers import cached_layer

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.calming import KINDS, build_calming, calming_from_osm, calming_path, kind_of, load_calming
from jev.osm.pack import pack_from_osm, pack_path
from test_crossings import avenue

HUMP = {"traffic_calming": "hump"}


class CalmingTests(unittest.TestCase):
    def test_a_hump_lies_across_both_edges_of_its_two_way_street(self):
        osm, bbox = avenue([(40, -100, HUMP)])
        pack = pack_from_osm(osm, bbox)
        out = calming_from_osm(osm, pack)
        self.assertEqual(len(out["devices"]), 1)
        d = out["devices"][0]
        self.assertEqual((d["id"], d["kind"]), ("c40", "hump"))
        self.assertAlmostEqual(d["x"], -100, delta=0.1)
        edges = {e["id"]: (e["from"], e["to"]) for e in pack["edges"]}
        self.assertEqual(len(d["at"]), 2)
        stations = {edges[a["edge"]]: a["s"] for a in d["at"]}
        self.assertAlmostEqual(stations["n1", "n3"], 200, delta=0.5)
        self.assertAlmostEqual(stations["n3", "n1"], 100, delta=0.5)

    def test_kinds_and_what_is_left_out(self):
        self.assertEqual(kind_of({"traffic_calming": "table"}), "table")
        self.assertEqual(kind_of({"traffic_calming": "choker;hump"}), "hump")
        self.assertIsNone(kind_of({"traffic_calming": "island"}))
        self.assertIsNone(kind_of({"traffic_calming": "yes"}))
        self.assertEqual(set(KINDS), {"hump", "table", "cushion", "bump"})
        osm, bbox = avenue(
            [
                (41, -200, {"traffic_calming": "island"}),
                (42, -100, {"traffic_calming": "cushion"}),
                (43, 100, {"traffic_calming": "table", "highway": "crossing"}),
                (44, 200, {"traffic_calming": "yes"}),
            ]
        )
        out = calming_from_osm(osm, pack_from_osm(osm, bbox))
        self.assertEqual([(d["id"], d["kind"]) for d in out["devices"]], [("c42", "cushion"), ("c43", "table")])
        self.assertTrue(out["devices"][1]["crossing"])
        self.assertNotIn("crossing", out["devices"][0])

    def test_a_hump_mapped_once_a_lane_is_one(self):
        osm, bbox = avenue([(45, -150, HUMP), (46, -147, HUMP)])
        self.assertEqual(len(calming_from_osm(osm, pack_from_osm(osm, bbox))["devices"]), 1)

    def test_built_beside_the_pack_from_the_cached_download_only(self):
        osm, bbox = avenue([(40, -150, HUMP)])
        with cached_layer(self, osm, bbox, build_calming, load_calming, calming_path, "calming_version", "1") as built:
            self.assertEqual(len(built["devices"]), 1)

    def test_every_bundled_map_has_its_devices_on_its_own_edges(self):
        total = 0
        for name, bbox in PRESET_BBOXES.items():
            with self.subTest(name=name):
                calming = load_calming(bbox, MAPS_DIR)
                self.assertIsNotNone(calming)
                pack = json.loads(pack_path(MAPS_DIR, bbox).read_text())
                edges = {e["id"]: e for e in pack["edges"]}
                for d in calming["devices"]:
                    self.assertIn(d["kind"], KINDS)
                    for a in d["at"]:
                        self.assertIn(a["edge"], edges)
                        self.assertTrue(0 <= a["s"] <= edges[a["edge"]]["length"])
                total += len(calming["devices"])
        self.assertGreater(total, 100)
        ottawa = load_calming(PRESET_BBOXES["ottawa"], MAPS_DIR)
        on = {a["edge"] for d in ottawa["devices"] for a in d["at"]}
        self.assertTrue({"e491", "e492"} <= on, "Gloucester Street's, for the challenge")


if __name__ == "__main__":
    unittest.main()
