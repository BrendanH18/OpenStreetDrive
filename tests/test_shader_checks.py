"""Exercise the CI shader gate's selection and failure paths without starting a browser."""

import unittest

from helpers import run

from scripts.test_shader_precompile_browser import (
    CHECKS,
    checked_cases,
    failures,
    parse_args,
)

DAY = dict(quality="high", weather="dry", multi_draw=True, hour=15.5, challenge=None)
CENTRE = {"mirror": "centre", "draws": 1, "triangles": 350_000}
LEFT = {**CENTRE, "mirror": "left"}
SEAT = {
    "ahead": True,
    "shown": True,
    "glide": True,
    "most": 1,
    "linked": [],
    "seen": {place: [CENTRE, LEFT] for place in ("start", "West 13th Avenue", "West Broadway")},
}


class ShaderChecks(unittest.TestCase):
    def test_each_blocking_case_runs_once(self):
        dry, wet = checked_cases("dry"), checked_cases("wet")
        self.assertEqual(checked_cases(), list(CHECKS))
        self.assertCountEqual(dry + wet, CHECKS)
        self.assertEqual(len(set(dry + wet)), len(CHECKS))
        self.assertIn(("high", "dry", "night", False, None), dry)
        self.assertIn(("low", "dry", None, True, "school-bus"), dry)
        self.assertEqual({case[1] for case in wet}, {"rain", "fog", "snow"})
        self.assertEqual({case[0] for case in CHECKS}, {"low", "high", "ultra"})

    def test_diagnostic_cases_keep_minutes_and_require_positive_timing_counts(self):
        cases = ["--cases", "high:dry", "high:dry:night", "high:dry:17.75", "high:dry:17:45"]
        for flags in ([], ["--timing", "1"]):
            args, parsed = parse_args(cases + flags)
            self.assertEqual([case[2] for case in parsed], [None, "night", "17.75", "17:45"])
            self.assertEqual(args.timing, 1 if flags else None)
        for count in ("-1", "0"):
            code, _, error = run(parse_args, *cases, "--timing", count)
            self.assertEqual(code, 2)
            self.assertIn("--timing must be a positive integer", error)

    def test_gate_rejects_wrong_settings_incomplete_startup_and_frame_errors(self):
        traffic = {
            "object": "moving traffic wheels",
            "object_kind": "batched",
            "pass": "main",
            "material": "paint",
            "owner_material": None,
            "had_programs": 0,
            "in_scene_at_precompile": False,
        }
        unexpected = [dict(traffic, object="parked cars"), dict(traffic, in_scene_at_precompile=True)]
        clean = {
            "requested": DAY,
            **DAY,
            "time": None,
            "precompile": [{"ok": True}],
            "page_errors": [],
            "webgl_messages": [],
            "gl_error": 0,
            "second_gl_error": 0,
            "lost": False,
            "missed": [traffic],
            "second_frame": [traffic],
            "seat": dict(SEAT, linked=[traffic]),
        }
        self.assertEqual(failures(clean), [])
        for field, value, reason in [
            ("quality", "low", "quality"),
            ("missed", [traffic, *unexpected], "first frame linked 2 program(s)"),
            ("second_frame", unexpected, "second frame linked 2 program(s)"),
            ("seat", dict(SEAT, linked=unexpected), "driver's seat linked 2 program(s)"),
            ("missed", [dict(traffic, had_programs=1, differs=[])], "first frame linked 1 program"),
            ("missed", [dict(traffic, object_kind="instanced")], "first frame linked 1 program"),
            ("precompile", [], "precompile"),
            ("precompile", [{"ok": True}, {"ok": False}], "precompile"),
            ("gl_error", 1282, "first frame"),
            ("second_gl_error", 1282, "second frame"),
            ("lost", True, "context lost"),
            ("page_errors", ["startup failed"], "startup failed"),
            ("webgl_messages", ["GPU stall due to ReadPixels"], "GPU stall"),
        ]:
            with self.subTest(field=field, value=value):
                self.assertIn(reason, "\n".join(failures({**clean, field: value})))
