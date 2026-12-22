"""Exercise the CI shader gate's selection and failure paths without starting a browser."""

import unittest

import helpers  # noqa: F401

from scripts.test_shader_precompile_browser import CHECKS, checked_cases, failures


class ShaderChecks(unittest.TestCase):
    def test_each_blocking_case_runs_once(self):
        dry, wet = checked_cases("dry"), checked_cases("wet")
        self.assertTrue(dry and wet)
        self.assertEqual(checked_cases(), list(CHECKS))
        self.assertCountEqual(dry + wet, CHECKS)
        self.assertEqual(len(set(dry + wet)), len(CHECKS))
        self.assertIn(("high", "dry", "night", False, None), dry)
        self.assertIn(("low", "dry", None, True, "school-bus"), dry)
        self.assertEqual({case[1] for case in wet}, {"rain", "fog", "snow"})
        self.assertEqual({case[0] for case in CHECKS}, {"low", "high", "ultra"})

    def test_gate_rejects_wrong_settings_incomplete_startup_and_frame_errors(self):
        settings = {"quality": "high", "weather": "dry", "multi_draw": False}
        clean = {
            "requested": settings,
            **settings,
            "precompile": [{"ok": True}],
            "page_errors": [],
            "webgl_messages": [],
            "gl_error": 0,
            "second_gl_error": 0,
            "lost": False,
            "missed": [],
            "second_frame": [],
        }
        self.assertEqual(failures(clean), [])
        for field, value, reason in [
            ("quality", "low", "quality"),
            ("weather", "rain", "weather"),
            ("multi_draw", True, "multi_draw"),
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
