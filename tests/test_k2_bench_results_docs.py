"""The benchmark reference documents every option of the offline report tools and the runners'
rerun options, so a new option cannot ship undocumented."""

from __future__ import annotations

import re
import unittest

from helpers import ROOT

DOC = (ROOT / "docs" / "reference" / "benchmarks.md").read_text(encoding="utf-8")
AGENTS_DOC = (ROOT / "docs" / "agents.md").read_text(encoding="utf-8")
OPTION = r"--[a-z][\w-]*"


def usage_options(script: str) -> set[str]:
    text = (ROOT / "scripts" / script).read_text(encoding="utf-8")
    usage = text.partition("const USAGE = [")[2].partition("\n]")[0]
    return set(re.findall(rf"""['"`]\s+({OPTION})""", usage)) - {"--help"}


def documented_options(start: str, end: str = "\n\n") -> set[str]:
    section = DOC.partition(start)[2].partition(end)[0]
    return set(re.findall(rf"(?<![\w-]){OPTION}", section))


class OfflineToolDocsTest(unittest.TestCase):
    def test_every_offline_tool_option_is_documented(self):
        for script, documented in (
            ("compare_runs.mjs", documented_options("scripts/compare_runs.mjs", "\n## ")),
            ("run_summary.mjs", documented_options("`run_summary.mjs`", "`run_table.mjs`")),
            ("run_table.mjs", documented_options("`run_table.mjs`")),
        ):
            with self.subTest(script=script):
                self.assertIn(f"scripts/{script}", DOC)
                options = usage_options(script)
                self.assertTrue(options)
                self.assertLessEqual(options, documented)

    def test_the_runners_rerun_options_are_documented(self):
        options = {"--only-failed", "--fail-fast", "--list-format"}
        for script in ("bench_node.mjs", "arena_node.mjs"):
            self.assertLessEqual(options, usage_options(script), script)
        self.assertLessEqual(options, documented_options("## Select and rerun benchmark routes", "\n## "))
        self.assertIn("--only-failed", re.findall(OPTION, AGENTS_DOC))

    def test_the_soak_and_results_options_are_documented(self):
        self.assertLessEqual({"--previous", "--compare"}, documented_options("scripts/soak_summary.py ARTIFACTS"))
        self.assertLessEqual({"--track", "--map", "--markdown"}, documented_options("`scripts/build_results.py`"))

    def test_agents_guide_uses_ci_node_and_playwright_versions(self):
        workflow = (ROOT / ".github/workflows/demo.yml").read_text(encoding="utf-8")
        node = re.search(r"""node-version:\s*['"]?([\d.]+)""", workflow)[1]
        playwright = re.search(r"PLAYWRIGHT:\s*(playwright==[\d.]+)", workflow)[1]
        setup = AGENTS_DOC.partition("## Saved evaluations and comparisons")[2]
        self.assertIn(f"require Node {node},", setup)
        self.assertIn(f"--with {playwright} python scripts/test_arena_browser.py", setup)


if __name__ == "__main__":
    unittest.main()
