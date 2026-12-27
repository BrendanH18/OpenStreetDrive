"""Third-thousand batch (06, python): the map inspection command, build plans and route diagnosis in words."""

import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers

from jev import geometry
from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.drives import destinations
from jev.osm import fetch, inspect
from jev.osm.pack import pack_path
from scripts import diagnose_route, fetch_map, inspect_map

BBOX = PRESET_BBOXES["kitsilano"]


def run(command, *argv):
    if command is fetch_map:
        return helpers.run(command.main, "fetch_map.py", *argv)
    return helpers.run(command.main, *argv)


def report(name, *argv, area="kitsilano"):
    code, out, err = run(inspect_map, name, *argv, "--map", area, "--json")
    assert code == 0, err
    return json.loads(out)[area]


def rows(name, *argv, **options):
    return report(name, *argv, **options)["rows"]


class MapReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pack, layers = fetch_map.read_prepared(MAPS_DIR, BBOX)
        cls.view = inspect.MapView(cls.pack, layers)
        cls.edges = cls.view.edges

    def test_streets_add_up_to_the_map(self):
        found = rows("streets")
        total = sum(e["length"] for e in self.edges.values() if e.get("name")) / 1000
        self.assertAlmostEqual(sum(row["directed_km"] for row in found), total, delta=0.02 * len(found))
        self.assertEqual(sum(row["edges"] for row in found), sum(bool(e.get("name")) for e in self.edges.values()))

    def test_limits_cover_every_edge(self):
        found = rows("limits")
        self.assertEqual(sum(row["edges"] for row in found), len(self.edges))
        self.assertAlmostEqual(sum(row["share"] for row in found), 1, delta=0.01)

    def test_limit_changes_and_lane_drops_are_between_joined_edges(self):
        changes, drops = rows("limit-changes"), rows("lane-drops")
        self.assertTrue(changes and drops)
        for row in changes + drops:
            self.assertEqual(self.edges[row["from_edge"]]["to"], self.edges[row["to_edge"]]["from"])
        self.assertTrue(all(row["from_kmh"] != row["to_kmh"] for row in changes))
        self.assertTrue(all(row["lanes_after"] < row["lanes_before"] for row in drops))

    def test_junctions_and_the_ones_without_a_control(self):
        found = {row["node"]: row for row in rows("junctions")}
        self.assertTrue(all(row["arms"] >= 3 for row in found.values()))
        for row in rows("uncontrolled"):
            self.assertEqual(found[row["node"]]["controls"], [])

        points = {"w": (-50, 0), "j": (0, 0), "e": (50, 0), "s": (0, -50)}
        nodes = [{"id": name, "x": x, "y": y} for name, (x, y) in points.items()]
        edges = [
            helpers.street(a + b, a, b, (points[a], points[b]), name=street, cls="primary")
            for a, b, street in (("w", "j", "Main"), ("j", "e", "Main"), ("s", "j", "First"))
        ]
        view = inspect.MapView({"nodes": nodes, "edges": edges}, {})
        self.assertEqual([row["node"] for row in inspect.uncontrolled(view)["rows"]], ["j"])
        edges[0]["control"] = {"type": "stop"}
        self.assertEqual(inspect.uncontrolled(view)["rows"], [])

    def test_sharp_turns_are_the_ones_over_the_routers_limit(self):
        found = rows("sharp-turns")
        self.assertTrue(found)
        for row in found:
            self.assertEqual(self.edges[row["from_edge"]]["to"], self.edges[row["to_edge"]]["from"])
            self.assertGreater(abs(row["angle_deg"]), 130)
            self.assertTrue(row["refused"])

    def test_short_edges_and_bends_are_sorted_worst_first(self):
        lengths = [row["length_m"] for row in rows("short-edges")]
        radii = [row["radius_m"] for row in rows("bends")]
        self.assertEqual((lengths, radii), (sorted(lengths), sorted(radii)))
        self.assertTrue(lengths and radii)

    def test_roundabouts_name_entries_without_a_yield_line(self):
        yields = {record["edge"] for record in self.pack["yields"]}
        found = rows("roundabouts")
        self.assertCountEqual([r["roundabout"] for r in found], [r["id"] for r in self.pack["roundabouts"]])
        missing = {row["roundabout"]: row["entries_without_yield"] for row in found}
        for entries in missing.values():
            self.assertTrue(yields.isdisjoint(entries))
        removed, *remaining = self.pack["yields"]
        view = inspect.MapView({**self.pack, "yields": remaining}, self.view.layers)
        ring = removed["roundabout"]
        missing[ring] = sorted([*missing[ring], removed["edge"]])
        changed = inspect.roundabouts(view)["rows"]
        self.assertEqual({r["roundabout"]: r["entries_without_yield"] for r in changed}, missing)

    def test_layer_reports_list_every_record(self):
        self.assertEqual(len(rows("crosswalks")), len(self.view.layers["crossings"]["crossings"]))
        self.assertEqual(len(rows("transit")), len(self.view.layers["transit"]["routes"]))
        skipped = rows("skipped-restrictions")
        self.assertEqual(len(skipped), len(self.view.layers["restrictions"]["skipped"]))
        self.assertTrue(all(row["reason"] for row in skipped))

    def test_zones_bus_lanes_and_rail_crossings(self):
        for area, name, layer, key in (
            ("kitsilano", "zones", "zones", "zones"),
            ("mount_pleasant", "bus-lanes", "buslanes", "lanes"),
            ("edmonton", "rail-crossings", "rail", "crossings"),
        ):
            found = rows(name, area=area)
            _, layers = fetch_map.read_prepared(MAPS_DIR, PRESET_BBOXES[area])
            self.assertEqual(len(found), len(layers[layer][key]), name)
            self.assertTrue(found, name)
        self.assertIn("Mon, Tue", "".join(row["hours"] for row in rows("bus-lanes", area="mount_pleasant")))

    def test_banned_turns_and_dead_ends(self):
        banned = rows("banned-turns")
        self.assertEqual(len(banned), len(self.view.layers["restrictions"]["restrictions"]))
        self.assertTrue(all(row["rule"].startswith(("no ", "only ")) for row in banned))
        self.assertTrue(any(row["hours"] == "always" for row in banned))
        ends = {row["edge"] for row in rows("dead-ends")}
        for edge in self.edges.values():
            onward = [e for e in self.view.outgoing[edge["to"]] if e["to"] != edge["from"]]
            self.assertEqual(edge["id"] in ends, not onward)

    def test_coverage_and_sizes(self):
        stop_signs = next(row for row in rows("coverage") if row["feature"] == "stop_signs")
        self.assertEqual(stop_signs["count"], len(self.pack["stops"]))
        self.assertAlmostEqual(sum(row["share"] for row in rows("sizes")), 1, delta=0.02)

    def test_blocks_and_corner_find_a_street_by_part_of_its_name(self):
        blocks = rows("blocks", "macdonald")
        self.assertEqual({row["street"] for row in blocks}, {"Macdonald Street"})
        expected = [eid for eid, edge in self.edges.items() if edge.get("name") == "Macdonald Street"]
        self.assertCountEqual([row["edge"] for row in blocks], expected)
        found = rows("corner", "West Broadway", "Macdonald Street")
        self.assertEqual([row["controls"] for row in found], [["signal"]])
        code, _, err = run(inspect_map, "corner", "Foo", "Bar", "--map", "kitsilano")
        self.assertEqual(code, 1)
        self.assertIn("no street named 'Foo'", err)

    def test_near_takes_metres_degrees_an_edge_or_a_corner(self):
        place = rows("corner", "West Broadway", "Macdonald Street")[0]
        points = (f"{place['x']},{place['y']}", f"{place['lon']},{place['lat']}", "West Broadway & Macdonald Street")
        edges = [{row["edge"] for row in rows("near", point)} for point in points]
        self.assertTrue(edges[0])
        self.assertEqual(edges[0], edges[1])
        self.assertEqual(edges[0], edges[2])
        self.assertIn("e120", {row["edge"] for row in rows("near", "e120")})
        self.assertEqual(run(inspect_map, "near", "1,2,3,4", "--map", "kitsilano")[0], 1)

    def test_reach_grows_with_time_and_drives_are_reachable(self):
        near = {row["edge"] for row in rows("reach", "e120", "--within", "20")}
        far = {row["edge"] for row in rows("reach", "e120", "--within", "60")}
        self.assertLess(near, far)
        edge = self.edges["e120"]
        midpoint = edge["length"] / 2
        x, y = geometry.point_at(edge["pts"], midpoint)
        start = {"x": x, "y": y, "heading": geometry.heading_at(edge["pts"], midpoint)}
        router = self.view.router
        tried = destinations(router, start)
        reachable = []
        for x, y in tried.values():
            if routes := router.routes(start, {"x": x, "y": y}, k=1):
                reachable.append(tuple(round(v, 1) for v in routes[0]["polyline"][-1]))
        drives = report("drives", "e120")
        summary = {"from_edge": "e120", "destinations_tried": len(tried), "reachable": len(reachable)}
        self.assertEqual(drives["summary"], summary)
        self.assertEqual(len(drives["rows"]), 3)
        self.assertEqual(len({(d["x"], d["y"]) for d in drives["rows"]}), 3)
        for drive in drives["rows"]:
            self.assertIn((drive["x"], drive["y"]), reachable)
            self.assertTrue(router.routes(start, drive, k=1), drive["drive"])

    def test_reach_prices_the_remaining_centreline_on_both_lanes_of_a_bend(self):
        edge = helpers.street(pts=((0, 0), (100, 0), (100, 100)), lanes=2, limit=10)
        lanes = [
            {"edge": "e0", "idx": i, "pts": geometry.offset_polyline(edge["pts"], offset)}
            for i, offset in enumerate((-1.6, 1.6))
        ]
        view = inspect.MapView({"nodes": [], "edges": [edge], "lanes": lanes}, {})
        for x, lane_s in ((98.4, 195.8), (101.6, 202.2)):
            with self.subTest(x=x):
                at = (x, 99, math.pi / 2)
                self.assertEqual(inspect.near(view, at)["rows"][0]["s"], lane_s)
                self.assertEqual(inspect.reach(view, at, 0.05)["rows"], [])
                self.assertEqual(inspect.reach(view, at, 0.1)["rows"][0]["seconds"], 0.1)
                self.assertEqual(inspect.reach(view, (x, 100, math.pi / 2), 0)["rows"][0]["seconds"], 0)

    def test_near_filters_and_sorts_before_rounding_to_metres(self):
        crossing = self.view.layers["crossings"]["crossings"][0]
        places = [dict(crossing, id=i, x=x, y=0) for i, x in enumerate((200.4, 1.3, 0.7, 200))]
        view = inspect.MapView(self.pack, {"crossings": {"crossings": places}})
        for radius, expected in (("200", [(2, 1), (1, 1), (3, 200)]), ("0.75", [(2, 1)])):
            with self.subTest(radius=radius):
                args = inspect_map.arguments(["crosswalks", "--near", "0,0", "--radius", radius])
                found = inspect_map.run(view, args)
                self.assertEqual([(r["crosswalk"], r["away_m"]) for r in found["rows"]], expected)
                self.assertEqual(found["summary"], {f"within {radius} m": len(expected), "on the whole map": 4})

    def test_filters_and_formats(self):
        found = report("junctions", "--near", "West Broadway & Macdonald Street", "--radius", "150")
        away = [row["away_m"] for row in found["rows"]]
        self.assertEqual(away, sorted(away))
        self.assertTrue(away and away[-1] <= 150)
        self.assertEqual(found["summary"]["within 150 m"], len(away))
        out = run(inspect_map, "crosswalks", "--map", "kitsilano", "--geojson")[1]
        features = json.loads(out)["features"]
        crossings = self.view.layers["crossings"]["crossings"]
        self.assertTrue(crossings)
        self.assertCountEqual([f["properties"]["crosswalk"] for f in features], [c["id"] for c in crossings])
        west, south, east, north = BBOX
        for feature in features:
            lon, lat = feature["geometry"]["coordinates"]
            self.assertTrue(west - 0.01 < lon < east + 0.01 and south - 0.01 < lat < north + 0.01)
        everywhere = json.loads(run(inspect_map, "uncontrolled", "--all", "--json")[1])
        self.assertEqual(list(everywhere), list(PRESET_BBOXES))
        self.assertIn("more (--limit 0 shows every one)", run(inspect_map, "streets", "--limit", "2")[1])


