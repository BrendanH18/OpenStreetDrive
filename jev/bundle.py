"""Every module the app's pages load, joined into one script.

The browser code is some 470 ES modules with no build step. Requested one at a time, they cost a
round trip for every six (a browser opens six connections to a host), on every visit: about 3 s at a
40 ms round trip and 8 s at 100 ms. server.py joins them as it serves a page, and
scripts/build_demo.py writes the same bundle into the packaged demo. Nothing is generated in the
checkout, an edited file is in the next page load, and `?modules=1` serves the plain modules.

How a module is joined:

- Its source becomes a function that runs once, when something first imports it, after its own
  imports and in the order a browser would run them. Comments go; line numbers stay (source_map).
- An import becomes a constant. Every export is a constant, a class or a function (one that can
  change is refused), so a copy taken once the other module has run is the live binding. Modules in
  an import cycle take theirs as soon as it exists.
- `import("./x.js")` runs the bundled module; `import.meta.url` is the module's own address, and an
  import of a computed address starts from there too.
- `import.meta.resolve("./x.js")` names a module something else starts, such as a worker: it joins
  the bundle, and the address is the one the page's import map gives it.

Anything else that imports a module by its address (a custom agent from the Agents settings, a
report module from the console, a browser check) must get the bundle's copy, not a second one with
its own state. The page's import map sends each bundled module's address to a module of two or three
lines (shim) that re-exports it. A worker has no import map, so it starts from a shim's address
(import.meta.resolve) and takes everything it loads from the joined script, which the browser has kept:
the server's reply for it does not vary by what asks (server.py, _send_named).

Syntax this does not know raises BundleError, and the page is served with plain modules. Only the
standard library is used: the demo build runs without the project's dependencies.
"""

from __future__ import annotations

import gzip
import hashlib
import html
import json
import os
import posixpath
import re
import threading
from collections import Counter
from pathlib import Path
from typing import NamedTuple

from jev.preload import STATIC_IMPORT, FileStamp, ModuleGraph, file_stamp, page_modules, resolve

PREFIX = "b"  # the bundle's folder at the site root: /b/<hash>/app.js
NAME = "app.js"
GZIP_LEVEL = 6
# The pages served from the bundle. The viewer check loads 17 modules and the test page wants the files.
PAGES = ("index.html", "arena.html", "bench.html", "results.html")

_TOKEN = re.compile(
    r"""'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|//[^\n]*|/\*.*?\*/|[`{}]"""
    r"""|/(?![/*])(?:[^/\\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+/[a-z]*|/""",
    re.DOTALL,
)
_TEMPLATE_TEXT = re.compile(r"(?:[^`\\$]|\\.|\$(?!\{))*", re.DOTALL)
# What can stand before a regular expression; after anything else a slash divides.
_REGEX_BEFORE = re.compile(
    r"(?:^|[(,=:\[!&|?{};+\-*%~^<>]|(?<![\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield))\s*\Z"
)
_IMPORT = re.compile(STATIC_IMPORT.pattern + r"[ \t]*;?", re.MULTILINE)
# (what stands before `import` is checked after it: a pattern that starts with a word is found much faster)
_WORD = r"import(?:(?<=\.\.\.import)|(?<![\w$.]import))"
_LAZY = re.compile(_WORD + r"""\(\s*(["'])([^"'\n]+)\1\s*,?\s*\)""")
_EXPORT = re.compile(r"^export\b[ \t]*", re.MULTILINE)
_DECLARED = re.compile(r"(?:async\s+)?function\s*\*?\s*([\w$]+)|class\s+([\w$]+)")
_VARIABLE = re.compile(r"(const|let|var)\s+")
_LATE = re.compile(_WORD + r"\s*\(")
_META = re.compile(_WORD + r"\s*\.\s*meta\b(?:\s*\.\s*(url|resolve)\b)?")
_RESOLVED = re.compile(_WORD + r"""\s*\.\s*meta\s*\.\s*resolve\s*\(\s*(["'])([^"'\n]+)\1\s*,?\s*\)""")
_CHANGES = re.compile(r"^(?:let|var)\s+", re.MULTILINE)
_SETTLES = re.compile(r"^(?:const|class)\s+", re.MULTILINE)
_STRUCTURE = re.compile(r"[()\[\]{},;]")
_NESTING = re.compile(r"[()\[\]{},;]|=>|\bawait\b")
# A parenthesis after one of these holds a condition, not the parameters of a function.
_CONDITION = re.compile(r"\b(?:if|for|while|switch|catch|with|await)\s*\Z")


class BundleError(ValueError):
    """Module syntax the bundle cannot carry; the page is served with plain modules instead."""


