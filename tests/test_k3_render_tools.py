"""Offline checks for the render tools with simulated browser responses."""

import argparse
import csv
import json
import sys
import unittest
from contextlib import contextmanager, nullcontext
from copy import deepcopy
from functools import partial
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import ANY, Mock, patch
from urllib.parse import urlsplit

from helpers import ROOT, run, temp_dir
from test_k2_render_pipeline_profile import record

# The commands import their siblings from scripts/ when run by filename.
with patch.object(sys, "path", [str(ROOT / "scripts"), *sys.path]):
    import audio_render
    import page_memory
    import render_looks as rl
    import render_profile as rp
    import startup_times

profile_record = partial(record, pose="spawn", total_bytes=200 * 1024 * 1024)


def run_main(module, *argv):
    with patch.object(sys, "argv", [module.__name__, *map(str, argv)]):
        code, out, err = run(lambda _: module.main())
    return 0 if code is None else code, out + err


def script_page(replies, *, default=None):
    page = Mock()
    page.evaluate.side_effect = lambda script, *_: deepcopy(replies.get(script, default))
    return page


def look_page(**cost):
    page = script_page({}, default=dict(ms=41.6, calls=212.0, **cost))
    page.screenshot.side_effect = lambda path, **_: Path(path).touch()
    return page


def query_fields(page):
    return urlsplit(page.goto.call_args.args[0]).query.split("&")


@contextmanager
def browser_pages(*pages):
    playwright = Mock()
    browser = playwright.chromium.launch.return_value
    browser.new_page.side_effect = pages
    browser.new_context.return_value = browser
    api = SimpleNamespace(Error=RuntimeError, sync_playwright=lambda: nullcontext(playwright))
    with patch.dict(sys.modules, {"playwright.sync_api": api}), patch.object(sys, "path", sys.path.copy()):
        yield playwright.chromium.launch


class PageMemory(unittest.TestCase):
    def test_each_visit_keeps_its_highest_renderer_reading(self):
        for opening, later, resident, expected in [(946, 945, 620, 946), (805, 860, 630, 860), (712, 720, 723, 723)]:
            with self.subTest(opening=opening), patch.object(page_memory.Visit, "pid", 4):
                browser = Mock()
                page = script_page({}, default=0)
                browser.chromium.launch.return_value.new_page.return_value = page
                page.context.new_cdp_session.return_value.send.return_value = dict(usedSize=0, backingStorageSize=0)
                visit = page_memory.Visit(browser, "http://localhost", {})
                readings = [[v * page_memory.MB] for v in (opening, 600, later, resident)]
                with patch.object(page_memory, "status", side_effect=readings):
                    self.assertEqual(visit.measure("open")["open: peak process"], opening)
                    driven = visit.measure("driven")
                self.assertEqual(driven["driven: peak process"], expected)
                self.assertEqual(driven["driven: process"], resident)


class StartupTimes(unittest.TestCase):
    def test_worker_replies_and_stalls_use_different_start_and_stop_times(self):
        marks = dict(ready=1000, submitted=2100)
        visit = dict(
            marks=marks,
            long=[[200, 80], [1100, 250], [2300, 100]],
            steps=[],
            line=[],
            sent=0,
            requests=0,
            heap=None,
            programs=[],
        )
        without_worker = startup_times.numbers(visit)
        self.assertFalse(any(key.startswith("yard reply") for key in without_worker))
        self.assertEqual(without_worker["frozen before controls"], 80)
        self.assertEqual(without_worker["frozen before"], 250)
        self.assertEqual(without_worker["frozen after"], 100)

        marks.update(sent_inputs=250, got_entrances=500, got_front=650)
        waiting_for_back = startup_times.numbers(visit)
        self.assertEqual(waiting_for_back["yard reply: entrances"], 250)
        self.assertEqual(waiting_for_back["yard reply: front"], 400)
        self.assertNotIn("yard reply: back", waiting_for_back)


