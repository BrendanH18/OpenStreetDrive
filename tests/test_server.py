import http.client
from concurrent.futures import ThreadPoolExecutor
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import server
from jev import serving
from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.cache import write_json
from jev.osm.pack import pack_path, synthetic_pack
from jev.osm.parks import parks_path


class StaticServerTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(tmp).resolve()
        self.static = self.root / "static"
        self.static.mkdir()
        (self.static / "nested").mkdir()
        (self.static / "nested" / "app.js").write_text("export const ready = true;")
        (self.static / "asset.unknown-type").write_bytes(b"asset")
        for page in server.PAGES.values():
            file = self.static / page
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('<html><head><script type="importmap">{}</script></head><body>Home</body></html>')
        private = self.root / "static-private"
        private.mkdir()
        (private / "secret.txt").write_text("private fixture")
        (self.root / ".env").write_text("private fixture")
        (self.static / "outside.txt").symlink_to(private / "secret.txt")
        (self.static / "outside-dir").symlink_to(private, target_is_directory=True)
        (self.static / "inside.js").symlink_to(self.static / "nested" / "app.js")
        self.enterContext(patch.object(server, "STATIC", self.static))

        class QuietHandler(server.Handler):
            def log_message(self, _fmt, *_args):
                pass

        self.httpd = server.LocalServer(("127.0.0.1", 0), QuietHandler)
        self.addCleanup(self.httpd.server_close)
        QuietHandler.port = self.httpd.server_port
        thread = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.httpd.shutdown)

    def get(self, path):
        connection = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=2)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_static_assets_and_internal_symlinks_are_served(self):
        for path in ("/nested/app.js", "/inside.js", "/nested/../nested/app.js"):
            with self.subTest(path=path):
                status, headers, body = self.get(path)
                self.assertEqual(status, 200)
                self.assertEqual(body, b"export const ready = true;")
                self.assertIn("javascript", headers["Content-Type"])
                self.assertTrue(headers["Content-Type"].endswith("; charset=utf-8"))
                self.assertEqual(int(headers["Content-Length"]), len(body))

    def test_cold_module_download_burst_serves_every_asset(self):
        with ThreadPoolExecutor(max_workers=32) as pool:
            responses = list(pool.map(self.get, ["/nested/app.js"] * 64))
        for status, headers, body in responses:
            self.assertEqual(status, 200)
            self.assertEqual(body, b"export const ready = true;")
            self.assertEqual(int(headers["Content-Length"]), len(body))

    def test_traversal_and_external_symlinks_are_not_served(self):
        for path in (
            "/../static-private/secret.txt",
            "/nested/../../static-private/secret.txt",
            "/../.env",
            "/outside.txt",
            "/outside-dir/secret.txt",
            "/missing.txt",
            "/nested",
        ):
            with self.subTest(path=path):
                status, _headers, body = self.get(path)
                self.assertEqual(status, 404)
                self.assertNotIn(b"private fixture", body)

    def test_static_root_can_be_a_symlink(self):
        alias = self.root / "public"
        alias.symlink_to(self.static, target_is_directory=True)
        with patch.object(server, "STATIC", alias):
            status, _headers, body = self.get("/nested/app.js")
            self.assertEqual(status, 200)
            self.assertEqual(body, b"export const ready = true;")
            self.assertEqual(self.get("/../static-private/secret.txt")[0], 404)

    def test_page_keeps_session_token_and_csp_nonce(self):
        for path in server.PAGES:
            with self.subTest(path=path):
                status, headers, body = self.get(path)
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], "text/html; charset=utf-8")
                self.assertIn(('content="%s"' % server.SESSION_TOKEN).encode(), body)
                csp = headers["Content-Security-Policy"]
                nonce = csp.split("'nonce-", 1)[1].split("'", 1)[0]
                script_src = csp.split("script-src ", 1)[1].split(";", 1)[0]
                self.assertEqual(script_src.split(), ["'self'", "'nonce-%s'" % nonce])
                self.assertIn(('nonce="%s"' % nonce).encode(), body)

    def test_unknown_mime_type_uses_binary_fallback(self):
        status, headers, body = self.get("/asset.unknown-type")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/octet-stream")
        self.assertEqual(body, b"asset")

    def test_mime_type_cannot_inject_response_headers(self):
        for line_break in ("\r", "\n", "\r\n"):
            with self.subTest(line_break=repr(line_break)):
                mime_type = "text/plain" + line_break + "X-Injected: yes"
                with patch.dict(server.mimetypes.types_map, {".js": mime_type}):
                    status, headers, body = self.get("/nested/app.js")
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], "application/octet-stream")
                self.assertNotIn("X-Injected", headers)
                self.assertEqual(body, b"export const ready = true;")