def clean(source: str) -> tuple[str, str]:
    """`source` without its comments, and the same text with strings, templates and regular
    expressions blanked, so that what is left is code. Both keep every line break."""
    out, masked = [], []
    start = at = depth = 0
    templates: list[int] = []  # the brace depth at which each open `${` closes

    def keep(end: int) -> None:
        nonlocal start
        out.append(source[start:end])
        masked.append(source[start:end])
        start = end

    def blank(end: int) -> None:
        nonlocal start
        text = source[start:end]
        out.append(text)
        masked.append(re.sub(r"[^\n]", " ", text))
        start = end

    def divides(at: int) -> bool:
        """Whether a slash at `at` divides, rather than starting a regular expression: what the code
        before it, without comments, ends with."""
        before, piece = source[start:at].rstrip(), len(masked)
        while not before and piece:
            piece -= 1
            before = masked[piece].rstrip()
        if before.endswith(("++", "--")):
            return True
        if before.endswith(")"):
            before = ("".join(masked[max(0, piece - 40) : piece]) + before)[-4000:]
            closed = 0
            for open_at in range(len(before) - 1, -1, -1):
                closed += (before[open_at] == ")") - (before[open_at] == "(")
                if not closed:
                    return not _CONDITION.search(before, 0, open_at)
            return True
        return not _REGEX_BEFORE.search(before[-24:])

    def template(begin: int) -> int:
        """Blank a template's text from `begin`, up to its closing backtick or its next `${`."""
        keep(begin)
        end = _TEMPLATE_TEXT.match(source, begin).end()
        if end >= len(source):
            raise BundleError("an unterminated template literal")
        blank(end)
        if source[end] == "`":
            return end + 1
        templates.append(depth)
        return end + 2

    while match := _TOKEN.search(source, at):
        token, at = match[0], match.end()
        if token.startswith(("//", "/*")):
            keep(match.start())
            lines = "\n" * token.count("\n") or (" " if token.startswith("/*") else "")
            out.append(lines)
            masked.append(lines)
            start = at
        elif token[0] in "'\"":
            keep(match.start() + 1)
            blank(at - 1)
        elif token[0] == "/":
            if len(token) > 1 and not divides(match.start()):
                keep(match.start())
                blank(at)
            else:
                at = match.start() + 1
        elif token == "`":
            at = template(at)
        elif token == "{":
            depth += 1
        elif templates and templates[-1] == depth:
            templates.pop()
            at = template(at)
        else:
            depth -= 1
    keep(len(source))
    return "".join(out), "".join(masked)


def _names(clause: str) -> list[tuple[str, str]]:
    """`{ a, b as c }` as [("a", "a"), ("b", "c")]."""
    found = []
    for item in clause.split(","):
        words = item.split()
        if len(words) == 3 and words[1] == "as":
            found.append((words[0], words[2]))
        elif len(words) == 1:
            found.append((words[0], words[0]))
        elif words:
            raise BundleError(f"an import or export name {item.strip()!r}")
    return found


def _declared(masked: str, at: int) -> tuple[list[str], int] | None:
    """What `const a = 1, { b } = c;` declares, from just after `const`: each declarator up to its
    equals sign, and where the statement ends. None without a closing semicolon."""
    found, depth, begin = [], 0, at
    for match in _STRUCTURE.finditer(masked, at):
        mark = match[0]
        if mark in "([{":
            depth += 1
        elif mark in ")]}":
            depth -= 1
        elif depth == 0:
            found.append(masked[begin : match.start()].partition("=")[0].strip())
            begin = match.end()
            if mark == ";":
                return found, begin
        if depth < 0:
            break
    return None


def _declarators(masked: str, at: int) -> list[str]:
    """The names `const a = 1, b = 2;` declares, from just after `const`."""
    declared = _declared(masked, at)
    if declared is None:
        raise BundleError("an exported declaration without its closing semicolon")
    if not all(re.fullmatch(r"[\w$]+", name) for name in declared[0]):
        raise BundleError("an exported declaration that is not a plain name")
    return declared[0]


def _class_end(masked: str, at: int) -> int | None:
    """Where the class declared at `at` ends."""
    depth = 0
    for match in _STRUCTURE.finditer(masked, at):
        depth += (match[0] in "([{") - (match[0] in ")]}")
        if match[0] == "}" and depth == 0:
            return match.end()
    return None


def _plain_import(masked: str, at: int) -> bool:
    """Whether the `import(` whose arguments start at `at` is a call with one of them, rather than one
    with options or a method of that name."""
    depth = 0
    for match in _STRUCTURE.finditer(masked, at):
        rest = masked[match.end() : match.end() + 400].lstrip()
        depth += (match[0] in "([{") - (match[0] in ")]}")
        if depth < 0:
            return not rest.startswith("{")
        if depth == 0 and match[0] == "," and not rest.startswith(")"):
            return False
    return False


