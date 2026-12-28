"""The offline parcel overlay can come and go independently of the street pack."""

import json
import unittest
from unittest.mock import patch

import helpers
from test_map_tools import BBOX, OSM

import server
from jev.maps import catalog
from jev.osm import fetch
from jev.osm.audit import audited_map_data
from jev.osm.cache import write_json
from jev.osm.pack import build_pack, load_pack
from jev.osm.parcels import house_lot, load_parcels, parcels_path
from jev.osm.project import Projection
from scripts import build_demo, fetch_map, import_parcels

LOT = {"id": "a", "pts": [[-1.25, 0], [-1.25, 12], [8, 12], [8, 0]]}
LAYER = {"parcels_version": "1", "name": fetch.cache_key(BBOX), "parcels": [LOT]}


def geo_ring(pts):
    project = Projection.for_bbox(BBOX)
    return [list(reversed(project.to_latlon(x, y))) for x, y in [*pts, pts[0]]]


def collection(*outlines):
    features = []
    for pts in outlines:
        features.append(
            {
                "type": "Feature",
                "properties": {"address": "private", "pid": 123},
                "geometry": {"type": "Polygon", "coordinates": [geo_ring(pts)]},
            }
        )
    return {"type": "FeatureCollection", "features": features}


class ParcelImportTests(unittest.TestCase):
    def test_only_corners_survive_reversal_rotation_deduplication_and_sorting(self):
        a = LOT["pts"]
        b = [[x + 12, y] for x, y in a]
        # A survey 2 mm south of y=0 rounds to the same corner and must give the same ID.
        divided = [[-1.25, -0.002], a[1], [4, 12.02], *a[2:]]
        imported = import_parcels.parcel_layer(BBOX, collection(b[2:] + b[:2], divided, b[::-1]))
        self.assertEqual(imported, import_parcels.parcel_layer(BBOX, collection(a, b)))
        self.assertEqual(set(imported), set(LAYER))
        self.assertEqual(imported["name"], LAYER["name"])
        self.assertEqual(len(imported["parcels"]), 2)
        self.assertEqual(len({p["id"] for p in imported["parcels"]}), 2)
        for parcel in imported["parcels"]:
            self.assertEqual(set(parcel), {"id", "pts"})
        self.assertEqual(json.loads(json.dumps(imported["parcels"][0]["pts"])), [a[0], *a[:0:-1]])

    def test_skip_outside_irregular_and_unsuitable_lots(self):
        a = LOT["pts"]
        outside = [[x + 30000, y] for x, y in a]
        shapes = collection(
            a[::-1],
            a[:3],
            outside,
            [[0, 0], [0, 10], [12, 9], [8, 0]],
            [[0, 0], [0, 90], [8, 90], [8, 0]],
        )
        hole = geo_ring([[0, 2], [0, 6], [4, 6], [4, 2]])
        shapes["features"][0]["geometry"]["coordinates"].append(hole)
        with self.assertRaisesRegex(ValueError, "no suitable parcels"):
            import_parcels.parcel_layer(BBOX, shapes)

    def test_keep_whole_lot_across_north_edge_in_rounded_map_metres(self):
        # Only the southern 2.21 m of this lot lie inside Kitsilano (north edge at 49.27°).
        west, east = -123.1601, -123.1599
        south, north = 49.26998, 49.27031
        ring = [[west, south], [east, south], [east, north], [west, north], [west, south]]
        feature = {"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": [ring]}}
        geo = {"type": "FeatureCollection", "features": [feature]}
        (lot,) = import_parcels.parcel_layer(BBOX, geo)["parcels"]
        expected = [[-7.26, 550.66], [7.26, 550.66], [7.26, 587.15], [-7.26, 587.15]]
        self.assertEqual([list(p) for p in lot["pts"]], expected)

    def test_side_limits_are_inclusive_after_centimetre_rounding(self):
        def accepted(east, north):
            return house_lot([[4.04, 10.04], [east, 10.04], [east, north], [4.04, north]])

        self.assertTrue(accepted(8.04, 70.04))
        self.assertFalse(accepted(8.03, 70.04))
        self.assertFalse(accepted(8.04, 70.05))

    def test_survey_marker_tolerance_in_centimetres(self):
        lot = [[0, 100], [10, 100], [10, 136], [0, 136]]
        at_limit = [lot[0], [5, 100.12], *lot[1:]]
        over_limit = [lot[0], [5, 100.13], *lot[1:]]
        self.assertEqual(
            import_parcels.parcel_layer(BBOX, collection(at_limit)),
            import_parcels.parcel_layer(BBOX, collection(lot)),
        )
        with self.assertRaisesRegex(ValueError, "no suitable parcels"):
            import_parcels.parcel_layer(BBOX, collection(over_limit))

    def test_westernmost_survey_marker_need_not_be_a_corner(self):
        a = LOT["pts"]
        bowed = [a[0], [-1.26, 6], *a[1:]]
        self.assertEqual(
            import_parcels.parcel_layer(BBOX, collection(bowed, bowed[::-1])),
            import_parcels.parcel_layer(BBOX, collection(a)),
        )

    def test_bad_coordinates_and_unclosed_rings_fail_import(self):
        geo = collection(LOT["pts"])
        ring = geo["features"][0]["geometry"]["coordinates"][0]
        original = ring[1]
        for point in ([0, False], [0, 95], original[::-1], [0], [0, "0"]):
            with self.subTest(point=point):
                ring[1] = point
                with self.assertRaisesRegex(ValueError, "longitude"):
                    import_parcels.parcel_layer(BBOX, geo)
        ring[1] = original
        ring.pop()
        with self.assertRaisesRegex(ValueError, "closed"):
            import_parcels.parcel_layer(BBOX, geo)


