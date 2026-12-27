"""bench_node.mjs's selection and stop options against a local server."""

import json
import os
import shutil
import subprocess
import unittest

from helpers import ROOT, start_test_server, temp_dir


@unittest.skipUnless(shutil.which("node") or os.environ.get("JEV_REQUIRE_NODE"), "needs node")
class BenchRunnerTest(unittest.TestCase):
    def setUp(self):
        self.port = str(start_test_server(self).server_port)

    def bench(self, *args, node_args=()):
        node = ["node", "--experimental-default-type=module", *node_args]
        command = [*node, "scripts/bench_node.mjs", "--port", self.port, *args]
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, timeout=90)

    def test_list_formats(self):
        listed = self.bench("--list", "--list-format", "csv", "--match", "s1-[1-4]", "--order", "longest")
        self.assertEqual(listed.returncode, 0, listed.stderr)
        header, *rows = listed.stdout.splitlines()
        self.assertEqual(header, "id,length_m,signals,stops,lefts,rights")
        lengths = [int(row.split(",")[1]) for row in rows]
        self.assertEqual(len(rows), 4)
        self.assertEqual(lengths, sorted(lengths, reverse=True))
        markdown = self.bench("--list", "--list-format", "markdown", "--limit", "3").stdout
        self.assertIn("3 routes ·", markdown)

    def test_time_limit_preserves_the_first_drive_and_stops_at_the_deadline(self):
        root = temp_dir(self)
        clock = root / "clock.mjs"
        clock.write_text(
            "import { existsSync } from 'node:fs';\n"
            "const checkpoint = new URL('./checkpoint.json', import.meta.url);\n"
            "const start = Date.now();\n"
            "Date.now = () => start + (existsSync(checkpoint) ? 600 : 0);\n"
        )
        report = root / "run.json"
        run = self.bench(
            *("--order", "shortest", "--limit", "2", "--npcs", "0", "--max-minutes", "0.01"),
            *("--checkpoint", root / "checkpoint.json", "--json", report),
            node_args=("--import", clock),
        )
        self.assertEqual(run.returncode, 1, run.stderr)
        self.assertTrue(report.exists(), run.stderr)
        saved = json.loads(report.read_text())
        self.assertEqual(len(saved["results"]), 1, run.stderr)
        self.assertIn("--max-minutes", saved["stopped"])

    def test_score_limit_and_score_breakdown(self):
        report = temp_dir(self) / "run.json"
        selection = ("--order", "shortest", "--limit", "1")
        run = self.bench(*selection, "--npcs", "0", "--min-score", "100", "--score-breakdown", "--json", report)
        self.assertTrue(report.exists(), run.stderr)
        saved = json.loads(report.read_text())
        planned = self.bench("--list", "--list-format", "csv", *selection).stdout
        self.assertEqual([r["id"] for r in saved["results"]], [planned.splitlines()[1].split(",")[0]])
        self.assertNotIn("stopped", saved)
        self.assertEqual(run.returncode, 1)
        self.assertIn("is below --min-score 100", run.stderr)
        self.assertIn("times real time", run.stdout)
        self.assertIn("score distribution:", run.stdout)

    def test_held_out_routes_are_never_singled_out(self):
        """Nor diagnosed, whether the suite is held out by its option or by its seed."""
        refused = (
            ("--match", "s101-2"),
            ("--order", "longest"),
            ("--score-breakdown",),
            ("--max-failures", "1"),
            ("--max-minutes", "1"),
        )
        for suite in (("--heldout", "1"), ("--seed", "101")):
            for option in refused:
                with self.subTest(suite=suite, option=option):
                    run = self.bench(*suite, *option)
                    self.assertEqual(run.returncode, 1)
                    self.assertIn("held-out", run.stderr.lower())
                    self.assertNotIn("s101-", run.stdout + run.stderr)
        self.assertEqual(self.bench("--list", "--seed", "101", "--count", "2").returncode, 0)


if __name__ == "__main__":
    unittest.main()
