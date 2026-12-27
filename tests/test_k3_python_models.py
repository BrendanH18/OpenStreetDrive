"""Third-thousand batch (06, python): the models command and the offline Jev snapshot reports."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers

from jev.client import JevClient, JevError
from jev.config import Settings
from scripts import models, verify_jev

KEY = "sk-or-very-secret-value"
ENDPOINTS = {
    "endpoints": [
        {
            "name": "cheap",
            "label": "East garage pilot",
            "base_url": "https://api.example.com/v1",
            "model": "m-1",
            "api_key_env": "OPENROUTER_API_KEY",
            "price_per_mtok_input": 0.1,
            "price_per_mtok_output": 1,
        },
        {"name": "hosted", "base_url": "https://b.example.com/v1", "model": "m-2", "api_key_env": "B_KEY"},
        {"name": "local", "base_url": "http://localhost:11434/v1", "model": "m-3", "timeout_s": 2},
    ]
}


class ModelsCommandTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root / ".gitignore").write_text(".env\n")
        self.env = root / ".env"
        self.env.write_text(f"OPENROUTER_API_KEY={KEY}\nGROQ_API_KEY=gsk_unused\n")
        self.env.chmod(0o600)
        self.file = root / "llm.json"
        self.file.write_text(json.dumps(ENDPOINTS))
        self.environ = {
            "JEV_FSD_LLM_ENDPOINTS": str(self.file),
            "JEV_FSD_DECISION_ENDPOINTS": str(root / "decision.json"),
            "JEV_FSD_BUDGET_USD": "2",
        }

    def run_main(self, *argv, as_json=True):
        with patch.object(models, "Settings", return_value=Settings(self.environ, self.env)):
            code, out, err = helpers.run(models.main, *argv, *(["--json"] if as_json else []))
        self.assertNotIn(KEY, out + err)
        return code, json.loads(out) if as_json and out else out, err

    def test_list_and_cost(self):
        listed = {row["id"]: row for row in self.run_main("list")[1]}
        self.assertEqual([listed[i]["key"] for i in ("jev", "llm:cheap", "llm:hosted")], ["missing", "set", "missing"])
        self.assertEqual(listed["llm:cheap"]["cost_per_1000_usd"], 0.8)
        ranked = self.run_main("cost", "--decisions", "5000")[1]
        self.assertEqual([row["id"] for row in ranked], ["jev", "llm:cheap"])
        self.assertEqual([row["in_budget"] for row in ranked], ["yes", "no: 2500 decisions"])
        self.assertIn("llm:cheap", self.run_main("list", as_json=False)[1])

    def test_cost_rounds_only_after_scaling_ranking_and_checking_the_budget(self):
        self.environ["JEV_FSD_BUDGET_USD"] = "0.01"
        for name, rate in (("a", "0.00001001"), ("z", "0.00001")):
            code, _, err = self.run_main("add", "openrouter", name, "--kind", "decision", "--price-in", rate)
            self.assertEqual(code, 0, err)
        # Both display as $0.035, but z is cheaper despite sorting last by name.
        ranked = self.run_main("cost", "--decisions", "1000000")[1]
        self.assertEqual(
            [(r["id"], r["cost_usd"], r["in_budget"]) for r in ranked[:2]],
            [("decision:z", 0.035, "no: 285714 decisions"), ("decision:a", 0.035, "no: 285428 decisions")],
        )
        near = self.run_main("cost", "--decisions", "285714")[1]
        self.assertEqual([r["in_budget"] for r in near[:2]], ["yes", "no: 285428 decisions"])

    def test_check_finds_what_would_stop_a_model_driving(self):
        code, found, _ = self.run_main("check")
        text = "\n".join(f"{row['model']}: {row['problem']}" for row in found)
        self.assertEqual(code, 1)
        for expected in ("llm:hosted: B_KEY is not set", "llm:hosted: no price set", "llm:local: gives up after 2 s"):
            self.assertIn(expected, text)
        self.assertIn("GROQ_API_KEY is saved, but no model uses it", text)
        self.assertNotIn("llm:cheap", text)

    def test_providers_say_where_to_get_a_key(self):
        found = {row["provider"]: row for row in self.run_main("providers")[1]}
        self.assertEqual((found["openrouter"]["key"], found["openrouter"]["kinds"]), ("set", "decision, llm"))
        self.assertEqual(found["anthropic"]["key"], "missing")
        self.assertTrue(found["anthropic"]["get_a_key"].startswith("https://"))

    def test_catalog_search_price_and_sort(self):
        offered = [
            {"id": "a/big", "name": "Big Mini", "price_per_mtok_input": 5},
            {"id": "b/mini", "price_per_mtok_input": 0.2},
            {"id": "c/mini"},
            {"id": "d/other", "price_per_mtok_input": 0},
            {"id": "e/paid-output", "price_per_mtok_input": 0, "price_per_mtok_output": 3},
        ]
        with patch.object(models.llm_setup, "list_models", return_value={"models": offered}):
            found = self.run_main("catalog", "openrouter", "MINI", "--sort", "price")[1]
            self.assertEqual([row["model"] for row in found], ["b/mini", "a/big", "c/mini"])
            free_input = self.run_main("catalog", "openrouter", "--max-price", "0")[1]
            self.assertEqual(
                [(r["model"], r["input_usd_per_mtok"], r["output_usd_per_mtok"]) for r in free_input],
                [("d/other", 0, None), ("e/paid-output", 0, 3)],
            )
        help_text = self.run_main("catalog", "--help", as_json=False)[1]
        self.assertIn("free input only", " ".join(help_text.split()))

    def test_ping_reports_each_server(self):
        replies = [{"name": n, "status": s} for n, s in (("cheap", "ready"), ("hosted", "no key"), ("local", "ready"))]
        with (
            patch.object(models.llm.LlmRegistry, "check_all", return_value=replies) as check,
            patch.object(JevClient, "models", side_effect=JevError("offline", status=503)),
        ):
            code, found, _ = self.run_main("ping")
            self.assertEqual((code, found[1]["id"], found[1]["status"]), (1, "llm:hosted", "no key"))
            check.return_value = [{**r, "status": "ready"} for r in replies]
            self.assertEqual(self.run_main("ping")[0], 0)
            self.environ["TYPESAFE_API_KEY"] = KEY
            code, found, _ = self.run_main("ping")
            self.assertEqual(code, 1)
            self.assertEqual(
                {r["id"]: r["status"] for r in found},
                {"jev": "error", "llm:cheap": "ready", "llm:hosted": "ready", "llm:local": "ready"},
            )

    def test_key_is_taken_only_from_the_prompt(self):
        with patch.object(models.sys, "stdin") as stdin, patch.object(models.getpass, "getpass") as prompt:
            stdin.isatty.return_value = False
            self.assertIn("hidden prompt", self.run_main("key", "groq")[2])
            stdin.isatty.return_value = True
            prompt.return_value = "gsk_prompted"
            self.assertEqual(self.run_main("key", "groq")[1][0]["saved"], "groq")
        self.assertIn("gsk_prompted", self.env.read_text())
        self.assertNotIn("gsk_unused", self.env.read_text())

    def test_price_changes_only_the_price(self):
        expected = json.loads(self.file.read_text())
        expected["endpoints"][0]["price_per_mtok_input"] = 0.2
        code, found, _ = self.run_main("price", "llm:cheap", "0.2")
        self.assertEqual((code, found[0]["cost_per_1000_usd"]), (0, 1.45))
        self.assertEqual(json.loads(self.file.read_text()), expected)
        self.assertIn("as `list` shows it", self.run_main("price", "llm:nothing", "1")[2])

    def test_saving_an_unlabelled_model_uses_its_name_and_keeps_its_own_key_variable(self):
        self.assertEqual(self.run_main("price", "llm:hosted", "1")[0], 0)
        hosted = json.loads(self.file.read_text())["endpoints"][1]
        self.assertEqual((hosted["label"], hosted["api_key_env"]), ("hosted", "B_KEY"))
        registry = models.Models(Settings(self.environ, self.env)).llm
        body = {"provider": "custom", "name": "hosted", "model": "m-2", "base_url": "https://c.example.com/v1"}
        models.llm_setup.save(registry.settings, registry, body)
        self.assertNotIn("api_key_env", json.loads(self.file.read_text())["endpoints"][1])

    def test_add_and_remove(self):
        code, saved, _ = self.run_main("add", "openrouter", "x/new-model", "--price-in", "0.5")
        self.assertEqual((code, saved[0]["saved"]), (0, "llm:new-model"))
        self.assertIn("llm:new-model", [row["id"] for row in self.run_main("list")[1]])
        self.assertEqual(self.run_main("remove", "llm:new-model")[0], 0)
        self.assertNotIn("new-model", self.file.read_text())
        self.assertIn("as `list` shows it", self.run_main("remove", "new-model")[2])

    def test_add_takes_a_key_only_from_the_prompt(self):
        with patch.object(models.sys, "stdin") as stdin, patch.object(models.getpass, "getpass") as prompt:
            stdin.isatty.return_value = False
            self.assertIn("No key is saved", self.run_main("add", "anthropic", "claude-haiku-5-5")[2])
            prompt.assert_not_called()
            stdin.isatty.return_value = True
            prompt.return_value = "sk-ant-prompted"
            self.assertEqual(self.run_main("add", "anthropic", "claude-haiku-5-5")[0], 0)
        self.assertIn("ANTHROPIC_API_KEY=sk-ant-prompted", self.env.read_text().replace('"', ""))
        self.assertNotIn("sk-ant-prompted", self.file.read_text())


class SnapshotReportTests(unittest.TestCase):
    def test_instruction_budget_is_strict_but_server_limit_is_inclusive(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "question.json"
        question = {"type": "choice", "criteria": {"stop": None}}
        snap = {"state": {}, "questions": {"motion": question}}
        for chars, in_budget in ((3999, True), (4000, False), (4001, False), (5999, False), (6000, False)):
            with self.subTest(chars=chars):
                question["instructions"] = "x" * chars
                path.write_text(json.dumps(snap))
                report = verify_jev.budget_report([path])
                row = report["snapshots"][0]
                self.assertIsNone(row["error"])
                self.assertEqual(report["ok"], in_budget)
                self.assertEqual(row["breaches"], [] if in_budget else [f"instructions {chars} chars >= 4000"])
                notes = verify_jev.notes(snap)
                self.assertEqual(len(notes), 0 if in_budget else 1)
                if not in_budget:
                    self.assertIn(f"motion instructions are {chars} characters", notes[0])
        question["instructions"] = "x" * 6001
        path.write_text(json.dumps(snap))
        self.assertIn("instructions are too long", verify_jev.budget_report([path])["snapshots"][0]["error"])

    def test_budget_check_and_summary_cover_the_committed_fixtures(self):
        paths = sorted(verify_jev.FIXTURES_DIR.glob("*.json"))
        report = verify_jev.budget_report(paths)
        self.assertTrue(report["ok"], report)
        summary = verify_jev.corpus_summary(paths)
        self.assertEqual((summary["valid"], summary["invalid"]), (len(paths), 0))
        with patch.object(verify_jev, "TOKEN_BUDGET_CEILING", 10):
            self.assertEqual(verify_jev.budget_report(paths)["breaches"], len(paths))


if __name__ == "__main__":
    unittest.main()
