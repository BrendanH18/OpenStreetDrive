import json
import unittest
from unittest.mock import patch

import helpers

from scripts.verify_jev import FIXTURES_DIR, check, main
from jev.decide import validate_request


class SnapshotVerificationTests(unittest.TestCase):
    def test_committed_cases_are_valid_requests(self):
        paths = list(FIXTURES_DIR.glob("*.json"))
        self.assertGreaterEqual(len(paths), 11)
        for path in paths:
            with self.subTest(case=path.name):
                snap = json.loads(path.read_text())
                validate_request(snap)
                self.assertEqual(
                    set(snap["questions"]["vector"]["criteria"]), {c["id"] for c in snap["state"]["candidates"]}
                )

    def test_offline_checks_expectations_without_a_live_client(self):
        fixture = FIXTURES_DIR / "mid_block_at.json"
        invalid = helpers.temp_dir(self) / "invalid.json"
        snap = json.loads(fixture.read_text())
        snap["expect"]["motion"] = "teleport"
        invalid.write_text(json.dumps(snap))
        with patch("scripts.verify_jev.JevClient", side_effect=AssertionError("live client")):
            for path, code in ((fixture, 0), (invalid, 1)):
                self.assertEqual(helpers.run(main, "verify_jev", "--offline", str(path))[0], code)

    def test_live_expectations_check_confidence_and_vector(self):
        expect = {"motion": "stop", "motion_min_p": 0.7, "vector_not_in": ["hard_brake"]}
        answers = {"motion": {"choice": "stop", "probabilities": {"stop": 0.5}}, "vector": {"choice": "hard_brake"}}
        self.assertCountEqual(
            check(expect, answers), ["motion p=0.50 below 0.70", "vector=hard_brake should not be in ['hard_brake']"]
        )
        answers["motion"]["probabilities"]["stop"] = 0.7
        answers["vector"]["choice"] = "keep_lane_stop"
        self.assertEqual(check(expect, answers), [])
        self.assertTrue(check({"motion_absent": True}, answers))
        # `motion_absent: false` asks for nothing, as the offline check reads it.
        self.assertEqual(check({"motion_absent": False}, {"motion": answers["motion"]}), [])

    def test_null_probabilities_fail_expectations_without_raising(self):
        from jev.client import chosen, ranked

        answer = {"choice": "stop", "probabilities": {"stop": None, "go": 0.25}}
        self.assertEqual(ranked(answer), [{"value": "go", "prob": 0.25}])
        self.assertEqual(chosen(answer), ("stop", 0.0))
        problems = check({"motion": "stop", "motion_min_p": 0.7}, {"motion": answer})
        self.assertEqual(problems, ["motion probability missing (wanted at least 0.70)"])
        problems = check({"motion": "go"}, {"motion": answer})
        self.assertEqual(problems, ["motion=stop (wanted go, p=0.25)"])
