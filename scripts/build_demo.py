#!/usr/bin/env python3
"""Build a self-contained Rules-only browser demo for GitHub Pages using the standard library."""

from __future__ import annotations
import argparse
import functools
import hashlib
import json
import math
import os
import re
import shutil
import sys
import stat
import tempfile
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from jev import VERSION, bundle
from jev.config import MAPS_DIR, PRESET_BBOXES, PROJECT_ROOT, VIEWER_CHECK_DIR, VIEWER_CHECK_FILES, VIEWER_CHECK_URL
from jev.maps import catalog
from jev.preload import STARTUP_IMPORT, STATIC_IMPORT, ModuleGraph
from jev.osm.pack import pack_path
from jev.osm.bus_lanes import load_buslanes
from jev.osm.restrictions import load_restrictions
from jev.osm.calming import load_calming
from jev.osm.contraflow import load_contraflow
from jev.osm.crossings import load_crossings
from jev.osm.driveways import load_driveways
from jev.osm.parcels import load_parcels
from jev.osm.parks import load_parks
from jev.osm.bridges import load_bridges
from jev.osm.coast import load_coast
from jev.osm.rail import load_rail
from jev.osm.scrambles import load_scrambles
from jev.osm.transit import load_transit
from jev.osm.zones import load_zones
from scripts.demo_doc_links import check_paths, emit_findings


DEMO_URL = "https://brendanh18.github.io/OpenStreetDrive/"

PAGES = {
    "index.html": ("js/start.js", "css/app.css", "css/lab.css"),
    "bench.html": ("js/bench/main.js", "css/app.css", "css/bench.css"),
    "arena.html": ("js/lab/arena.js", "css/app.css", "css/arena.css"),
    "results.html": ("js/ui/results.js", "css/app.css", "css/arena.css", "css/results.css"),
    "viewer-check.html": ("js/ui/viewer-check.js", "css/app.css", "css/arena.css", "css/viewer-check.css"),
}
ROUTE_PATHS = {"/": "./", **{f"/{page[:-5]}": f"./{page}" for page in PAGES if page != "index.html"}}
LAYERS = {
    "transit": load_transit,
    "crossings": load_crossings,
    "zones": load_zones,
    "rail": load_rail,
    "buslanes": load_buslanes,
    "restrictions": load_restrictions,
    "calming": load_calming,
    "scrambles": load_scrambles,
    "contraflow": load_contraflow,
    "driveways": load_driveways,
    "parks": load_parks,
    "bridges": load_bridges,
    "coast": load_coast,
    "parcels": load_parcels,
}
COPY_SUFFIXES = {"js": ".js", "css": ".css", "vendor": ".js", "replays": ".json"}
VENDOR_TEXT_FILES = {"LICENSE", "README.md"}
EXTRA_ASSETS = {
    "favicon.svg": "static/favicon.svg",
    "data/recorded-decisions.json": "static/data/recorded-decisions.json",
    "assets/social.jpg": "docs/readme/social.jpg",
    "assets/west-8th.jpg": "static/assets/west-8th.jpg",
    "assets/west-8th-rain.jpg": "static/assets/west-8th-rain.jpg",
    "LICENSE": "LICENSE",
    # The viewer check's clips and key, copied from their documentation folder (about 5.3 MB).
    **{
        f"{VIEWER_CHECK_URL}{name}": (VIEWER_CHECK_DIR / name).relative_to(PROJECT_ROOT).as_posix()
        for name in VIEWER_CHECK_FILES
    },
}
ATTRIBUTION = (
    "Map data © OpenStreetMap contributors, ODbL 1.0. https://www.openstreetmap.org/copyright\n"
    "Contains information licensed under the Open Government Licence – Vancouver. https://opendata.vancouver.ca/pages/licence/\n"
    "Three.js: MIT, see vendor/three/LICENSE. Jev FSD: MIT.\n"
)
REQUIRED_ASSETS = (".nojekyll", *EXTRA_ASSETS, "ATTRIBUTION.txt", "vendor/three/LICENSE")
# What each page is called where a link to it is shared (og:title).
PAGE_TITLES = {
    "index.html": "OpenStreetDrive",
    "bench.html": "Benchmark · OpenStreetDrive",
    "arena.html": "Agent arena · OpenStreetDrive",
    "results.html": "Results · OpenStreetDrive",
    "viewer-check.html": "Viewer check · OpenStreetDrive",
}
# GitHub refuses a file over 100 MB and asks that a Pages site stay under 1 GB.
MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_SITE_BYTES = 1_000_000_000
COMMIT = re.compile(r"[0-9a-f]{40}")
_bundler_for = functools.cache(bundle.Bundler)


def bundler() -> bundle.Bundler:
    """Joins the modules of the pages in static/ into one script, as server.py does (jev/bundle.py)."""
    return _bundler_for(ROOT / "static")


@functools.lru_cache(maxsize=1)
def bundle_files(joined: bundle.Bundle) -> dict[str, bytes]:
    return joined.files()


def page_bundle(page: str) -> bundle.PageModules | None:
    """The script addresses, preload hints and import map a bundled page must carry, as the demo has them."""
    if page not in bundle.PAGES:
        return None
    found = bundle.page_bundle(read_text(ROOT / "static" / page), bundler())
    return bundle.PageModules(
        {rebase_url(entry): rebase_url(served) for entry, served in found.entries.items()},
        [rebase_url(url) for url in found.preloads],
        {rebase_url(name): rebase_url(url) for name, url in found.imports.items()},
    )


def page_url(page: str) -> str:
    return DEMO_URL if page == "index.html" else f"{DEMO_URL}{page}"


def sitemap() -> str:
    urls = "".join(f"  <url><loc>{page_url(page)}</loc></url>\n" for page in PAGES)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n'
    )


def robots() -> str:
    return f"User-agent: *\nAllow: /\nSitemap: {DEMO_URL}sitemap.xml\n"


