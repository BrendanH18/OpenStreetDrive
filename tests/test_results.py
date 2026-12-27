"""data/results.json and the README's results table must match the committed records (ROADMAP 2.7)."""

import gzip
import hashlib
import json
import subprocess
import tempfile
import unittest
import zlib
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from helpers import ROOT, temp_dir
from jev.config import PRESET_BBOXES
from scripts import build_results


class ResultsTest(unittest.TestCase):
    def test_validate_all_returns_machine_readable_diagnostics(self):
        for errors, status in [([], 0), (["first.json: invalid shape", "é.json: missing tape"], 1)]:
            with self.subTest(errors=errors):
                stdout = StringIO()
                with patch.object(build_results, "validate_all", return_value=errors), redirect_stdout(stdout):
                    self.assertEqual(build_results.main(["--validate-all", "--json"]), status)
                self.assertEqual(json.loads(stdout.getvalue()), {"valid": not errors, "errors": errors})

    def test_generation_rejects_ambiguous_markers_and_leaves_files_intact(self):
        start, end = build_results.START, build_results.END
        with tempfile.TemporaryDirectory() as tmp:
            readme = Path(tmp) / "README.md"
            output = Path(tmp) / "results.json"
            output.write_text("previous result")
            for text, diagnostic in [
                ("no delimiters", "has no"),
                (f"{start}\nold\n{end}\n{start}\nother\n{end}", "exactly one pair"),
                (f"{start}\nold\n{end}\n{end}", "exactly one pair"),
            ]:
                with self.subTest(text=text):
                    readme.write_text(text)
                    err = StringIO()
                    with (
                        patch.object(build_results, "README", readme),
                        patch.object(build_results, "OUTPUT", output),
                        patch.object(build_results, "build", return_value={"rows": []}),
                        patch.object(build_results, "readme_block", return_value="new results"),
                        redirect_stderr(err),
                    ):
                        self.assertEqual(build_results.main([]), 1)
                    self.assertIn(diagnostic, err.getvalue())
                    self.assertEqual(readme.read_text(), text)
                    self.assertEqual(output.read_text(), "previous result")

    def test_benchmark_validation_keeps_stopped_runs_and_refuses_duplicate_verdicts(self):
        run = {
            "name": "example",
            "saved_at": "2026-11-22T00:00:00Z",
            "config": {"brain": "rules", "map": "kitsilano"},
            "summary": {},
        }
        row = {"id": "r1", "pass": False}
        build_results._check_run_shape({**run, "results": [], "stopped": "budget"})
        build_results._check_run_shape({**run, "results": [row]})
        with self.assertRaisesRegex(ValueError, "repeats route ID 'r1'"):
            build_results._check_run_shape({**run, "results": [row, {**row, "pass": True}]})
        with self.assertRaisesRegex(ValueError, "route ID and boolean verdict"):
            build_results._check_run_shape({**run, "results": [{**row, "pass": 1}]})
        with self.assertRaisesRegex(ValueError, "drives or a stop reason"):
            build_results._check_run_shape({**run, "results": []})

    def test_legacy_run_validation_matches_generation(self):
        row = {"id": "r1", "pass": True, "decisions": 1}
        run = {
            "name": "20261119-000000-rules",
            "saved_at": "2026-11-19T00:00:00Z",
            "config": {"brain": "rules", "map": "kitsilano", "count": 1, "seed": 1},
            "summary": {},
            "results": [row],
        }
        root = temp_dir(self)
        path = root / f"{run['name']}.json"
        with (
            patch.multiple(build_results, RESULTS=root, SUBMISSIONS=root, RECORDINGS=root),
            patch.object(build_results, "committed_runs", return_value=[path]),
        ):
            path.write_text(json.dumps(run))
            [published] = build_results.run_rows({})
            self.assertEqual((published["preset"], published["weather"]), ("bare", "dry"))
            self.assertEqual(build_results.validate_all(), [])
            for field, value in (("features", []), ("weather", {}), ("weather", "hail")):
                with self.subTest(field=field, value=value), patch.dict(run["config"], {field: value}):
                    path.write_text(json.dumps(run))
                    with self.assertRaisesRegex(ValueError, f"{path.name}.*config {field}") as error:
                        build_results.run_rows({})
                    self.assertEqual(build_results.validate_all(), [str(error.exception)])
            path.write_text(json.dumps(dict(run, results=[row, dict(row)])))
            with self.assertRaisesRegex(ValueError, "repeats route ID 'r1'"):
                build_results.run_rows({})

    def test_published_drive_keeps_measured_flagged_choices(self):
        result = {"challenge": "flagger", "map": "kitsilano", "pass": True, "time_s": 36}
        self.assertNotIn("flagged_choices", build_results.published_drive(result))
        for count in (0, 3):
            self.assertEqual(
                build_results.published_drive({**result, "flagged_choices": count})["flagged_choices"], count
            )

    @classmethod
    def setUpClass(cls):
        cls.data = build_results.build()

    def test_committed_results_are_up_to_date(self):
        self.assertEqual(
            build_results.main(["--check"]),
            0,
            "data/results.json or README.md is stale: run uv run scripts/build_results.py",
        )

    def test_submission_pilot_escapes_markdown_in_readme(self):
        data = build_results.build()
        malicious = "`[link](https://example.com)|<b>\n# heading"
        driver = "submission:outside:llm:model"
        data["drivers"][driver] = {"label": "llm:model", "model": malicious, "submitter": "outside"}
        rows = [r for r in data["rows"] if r["suite_version"] == "legacy"]
        rows.append({"driver": driver, "suite": "pilot", "passed": 1, "total": 1, "label": "right-on-red"})
        readme = build_results.readme_cohort(data, rows)
        self.assertIn("llm:model (submitted by @outside)", readme)
        self.assertIn("&#96;&#91;link&#93;&#40;https://example.com&#41;&#124;&#60;b&#62; &#35; heading", readme)
        self.assertNotIn(malicious, readme)

    def test_recording_facts_keep_all_but_the_drives(self):
        path = min(build_results.RECORDINGS.glob("jev-arena-*.json.gz"))
        full, facts = build_results.read_recording(path), build_results.recording_facts(path)
        self.assertEqual(facts["answered"], build_results.answered_by(full))
        del full["drives"]
        self.assertEqual({k: v for k, v in facts.items() if k != "answered"}, full)
        self.assertIs(build_results.recording_facts(path), facts)

    def test_score_inputs_require_saved_measurements(self):
        tape = build_results.read_recording(min(build_results.RECORDINGS.glob("jev-arena-*.json.gz")))
        result = next(iter(tape["results"].values()))
        inputs = build_results.published_drive(result)["score_inputs"]
        fields = (
            "arrived",
            "progress",
            "distance_m",
            "rms_jerk",
            "hard_brakes",
            "max_lat_accel",
            "collisions",
            "safety_brakes",
            "min_ttc_s",
            "min_headway_s",
        )
        self.assertEqual(inputs, {key: result[key] for key in fields})
        tagged = build_results.published_drive(dict(result, tags={"length_m": 1000, "lefts": 2}))
        self.assertEqual(tagged["score_inputs"]["tags"], {"length_m": 1000})
        for key in (*fields, "time_s"):
            with self.subTest(key=key):
                partial = result.copy()
                del partial[key]
                self.assertNotIn("score_inputs", build_results.published_drive(partial))
        clear_road = dict(result, min_ttc_s=None, min_headway_s=None)
        self.assertIn("score_inputs", build_results.published_drive(clear_road))
        invalid = build_results.published_drive(dict(result, time_s=float("inf"), hard_brakes=float("nan")))
        self.assertIsNone(invalid["time_s"])
        self.assertNotIn("hard_brakes", invalid["incident_counts"])
        self.assertNotIn("score_inputs", invalid)
        with self.assertRaises(ValueError):
            build_results.render({"driving_s": float("inf")})

    def test_driven_corridor_measurements_belong_to_the_exact_recorded_result(self):
        tape = build_results.recording_facts(min(build_results.RECORDINGS.glob("jev-arena-*.json.gz")))
        result = next(iter(tape["results"].values()))
        original = build_results.published_drive(result)
        inputs = dict(original["score_inputs"], method="driven-corridor-v1", time_s=result["time_s"], min_ttc_s=None)
        comparison = {"result_sha": result["result_sha"], "score_inputs": inputs}
        drive = build_results.published_drive(result, comparison=comparison)
        self.assertEqual(drive["score_inputs"], original["score_inputs"])
        self.assertEqual(drive["comparison_score_inputs"], inputs)
        self.assertNotIn("comparison_score_inputs", original)
        with self.assertRaisesRegex(ValueError, "disagree with the recording"):
            build_results.published_drive(result, comparison=dict(comparison, result_sha="different"))
        for progress, sample in ((0, None), (1, 0)):
            valid = dict(inputs, progress=progress, min_ttc_s=sample, min_headway_s=sample)
            drive = build_results.published_drive(result, comparison=dict(comparison, score_inputs=valid))
            self.assertEqual(drive["comparison_score_inputs"], valid)
        for key, value in (
            ("time_s", -1),
            ("progress", -0.1),
            ("progress", 2),
            ("min_ttc_s", -1),
            ("min_headway_s", -1),
        ):
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, "invalid driven-corridor"):
                build_results.published_drive(result, comparison=dict(comparison, score_inputs={**inputs, key: value}))

    def test_check_fails_when_the_file_is_stale(self):
        stale = temp_dir(self) / "results.json"
        data = json.loads(build_results.render(self.data))
        data["rows"][0]["passed"] -= 1
        stale.write_text(json.dumps(data))
        with patch.object(build_results, "OUTPUT", stale):
            self.assertEqual(build_results.main(["--check"]), 1)

    def test_diff_reports_drift_without_rewriting_the_output(self):
        stale = temp_dir(self) / "results.json"
        stale.write_text("{}\n")
        report = StringIO()
        with patch.object(build_results, "OUTPUT", stale), redirect_stdout(report), redirect_stderr(StringIO()):
            self.assertEqual(build_results.main(["--diff"]), 1)
        self.assertIn("@@ ", report.getvalue())
        self.assertIn("-{}", report.getvalue())
        self.assertEqual(stale.read_text(), "{}\n")

    def test_validate_all_reports_bad_files_together(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, payload in (("results", "{"), ("submissions", "[]")):
                day = root / name / "2026-11-23"
                day.mkdir(parents=True)
                (day / f"bad-{name}.json").write_text(payload)
            (root / "results/2026-11-23/bad-recording.json").write_text(
                json.dumps({"summary": {"brain": "rules"}, "results": []})
            )
            legacy_day = root / "results/2026-11-19"
            legacy_day.mkdir()
            (legacy_day / "invalid-verdict.json").write_text(
                json.dumps({"summary": {"brain": "rules"}, "results": [{"pass": "false"}]})
            )
            recordings = root / "recordings"
            recordings.mkdir()
            corrupt = bytearray(gzip.compress(b"{}"))
            corrupt[10] = 0xFF  # Reserved block type in the deflate payload.
            with self.assertRaises(zlib.error):
                gzip.decompress(corrupt)
            (recordings / "bad-recording-2026-11-23.json.gz").write_bytes(corrupt)
            malformed_run = root / "metadata-only.json"
            malformed_run.write_text(json.dumps({"config": {"map": "old-map-id"}}))
            malformed_variant = root / "invalid-heldout.json"
            malformed_variant.write_text(
                json.dumps(
                    {
                        "name": "heldout",
                        "saved_at": "2026-11-20T12:00:00",
                        "config": {"brain": "rules", "map": "kitsilano", "heldout": True},
                        "summary": {},
                        "results": [{"id": "route", "pass": "yes"}],
                    }
                )
            )
            inconsistent_run = root / "inconsistent-variant.json"
            config = {"brain": "jev", "map": "kitsilano", "hour": 0}
            inconsistent_run.write_text(
                json.dumps(
                    {
                        "name": "inconsistent",
                        "saved_at": "2026-11-19T12:00:00",
                        "config": config,
                        "summary": {},
                        "results": [{"id": "route", "pass": True}],
                    }
                )
            )
            (recordings / "inconsistent-variant.json.gz").write_bytes(
                gzip.compress(
                    json.dumps(
                        {
                            "format": "jev-model-recording/1",
                            "header": {"driver": config["brain"], "bench": config},
                            "results": {"route": {"pass": False}},
                            "drives": {"route": {}},
                        }
                    ).encode()
                )
            )
            errors = StringIO()
            with (
                patch.object(build_results, "RESULTS", root / "results"),
                patch.object(build_results, "SUBMISSIONS", root / "submissions"),
                patch.object(build_results, "RECORDINGS", recordings),
                patch.object(
                    build_results, "committed_runs", return_value=[malformed_run, malformed_variant, inconsistent_run]
                ),
                redirect_stderr(errors),
            ):
                self.assertEqual(build_results.main(["--validate-all"]), 1)
            messages = errors.getvalue()
            self.assertIn("7 error(s)", messages)
            self.assertIn("disagrees with the driver, config or verdicts", messages)
            for name in (
                "bad-results.json",
                "bad-submissions.json",
                "bad-recording.json",
                "metadata-only.json",
                "invalid-heldout.json",
                "invalid-verdict.json",
                "inconsistent-variant.json",
            ):
                self.assertIn(name, messages)

    def test_readme_keeps_the_newest_city_run(self):
        row = next(r for r in self.data["rows"] if r["suite"] == "city" and r["map"] == build_results.HOME_MAP)
        newer = dict(row, date="2099-01-01", passed=99, sources=["b.json"])
        for date, source in (("2098-01-01", "c.json"), ("2099-01-01", "a.json")):
            older = dict(row, date=date, passed=42, sources=[source])
            for pair in ([newer, older], [older, newer]):
                text = build_results.readme_cohort(self.data, pair)
                self.assertIn(f"99/{row['total']}", text)
                self.assertNotIn(f"42/{row['total']}", text)

    def test_uncommitted_and_variant_runs_are_not_published(self):
        # data/runs/ is gitignored, so any saved benchmark lands there; held-out and other variant
        # runs are reported apart. Neither may change the published rows.
        # (a run from before suite labels: an unlabelled variant is left out without a manifest check,
        # where a numbered or custom run whose config disagrees with its manifest is an error)
        committed = build_results.committed_runs()
        runs = [json.loads(p.read_text()) for p in committed]
        run = max((r for r in runs if "suite_version" not in r), key=lambda r: r["name"])
        run["name"] = "99991231-235959-" + run["name"]
        for r in run["results"]:
            r["pass"] = False
        with tempfile.NamedTemporaryFile(
            mode="w", dir=build_results.RUNS, prefix="99991231-235959-", suffix=".json", delete=False
        ) as saved:
            local = Path(saved.name)
            self.addCleanup(local.unlink, missing_ok=True)
            json.dump(run, saved)
        self.assertNotIn(local.resolve(), [p.resolve() for p in build_results.committed_runs()])
        self.assertEqual(build_results.build()["rows"], self.data["rows"])
        heldout = temp_dir(self) / "heldout.json"
        with patch.object(build_results, "committed_runs", return_value=[*committed, heldout]):
            # (hour 0 and cover row 0 are variants too, though 0 == False in Python; an open-track run
            # never takes a guarded run's place)
            for variant in (
                {"heldout": True},
                {"hour": 0},
                {"cover": 0},
                {"park": True},
                {"without": ["geese"]},
                {"track": "open"},
            ):
                heldout.write_text(json.dumps(dict(run, config=dict(run["config"], **variant))))
                self.assertEqual(build_results.build()["rows"], self.data["rows"], variant)
            partial = dict(run, manifest={"suite": {"only": True}})
            heldout.write_text(json.dumps(partial))
            self.assertEqual(build_results.build()["rows"], self.data["rows"])

    def test_custom_selected_and_variant_benchmarks_are_individual_rows(self):
        original = json.loads((build_results.RUNS / "20261121-075044-rules.json").read_text())
        with tempfile.TemporaryDirectory(dir=ROOT / "data") as tmp:
            paths = []
            cases = ("selected", "hour-zero", "open", "held-out")
            for case in cases:
                config = dict(
                    original["config"],
                    **{"hour-zero": {"hour": 0}, "open": {"track": "open"}, "held-out": {"heldout": True}}.get(
                        case, {}
                    ),
                )
                results = [dict(result, suite_version="custom") for result in original["results"]]
                if case == "selected":
                    results = results[:1]
                suite = dict(
                    original["manifest"]["suite"],
                    config=config,
                    ids=[result["id"] for result in results],
                    **({"only": True} if case == "selected" else {}),
                )
                manifest = dict(
                    original["manifest"],
                    format=build_results.MANIFEST_FORMAT,
                    suite_version="custom",
                    suite=suite,
                    track=config.get("track", "guarded"),
                )
                path = Path(tmp) / f"{case}.json"
                path.write_text(
                    json.dumps(
                        dict(
                            original,
                            name=case,
                            suite_version="custom",
                            config=config,
                            results=results,
                            manifest=manifest,
                        )
                    )
                )
                paths.append(path)
            with patch.object(build_results, "committed_runs", return_value=paths):
                rows = build_results.run_rows({})
            self.assertEqual([row["label"].split(" · ")[-1] for row in rows], list(cases[:3]))
            self.assertEqual([row["total"] for row in rows], [1, 12, 12])
            self.assertEqual([row["track"] for row in rows], ["guarded", "guarded", "open"])
            self.assertTrue(all(row["suite_version"] == "custom" for row in rows))

    def test_a_partial_run_of_the_whole_set_is_a_pilot(self):
        # `--set all --only door-zone`, or a run stopped part way, keeps set "all": it never takes the full
        # set's row, on either track (inside the repository, as published results are)
        with tempfile.TemporaryDirectory(dir=ROOT / "data") as tmp:
            day = Path(tmp) / "2026-11-20"
            day.mkdir()
            for track in ("guarded", "open"):
                summary = {"brain": "llm:partial", "set": "all", "drives": 1, "passed": 1, "cost_usd": 0.1}
                if track == "open":
                    summary["track"] = "open"
                result = {"challenge": "door-zone", "map": "kitsilano", "pass": True, "failures": [], "time_s": 60}
                (day / f"partial-{track}.json").write_text(json.dumps({"summary": summary, "results": [result]}))
            with patch.object(build_results, "RESULTS", Path(tmp)):
                rows = build_results.challenge_rows({})
        self.assertEqual(sorted(r["suite"] for r in rows), ["pilot", "pilot"])
        self.assertEqual(len(build_results.full_set_ids()), 62)

    def test_new_run_requires_provenance_matching_the_tape(self):
        path = ROOT / "data/results/2099-01-01/jev.json"
        sha = "1" * 16
        results = [{"challenge": "door-zone", "map": "kitsilano", "cost_usd": 0.01}]
        run = {"summary": {"brain": "jev", "set": "all", "engine": "node v22", "cost_usd": 0.01}, "results": results}
        with self.assertRaisesRegex(ValueError, "run manifest is required"):
            build_results.checked_manifest(path, run, "2099-01-01")
        manifest = {
            "format": "jev-run-manifest/1",
            "source_commit": "a" * 40,
            "source_dirty": False,
            "engine": "node v22",
            "engine_version": "12",
            "driver": "jev",
            "model": "jev-test",
            "prompt_hash": sha,
            "track": "guarded",
            "suite": {"kind": "arena", "set": "all", "drives": {"door-zone": {"map": "kitsilano", "seed": 1042}}},
            "maps": {"kitsilano": {"pack_version": "6", "fingerprint": sha, "components": {"roads": sha}}},
            "cost_usd": 0.01,
        }
        run["manifest"] = manifest
        recording = {
            "format": "jev-model-recording/1",
            "header": {
                "manifest": dict(manifest),
                "driver": "jev",
                "model": "jev-test",
                "engine": "node v22",
                "maps": {"kitsilano": sha},
                "arena": {"set": "all", "ids": ["door-zone"]},
            },
            "results": {"door-zone": dict(results[0], seed=1042)},
        }
        self.assertEqual(build_results.checked_manifest(path, run, "2099-01-01", recording), manifest)
        with patch.dict(recording, format="jev-local-recording/1"):
            with self.assertRaisesRegex(ValueError, "model runs need a model recording"):
                build_results.checked_manifest(path, run, "2099-01-01", recording)
        with patch.dict(recording["header"], driver="llm:other"):
            with self.assertRaisesRegex(ValueError, "recording driver disagrees"):
                build_results.checked_manifest(path, run, "2099-01-01", recording)
        with patch.dict(recording["header"]["arena"], track="open"):
            with self.assertRaisesRegex(ValueError, "arena recording track disagrees"):
                build_results.checked_manifest(path, run, "2099-01-01", recording)
        definition = {
            "arena": {"drives": {"door-zone": {"map": "kitsilano", "seed": 1042, "version": 1}}},
            "maps": {"kitsilano": sha},
        }
        numbered_manifest = dict(
            manifest,
            format=build_results.MANIFEST_FORMAT,
            suite_version="v1",
            suite=dict(manifest["suite"], drives=definition["arena"]["drives"]),
        )
        numbered_result = dict(results[0], suite_version="v1", seed=1042, version=1)
        numbered_run = dict(run, suite_version="v1", manifest=numbered_manifest, results=[numbered_result])
        numbered_tape = {
            **recording,
            "header": dict(recording["header"], suite_version="v1", manifest=numbered_manifest),
            "results": {"door-zone": dict(numbered_result)},
        }
        with patch.dict(build_results.CANONICAL, v1=definition):
            self.assertEqual(
                build_results.checked_manifest(path, numbered_run, "2099-01-01", numbered_tape), numbered_manifest
            )
            numbered_tape["results"]["door-zone"]["stopped"] = True
            with self.assertRaisesRegex(ValueError, "canonical arena recording contains a stopped drive"):
                build_results.checked_manifest(path, numbered_run, "2099-01-01", numbered_tape)
        results.append({"challenge": "undeclared", "map": None})
        with self.assertRaisesRegex(ValueError, "arena drives disagree"):
            build_results.checked_manifest(path, run, "2099-01-01", recording)
        results.pop()
        recording["header"]["arena"]["set"] = "road-tests"
        with self.assertRaisesRegex(ValueError, "arena recording set or drive list"):
            build_results.checked_manifest(path, run, "2099-01-01", recording)
        recording["header"]["arena"]["set"] = "all"
        run["results"][0]["time_s"] = 75
        recording["results"]["door-zone"]["time_s"] = 60
        with self.assertRaisesRegex(ValueError, "arena report and recording disagree on per-drive data"):
            build_results.checked_manifest(path, run, "2099-01-01", recording)
        recording["results"]["door-zone"]["time_s"] = 75
        with self.assertRaisesRegex(ValueError, "model runs need a corresponding recording"):
            build_results.checked_manifest(path, run, "2099-01-01")
        recording["header"]["manifest"]["source_commit"] = "b" * 40
        with self.assertRaisesRegex(ValueError, "recording and results disagree"):
            build_results.checked_manifest(path, run, "2099-01-01", recording)

    def test_suite_version_checks_benchmark_membership(self):
        path = ROOT / "data/runs/20990101-000000-rules.json"
        definition = build_results.CANONICAL["v1"]
        bench = definition["bench"]
        config = dict(bench["config"], brain="rules", weather="snow", pack=10, engine="node v22")
        suite = {
            "kind": "bench",
            "config": config,
            "ids": bench["ids"],
            "generated_ids": bench["ids"],
            "route_sha": bench["route_sha"],
        }
        manifest = {
            "format": build_results.MANIFEST_FORMAT,
            "suite_version": "v1",
            "source_commit": "a" * 40,
            "source_dirty": False,
            "engine": config["engine"],
            "engine_version": "12",
            "driver": "rules",
            "track": "guarded",
            "cost_usd": 0,
            "suite": suite,
            "maps": {
                "kitsilano": {
                    "pack_version": config["pack"],
                    "fingerprint": definition["maps"]["kitsilano"],
                    "components": {"roads": "1" * 16},
                },
            },
        }
        run = {
            "suite_version": "v1",
            "config": config,
            "summary": {"cost_usd": 0},
            "results": [{"id": drive, "suite_version": "v1", "pass": False} for drive in bench["ids"]],
            "manifest": manifest,
        }
        self.assertEqual(build_results.checked_manifest(path, run, "2099-01-01"), manifest)
        with self.assertRaisesRegex(ValueError, "report and manifest disagree"):
            build_results.checked_manifest(
                path, dict(run, manifest=dict(manifest, suite_version="custom")), "2099-01-01"
            )
        with self.assertRaisesRegex(ValueError, "run and results disagree"):
            build_results.checked_manifest(path, dict(run, suite_version="custom"), "2099-01-01")
        for key, value in (("npcs", 10), ("park", True), ("hour", 0), ("weather", "ice")):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "outside the canonical v1 suite"):
                config[key] = value
                try:
                    build_results.checked_manifest(path, run, "2099-01-01")
                finally:
                    config.clear()
                    config.update(bench["config"], brain="rules", weather="snow", pack=10, engine="node v22")
        with self.assertRaisesRegex(ValueError, "outside the canonical v1 suite"):
            build_results.checked_manifest(path, dict(run, stopped="reserve"), "2099-01-01")
        with self.assertRaisesRegex(ValueError, "outside the canonical v1 suite"):
            suite["only"] = True
            build_results.checked_manifest(path, run, "2099-01-01")

    def test_numbered_benchmark_tape_must_contain_the_frozen_routes(self):
        definition = build_results.CANONICAL["v1"]
        bench = definition["bench"]
        config = dict(bench["config"], brain="jev", weather="dry", pack="6", engine="node v22")
        ids = bench["ids"]
        scenarios = {drive: {"id": drive, "start": {"s": 12.125 + index}} for index, drive in enumerate(ids)}
        route_sha = build_results.bench_route_fingerprint(list(scenarios.values()))
        manifest = {
            "format": build_results.MANIFEST_FORMAT,
            "suite_version": "v1",
            "source_commit": "a" * 40,
            "source_dirty": False,
            "engine": config["engine"],
            "engine_version": "12",
            "driver": "jev",
            "track": "guarded",
            "model": "jev-test",
            "prompt_hash": "1" * 16,
            "cost_usd": 0,
            "suite": {"kind": "bench", "config": config, "ids": ids, "generated_ids": ids, "route_sha": route_sha},
            "maps": {
                "kitsilano": {
                    "pack_version": config["pack"],
                    "fingerprint": definition["maps"]["kitsilano"],
                    "components": {"roads": "1" * 16},
                },
            },
        }
        results = [{"id": drive, "suite_version": "v1", "pass": False} for drive in ids]
        run = {
            "suite_version": "v1",
            "config": config,
            "summary": {"cost_usd": 0},
            "results": results,
            "manifest": manifest,
        }
        tape = {
            "format": "jev-model-recording/1",
            "drives": {drive: {} for drive in ids},
            "header": {
                "driver": "jev",
                "suite_version": "v1",
                "model": manifest["model"],
                "engine": config["engine"],
                "map_sha": definition["maps"]["kitsilano"],
                "manifest": manifest,
                "bench": config,
            },
            "results": {result["id"]: result for result in results},
            "scenarios": scenarios,
        }
        path = ROOT / "data/runs/20990101-000000-jev.json"
        saved = temp_dir(self) / "tape.json"
        saved.write_text(json.dumps(tape))
        facts = build_results.recording_facts(saved)
        self.assertNotIn("drives", facts)
        for change, message in (
            ({"format": "unknown"}, "unsupported recording format"),
            ({"drives": {drive: {} for drive in ids[1:]}}, "different drive IDs"),
            ({"header": dict(tape["header"], driver="rules")}, "model driver ID"),
            ({"header": dict(tape["header"], kind="llm")}, "driver and kind disagree"),
            ({"header": dict(tape["header"], endpoint=None)}, "endpoint must be an object"),
            ({"header": dict(tape["header"], endpoint=[])}, "endpoint must be an object"),
            ({"header": dict(tape["header"], endpoint={"id": "llm:other"})}, "endpoint and driver IDs disagree"),
        ):
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                saved.write_text(json.dumps({**tape, **change}))
                build_results.recording_facts(saved)
        with patch.dict(build_results.CANONICAL, v1=dict(definition, bench=dict(bench, route_sha=route_sha))):
            self.assertEqual(build_results.checked_manifest(path, run, "2099-01-01", facts), manifest)
            with patch.dict(tape, scenarios=None):
                with self.assertRaisesRegex(ValueError, "benchmark recording settings or scenarios disagree"):
                    build_results.checked_manifest(path, run, "2099-01-01", tape)
            scenarios[ids[0]]["start"]["s"] += 1
            with self.assertRaisesRegex(ValueError, "benchmark recording routes disagree"):
                build_results.checked_manifest(path, run, "2099-01-01", tape)

    def test_a_newer_challenge_run_leads(self):
        # a second published full run for a driver: its summary and the README take the newest
        newer = [
            dict(r, date="2099-01-01", passed=0)
            for r in self.data["rows"]
            if r["driver"] == "rules" and r["suite"] == "challenges"
        ]
        original = build_results.challenge_rows
        with patch.object(build_results, "challenge_rows", side_effect=lambda drivers: original(drivers) + newer):
            rows = build_results.build()["rows"]
        first = next(r for r in rows if r["driver"] == "rules" and r["suite"] == "challenges")
        self.assertEqual((first["date"], first["passed"]), ("2099-01-01", 0))

    def test_outside_submission_attributes_a_replayable_failure_and_rejects_source_drift(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            submissions = root / "data/submissions"
            path = submissions / "2099-01-01/outside-test.json"
            tape = path.with_suffix(".json.gz")
            path.parent.mkdir(parents=True)
            sha = "a" * 16
            drive_id = "right-on-red"
            drive = {"seed": 1, "version": 1, "map": "kitsilano"}
            result = {
                **drive,
                "challenge": drive_id,
                "suite_version": "custom",
                "pass": False,
                "failures": ["red light"],
                "cost_usd": 0,
                "decisions": 4,
                "model_share": 0.75,
            }
            summary = {
                "brain": "outside-agent",
                "set": "all",
                "engine": "node v22.23.5",
                "cost_usd": 0,
                "track": "open",
                "drives": 1,
                "passed": 0,
            }
            manifest = {
                "format": build_results.MANIFEST_FORMAT,
                "suite_version": "custom",
                "source_commit": "b" * 40,
                "source_dirty": False,
                "engine": summary["engine"],
                "engine_version": "12.4",
                "driver": summary["brain"],
                "model": None,
                "prompt_hash": sha,
                "track": summary["track"],
                "suite": {"kind": "arena", "set": "all", "drives": {drive_id: drive}},
                "maps": {"kitsilano": {"pack_version": "6", "fingerprint": sha, "components": {"roads": sha}}},
                "cost_usd": 0,
            }
            raw = {
                "format": "jev-local-recording/1",
                "header": {
                    "manifest": manifest,
                    "driver": manifest["driver"],
                    "engine": summary["engine"],
                    "suite_version": "custom",
                    "arena": {"set": "all", "ids": [drive_id], "track": "open"},
                    "behaviors": {drive_id: {"questionDriven": False, "timeoutMs": None}},
                    "maps": {"kitsilano": sha},
                },
                "drives": {drive_id: {}},
                "results": {drive_id: result},
            }
            original = gzip.compress(json.dumps(raw).encode())
            tape.write_bytes(original)
            published = {
                "format": "jev-published-submission/1",
                "submitter": "outside-team",
                "recording_sha256": hashlib.sha256(original).hexdigest(),
                "report": {"suite_version": "custom", "manifest": manifest, "summary": summary, "results": [result]},
            }
            path.write_text(json.dumps(published))
            with patch.multiple(build_results, ROOT=root, RESULTS=root / "unused", SUBMISSIONS=submissions):
                drivers = {}
                [row] = build_results.challenge_rows(drivers)
                self.assertEqual(row["driver"], "submission:outside-team:outside-agent")
                self.assertEqual(row["submitter"], "outside-team")
                self.assertEqual(row["submitted_driver"], "outside-agent")
                self.assertEqual((row["suite_version"], row["suite"], row["track"]), ("custom", "pilot", "open"))
                self.assertEqual(drivers[row["driver"]]["about"], "External submission by @outside-team")
                self.assertEqual(row["recording"], "data/submissions/2099-01-01/outside-test.json.gz")
                self.assertEqual(row["failed"], [{"id": drive_id, "map": "kitsilano", "failures": ["red light"]}])
                self.assertEqual((row["passed"], row["total"]), (0, 1))
                self.assertEqual(row["model_share"], 0.75)
                published["report"]["results"][0]["model_share"] = 1
                path.write_text(json.dumps(published))
                with self.assertRaisesRegex(ValueError, "disagree on per-drive data"):
                    build_results.challenge_rows({})
                tape.write_bytes(original + b"changed")
                with self.assertRaisesRegex(ValueError, "checksum has changed"):
                    build_results.challenge_rows({})

    def test_every_bundled_map_has_a_name(self):
        self.assertEqual(set(build_results.MAP_NAMES), set(PRESET_BBOXES))

    def test_rows_name_committed_sources(self):
        tracked = set(subprocess.check_output(["git", "ls-files", "-z", "--", "data"], cwd=ROOT, text=True).split("\0"))
        for row in self.data["rows"]:
            self.assertLessEqual(row["passed"], row["total"])
            self.assertEqual(row["passed"] == row["total"], not row["failed"], row["sources"])
            if row["recording"] is not None:
                self.assertIn(row["recording"], row["sources"])
            for source in row["sources"]:
                self.assertIn(source, tracked)
                self.assertTrue((ROOT / source).is_file(), source)
            self.assertIn(row["driver"], self.data["drivers"])

    def test_published_challenge_results(self):
        # docs/model-results.md: the 60 challenges and the 2 road tests, 11 November 2026.
        expected = {"rules": 62, "cautious": 62, "jev": 62, "llm:deepseek": 61}
        cohort = [
            r
            for r in self.data["rows"]
            if r["suite"] == "challenges" and r["suite_version"] == "legacy" and r["date"] == "2026-11-11"
        ]
        self.assertCountEqual((r["driver"] for r in cohort), expected)
        rows = {r["driver"]: r for r in cohort}
        for driver, passed in expected.items():
            row = rows[driver]
            self.assertEqual((row["passed"], row["total"]), (passed, 62), driver)
        self.assertEqual([f["id"] for f in rows["llm:deepseek"]["failed"]], ["double-parked"])
        self.assertEqual(rows["jev"]["model"], "jev-1.14.0")
        self.assertEqual(rows["jev"]["model_decisions"], 12096)
        self.assertEqual(round(rows["llm:deepseek"]["cost_usd"], 2), 2.55)
        self.assertIsNotNone(rows["jev"]["recording"])
        self.assertIsNone(rows["rules"]["recording"])

    def test_city_rows_are_the_newest_runs(self):
        rules = [r for r in self.data["rows"] if r["suite"] == "city" and r["driver"] == "rules"]
        # Legacy history: the newest unlabelled run of each Kitsilano weather and each other map.
        city = [r for r in rules if r["suite_version"] == "legacy"]
        self.assertEqual(len(city), 4 + 11)
        snow = next(r for r in city if r["map"] == "kitsilano" and r["weather"] == "snow")
        self.assertEqual(snow["sources"], ["data/runs/20261114-210004-rules.json"])
        for version, source in (
            ("v2", "20261127-091927"),  # 27 November, lane-join parity
            ("v3", "20261205-223318"),  # 5 December, city traffic fixes
            ("v4", "20261206-212324"),  # 6 December, other-maps soak fixes
            ("v5", "20261207-111033"),  # 7 December, third round of city fixes
        ):
            with self.subTest(version=version):
                rows = [r for r in rules if r["suite_version"] == version]
                self.assertCountEqual((r["weather"] for r in rows), ["dry", "fog", "rain", "snow"])
                self.assertEqual({(r["map"], r["passed"], r["total"]) for r in rows}, {("kitsilano", 12, 12)})
                snow = next(r for r in rows if r["weather"] == "snow")
                self.assertEqual(snow["sources"], [f"data/runs/{source}-rules.json"])
        # Each custom run has its own row, including both dates for cities with refreshed references.
        custom = [r for r in rules if r["suite_version"] == "custom"]
        self.assertCountEqual((r["map"] for r in custom if r["date"] == "2026-11-27"), PRESET_BBOXES.keys())
        self.assertCountEqual(
            (r["map"] for r in custom if r["date"] == "2026-12-01"),
            ["edmonton", "mount_pleasant", "ottawa", "victoria"],
        )
        self.assertCountEqual((r["map"] for r in custom if r["date"] == "2026-12-05"), PRESET_BBOXES.keys())
        self.assertCountEqual((r["map"] for r in custom if r["date"] == "2026-12-06"), PRESET_BBOXES.keys())
        self.assertCountEqual((r["map"] for r in custom if r["date"] == "2026-12-07"), PRESET_BBOXES.keys())
        self.assertEqual(len({r["label"] for r in custom}), len(custom))
        self.assertEqual({r["suite_version"] for r in rules}, {"legacy", "v2", "v3", "v4", "v5", "custom"})


if __name__ == "__main__":
    unittest.main()
