"""Snapshot validation, estimates and preflight with live client construction mocked."""

import json
import os
import unittest
from unittest.mock import patch

import helpers

from jev.client import JevResult
from scripts import verify_jev

QUESTIONS = {
    "motion": {"type": "choice", "instructions": "Pick", "criteria": {"drive": None, "stop": None}},
    "vector": {"type": "choice", "instructions": "Pick", "criteria": {"keep": None, "left": None}},
}


def run(*args):
    with patch.object(verify_jev, "JevClient", side_effect=AssertionError("no live client in these tests")):
        return helpers.run(verify_jev.main, "verify_jev.py", *args)


class VerifyToolTests(unittest.TestCase):
    def setUp(self):
        self.dir = helpers.temp_dir(self)

    def write(self, filename, **snap):
        path = self.dir / filename
        path.write_text(json.dumps({"name": path.stem, "state": {}, "questions": QUESTIONS, **snap}))
        return path

    def test_offline_json_lists_every_file_with_its_verdict_and_notes(self):
        self.write("a.json", expect={"motion": "stop", "vector_not_in": ["right"]})
        self.write("b.json", expect={"motion": "stopp"})
        (self.dir / "c.json").write_text("{")
        code, out, _ = run("--offline", "--json", str(self.dir))
        self.assertEqual(code, 1)
        report = json.loads(out)
        self.assertEqual((report["total"], report["invalid"]), (3, 2))
        records = {r["file"]: r for r in report["snapshots"]}
        self.assertTrue(records["a.json"]["valid"])
        self.assertEqual(records["a.json"]["notes"], ["vector_not_in names no asked option, so it can never fail"])
        self.assertIn("expected motion is not an asked option", records["b.json"]["error"])
        self.assertFalse(records["c.json"]["valid"])

    def test_json_needs_offline(self):
        self.assertEqual(run("--json", str(self.write("a.json")))[0], 2)

    def test_impossible_vector_expectations_stop_before_client_construction(self):
        for expect in (
            {"vector_in": ["keep", "unasked"], "vector_not_in": ["keep"]},
            {"vector_not_in": ["keep", "left"]},
        ):
            with self.subTest(expect=expect):
                code, out, _ = run(str(self.write("a.json", expect=expect)))
                self.assertEqual(code, 1)
                self.assertIn("vector_not_in excludes every allowed vector", out)

    def test_offline_text_prints_notes_under_valid_snapshots(self):
        self.write("a.json", expect={"vector_in": ["keep", "straight"]})
        first = self.write("b.json", name="a")
        code, out, _ = run("--offline", str(first), str(self.dir))
        self.assertEqual(code, 0)
        self.assertIn("    note: vector_in also names straight, which is not asked", out)
        self.assertIn("    note: name 'a' is also used by b.json", out)

    def test_overlong_instructions_are_noted_against_the_budget(self):
        long = {**QUESTIONS, "vector": {**QUESTIONS["vector"], "instructions": "w" * 4500}}
        self.write("a.json", questions=long)
        code, out, _ = run("--offline", str(self.dir))
        self.assertEqual(code, 0)
        self.assertIn("note: vector instructions are 4500 characters, over the 4000 budget", out)

    def test_a_state_near_the_size_limit_is_noted(self):
        self.write("a.json", state={"blob": "s" * 21000})
        code, out, _ = run("--offline", str(self.dir))
        self.assertEqual(code, 0)
        self.assertRegex(out, r"note: state is 210\d\d bytes, 8\d% of the 24576-byte limit")

    def test_list_says_what_each_snapshot_asks_and_expects(self):
        self.write("a.json", expect={"motion": "stop", "motion_min_p": 0.7, "vector_in": ["keep"]})
        code, out, _ = run("--list", str(self.dir))
        self.assertEqual(code, 0)
        self.assertIn("asks motion (2 options), vector (2 options); expects motion stop p>=0.70; vector in keep", out)
        self.write("b.json")
        self.assertIn("expects nothing", run("--list", str(self.dir / "b.json"))[1])

    def test_overlapping_arguments_count_price_and_verify_each_file_once(self):
        path = self.write("a.json", expect={"vector_in": ["keep", "left"], "vector_not_in": ["keep"]})
        args = (os.path.relpath(path), str(self.dir), str(path.resolve()))
        code, out, _ = run("--estimate", *args)
        self.assertEqual(code, 0)
        size = len(json.dumps({"state": {}, "questions": QUESTIONS}, ensure_ascii=False))
        self.assertIn("1 snapshot(s): about %d input tokens" % -(-size // 4), out)
        self.assertIn("no model was called", out)
        self.assertEqual(json.loads(run("--offline", "--json", *args)[1])["total"], 1)
        answers = {"motion": {"choice": "drive"}, "vector": {"choice": "left"}}
        with patch.object(verify_jev, "JevClient") as client:
            client.return_value.system_one.return_value = JevResult({}, {"answers": answers}, 1)
            code, out, _ = helpers.run(verify_jev.main, "verify_jev.py", *args)
        self.assertEqual(code, 0, out)
        self.assertIn("1 snapshot(s), 0 failure(s)", out)
        client.return_value.system_one.assert_called_once_with({}, QUESTIONS)

    def test_modes_are_exclusive(self):
        path = str(self.write("a.json"))
        for args in (("--offline", "--list"), ("--list", "--estimate"), ("--offline", "--estimate")):
            with self.subTest(args=args):
                self.assertEqual(run(*args, path)[0], 2)

    def test_the_committed_jev_cases_stay_valid_and_their_notes_are_listed(self):
        code, out, _ = run("--offline", "--json", str(verify_jev.FIXTURES_DIR))
        report = json.loads(out)
        self.assertEqual(code, 0)
        self.assertEqual(report["invalid"], 0)
        self.assertEqual(report["total"], len(list(verify_jev.FIXTURES_DIR.glob("*.json"))))


if __name__ == "__main__":
    unittest.main()