def not_found_page() -> str:
    """The page for an address the demo does not have. It is served from any depth, so its links are absolute."""
    links = "".join(f'<li><a href="{page_url(page)}">{PAGE_TITLES[page].split(" · ")[0]}</a></li>' for page in PAGES)
    return (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<meta name="robots" content="noindex">\n<title>Page not found · OpenStreetDrive</title>\n'
        "<style>body{font:16px/1.6 system-ui,sans-serif;max-width:40rem;margin:15vh auto;padding:0 1.5rem;"
        "background:#0b1014;color:#e8eef2}a{color:#83d9c4}</style>\n</head>\n<body>\n<main>\n"
        "<h1>This page is not part of the demo.</h1>\n"
        "<p>The address may be from the local app, which serves <code>/bench</code>, <code>/arena</code>, "
        "<code>/results</code> and <code>/viewer-check</code> without <code>.html</code>. The demo's pages are:</p>\n"
        f"<ul>{links}</ul>\n</main>\n</body>\n</html>\n"
    )


# Files the build writes besides the pages and the data: what crawlers read, and the page GitHub
# Pages serves for an address that does not exist.
SITE_FILE_TEXT = {"sitemap.xml": sitemap, "robots.txt": robots, "404.html": not_found_page}
SITE_FILES = tuple(SITE_FILE_TEXT)


def build_commit(value: str | None) -> str | None:
    """The commit a build names: a full hash, or none."""
    if value is None or value == "":
        return None
    if not COMMIT.fullmatch(value):
        raise ValueError("--commit takes a full 40-character commit hash")
    return value


ALIASES = {"three": "./vendor/three/build/three.module.js", "three/addons/": "./vendor/three/examples/jsm/"}
# The project uses static import/export declarations (STATIC_IMPORT) and literal lazy imports. A module
# that something else starts, as a page starts a worker, is named the same way: import.meta.resolve("./x.js").
LAZY_IMPORT = re.compile(r"""\bimport(?:\.meta\.resolve)?\(\s*['"]([^'"\n]+)['"]\s*\)""")
ASSET_URL = re.compile(r"""url\(\s*(?:'([^']*)'|"([^"]*)"|([^\s)]+))\s*\)""", re.I)
CSS_IMPORT = re.compile(r"""@import\s*['"]([^'"\n]+)['"]""", re.I)
URL_ATTR = re.compile(r"""(\b(?:src|href|action|poster)\s*=\s*)(["'])(.*?)\2""", re.I)
IMPORT_BLOCK = re.compile(r"""(<script\b[^>]*\btype=["']importmap["'][^>]*>)(.*?)(</script\s*>)""", re.I | re.S)
HEAD = re.compile(r"<head(?:\s[^>]*)?>", re.I)
HEAD_END = re.compile(r"</head\s*>", re.I)


class DemoPage(HTMLParser):
    def __init__(self, text: str) -> None:
        super().__init__()
        self.urls: list[tuple[str, str, int]] = []
        self.ids: set[str] = set()
        self.duplicate_ids: set[str] = set()
        self.demo_markers: list[str | None] = []
        self.session_tokens = 0
        self.importmaps: list[tuple[str, tuple[int, int]]] = []
        self.modules: list[tuple[str, tuple[int, int]]] = []
        self.preloads: list[tuple[str, tuple[int, int]]] = []
        self.styles: list[str] = []
        self.forbidden: list[str] = []
        self.social_images: list[str | None] = []
        self.versions: list[str | None] = []
        self.commits: list[str | None] = []
        self.canonicals: list[str | None] = []
        self.social_urls: list[str | None] = []
        self.social_titles: list[str | None] = []
        self.languages: list[str | None] = []
        self.viewports: list[str | None] = []
        self.titles: list[str] = []
        self._in_importmap = False
        self._in_title = False
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, pairs):
        attrs = dict(pairs)
        position = self.getpos()
        if tag == "html":
            self.languages.append(attrs.get("lang"))
        if tag == "title":
            self._in_title = True
            self.titles.append("")
        if tag == "link" and "modulepreload" in (attrs.get("rel") or "").lower().split():
            self.preloads.append((attrs.get("href") or "", position))
        if tag == "link" and "canonical" in (attrs.get("rel") or "").lower().split():
            # (the one absolute address a page may name: its own published URL)
            self.canonicals.append(attrs.get("href"))
            return
        if tag == "base":
            self.forbidden.append("<base> overrides the project path")
        if tag in {"object", "embed", "iframe"}:
            self.forbidden.append(f"<{tag}> embeds another document")
        if id_ := attrs.get("id"):
            if id_ in self.ids:
                self.duplicate_ids.add(id_)
            self.ids.add(id_)
        if tag == "a" and attrs.get("name"):
            self.ids.add(attrs["name"])
        line = position[0]
        for name, value in attrs.items():
            if value and name in ("href", "src", "action", "poster", "formaction", "xlink:href"):
                kind = "navigation" if name == "href" and tag in ("a", "area") else "resource"
                self.urls.append((kind, value, line))
        if attrs.get("srcset"):
            self.urls.extend(
                ("resource", value.strip().split()[0], line) for value in attrs["srcset"].split(",") if value.strip()
            )
        if tag == "link" and "stylesheet" in (attrs.get("rel") or "").lower().split() and attrs.get("href"):
            self.styles.append(attrs["href"])
        if tag == "meta":
            name = attrs.get("name") or ""
            if name == "jev-demo":
                self.demo_markers.append(attrs.get("content"))
            if name == "jev-version":
                self.versions.append(attrs.get("content"))
            if name == "jev-commit":
                self.commits.append(attrs.get("content"))
            if name == "viewport":
                self.viewports.append(attrs.get("content"))
            if attrs.get("property") == "og:url":
                self.social_urls.append(attrs.get("content"))
            if attrs.get("property") == "og:title":
                self.social_titles.append(attrs.get("content"))
            if name.lower() == "jev-csrf":
                self.session_tokens += 1
            if (attrs.get("http-equiv") or "").lower() == "refresh":
                self.forbidden.append("meta refresh redirects before the demo can load")
            if attrs.get("property") == "og:image":
                self.social_images.append(attrs.get("content"))
        if tag == "script":
            script_type = (attrs.get("type") or "").lower()
            if script_type == "module":
                self.modules.append((attrs.get("src") or "", position))
            if script_type == "importmap":
                if attrs.get("src"):
                    self.forbidden.append("import maps must be inline")
                self._in_importmap = True
                self.importmaps.append(("", position))

    def handle_endtag(self, tag):
        if tag == "script":
            self._in_importmap = False
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.titles[-1] += data
        if self._in_importmap:
            source, position = self.importmaps[-1]
            self.importmaps[-1] = (source + data, position)

    def stylesheet_paths(self, output: Path, page: Path) -> list[Path]:
        return [local_target(output, page, url, kind="stylesheet") for url in self.styles]


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as error:
        raise ValueError(f"{path}: {error}") from error