class RenderLooks(unittest.TestCase):
    def test_available_camera_and_orbit_views(self):
        self.assertEqual(rl.CAMERAS[:6], ("chase", "hood", "top", "far", "orbit", "cinematic"))
        self.assertTrue({"rear", "wheel"}.issubset(rl.CAMERAS))
        self.assertIn("front-quarter", rl.ORBIT_VIEWS)

    def test_camera_options_reach_the_page(self):
        args = ("--orbit-view=left", "--heading-up", "--chase-distance=1.4", "--detail-scale=2")
        options = dict(orbitView="left", headingUp=True, chaseDistance=1.4, detailScale=2, shots=["aerial", "hero"])
        page = look_page()
        with browser_pages(page):
            code, output = run_main(rl, "--out", temp_dir(self), "--looks=noon:dry", *args, "--shots=aerial, hero,")
        self.assertEqual(code, 0, output)
        page.evaluate.assert_called_once_with(ANY, ["chase", ANY, None, options, False])

    @patch.object(rl, "shoot")
    def test_listing_and_invalid_options_never_start_a_shoot(self, shoot):
        code, out = run_main(rl, "--list", "--looks", "dawn:fog,night:snow")
        self.assertEqual((code, out.split()), (0, ["dawn:fog", "night:snow"]))
        self.assertIn("at least 1", run_main(rl, "--list", "--size", "0x0")[0])
        for arg, expected in (
            ("--camera=submarine", 2),
            ("--orbit-view=submarine", 2),
            ("--chase-distance=5", "--chase-distance takes 0.6 to 1.8"),
            ("--detail-scale=0", "--detail-scale takes 0.25 to 4"),
        ):
            self.assertEqual(run_main(rl, arg)[0], expected, arg)
        shoot.assert_not_called()

    def test_a_size_must_be_two_positive_whole_numbers(self):
        self.assertEqual(rl.parse_size("390X844"), (390, 844))
        for bad in ("0x450", "720x-1", "720", "wide", "7x8x9"):
            with self.assertRaises(SystemExit, msg=bad):
                rl.parse_size(bad)

    def test_parse_looks_validates_times_and_removes_duplicates(self):
        self.assertEqual(
            rl.parse_looks("noon:dry, night:rain,noon:dry,24:00:dry,.5:snow"),
            [("noon", "dry"), ("night", "rain"), ("24:00", "dry"), (".5", "snow")],
        )
        self.assertEqual(len(rl.parse_looks(rl.DEFAULT_LOOKS)), 8)
        for bad in ("nigth:rain", "24:01:dry", "1e999:fog"):
            with self.assertRaises(SystemExit, msg=bad):
                rl.parse_looks(bad)

    def test_manifest_keeps_failures_and_sheet_shows_only_captured_images(self):
        out = temp_dir(self)
        camera = {"mode": "far", "position": [1, 2, 17], "fov": 58}
        warnings = {"errors": 0, "warnings": 2, "counts": {}}
        good = look_page(camera=camera, quality={"quality": "high"}, inspection=warnings)
        captured = look_page(inspection={"errors": 2, "counts": {"<bad mesh>": 2}})
        missing = look_page()
        missing.screenshot.side_effect = TimeoutError("<timed out>")
        with browser_pages(good, captured, missing):
            args = ("--looks=noon:dry,17:30:rain,1e+1:fog", "--camera=far", "--inspect", "--manifest", "--index")
            code, _ = run_main(rl, "--out", out, *args)
        self.assertEqual(code, 1)
        defaults = dict(orbitView=None, headingUp=False, chaseDistance=None, detailScale=None, shots=None)
        good.evaluate.assert_called_once_with(ANY, ["far", ANY, None, defaults, True])
        self.assertIn("time=17:30", query_fields(captured))
        self.assertIn("time=1e%2B1", query_fields(missing))
        data = json.loads((out / "looks.json").read_text())
        self.assertEqual(data["settings"]["size"], [720, 450])
        clean, faulty, failed = data["shots"]
        self.assertEqual((clean["ok"], clean["file"], clean["camera"]), (True, "noon-dry.png", camera))
        self.assertEqual(clean["quality"], {"quality": "high"})
        self.assertEqual((clean["draw_calls"], clean["inspection"]["warnings"], clean["error"]), (212.0, 2, None))
        self.assertEqual((faulty["time"], faulty["weather"], faulty["file"]), ("17:30", "rain", "17-30-rain.png"))
        self.assertFalse(faulty["ok"])
        self.assertIn("scene inspection: 2 errors", faulty["error"])
        self.assertEqual((failed["ok"], failed["error"], failed["camera"]), (False, "<timed out>", None))
        sheet = (out / "index.html").read_text()
        self.assertTrue(sheet.startswith('<!doctype html>\n<html lang="en">'))
        self.assertIn('<img src="noon-dry.png" alt="noon dry" loading="lazy">', sheet)
        self.assertIn("42 ms, 212 draws", sheet)
        self.assertIn('src="17-30-rain.png"', sheet)
        self.assertIn("&lt;bad mesh&gt;", sheet)
        self.assertIn("&lt;timed out&gt;", sheet)
        self.assertEqual((sheet.count("<figure>"), sheet.count("<img ")), (3, 2))
        self.assertIn("<title>Looks &lt;before&gt;</title>", rl.contact_sheet([], title="Looks <before>"))

    def test_gl_and_page_errors_fail_a_look_without_inspection(self):
        self.assertEqual(rl.shot_status({}, []), (True, "ok"))
        self.assertEqual(rl.shot_status({"glError": True}, []), (False, "WebGL error"))
        errors = ["THREE.WebGLProgram: failed"]
        self.assertEqual(rl.shot_status({}, errors), (False, f"page errors: {errors}"))


