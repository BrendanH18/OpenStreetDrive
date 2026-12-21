"""The results, arena, benchmark and viewer check pages share one frame (static/css/pages.css): the same
header with the page you are on marked, a skip link, and the shared sheet before the page's own. Offline;
reads files only.
"""

import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

STATIC = Path(__file__).resolve().parent.parent / "static"
LINKS = ["/", "/results", "/arena", "/bench"]
OWN = {"results": "results.css", "arena": "arena.css", "bench": "bench.css", "viewer-check": "viewer-check.css"}


class Page(HTMLParser):
    def __init__(self, name):
        super().__init__()
        self.source = (STATIC / f"{name}.html").read_text(encoding="utf-8")
        self.path = []
        self.body = set()
        self.sheets = []
        self.links = []  # (href, aria-current) of the header's navigation
        self.header = None
        self.headings = 0
        self.feed(self.source)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("rel") == "stylesheet":
            self.sheets.append(attrs["href"].rsplit("/", 1)[-1])
        if tag == "body":
            self.body = set(attrs.get("class", "").split())
        if tag == "header":
            self.header = (attrs.get("class"), self.path[-1])
        if tag == "h1":
            self.headings += 1
        if tag == "a" and "nav" in self.path and "header" in self.path:
            self.links.append((attrs["href"], attrs.get("aria-current")))
        if tag not in ("link", "meta", "img", "input", "br", "hr", "progress"):
            self.path.append(tag)

    def handle_endtag(self, tag):
        if tag in self.path:
            while self.path.pop() != tag:
                pass


class PageFrameTests(unittest.TestCase):
    def test_every_page_uses_the_shared_frame(self):
        for name, own in OWN.items():
            page = Page(name)
            with self.subTest(page=name):
                self.assertIn("page", page.body)
                self.assertEqual(page.header, ("page-head", "main"))
                self.assertEqual(page.headings, 1)
                self.assertIn('class="skip-link"', page.source)
                order = [page.sheets.index(sheet) for sheet in ("app.css", "pages.css", own, "a11y.css")]
                self.assertEqual(order, sorted(order))

    def test_the_header_links_every_page_and_marks_the_one_you_are_on(self):
        for name in ("results", "arena", "bench"):
            links = Page(name).links
            with self.subTest(page=name):
                self.assertEqual([href for href, _ in links][: len(LINKS)], LINKS)
                self.assertEqual([href for href, current in links if current == "page"], [f"/{name}"])

    def test_the_shared_sheet_uses_the_colour_tokens(self):
        # (the tokens of app.css, which high-contrast mode lifts)
        tokens = set(re.findall(r"^\s*(--[\w-]+):", (STATIC / "css/app.css").read_text(encoding="utf-8"), re.M))
        for sheet in ("pages.css", "bench.css"):
            css = (STATIC / "css" / sheet).read_text(encoding="utf-8")
            with self.subTest(sheet=sheet):
                self.assertEqual(re.findall(r"#[0-9a-fA-F]{3,8}\b(?=[;, )])|rgba?\([^)]*\)", css), [])
                self.assertEqual(sorted(set(re.findall(r"var\((--[\w-]+)\)", css)) - tokens), [])

    def test_motion_is_short_and_only_moves_or_fades(self):
        css = (STATIC / "css/pages.css").read_text(encoding="utf-8")
        for transition in re.findall(r"transition:\s*([^;]+);", css):
            if transition.startswith("none"):
                continue
            with self.subTest(transition=transition):
                for part in transition.split(","):
                    prop, seconds = part.split()[:2]
                    self.assertIn(prop, ("opacity", "transform"))
                    self.assertLessEqual(float(seconds.rstrip("s")), 0.2)
        self.assertRegex(css, r"prefers-reduced-motion: reduce\)\s*\{[^}]*transition: none")


if __name__ == "__main__":
    unittest.main()
