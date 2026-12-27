"""The app's modules joined into one script (jev/bundle.py): parsing, running, serving."""

from __future__ import annotations

import gzip
import http.client
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from helpers import ROOT, temp_dir

import server
from jev import bundle, preload
from test_backend_hardening import _start_test_server
from test_module_preload import LINK, write

NODE = shutil.which("node")
needs_node = unittest.skipUnless(
    NODE or os.environ.get("JEV_REQUIRE_NODE"), "Node is not on PATH (set JEV_REQUIRE_NODE to make this a failure)"
)


def node_process(*args: str, site: Path | None = None, timeout: int = 180):
    env = os.environ.copy()
    if site is not None:
        args = ("--import", "./scripts/bundled_modules.mjs", *args)
        env["BUNDLED_SITE"] = str(site)
    return subprocess.run(
        [NODE or "node", "--experimental-default-type=module", *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )


def run_node(code: str, *args: str, site: Path | None = None) -> str:
    done = node_process("--input-type=module", "-e", code, *args, site=site)
    if done.returncode:
        raise AssertionError(done.stderr[-3000:])
    return done.stdout


def replace_same_size(path, content):
    replacement = path.with_suffix(".tmp")
    replacement.write_text(content, encoding="utf-8")
    assert replacement.stat().st_size == path.stat().st_size
    shutil.copystat(path, replacement)
    replacement.replace(path)


def vlq(text: str) -> list[int]:
    """The numbers of one source map segment."""
    out, value, shift = [], 0, 0
    for character in text:
        digit = bundle._BASE64.index(character)
        value |= (digit & 31) << shift
        shift += 5
        if not digit & 32:
            out.append(-(value >> 1) if value & 1 else value >> 1)
            value = shift = 0
    return out


class CleanTests(unittest.TestCase):
    def test_comments_go_and_lines_stay(self):
        text, masked = bundle.clean("/* one\ntwo */ a(); // three\nb(); /* x */ c();\n")
        self.assertEqual(text, "\n a(); \nb();   c();\n")
        self.assertEqual(masked, text)

    def test_strings_templates_and_expressions_are_kept_but_masked(self):
        source = """const u = "https://x/* no */", r = /[/"`]\\/*x/g, d = a / b / c, t = `a ${f({ k: `//${n}` })} "b" // c`;\n"""
        text, masked = bundle.clean(source)
        self.assertEqual(text, source)
        self.assertEqual(len(masked), len(source))
        for hidden in ("https", "no", "//", "[/"):
            self.assertNotIn(hidden, masked)
        for code in ("const u", "a / b / c", "f({ k:", "n"):
            self.assertIn(code, masked)

    def test_an_unterminated_template_is_an_error(self):
        with self.assertRaisesRegex(bundle.BundleError, "unterminated"):
            bundle.clean("const a = `b")


class ModuleTests(unittest.TestCase):
    def test_imports_and_exports_are_read(self):
        module = bundle.Module(
            'import a, { b as c, d } from "./x.js";\nimport * as all from "./y.js";\nimport "./z.js";\n'
            'export { e, f as g } from "./w.js";\nexport * from "./v.js";\n'
            "export const h = 1,\n  i = [2, 3];\nexport async function j() {}\nexport class K {}\n"
            "const l = 4;\nexport { l, l as m };\nexport default l;\n"
        )
        self.assertEqual([item["from"] for item in module.imports], ["./x.js", "./y.js", "./z.js"])
        self.assertEqual(module.imports[0]["names"], [("b", "c"), ("d", "d"), ("default", "a")])
        self.assertEqual(module.reexports, [("./w.js", [("e", "e"), ("f", "g")]), ("./v.js", None)])
        self.assertEqual(
            module.exports,
            {"h": "h", "i": "i", "j": "j", "K": "K", "l": "l", "m": "l", "default": "__default"},
        )
        self.assertNotRegex(module.text, r"\b(?:import|export)\b")

    def test_only_the_members_a_namespace_import_reads_are_taken(self):
        def members(code):
            return bundle.Module('import * as THREE from "three";\n' + code).namespaces["THREE"]

        self.assertEqual(members("new THREE.Vector3(x.THREE.Other);\n"), ["Vector3"])
        # (a spread's dots are not a property access)
        self.assertEqual(members("f({ ...THREE.Lib.fog, ...THREE.Utils.clone(a) });\n"), ["Lib", "Utils"])
        self.assertIsNone(members("inspect(THREE);\n"))

    def test_unknown_syntax_is_refused(self):
        for source in (
            "export let changes = 1;\n",
            "export const { a } = b;\n",
            'import a from "./a.js" with { type: "json" };\n',
            "let a = 1;\nexport { a };\n",
            "let a, b;\nexport { c as a, b as d };\nconst c = 1;\n",
            "export const a = import.meta.dirname;\n",
            "export const a = import.meta;\n",
            "export const a = () => import('./b.json', { with: { type: 'json' } });\n",
            "export const a = {\n  import(b) {\n    return b;\n  },\n};\n",
        ):
            with self.subTest(source=source), self.assertRaises(bundle.BundleError):
                bundle.Module(source)


class BundlerTests(unittest.TestCase):
    PAGE = '<head><script type="importmap">{"imports": {"lib": "/vendor/lib.js"}}</script></head><script type="module" src="/js/main.js"></script>'
    FILES = {
        "index.html": PAGE,
        "vendor/lib.js": "export const PI = 3;\nexport function area(r) { return PI * r * r; }\n",
        "js/main.js": (
            'import * as lib from "lib";\nimport { even } from "./even.js";\nimport { ready } from "./waits.js";\n'
            'import "./effect.js";\n'
            "export const out = { area: lib.area(2), even: even(10), ready, order: globalThis.order, "
            'url: import.meta.url, worker: import.meta.resolve("./worker.js") };\n'
            'export const later = () =>\n  import(\n    "./later.js"\n  );\nexport const after = 1;\n'
            "export default function named() { return 1; }\n"
        ),
        # (two modules that import each other)
        "js/even.js": 'import { odd } from "./odd.js";\nexport function even(n) { return n === 0 || odd(n - 1); }\n',
        "js/odd.js": 'import { even } from "./even.js";\nexport const odd = (n) => n !== 0 && even(n - 1);\n',
        "js/waits.js": "export const ready = await Promise.resolve(7);\n",
        "js/effect.js": '(globalThis.order ??= []).push("effect");\nexport {};\n',
        "js/later.js": '(globalThis.order ??= []).push("later");\nexport { PI as pi } from "lib";\nexport * from "./even.js";\n',
        # (started by something else, as a page starts a worker: named, never imported)
        "js/worker.js": '(globalThis.order ??= []).push("worker");\nexport {};\n',
        "js/loose.js": "export const loose = 1;\n",
    }

    def setUp(self):
        temp = temp_dir(self)
        self.root, self.site = temp / "static", temp / "site"
        write(self.root, self.FILES)
        self.bundler = bundle.Bundler(self.root, ("index.html",))

    def write_site(self):
        joined = self.bundler.current()
        write(self.site, {name: data.decode() for name, data in joined.files().items()})
        return joined, (self.site / joined.path).parent

    @needs_node
    def test_joined_modules_run_as_they_would_apart(self):
        joined, shims = self.write_site()
        out = json.loads(
            run_node(
                "const base = process.argv[1];\n"
                "const main = await import(base + '/js/main.js');\n"
                "const before = [...main.out.order];\n"
                "const late = await main.later();\n"
                "const again = await import(base + '/js/later.js');\n"
                "console.log(JSON.stringify({ ...main.out, before, names: Object.keys(main), fn: main.default(),\n"
                "  late: Object.keys(late).sort(), pi: late.pi, same: again.even === late.even }));\n",
                shims.as_uri(),
            )
        )
        self.assertEqual((out["area"], out["even"], out["ready"], out["fn"]), (12, True, 7, 1))
        self.assertEqual(out["before"], ["effect"])  # (a lazy import runs when it is asked for)
        self.assertEqual(out["order"], ["effect", "later"])  # (and once)
        self.assertEqual(out["names"], ["after", "default", "later", "out"])
        self.assertEqual((out["late"], out["pi"], out["same"]), (["even", "pi"], 3, True))
        self.assertTrue(out["url"].endswith("/site/js/main.js"))
        # A module named with import.meta.resolve is joined too, so that a worker started from its shim
        # loads the one script. Its address is the module's own (which a page's import map sends to the
        # shim: Node has no such map), and naming it does not run it.
        self.assertIn("/js/worker.js", joined.modules)
        self.assertIn(f"b/{joined.hash}/js/worker.js", joined.files())
        self.assertTrue(out["worker"].endswith("/site/js/worker.js"))

    @needs_node
    def test_what_is_easy_to_get_wrong_runs_as_it_does_apart(self):
        """The same modules as files and joined: Node says what the right answer is."""
        files = {
            "index.html": '<head></head><script type="module" src="/js/main.js"></script>',
            "js/main.js": (
                'import "./order.js";\nimport { late, early } from "./cycle-a.js";\nimport * as lib from "./lib.js";\n'
                'import { aliases } from "./cycle-b.js";\n'
                'import { slashes } from "./slashes.js";\nimport { awaited } from "./awaits.js";\n'
                'import { passed } from "./passes.js";\nimport { picked } from "./picks.js";\n'
                "const failures = [];\n"
                'for (let i = 0; i < 2; i++) await import("./fails.js").catch((error) => failures.push(error.message));\n'
                'const name = "./lib.js";\nconst computed = await import(name), queried = await import("./lib.js?v=1");\n'
                "export const out = { order: globalThis.order, late, early, slashes, awaited, failures, picked,\n"
                "  aliases: aliases(),\n"
                '  lib: Object.keys(passed), computed: computed.one, queried: queried.one, text: "import.meta.url",\n'
                '  template: `import("./gone.js")`, one: lib.one };\n'
            ),
            # (an import and then a re-export run in that order)
            "js/order.js": 'import "./first.js";\nexport { second } from "./second.js";\n',
            "js/first.js": '(globalThis.order ??= []).push("first");\n',
            "js/second.js": '(globalThis.order ??= []).push("second");\nexport const second = 2;\n',
            # (two modules in a cycle: b reads a's constants and class while a is still running)
            "js/cycle-a.js": (
                'import { read, Again } from "./cycle-b.js";\nexport const base = 20;\nexport class Kept { size = 2; }\n'
                "export const x = 7;\n"
                "const hidden = 5;\nexport { hidden as shown };\nexport default [1, 2, 3];\n"
                "export const early = read();\nexport const late = new Again().base;\n"
            ),
            "js/cycle-b.js": (
                'import list, { base, Kept, shown, x as a, x as b, x as v } from "./cycle-a.js";\nexport { base };\n'
                "export const aliases = () => [a, b, v];\n"
                "export const read = () => base + new Kept().size + shown + list.length;\n"
                "export class Again { base = base; }\n"
            ),
            "js/lib.js": "export const one = 1;\nexport const two = 2;\n",
            "js/passes.js": 'import * as passed from "./lib.js";\nexport { passed };\n',
            "js/picks.js": 'export { picked } from "./pick-a.js";\nexport * from "./pick-b.js";\n',
            "js/pick-a.js": 'export const picked = "named";\n',
            "js/pick-b.js": 'export const picked = "starred";\n',
            "js/slashes.js": (
                "const a = 8, b = 2; let i = 4;\n"
                "const seen = /* a note */ /[//]/.test('/');\nlet after = 0;\n"
                "if (seen) /[/*]'/.test(\"/'\") && after++;\n"
                "const far =                              /\"\\/\\//.test('\"//');\n"
                "export const slashes = [seen, after, far, a /* over */ / b / 2, (a + b) / 5 / 2, i++ / 2 / 1, `${a / b}` / 2];\n"
            ),
            "js/awaits.js": (
                'import { tell } from "./waits.js";\nimport "./signal.js";\n'
                "const later = async (n) => await n;\nfunction* steps() { yield 1; }\n"
                "let found;\ntry {\n  found = await later(3);\n} catch {\n  found = 0;\n}\n"
                "for await (const n of steps()) found += n;\n"
                "export const awaited = [found, Math.max(await later(1), 2), tell];\n"
            ),
            # (waits for what the module imported after it does)
            "js/waits.js": "export const tell = await new Promise((done) => { globalThis.signal = done; });\n",
            "js/signal.js": 'globalThis.signal("told");\n',
            "js/fails.js": '(globalThis.order ??= []).push("fails");\nthrow new Error("fixture");\n',
        }
        write(self.root, files)
        _, shims = self.write_site()
        write(self.site, {"js/lib.js": files["js/lib.js"]})  # (for the addresses that are not the bundle's)
        show = "console.log(JSON.stringify((await import(process.argv[1])).out));"
        apart = json.loads(run_node(show, (self.root / "js/main.js").as_uri()))
        together = json.loads(run_node(show, (shims / "js/main.js").as_uri()))
        self.assertEqual(apart["early"], 30)
        self.assertEqual(apart["aliases"], [7, 7, 7])
        self.assertEqual(apart["failures"], ["fixture", "fixture"])
        self.assertEqual(together, apart)

    def test_a_name_that_is_not_there_is_refused(self):
        for changed, said in (
            ({"js/even.js": "export const evens = 1;\n"}, "/js/main.js imports even, which ./even.js does not export"),
            (
                {"js/later.js": 'export { gone } from "lib";\n'},
                "/js/later.js passes on gone, which is not exported",
            ),
            (
                {
                    "js/later.js": 'export * from "lib";\nexport * from "./waits.js";\n',
                    "js/waits.js": "export const ready = 1, PI = 4;\n",
                },
                "/js/later.js: two export \\* statements that both give PI",
            ),
        ):
            with self.subTest(said=said), self.assertRaisesRegex(bundle.BundleError, said):
                write(self.root, {**self.FILES, **changed})
                self.bundler.current()

    def test_a_failed_join_does_not_bring_back_the_old_script(self):
        first = self.bundler.current()
        write(self.root, {"js/later.js": "export let changes = 1;\n"})
        for _ in range(2):
            with self.assertRaises(bundle.BundleError):
                self.bundler.current()
        write(self.root, {"js/later.js": "export const mended = 1;\n"})
        self.assertNotEqual(self.bundler.current().hash, first.hash)

    def test_an_edit_changes_the_address_and_the_old_one_still_answers(self):
        first = self.bundler.current()
        self.assertIs(self.bundler.current(), first)
        replace_same_size(self.root / "vendor/lib.js", self.FILES["vendor/lib.js"].replace("PI = 3", "PI = 4"))
        second = self.bundler.current()
        self.assertNotEqual(first.path, second.path)
        for joined, expected in ((first, b"PI = 3"), (second, b"PI = 4")):
            code = self.bundler.asset("/" + joined.path)[0]
            self.assertEqual(code, joined.code)
            self.assertIn(expected, code)
        self.assertIsNone(self.bundler.asset("/b/0000000000000000/app.js"))
        self.assertIsNone(self.bundler.asset(f"/b/{second.hash}/js/loose.js"))

    def test_a_module_it_cannot_join_or_find_is_named(self):
        write(self.root, {"js/even.js": "export let even = 1;\n"})
        with self.assertRaisesRegex(bundle.BundleError, "/js/even.js: an exported variable that can change"):
            self.bundler.current()
        write(self.root, {"js/even.js": 'import "./gone.js";\nexport const even = 1;\n'})
        with self.assertRaisesRegex(bundle.BundleError, r"/js/even.js imports \./gone.js, which is not a file"):
            self.bundler.current()

        write(self.root, {"js/even.js": self.FILES["js/even.js"], "js/waits.js": 'import "./waits.js";\nawait 1;\n'})
        with self.assertRaisesRegex(bundle.BundleError, "/js/waits.js: a top-level await inside an import cycle"):
            self.bundler.current()

    def test_the_page_names_the_script_and_maps_the_modules_to_it(self):
        page = bundle.use_bundle(self.PAGE, self.bundler)
        joined = self.bundler.current()
        _, imports = preload.page_modules(page)
        shims = f"/b/{joined.hash}"
        self.assertEqual(
            imports,
            {
                "lib": f"{shims}/vendor/lib.js",
                "/js/": f"{shims}/js/",
                "/vendor/": f"{shims}/vendor/",
                "/js/loose.js": "/js/loose.js",  # (not in the bundle: still itself)
            },
        )
        self.assertIn(f'<link rel="modulepreload" href="/{joined.path}">', page)
        self.assertIn(f'src="{shims}/js/main.js"', page)
        self.assertEqual(page.count("importmap"), 1)

    def test_the_source_map_finds_the_line_in_the_file(self):
        joined = self.bundler.current()
        table = json.loads(joined.source_map())
        rows, source, line = [], 0, 0
        for row in table["mappings"].split(";"):
            if row:
                _, files, lines, _ = vlq(row)
                source, line = source + files, line + lines
            rows.append((table["sources"][source], line) if row else None)
        for at, text in enumerate(joined.code.decode().split("\n")):
            for url in ("/js/even.js", "/js/main.js", "/vendor/lib.js"):
                for number, original in enumerate(self.FILES[url[1:]].split("\n")):
                    if original.startswith("export") and original.partition(" ")[2] == text:
                        self.assertEqual(rows[at], (f"../..{url}", number))
                        rows[at] = "found"
        # (one of them after a call that the joined script has on a single line)
        self.assertGreaterEqual(rows.count("found"), 4)


class AppBundleTests(unittest.TestCase):
    """The app's own modules."""

    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.site = Path(temp.name)
        cls.bundle = bundle.write_site(cls.site)

    def test_every_page_is_joined(self):
        self.assertGreater(len(self.bundle.order), 400)
        for entry in ("/js/start.js", "/js/main.js", "/js/bench/main.js", "/js/lab/arena.js", "/js/ui/results.js"):
            self.assertIn(entry, self.bundle.modules)
        # (a drive worker starts from the joined script too: the page names its module, bench/drive-pool.js;
        # and so do the lawn worker, render/lawn.js, and the paint and shape workers, render/paint-ahead.js)
        workers = ("/js/bench/drive-worker.js", "/js/bench/drive-host.js", "/js/render/lawn-worker.js")
        painting = ("/js/render/paint-worker.js", "/js/render/shape-worker.js", "/js/paint/pictures.js")
        for started in (*workers, *painting):
            self.assertIn(started, self.bundle.modules)

    @needs_node
    def test_the_joined_modules_export_what_the_files_do(self):
        urls = [url for url in self.bundle.order if url.startswith(("/js/sim/", "/js/brain/", "/js/map/"))]
        self.assertGreater(len(urls), 100)
        errors = json.loads(
            run_node(
                "const [site, files, urls] = [process.argv[1], process.argv[2], JSON.parse(process.argv[3])];\n"
                "const kinds = (m) => Object.keys(m).sort().map((k) => k + ':' + typeof m[k]).join();\n"
                "const errors = [];\n"
                "for (const url of urls) {\n"
                "  try {\n"
                "    const file = kinds(await import(files + url)), joined = kinds(await import(site + url));\n"
                "    if (file !== joined) errors.push(url + ': exports differ');\n"
                "  } catch (error) { errors.push(url + ': ' + error); }\n"
                "}\n"
                "process.stdout.write(JSON.stringify(errors), () => process.exit(0));\n",
                (self.site / self.bundle.path).parent.as_uri(),
                (ROOT / "static").as_uri(),
                json.dumps(urls),
            )
        )
        self.assertFalse(errors, "\n".join(errors))

    @needs_node
    def test_a_recorded_drive_replays_on_the_joined_modules(self):
        done = node_process("scripts/test_replay.mjs", site=self.site, timeout=300)
        self.assertEqual(done.returncode, 0, done.stderr[-3000:])


class ServedBundleTests(unittest.TestCase):
    def setUp(self):
        self.httpd = _start_test_server(self)

    def get(self, path, **headers):
        with closing(http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=60)) as conn:
            conn.request("GET", path, headers={name.replace("_", "-"): value for name, value in headers.items()})
            response = conn.getresponse()
            return response, response.read()

    def test_the_app_pages_load_one_script_that_a_browser_keeps(self):
        browser = {"Accept_Encoding": "gzip", "Sec_Fetch_Dest": "script"}
        script = "/" + server._app_bundler().current().path
        self.assertRegex(script, r"^/b/[0-9a-f]{16}/app\.js$")
        for path in ("/", "/arena", "/bench", "/results"):
            response, page = self.get(path)
            self.assertEqual((response.status, response.getheader("Cache-Control")), (200, "no-store"))
            preloads = [url for url in LINK.findall(page.decode()) if url.partition("?")[0].endswith("/app.js")]
            self.assertEqual(preloads, [script], path)
        response, plain = self.get(script)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Cache-Control"), "private, max-age=31536000, immutable")
        self.assertIsNone(response.getheader("Content-Encoding"))
        response, packed = self.get(script, **browser)
        self.assertEqual(response.getheader("Content-Encoding"), "gzip")
        # (a drive worker asks for the script as a worker: the copy a browser kept for the page must do,
        # so the reply does not vary by what asks)
        self.assertEqual(response.getheader("Vary"), "Accept-Encoding")
        self.assertEqual(self.get(script, **{**browser, "Sec_Fetch_Dest": "worker"})[1], packed)
        self.assertEqual(gzip.decompress(packed), plain)
        self.assertLess(len(packed), len(plain) / 3)
        shim = script.replace("app.js", "js/main.js")
        response, data = self.get(shim)
        self.assertEqual(response.status, 200)
        self.assertIn(b'from "./../app.js"', data)
        self.assertEqual(self.get(script.replace("app.js", "js/nothing.js"))[0].status, 404)

    def serve_fixture(self):
        root = temp_dir(self)
        page = BundlerTests.PAGE.replace("</head>", '<link rel="stylesheet" href="/css/app.css"></head>')
        write(root, {**BundlerTests.FILES, "index.html": page, "css/app.css": "a{color:red}"})
        self.enterContext(patch.multiple(server, STATIC=root, _bundler=bundle.Bundler(root, ("index.html",))))
        return root

    def test_a_module_saved_after_the_page_loaded_is_found(self):
        root = self.serve_fixture()
        _, imports = preload.page_modules(self.get("/")[1].decode())
        self.assertRegex(imports["/js/"], r"^/b/[0-9a-f]{16}/js/$")
        self.assertNotIn("/js/agents/mine.js", imports)
        folder = imports["/js/"].removesuffix("/js/")
        write(root, {"js/agents/mine.js": "export default {};\n"})
        for address, target in (
            ("/js/agents/mine.js", "/js/agents/mine.js"),
            ("/js/agents/mine.js?v=2", "/js/agents/mine.js?v=2"),
            ("/js/main.js?v=2", "/js/main.js?v=2"),  # (in the bundle, but asked for as another copy)
            ("//js/agents/mine.js", "/js/agents/mine.js"),
        ):
            response, _ = self.get(folder + address)
            self.assertEqual((response.status, response.getheader("Location")), (307, target))
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
        self.assertEqual(self.get("/js/agents/mine.js")[1], b"export default {};\n")
        for address in ("//example.com/x.js", "/js/agents/../../../server.js", "/index.html", "/js/gone.js"):
            self.assertEqual(self.get(folder + address)[0].status, 404, address)
        self.assertEqual(self.get("/b/0000000000000000/js/agents/mine.js")[0].status, 404)

    def test_the_page_is_compressed_and_its_stylesheets_are_kept(self):
        response, packed = self.get("/", Accept_Encoding="gzip", Sec_Fetch_Dest="document")
        self.assertEqual(response.getheader("Content-Encoding"), "gzip")
        page = gzip.decompress(packed).decode()
        sheets = re.findall(r'<link rel="stylesheet" href="([^"]+)">', page)
        self.assertTrue(sheets and all("?v=" in sheet for sheet in sheets), sheets)
        response, data = self.get(sheets[0])
        self.assertEqual(data, (ROOT / "static" / "css" / "app.css").read_bytes())
        self.assertIn("immutable", response.getheader("Cache-Control"))

    def test_replacing_a_stylesheet_invalidates_its_old_url_even_with_the_same_size_and_mtime(self):
        root = self.serve_fixture()

        def sheet_url():
            return re.search(rb'href="(/css/app\.css\?v=[^"]+)"', self.get("/")[1])[1].decode()

        old = sheet_url()
        self.assertEqual(self.get(old)[1], b"a{color:red}")
        replace_same_size(root / "css/app.css", "a{color:tan}")
        new = sheet_url()
        self.assertNotEqual(new, old)
        response, data = self.get(new)
        self.assertEqual(data, b"a{color:tan}")
        self.assertIn("immutable", response.getheader("Cache-Control"))
        response, data = self.get(old)
        self.assertEqual((response.status, response.getheader("Cache-Control")), (200, "private, no-cache"))
        self.assertEqual(data, b"a{color:tan}")

    def test_a_page_falls_back_to_plain_modules(self):
        with (
            patch.object(bundle.Bundler, "current", side_effect=bundle.BundleError("fixture")),
            patch.object(server, "log") as log,
        ):
            response, page = self.get("/")
        self.assertEqual(response.status, 200)
        self.assertIn(b'href="/js/main.js"', page)
        self.assertNotIn(b"/b/", page)
        self.assertIn("fixture", log.call_args[0][0])


if __name__ == "__main__":
    unittest.main()
