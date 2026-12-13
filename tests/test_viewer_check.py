"""The viewer check page (/viewer-check) and its clips: the local server serves the page and exactly
the clips and key from their documentation folder, the page's CSP lets it play clips held as blobs,
and the static demo copies the same files. Offline; scripts/test_viewer_check.mjs covers the page's
answers and scoring.
"""

import http.client
import unittest

import helpers  # noqa: F401

import server
from jev.config import PROJECT_ROOT, VIEWER_CHECK_DIR, VIEWER_CHECK_FILES, VIEWER_CHECK_URL
from scripts import build_demo
from test_backend_hardening import _start_test_server


class ViewerCheckServingTests(unittest.TestCase):
    def setUp(self):
        self.httpd = _start_test_server(self)

    def get(self, path):
        connection = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=5)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_the_page_is_served_with_a_policy_that_plays_blob_clips(self):
        self.assertEqual(server.PAGES["/viewer-check"], "viewer-check.html")
        status, headers, body = self.get("/viewer-check")
        self.assertEqual(status, 200)
        self.assertIn(b'<script type="module" src="/js/ui/viewer-check.js">', body)
        media = headers["Content-Security-Policy"].split("media-src ", 1)[1].split(";", 1)[0]
        self.assertEqual(media.split(), ["'self'", "blob:"])

    def test_the_clips_and_key_come_from_their_documentation_folder(self):
        self.assertEqual(VIEWER_CHECK_DIR, PROJECT_ROOT / "docs/validation/graphics-2026-12-12/recognition")
        self.assertEqual(len(VIEWER_CHECK_FILES), 9)
        for name in VIEWER_CHECK_FILES:
            with self.subTest(name=name):
                status, headers, body = self.get(f"/{VIEWER_CHECK_URL}{name}")
                self.assertEqual(status, 200)
                self.assertEqual(body, (VIEWER_CHECK_DIR / name).read_bytes())
                wanted = "video/mp4" if name.endswith(".mp4") else "application/json"
                self.assertEqual(headers["Content-Type"].split(";")[0], wanted)
                self.assertIn("ETag", headers)

    def test_nothing_else_in_the_folder_is_served(self):
        for name in ("README.md", "states.json", "compare.mp4", "../README.md", "I.mp4"):
            with self.subTest(name=name):
                self.assertEqual(self.get(f"/{VIEWER_CHECK_URL}{name}")[0], 404)


class ViewerCheckDemoTests(unittest.TestCase):
    def test_the_demo_has_the_page_and_copies_each_clip_once(self):
        self.assertEqual(
            build_demo.PAGES["viewer-check.html"],
            ("js/ui/viewer-check.js", "css/app.css", "css/arena.css", "css/viewer-check.css"),
        )
        self.assertEqual(build_demo.PAGE_TITLES["viewer-check.html"], "Viewer check · OpenStreetDrive")
        self.assertEqual(build_demo.ROUTE_PATHS["/viewer-check"], "./viewer-check.html")
        copied = {name: path for name, path in build_demo.EXTRA_ASSETS.items() if name.startswith(VIEWER_CHECK_URL)}
        self.assertEqual(
            copied,
            {
                f"{VIEWER_CHECK_URL}{name}": f"docs/validation/graphics-2026-12-12/recognition/{name}"
                for name in VIEWER_CHECK_FILES
            },
        )
        # (the static tree keeps no second copy of the clips)
        self.assertEqual(list((PROJECT_ROOT / "static").rglob("*.mp4")), [])
        self.assertLess(sum((PROJECT_ROOT / path).stat().st_size for path in copied.values()), 6_000_000)


if __name__ == "__main__":
    unittest.main()
