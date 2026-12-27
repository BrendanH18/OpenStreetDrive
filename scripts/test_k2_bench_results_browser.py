"""Playwright checks for /bench and the published results against a running local app.

Drive the same routes on the page, in workers and after worker startup fails. Then use committed
runs for the comparison controls, links, keyboard shortcuts and exports.

sfw uv run --locked --with playwright==1.65.3 python scripts/test_k2_bench_results_browser.py --url http://127.0.0.1:8322
Requires Playwright and its Chromium browser (or --chromium /path/to/chromium).
"""

import csv
import json
import re
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from browser_driving_view import browser_main, click_download
from build_demo import ROOT

TIMEOUT_MS = 120_000
# Kitsilano, city, dry, seed 1, 12 routes, both on Node 22.23.4: Rules passed 12, the cautious agent 9.
SHOWN = "20261121-075157-cautious"
SHOWN_PATH = ROOT / "data/runs" / f"{SHOWN}.json"
COMPARED = "20261121-075044-rules"
# The newest of several saved Edmonton runs of Rules under the same conditions.
REPEATED = "20261201-144911-rules"
OLD = "20261110-190259-rules"
PAID = "20261203-233248-jev"
PAID_EARLIER = "20261121-075524-jev"


def check_drive_workers(browser, url):
    """The real page and both worker entry points agree, including when workers cannot start."""
    reference = None
    for mode, query in (
        ("page", "jobs=1"),
        ("joined", "jobs=2"),
        ("modules", "jobs=2&modules=1"),
        ("fallback", "jobs=2"),
    ):
        # A fresh context with the app's own CSP, so a blocked worker import fails the check.
        page = browser.new_page()
        workers, requests, errors, warnings = [], [], [], []
        page.on("worker", lambda worker: workers.append(urlsplit(worker.url).path))
        page.on("request", lambda request: requests.append(urlsplit(request.url).path))
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: warnings.append(msg.text) if "No drive worker drove" in msg.text else None)
        try:
            page.goto(f"{url}/bench?map=kitsilano&{query}")
            expect(page.locator("#run")).to_be_enabled(timeout=TIMEOUT_MS)
            if mode == "fallback":
                page.evaluate("""() => {
                  window.Worker = class {
                    constructor() { throw new DOMException('Worker startup denied', 'SecurityError'); }
                  };
                }""")
            options = {"brain": "rules", "seed": 1, "count": 2, "npcs": 10, "weather": "rain"}
            run = page.evaluate("opts => window.__bench.run({...opts, save: false})", options)
            expect(page.locator("#status")).to_have_text("Done · 2/2 planned · 2 passed")
            expect(page.locator("#run")).to_be_enabled()
            expect(page.locator("#results tbody tr")).to_have_count(2)
            assert not errors, (mode, errors)
            assert options.items() <= run["config"].items(), (mode, run["config"])
            assert run["saved"] is None, mode
            assert requests.count("/api/map") == 1 and "/api/bench/save" not in requests, mode
            if mode in ("joined", "modules"):
                prefix = r"/b/[0-9a-f]{16}" if mode == "joined" else ""
                assert len(workers) == 2 and all(
                    re.fullmatch(prefix + r"/js/bench/drive-worker\.js", path) for path in workers
                ), (mode, workers)
            else:
                assert not workers, (mode, workers)
            expected = ["s1-1", "s1-2"]
            assert [r["id"] for r in run["results"]] == expected
            if mode == "fallback":
                assert len(warnings) == 2 and all(route in warning for route, warning in zip(expected, warnings)), (
                    warnings
                )
            else:
                assert not warnings, (mode, warnings)
            # Ignore only real clock readings. Compare the complete results in suite order.
            del run["config"]["started_at"]
            for result in run["results"]:
                del result["wall_ms"]
            if reference is None:
                reference = run
            else:
                changed = [key for key in run.keys() | reference.keys() if run.get(key) != reference.get(key)]
                assert run == reference, f"{mode} disagrees with the single-threaded /bench run in {changed}"
            print(f"✓ /bench {mode}: both rainy drives passed in order, one map load, no save", flush=True)
        finally:
            page.close()