if __name__ == "__main__":
    unittest.main()


class BenchRunStoreTests(unittest.TestCase):
    def test_browser_save_accepts_custom_and_versionless_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            runs = root / "runs"
            with patch.multiple(server, RUNS_DIR=runs, PROJECT_ROOT=root):
                body = {"config": {"brain": "rules"}, "summary": {}, "results": [{"id": "s1-1"}]}
                with self.assertRaisesRegex(server.BadRequest, "custom suite"):
                    server.api_bench_save(
                        dict(body, suite_version="v1", results=[{"id": "s1-1", "suite_version": "v1"}]), {}
                    )
                self.assertFalse(runs.exists())
                for payload in (
                    body,
                    dict(body, suite_version="custom", results=[{"id": "s1-1", "suite_version": "custom"}]),
                ):
                    saved = server.api_bench_save(payload, {})
                    full = server.api_bench_runs({}, {"name": [saved["name"]]})
                    self.assertEqual(full.get("suite_version"), payload.get("suite_version"))
                    self.assertEqual(full["results"], payload["results"])
                    listed = next(r for r in server.api_bench_runs({}, {})["runs"] if r["name"] == saved["name"])
                    self.assertEqual(listed["suite_version"], payload.get("suite_version", "legacy"))


class RecordingStoreTests(unittest.TestCase):
    """Model recordings (static/js/brain/recording.js) are saved and read back like benchmark runs."""

    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.dir = Path(tmp) / "recordings"
        self.enterContext(patch.object(server, "RECORDINGS_DIR", self.dir))
        self.enterContext(patch.object(server, "PROJECT_ROOT", Path(tmp)))

    def recording(self, driver="llm:stub"):
        return {
            "format": server.RECORDING_FORMAT,
            "header": {"driver": driver, "model": "stub-1"},
            "drives": {"s1-1": {"0123456789abcdef": [{"timeout": True}]}},
            "results": {"s1-1": {"pass": True}},
        }

    def test_save_list_and_load(self):
        saved = server.api_recording_save(self.recording(), {})
        self.assertTrue(saved["name"].endswith("-llm-stub"))
        self.assertTrue(saved["saved"].startswith("recordings/"))
        listed = server.api_recordings({}, {})["recordings"]
        self.assertEqual([r["name"] for r in listed], [saved["name"]])
        self.assertEqual(listed[0]["drives"], ["s1-1"])
        full = server.api_recordings({}, {"name": [saved["name"]]})
        self.assertEqual(full["drives"]["s1-1"]["0123456789abcdef"], [{"timeout": True}])
        self.assertEqual(full["results"], {"s1-1": {"pass": True}})
        text = (self.dir / ("%s.json" % saved["name"])).read_text()
        self.assertIn('\n   "0123456789abcdef": [{"timeout":true}]\n', text)

    def test_rejects_other_shapes_and_unknown_names(self):
        with self.assertRaises(server.BadRequest):
            server.api_recording_save({**self.recording(), "format": "other"}, {})
        for drives in ([], {"s1-1": []}, {"s1-1": {"key": {"timeout": True}}}):
            with self.assertRaises(server.BadRequest):
                server.api_recording_save({**self.recording(), "drives": drives}, {})
        for name in ["missing", "../secret", ""]:
            if name:
                with self.assertRaises(server.BadRequest):
                    server.api_recordings({}, {"name": [name]})
        self.assertEqual(server.api_recordings({}, {}), {"recordings": []})

    def test_rejects_suite_version_on_a_legacy_manifest(self):
        tape = self.recording()
        tape["header"].update(
            suite_version="legacy", manifest={"format": "jev-run-manifest/1", "suite_version": "legacy"}
        )
        tape["results"]["s1-1"]["suite_version"] = "legacy"
        with self.assertRaisesRegex(server.BadRequest, "must agree on suite_version"):
            server.api_recording_save(tape, {})


class ResultsApiTests(unittest.TestCase):
    def test_serves_the_committed_results(self):
        data = server.api_results({}, {})
        self.assertEqual(data["format"], "jev-results/1")
        self.assertIn("/results", server.PAGES)

    def test_missing_file_is_a_clear_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(server, "RESULTS_FILE", Path(tmp) / "results.json"):
                with self.assertRaises(server.BadRequest):
                    server.api_results({}, {})

    def test_the_reply_follows_its_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "results.json"
            path.write_text('{"format": "jev-results/1", "made": 1}')
            with (
                patch.object(server, "RESULTS_FILE", path),
                patch.object(server, "_load_saved_object", wraps=server._load_saved_object) as load,
            ):
                first = server.api_results({}, {})
                self.assertIs(server.api_results({}, {}), first)
                self.assertEqual(load.call_count, 1)
                path.write_text('{"format": "jev-results/1", "made": 2}')
                self.assertEqual(server.api_results({}, {})["made"], 2)
                path.write_text("{")
                with self.assertRaisesRegex(server.BadRequest, "unreadable"):
                    server.api_results({}, {})
                path.unlink()
                with self.assertRaises(server.NotFound):
                    server.api_results({}, {})


