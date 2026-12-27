"""Benchmark control markup and help. scripts/test_k2_bench_results_browser.py exercises the controls."""

import unittest

from test_5k_input_a11y_markup import Page

by_id = Page("bench").ids

NEW = {
    "bench-changed": ("input", {"aria-controls": "results", "type": "checkbox"}),
    "bench-markdown": ("button", {}),
    "bench-only": ("button", {}),
    "bench-match": ("button", {"type": "button"}),
    "bench-count": ("span", {"role": "status"}),
    "bench-reasons": ("div", {"aria-label": "Failure reasons"}),
    "bench-conditions": ("p", {}),
    "bench-heldout": ("p", {"role": "note"}),
}


class BenchMarkupTest(unittest.TestCase):
    def test_new_controls_exist_with_their_contracts(self):
        for element_id, (tag, attrs) in NEW.items():
            with self.subTest(element_id=element_id):
                self.assertIn(element_id, by_id)
                found = by_id[element_id]
                self.assertEqual(found["tag"], tag)
                for name, value in attrs.items():
                    self.assertEqual(found["attrs"].get(name), value)

    def test_every_described_control_has_its_help(self):
        for element_id in ("bench-changed", "bench-markdown", "bench-only", "bench-match", "bench-search"):
            with self.subTest(element_id=element_id):
                help_id = by_id[element_id]["attrs"].get("aria-describedby")
                self.assertEqual(help_id, f"{element_id}-help")
                self.assertIn("hidden", by_id[help_id]["attrs"])
                self.assertTrue(by_id[help_id]["text"].strip())

    def test_the_held_out_notice_starts_hidden(self):
        self.assertIn("hidden", by_id["bench-heldout"]["attrs"])


if __name__ == "__main__":
    unittest.main()