def _waits(masked: str) -> bool:
    """Whether running the module waits for something: an `await` that is in none of its functions."""
    if "await" not in masked:
        return False
    inside = [False]  # for each open bracket, outermost first: whether it is in a function
    arrow = [False]  # and whether an arrow function's body, one without braces, has begun in it
    opened, group = [], 0  # where each one opened, and the last to close
    for match in _NESTING.finditer(masked, 0, masked.rindex("await") + len("await")):
        mark, at = match[0], match.start()
        if mark in ("(", "["):
            inside.append(inside[-1] or arrow[-1])
            arrow.append(False)
            opened.append(at)
        elif mark == "{":
            before = masked[max(0, at - 400) : at].rstrip()
            body = before.endswith("=>")
            if body:
                arrow[-1] = False
            elif before.endswith(")"):
                body = not _CONDITION.search(masked, max(0, group - 24), group)
            inside.append(inside[-1] or arrow[-1] or body)
            arrow.append(False)
            opened.append(at)
        elif mark in (")", "]", "}"):
            if opened:
                group = opened.pop()
                inside.pop()
                arrow.pop()
        elif mark == "=>":
            arrow[-1] = True
        elif mark in (",", ";"):
            arrow[-1] = False
        elif not inside[-1] and not arrow[-1]:
            return True
    return False


class Module:
    """One module's source with its imports and exports read out of it."""

    def __init__(self, source: str):
        text, masked = clean(source)
        self.imports: list[dict] = []  # {"from", "names": [(theirs, ours)], "all": a namespace's name or None}
        self.exports: dict[str, str] = {}  # exported name -> the local name it reads
        self.reexports: list[tuple[str, list[tuple[str, str]] | str | None]] = []
        self.sources: list[tuple[str, dict | tuple]] = []  # both of them, in the order they are written
        self.awaits = _waits(masked)
        edits: list[tuple[int, int, str]] = []
        for match in _IMPORT.finditer(text):
            if not masked.startswith(("import", "export"), match.start()):
                continue  # (an example inside a template literal)
            statement, target = match[0], match[1]
            if re.match(r"\s*(?:with|assert)\s*\{", masked[match.end() : match.end() + 40]):
                raise BundleError("import attributes")
            clause = re.sub(r"""(?:\bfrom\s*)?["'][^"'\n]+["'][ \t]*;?\Z""", "", statement).strip()
            edits.append((match.start(), match.end(), "\n" * statement.count("\n")))
            if statement.startswith("export"):
                self._reexport(clause, target)
                self.sources.append(("export", self.reexports[-1]))
            else:
                self._import(clause, target)
                self.sources.append(("import", self.imports[-1]))
        taken = {begin for begin, _, _ in edits}
        for match in _EXPORT.finditer(masked):
            if match.start() not in taken:
                edits.append(self._export(text, masked, match))
        for match in _CHANGES.finditer(masked):
            for declared in (_declared(masked, match.end()) or ([masked[match.end() :].partition("\n")[0]], 0))[0]:
                if set(re.findall(r"[\w$]+", declared)) & set(self.exports.values()):
                    raise BundleError("an exported variable that can change")
        self.namespaces = {}
        for item in self.imports:
            if item["all"]:
                whole = item["all"] in self.exports.values()
                self.namespaces[item["all"]] = None if whole else self._members(masked, item["all"], edits)
        self.text = _edited(text, edits)
        self.masked = _edited(masked, edits)
        if re.search(r"^(?:import|export)\b(?!\()", self.masked, re.MULTILINE):
            raise BundleError("an import or export statement it cannot read")
        if any(match[1] is None for match in _META.finditer(self.masked)):
            raise BundleError("import.meta for something other than its url or resolve")
        if not all(_plain_import(self.masked, match.end()) for match in _LATE.finditer(self.masked)):
            raise BundleError("an import() with options, or a method named import")

    def targets(self) -> list[str]:
        """The specifiers of its static imports and re-exports, in the order they are written."""
        return [source["from"] if kind == "import" else source[0] for kind, source in self.sources]

    def lazy(self) -> list[re.Match]:
        """Its `import("./x.js")` calls: those in the code, not in a string or a template."""
        return [match for match in _LAZY.finditer(self.text) if self.masked.startswith("import", match.start())]

    def resolved(self) -> list[str]:
        """The modules its `import.meta.resolve("./x.js")` calls name, as written."""
        return [match[2] for match in _RESOLVED.finditer(self.text) if self.masked.startswith("import", match.start())]

    def settles(self) -> list[int]:
        """Where its top-level constants and classes have just been given their values."""
        found = []
        for match in _SETTLES.finditer(self.masked):
            if match[0].startswith("class"):
                end = _class_end(self.masked, match.end())
            else:
                declared = _declared(self.masked, match.end())
                end = declared and declared[1]
            if end:
                found.append(end)
        return found

    def _import(self, clause: str, target: str) -> None:
        clause = clause.removeprefix("import").strip()
        names, everything = [], None
        if braces := re.search(r"\{(.*)\}\Z", clause, re.DOTALL):
            names = _names(braces[1])
            clause = clause[: braces.start()].strip().rstrip(",").strip()
        elif star := re.search(r"\*\s*as\s+([\w$]+)\Z", clause):
            everything = star[1]
            clause = clause[: star.start()].strip().rstrip(",").strip()
        if clause:
            names.append(("default", clause))
        self.imports.append({"from": target, "names": names, "all": everything})

    def _reexport(self, clause: str, target: str) -> None:
        clause = clause.removeprefix("export").strip()
        if braces := re.fullmatch(r"\{(.*)\}", clause, re.DOTALL):
            self.reexports.append((target, _names(braces[1])))
        elif star := re.fullmatch(r"\*(?:\s*as\s+([\w$]+))?", clause):
            self.reexports.append((target, star[1]))
        else:
            raise BundleError(f"the export {clause!r}")

    def _export(self, text: str, masked: str, match) -> tuple[int, int, str]:
        """Read one local export statement and return the edit that leaves its declaration behind."""
        at = match.end()
        if masked.startswith("{", at):
            end = masked.index("}", at)
            for ours, theirs in _names(masked[at + 1 : end]):
                self.exports[theirs] = ours
            stop = end + 1 + (masked[end + 1 : end + 2] == ";")
            return match.start(), stop, "\n" * text.count("\n", match.start(), stop)
        if default := re.compile(r"default\b\s*").match(masked, at):
            declared = _DECLARED.match(masked, default.end())
            name = declared and (declared[1] or declared[2])
            if name and name != "extends":
                self.exports["default"] = name
                return match.start(), default.end(), ""
            self.exports["default"] = "__default"
            return match.start(), default.end(), "const __default = "
        if declared := _DECLARED.match(masked, at):
            name = declared[1] or declared[2]
            self.exports[name] = name
        elif variable := _VARIABLE.match(masked, at):
            if variable[1] != "const":
                raise BundleError("an exported variable that can change")
            self.exports.update((name, name) for name in _declarators(masked, variable.end()))
        else:
            raise BundleError("an export it cannot read")
        return match.start(), at, ""

    @staticmethod
    def _members(masked: str, name: str, edits) -> list[str] | None:
        """The members read from a namespace import (`THREE.Vector3`), or None when it is used whole."""
        members = set()
        skip = [(begin, end) for begin, end, _ in edits]
        # (after a dot it is a property of something else, unless the dots are a spread's)
        pattern = r"(?<![\w$])(?:(?<=\.\.\.)|(?<!\.))%s(?![\w$])(?:\.([\w$]+))?" % re.escape(name)
        for match in re.finditer(pattern, masked):
            if any(begin <= match.start() < end for begin, end in skip):
                continue
            if match[1] is None:
                return None
            members.add(match[1])
        return sorted(members)