class MapListTests(unittest.TestCase):
    """The map list of /api/maps: read once for each state of the maps folder, and ahead of its first request."""

    def test_an_unlistable_folder_can_still_have_readable_packs(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(server, "MAPS_DIR", Path(tmp)):
            self.assertIs(server.api_maps({}, {}), server.api_maps({}, {}))
            pack = pack_path(Path(tmp), PRESET_BBOXES["kitsilano"])
            with patch("jev.maps.os.listdir", side_effect=PermissionError):
                before = server.api_maps({}, {})
                pack.write_text(json.dumps(synthetic_pack()))
                after = server.api_maps({}, {})
            self.assertFalse(any(item["cached"] for item in before["maps"]))
            self.assertTrue(any(item["id"] == "kitsilano" and item["cached"] for item in after["maps"]))

    def test_the_list_follows_every_file_it_is_read_from(self):
        kitsilano = PRESET_BBOXES["kitsilano"]
        with tempfile.TemporaryDirectory() as tmp:
            maps = Path(tmp)
            pack = pack_path(maps, kitsilano)
            pack.write_text(json.dumps(synthetic_pack()))
            built = json.loads(parks_path(MAPS_DIR, kitsilano).read_text())
            with (
                patch.object(server, "MAPS_DIR", maps),
                patch.object(server, "catalog", wraps=server.catalog) as read,
            ):

                def listed():
                    return next(item for item in server.api_maps({}, {})["maps"] if item["id"] == "kitsilano")

                plain = listed()
                self.assertEqual((plain["cached"], plain["layers"], plain["parks"]), (True, [], []))
                self.assertIs(server.api_maps({}, {}), server.api_maps({}, {}))
                self.assertEqual(read.call_count, 1)

                write_json(parks_path(maps, kitsilano), built)
                with_parks = listed()
                self.assertEqual(with_parks["layers"], ["parks"])
                self.assertTrue(with_parks["parks"])
                write_json(parks_path(maps, kitsilano), {**built, "areas": []})
                self.assertEqual(listed()["parks"], [])

                pack.write_text(json.dumps({**synthetic_pack(), "buildings": []}))
                self.assertEqual(listed()["stats"]["buildings"], 0)
                pack.unlink()
                self.assertFalse(listed()["cached"])
                self.assertEqual(read.call_count, 5)

    def test_a_kept_reply_is_made_once_for_whoever_asks_together(self):
        kept, made = serving.KeptReply(), []
        together = threading.Barrier(4)

        def build():
            made.append(1)
            time.sleep(0.05)
            return {"made": len(made)}

        def ask(_):
            together.wait()
            return kept.get("as it is", build)

        with ThreadPoolExecutor(max_workers=4) as pool:
            replies = list(pool.map(ask, range(4)))
        self.assertEqual(len({id(reply) for reply in replies}), 1)
        self.assertEqual((replies[0], replies[0].data), ({"made": 1}, b'{"made": 1}'))
        with self.assertRaises(OSError):
            kept.get("changed", Mock(side_effect=OSError("unreadable")))
        self.assertEqual(kept.get("changed", build), {"made": 2})

    def test_the_server_reads_the_list_ahead_after_joining_the_script(self):
        done = []
        with (
            patch.object(server, "_warm_bundle", side_effect=lambda: done.append("joined")),
            patch.object(server, "_warm_maps", side_effect=lambda: done.append("read")),
        ):
            server._warm_up()
        self.assertEqual(done, ["joined", "read"])

    def seconds_before_reading(self, totals):
        """How long the list waits to be read when the server has answered `totals` requests by the end of each second."""
        waited = []
        stats = SimpleNamespace(total=0)

        def second(_seconds):
            read.assert_not_called()
            waited.append(1)
            stats.total = totals[len(waited) - 1]

        with (
            patch.object(server, "_request_stats", stats),
            patch.object(server, "api_maps", return_value=serving.JsonReply({})) as read,
        ):
            server._warm_maps(sleep=second)
            read.assert_called_once()
        return len(waited)

    def test_the_list_is_read_once_a_second_has_passed_without_a_request(self):
        self.assertEqual(self.seconds_before_reading([0]), 1)
        self.assertEqual(self.seconds_before_reading([4, 9, 12, 12]), 4)

    def test_a_server_that_is_always_asked_something_still_reads_the_list(self):
        self.assertEqual(self.seconds_before_reading(range(1, 20)), 10)
