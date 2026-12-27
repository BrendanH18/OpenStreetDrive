"""The arena and leaderboard pages and their scripts agree (second-thousand batch, lab-arena).

Every element id that static/js/lab/arena.js, static/js/ui/results.js, static/js/bench/main.js or
static/js/ui/viewer-check.js looks up by a literal selector exists in its page, and every form
control has a name from a label, ARIA or button text. Offline, reads files only.
"""

import re
import unittest
from pathlib import Path

from test_5k_input_a11y_markup import Page

ROOT = Path(__file__).resolve().parent.parent
PAGES = {
    "arena": "static/js/lab/arena.js",
    "results": "static/js/ui/results.js",
    "bench": "static/js/bench/main.js",
    "viewer-check": "static/js/ui/viewer-check.js",
}
# $("#id"), $('#id'), $(`#id`) and document.getElementById("id"), with a literal id.
LOOKUP = re.compile(r"""\$\(\s*["'`]#([A-Za-z][\w-]*)["'`]|getElementById\(\s*["'`]([A-Za-z][\w-]*)["'`]\s*\)""")


class FormPage(Page):
    def handle_data(self, data):
        # Options and textarea values must not supply the wrapping label's text.
        if not any(node["tag"] in ("select", "textarea") for node in self.stack):
            super().handle_data(data)


class LabArenaPages(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pages = {name: FormPage(name) for name in PAGES}

    def test_scripts_look_up_only_ids_their_page_has(self):
        for name, script in PAGES.items():
            source = (ROOT / script).read_text(encoding="utf-8")
            wanted = {a or b for a, b in LOOKUP.findall(source)}
            with self.subTest(page=name, script=script):
                self.assertTrue(wanted, script)
                self.assertEqual(sorted(wanted - self.pages[name].ids.keys()), [])

    def test_every_form_control_has_an_accessible_name(self):
        for name, page in self.pages.items():
            labels = {
                node["attrs"]["for"]: node
                for node in page.elements
                if node["tag"] == "label" and node["attrs"].get("for")
            }
            controls = [
                node
                for node in page.elements
                if node["tag"] in ("input", "select", "textarea", "button", "progress")
                and node["attrs"].get("type") != "hidden"
            ]
            self.assertTrue(controls, name)
            for node in controls:
                attrs = node["attrs"]
                with self.subTest(page=name, control=attrs.get("id") or attrs.get("value") or node["tag"]):
                    if "aria-labelledby" in attrs:
                        refs = attrs["aria-labelledby"].split()
                        self.assertTrue(refs, "empty aria-labelledby")
                        for ref in refs:
                            self.assertIn(ref, page.ids)
                            self.assertTrue(page.ids[ref]["text"].strip(), f"empty label #{ref}")
                    elif "aria-label" in attrs:
                        self.assertTrue(attrs["aria-label"].strip(), "empty aria-label")
                    elif node["tag"] == "button":
                        self.assertTrue(node["text"].strip(), "empty button")
                    else:
                        label = node["parent"]
                        while label and label["tag"] != "label":
                            label = label["parent"]
                        if not label or "for" in label["attrs"]:
                            label = labels.get(attrs.get("id"))
                        self.assertTrue(label and label["text"].strip(), "missing or empty label")

    def test_the_arena_page_has_the_batch_controls(self):
        ids = self.pages["arena"].ids
        for wanted in (
            "arena-plan",
            "arena-repeat",
            "arena-rerun-failed",
            "arena-unfinished",
            "arena-run-description",
            "arena-summary-csv",
            "arena-filter-map",
            "arena-filter-failure",
            "arena-filter-split",
            "arena-filter-changed",
            "arena-copy-view",
            "arena-totals",
        ):
            self.assertIn(wanted, ids)

    def test_arena_and_results_styles_use_the_shared_colour_tokens(self):
        # (the tokens of static/css/app.css, which high-contrast mode lifts; the arena's background
        # gradient, the leaderboard's white and two translucent tints are the only literal colours)
        allowed = {"#193a34", "#fff", "rgba(131, 217, 196, 0.16)", "rgba(255, 119, 119, 0.18)"}
        tokens = set(re.findall(r"^\s*(--[\w-]+):", (ROOT / "static/css/app.css").read_text(encoding="utf-8"), re.M))
        for sheet in ("static/css/arena.css", "static/css/results.css"):
            css = (ROOT / sheet).read_text(encoding="utf-8")
            literals = set(re.findall(r"#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)", css))
            with self.subTest(sheet=sheet):
                self.assertEqual(sorted(literals - allowed), [], f"{sheet} has colour literals")
                used = set(re.findall(r"var\((--[\w-]+)\)", css))
                self.assertEqual(sorted(used - tokens), [], f"{sheet} uses undefined tokens")


if __name__ == "__main__":
    unittest.main()