class ParcelLayerTests(unittest.TestCase):
    def setUp(self):
        self.maps = helpers.temp_dir(self)
        self.path = parcels_path(self.maps, BBOX)
        self.enterContext(patch("urllib.request.urlopen", side_effect=AssertionError("network")))
        self.enterContext(patch.multiple(server, MAPS_DIR=self.maps, _maps={}, _map_locks={}))
        self.enterContext(patch.object(server, "log"))
        self.enterContext(patch.object(build_demo, "MAPS_DIR", self.maps))
        fetch.cache_path(self.maps, BBOX).write_bytes(OSM)

    def audit(self):
        return audited_map_data("kitsilano", BBOX, self.maps, include_layers={"parcels"})

    def test_server_and_demo_load_the_same_outlines_across_street_rebuilds(self):
        self.assertEqual(self.path.name, f"{LAYER['name']}.parcels.v1.json")
        write_json(self.path, LAYER)
        original = self.path.read_bytes()
        query = {"map": ["kitsilano"]}
        self.assertEqual(server.api_map({}, query)["parcels"], LAYER)
        self.assertIn("parcels", server.api_status({}, query)["map"]["layers"])
        code, out, err = helpers.run(
            fetch_map.main, "fetch_map.py", "kitsilano", "--maps-dir", str(self.maps), "--offline", "--force"
        )
        self.assertEqual(code, 0, out + err)
        self.assertEqual(self.path.read_bytes(), original)
        item = next(m for m in catalog(self.maps) if m["id"] == "kitsilano")
        self.assertIn("parcels", item["layers"])
        source = load_pack(BBOX, self.maps)
        self.assertEqual(build_demo.expected_pack(item, source)["parcels"], LAYER)
        self.assertNotIn("parcels", source)
        audit, data = self.audit()
        self.assertTrue(audit.ok)
        self.assertEqual(data["parcels"], LAYER)

    def test_missing_overlay_is_omitted_even_with_a_saved_extract(self):
        self.assertNotIn("parcels", server.load_map("kitsilano")["pack"])
        self.assertFalse(self.path.exists())
        audit, _ = self.audit()
        self.assertTrue(audit.ok)
        self.assertEqual(audit.artifacts[-1].status, "omitted")

    def test_invalid_overlay_is_diagnosed_and_never_served_or_rebuilt(self):
        pack = build_pack(BBOX, self.maps)
        neighbour = dict(LOT, pts=[[x + 12, y] for x, y in LOT["pts"]])
        # Even with four nearly right angles, a crossed outline has inconsistent winding.
        crossed = [[0, 0], [4.5, 0], [0, 36], [4.5, 36]]
        for layer in (
            dict(LAYER, parcels_version="2"),
            dict(LAYER, name="wrong"),
            dict(LAYER, name=""),
            dict(LAYER, parcels=[LOT, neighbour]),
            dict(LAYER, parcels=[dict(LOT, id="")]),
            dict(LAYER, parcels=[dict(LOT, address="unexpected")]),
            dict(LAYER, parcels=[dict(LOT, pts=LOT["pts"][:2])]),
            dict(LAYER, parcels=[dict(LOT, pts=[*LOT["pts"], LOT["pts"][0]])]),
            dict(LAYER, parcels=[dict(LOT, pts=crossed)]),
            dict(LAYER, parcels=[dict(LOT, pts=[[-1.25, False], *LOT["pts"][1:]])]),
            dict(LAYER, parcels=[dict(LOT, pts=[[-1.251, 0], *LOT["pts"][1:]])]),
            dict(LAYER, parcels=[dict(LOT, pts=[[0, 0], [10**200, 0], [0, 10**200]])]),
        ):
            with self.subTest(layer=layer):
                write_json(self.path, layer)
                issues = []
                self.assertIsNone(load_parcels(BBOX, self.maps, log=issues.append))
                self.assertIn(self.path.name, issues[0])
                audit, data = self.audit()
                self.assertEqual(audit.artifacts[-1].status, "invalid")
                self.assertNotIn("parcels", data)
        self.path.write_bytes(b"{")
        entry = server.load_map("kitsilano")
        self.assertIsNone(entry["error"])
        self.assertNotIn("parcels", entry["pack"])
        self.assertEqual(self.path.read_bytes(), b"{")
        with self.assertRaisesRegex(ValueError, "invalid parcels source layer"):
            build_demo.expected_pack({"id": "kitsilano", "bbox": list(BBOX), "utc_offset": -7}, pack)