class RenderProfile(unittest.TestCase):
    def test_csv_has_a_row_a_case_and_a_column_a_pass(self):
        records = [
            profile_record("base"),
            profile_record(
                'head, "after"',
                weather="rain",
                draws=280,
                passes={"main": {"draws": 180}, "mirror,left": {"draws": 100}},
                inspection={"errors": 0, "warnings": 4, "notes": 1, "meshes": 9},
            ),
        ]
        header, *rows = csv.reader(rp.csv_rows(records))
        self.assertEqual(header[:5], ["server", "quality", "weather", "pose", "draw_calls"])
        self.assertEqual(header[-3:], ["main_draws", "mirror,left_draws", "shadow_draws"])
        base, head = (dict(zip(header, row, strict=True)) for row in rows)
        self.assertEqual(head["server"], 'head, "after"')
        self.assertEqual((base["draw_calls"], base["shadow_draws"], base["mirror,left_draws"]), ("300", "60", "0"))
        self.assertEqual(
            (head["weather"], head["mirror,left_draws"], head["inspection_warnings"]), ("rain", "100", "4")
        )
        self.assertEqual(base["inspection_errors"], "")
        self.assertEqual(base["gpu_memory_mb"], "200.0")
        self.assertEqual(base["cpu_ms_p50"], "12.50")
        self.assertEqual(rp.csv_rows([])[0].split(",")[0], "server")

    def test_a_pass_can_be_given_its_own_draw_budget(self):
        self.assertEqual(rp.parse_pass_budget("shadow=90"), ("shadow", 90))
        for bad in ("shadow", "=90", "shadow=many", "shadow=-1"):
            with self.assertRaises(argparse.ArgumentTypeError, msg=bad):
                rp.parse_pass_budget(bad)
        records = [profile_record("base"), profile_record("head"), profile_record("head", weather="rain")]
        lines = rp.over_pass_budgets(records, "head", [("shadow", 50), ("main", 500), ("mirror", 0)])
        self.assertEqual(len(lines), 2, "both of head's cases, not base's")
        self.assertIn("head high:dry shadow pass submits 60 draw calls, over its budget of 50", lines[0])
        self.assertEqual(rp.over_pass_budgets(records, "head", [("shadow", 60)]), [])
        self.assertEqual(rp.over_pass_budgets(records, "head", []), [])

    def test_only_a_rise_between_requested_endpoints_over_the_allowance_fails(self):
        servers = ["base", "middle", "head"]
        base = profile_record("base", draws=200)
        middle = profile_record("middle", draws=300)
        self.assertEqual(rp.regressions([base, middle, profile_record("head", draws=200)], 5), [])
        self.assertIn("middle 300 (+50.0%)", rp.delta_lines(base, middle)[0])
        rain_base = profile_record("base", weather="rain", draws=400)
        rain_head = profile_record("head", weather="rain", draws=418)
        records = [base, rain_base, middle, profile_record("head", draws=220), rain_head]
        failure = "high:dry draw calls rose 10.0% from base (200) to head (220), over the 5% allowed"
        self.assertEqual(rp.regressions(records, 5, servers), [failure])
        self.assertEqual(rp.regressions(records, 10), [], "exactly the allowance passes")
        self.assertEqual(len(rp.regressions(records, 4)), 2)
        self.assertEqual(rp.regressions(records[::-1], 5), [], "a fall is no regression")
        self.assertEqual(rp.regressions([base], 0), [])
        self.assertEqual(rp.regressions([base, middle], 5, servers), [])
        self.assertEqual(rp.regressions([middle, profile_record("head", draws=400)], 5, servers), [])
        self.assertEqual(rp.regressions([base, profile_record("head", pose="traffic")], 5, servers), [])

    def test_inspection_prints_errors_before_warnings_and_skips_notes_before_the_limit(self):
        self.assertEqual(rp.inspection_lines(profile_record("head")), [])
        inspection = {
            "errors": 2,
            "warnings": 1,
            "notes": 5,
            "meshes": 1500,
            "issues": [
                *[{"level": "note", "code": "never_culled", "object": f"Halo {i}"} for i in range(5)],
                {"level": "warning", "code": "below_ground", "object": "Kerb", "detail": "under the ground"},
                {"level": "error", "code": "nan_transform", "object": "Roads / Sign", "detail": "world matrix"},
                {"level": "error", "code": "cascade_lights", "object": None, "detail": "4 lights"},
            ],
        }
        case = profile_record("head", inspection=inspection)
        expected = [
            "    inspection: 2 errors, 1 warnings, 5 notes in 1500 meshes",
            "      error nan_transform Roads / Sign: world matrix",
            "      error cascade_lights: 4 lights",
            "      warning below_ground Kerb: under the ground",
        ]
        self.assertEqual(rp.inspection_lines(case), expected)
        self.assertEqual(rp.inspection_lines(case, show=1), expected[:2])

    def test_each_camera_is_listed_with_its_cost_cheapest_first(self):
        self.assertEqual(rp.camera_lines(profile_record("head")), [])
        cameras = [
            {"mode": "chase", "draw_calls": 211, "triangles": 400000},
            {"mode": "top", "draw_calls": 95, "triangles": 1200000},
        ]
        lines = rp.camera_lines(profile_record("head", cameras=cameras))
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith("    camera top"))
        self.assertIn("95 draws", lines[0])
        self.assertIn("1,200,000 triangles", lines[0])

    def test_render_options_in_help(self):
        for module, options in (
            (rp, ("--csv", "--inspect", "--cameras", "--fail-pass", "--fail-increase")),
            (rl, ("--manifest", "--index", "--inspect", "--list", "--orbit-view", "--heading-up")),
        ):
            code, out = run_main(module, "--help")
            self.assertEqual(code, 0)
            for option in options:
                self.assertIn(option, out)


class AudioReports(unittest.TestCase):
    def test_only_an_onset_on_the_same_stem_exempts_a_click(self):
        stems = {"weather": {"clicks": [{"t": 1.1, "size": 4}]}}
        click = ["a click in weather at 1.1 s (4)"]
        for event, expected in (([1, "bell", "signals"], click), ([1, "bell"], click), ([1, "rain", "weather"], [])):
            faults = audio_render.faults("day", {"errors": [], "stems": stems, "events": [event]})
            self.assertEqual(faults, expected, event)


if __name__ == "__main__":
    unittest.main()
