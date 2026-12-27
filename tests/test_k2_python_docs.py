"""Second-thousand batch (08, python): the server API reference stays complete."""

import re
import unittest

from helpers import ROOT

import server
from jev import serving

DOC = ROOT / "docs" / "reference" / "server-api.md"


class ApiReferenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        text = DOC.read_text(encoding="utf-8")
        cls.documented = set(re.findall(r"`(GET|POST) (/api[^?`\s]*)", text))

    def test_every_route_is_documented_with_its_method(self):
        self.assertFalse(server.ROUTES.keys() - self.documented)

    def test_the_reference_names_no_route_the_server_lacks(self):
        self.assertFalse(self.documented - server.ROUTES.keys())

    def test_every_handler_says_what_it_does_in_the_index(self):
        index = serving.api_index(server.ROUTES, "test")
        missing = [item["path"] for item in index["endpoints"] if not item["about"]]
        self.assertEqual(missing, [])


if __name__ == "__main__":
    unittest.main()
