"""Week-over-week soak comparisons: soak_summary.py's --previous section and --compare mode."""

import json
import subprocess
import sys
import unittest
from unittest.mock import patch

from helpers import ROOT, temp_dir
from scripts import soak_summary

SCRIPT = ROOT / "scripts" / "soak_summary.py"


def run_summary(*args):
    return subprocess.run([sys.executable, SCRIPT, *args], capture_output=True, text=True, timeout=10)


def summary(legs, reasons=None, coverage=None):
    return {
        "format": "jev-soak-summary/1",
        "legs": legs,
        "coverage": coverage or {"readable": len(legs), "missing": 0, "unreadable": 0, "routes": 4},
        "categories": {},
        "reasons": reasons or {},
    }


LAST_WEEK = summary(
    [
        {"leg": "soak-0", "status": "failed", "failures": ["kitsilano/1 s1-2: timeout", "kitsilano/1 s1-3: collision"]},
        {"leg": "soak-1", "status": "passed", "failures": []},
        {"leg": "city dry parking", "status": "failed", "failures": ["s1-4: not parked"]},
        {"leg": "old leg", "status": "passed", "failures": []},
    ],
    reasons={"timeout": 1, "collision": 1, "not parked": 1},
)
THIS_WEEK = summary(
    [
        {"leg": "soak-0", "status": "failed", "failures": ["kitsilano/1 s1-2: stuck", "kitsilano/1 s1-7: red light"]},
        {"leg": "soak-1", "status": "failed", "failures": ["toronto/2 s2-1: collision"]},
        {"leg": "city dry parking", "status": "passed", "failures": []},
        {"leg": "new leg", "status": "missing"},
    ],
    reasons={"stuck": 1, "red light": 1, "collision": 1},
    coverage={"readable": 3, "missing": 1, "unreadable": 0, "routes": 4},
)


