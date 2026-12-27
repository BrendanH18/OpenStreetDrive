"""modulepreload hints (jev/preload.py): the modules a page loads as it starts, and where the links go."""

from __future__ import annotations

import http.client
import json
import os
import re
import shutil
import subprocess
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from helpers import ROOT, temp_dir

import server
from jev import preload
from test_backend_hardening import _start_test_server

LINK = re.compile(r'<link rel="modulepreload" href="([^"]+)">')
IMPORTS = {"three": "/vendor/three/build/three.module.js", "three/addons/": "/vendor/three/examples/jsm/"}

SOURCE = """// import commented from "./comment.js";
/** The module's purpose. */
import a from "./a.js";
import "./side-effect.js";
import * as ns from "./ns.js";
import b, { c as d } from "./b.js";
import {
  e,
  f,
} from "../e.js";
import three from 'three';
export { g } from "./g.js";
export * from "./star.js";
export * as all from "./all.js";
export { local };
export const later = await import("./awaited.js");
const lazy = () => import("./lazy.js");
function load() {
  import("./indented.js");
  return import.meta.url;
}
const text = "import x from './string.js'";
import("./top.js").then(() => {});
const helper = import("./helper.js");
"""
STATIC = ["./a.js", "./side-effect.js", "./ns.js", "./b.js", "../e.js", "three", "./g.js", "./star.js", "./all.js"]


def write(root: Path, files: dict[str, str]) -> None:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


class SpecifierTests(unittest.TestCase):
    def test_static_imports_and_reexports_in_source_order(self):
        self.assertEqual(preload.static_specifiers(SOURCE), STATIC)

    def test_top_level_dynamic_imports_also_load_at_startup(self):
        self.assertEqual(preload.startup_specifiers(SOURCE), [*STATIC, "./awaited.js", "./top.js", "./helper.js"])

    def test_resolution_follows_urls_and_the_import_map(self):
        for specifier, expected in {
            "./b.js": "/js/a/b.js",
            "../c.js": "/js/c.js",
            "../../../x.js": "/x.js",
            "/js/d.js": "/js/d.js",
            "three": IMPORTS["three"],
            "three/addons/utils/X.js": "/vendor/three/examples/jsm/utils/X.js",
            "lodash": None,
            "./q.js?v=1": None,
            "//cdn.example/x.js": None,
            "https://cdn.example/x.js": None,
        }.items():
            with self.subTest(specifier=specifier):
                self.assertEqual(preload.resolve(specifier, "/js/a/main.js", IMPORTS), expected)

    def test_page_lists_its_module_scripts_and_import_map(self):
        page = (
            '<head><script type="importmap">{"imports": {"three": "/vendor/t.js", "pkg/": "./lib/"}}</script></head>'
            '<body><script type="module" src="/js/start.js"></script><script src="/classic.js"></script>'
            "<script type=module src='app/x.js'></script><script type=\"module\">import './inline.js';</script>"
        )
        entries, imports = preload.page_modules(page, "/tests")
        self.assertEqual(entries, ["/js/start.js", "/app/x.js"])
        self.assertEqual(imports, {"three": "/vendor/t.js", "pkg/": "/lib/"})


