import unittest

from helpers import cached_layer

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.pack import pack_from_osm
from jev.osm.project import Projection
from jev.osm.scrambles import build_scrambles, load_scrambles, says_scramble, scrambles_from_osm, scrambles_path
from test_crossings import LAT0, LON0, avenue


def signalled(extra_nodes=(), extra_ways=()):
    """The test avenue with a signal where the middle side street crosses it (x = 0), plus nodes
    (id, x, y, tags) and ways (id, [node ids], tags)."""
    osm, bbox = avenue()
    lat, lon, tags = osm.nodes[3]
    osm.nodes[3] = (lat, lon, {"highway": "traffic_signals"})
    proj = Projection(LAT0, LON0)
    for nid, x, y, tags in extra_nodes:
        la, lo = proj.to_latlon(x, y)
        osm.add_node(nid, la, lo, tags)
    for wid, nodes, tags in extra_ways:
        osm.add_way(wid, nodes, tags)
    return osm, bbox


class ScrambleTests(unittest.TestCase):
    def test_a_crossing_noted_as_a_scramble_makes_its_signal_one(self):
        osm, bbox = signalled(
            [
                (
                    60,
                    8,
                    8,
                    {
                        "highway": "crossing",
                        "crossing": "traffic_signals",
                        "note": "This is a scramble crossing, where foot traffic can cross in any direction",
                    },
                )
            ]
        )
        pack = pack_from_osm(osm, bbox)
        self.assertEqual(len(pack["intersections"]), 1)
        out = scrambles_from_osm(osm, pack)
        self.assertEqual(
            [(s["signal"], s["source"]) for s in out["scrambles"]], [(pack["intersections"][0]["id"], "tagged")]
        )

    def test_crossing_footway_must_be_diagonal_and_near_the_signal(self):
        crossing = (80, [70, 71], {"highway": "footway", "footway": "crossing"})
        for start, end, expected in (
            ((-9, -9), (9, 9), ["diagonal"]),
            ((-9, 2), (9, 2), []),
            ((-9, 1), (9, 19), []),  # parallel to the first diagonal, 7.1 m from the signal
        ):
            with self.subTest(start=start, end=end):
                osm, bbox = signalled([(70, *start, {}), (71, *end, {})], [crossing])
                out = scrambles_from_osm(osm, pack_from_osm(osm, bbox))
                self.assertEqual([s["source"] for s in out["scrambles"]], expected)

    def test_tags_that_say_scramble(self):
        self.assertTrue(says_scramble({"crossing:scramble": "yes"}))
        self.assertTrue(says_scramble({"crossing": "scramble"}))
        self.assertTrue(says_scramble({"highway": "crossing", "note": "All-way walk phase"}))
        self.assertFalse(says_scramble({"highway": "crossing", "note": "Watch for cyclists"}))
        self.assertFalse(says_scramble({"amenity": "cafe", "note": "scramble"}))

    def test_built_beside_the_pack_from_the_cached_download_only(self):
        osm, bbox = signalled([(60, 8, 8, {"highway": "crossing", "crossing:scramble": "yes"})])
        with cached_layer(
            self, osm, bbox, build_scrambles, load_scrambles, scrambles_path, "scrambles_version", "1"
        ) as built:
            self.assertEqual(len(built["scrambles"]), 1)

    def test_victoria_has_its_scramble_by_the_empress(self):
        victoria = load_scrambles(PRESET_BBOXES["victoria"], MAPS_DIR)
        self.assertEqual([s["signal"] for s in victoria["scrambles"]], ["sig32"])


if __name__ == "__main__":
    unittest.main()
