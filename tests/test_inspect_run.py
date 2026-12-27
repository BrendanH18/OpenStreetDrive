import csv
import gzip
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest

import helpers
from scripts import inspect_run
from scripts.run_insights.comparison import validate_suite
from scripts.run_insights.outcomes import REPORTS


ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "scripts" / "inspect_run.py"
SAMPLE = ROOT / "data/runs/20261120-120000-rules.json"
PREVIOUS = ROOT / "data/runs/20261112-190015-rules.json"
OPEN_ARENA = ROOT / "data/results/2026-11-20/claude-haiku-open.json"


def browser_arena(*challenges, brain="rules", mode="lockstep", track="guarded"):
    plan = {"attempts": [[c, brain] for c in challenges], "mode": mode, "track": track}
    counters = dict.fromkeys(("collisions", "red_lights", "stop_signs", "failed_to_yield"), 0)
    row = {"brain": brain, "mode": mode, "pass": True, "failures": [], **counters}
    if track == "open":
        row["track"] = track
    return {"plan": plan, "results": [{**row, "challenge": c} for c in challenges]}


class InspectRunTests(unittest.TestCase):
    def setUp(self):
        self.root = helpers.temp_dir(self)

    def save(self, report, name="run"):
        path = self.root / f"{name}.json"
        path.write_text(json.dumps(report))
        return str(path)

    def check_exit(self, status, stderr, code, error):
        self.assertEqual(status, code, stderr)
        self.assertNotIn("Traceback", stderr)
        if error:
            self.assertIn(error, stderr)

    def cli(self, *args, code=0, error=None):
        status, output, stderr = helpers.run(inspect_run.main, *map(str, args))
        self.check_exit(status, stderr, code, error)
        return output

    def script(self, *args, code=0, error=None):
        result = subprocess.run([sys.executable, CLI, *args], capture_output=True)
        self.check_exit(result.returncode, result.stderr.decode(), code, error)
        return result.stdout.decode()  # Preserve embedded carriage returns in CSV cells.

    def test_inventory_and_saved_run(self):
        catalog = self.script("--list")
        names = [line.split()[0] for line in catalog.splitlines()]
        result = json.loads(self.script(SAMPLE))
        self.assertEqual(
            result["motion-progress"]["routes"], [{"id": "s1-1", "value": 100}, {"id": "s1-2", "value": 100}]
        )
        self.assertEqual(len(names), 100)
        self.assertEqual(list(result), names)
        self.assertEqual(result["suite-verdicts"]["counts"], {"passed": 2})

    def test_incomplete_measurements(self):
        rows = [{"arrived": False, "deadlocks": float("inf")}, {"arrived": False, "events": "missing"}]
        self.assertEqual(REPORTS["suite-final-events"][1](rows), {"measured_routes": 0, "counts": {}})
        self.assertEqual(REPORTS["suite-deadlock-outcomes"][1](rows), {"unknown": {"unknown": 2}})

    def test_compare_saved_runs(self):
        comparison = json.loads(self.script(PREVIOUS, "--compare", SAMPLE, "suite-verdicts"))
        self.assertEqual(comparison["routes"]["matched"], ["s1-1", "s1-2"])
        self.assertEqual(
            comparison["outcome_changes"],
            [
                {
                    "id": "s1-1",
                    "verdict": {"baseline": "failed", "comparison": "passed"},
                    "failures_added": [],
                    "failures_removed": ["failed to yield"],
                }
            ],
        )
        self.assertEqual(
            comparison["reports"],
            {
                "suite-verdicts": {
                    "baseline": {"measured_routes": 2, "counts": {"failed": 1, "passed": 1}},
                    "comparison": {"measured_routes": 2, "counts": {"passed": 2}},
                }
            },
        )

    def test_compare_partial_runs_and_unknown_measurements(self):
        tags = {"length_m": 500, "signals": 0, "stops": 0, "lefts": 0, "rights": 0}
        base_config = {"map": "kitsilano", "bbox": [1, 2, 3, 4], "pack": 6, "seed": 2, "count": 5}
        matched = {"id": "s2-1", "tags": tags, "pass": True}
        base_rows = [matched] + [{"id": f"s2-{n}", "tags": tags} for n in (2, 3, 4)]
        changed = {"id": "s2-3", "tags": {**tags, "signals": 2}}
        other_rows = [changed, {"id": "s2-4"}, {"id": "s2-5", "tags": tags}, {**matched, "ice_overspeed": 0}]
        other_config = {**base_config, "map": "browser-cache-key", "pack": "6", "track": "open"}
        base = self.save({"config": base_config, "results": base_rows}, "before")
        other = self.save({"config": other_config, "results": other_rows}, "after")
        comparison = json.loads(self.script(base, "safety-winter-surfaces", "--compare", other))
        self.assertEqual(
            comparison["routes"],
            {
                "matched": ["s2-1"],
                "baseline_only": ["s2-2"],
                "comparison_only": ["s2-5"],
                "missing_tags": ["s2-4"],
                "changed_tags": ["s2-3"],
            },
        )
        self.assertEqual(comparison["baseline"]["config"]["track"], "guarded")
        self.assertEqual(comparison["comparison"]["config"]["track"], "open")
        winter = comparison["reports"]["safety-winter-surfaces"]
        self.assertIsNone(winter["baseline"]["ice_overspeed"]["total"])
        self.assertEqual(winter["comparison"]["ice_overspeed"]["total"], 0)

    def test_compare_rejects_unverifiable_inputs(self):
        baseline = json.loads(SAMPLE.read_text())
        config, rows = baseline["config"], baseline["results"]
        cases = [
            ({**config, "bbox": [0, 1, 2, 3]}, rows, "same map"),
            ({**config, "count": 12}, rows, "same count"),
            ({**config, "pack": 5}, rows, "same pack"),
            ({**config, "seed": 2}, rows, "same seed"),
            ({**config, "hour": 7}, rows, "same route restriction"),
            ({**config, "heldout": True}, rows, "held-out"),
            (config, [*rows, rows[0]], "duplicate route ID"),
            (config, [{}], "requires a route ID"),
        ]
        for changed_config, changed_rows, expected in cases:
            with self.subTest(expected=expected):
                other = self.save({"config": changed_config, "results": changed_rows}, "other")
                self.script(SAMPLE, "--compare", other, code=2, error=expected)

    def test_compare_validates_route_config_types(self):
        config = {"bbox": [0, 1, 2, 3], "seed": 1, "count": 2, "pack": 6}
        with self.assertRaisesRegex(ValueError, "valid route restriction hour"):
            validate_suite(config, {**config, "features": "city", "hour": None})
        with self.assertRaisesRegex(ValueError, "same map"):
            validate_suite(config, {**config, "bbox": [False, True, 2, 3]})

    def test_selection_and_errors(self):
        self.assertEqual(list(json.loads(self.cli(SAMPLE, "suite-verdicts"))), ["suite-verdicts"])
        path = self.root / "run.json"
        for content in ("{", "[]", '{"results":[null]}', '{"results":[{"time_s":NaN}]}'):
            with self.subTest(content=content):
                path.write_text(content)
                self.assertEqual(self.cli(path, code=2), "")

    def test_heldout_markers_are_rejected_before_route_selection(self):
        ordinary = [{"id": "s1-1", "pass": True}, {"id": "s1-2", "pass": False}]
        report = {"config": {"seed": "1"}, "manifest": {"suite": {"config": {"seed": 1}}}, "results": ordinary}
        args = ("suite-verdicts", "--route", "s1-1")
        output = json.loads(self.cli(self.save(report), *args))
        self.assertEqual(output["suite-verdicts"]["counts"], {"passed": 1})
        for change in (
            {"config": {"heldout": True}, "results": []},
            {"config": {"seed": 101}, "results": []},
            {"config": {"seeds": [103]}, "results": []},
            {"results": [ordinary[0], {"id": "s102-1"}]},
            {"config": {"seed": "101"}},
            {"config": {"seed": 1, "seeds": ["102"]}},
            {"manifest": {"suite": {"config": {"seed": "0103"}}}},
            {"manifest": {"suite": {"config": {"heldout": True}}}},
            {"manifest": {"suite": {"ids": ["s1-1", "s102-1"]}}},
            {"results": [ordinary[0], {**ordinary[1], "heldout": True}]},
        ):
            with self.subTest(change=change):
                path = self.save({**report, **change})
                self.assertEqual(self.cli(path, *args, code=2, error="held-out suites"), "")

    def test_suite_diagnostics(self):
        rows = [
            {
                "id": "A",
                "pass": False,
                "arrived": True,
                "failures": ["a", "b", "b"],
                "tags": {"signals": 2, "stops": 0, "lefts": 1, "rights": 0, "length_m": 500},
                "events": [{"type": "reroute", "t": 8}],
                "parked": False,
                "deadlocks": 0,
                "safety_brakes": 2,
            },
            {"id": "B", "pass": True, "failures": []},
            {"id": "B", "pass": True, "failures": ["c"]},
            {
                "id": "C",
                "pass": False,
                "arrived": False,
                "failures": ["a"],
                "events": [{"type": "safety"}] * 50,
                "simulation_error": "example",
            },
        ]
        outputs = {k.removeprefix("suite-"): f(rows) for k, (_, f) in REPORTS.items()}
        expected = {
            "verdicts": {"measured_routes": 4, "counts": {"failed": 2, "passed": 2}},
            "arrival-verdicts": {"arrived": {"failed": 1}, "unknown": {"passed": 2}, "unfinished": {"failed": 1}},
            "failure-reasons": {"measured_routes": 4, "counts": {"a": 2, "b": 1, "c": 1}},
            "failure-pairs": {"measured_routes": 4, "pairs": [{"reasons": ("a", "b"), "routes": 1}]},
            "sole-failures": {"measured_routes": 4, "counts": {"a": 1}},
            "failure-burden": {"measured_routes": 4, "counts": {"0": 1, "1": 2, "2": 1}},
            "verdict-conflicts": ["B"],
            "simulation-errors": {"measured_routes": 4, "counts": {"example": 1}},
            "parking-outcomes": {"measured_routes": 1, "counts": {"did not park": 1}},
            "length-outcomes": {"500 to under 1000 m": {"failed": 1}, "unknown": {"passed": 2, "failed": 1}},
            "control-outcomes": {"signals only": {"failed": 1}, "unknown": {"passed": 2, "failed": 1}},
            "turn-outcomes": {"mostly left": {"failed": 1}, "unknown": {"passed": 2, "failed": 1}},
            "event-mix": {"measured_routes": 2, "counts": {"reroute": 1, "safety": 50}},
            "final-events": {"measured_routes": 0, "counts": {}},
            "first-reroute": [{"id": "A", "time_s": 8}],
            "reroute-outcomes": {
                "reroute observed": {"failed": 1},
                "unknown (retention limit)": {"failed": 1},
                "unknown": {"passed": 2},
            },
            "event-cap": ["C"],
            "pass-streak": ["B", "B"],
            "duplicate-ids": {"B": 2},
            "missing-tags": {
                "measured_routes": 4,
                "counts": dict.fromkeys(["signals", "stops", "lefts", "rights", "length_m"], 3),
            },
            "failed-distance": {"planned_m": 500, "measured_routes": 1},
            "failed-arrivals": [{"id": "A", "failures": ["a", "b"]}],
            "unfinished-reasons": {"measured_routes": 1, "counts": {"a": 1}},
            "deadlock-outcomes": {"none": {"failed": 1}, "unknown": {"passed": 2, "failed": 1}},
            "safety-brake-outcomes": {"observed": {"failed": 1}, "unknown": {"passed": 2, "failed": 1}},
        }
        self.assertEqual(outputs, expected)

    def test_gzip_and_arena_loading_and_comparison(self):
        gz_path = self.root / "sample.json.gz"
        gz_path.write_bytes(gzip.compress(SAMPLE.read_bytes()))
        result = json.loads(self.script(gz_path, "suite-verdicts"))
        self.assertEqual(result["suite-verdicts"]["counts"], {"passed": 2})

        heldout_gz = self.root / "heldout.json.gz"
        heldout_gz.write_bytes(gzip.compress(b'{"config":{"seed":101},"results":[]}'))
        self.script(heldout_gz, code=2, error="held-out")

        arena_a = self.root / "arena_a.json.gz"
        a_data = {
            "summary": {"brain": "rules", "set": "challenges", "track": "guarded", "drives": 2},
            "results": [
                {"challenge": "door-zone", "map": "kitsilano", "pass": True, "arrived": True, "time_s": 50},
                {"challenge": "fog-junction", "map": "victoria", "pass": False, "arrived": False, "collisions": 1},
            ],
        }
        b_data = {
            "summary": {"brain": "jev", "set": "challenges", "track": "open", "drives": 2},
            "results": [
                {"challenge": "door-zone", "map": "kitsilano", "pass": True, "arrived": True, "time_s": 40},
                {"challenge": "fog-junction", "map": "victoria", "pass": True, "arrived": True, "collisions": 0},
            ],
        }
        arena_a.write_bytes(gzip.compress(json.dumps(a_data).encode("utf-8")))
        arena_b = self.save(b_data, "arena_b")
        cmp_out = json.loads(self.script(arena_a, "--compare", arena_b, "scores-ranked", "paired-score-by-arrival"))
        self.assertEqual(cmp_out["routes"]["matched"], ["door-zone", "fog-junction"])
        self.assertEqual(
            cmp_out["condition_differences"],
            {
                "track": {"baseline": "guarded", "comparison": "open"},
                "driver": {"baseline": "rules", "comparison": "jev"},
            },
        )
        self.assertEqual(cmp_out["reports"]["scores-ranked"]["baseline"]["routes"][0]["id"], "door-zone")

        a_data["results"][0]["seed"] = 1
        b_data["results"][0]["seed"] = 2
        arena_a.write_bytes(gzip.compress(json.dumps(a_data).encode("utf-8")))
        self.save(b_data, "arena_b")
        changed = json.loads(self.script(arena_a, "--compare", arena_b, "scores-ranked"))
        self.assertEqual(changed["routes"]["matched"], ["fog-junction"])
        self.assertEqual(changed["routes"]["changed_tags"], ["door-zone"])

        # Existing committed arena file normalizes challenge -> id.
        open_ranked = json.loads(self.script(OPEN_ARENA, "scores-ranked", "--top", "3"))
        self.assertEqual(len(open_ranked["scores-ranked"]["routes"]), 3)
        self.assertTrue(all(r["id"] for r in open_ranked["scores-ranked"]["routes"]))

    def test_browser_arena_regression_gate_distinguishes_interrupted_and_complete_prefixes(self):
        single, pair = browser_arena("a"), browser_arena("a", "b")
        pair["results"][1]["stopped"] = True
        mismatch = "results disagree with planned attempts"
        for report, reason in (
            ({**single, "status": "complete"}, None),
            ({**single, "status": "stopped"}, "stopped"),
            ({**single, "status": "error"}, "error"),
            ({**single, "status": "running"}, "running"),
            ({**single, "plan": pair["plan"]}, "missing planned attempts"),
            ({**browser_arena("a", "c"), "plan": pair["plan"]}, mismatch),
            ({**browser_arena("b", "a"), "plan": pair["plan"]}, None),
            ({**browser_arena("a", brain="cautious"), "plan": single["plan"]}, mismatch),
            ({**single, "plan": {"attempts": [["a", "rules"], ["a", "rules"]]}}, "invalid attempt plan"),
            (pair, "interrupted drive"),
        ):
            with self.subTest(reason=reason):
                args = (self.save(report, "before"), "--compare", self.save(report), "suite-verdicts", "--route", "a")
                output = json.loads(self.cli(*args, "--fail-on-regression", code=3 if reason else 0, error=reason))
                self.assertEqual(output["routes"]["matched"], ["a"])
                coverage = output["regression"]["coverage"]
                self.assertEqual(coverage["incomplete"], bool(reason))
                self.assertEqual(coverage["stopped"], {"baseline": reason, "comparison": reason} if reason else {})

    def test_formats_summary_filters_and_list_modes(self):
        for flag, count in (("--list-scores", 12), ("--list-analytics", 20), ("--list-paired-metrics", 170)):
            self.assertEqual(len(self.cli(flag).splitlines()), count, flag)
        filtered = self.cli("--list-scores", "--filter", "verdict").splitlines()
        self.assertEqual([line.split()[0] for line in filtered], ["scores-by-verdict"])
        self.assertEqual(self.cli("--list", "--filter", "no-such-report"), "")

        self.assertIn("scores-summary", json.loads(self.cli(SAMPLE, "--scores")))
        analytics = json.loads(self.cli(SAMPLE, "--analytics"))
        for name in ("safety-overview", "safety-exposure", "median-call-latency-summary"):
            self.assertIn(name, analytics)
        shape = json.loads(self.cli(SAMPLE, "token-demand", "token-demand-summary"))
        self.assertIsInstance(shape["token-demand"], list)
        self.assertEqual(shape["token-demand-summary"]["routes"], shape["token-demand"])
        paired = json.loads(self.cli(PREVIOUS, "--compare", SAMPLE, "--paired-metrics"))["reports"]
        self.assertIn("paired-score-by-length", paired)
        self.assertIn("paired-avg-kmh-by-length", paired)

        summary = json.loads(self.cli(SAMPLE, "--summary"))
        self.assertEqual(summary["verdicts"]["passed"], 2)
        for name in ("scores", "motion_peaks", "decisions"):
            self.assertIn(name, summary)
        table = self.cli(SAMPLE, "--summary", "--format", "table")
        self.assertIn("verdicts", table)
        self.assertIn("scores", table)
        markdown = self.cli(SAMPLE, "scores-ranked", "--format", "markdown")
        self.assertIn("## scores-ranked", markdown)
        self.assertIn("| --- |", markdown)
        text = self.cli(SAMPLE, "scores-ranked", "suite-verdicts", "--format", "csv")
        records = list(csv.DictReader(io.StringIO(text)))
        self.assertGreaterEqual(len(records), 3)
        self.assertEqual(records[0]["section"], "scores-ranked")
        empty = self.cli(SAMPLE, "suite-verdicts", "scores-ranked", "--format", "table", "--route", "missing")
        self.assertIn("scores-ranked: summary", empty)
        comparison = self.cli(PREVIOUS, "--compare", SAMPLE, "--summary", "--format", "markdown")
        self.assertIn("## baseline: motion_peaks", comparison)
        self.assertIn("## comparison: decisions", comparison)

        top = json.loads(self.cli(SAMPLE, "motion-duration", "--top", "1"))
        self.assertEqual(len(top["motion-duration"]["routes"]), 1)
        route = json.loads(self.cli(SAMPLE, "suite-verdicts", "--route", "s1-2"))
        self.assertEqual(route["suite-verdicts"]["measured_routes"], 1)
        for flags in (("--only-failures",), ("--cohort", "verdict=failed")):
            filtered = json.loads(self.cli(PREVIOUS, "suite-verdicts", *flags))
            self.assertEqual(filtered["suite-verdicts"]["counts"], {"failed": 1}, flags)

    def test_fail_on_regression_and_condition_differences(self):
        for before, after, code in ((PREVIOUS, SAMPLE, 0), (SAMPLE, PREVIOUS, 2)):
            with self.subTest(before=before):
                args = (before, "--compare", after, "suite-verdicts", "--fail-on-regression")
                payload = json.loads(self.script(*args, code=code))
                self.assertIn("condition_differences", payload)
                self.assertEqual(payload["routes"]["matched"], ["s1-1", "s1-2"])
                self.assertEqual(payload["regression"]["regressed"], code == 2)
        self.cli(SAMPLE, "--fail-on-regression", code=2, error="--fail-on-regression requires --compare")

    def test_regression_gate_counts_and_coverage(self):
        tags = {"length_m": 500, "signals": 0, "stops": 0, "lefts": 0, "rights": 0}
        cfg = {"map": "kitsilano", "bbox": [1, 2, 3, 4], "pack": 6, "seed": 1, "count": 1}
        row = {
            "id": "s1-1",
            "tags": tags,
            "pass": False,
            "collisions": 0,
            "red_lights": 1,
            "stop_signs": 3,
            "failed_to_yield": 0,
            "failures": [],
        }
        before = self.save({"config": cfg, "results": [row]}, "before")

        def gate(changes, code, mode="suite-verdicts", **settings):
            after = self.save({"config": {**cfg, **settings}, "results": [{**row, **changes}]})
            return json.loads(self.cli(before, "--compare", after, mode, "--fail-on-regression", code=code))

        # Fewer violations overall can still mean more red lights.
        worse = gate({"red_lights": 2, "stop_signs": 1}, 2, weather="snow", npcs=50)
        self.assertEqual(worse["regression"]["deltas"]["violations"], -1)
        self.assertEqual(
            worse["regression"]["increased_violations"], [{"id": "s1-1", "field": "red_lights", "increase": 1}]
        )
        self.assertEqual(
            worse["condition_differences"],
            {"weather": {"baseline": "dry", "comparison": "snow"}, "npcs": {"baseline": None, "comparison": 50}},
        )
        gate({"off_road_s": 3, "bus_lane_driving": 20}, 0)

        for mode in ("--summary", "suite-verdicts"):
            coverage = gate({"id": "s1-2"}, 3, mode)["regression"]["coverage"]
            self.assertEqual(coverage["baseline_only"], ["s1-1"])
            self.assertEqual(coverage["comparison_only"], ["s1-2"])
            unmeasured = gate({"collisions": None}, 3, mode)["regression"]["coverage"]
            self.assertEqual(unmeasured["collision_count_pairs"], 0)

        stop = "stopped before s1-2: $0.10 of the budget left"
        partial = {"config": {**cfg, "count": 2}, "results": [row], "stopped": stop}
        args = (self.save(partial, "before"), "--compare", self.save(partial), "suite-verdicts", "--fail-on-regression")
        payload = json.loads(self.cli(*args, code=3, error=stop))
        self.assertEqual(payload["routes"]["matched"], ["s1-1"])
        coverage = payload["regression"]["coverage"]
        self.assertTrue(coverage["incomplete"])
        self.assertEqual(coverage["stopped"], {"baseline": stop, "comparison": stop})

    def test_regression_gate_checks_summary_stops_alongside_config(self):
        run = json.loads(SAMPLE.read_text())
        run["summary"]["stopped"] = "budget exhausted"
        stopped = self.save(run)
        for before, after, side in ((stopped, SAMPLE, "baseline"), (SAMPLE, stopped, "comparison")):
            with self.subTest(side=side):
                args = (before, "--compare", after, "--summary", "--fail-on-regression")
                output = json.loads(self.script(*args, code=3, error=f"{side} report stopped early: budget exhausted"))
                self.assertEqual(output["regression"]["coverage"]["stopped"], {side: "budget exhausted"})

    def test_csv_preserves_formula_like_route_id_as_text(self):
        run = json.loads(SAMPLE.read_text())
        run["results"][0]["id"] = " =1+1"
        run["results"][1]["id"] = "line one\rline two"
        output = self.script(self.save(run), "scores-ranked", "--format", "csv")
        route_ids = [row["id"] for row in csv.DictReader(io.StringIO(output, newline="")) if row["id"]]
        self.assertCountEqual(route_ids, ["' =1+1", "line one\rline two"])

    def test_safety_top_limits_route_details_without_changing_counts(self):
        rows = [
            {"id": "most-affected", "red_lights": 2, "off_road_s": 2, "distance_m": 500},
            {"id": "also-affected", "red_lights": 1, "off_road_s": 1, "distance_m": 500},
        ]
        args = ("safety-signals", "safety-overview", "safety-exposure", "--top", "1")
        path = self.save({"results": rows})
        output = json.loads(self.cli(path, *args))
        records = list(csv.DictReader(io.StringIO(self.cli(path, *args, "--format", "csv"))))
        for report in ("safety-overview", "safety-exposure"):
            incidents = output[report]["off_road_incidents"]
            self.assertEqual(incidents["triggered_routes"], 2)
            self.assertEqual([r["id"] for r in incidents["affected_routes"]], ["most-affected"])
            affected = [r["id"] for r in records if r["section"] == f"{report}: off-road incidents"]
            self.assertEqual(affected, ["most-affected"])
        signals = [r["id"] for r in records if r["section"] == "safety-signals: affected routes"]
        self.assertEqual(signals, ["most-affected"])
        aggregate = next(r for r in records if r["section"] == "safety-signals" and r["field"] == "red_lights")
        self.assertEqual(aggregate["affected_routes"], "2")
        sections = {r["section"] for r in records}
        self.assertIn("safety-exposure: ranked hazards", sections)
        self.assertIn("safety-exposure: families", sections)
        clean = self.save({"results": [{**row, "off_road_s": 0} for row in rows]})
        self.assertNotIn("off-road incidents", self.cli(clean, *args, "--format", "csv"))

    def test_reports_handle_finite_measurements_at_numeric_limits(self):
        rows = [
            {
                "id": "a",
                "time_s": 10**308,
                "distance_m": 5e-324,
                "red_lights": 1,
                "latency_p50_ms": 1e-308,
                "latency_p95_ms": 1e308,
            },
            {"id": "b", "time_s": 10**308, "distance_m": 5e-324, "red_lights": 0},
        ]
        reports = ("motion-duration", "scores-ranked", "safety-overview", "latency-tail-inflation")
        output = json.loads(self.script(self.save({"results": rows}), *reports))
        self.assertEqual(output["motion-duration"]["summary"]["mean"], 1e308)
        self.assertEqual(output["latency-tail-inflation"], [])
        self.assertIsNone(output["safety-overview"]["hazards"]["red_lights"]["per_km"])

    def test_regression_gate_uses_audit_labels_when_arena_counters_are_missing(self):
        row = {"challenge": "quiet-crossing", "pass": False, "failures": ["timeout"], "collisions": 0}
        summary = {"brain": "rules", "set": "all"}
        new_failure = "left a pedestrian crossover before the far curb"
        changed = {**row, "failures": ["timeout", new_failure]}
        before = self.save({"summary": summary, "results": [row]}, "before")
        after = self.save({"summary": summary, "results": [changed]}, "after")
        args = (before, "--compare", after, "--fail-on-regression", "--summary")
        regression = json.loads(self.script(*args, code=2, error="coverage is incomplete"))["regression"]
        self.assertTrue(regression["regressed"])
        self.assertEqual(regression["new_audit_failures"], [{"id": "quiet-crossing", "failures": [new_failure]}])
        self.assertEqual(regression["deltas"], {"passed": 0, "collisions": 0, "violations": None})
        self.assertEqual(regression["coverage"]["failure_label_pairs"], 1)
        self.assertEqual(regression["coverage"]["comparable_traffic_counters"], 0)
        self.assertTrue(regression["coverage"]["incomplete"])

    def test_forensic_report_catalog_and_exports(self):
        rows = [
            {
                "id": "a",
                "map": "kitsilano",
                "pass": False,
                "failures": ["timeout", "timeout", "collision"],
                "time_s": 12,
                "events": [
                    {"type": "safety", "t": 4, "detail": "held"},
                    {"type": "reroute", "t": 3},
                    {"type": "warning"},
                    {"type": "invalid", "t": True},
                    {"type": "negative", "t": -1},
                ],
            },
            {"id": "b", "pass": True, "failures": ["ghost"], "events": []},
            {"id": "c", "pass": False, "events": [{"t": 0}]},
        ]
        path = self.save({"results": rows})
        reports = ["event-timeline", "event-time-issues", "failure-examples"]
        result = json.loads(self.script(path, *reports))
        self.assertEqual(
            [(x["id"], x["event_index"], x["time_s"]) for x in result["event-timeline"]],
            [("a", 0, 4), ("a", 1, 3), ("a", 2, None), ("a", 3, True), ("a", 4, -1)],
        )
        self.assertEqual(result["event-timeline"][0]["event"]["detail"], "held")
        self.assertEqual(
            [x["error"] for x in result["event-time-issues"]],
            ["time moved backwards", "invalid time", "invalid time", "invalid time"],
        )
        self.assertEqual(
            result["failure-examples"],
            [
                {"reason": why, "routes": 1, "drives": [{"id": "a", "map": "kitsilano", "time_s": 12}]}
                for why in ("collision", "timeout")
            ],
        )
        table = self.script(path, "suite-failure-reasons", "--format", "table")
        self.assertIn("suite-failure-reasons: coverage", table)
        self.assertIn("measured_routes", table)
        listed = self.script("--list-diagnostics", "--filter", "timestamp")
        self.assertEqual(
            [line.split()[0] for line in listed.splitlines()], ["event-time-issues", "evidence-events-after-end"]
        )

    def test_targeted_filters_keep_comparable_drives_and_validate_full_input(self):
        rows = [
            {"challenge": "a", "map": "kitsilano", "pass": False, "failures": ["timeout"]},
            {"challenge": "b", "map": "ottawa", "pass": False, "failures": ["collision"]},
            {"challenge": "c", "map": "victoria", "pass": True, "failures": []},
        ]
        modified = [
            {**rows[0], "pass": True, "failures": []},
            rows[1],
            {**rows[2], "pass": False, "failures": ["timeout"]},
        ]
        before = self.root / "before.json"
        after = self.root / "after.json.gz"
        before.write_text(json.dumps({"results": rows}), encoding="utf-8-sig")
        after.write_bytes(gzip.compress(json.dumps({"results": modified}).encode("utf-8-sig")))
        args = (before, "suite-verdicts")
        selected = json.loads(self.script(*args, "--failure-reason", "collision", "--failure-reason", "timeout"))
        self.assertEqual(selected["suite-verdicts"]["counts"], {"failed": 2})
        selected = json.loads(self.script(*args, "--drive-map", "victoria", "--drive-map", "ottawa"))
        self.assertEqual(selected["suite-verdicts"]["counts"], {"failed": 1, "passed": 1})
        selected = json.loads(self.script(*args, "--compare", after, "--failure-reason", "timeout"))
        self.assertEqual(selected["routes"]["matched"], ["a", "c"])
        selected = json.loads(self.script(*args, "--compare", after, "--drive-map", "kitsilano"))
        self.assertEqual(selected["routes"]["matched"], ["a"])
        after.write_bytes(gzip.compress(json.dumps({"results": [*modified, modified[1]]}).encode()))
        self.script(*args, "--compare", after, "--route", "a", code=2, error="duplicate route ID 'b'")

    def test_regression_gate_preserves_offsets_and_identifies_changed_arena_conditions(self):
        rows = [
            {"challenge": "a", "pass": True, "failures": [], "collisions": 1},
            {"challenge": "b", "pass": False, "failures": ["timeout"], "collisions": 0},
        ]
        changed = [
            {**rows[0], "pass": False, "failures": ["timeout"], "collisions": 0},
            {**rows[1], "pass": True, "failures": [], "collisions": 1},
        ]
        before = self.save({"results": rows}, "before")
        after = self.save({"results": changed}, "after")
        args = (before, "--compare", after, "--summary", "--fail-on-regression")
        payload = json.loads(self.script(*args, code=2))["regression"]
        self.assertEqual(payload["deltas"]["passed"], 0)
        self.assertEqual(payload["deltas"]["collisions"], 0)
        self.assertEqual(payload["lost_passes"], ["a"])
        self.assertEqual(payload["increased_collisions"], [{"id": "b", "increase": 1}])
        table = self.script(*args, "--format", "table", code=2)
        self.assertIn("lost passes", table)
        self.assertIn("increased collision counts", table)
        for field, first, second in (("weather", "dry", "snow"), ("time", 8, 12), ("car", "a", "b")):
            with self.subTest(field=field):
                self.save({"results": [{**rows[0], field: first}]}, "before")
                self.save({"results": [{**rows[0], field: second}]}, "after")
                output = json.loads(self.script(*args, code=3))
                self.assertEqual(output["routes"]["changed_tags"], ["a"])
                self.script(*args, "--same-conditions", code=2, error=f"recorded drive conditions differ: a ({field})")

    def test_misplaced_flags_have_actionable_errors(self):
        for args, message in [
            ([SAMPLE, "--filter", "text"], "--filter requires"),
            ([SAMPLE, "--cohort", "signals="], "invalid --cohort"),
            ([SAMPLE, "--list"], "does not take saved runs"),
        ]:
            with self.subTest(args=args):
                self.script(*args, code=2, error=message)

    def test_display_exports_keep_multiline_cells_in_one_row(self):
        identifier = "a|b\r\n<b>c</b>"
        path = self.save({"results": [{"id": identifier, "time_s": 13}]})
        args = (path, "motion-duration", "--format")
        markdown = self.script(*args, "markdown")
        self.assertIn(r"a\|b<br>&lt;b&gt;c&lt;/b&gt;", markdown)
        table = self.script(*args, "table")
        self.assertIn(r"a|b\r\n<b>c</b>", table)

    def test_same_conditions_allows_driver_changes_but_checks_simulation_conditions(self):
        config = {"map": "kitsilano", "pack": 6, "seed": 1, "count": 1, "without": ["vans", "geese"]}
        row = {"id": "a", "pass": True, "tags": {"length_m": 10, "signals": 0, "stops": 0, "lefts": 0, "rights": 0}}
        before = self.save({"config": {**config, "brain": "rules"}, "results": [row]}, "before")
        other = {**config, "brain": "cautious", "without": ["geese", "vans", "geese"]}
        after = self.save({"config": other, "results": [row]}, "after")
        args = (before, "--compare", after, "suite-verdicts")
        output = json.loads(self.script(*args, "--same-conditions"))
        self.assertEqual(set(output["condition_differences"]), {"driver"})
        changed = {**other, "weather": "snow", "cover": 2, "mode": "live"}
        self.save({"config": changed, "results": [row]}, "after")
        output = json.loads(self.script(*args))
        self.assertEqual(set(output["condition_differences"]), {"driver", "weather", "cover", "mode"})
        self.script(
            *args, "--same-conditions", code=2, error="recorded driving conditions differ: weather, cover, mode"
        )