def choose(page, select, name):
    """Choose saved run `name` in one of the page's two lists, once the list has loaded. The lists hold the
    newest 30 runs, which newer committed runs can push these out of: the run joins the list first, as one
    opened by a link does (chooseRun, static/js/bench/main.js)."""
    page.wait_for_function(
        "select => document.querySelector(select).options.length > 1", arg=select, timeout=TIMEOUT_MS
    )
    page.evaluate(
        """([select, name]) => {
          const list = document.querySelector(select);
          if ([...list.options].some((option) => option.value === name)) return;
          const option = document.createElement("option");
          option.value = option.textContent = name;
          list.append(option);
        }""",
        [select, name],
    )
    page.locator(select).select_option(name)


def check_bench(page, url):
    page.goto(url + "/bench")
    # With nothing run yet the page says so, and one press opens the newest saved run.
    expect(page.locator("#bench-empty")).to_be_visible(timeout=TIMEOUT_MS)
    expect(page.locator("#bench-shown")).to_be_hidden()
    page.locator("#bench-newest").click()
    expect(page.locator("#status")).to_contain_text("Viewing saved run", timeout=TIMEOUT_MS)
    expect(page.locator("#bench-empty")).to_be_hidden()
    expect(page.locator("#bench-verdict")).to_contain_text("passed")
    choose(page, "#saved-run", SHOWN)
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#bench-conditions")).to_contain_text("cautious · city · dry · seed 1 · 12 routes")
    expect(page.locator("#bench-heldout")).to_be_hidden()
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    # A phone gets a card for every route: its figures under their names, nothing to scroll sideways,
    # and the sorting heads as a strip of buttons.
    original = page.viewport_size
    page.set_viewport_size({"width": 320, "height": 568})
    cards = page.locator("#results tbody tr:visible")
    expect(cards).to_have_count(12)
    assert page.evaluate("""() => document.body.scrollWidth <= innerWidth
        && document.scrollingElement.scrollHeight > innerHeight
        && document.querySelector('#results').scrollWidth <= innerWidth
        && document.querySelector('#results thead button').getBoundingClientRect().height >= 40""")
    missing = cards.evaluate_all("""rows => rows.filter(row => {
      const cells = [...row.cells].slice(3).filter(td =>
        td.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
      return getComputedStyle(row).display !== 'grid'
        || !['Score', 'Time s', 'Km/h'].every(label =>
          cells.some(td => td.dataset.label === label && /[0-9]/.test(td.textContent)))
        || cells.some(td => {
          const {left, right, width} = td.getBoundingClientRect();
          return !td.dataset.label || !width || left < 0 || right > innerWidth;
        });
    }).map(row => row.id)""")
    assert not missing, missing
    page.set_viewport_size(original)
    # Score distribution sparkbar, habits and Wilson confidence interval tooltip on the pass-rate card.
    expect(page.locator("#bench-score-dist")).to_be_visible()
    expect(page.locator("#bench-score-dist")).to_contain_text("Scores 0 to 100:")
    expect(page.locator("#bench-score-dist")).to_contain_text("weakest measures:")
    pass_title = page.locator("#summary .card").first.get_attribute("title")
    assert "95% interval" in pass_title, pass_title
    expect(page.locator("#bench-copy-md")).to_be_enabled()
    expect(page.locator("#bench-clear-filters")).to_be_disabled()

    # Failure reasons are buttons that find their routes.
    reasons = page.locator("#bench-reasons button")
    expect(reasons.first).to_be_visible()
    label = reasons.first.text_content()
    reason, count = label.rsplit(" (", 1)
    reasons.first.click()
    expect(page.locator("#bench-search")).to_have_value(reason)
    expect(page.locator("#bench-count")).to_have_text(f"Showing {count.rstrip(')')} of 12 routes")
    # Comparisons and exclusions in the search.
    page.locator("#bench-search").fill("signals>=0")
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    page.locator("#bench-search").fill("score<0")
    expect(page.locator("#results tbody")).to_contain_text("No matching drives.")
    page.locator("#bench-search").fill("-verdict:pass")
    expect(page.locator("#bench-count")).to_have_text("Showing 3 of 12 routes")
    expect(page.locator("#bench-only")).to_be_enabled()
    # The view is kept in the address.
    page.wait_for_function("location.hash.includes('find=-verdict')")

    # The per-route comparison with the Rules run, and its filter.
    page.locator("#bench-search").fill("")
    expect(page.locator("#bench-changed")).to_be_disabled()
    choose(page, "#compare", COMPARED)
    expect(page.locator('#results thead button[data-sort="compared"]')).to_be_visible(timeout=TIMEOUT_MS)
    expect(page.locator("#results tbody")).to_contain_text("was PASS")
    # The note counts the moved verdicts and summarizes mean score delta; a card's change shows the compared run's value on hover.
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {COMPARED}: 3 routes newly failing")
    expect(page.locator("#comparison-note")).to_contain_text("mean score")
    card_title = page.locator("#summary .delta").first.get_attribute("title")
    assert card_title.startswith("compared run: "), card_title
    compared_title = page.locator("#results tbody tr td span.delta").first.get_attribute("title")
    assert ":" in compared_title, compared_title
    expect(page.locator("#bench-changed")).to_be_enabled()
    page.locator("#bench-changed").check()
    expect(page.locator("#bench-clear-filters")).to_be_enabled()
    page.wait_for_function("location.hash.includes('changed=1')")
    # The score cell explains itself, including point losses and pace split.
    title = page.locator("#results tbody tr td[title^='score ']").first.get_attribute("title")
    assert "comfort: jerk" in title and "\nlost " in title and "km/h while moving" in title, title

    # Only the visible failures go into the CSV. The summary and JSON still cover the whole run.
    page.locator("#bench-failures").check()
    deltas = {"s1-2": -33.2, "s1-8": 19.2, "s1-10": 18.4}

    def visible_ids():
        return cards.evaluate_all("rows => rows.map(row => row.id.slice('route-'.length))")

    assert visible_ids() == list(deltas)
    text = click_download(page.locator("#bench-markdown")).path().read_text(encoding="utf-8")
    assert text.startswith("## Benchmark: cautious\n"), text[:80]
    assert "9 of 12 routes passed" in text, text[:300]
    moved = ", ".join(f"{route} newly failing" for route in deltas)
    assert f"Compared with {COMPARED}: {moved}." in text, text
    saved = json.loads(click_download(page.locator("#bench-json")).path().read_text(encoding="utf-8"))
    assert saved["name"] == SHOWN and saved["saved_at"], (saved.get("name"), saved.get("saved_at"))
    all_ids = [f"s1-{i}" for i in range(1, 13)]
    assert [row["id"] for row in saved["results"]] == all_ids
    with click_download(page.locator("#bench-csv")).path().open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    assert [row["id"] for row in rows] == list(deltas), rows
    for row in rows:
        assert all(row[key] for key in ("length_m", "signals", "progress", "pace")), row
        assert (row["pass"], row["compared_verdict"], row["compared_change"]) == ("false", "PASS", "newly failing"), row
        assert float(row["score_delta"]) == deltas[row["id"]], row

    # Give the newest eligible comparison one score-only change and one verdict-only change.
    match = "20261121-075100-cautious"
    config = saved["config"]
    runs = [
        {"name": "different-weather", "config": {**config, "weather": "rain"}},
        {"name": SHOWN, "config": config},
        {"name": match, "config": config},
        {"name": COMPARED, "config": {**config, "brain": "rules"}},
    ]
    saved["results"][0]["rms_jerk"] = 1
    saved["results"][7].update({"pass": True, "failures": [], "red_lights": 0})
    page.route("**/api/bench/runs?summary=1", lambda route: route.fulfill(json={"runs": runs}), times=1)
    page.route(f"**/api/bench/runs?name={match}", lambda route: route.fulfill(json={**saved, "name": match}), times=1)
    page.reload()
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {COMPARED}", timeout=TIMEOUT_MS)
    expect(page.locator("#bench-changed")).to_be_checked()
    expect(page.locator("#bench-failures")).to_be_checked()
    assert visible_ids() == list(deltas)
    page.locator("#bench-clear-filters").click()
    page.locator("#compare").select_option("")
    expect(page.locator("#comparison-note")).to_be_hidden()
    page.locator("#bench-match").click()
    expect(page.locator("#compare")).to_have_value(match)
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {match}: 1 route")
    expect(page.locator("#route-s1-1 .delta")).to_have_text("-8.3")
    expect(page.locator("#route-s1-8 .delta")).to_have_text("was PASS · 0.0")
    assert visible_ids() == all_ids
    page.locator("#bench-changed").check()
    assert visible_ids() == ["s1-1", "s1-8"]

    # Escape clears the search without disturbing the changed-only filter.
    page.locator("body").click(position={"x": 5, "y": 5})
    page.keyboard.press("/")
    expect(page.locator("#bench-search")).to_be_focused()
    page.locator("#bench-search").fill("s1-8")
    assert visible_ids() == ["s1-8"] and "find=s1-8" in page.url
    page.keyboard.press("Escape")
    expect(page.locator("#bench-search")).to_have_value("")
    assert visible_ids() == ["s1-1", "s1-8"] and "find=" not in page.url
    # Clear filters resets search and filter checkboxes in one click.
    page.locator("#bench-clear-filters").click()
    expect(page.locator("#bench-changed")).not_to_be_checked()
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    expect(page.locator("#bench-clear-filters")).to_be_disabled()
    assert visible_ids() == all_ids
    print("✓ bench: conditions, reasons, searches, comparison column and filter, exports, kept view", flush=True)


