"""`<link rel="modulepreload">` hints for the modules a page loads as it starts.

A browser learns a module's imports only once it has fetched that module, so a page whose import
graph is N levels deep waits N round trips before its code can start. The hints name every module
the page's entry scripts reach through static `import` and `export ... from` declarations, in
breadth-first order with the entry first, so the browser can request them all at once. A dynamic
`import()` is followed only when it is a top-level statement (or a top-level declaration's
initializer), which runs as soon as its module does: static/js/start.js loads the app that way so
that it can report a module that fails to download. Other dynamic imports are left out: a page
loads them later, if at all.

server.py adds the hints to each page as it serves it, from the files as they are then (each
module is read again when its file identity, size or timestamps change), and scripts/build_demo.py
writes them into the packaged demo's pages. Only the standard library is used: the demo build runs
without the project's dependencies.
"""

from __future__ import annotations

import html
import json
import os
import posixpath
import re
from collections import deque
from pathlib import Path

# A static import or re-export at the start of a line, with its specifier as group 1. Both can only
# stand at a module's top level, which the formatter (Biome) starts in column 0, and the vendored
# Three.js build does the same; an `import(` call, `import.meta` or an indented mention never
# matches. scripts/import_graph.mjs, which masks comments and strings, reads the same graph
# (tests/test_module_preload.py compares the two).
STATIC_IMPORT = re.compile(
    r"""^(?:import\s*(?:[\w$]+\s*,?\s*)?(?:\*\s*as\s+[\w$]+\s*|\{[^}]*\}\s*)?(?:from\s*)?"""
    r"""|export\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*)["']([^"'\n]+)["']""",
    re.MULTILINE,
)
# A dynamic import with a literal specifier that starts a line: a top-level statement, or the
# initializer of a top-level declaration. Calls inside functions and objects are indented.
STARTUP_IMPORT = re.compile(
    r"""^(?:(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=\s*)?(?:await\s+)?import\(\s*["']([^"'\n]+)["']\s*\)""",
    re.MULTILINE,
)
MODULE_SUFFIXES = (".js", ".mjs")
_SCRIPT = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.IGNORECASE | re.DOTALL)
_LINK = re.compile(r"<link\b([^>]*)>", re.IGNORECASE)
_ATTR = re.compile(r"""([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?""")
_HEAD_END = re.compile(r"</head\s*>", re.IGNORECASE)


def static_specifiers(source: str) -> list[str]:
    """The specifiers of a module's static imports and re-exports, in source order."""
    return STATIC_IMPORT.findall(source)


def startup_specifiers(source: str) -> list[str]:
    """What a module loads as soon as it runs: its static imports and top-level dynamic imports, in source order."""
    found = [(m.start(), m[1]) for pattern in (STATIC_IMPORT, STARTUP_IMPORT) for m in pattern.finditer(source)]
    return [specifier for _, specifier in sorted(found)]


def _attributes(text: str) -> dict[str, str]:
    attrs = {}
    for match in _ATTR.finditer(text):
        value = next((group for group in match.groups()[1:] if group is not None), "")
        attrs.setdefault(match[1].lower(), html.unescape(value))
    return attrs


def _join(base: str, reference: str) -> str | None:
    """`reference` resolved against the URL path `base`, or None for a URL that leaves the site."""
    if reference.startswith("//") or re.match(r"[A-Za-z][A-Za-z0-9+.-]*:", reference):
        return None
    if not reference.startswith("/"):
        reference = posixpath.join(posixpath.dirname(base), reference)
    path = posixpath.normpath(reference)
    return None if path.startswith("//") else path


def resolve(specifier: str, importer: str, imports: dict[str, str]) -> str | None:
    """The URL path that `specifier` names from the module at URL path `importer`.

    Relative and absolute paths resolve as URLs do; a bare name goes through the page's import map
    (an exact key, else the longest key ending in "/" that it starts with). None for a bare name the
    map lacks and for anything with a query or fragment, which this module does not follow.
    """
    if "?" in specifier or "#" in specifier:
        return None
    if specifier.startswith(("./", "../", "/")):
        return _join(importer, specifier)
    if specifier in imports:
        return imports[specifier]
    prefixes = [key for key in imports if key.endswith("/") and specifier.startswith(key)]
    if not prefixes:
        return None
    key = max(prefixes, key=len)
    return imports[key] + specifier[len(key) :]