def unique_json_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def non_json_number(token):
    raise ValueError(f"{token} is not a JSON number")


def finite_json_float(token):
    value = float(token)
    if not math.isfinite(value):
        raise ValueError(f"{token} overflows a JSON number")
    return value


def decode(source: str, label: str):
    try:
        return json.loads(
            source, object_pairs_hook=unique_json_keys, parse_constant=non_json_number, parse_float=finite_json_float
        )
    except (ValueError, RecursionError) as error:
        raise ValueError(f"{label}: {error}") from error


def artifact_json(path: Path, expected_type=None):
    data = decode(read_text(path), str(path))
    if expected_type and not isinstance(data, expected_type):
        raise ValueError(f"{path}: expected a JSON {expected_type.__name__}")
    return data


def write_json(path: Path, data) -> None:
    path.write_text(json.dumps(data, separators=(",", ":"), allow_nan=False), encoding="utf-8")


def local_target(output: Path, source: Path, url: str, *, kind: str) -> Path | None:
    label = source.relative_to(output).as_posix()
    if any(ord(character) < 32 for character in url) or "\\" in unquote(url):
        raise ValueError(f"{label}: invalid URL ({url!r})")
    try:
        parts = urlsplit(url)
    except ValueError as error:
        raise ValueError(f"{label}: invalid URL ({url!r})") from error
    if parts.scheme or parts.netloc:
        if kind == "navigation" and parts.scheme in {"http", "https", "mailto", "tel"}:
            return None
        if kind in {"resource", "style resource"} and parts.scheme == "data" and url.lower().startswith("data:image/"):
            return None
        if kind == "import map":
            raise ValueError(f"{label}: import map depends on a remote module ({url})")
        raise ValueError(f"{label}: unexpected external {kind} ({url})")
    path = unquote(parts.path)
    if any(ord(character) < 32 for character in path):
        raise ValueError(f"{label}: invalid encoded URL ({url!r})")
    target = (source.parent / path).resolve() if path else source
    if path.startswith("/") or not target.is_relative_to(output):
        raise ValueError(f"{label}: link escapes the demo base ({url})")
    if target.is_dir():
        if kind == "import map" and path.endswith("/"):
            return target
        if kind != "navigation":
            raise ValueError(f"{label}: {kind} points to a directory ({url})")
        target /= "index.html"
    if not target.is_file():
        raise ValueError(f"{label}: missing link target ({url})")
    if not target.stat().st_size:
        raise ValueError(f"{label}: empty {kind} target ({url})")
    return target


def verify_importmap(output: Path, page: Path, doc: DemoPage, expected: bundle.PageModules | None) -> None:
    if len(doc.importmaps) != int(expected is not None):
        raise ValueError(f"{page.name}: expected {'one import map' if expected else 'no import map'}")
    if expected is None:
        return
    source, position = doc.importmaps[0]
    if any(start < position for _, start in doc.modules):
        raise ValueError(f"{page.name}: import map must precede module scripts")
    config = decode(source, f"{page.name}:{position[0]}: import map")
    imports = config.get("imports") if isinstance(config, dict) else None
    if not isinstance(imports, dict) or not all(isinstance(target, str) and target for target in imports.values()):
        raise ValueError(f"{page.name}: invalid import map")
    if "scopes" in config:
        raise ValueError(f"{page.name}: scoped import maps are unsupported by the demo verifier")
    if missing := expected.imports.keys() - imports.keys():
        raise ValueError(f"{page.name}: import map is missing {', '.join(sorted(missing)[:3])}")
    for specifier, target in imports.items():
        if specifier.endswith("/") and not target.endswith("/"):
            raise ValueError(f"{page.name}: import map package aliases must end in a slash ({specifier})")
        resolved = local_target(output, page, target, kind="import map")
        if specifier.endswith("/") and not resolved.is_dir():
            raise ValueError(f"{page.name}: import map package alias must target a directory ({specifier})")
        if target != expected.imports.get(specifier):
            raise ValueError(f"{page.name}: unexpected import map target ({specifier})")