class GraphTests(unittest.TestCase):
    def setUp(self):
        self.root = temp_dir(self) / "static"
        self.outside = self.root.parent / "secret.js"
        self.outside.write_text("export const secret = 1;\n", encoding="utf-8")
        write(
            self.root,
            {
                "js/start.js": 'import("./main.js").then((m) => m.boot());\nconst later = () => import("./lazy.js");\n',
                "js/main.js": 'import { a } from "./a.js";\nimport { b } from "./b.js";\nimport * as T from "three";\n'
                'import "./missing.js";\nimport "../../outside.js";\n',
                "js/a.js": 'import { b } from "./b.js";\nimport { deep } from "./deep/c.js";\n',
                "js/b.js": 'import { a } from "./a.js";\n',
                "js/deep/c.js": 'export const deep = 1;\nexport function more() {\n  return import("../lazy.js");\n}\n',
                "js/lazy.js": "export const lazy = 1;\n",
                "vendor/t.js": 'import { x } from "./core.js";\n',
                "vendor/core.js": "export const x = 1;\n",
            },
        )
        self.graph = preload.ModuleGraph(self.root)
        self.imports = {"three": "/vendor/t.js"}

    def test_closure_is_breadth_first_and_skips_lazy_and_missing_modules(self):
        self.assertEqual(
            self.graph.closure(["/js/start.js"], self.imports),
            ["/js/start.js", "/js/main.js", "/js/a.js", "/js/b.js", "/vendor/t.js", "/js/deep/c.js", "/vendor/core.js"],
        )

    def test_a_changed_module_is_read_again(self):
        self.assertNotIn("/js/lazy.js", self.graph.closure(["/js/start.js"], self.imports))
        (self.root / "js/b.js").write_text('import { a } from "./a.js";\nimport "./lazy.js";\n', encoding="utf-8")
        self.assertIn("/js/lazy.js", self.graph.closure(["/js/start.js"], self.imports))
        # An editor can also replace a file without changing its size or modification time.
        entry = self.root / "js/start.js"
        replacement = entry.with_suffix(".tmp")
        replacement.write_bytes(entry.read_bytes().replace(b"main.js", b"lazy.js"))
        shutil.copystat(entry, replacement)
        replacement.replace(entry)
        self.assertEqual(self.graph.closure(["/js/start.js"], self.imports), ["/js/start.js", "/js/lazy.js"])

    def test_only_module_files_inside_the_root_are_accepted(self):
        (self.root / "js/folder.js").mkdir()
        (self.root / "app.css").touch()
        self.assertIsNone(self.graph.file("/../secret.js"))
        self.assertIsNone(self.graph.file("/js/folder.js"))
        self.assertIsNone(self.graph.file("/app.css"))
        self.assertEqual(self.graph.file("/js/a.js"), (self.root / "js/a.js").resolve())

    def test_a_symlink_cannot_escape_the_root(self):
        try:
            (self.root / "js/link.js").symlink_to(self.outside)
        except (OSError, NotImplementedError):
            self.skipTest("symbolic links are unavailable")
        self.assertIsNone(self.graph.file("/js/link.js"))

    def test_hints_follow_the_import_map_at_the_end_of_the_head(self):
        page = (
            '<!doctype html>\n<html><head>\n<script type="importmap">{"imports": {"three": "/vendor/t.js"}}</script>\n'
            '<link rel="modulepreload" href="/js/a.js">\n<link rel="stylesheet" href="/css/app.css">\n</head>\n'
            '<body><script type="module" src="/js/start.js"></script></body></html>\n'
        )
        hinted = self.graph.add_hints(page)
        self.assertEqual(
            LINK.findall(hinted),
            ["/js/a.js", "/js/start.js", "/js/main.js", "/js/b.js", "/vendor/t.js", "/js/deep/c.js", "/vendor/core.js"],
        )
        self.assertGreater(hinted.index('href="/js/start.js"'), hinted.index("</script>"))
        self.assertGreater(hinted.index('href="/js/start.js"'), hinted.index("app.css"))
        self.assertLess(hinted.index('href="/vendor/core.js"'), hinted.index("</head>"))
        self.assertEqual(self.graph.add_hints(hinted), hinted)

    def test_import_map_in_the_body_comes_before_the_hints(self):
        page = (
            '<html><head></head><body><script type="importmap">{"imports": {"three": "/vendor/t.js"}}</script>'
            '<script type="module" src="/js/main.js"></script></body></html>'
        )
        hinted = self.graph.add_hints(page)
        self.assertLess(hinted.index("</script>"), hinted.index('href="/js/main.js"'))
        self.assertIn('href="/vendor/core.js"', hinted)

    def test_page_without_modules_is_unchanged(self):
        page = '<html><head></head><body><script src="/js/start.js"></script></body></html>'
        self.assertEqual(self.graph.add_hints(page), page)


class AppPageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.graph = preload.ModuleGraph(ROOT / "static")
        cls.pages = {
            url: cls.graph.page_preloads((ROOT / "static" / name).read_text(encoding="utf-8"), url)
            for url, name in server.PAGES.items()
        }

    def test_app_page_preloads_what_start_js_loads(self):
        urls = self.pages["/"]
        self.assertEqual(urls[:4], ["/js/start.js", "/js/ui/hud-look.js", "/js/ui/loading.js", "/js/main.js"])
        for url in (
            "/js/render/scene.js",
            "/js/sim/world.js",
            "/vendor/three/build/three.module.js",
            "/vendor/three/build/three.core.js",
            "/vendor/three/examples/jsm/utils/BufferGeometryUtils.js",
        ):
            self.assertIn(url, urls)
        self.assertGreater(len(urls), 100)
        # (main.js loads the drive timing panel only when asked)
        self.assertNotIn("/js/ui/drive-timing.js", urls)

    def test_every_page_preloads_existing_modules_once_entry_first(self):
        for url, urls in self.pages.items():
            with self.subTest(page=url):
                self.assertEqual(len(urls), len(set(urls)))
                entries, _ = preload.page_modules((ROOT / "static" / server.PAGES[url]).read_text(encoding="utf-8"))
                self.assertEqual(urls[: len(entries)], entries)
                for module in urls:
                    self.assertTrue((ROOT / "static" / module.lstrip("/")).is_file(), module)

    @unittest.skipUnless(
        shutil.which("node") or os.environ.get("JEV_REQUIRE_NODE"),
        "Node is not on PATH (set JEV_REQUIRE_NODE to make this a failure)",
    )
    def test_import_graph_reads_the_same_static_imports(self):
        # scripts/import_graph.mjs masks comments, strings and template literals before it reads
        # imports. From the same roots (each page's entries and the top-level dynamic imports the
        # hints follow) its static closure must be the hints' own modules, Three.js aside.
        roots = {}
        for url, urls in self.pages.items():
            entries, imports = preload.page_modules((ROOT / "static" / server.PAGES[url]).read_text(encoding="utf-8"))
            lazy = {
                preload.resolve(specifier, module, imports)
                for module in urls
                for specifier in preload.STARTUP_IMPORT.findall(
                    (ROOT / "static" / module.lstrip("/")).read_text(encoding="utf-8")
                )
            }
            roots[url] = sorted("static" + module for module in {*entries, *lazy} if module)
        script = (
            "import { buildGraph, closure } from %s;\n"
            "const graph = buildGraph();\n"
            "const roots = JSON.parse(process.argv[1]);\n"
            "const out = {};\n"
            "for (const [page, start] of Object.entries(roots))\n"
            "  out[page] = [...closure(graph, start, { dynamic: false })].sort();\n"
            "console.log(JSON.stringify(out));\n"
        ) % json.dumps((ROOT / "scripts" / "import_graph.mjs").as_uri())
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", script, json.dumps(roots)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=120,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        graph = json.loads(proc.stdout)
        for url, urls in self.pages.items():
            with self.subTest(page=url):
                ours = sorted("static" + module for module in urls if not module.startswith("/vendor/"))
                self.assertEqual(ours, graph[url])


class ServedPageTests(unittest.TestCase):
    def setUp(self):
        self.httpd = _start_test_server(self)

    def get(self, path):
        with closing(http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=5)) as conn:
            conn.request("GET", path)
            response = conn.getresponse()
            return response, response.read().decode()

    def test_plain_pages_carry_hints_after_the_nonced_import_map(self):
        # (the app's pages load their modules joined, tests/test_bundle.py; ?modules=1 asks for the files)
        response, page = self.get("/?modules=1")
        self.assertEqual(response.status, 200)
        urls = LINK.findall(page)
        self.assertEqual(urls[0], "/js/start.js")
        self.assertIn("/js/main.js", urls)
        nonce = re.search(r'<script type="importmap" nonce="([^"]+)">', page)[1]
        self.assertIn("'nonce-%s'" % nonce, response.getheader("Content-Security-Policy"))
        self.assertIn("script-src 'self'", response.getheader("Content-Security-Policy"))
        self.assertLess(page.index("</script>"), page.index('rel="modulepreload"'))
        self.assertLess(page.index('rel="modulepreload"'), page.index('name="jev-csrf"'))
        self.assertLess(page.index('name="jev-csrf"'), page.index("</head>"))
        for path, entry in (("/bench?modules=1", "/js/bench/main.js"), ("/tests", "/tests/tests.js")):
            with self.subTest(path=path):
                self.assertEqual(LINK.findall(self.get(path)[1])[0], entry)

    def test_page_is_served_without_hints_when_they_cannot_be_worked_out(self):
        with (
            patch.object(preload.ModuleGraph, "add_hints", side_effect=ValueError("fixture")),
            patch.object(server, "log") as log,
        ):
            response, page = self.get("/?modules=1")
        self.assertEqual(response.status, 200)
        self.assertEqual(LINK.findall(page), [])
        self.assertIn('name="jev-csrf"', page)
        log.assert_called_once()


if __name__ == "__main__":
    unittest.main()