def page_modules(text: str, page: str = "/") -> tuple[list[str], dict[str, str]]:
    """A page's module scripts (URL paths, in document order) and its import map's `imports`.

    `page` is the page's own URL path, against which relative addresses resolve.
    """
    entries, imports = [], {}
    for match in _SCRIPT.finditer(text):
        attrs = _attributes(match[1])
        kind = attrs.get("type", "").strip().lower()
        if kind == "importmap":
            config = json.loads(match[2])
            for key, value in (config.get("imports") or {}).items() if isinstance(config, dict) else ():
                target = _join(page, value) if isinstance(value, str) else None
                if target is not None:
                    imports[key] = target + ("/" if value.endswith("/") and not target.endswith("/") else "")
        elif kind == "module" and attrs.get("src"):
            entry = _join(page, attrs["src"])
            if entry is not None:
                entries.append(entry)
    return entries, imports


FileStamp = tuple[int, int, int, int, int]


def file_stamp(info: os.stat_result) -> FileStamp:
    """Atomic replacements can keep both the size and modification time."""
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


class ModuleGraph:
    """What the modules under `root`, a directory served at URL path "/", load as they start."""

    def __init__(self, root: Path):
        self.root = os.path.realpath(root)
        self._imports: dict[str, tuple[FileStamp, list[str]]] = {}

    def file(self, url: str) -> Path | None:
        """The module file a URL path names, or None when it is not a module file under the root."""
        if not url.endswith(MODULE_SUFFIXES):
            return None
        path = os.path.realpath(os.path.join(self.root, url.lstrip("/")))
        if not path.startswith(self.root + os.sep) or not os.path.isfile(path):
            return None
        return Path(path)

    def specifiers(self, file: Path) -> list[str]:
        """What a module loads as it runs (startup_specifiers), read again only after the file changes."""
        key = file_stamp(file.stat())
        cached = self._imports.get(str(file))
        if cached is not None and cached[0] == key:
            return cached[1]
        found = startup_specifiers(file.read_text(encoding="utf-8"))
        self._imports[str(file)] = (key, found)
        return found

    def closure(self, entries: list[str], imports: dict[str, str]) -> list[str]:
        """Every module `entries` load as they start (startup_specifiers), breadth first from the entries."""
        order, seen = [], set()
        pending = deque(entries)
        while pending:
            url = pending.popleft()
            if url in seen:
                continue
            seen.add(url)
            file = self.file(url)
            if file is None:
                continue
            order.append(url)
            for specifier in self.specifiers(file):
                target = resolve(specifier, url, imports)
                if target is not None and target not in seen:
                    pending.append(target)
        return order

    def page_preloads(self, text: str, page: str = "/") -> list[str]:
        """The module URL paths a page should preload: everything its entries load as they start."""
        entries, imports = page_modules(text, page)
        return self.closure(entries, imports)

    def add_hints(self, text: str, page: str = "/") -> str:
        """The page with a modulepreload link for each module it loads as it starts.

        The links go at the end of the head, after the import map: a module request made before the
        map is read would resolve a bare name without it.
        """
        preloads = self.page_preloads(text, page)
        hinted = set()
        for match in _LINK.finditer(text):
            attrs = _attributes(match[1])
            if "modulepreload" in attrs.get("rel", "").lower().split():
                hinted.add(_join(page, attrs.get("href", "")))
        links = "".join(
            '<link rel="modulepreload" href="%s">\n' % html.escape(url) for url in preloads if url not in hinted
        )
        head_end = _HEAD_END.search(text)
        if not links or head_end is None:
            return text
        at = head_end.start()
        for match in _SCRIPT.finditer(text):
            if match.end() > at and _attributes(match[1]).get("type", "").strip().lower() == "importmap":
                at = match.end()  # (an import map in the body: the links follow it)
        return text[:at] + links + text[at:]