def verify_pages(output: Path) -> None:
    pages = {output / page: DemoPage(read_text(output / page)) for page in PAGES}
    commits = {tuple(doc.commits) for doc in pages.values()}
    if len(commits) != 1:
        raise ValueError("The demo pages disagree about the commit they were built from")
    for page, doc in pages.items():
        if doc.demo_markers != ["rules-only"]:
            raise ValueError(f"{page.name}: expected one rules-only demo marker")
        if len(doc.commits) > 1 or any(not commit or not COMMIT.fullmatch(commit) for commit in doc.commits):
            raise ValueError(f"{page.name}: the build commit must be one full commit hash")
        # What a browser tab, a screen reader and a phone need from every page.
        if not doc.titles or not doc.titles[0].strip():
            raise ValueError(f"{page.name}: the page needs a title")
        if not doc.languages or not doc.languages[0]:
            raise ValueError(f"{page.name}: the page must state its language (<html lang>)")
        if len(doc.viewports) != 1 or "width=device-width" not in (doc.viewports[0] or ""):
            raise ValueError(f"{page.name}: the page needs one viewport sized to the device")
        if doc.canonicals != [page_url(page.name)] or doc.social_urls != [page_url(page.name)]:
            raise ValueError(f"{page.name}: expected the page's published address as its canonical link and og:url")
        if doc.social_titles != [PAGE_TITLES[page.name]]:
            raise ValueError(f"{page.name}: expected the page's own title for sharing (og:title)")
        if doc.session_tokens:
            raise ValueError(f"{page.name}: contains a local Jev session token")
        if doc.versions != [VERSION]:
            raise ValueError(f"{page.name}: demo version must match {VERSION}")
        if doc.forbidden:
            raise ValueError(f"{page.name}: {doc.forbidden[0]}")
        if doc.duplicate_ids:
            raise ValueError(f"{page.name}: duplicate HTML IDs: {', '.join(sorted(doc.duplicate_ids))}")
        joined = page_bundle(page.name)
        verify_importmap(output, page, doc, joined)
        for kind, url, line in doc.urls:
            target = local_target(output, page, url, kind=kind)
            fragment = unquote(urlsplit(url).fragment)
            linked = pages.get(target)
            if fragment and linked and fragment not in linked.ids:
                raise ValueError(f"{page.name}:{line}: missing link anchor ({url})")
        expected_module, *expected_styles = PAGES[page.name]
        if joined:
            expected_module = joined.entries[f"./{expected_module}"].removeprefix("./")
        modules = [local_target(output, page, url, kind="module") if url else None for url, _ in doc.modules]
        if modules != [output / expected_module]:
            raise ValueError(f"{page.name}: expected one entry module, {expected_module}")
        verify_preloads(output, page, doc, output / expected_module, joined)
        styles = doc.stylesheet_paths(output, page)
        if len(styles) != len(set(styles)):
            raise ValueError(f"{page.name}: duplicate stylesheets")
        if not {output / stylesheet for stylesheet in expected_styles} <= set(styles):
            raise ValueError(f"{page.name}: missing a required stylesheet")
        source = DemoPage(read_text(ROOT / "static" / page.name))
        if doc.styles != [rebase_url(url) for url in source.styles]:
            raise ValueError(f"{page.name}: stylesheets differ from the source page")
        expected_image_url = f"{DEMO_URL}assets/social.jpg"
        if doc.social_images != [expected_image_url]:
            raise ValueError(f"{page.name}: expected the published social image URL")


def verify_preloads(
    output: Path, page: Path, doc: DemoPage, entry: Path, joined: bundle.PageModules | None = None
) -> None:
    """The page's modulepreload hints name what its entry loads as it starts, after the import map.

    For a bundled page that is the joined script first, then the entry and what it asks for. For any
    other it is the entry, then its static imports and top-level dynamic imports, followed through
    every module they reach (jev/preload.py).
    """
    hinted = [local_target(output, page, url, kind="module preload") for url, _ in doc.preloads]
    if len(hinted) != len(set(hinted)):
        raise ValueError(f"{page.name}: a module is preloaded twice")
    first = (output / joined.preloads[0]).resolve() if joined else entry.resolve()
    if not hinted or hinted[0] != first:
        raise ValueError(
            f"{page.name}: the first module preload must be {'the bundle' if joined else 'the entry module'}"
        )
    if doc.importmaps and any(start < doc.importmaps[0][1] for _, start in doc.preloads):
        raise ValueError(f"{page.name}: module preloads must follow the import map")
    if joined:
        expected = {(output / url).resolve() for url in joined.preloads}
    else:
        expected = module_closure(output, [entry], STARTUP_IMPORT)
    missing = sorted(path.relative_to(output).as_posix() for path in expected - set(hinted))
    extra = sorted(path.relative_to(output).as_posix() for path in set(hinted) - expected)
    if missing or extra:
        raise ValueError(
            f"{page.name}: module preloads differ from what {entry.relative_to(output).as_posix()} loads as it starts"
            f" (missing {', '.join(missing[:3]) or 'none'}; not imported {', '.join(extra[:3]) or 'none'})"
        )


def verify_code_assets(output: Path, files: set[str]) -> None:
    for name in sorted(files):
        path = output / name
        if name.startswith(f"{bundle.PREFIX}/") and path.name == bundle.NAME:
            continue  # (the joined script: compared byte for byte with the modules it was made from)
        if path.suffix == ".css":
            source = re.sub(r"/\*.*?\*/", "", read_text(path), flags=re.S)
            for match in ASSET_URL.finditer(source):
                local_target(
                    output, path, next(group for group in match.groups() if group is not None), kind="style resource"
                )
            for target in CSS_IMPORT.findall(source):
                local_target(output, path, target, kind="stylesheet")
        if path.suffix != ".js":
            continue
        source = read_text(path)
        for specifier in (*STATIC_IMPORT.findall(source), *LAZY_IMPORT.findall(source)):
            if specifier in ALIASES:
                continue
            if specifier.startswith("three/addons/"):
                local_target(
                    output,
                    output / "index.html",
                    ALIASES["three/addons/"] + specifier.removeprefix("three/addons/"),
                    kind="module",
                )
            elif specifier.startswith(("./", "../")):
                local_target(output, path, specifier, kind="module")
            else:
                raise ValueError(f"{name}: unsupported demo module specifier ({specifier})")


def paths_in(directory: Path):
    """Visit children without following links or reading file contents."""
    return sorted(directory.rglob("*"))