class BuildPlanTests(unittest.TestCase):
    def test_a_prepared_map_has_nothing_to_do_until_forced(self):
        self.assertIn("nothing to do", run(fetch_map, "kitsilano", "--dry-run")[1])
        forced = run(fetch_map, "kitsilano", "--dry-run", "--force")[1]
        self.assertIn("replace the street pack", forced)

    def test_a_new_area_downloads_or_reads_the_saved_download(self):
        with tempfile.TemporaryDirectory() as root, patch.object(fetch, "fetch_osm") as download:
            argv = ["--maps-dir", root, "kitsilano", "--dry-run"]
            self.assertIn("download a new OpenStreetMap extract", run(fetch_map, *argv)[1])
            self.assertEqual(run(fetch_map, *argv, "--offline")[0], 1)
            fetch.cache_path(Path(root), BBOX).write_text("<osm/>")
            self.assertIn("read the saved download", run(fetch_map, *argv)[1])
            self.assertEqual(len(list(Path(root).iterdir())), 1)
        download.assert_not_called()

    def test_list_shows_custom_maps_and_saved_downloads(self):
        root = helpers.temp_dir(self)
        box = (-123.2, 49.2, -123.1, 49.3)
        valid = pack_path(root, box)
        for prefix, invalid in (("!short", box[:3]), ("!reversed", (*box[2:], *box[:2]))):
            valid.with_name(prefix + valid.name).write_text(json.dumps({"bbox": invalid}))
        valid.write_text(json.dumps({"bbox": box}))
        fetch.cache_path(root, box).write_text("<osm/>")
        code, out, notes = run(fetch_map, "--list", "--maps-dir", str(root))
        self.assertEqual(code, 0, notes)
        custom = [line.split()[1] for line in out.splitlines() if line.startswith("custom ")]
        self.assertEqual(custom, ["unreadable", "unreadable", "-123.2,49.2,-123.1,49.3"])
        self.assertIn("raw downloads   1 files", notes)

    def test_a_refused_box_says_why(self):
        self.assertIn("west (-123.1) must be less than east (-123.2)", run(fetch_map, "-123.1,49.2,-123.2,49.3")[2])


class DiagnoseRouteTests(unittest.TestCase):
    ARGS = ("--map", "kitsilano", "--from", "e120", "--to", "West Broadway & Macdonald Street")

    def test_places_text_and_geojson(self):
        code, out, _ = run(diagnose_route, *self.ARGS, "--text")
        self.assertEqual(code, 0)
        self.assertRegex(out, r"route 1: [\d.]+ m, \d+ turns")
        lines = json.loads(run(diagnose_route, *self.ARGS, "--geojson")[1])["features"]
        self.assertGreater(len(lines[0]["geometry"]["coordinates"]), 2)

    def test_a_place_the_map_does_not_have(self):
        code, _, err = run(diagnose_route, "--map", "kitsilano", "--from", "Foo & Bar", "--to", "0,0")
        self.assertEqual(code, 2)
        self.assertIn("no street named 'Foo'", err)


if __name__ == "__main__":
    unittest.main()
