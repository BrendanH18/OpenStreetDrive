"""API keys in one place (jev/key_setup.py): one key per provider, shared by its decision models and LLMs."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401  (puts the project root on sys.path)

import server
from jev import key_setup, llm_setup
from jev.config import Settings

KEY = "sk-or-test-SHARED-key-1234"


class KeySetupTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (self.root / ".gitignore").write_text(".env\n")
        self.settings = Settings(environ={}, env_file=self.root / ".env")

    def test_each_provider_key_is_listed_once_with_the_models_it_serves(self):
        keys = key_setup.public(self.settings)
        used_by = {e["id"]: e["used_by"] for e in keys}
        self.assertEqual(len({e["key_env"] for e in keys}), len(keys))
        self.assertEqual(keys[0]["id"], "typesafe")
        self.assertEqual(used_by["openrouter"], ["decision", "llm"])
        self.assertEqual(used_by["typesafe"], ["decision"])
        self.assertEqual(used_by["openai"], ["llm"])
        self.assertNotIn("ollama", used_by)  # local servers have no key
        self.assertFalse(any(e["key_set"] for e in keys))

    def test_status_lists_presets_and_shares_key_state_without_the_value(self):
        out = key_setup.save(self.settings, {"provider": "openrouter", "api_key": KEY})
        self.assertEqual(out, {"saved": "openrouter", "notes": []})
        self.assertIn("OPENROUTER_API_KEY=%s" % KEY, (self.root / ".env").read_text())
        self.settings.reload_file()
        self.settings.environ.update(
            JEV_FSD_LLM_ENDPOINTS=str(self.root / "llm.json"),
            JEV_FSD_DECISION_ENDPOINTS=str(self.root / "decision.json"),
        )
        client = server.JevClient(self.settings)
        with patch.multiple(
            server,
            settings=self.settings,
            client=client,
            llm_registry=server.llm.LlmRegistry(self.settings, client.guard),
            decision_registry=server.decision.DecisionRegistry(self.settings, client.guard),
            load_map=lambda _query: {"bbox": self.settings.bbox, "pack": {}, "error": None},
        ):
            status = server.ROUTES["GET", "/api/status"]({}, {})
        self.assertNotIn(KEY, json.dumps(status))
        providers = status["llm"]["providers"]
        for rows in (status["keys"], providers, status["decision"]["providers"]):
            self.assertEqual([row["id"] for row in rows if row["key_set"]], ["openrouter"])
        fields = {"id", "label", "key_env", "key_url", "used_by", "key_set", "from_shell", "in_file"}
        for key in status["keys"]:
            self.assertEqual(set(key), fields)
        self.assertEqual(
            [p["id"] for p in providers],
            "openrouter anthropic openai gemini xai mistral groq subq ollama lmstudio custom".split(),
        )
        self.assertEqual([p["id"] for p in providers if p["local"]], ["ollama", "lmstudio"])

    def test_removing_a_key_clears_it_and_names_a_shell_value_that_stays(self):
        key_setup.save(self.settings, {"provider": "openai", "api_key": KEY})
        self.assertEqual(key_setup.remove(self.settings, {"provider": "openai"})["removed"], "openai")
        self.assertNotIn("OPENAI_API_KEY", (self.root / ".env").read_text() if (self.root / ".env").exists() else "")
        with self.assertRaisesRegex(llm_setup.SetupError, "No OpenAI key is saved"):
            key_setup.remove(self.settings, {"provider": "openai"})
        shell = Settings(environ={"OPENAI_API_KEY": "from-shell"}, env_file=self.root / ".env")
        self.assertTrue(next(e["from_shell"] for e in key_setup.public(shell) if e["id"] == "openai"))
        self.assertIn("set in the shell", key_setup.remove(shell, {"provider": "openai"})["notes"][0])

    def test_a_typesafe_key_is_refused_while_jev_points_at_another_server(self):
        with self.assertRaisesRegex(llm_setup.SetupError, "TYPESAFE_BASE_URL overrides"):
            key_setup.save(self.settings, {"provider": "typesafe", "api_key": KEY}, "https://elsewhere.example.com")
        self.assertFalse((self.root / ".env").exists())
        typesafe = key_setup.DECISION.by_id["typesafe"]["base_url"]
        self.assertEqual(
            key_setup.save(self.settings, {"provider": "typesafe", "api_key": KEY}, typesafe)["saved"], "typesafe"
        )

    def test_a_key_is_not_removed_from_an_env_file_git_could_commit(self):
        (self.root / ".env").write_text("OPENAI_API_KEY=%s\n" % KEY)
        (self.root / ".gitignore").unlink()
        self.settings.reload_file()
        self.assertTrue(next(e["in_file"] for e in key_setup.public(self.settings) if e["id"] == "openai"))
        with self.assertRaisesRegex(llm_setup.SetupError, "not listed in .gitignore"):
            key_setup.remove(self.settings, {"provider": "openai"})
        self.assertIn(KEY, (self.root / ".env").read_text())

    def test_unknown_providers_and_empty_keys_are_refused(self):
        with self.assertRaisesRegex(llm_setup.SetupError, "Choose a provider"):
            key_setup.save(self.settings, {"provider": "custom", "api_key": KEY})
        with self.assertRaisesRegex(llm_setup.SetupError, "Paste your Groq API key"):
            key_setup.save(self.settings, {"provider": "groq", "api_key": "  "})


class SetupRouteTests(unittest.TestCase):
    def test_setup_routes_are_post_only_so_they_need_the_session_token(self):
        for path in ("/api/keys/save", "/api/keys/remove", "/api/llm/models", "/api/llm/save", "/api/llm/remove"):
            self.assertIn(("POST", path), server.ROUTES)
            self.assertNotIn(("GET", path), server.ROUTES)


if __name__ == "__main__":
    unittest.main()