def check_regular(path: Path, root: Path, *, source: bool = False) -> None:
    mode = path.lstat().st_mode
    if source and any(parent.is_symlink() for parent in path.parents if parent.is_relative_to(root)):
        raise ValueError(f"Unexpected symbolic link in demo source: {path.relative_to(root)}")
    if (
        not (stat.S_ISREG(mode) or stat.S_ISDIR(mode))
        or (path.name.startswith(".") and (source or path.name != ".nojekyll"))
        or path.suffix in {".py", ".pyc", ".pem", ".key"}
        or path.name in {".git", ".gitignore", ".DS_Store"}
        or (not source and stat.S_ISREG(mode) and path.stat().st_nlink > 1)
    ):
        where = "demo source" if source else "the demo"
        raise ValueError(f"Unexpected file in {where}: {path.relative_to(root)}")


def asset_sources() -> dict[str, Path]:
    assets = {name: ROOT / path for name, path in EXTRA_ASSETS.items()}
    static = ROOT / "static"
    for directory, suffix in COPY_SUFFIXES.items():
        base = static / directory
        check_regular(base, ROOT, source=True)
        if not base.is_dir():
            raise ValueError(f"Demo source directory is not a directory: {directory}")
        for path in paths_in(base):
            check_regular(path, ROOT, source=True)
            if path.is_file():
                if path.suffix != suffix and not (directory == "vendor" and path.name in VENDOR_TEXT_FILES):
                    raise ValueError(f"Unsupported demo asset type: {path.relative_to(static)}")
                assets[path.relative_to(static).as_posix()] = path
    for path in (*assets.values(), *(static / page for page in PAGES)):
        check_regular(path, ROOT, source=True)
    return assets


def bundled_maps() -> list:
    maps = catalog(MAPS_DIR)
    if not maps or not any(item["id"] == "kitsilano" for item in maps):
        raise ValueError("The demo catalog requires its default Kitsilano map")
    return maps


def load_map_source(item: dict) -> dict:
    key = item["id"]
    source = pack_path(MAPS_DIR, PRESET_BBOXES[key])
    if not source.is_file():
        raise FileNotFoundError(f"Missing bundled map: {key} ({source.name})")
    check_regular(source, ROOT, source=True)
    pack = artifact_json(source, dict)
    if not item["cached"]:
        raise ValueError(f"{key}: source map pack did not pass catalog validation")
    return pack


def expected_pack(item: dict, source: dict) -> dict:
    box = PRESET_BBOXES[item["id"]]
    pack = source.copy()
    pack["routing_bbox"] = item["bbox"]
    for layer, load in LAYERS.items():
        issues = []
        try:
            loaded = load(box, MAPS_DIR, log=issues.append)
        except (OSError, ValueError) as error:
            raise ValueError(f"{item['id']}: could not load source {layer} layer: {error}") from error
        if issues:
            raise ValueError(f"{item['id']}: invalid {layer} source layer: {issues[0]}")
        if loaded:
            pack[layer] = loaded
    pack["utc_offset"] = item["utc_offset"]
    return pack


def drift(expected, actual, path="") -> str | None:
    if type(expected) is not type(actual):
        return path or "root"
    if isinstance(expected, dict):
        if missing := expected.keys() ^ actual.keys():
            return f"{path}.{min(missing)}"
        for key in expected:
            difference = drift(expected[key], actual[key], f"{path}.{key}")
            if difference:
                return difference
    elif isinstance(expected, list):
        if len(expected) != len(actual):
            return f"{path}.length"
        for i, (wanted, got) in enumerate(zip(expected, actual)):
            difference = drift(wanted, got, f"{path}[{i}]")
            if difference:
                return difference
    elif actual != expected:
        return path or "root"
    return None


def verify_data(output: Path, maps: list) -> None:
    data = output / "demo-data"
    actual_maps = artifact_json(data / "catalog.json", list)
    if difference := drift(maps, actual_maps):
        raise ValueError(f"Bundled map catalog differs from the current local catalog at {difference}")
    for item in maps:
        key = item["id"]
        pack = artifact_json(data / f"{key}.json", dict)
        source = load_map_source(item)
        if pack.get("pack_version") != source.get("pack_version"):
            raise ValueError(f"{key}: bundled pack version differs from the source")
        if pack.get("routing_bbox") != item["bbox"] or pack.get("utc_offset") != item["utc_offset"]:
            raise ValueError(f"{key}: bundled bounds or clock differ from the catalog")
        expected = expected_pack(item, source)
        if difference := drift(expected, pack):
            field = difference.lstrip(".").split(".", 1)[0].split("[", 1)[0]
            description = f"{field} layer" if field in LAYERS else f"pack field {field}"
            raise ValueError(f"{key}: bundled {description} differs from the source at {difference}")
    results_path = data / "results.json"
    results = artifact_json(results_path, dict)
    if results.get("format") != "jev-results/1":
        raise ValueError("Bundled leaderboard uses an unsupported results format")
    map_names = results.get("maps")
    if not isinstance(map_names, (list, dict)):
        raise ValueError("Bundled leaderboard has no map list")
    if not all(isinstance(key, str) for key in map_names):
        raise ValueError("Bundled leaderboard has an invalid map ID")
    if not set(map_names).issubset({item["id"] for item in maps}):
        raise ValueError("Bundled leaderboard names maps outside the catalog")
    if not isinstance(results.get("drivers"), dict):
        raise ValueError("Bundled leaderboard has no drivers object")
    if not isinstance(results.get("rows"), list) or not all(isinstance(row, dict) for row in results["rows"]):
        raise ValueError("Bundled leaderboard has invalid rows")
    if results_path.read_bytes() != (ROOT / "data" / "results.json").read_bytes():
        raise ValueError("Bundled leaderboard differs from the committed data/results.json")


