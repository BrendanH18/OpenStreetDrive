"""Ontario PXO tags and the versioned layer migration, without network access."""

import json
import unittest

import helpers
from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.crossings import build_crossings, crossings_path, is_pxo, load_crossings
from jev.osm.pack import pack_from_osm
from jev.osm.project import Projection


class PxoTests(unittest.TestCase):
    def test_explicit_and_conservative_beacon_tags(self):
        origin = {"lat": 43.665, "lon": -79.403}
        base = {"highway": "crossing", "crossing": "uncontrolled"}
        self.assertTrue(is_pxo(dict(base, crossing_ref="pxo:Type_A"), origin))
        self.assertTrue(is_pxo(dict(base, crossing_ref="pxo"), {"lat": 45.414, "lon": -75.7}))
        self.assertFalse(is_pxo(base, origin))
        required = {"crossing:signed": "yes", "crossing:signals": "no", "flashing_lights": "button"}
        beacon = base | required
        self.assertTrue(is_pxo(beacon, origin))
        for missing in required:
            with self.subTest(missing=missing):
                self.assertFalse(is_pxo({k: v for k, v in beacon.items() if k != missing}, origin))
        self.assertFalse(is_pxo(dict(beacon, **{"crossing:signals": "yes"}), origin))
        self.assertFalse(is_pxo(dict(base, crossing_ref="pxo"), {"lat": 49.27, "lon": -123.1}))

    def test_rebuild_keeps_pxos_only_in_the_preferred_v2_layer(self):
        bbox = PRESET_BBOXES["toronto"]
        root = helpers.temp_dir(self)
        crossings_path(root, bbox, "1").write_text('{"crossings_version":"1","crossings":[]}')
        points = [(0, 0), (50, 0), (100, 0), (150, 0)]
        osm = helpers.osm_from_ways(Projection.for_bbox(bbox), [(points, {"highway": "residential"})])
        osm.nodes[101][2].update(crossing="zebra")
        osm.nodes[102][2].update(crossing="zebra", crossing_ref="pxo")
        build_crossings(bbox, root, pack_from_osm(osm, bbox), force=True, load_osm=lambda: osm)
        layer = load_crossings(bbox, root)
        self.assertEqual(layer["crossings_version"], "2")
        ordinary, pxo = layer["crossings"]
        self.assertEqual((ordinary["id"], pxo["id"], pxo["pxo"]), ("x101", "x102", True))
        crossings_path(root, bbox).unlink()
        legacy = load_crossings(bbox, root)
        self.assertEqual(legacy["crossings_version"], "1")
        self.assertEqual(legacy["crossings"], [ordinary])

    def test_bundled_pxo_additions_preserve_every_legacy_crossing(self):
        ids = []
        for name in ("toronto", "ottawa"):
            bbox = PRESET_BBOXES[name]
            old = json.loads(crossings_path(MAPS_DIR, bbox, "1").read_bytes())
            layer = load_crossings(bbox, MAPS_DIR)
            self.assertEqual(layer["crossings_version"], "2")
            self.assertEqual([c for c in layer["crossings"] if not c.get("pxo")], old["crossings"])
            ids.extend(c["id"] for c in layer["crossings"] if c.get("pxo"))
        self.assertEqual(sorted(ids), ["x2317854682", "x5606060531", "x67344971"])