class CompareSummariesTest(unittest.TestCase):
    def test_legs_routes_reasons_and_coverage_that_moved(self):
        c = soak_summary.compare_summaries(LAST_WEEK, THIS_WEEK)
        self.assertEqual(c["format"], "jev-soak-comparison/1")
        self.assertEqual(c["newly_failing_legs"], ["soak-1"])
        self.assertEqual(c["fixed_legs"], ["city dry parking"])
        self.assertEqual(c["new_legs"], ["new leg"])
        self.assertEqual(c["dropped_legs"], ["old leg"])
        # (s1-2 fails for another reason: the same failing route, not a new one)
        self.assertEqual(c["routes"]["soak-0"], {"new": ["kitsilano/1 s1-7"], "fixed": ["kitsilano/1 s1-3"]})
        self.assertEqual(c["routes"]["soak-1"], {"new": ["toronto/2 s2-1"], "fixed": []})
        self.assertEqual(c["routes"]["city dry parking"], {"new": [], "fixed": ["s1-4"]})
        self.assertEqual(c["reasons"]["timeout"], [1, 0])
        self.assertEqual(c["reasons"]["stuck"], [0, 1])
        self.assertNotIn("collision", c["reasons"])
        self.assertEqual(c["coverage"], {"readable": [4, 3], "missing": [0, 1]})
        self.assertEqual(c["categories"], {})
        moved = soak_summary.compare_summaries(
            {**LAST_WEEK, "categories": {"throws": 0, "stuck": 1, "collisions": 1, "audits": 2}},
            {**THIS_WEEK, "categories": {"throws": 1, "stuck": 1, "collisions": 0, "audits": 2}},
        )
        self.assertEqual(moved["categories"], {"throws": [0, 1], "collisions": [1, 0]})
        self.assertIn("- Failure categories: throws 0 → 1, collisions 1 → 0.", soak_summary.comparison_markdown(moved))

    def test_missing_or_unreadable_legs_change_coverage_without_changing_routes(self):
        failed = summary([LAST_WEEK["legs"][0]])
        for status in ("missing", "unreadable"):
            with self.subTest(status=status):
                gap = summary([{"leg": "soak-0", "status": status}], coverage={"readable": 0, status: 1, "routes": 0})
                lost = soak_summary.compare_summaries(failed, gap)
                regained = soak_summary.compare_summaries(gap, failed)
                self.assertEqual((lost["lost_coverage"], lost["regained_coverage"]), (["soak-0"], []))
                self.assertEqual((regained["lost_coverage"], regained["regained_coverage"]), ([], ["soak-0"]))
                self.assertEqual((lost["routes"], regained["routes"]), ({}, {}))
                self.assertIn("- Lost coverage: soak-0.", soak_summary.comparison_markdown(lost))
                self.assertIn("- Regained coverage: soak-0.", soak_summary.comparison_markdown(regained))

    def test_incomplete_configurations_do_not_hide_changes_on_observed_routes(self):
        def week(failures, other):
            return summary(
                [
                    {"leg": "soak-0", "status": "failed", "failures": failures},
                    {"leg": "soak-1", "status": "failed", "failures": [other]},
                ]
            )

        full = week(
            [f"{city}/1 s1-1: timeout" for city in ("toronto", "calgary", "ottawa", "victoria", "kitsilano")],
            "s1-2: timeout",
        )
        partial = week(
            [
                "toronto/1 harness error: setup failed\nreason: offline",
                "calgary/1 stopped: budget",
                "skipped configurations (2): ottawa/1, victoria/1",
                "kitsilano/1 s1-3: collision",
            ],
            "harness marked the leg failed without route details",
        )
        old, new = ["kitsilano/1 s1-1"], ["kitsilano/1 s1-3"]
        forward = soak_summary.compare_summaries(full, partial)
        reverse = soak_summary.compare_summaries(partial, full)
        self.assertEqual(forward["routes"], {"soak-0": {"new": new, "fixed": old}})
        self.assertEqual(reverse["routes"], {"soak-0": {"new": old, "fixed": new}})

    def test_markdown_lists_each_change_and_limits_unchanged_claims_to_ids_and_totals(self):
        text = soak_summary.comparison_markdown(soak_summary.compare_summaries(LAST_WEEK, THIS_WEEK))
        for expected in (
            "### Since the previous soak",
            "- Legs now failing: soak-1.",
            "- Legs fixed: city dry parking.",
            "- New legs: new leg.",
            "- Legs no longer run: old leg.",
            "- soak-0: newly failing kitsilano/1 s1-7; fixed kitsilano/1 s1-3.",
            "- Failure reasons: not parked 1 → 0, red light 0 → 1, stuck 0 → 1, timeout 1 → 0.",
            "- Coverage: readable 4 → 3, missing 0 → 1.",
        ):
            self.assertIn(expected, text)
        first, *rest = LAST_WEEK["legs"]
        swapped = {**first, "failures": ["kitsilano/1 s1-2: collision", "kitsilano/1 s1-3: timeout"]}
        for current in (LAST_WEEK, {**LAST_WEEK, "legs": [swapped, *rest]}):
            same = soak_summary.comparison_markdown(soak_summary.compare_summaries(LAST_WEEK, current))
            self.assertIn("Nothing changed in the failing leg and route IDs or the aggregate counts.", same)
            self.assertNotIn("same reasons", same)

    def test_other_formats_are_refused(self):
        with self.assertRaisesRegex(ValueError, "previous summary is not jev-soak-summary/1"):
            soak_summary.compare_summaries({"legs": []}, THIS_WEEK)

    def test_compare_mode_reads_two_files(self):
        tmp = temp_dir(self)
        a, b, out = tmp / "a.json", tmp / "b.json", tmp / "comparison.json"
        a.write_text(json.dumps(LAST_WEEK), encoding="utf-8")
        b.write_text(json.dumps(THIS_WEEK), encoding="utf-8")
        run = run_summary("--compare", a, b)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertTrue(run.stdout.startswith("## City soak changes\n"))
        self.assertIn("Legs now failing: soak-1", run.stdout)
        run = run_summary("--compare", a, b, "--comparison-json", out)
        self.assertEqual(run.returncode, 0, run.stderr)
        saved = json.loads(out.read_text(encoding="utf-8"))
        self.assertEqual(saved, soak_summary.compare_summaries(LAST_WEEK, THIS_WEEK))
        run = run_summary(tmp, "--comparison-json", out)
        self.assertEqual(run.returncode, 2)
        self.assertIn("--comparison-json needs --compare", run.stderr)

        # A valid format tag over broken legs must still give a diagnostic.
        leg = THIS_WEEK["legs"][0]
        for bad, message in (
            ({}, "is not a jev-soak-summary/1 file"),
            (summary([None]), "leg 1 is not a leg record"),
            (summary([leg, leg]), "lists leg soak-0 twice"),
            (summary([{**leg, "failures": None}]), "leg 1 is not a leg record"),
            (summary([{**leg, "failures": [None]}]), "leg 1 is not a leg record"),
            (summary([{**leg, "failures": [" "]}]), "leg 1 is not a leg record"),
        ):
            with self.subTest(bad=bad):
                b.write_text(json.dumps(bad), encoding="utf-8")
                run = run_summary("--compare", a, b)
                self.assertEqual(run.returncode, 2, run.stderr)
                self.assertIn(message, run.stderr)
                self.assertNotIn("Traceback", run.stderr)

    def test_previous_compares_when_possible_and_always_keeps_the_current_report(self):
        tmp = temp_dir(self)
        root = tmp / "artifacts"
        root.mkdir()
        (root / "leg.txt").write_text("soak-1", encoding="utf-8")
        route = {"id": "s1-1", "pass": False, "failures": ["timeout"], "arrived": False}
        (root / "run.json").write_text(json.dumps({"results": [route]}), encoding="utf-8")
        workflow = tmp / "workflow.yml"
        workflow.write_text("jobs:\n  soak:\n    env:\n      LEG: soak-1\n", encoding="utf-8")
        passed = LAST_WEEK["legs"][1]
        for name, leg in (("ok", passed), ("absent", None), ("invalid", {**passed, "failures": [None]})):
            previous, out, saved = tmp / f"{name}.json", tmp / f"{name}.md", tmp / f"{name}-current.json"
            with self.subTest(previous=name), patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": str(out)}):
                if leg is not None:
                    previous.write_text(json.dumps(summary([leg])), encoding="utf-8")
                run = run_summary(root, "--workflow", workflow, "--previous", previous, "--json", saved)
                self.assertEqual(run.returncode, 0, run.stderr)
                text = out.read_text(encoding="utf-8")
                self.assertIn("| soak-1 | 1 | s1-1: timeout |", text)
                current = json.loads(saved.read_text(encoding="utf-8"))["legs"][0]
                self.assertEqual((current["leg"], current["failures"]), ("soak-1", ["s1-1: timeout"]))
                self.assertIn("::warning title=City soak::soak-1: s1-1: timeout", run.stdout)
                if name == "ok":
                    self.assertIn("### Since the previous soak", text)
                    self.assertIn("- Legs now failing: soak-1.", text)
                    self.assertIn("- soak-1: newly failing s1-1.", text)
                else:
                    self.assertIn("::warning title=City soak::could not compare with", run.stdout)
                    self.assertNotIn("### Since the previous soak", text)


if __name__ == "__main__":
    unittest.main()