def verify(output: Path) -> tuple[int, int]:
    if output.is_symlink():
        raise ValueError("The output directory must not be a symbolic link.")
    output = output.resolve()
    if not output.is_dir():
        raise ValueError(f"Demo output directory does not exist: {output}")
    files = set()
    total = 0
    for path in paths_in(output):
        check_regular(path, output)
        if path.is_file():
            files.add(path.relative_to(output).as_posix())
            size = path.stat().st_size
            total += size
            if size > MAX_FILE_BYTES:
                raise ValueError(
                    f"{path.relative_to(output).as_posix()} is {size} bytes, over GitHub's 100 MB limit for one file"
                )
    if total > MAX_SITE_BYTES:
        raise ValueError(f"The demo is {total} bytes, over the 1 GB a GitHub Pages site may hold")
    for name, text in SITE_FILE_TEXT.items():
        path = output / name
        if not path.is_file() or path.read_bytes() != text().encode("utf-8"):
            raise ValueError(f"Missing or changed generated file: {name}")
    for asset in REQUIRED_ASSETS:
        path = output / asset
        if not path.is_file() or (asset != ".nojekyll" and path.stat().st_size == 0):
            raise ValueError(f"Missing demo asset: {asset}")
    if (output / ".nojekyll").stat().st_size:
        raise ValueError(".nojekyll must be empty")
    if (output / "ATTRIBUTION.txt").read_bytes() != ATTRIBUTION.encode("utf-8"):
        raise ValueError("Bundled attribution differs from the demo's attribution text")
    verify_pages(output)
    assets = asset_sources()
    maps = bundled_maps()
    for name, source in assets.items():
        destination = output / name
        if not destination.is_file() or source.read_bytes() != destination.read_bytes():
            if name.startswith("replays/"):
                raise ValueError(f"Bundled replay differs from source: {destination.name}")
            raise ValueError(f"Bundled asset differs from source: {name}")
    generated = {
        *PAGES,
        *SITE_FILES,
        ".nojekyll",
        "ATTRIBUTION.txt",
        "demo-data/catalog.json",
        "demo-data/results.json",
    }
    generated.update(f"demo-data/{item['id']}.json" for item in maps)
    joined = bundle_files(bundler().current())
    for name, data in joined.items():
        path = output / name
        if not path.is_file() or path.read_bytes() != data:
            raise ValueError(f"Bundled script differs from the modules it joins: {name}")
    generated.update(joined)
    for name in sorted(files - assets.keys() - generated):
        if name.startswith("replays/"):
            raise ValueError(f"Bundled replay has no source: {name.removeprefix('replays/')}")
        raise ValueError(f"Unexpected file in the demo: {name}")
    verify_code_assets(output, files)
    verify_data(output, maps)
    return len(files), total


REBASED = ("/css/", "/js/", "/vendor/", "/replays/", "/assets/", f"/{bundle.PREFIX}/")


def rebase_url(url: str) -> str:
    if not url.startswith("/") or url.startswith("//"):
        return url
    parts = urlsplit(url)
    if parts.path in ROUTE_PATHS:
        path = ROUTE_PATHS[parts.path]
    elif parts.path.startswith(REBASED) or parts.path == "/favicon.svg":
        path = f".{parts.path}"
    else:
        return url
    return urlunsplit(("", "", path, parts.query, parts.fragment))


def render_page(source: str, page: str, count: int, commit: str | None = None) -> str:
    if len(HEAD.findall(source)) != 1 or len(HEAD_END.findall(source)) != 1:
        raise ValueError(f"{page}: expected one HTML head")
    # (the commit the pages were built from, so their links to source files name that tree)
    built_from = f'  <meta name="jev-commit" content="{commit}">\n' if commit else ""
    content = HEAD.sub(
        lambda match: (
            match[0] + '\n  <meta name="jev-demo" content="rules-only">\n'
            f'  <meta name="jev-version" content="{VERSION}">\n{built_from}'
            '  <meta name="description" content="Open-source 3D driving simulator and benchmark built on OpenStreetMap. Drive the streets yourself or compare automated drivers.">'
        ),
        source,
    )
    content = HEAD_END.sub(
        f'<link rel="canonical" href="{page_url(page)}">\n'
        f'<meta property="og:url" content="{page_url(page)}">\n'
        f'<meta property="og:title" content="{PAGE_TITLES.get(page, "OpenStreetDrive")}">\n'
        f'<meta property="og:description" content="Drive {count} Canadian neighbourhoods, take on 60 challenges and 2 road tests, or replay decisions from recorded model drives.">\n'
        f'<meta property="og:image" content="{DEMO_URL}assets/social.jpg">\n'
        '<meta name="twitter:card" content="summary_large_image">\n</head>',
        content,
    )
    content = URL_ATTR.sub(lambda m: f"{m[1]}{m[2]}{rebase_url(m[3])}{m[2]}", content)

    def rewrite_importmap(match):
        config = decode(match[2], f"{page}: import map")
        if not isinstance(config, dict) or not isinstance(config.get("imports"), dict):
            raise ValueError(f"{page}: invalid import map")
        config["imports"] = {
            rebase_url(key): rebase_url(value) if isinstance(value, str) else value
            for key, value in config["imports"].items()
        }
        return f"{match[1]}{json.dumps(config)}{match[3]}"

    return IMPORT_BLOCK.sub(rewrite_importmap, content)


def check_destination(output: Path) -> None:
    protected = [
        ROOT / name
        for name in ("static", "data", "docs", "jev", "scripts", "tests", ".git", ".github", ".venv", "node_modules")
    ]
    if ROOT.is_relative_to(output) or any(output.is_relative_to(path) for path in protected):
        raise ValueError("Choose a separate generated output directory.")
    if output.is_symlink():
        raise ValueError("The output directory must not be a symbolic link.")
    if not output.exists():
        return
    if not output.is_dir():
        raise ValueError("The output path must be a directory.")
    if any(path.is_symlink() for path in paths_in(output)):
        raise ValueError("Generated output directory contains a symbolic link")
    if any(output.iterdir()):
        catalog_file = output / "demo-data" / "catalog.json"
        index = output / "index.html"
        if (
            not catalog_file.is_file()
            or not index.is_file()
            or DemoPage(read_text(index)).demo_markers != ["rules-only"]
        ):
            raise ValueError("Choose an empty directory or a previous demo build as the output.")