def check_bench_tools(page, url):
    """The panels around the route table and the buttons that take a run elsewhere."""
    # A link opens a run by name, even one too old for the list of the newest, and names the columns.
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={OLD}")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {OLD}", timeout=TIMEOUT_MS)
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={SHOWN}&compare={COMPARED}&columns=safety")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {COMPARED}", timeout=TIMEOUT_MS)
    expect(page.locator('#results button[data-sort="score"]')).to_have_count(0)
    page.locator("#bench-columns").select_option("scores")
    expect(page.locator('#results button[data-sort="score"]')).to_be_visible()
    page.wait_for_function("location.hash.includes('columns=scores')")

    # One square per route; a failed one leads to its row, even when a filter hides it.
    expect(page.locator("#bench-strip button")).to_have_count(12)
    expect(page.locator("#bench-strip .failed")).to_have_count(3)
    page.locator("#bench-search").fill("nothing matches this")
    page.locator("#bench-strip .failed").first.click()
    expect(page.locator("#results tr:focus")).to_contain_text("s1-")
    expect(page.locator("#bench-search")).to_have_value("")
    page.locator("#bench-kinds summary").click()
    page.locator("#bench-kinds tbody button", has_text="no signals").click()
    expect(page.locator("#bench-search")).to_have_value("signals<1")
    page.locator("#bench-clear-filters").click()
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    # n and p step through the failed routes, round the ends; a header says what its column measures.
    page.locator("#results thead").click(position={"x": 2, "y": 2})
    failed = page.locator("#results tr.fail")
    for key, index in (("n", 0), ("n", 1), ("p", 0), ("p", 2)):
        page.keyboard.press(key)
        expect(failed.nth(index)).to_be_focused()
    assert "pace" in page.locator('#results button[data-sort="score"]').get_attribute("title")
    expect(page.locator("#bench-earlier")).to_be_hidden()
    # (the earlier runs under REPEATED's conditions join the list too: newer committed runs push them out
    # of the newest 30 it holds)
    page.evaluate("""async () => {
      const list = document.querySelector("#compare");
      const { runs } = await (await fetch("/api/bench/runs?summary=1&driver=rules&before=20261208")).json();
      const known = new Set((list._runs || []).map((run) => run.name));
      list._runs = [...(list._runs || []), ...runs.filter((run) => !known.has(run.name))];
    }""")
    choose(page, "#saved-run", REPEATED)
    expect(page.locator("#bench-earlier")).to_contain_text(
        " saved runs of rules under these conditions", timeout=TIMEOUT_MS
    )
    choose(page, "#saved-run", SHOWN)
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)

    # The table and the command go to the clipboard, and the form takes the run's settings.
    page.locator("#bench-copy-table").click()
    expect(page.locator("#status")).to_have_text("Copied 12 routes as a table.")
    table = page.evaluate("navigator.clipboard.readText()").splitlines()
    assert len(table) == 13 and table[0].startswith("route\tresult\tscore"), table[0]
    page.locator("#bench-copy-md").click()
    expect(page.locator("#status")).to_have_text("Copied the run's summary.")
    assert "Score spread:" in page.evaluate("navigator.clipboard.readText()")
    page.locator("#bench-command").click()
    expect(page.locator("#status")).to_contain_text("Copied: node")
    command = page.evaluate("navigator.clipboard.readText()")
    assert "bench_node.mjs" in command and "--features city" in command and "--only" not in command, command
    page.locator("#bench-settings").click()
    expect(page.locator("#features")).to_have_value("city")
    expect(page.locator("#brain")).to_have_value("cautious")

    page.locator("#bench-swap").click()
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#saved-run")).to_have_value(COMPARED)

    # A report from this device; one that is no report says so and leaves the run in place.
    page.locator("#bench-file").set_input_files(SHOWN_PATH)
    expect(page.locator("#status")).to_have_text(f"Viewing {SHOWN}.json")
    expect(page.locator("#bench-conditions")).to_contain_text("cautious")
    page.evaluate("""() => {
      const data = new DataTransfer();
      data.items.add(new File(['{"config": {}}'], "dropped.json"));
      document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    }""")
    expect(page.locator("#status")).to_contain_text("Could not open dropped.json")
    # This one has valid route IDs but would fail during rendering. Filtering and exporting must still use SHOWN.
    bad = {"config": {"brain": "rules", "without": "ice"}, "results": [{"id": "other", "pass": True}]}
    page.locator("#bench-file").set_input_files(
        {"name": "bad.json", "mimeType": "application/json", "buffer": json.dumps(bad).encode()}
    )
    expect(page.locator("#status")).to_contain_text("Could not open bad.json: Saved run needs a list for without")
    page.locator("#bench-search").fill("s1-8")
    expect(page.locator("#bench-count")).to_have_text("Showing 1 of 12 routes")
    expect(page.locator("#route-s1-8")).to_contain_text("red light")
    expect(page.locator("#bench-conditions")).to_contain_text("cautious")
    previous = json.loads(click_download(page.locator("#bench-json")).path().read_text(encoding="utf-8"))
    assert previous["name"] == SHOWN and len(previous["results"]) == 12, previous.get("config")
    page.locator("#bench-clear-filters").click()

    # A running benchmark shows its progress in the tab's title and asks before the tab closes.
    title = page.title()
    page.locator("#brain").select_option("rules")
    page.locator("#features").select_option("bare")
    page.locator("#count").fill("1")
    # (the settings few runs change are folded away, and the fold says which are set)
    expect(page.locator("#bench-save")).to_be_hidden()
    page.locator("#bench-more > summary").click()
    expect(page.locator("#bench-save")).to_have_accessible_description(re.compile("local app saves runs on the server"))
    page.locator("#bench-save").uncheck()
    expect(page.locator("#bench-more-now")).to_have_text("the run is not saved")
    page.locator("#run").click()
    page.wait_for_function("document.title.startsWith('1/1 ')", timeout=TIMEOUT_MS)
    leaving = "!dispatchEvent(new Event('beforeunload', { cancelable: true }))"
    assert page.evaluate(leaving), "closing the tab during a run should ask first"
    page.wait_for_function("title => document.title === title", arg=title, timeout=TIMEOUT_MS)
    assert not page.evaluate(leaving), "closing the tab after a run should not ask"
    # One that ends in a background tab leaves its result in the title until the tab is looked at.
    page.evaluate("Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true })")
    page.locator("#run").click()
    page.wait_for_function("/^[01]\\/1 passed/.test(document.title)", timeout=TIMEOUT_MS)
    page.evaluate("""() => {
      delete document.visibilityState;
      if (document.visibilityState !== 'visible') throw Error('Expected the tab to be visible again');
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    assert page.title() == title, page.title()
    print("✓ bench: linked runs, strip, kinds, columns, copies, report files, tab title")


def check_bench_runs(page, url):
    """Runs the page reads from elsewhere: an old linked one, a paid one, one it saved and a held-out one."""
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={OLD}&compare={COMPARED}")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {OLD}", timeout=TIMEOUT_MS)
    # Swapping also works with a run too old for the list of runs to compare with.
    page.locator("#bench-swap").click()
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {COMPARED}", timeout=TIMEOUT_MS)
    expect(page.locator("#compare")).to_have_value(OLD)
    expect(page.locator("#saved-run")).to_have_value(COMPARED)

    # A paid driver's run puts its cost beside the form it fills.
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={PAID}")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {PAID}", timeout=TIMEOUT_MS)
    expect(page.locator("#bench-cost")).to_be_hidden()
    jev = page.locator('#brain option[value="jev"]')
    jev.evaluate("option => option.disabled = true")
    page.locator("#bench-settings").click()
    expect(page.locator("#brain")).to_have_value("rules")
    expect(page.locator("#features")).to_have_value("city")
    expect(page.locator("#status")).to_contain_text("jev is not available here. The form uses Rules")
    jev.evaluate("option => option.disabled = false")
    page.locator("#bench-settings").click()
    expect(page.locator("#brain")).to_have_value("jev")
    expect(page.locator("#bench-cost")).to_contain_text("for 12 routes")
    # Showing another paid run, the form unchanged: the estimate keeps to the newest listed run that
    # recorded a cost, and moves to the run on show once newer runs have pushed every paid one off the list.
    choose(page, "#saved-run", PAID_EARLIER)
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {PAID_EARLIER}", timeout=TIMEOUT_MS)
    listed = page.evaluate(
        """() => document.querySelector("#compare")._runs.find(
          (run) => run.config?.brain === "jev" && run.summary?.cost_usd > 0 && run.summary.scenarios > 0,
        )?.name ?? null"""
    )
    expect(page.locator("#bench-cost")).to_contain_text(f"({listed or PAID_EARLIER} cost")

    # A run the page saved names its map by the pack; the copied commands name one bench_node.mjs takes.
    report = json.loads(SHOWN_PATH.read_text(encoding="utf-8"))

    def open_report(name, content):
        data = json.dumps(content).encode()
        page.locator("#bench-file").set_input_files({"name": name, "mimeType": "application/json", "buffer": data})
        expect(page.locator("#status")).to_have_text(f"Viewing {name}")

    open_report("page.json", {**report, "config": {**report["config"], "map": "623b012bc8b5"}})
    for button, only in (("#bench-command", False), ("#bench-only", True)):
        page.evaluate("navigator.clipboard.writeText('')")
        page.locator(button).click()
        page.wait_for_function("async () => (await navigator.clipboard.readText()) !== ''")
        command = page.evaluate("navigator.clipboard.readText()")
        assert "--map kitsilano " in command and ("--only s1-2,s1-8,s1-10" in command) == only, command

    # The runner cannot reproduce a realtime run, even just its failures.
    open_report("realtime.json", {**report, "config": {**report["config"], "mode": "realtime"}})
    expect(page.locator("#bench-strip")).to_be_visible()
    expect(page.locator("#results tbody tr.fail")).to_have_count(3)
    for button in ("#bench-command", "#bench-only"):
        expect(page.locator(button)).to_be_disabled()

    # A single flagged result or a held-out seed makes the run aggregate-only.
    for name, content in (
        ("mixed.json", {**report, "results": [{**r, "heldout": r["id"] == "s1-2"} for r in report["results"]]}),
        (
            "heldout.json",
            {
                **report,
                "config": {**report["config"], "seed": 101},
                "results": [{**r, "id": f"s{101 + i // 4}-{i % 4 + 1}"} for i, r in enumerate(report["results"])],
            },
        ),
    ):
        open_report(name, content)
        expect(page.locator("#bench-heldout")).to_be_visible()
        expect(page.locator("#results tbody tr.fail")).to_have_count(3)
        expect(page.locator('#results tbody td[data-label="Score"]:not([title])')).to_have_count(12)
        for hidden in ("#bench-strip", "#bench-score-dist", "#bench-kinds"):
            expect(page.locator(hidden)).to_be_hidden()
        for disabled in ("#bench-settings", "#bench-command", "#bench-only"):
            expect(page.locator(disabled)).to_be_disabled()
    page.locator("#results thead").click(position={"x": 2, "y": 2})
    page.keyboard.press("n")
    expect(page.locator("#results tr:focus")).to_have_count(0)

    # The held-out plan sets the price even when the form's count differs. No drive starts.
    priced = {"name": PAID, "config": {"brain": "jev"}, "summary": {"cost_usd": 6, "scenarios": 12}}
    page.route("**/api/bench/runs?summary=1", lambda route: route.fulfill(json={"runs": [priced]}), times=2)
    for city, count in (("kitsilano", 12), ("edmonton", 2)):
        page.goto(f"{url}/bench?map={city}")
        expect(page.locator("#bench-newest")).to_be_visible(timeout=TIMEOUT_MS)
        expect(page.locator("#bench-map")).to_have_value(city)
        jev.evaluate("option => option.disabled = false")
        page.locator("#count").fill("1")
        page.locator("#brain").select_option("jev")
        expect(page.locator("#bench-cost")).to_contain_text("$0.5000 for 1 route")
        page.locator("#heldout").check()
        expect(page.locator("#bench-cost")).to_contain_text(f"${count / 2:.4f} for {count} routes")
        page.locator("#brain").select_option("rules")
        expect(page.locator("#bench-cost")).to_be_hidden()
    print("✓ bench: swapped old run, cost with a run's settings, page-saved commands, held-out runs", flush=True)


def check_decision_comparison(page, url):
    page.goto(url + "/results?suite=legacy&decisions=jev-open%2Fflagger#decisions-heading")
    reader = page.locator("#recorded-decisions")
    other = reader.get_by_role("combobox", name="Compare with")
    other.select_option("haiku-open")
    measure = reader.get_by_role("combobox", name="Measure")
    table = reader.get_by_role("region", name="Manoeuvre comparison").get_by_role("table")
    row = table.get_by_role("row", name="keep lane stop", exact=False)
    assert row.locator("td").all_text_contents() == ["73 (34.3%)", "656 (94.9%)", "+60.7"]
    assert "213 recognized answers" in reader.inner_text() and "691" in reader.inner_text()
    assert reader.get_by_role("link", name="Source recording").count() == 2
    assert "c18b8436019517f5" in reader.inner_text()
    reader.get_by_role("button", name="Reverse comparison").press("Enter")
    assert row.locator("td").all_text_contents() == ["656 (94.9%)", "73 (34.3%)", "-60.7"]
    share = reader.get_by_role("link", name="Link to this comparison").get_attribute("href")
    assert "suite=legacy" in share and "decision-with=jev-open" in share
    measure.select_option("route")
    expect(reader).to_contain_text("Neither recording has a recognized answer")
    page.go_back()
    expect(measure).to_have_value("candidate")
    other.select_option("haiku-guarded")
    expect(reader).to_contain_text("Flagged choices unavailable")
    measure.select_option("answer-coverage")
    coverage = reader.get_by_role("region", name="Questions answered comparison")
    assert coverage.get_by_role("row").count() == 5
    assert coverage.get_by_role("row", name="Route", exact=False).locator("td").all_text_contents() == [
        "0 (0.0%)",
        "0 (0.0%)",
        "0.0",
    ]
    page.reload()
    expect(other).to_have_value("haiku-guarded")
    expect(measure).to_have_value("answer-coverage")
    viewport = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        for element in [coverage, other, measure]:
            box = element.bounding_box()
            assert 0 <= box["x"] and box["x"] + box["width"] <= 391
    finally:
        page.set_viewport_size(viewport)
    page.goto(share)
    expect(other).to_have_value("jev-open")
    measure.select_option("requests")
    expect(reader.get_by_role("region", name="Call outcomes comparison")).to_contain_text("Timeouts")
    other.select_option("")
    expect(measure).to_be_hidden()
    assert "decision-with" not in page.url and "decision-measure" not in page.url
    other.select_option("jev-guarded")
    expect(reader).to_contain_text("differ in publication date and simulation revision")
    page.goto(url + "/results?decisions=jev-open%2Fflagger&decision-with=unknown")
    expect(reader.get_by_role("status")).to_contain_text("no matching published setup")
    other.select_option("haiku-open")
    expect(row).to_contain_text("+60.7")
    print("✓ published decision comparison, unavailable evidence, reversal, links and mobile layout", flush=True)


def check(url, chromium=None):
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        check_drive_workers(browser, url)
        # (the app's content security policy forbids the eval Playwright's helpers use)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        check_bench(page, url)
        context.grant_permissions(["clipboard-read", "clipboard-write"])
        check_bench_tools(page, url)
        check_bench_runs(page, url)
        check_decision_comparison(page, url)
        context.close()
        browser.close()
    if errors:
        print("page errors:", errors)
    return not errors


if __name__ == "__main__":
    raise SystemExit(browser_main(check))