def _edited(text: str, edits: list[tuple[int, int, str]]) -> str:
    parts, at = [], 0
    for begin, end, replacement in sorted(edits):
        parts += [text[at:begin], replacement]
        at = end
    return "".join([*parts, text[at:]])


def _cycles(graph: dict[str, list[str]]) -> dict[str, int]:
    """Each module's import cycle, as a number shared by the modules in it (Tarjan, without recursion)."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    group: dict[str, int] = {}
    stack: list[str] = []
    for root in graph:
        if root in index:
            continue
        work = [(root, iter(graph[root]))]
        index[root] = low[root] = len(index)
        stack.append(root)
        while work:
            node, targets = work[-1]
            for target in targets:
                if target not in index:
                    index[target] = low[target] = len(index)
                    stack.append(target)
                    work.append((target, iter(graph[target])))
                    break
                if target not in group:
                    low[node] = min(low[node], index[target])
            else:
                work.pop()
                if work:
                    low[work[-1][0]] = min(low[work[-1][0]], low[node])
                if low[node] == index[node]:
                    while True:
                        member = stack.pop()
                        group[member] = index[node]
                        if member == node:
                            break
    return group


# The bundle's own code. `__r` runs a module once and returns its exports. Exports are getters while a
# module runs, so a module in a cycle can already call its functions, and plain values from then on.
# `__v` is a module's `import.meta.resolve`: from its own address, through the page's import map.
# `__l` fills in what a module takes from one that is still running: what there is of it, then each
# constant and class as the other reaches it (`__s`), as a browser's live bindings would.
_RUNTIME = """\
const __root = new URL("../../", import.meta.url).href, __defs = {}, __mods = {};
const __u = (id) => __root + id;
const __x = (to, from) => { for (const k in from) Object.defineProperty(to, k, { get: from[k], enumerable: true, configurable: true }); };
const __end = (m) => {
  for (const k in m.ns) try { Object.defineProperty(m.ns, k, { value: m.ns[k], enumerable: true }); } catch {}
  m.done = true;
  for (const fill of m.late.splice(0)) fill();
};
const __new = (id) => (__mods[id] = { ns: { __proto__: null, [Symbol.toStringTag]: "Module" }, done: false, late: [], run: null });
const __r = (id) => {
  let m = __mods[id];
  if (!m) { m = __new(id); try { __defs[id](m.ns); __end(m); } catch (error) { m.failed = { error }; } }
  if (m.failed) throw m.failed.error;
  return m.ns;
};
const __a = (id) => {
  const m = __mods[id] || __new(id);
  m.run ||= __defs[id](m.ns).then(() => { __end(m); return m.ns; });
  return m.run;
};
const __i = async (id, to) => import(/^\\.\\.?\\//.test(to = `${to}`) ? new URL(to, __u(id)).href : to);
const __v = (id) => (to) => import.meta.resolve(/^\\.\\.?\\//.test(to = `${to}`) ? new URL(to, __u(id)).href : to);
const __s = (id) => { for (const fill of __mods[id].late) fill(); };
const __l = (id, set) => {
  __r(id);
  const m = __mods[id];
  const fill = () => { for (const k in set) try { set[k](m.ns[k]); } catch {} };
  fill();
  if (!m.done) m.late.push(fill);
};
"""


class Bundle:
    """The joined script for one state of the files: its bytes, its name and its shims."""

    def __init__(self, modules: dict[str, Module], links: dict[str, dict[str, str]]):
        self.modules = modules
        self.links = links  # url -> {specifier as written: url}
        graph = {url: list(dict.fromkeys(self._static(url))) for url in modules}
        self.group = _cycles(graph)
        self.cycles = {number for number, size in Counter(self.group.values()).items() if size > 1}
        self.waits = self._waiting(graph)
        self.exports = {url: self._exports(url, ()) for url in modules}
        self._check_names()
        self.order = list(modules)
        parts = [_RUNTIME]
        parts.extend(self._block(url) for url in self.order)
        parts.append("export { __r, __a };\n//# sourceMappingURL=%s.map\n" % NAME)
        self.code = "".join(parts).encode()
        named = hashlib.sha256(self.code)  # (and its shims, which a browser keeps under the same name)
        for url in self.order:
            named.update(self.shim(url).encode())
        self.hash = named.hexdigest()[:16]
        self._gzipped: bytes | None = None
        self._lock = threading.Lock()

    @property
    def path(self) -> str:
        return f"{PREFIX}/{self.hash}/{NAME}"

    def gzipped(self) -> bytes:
        with self._lock:
            if self._gzipped is None:
                self._gzipped = gzip.compress(self.code, compresslevel=GZIP_LEVEL, mtime=0)
            return self._gzipped

    def _static(self, url: str) -> list[str]:
        # (imports run in source order; a re-export is an import too)
        return [self.links[url][target] for target in self.modules[url].targets()]

    def _waiting(self, graph: dict[str, list[str]]) -> set[str]:
        """Modules that finish running asynchronously: those with a top-level await and all that import them."""
        importers: dict[str, list[str]] = {}
        for url, targets in graph.items():
            for target in targets:
                importers.setdefault(target, []).append(url)
        pending = [url for url, module in self.modules.items() if module.awaits]
        found: set[str] = set()
        while pending:
            url = pending.pop()
            if url in found:
                continue
            found.add(url)
            if any(self.group[url] == self.group[other] for other in graph[url]):
                raise BundleError(f"{url}: a top-level await inside an import cycle")
            pending += importers.get(url, [])
        return found

    def _exports(self, url: str, seen: tuple) -> list[str]:
        names = list(self.modules[url].exports)
        for target, taken in self.modules[url].reexports:
            if isinstance(taken, list):
                names += [theirs for _, theirs in taken]
            elif taken:
                names.append(taken)
            else:
                source = self.links[url][target]
                if source in seen:
                    raise BundleError(f"{url}: a cycle of export * statements")
                names += [name for name in self._exports(source, (*seen, url)) if name != "default"]
        return list(dict.fromkeys(names))

    def _find(self, url: str, name: str, seen: frozenset = frozenset()) -> tuple[str, str] | None:
        """The module an exported name comes from and its name there, or None when there is no such export."""
        if (url, name) in seen:
            return None
        seen |= {(url, name)}
        module, links = self.modules[url], self.links[url]
        if name in module.exports:
            return url, module.exports[name]
        for target, taken in module.reexports:
            for ours, theirs in taken if isinstance(taken, list) else ():
                if theirs == name:
                    return self._find(links[target], ours, seen)
            if taken == name:
                return links[target], "*"
        everything = [links[target] for target, taken in module.reexports if taken is None and name != "default"]
        found = {self._find(source, name, seen) for source in everything} - {None}
        if len(found) > 1:
            raise BundleError(f"{url}: two export * statements that both give {name}")
        return found.pop() if found else None

    def _check_names(self) -> None:
        """Refuse a name that is imported or passed on but not there, as a browser would."""
        for url, module in self.modules.items():
            for name in self.exports[url]:
                if self._find(url, name) is None:
                    raise BundleError(f"{url} passes on {name}, which is not exported")
            for item in module.imports:
                for name, _ in item["names"]:
                    if name not in self.exports[self.links[url][item["from"]]]:
                        raise BundleError(f"{url} imports {name}, which {item['from']} does not export")

    def _run(self, url: str) -> str:
        return ("await __a(%s)" if url in self.waits else "__r(%s)") % json.dumps(url[1:])

    def _block(self, url: str) -> str:
        """One module as a function: a header line with its exports and imports, then its own lines."""
        module, links = self.modules[url], self.links[url]
        name_of = json.dumps
        # (a name taken from a module of its own cycle and exported again is read there, where it may be new)
        passed = {
            ours: f"__mods[{name_of(links[item['from']][1:])}].ns[{name_of(theirs)}]"
            for item in module.imports
            if self.group[links[item["from"]]] == self.group[url]
            for theirs, ours in item["names"]
        }
        getters = [f"{name_of(name)}: () => {passed.get(local, local)}" for name, local in module.exports.items()]
        head = []
        if url in self.waits and len(module.sources) > 1:
            # (start them all, then wait: one may be waiting for what the next one does)
            started = [
                f"{'__a' if source in self.waits else '__r'}({name_of(source[1:])})" for source in self._static(url)
            ]
            head.append(f"await Promise.all([{', '.join(started)}]);")
        own = {"default", *module.exports}
        for _, taken in module.reexports:
            own.update([theirs for _, theirs in taken] if isinstance(taken, list) else [taken] if taken else [])
        for at, (kind, source) in enumerate(module.sources):
            if kind == "import":
                head += self._taken(url, at, source)
                continue
            target, taken = links[source[0]], source[1]
            head.append(f"const __e{at} = {self._run(target)};")
            if isinstance(taken, list):
                getters += [f"{name_of(theirs)}: () => __e{at}[{name_of(ours)}]" for ours, theirs in taken]
            elif taken:
                getters.append(f"{name_of(taken)}: () => __e{at}")
            else:
                getters += [
                    f"{name_of(name)}: () => __e{at}[{name_of(name)}]"
                    for name in self.exports[target]
                    if name not in own
                ]
        opening = "(async function" if url in self.waits else "(function"
        return (
            f"__defs[{name_of(url[1:])}] = {opening} (__ns) {{ __x(__ns, {{ {', '.join(getters)} }}); "
            f"{' '.join(head)}\n{self._body(url)}\n}});\n"
        )

    def _taken(self, url: str, at: int, item: dict) -> list[str]:
        """The statements that run one import and name what it takes."""
        source = self.links[url][item["from"]]
        in_cycle = self.group[source] == self.group[url]
        names, head = item["names"], []
        if item["all"]:
            members = self.modules[url].namespaces[item["all"]]
            if members is None or in_cycle:
                head.append(f"const {item['all']} = {self._run(source)};")
            else:
                # (only the members it reads, as a plain object: faster than 400 exports' worth)
                picked = ", ".join(f"{name}: __i{at}.{name}" for name in members)
                head.append(f"const __i{at} = {self._run(source)}, {item['all']} = {{ {picked} }};")
        if names and in_cycle:
            aliases: dict[str, list[str]] = {}
            for theirs, name in names:
                aliases.setdefault(theirs, []).append(name)
            ours = [name for _, name in names]
            value = "v"
            while value in ours:
                value += "_"
            setters = ", ".join(
                f"{json.dumps(theirs)}: ({value}) => ({' = '.join(local)} = {value})"
                for theirs, local in aliases.items()
            )
            head.append(f"let {', '.join(ours)}; __l({json.dumps(source[1:])}, {{ {setters} }});")
        elif names:
            taken = ", ".join(theirs if theirs == ours else f"{json.dumps(theirs)}: {ours}" for theirs, ours in names)
            head.append(f"const {{ {taken} }} = {self._run(source)};")
        return head or [f"{self._run(source)};"]

    def _body(self, url: str) -> str:
        """The module's own lines, with what the browser would have told it about itself written in."""
        module, name = self.modules[url], json.dumps(url[1:])
        edits = [
            (match.start(), match.end(), f"{'__v' if match[1] == 'resolve' else '__u'}({name})")
            for match in _META.finditer(module.masked)
        ]
        ran = set()
        for match in module.lazy():
            target = self.links[url].get(match[2])
            if target is not None:
                ran.add(match.start())
                call = "__a" if target in self.waits else "__r"
                run = f"Promise.resolve().then(() => {call}({json.dumps(target[1:])}))"
                edits.append((match.start(), match.end(), run))
        for match in _LATE.finditer(module.masked):
            if match.start() not in ran:
                edits.append((match.start(), match.end(), f"__i({name}, "))
        # (what is replaced keeps its line breaks, for the source map)
        edits = [(begin, end, new + "\n" * module.text.count("\n", begin, end)) for begin, end, new in edits]
        if self.group[url] in self.cycles:
            edits += [(end, end, f" __s({name});") for end in module.settles()]
        return _edited(module.text, edits)

    def shim(self, url: str) -> str | None:
        """The module served at /b/<hash><url>: the bundle's copy of `url`, for whoever imports it by address."""
        if url not in self.modules:
            return None
        up = "../" * url.count("/")
        names = [name for name in self.exports[url] if name != "default"]
        # (a top-level await only where the module itself needs one)
        run = ("__a", "await __a") if url in self.waits else ("__r", "__r")
        lines = [
            f'import {{ {run[0]} }} from "./{up[3:]}{NAME}";',
            f"const __m = {run[1]}({json.dumps(url[1:])});",
        ]
        if names:
            lines.append("export const { %s } = __m;" % ", ".join(names))
        if "default" in self.exports[url]:
            lines.append("export default __m.default;")
        return "\n".join(lines) + "\n"

    def files(self) -> dict[str, bytes]:
        """Everything the bundle serves, by path from the site root: what a static host needs of it."""
        folder = f"{PREFIX}/{self.hash}"
        out = {self.path: self.code, f"{self.path}.map": self.source_map().encode()}
        out.update({f"{folder}{url}": self.shim(url).encode() for url in self.order})
        return out

    def source_map(self) -> str:
        """A source map from the bundle's lines to the modules', so errors and debuggers name the real files."""
        rows = [""] * (_RUNTIME.count("\n"))
        last_source = last_line = 0
        for at, url in enumerate(self.order):
            rows.append("")  # (the header line)
            lines = self.modules[url].text.count("\n") + 1
            rows.append("A" + _vlq(at - last_source) + _vlq(-last_line) + "A")
            rows += ["AACA"] * (lines - 1)
            rows.append("")  # (the closing line)
            last_source, last_line = at, lines - 1
        return json.dumps(
            {
                "version": 3,
                "file": NAME,
                "sources": [f"../../{url[1:]}" for url in self.order],
                "names": [],
                "mappings": ";".join(rows),
            },
            separators=(",", ":"),
        )

    def import_map(self, imports: dict[str, str], loose: list[str]) -> dict[str, str]:
        """The page's import map: the folders of the bundled modules lead to the shims, and so do the
        page's own names for them. A `loose` module, in those folders but not in the bundle, stays itself."""
        shims = f"/{PREFIX}/{self.hash}"
        folders = {"/" + url.split("/")[1] + "/" for url in self.order}
        out = {name: f"{shims}{url}" if self._has(url) else url for name, url in imports.items()}
        out.update({folder: f"{shims}{folder}" for folder in sorted(folders)})
        out.update({url: url for url in loose})
        return out

    def _has(self, url: str) -> bool:
        return url in self.modules or (url.endswith("/") and any(module.startswith(url) for module in self.modules))


_BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def _vlq(value: int) -> str:
    bits = -value << 1 | 1 if value < 0 else value << 1
    out = ""
    while True:
        digit, bits = bits & 31, bits >> 5
        out += _BASE64[digit | (32 if bits else 0)]
        if not bits:
            return out


def _state(file: str | Path) -> FileStamp | None:
    """File identity, change and modification times and size, or None when it is gone."""
    try:
        return file_stamp(os.stat(file))
    except OSError:
        return None


class Bundler:
    """Builds the bundle for a static root's pages, again only when a file in it changes."""

    KEPT = 4  # (a page opened before an edit still finds the bundle it named)

    def __init__(self, root: Path, pages: tuple[str, ...] = PAGES):
        self.graph = ModuleGraph(root)
        self.root = Path(root)
        self.pages = pages
        self._files: dict[str, tuple[FileStamp | None, Module, dict[str, list[str]]]] = {}
        self._seen: dict[str, FileStamp | None] = {}  # every file the bundle was made from, as it was
        self._bundle: Bundle | None = None
        self._recent: dict[str, Bundle] = {}
        self._lock = threading.Lock()

    def _read(self, url: str, file: Path):
        key = _state(file)
        cached = self._files.get(url)
        if cached is None or cached[0] != key:
            try:
                module = Module(file.read_text(encoding="utf-8"))
            except BundleError as error:
                raise BundleError(f"{url}: {error}") from None
            # (a module named for something else to start joins the bundle as a lazy import's does)
            lazy = [match[2] for match in module.lazy()] + module.resolved()
            cached = key, module, {"static": module.targets(), "lazy": lazy}
            self._files[url] = cached
        return cached

    def current(self) -> Bundle:
        """The bundle for the files as they are now."""
        with self._lock:
            if self._bundle is None or any(_state(file) != key for file, key in self._seen.items()):
                # (a build that fails leaves both as they were, so the next page tries again)
                self._bundle = self._build()
                self._recent[self._bundle.hash] = self._bundle
                while len(self._recent) > self.KEPT:
                    del self._recent[next(iter(self._recent))]
            return self._bundle

    def _build(self) -> Bundle:
        """Read the pages and every module they reach, parsing only the files that changed."""
        entries, imports, seen = [], {}, {}
        for page in self.pages:
            seen[str(self.root / page)] = _state(self.root / page)
            found, mapped = page_modules((self.root / page).read_text(encoding="utf-8"))
            entries += found
            imports.update(mapped)
        modules, links = {}, {}
        pending = list(dict.fromkeys(entries))
        while pending:
            url = pending.pop(0)
            if url in modules:
                continue
            file = self.graph.file(url)
            if file is None:
                raise BundleError(f"{url} is not a file")
            key, module, wanted = self._read(url, file)
            seen[str(file)] = key
            modules[url] = module
            links[url] = {}
            for specifier in wanted["static"] + wanted["lazy"]:
                target = resolve(specifier, url, imports)
                if target is None or self.graph.file(target) is None:
                    if specifier in wanted["static"]:
                        raise BundleError(f"{url} imports {specifier}, which is not a file")
                    continue
                links[url][specifier] = target
                pending.append(target)
        bundle = Bundle(modules, links)
        self._seen = seen
        return bundle

    def loose(self, bundle: Bundle) -> list[str]:
        """The modules under the bundled folders that no page of the bundle loads."""
        root, found = str(self.root), []
        for folder in sorted({url.split("/")[1] for url in bundle.order}):
            for path, _, names in os.walk(os.path.join(root, folder)):
                base = path[len(root) :].replace(os.sep, "/")
                found += [f"{base}/{name}" for name in names if name.endswith(".js")]
        return sorted(url for url in found if url not in bundle.modules)

    def outside(self, path: str) -> Path | None:
        """The file behind an address in a bundle's folder that the bundle does not have: the page's import
        map sends every module there, also one saved since the page loaded or asked for with a query."""
        parts = path.strip("/").split("/", 2)
        with self._lock:
            known = len(parts) == 3 and parts[0] == PREFIX and parts[1] in self._recent
        return self.graph.file("/" + parts[2]) if known else None

    def asset(self, path: str) -> tuple[bytes, bytes | None, str] | None:
        """What /b/<hash>/... serves: (bytes, their gzip form or None, content type), or None when there is nothing."""
        parts = path.strip("/").split("/", 2)
        if len(parts) != 3 or parts[0] != PREFIX:
            return None
        with self._lock:
            bundle = self._recent.get(parts[1])
        if bundle is None:
            return None
        if parts[2] == NAME:
            return bundle.code, bundle.gzipped(), "text/javascript; charset=utf-8"
        if parts[2] == NAME + ".map":
            return bundle.source_map().encode(), None, "application/json"
        shim = bundle.shim("/" + parts[2])
        return None if shim is None else (shim.encode(), None, "text/javascript; charset=utf-8")


_IMPORT_MAP = re.compile(r"""<script\b[^>]*\btype=["']importmap["'][^>]*>.*?</script\s*>\s*""", re.I | re.S)
_ENTRY = re.compile(r"""(<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["'])([^"']+)(["'])""", re.I)
_HEAD_END = re.compile(r"</head\s*>", re.IGNORECASE)


class PageModules(NamedTuple):
    """What a bundled page names: its entries' addresses, its preload hints and its import map."""

    entries: dict[str, str]  # an entry as the page has it -> the address it is served at
    preloads: list[str]
    imports: dict[str, str]


def page_bundle(page: str, bundler: Bundler) -> PageModules:
    """How the page loads its modules from the bundle.

    An entry with imports of its own runs from the bundle. One without (js/start.js, which reports a
    failed download of everything else) stays a file of its own.
    """
    bundle = bundler.current()
    entries, imports = page_modules(page)
    shims = f"/{PREFIX}/{bundle.hash}"
    if any(entry not in bundle.modules for entry in entries):
        raise BundleError("a page's entry is not in the bundle")
    ahead = [f"{shims}/{NAME}"]
    served = {}
    for entry in entries:
        module = bundle.modules[entry]
        alone = not module.imports and not module.reexports
        served[entry] = entry if alone else f"{shims}{entry}"
        ahead.append(served[entry])
        if alone:
            # (what it asks for first, so that those requests leave with the page's others)
            ahead += [f"{shims}{url}" for url in dict.fromkeys(bundle.links[entry].values())]
    return PageModules(served, ahead, bundle.import_map(imports, bundler.loose(bundle)))


def use_bundle(page: str, bundler: Bundler) -> str:
    """The page with its modules taken from the bundle (page_bundle)."""
    served, ahead, mapped = page_bundle(page, bundler)
    page = _ENTRY.sub(
        lambda match: match[1] + served.get(posixpath.join("/", match[2]), match[2]) + match[3],
        _IMPORT_MAP.sub("", page),
    )
    tags = '<script type="importmap">%s</script>\n' % json.dumps({"imports": mapped})
    tags += "".join(f'<link rel="modulepreload" href="{html.escape(url)}">\n' for url in ahead)
    end = _HEAD_END.search(page)
    if end is None:
        raise BundleError("a page without a head")
    return page[: end.start()] + tags + page[end.start() :]


def write_site(out: str | Path, root: str | Path | None = None) -> Bundle:
    """Write the bundle's files under `out`, for scripts/bundled_modules.mjs and the checks that use it."""
    root = Path(root) if root else Path(__file__).resolve().parent.parent / "static"
    bundle = Bundler(root, PAGES).current()
    for name, data in bundle.files().items():
        path = Path(out) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return bundle