def assemble(stage: Path, maps: list, assets: dict[str, Path], commit: str | None = None) -> None:
    for name, source in assets.items():
        target = stage / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    # (each page loads its modules joined into one script, or preloads them one by one when it is not
    # bundled; render_page rebases the links)
    graph = ModuleGraph(ROOT / "static")
    for name, content in bundle_files(bundler().current()).items():
        target = stage / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    for page in PAGES:
        source = read_text(ROOT / "static" / page)
        source = bundle.use_bundle(source, bundler()) if page in bundle.PAGES else graph.add_hints(source)
        (stage / page).write_text(render_page(source, page, len(maps), commit), encoding="utf-8")
    for name, text in SITE_FILE_TEXT.items():
        (stage / name).write_text(text(), encoding="utf-8")
    data = stage / "demo-data"
    data.mkdir()
    for item in maps:
        write_json(data / f"{item['id']}.json", expected_pack(item, load_map_source(item)))
    write_json(data / "catalog.json", maps)
    results = ROOT / "data" / "results.json"
    check_regular(results, ROOT, source=True)
    shutil.copyfile(results, data / "results.json")
    (stage / ".nojekyll").touch()
    (stage / "ATTRIBUTION.txt").write_text(ATTRIBUTION, encoding="utf-8")


def check_budget(total: int, limit: int | None) -> None:
    """Fail when the site holds more bytes than the caller's budget."""
    if limit is not None and total > limit:
        raise ValueError(f"The demo is {total} bytes, {total - limit} over the budget of {limit}")


def megabytes(size: int) -> str:
    return f"{size / 1_000_000:.1f} MB"


def build(output: Path, commit: str | None = None, max_total_bytes: int | None = None) -> None:
    if output.is_symlink():
        raise ValueError("The output directory must not be a symbolic link.")
    output = output.resolve()
    check_destination(output)
    maps = bundled_maps()
    assets = asset_sources()
    output.parent.mkdir(parents=True, exist_ok=True)
    working = Path(tempfile.mkdtemp(prefix=".jev-demo-", dir=output.parent))
    backup = working / "previous"
    keep_backup = False
    try:
        stage = working / "stage"
        stage.mkdir(mode=0o755)
        assemble(stage, maps, assets, commit)
        count, size = verify(stage)
        check_budget(size, max_total_bytes)
        check_destination(output)
        if not output.exists():
            stage.rename(output)
        else:
            try:
                output.rename(backup)
                stage.rename(output)
            except BaseException:
                if backup.exists():
                    try:
                        backup.rename(output)
                    except OSError as error:
                        keep_backup = True
                        raise OSError(
                            f"Could not restore the demo; the previous output is at {backup}: {error}"
                        ) from error
                raise
    finally:
        if not keep_backup:
            shutil.rmtree(working)
    print(f"Built {len(maps)} bundled neighbourhoods in {output} ({count} files, {megabytes(size)})")


def module_targets(output: Path, path: Path, pattern: re.Pattern) -> list[Path]:
    """The demo files one module imports with `pattern` (static or lazy imports)."""
    targets = []
    for specifier in pattern.findall(read_text(path)):
        if specifier in ALIASES:
            targets.append((output / ALIASES[specifier]).resolve())
        elif specifier.startswith("three/addons/"):
            targets.append((output / ALIASES["three/addons/"] / specifier.removeprefix("three/addons/")).resolve())
        elif specifier.startswith(("./", "../")):
            targets.append((path.parent / specifier).resolve())
    return [target for target in targets if target.is_file()]


def module_closure(output: Path, entries: list[Path], pattern: re.Pattern | None = None) -> set[Path]:
    """Every module reachable from `entries` by static imports, and by `pattern` imports too when given."""
    seen: set[Path] = set()
    pending = [entry.resolve() for entry in entries]
    while pending:
        path = pending.pop()
        if path in seen or path.suffix != ".js":
            continue
        seen.add(path)
        pending.extend(module_targets(output, path, STATIC_IMPORT))
        if pattern:
            pending.extend(module_targets(output, path, pattern))
    return seen


def page_weights(output: Path) -> list[dict]:
    """What each page loads before it can run: its scripts and its stylesheets.

    `modules` are the entry's static imports and `lazy_modules` what it may run later through literal
    dynamic imports. A bundled page gets them all in one script of `bundle_bytes`.
    """
    weights = []
    joined = next(iter(output.glob(f"{bundle.PREFIX}/*/{bundle.NAME}")))
    for page, (module, *_) in PAGES.items():
        styles = DemoPage(read_text(output / page)).stylesheet_paths(output, output / page)
        entry = output / module
        eager = module_closure(output, [entry])
        everything = module_closure(output, [entry], LAZY_IMPORT)
        lazy = everything - eager
        weights.append(
            {
                "page": page,
                "html_bytes": (output / page).stat().st_size,
                "bundle_bytes": joined.stat().st_size if page in bundle.PAGES else 0,
                "modules": len(eager),
                "module_bytes": sum(path.stat().st_size for path in eager),
                "style_bytes": sum(style.stat().st_size for style in styles),
                "lazy_modules": len(lazy),
                "lazy_module_bytes": sum(path.stat().st_size for path in lazy),
            }
        )
    return weights


def unreachable_modules(output: Path) -> list[str]:
    """The demo's own modules (not vendored ones) that no page reaches by a static or literal lazy import,
    or starts by name (LAZY_IMPORT)."""
    reached = module_closure(output, [output / module for module, *_ in PAGES.values()], LAZY_IMPORT)
    own = (path.resolve() for path in paths_in(output / "js") if path.suffix == ".js")
    return sorted(path.relative_to(output.resolve()).as_posix() for path in own if path not in reached)


def directory_sizes(output: Path, files: list[Path]) -> dict:
    """Files and bytes per top-level directory; files at the top are under "(root)"."""
    sizes: dict[str, dict] = {}
    for path in files:
        parts = path.relative_to(output).parts
        entry = sizes.setdefault(parts[0] if len(parts) > 1 else "(root)", {"files": 0, "bytes": 0})
        entry["files"] += 1
        entry["bytes"] += path.stat().st_size
    return dict(sorted(sizes.items(), key=lambda item: (-item[1]["bytes"], item[0])))


def leaderboard_summary(results: dict) -> dict:
    """What the bundled leaderboard holds, to tell a stale copy from a current one at a glance."""
    rows = results["rows"]
    dates = sorted(row["date"] for row in rows if isinstance(row.get("date"), str))
    return {
        "rows": len(rows),
        "drivers": len(results["drivers"]),
        "maps": len(results["maps"]),
        "suite_versions": sorted({row.get("suite_version") or "legacy" for row in rows}),
        "recordings": len({row["recording"] for row in rows if row.get("recording")}),
        "newest_date": dates[-1] if dates else None,
    }


def report(output: Path, max_total_bytes: int | None = None) -> dict:
    count, size = verify(output)
    check_budget(size, max_total_bytes)
    output = output.resolve()
    files = [path for path in paths_in(output) if path.is_file()]
    maps = artifact_json(output / "demo-data/catalog.json", list)
    commits = DemoPage(read_text(output / "index.html")).commits
    return {
        "format": "jev-demo-report/1",
        "version": VERSION,
        "commit": commits[0] if commits else None,
        "leaderboard_sha256": hashlib.sha256((output / "demo-data/results.json").read_bytes()).hexdigest(),
        "leaderboard": leaderboard_summary(artifact_json(output / "demo-data/results.json", dict)),
        "files": count,
        "total_bytes": size,
        "by_directory": directory_sizes(output, files),
        "page_weights": page_weights(output),
        "unreachable_modules": unreachable_modules(output),
        "pages": list(PAGES),
        "maps": [
            {"id": item["id"], "bytes": (output / "demo-data" / f"{item['id']}.json").stat().st_size} for item in maps
        ],
        "replays": [path.stem for path in files if path.parent == output / "replays"],
        "largest_files": [
            {"path": path.relative_to(output).as_posix(), "bytes": path.stat().st_size}
            for path in sorted(files, key=lambda path: (-path.stat().st_size, path))[:10]
        ],
    }


def demo_server(output: Path, port: int) -> ThreadingHTTPServer:
    """A preview of a built demo as GitHub Pages serves it: under the project path, with its 404 page."""
    base = urlsplit(DEMO_URL).path

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(output), **kwargs)

        def send_head(self):
            path = urlsplit(self.path).path
            if path in ("/", base.rstrip("/")):
                self.send_response(302)
                self.send_header("Location", base)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
            if not path.startswith(base):
                self.send_error(404)
                return None
            return super().send_head()

        def translate_path(self, path):
            return super().translate_path("/" + path[len(base) :])

        def list_directory(self, path):
            self.send_error(404)

        def send_error(self, code, message=None, explain=None):
            if code != 404:
                return super().send_error(code, message, explain)
            body = (output / "404.html").read_bytes()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def serve(output: Path, port: int) -> None:
    with demo_server(output, port) as server:
        print(f"Serving {output} at http://localhost:{server.server_port}{urlsplit(DEMO_URL).path}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("Stopped")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / ".demo-site")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify an existing demo without rewriting it")
    mode.add_argument("--list-maps", action="store_true", help="print the bundled map catalog as JSON")
    mode.add_argument("--report", action="store_true", help="verify and print a JSON artifact size and contents report")
    mode.add_argument(
        "--check-docs",
        nargs="*",
        type=Path,
        metavar="PATH",
        help="check repository Markdown links (all docs by default)",
    )
    mode.add_argument(
        "--serve",
        nargs="?",
        type=int,
        const=8323,
        metavar="PORT",
        help="verify an existing demo and preview it on this machine as GitHub Pages serves it (default port 8323)",
    )
    parser.add_argument("--format", choices=("text", "json", "github"), help="output format for --check-docs")
    parser.add_argument(
        "--commit",
        help="the commit the build is made from (default: GITHUB_SHA when it is a full hash); "
        "the pages then link source files at that commit instead of main",
    )
    parser.add_argument(
        "--max-total-bytes",
        type=int,
        metavar="BYTES",
        help="fail a build, --check or --report when the demo holds more than this many bytes",
    )
    args = parser.parse_args(argv)
    if args.max_total_bytes is not None and args.max_total_bytes <= 0:
        parser.error("--max-total-bytes takes a positive number of bytes")
    if args.commit is not None and (
        args.check or args.report or args.list_maps or args.check_docs is not None or args.serve is not None
    ):
        parser.error("--commit applies to a build only")
    try:
        environment = os.environ.get("GITHUB_SHA", "")
        commit = build_commit(args.commit) or (environment if COMMIT.fullmatch(environment) else None)
    except ValueError as error:
        parser.error(str(error))
    if args.check_docs is not None:
        try:
            findings = check_paths(ROOT, args.check_docs)
        except ValueError as error:
            parser.error(str(error))
        return emit_findings(findings, args.format or "text")
    if args.format:
        parser.error("--format requires --check-docs")
    try:
        if args.list_maps:
            print(json.dumps(catalog(MAPS_DIR)))
        elif args.check:
            count, size = verify(args.output)
            check_budget(size, args.max_total_bytes)
            print(f"Verified demo in {args.output} ({count} files, {megabytes(size)})")
        elif args.serve is not None:
            verify(args.output)
            serve(args.output, args.serve)
        elif args.report:
            print(json.dumps(report(args.output, args.max_total_bytes), indent=2))
        else:
            build(args.output, commit, args.max_total_bytes)
    except (OSError, ValueError) as error:
        parser.exit(1, f"build_demo: {error}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
