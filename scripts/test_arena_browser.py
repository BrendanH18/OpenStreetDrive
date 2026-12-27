"""Optional Playwright integration checks against a running local app or static demo.

python3 scripts/test_arena_browser.py --url http://127.0.0.1:8322/arena
Requires Playwright and its Chromium browser (or --chromium /path/to/chromium).
"""

import argparse
import json
import re
from contextlib import closing, contextmanager
from copy import deepcopy
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from browser_driving_view import click_download

# The arena folds away the options most runs leave alone. The checks reach them open.
OPEN_FOLDS = """addEventListener('DOMContentLoaded', () => {
  for (const fold of document.querySelectorAll('details.arena-fold')) fold.open = true;
});"""

# Counts the whole saved runs a page reads (static/js/lab/history.js keeps outlines of them in its index).
COUNT_RUN_READS = """window.runsRead = 0;
const get = IDBObjectStore.prototype.get;
IDBObjectStore.prototype.get = function (key) {
  if (this.name === 'evaluations') window.runsRead++;
  return get.call(this, key);
};"""

# Picks saved runs one after the other and, before any can have been read, exports the results and opens the first
# attempt in the table.
PICK_AND_PRESS = """(picks) => {
  window.runsRead = 0;
  for (const value of picks) {
    const select = document.querySelector('#arena-history');
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  document.querySelector('#arena-export').click();
  document.querySelector('.result-button').click();
}"""


def json_file(data, name="evaluation.json"):
    # Round trips must give the importer the bytes the browser actually downloaded.
    buffer = data if isinstance(data, bytes) else json.dumps(data).encode()
    return {"name": name, "mimeType": "application/json", "buffer": buffer}


def first_attempts(run, count, label):
    plan = run["plan"]
    # Keep edits to one fixture's decision trace out of the other runs in its bundle.
    return deepcopy(
        {
            **run,
            "label": label,
            "plan": {**plan, "attempts": plan["attempts"][:count]},
            "results": run["results"][:count],
        }
    )


def arena_page(context, url, errors):
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    expect(page.locator("#arena-status")).to_contain_text("Ready")
    return page


def delayed_import(page, file):
    before = page.locator("#arena-history option").count()
    page.evaluate("""() => {
        const text = File.prototype.text;
        File.prototype.text = async function () {
            File.prototype.text = text;
            await new Promise(resolve => {
                window.finishArenaImport = resolve;
                console.debug("Arena import pending");
            });
            return text.call(this);
        };
    }""")
    chooser = page.locator("#arena-import")
    # The page's CSP blocks wait_for_function's eval on subsequent polling frames.
    with page.expect_console_message(lambda message: message.text == "Arena import pending"):
        chooser.set_input_files(file)
    expect(page.locator("#arena-run")).to_be_disabled()
    expect(page.locator("#arena-delete")).to_be_disabled()
    page.evaluate("window.finishArenaImport()")
    expect(chooser).to_be_enabled()
    expect(page.locator("#arena-history option")).to_have_count(before + 1)


def copy_view(page):
    page.evaluate("""() => {
        window.copiedLink = null;
        Object.defineProperty(navigator, "clipboard", {configurable: true, value: {
          writeText: async text => { window.copiedLink = text; }
        }});
    }""")
    page.locator("#arena-copy-view").click()
    return page.evaluate("window.copiedLink")


def check_shared_history(page, url, one_drive, two_drives, errors):
    one = json_file(one_drive)
    page.locator("#arena-import").set_input_files(one)
    expect(page.locator("#arena-status")).to_contain_text("Imported 2 attempts")
    page.locator("#arena-history").select_option("0")
    page.locator("#arena-baseline").select_option("0")
    expect(page.locator("#comparison-status")).to_contain_text("2/2 attempts match")
    other = arena_page(page.context, url, errors)
    other.locator("#arena-import").set_input_files(json_file(two_drives))
    expect(other.locator("#arena-status")).to_contain_text("Imported 4 attempts")
    # The other tab inserted a run ahead of both selections.
    page.locator("#arena-run-name").fill("Renamed")
    page.locator("#arena-rename").click()
    expect(page.locator("#history-status")).to_contain_text('Saved run named "Renamed"')
    for picker in ("#arena-history", "#arena-baseline"):
        expect(page.locator(f"{picker} option:checked")).to_contain_text("Renamed")
        expect(page.locator(f'{picker} option[value="0"]')).to_contain_text("Two drives")
    expect(page.locator("#arena-results .result-button")).to_have_count(2)
    delete = page.locator("#arena-delete-all")
    delete.click()
    expect(delete).to_have_text("Confirm deleting 2?")
    other.locator("#arena-import").set_input_files(json_file(first_attempts(one_drive, 1, "One attempt")))
    expect(other.locator("#arena-status")).to_contain_text("Imported 1 attempts")
    delete.click()
    expect(page.locator("#history-status")).to_contain_text("Saved evaluations changed")
    expect(page.locator("#arena-history option")).to_contain_text(["One attempt", "Two drives", "Renamed"])


def change_history(page, name, change):
    """Runs JavaScript on `store`, a store of the saved history, in one transaction."""
    page.evaluate(
        """(name) => new Promise((resolve, reject) => {
          const opened = indexedDB.open('jev-fsd-arena');
          opened.onerror = () => reject(opened.error);
          opened.onsuccess = () => {
            const tx = opened.result.transaction(name, 'readwrite'), store = tx.objectStore(name);
            tx.oncomplete = () => { opened.result.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
            CHANGE
          };
        })""".replace("CHANGE", change),
        name,
    )


def check_saved_history(page, exports, n):
    """Three saved runs, listed from the index: opened, read, exported together and brought back."""

    def reopened(reads):
        expect(page.locator("#arena-import")).to_be_enabled()
        page.reload()
        expect(page.locator("#arena-status")).to_contain_text("Ready")
        assert page.evaluate("window.runsRead") == reads, f"{page.evaluate('window.runsRead')} saved runs read"
        return page.locator("#arena-saved").inner_text()

    page.locator("#arena-import").set_input_files(exports)
    expect(page.locator("#arena-history option")).to_have_count(4)
    # (opening reads no run, or each of them once when an earlier version of the app wrote the index)
    listed = reopened(0)
    change_history(
        page,
        "evaluation-index",
        "store.getAll().onsuccess = (e) => e.target.result.forEach(({ outline, ...entry }) => store.put(entry));",
    )
    assert reopened(3) == listed
    assert reopened(0) == listed
    page.locator("#arena-history").select_option("1")
    expect(page.locator("#arena-results tr")).to_have_count(n)
    page.locator("#arena-baseline").select_option("1")
    expect(page.locator("#comparison-status")).to_contain_text(f"{n}/{n} attempts match")
    assert page.evaluate("window.runsRead") == 1, "the run shown and the baseline share one copy"
    # A letter typed in the search leaves the rows that still match where they are.
    row = page.locator("#arena-results tr").last
    row.evaluate("(row) => { row.dataset.kept = 'yes'; }")
    page.locator("#arena-search").fill(row.locator("small").first.inner_text())
    expect(page.locator("#arena-results tr")).not_to_have_count(n)
    expect(page.locator("#arena-results tr[data-kept]")).to_have_count(1)
    page.locator("#arena-clear-filters").click()
    expect(page.locator("#arena-results tr").last).to_have_attribute("data-kept", "yes")
    # Until a picked run is read the page is whole with the one it shows: that one is exported, and an attempt of
    # it does not stay open beside the next. (run 1, of the earlier simulation, is shown; run 0 names none)
    with page.expect_download() as downloaded:
        page.evaluate(PICK_AND_PRESS, ["0", "2"])
    assert json.loads(downloaded.value.path().read_text())["results"][0]["engine_version"] == "drive-lab-3"
    expect(page.locator("#comparison-status")).to_contain_text(f"0/{n} attempts match")
    expect(page.locator("#arena-details")).to_be_hidden()
    assert "attempt=" not in page.url
    assert page.evaluate("window.runsRead") == 1, "only the last of two runs picked at once is read"
    # Saving another reads no run: the picker stays with the run it names, now one place further down.
    page.locator("#arena-baseline").select_option("")
    page.locator("#arena-import").set_input_files(exports[0])
    expect(page.locator("#arena-status")).to_contain_text("Imported")
    assert page.evaluate("window.runsRead") == 1
    page.locator("#arena-history").select_option("0")
    page.locator("#arena-delete").click()
    page.locator("#arena-delete").click()
    expect(page.locator("#arena-history option")).to_have_count(4)
    # One file holds every run, and brings them all back in their order.
    bundle_download = click_download(page.locator("#arena-export-all"))
    expect(page.locator("#history-status")).to_contain_text("Exported 3 saved evaluations in one file")
    bundle = json_file(bundle_download.path().read_bytes(), "every-run.json")
    page.locator("#arena-delete-all").click()
    page.locator("#arena-delete-all").click()
    expect(page.locator("#arena-history option")).to_have_count(1)
    page.locator("#arena-import").set_input_files(bundle)
    expect(page.locator("#arena-history option")).to_have_count(4)
    # (the page shows the newest, still while another is read)
    expect(page.locator("#arena-results tr")).to_have_count(n)
    with page.expect_download() as downloaded:
        page.evaluate(PICK_AND_PRESS, ["1"])
    assert "engine_version" not in json.loads(downloaded.value.path().read_text())["results"][0]
    page.locator("#arena-history").select_option("current")
    expect(page.locator("#arena-details")).to_be_hidden()
    assert reopened(0) == listed
    # A damaged record is found when its run is chosen: the page says so and stays as it was.
    change_history(
        page,
        "evaluations",
        "store.getAllKeys().onsuccess = (e) => store.put({ schema: 'damaged' }, Math.min(...e.target.result));",
    )
    page.locator("#arena-history").select_option("2")
    expect(page.locator("#history-status")).to_contain_text("Could not read the saved evaluation")
    expect(page.locator("#arena-history")).to_have_value("current")
    expect(page.locator("#arena-history option")).to_have_count(3)


def check(url, chromium=None, output=None):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        viewport = {"width": 1440, "height": 1050}
        page = browser.new_page(viewport=viewport)
        errors = []
        map_requests = []
        workers = []
        undriven = []
        page.on("request", lambda request: map_requests.append(request.url) if "/api/map?" in request.url else None)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("worker", lambda worker: workers.append(worker.url))
        page.on("console", lambda said: undriven.append(said.text) if "No drive worker drove" in said.text else None)
        page.goto(url)
        expect(page.locator("#arena-status")).to_contain_text("Ready")
        # The page opens on three choices and an empty state, with the rest folded.
        expect(page.locator(".arena-setup h2")).to_have_text(["1Choose drivers", "2Choose drives", "3Run"])
        assert page.locator("details[open]").count() == 0
        expect(page.locator("#arena-empty")).to_be_visible()
        expect(page.locator("#arena-outcome")).to_be_hidden()
        page.add_init_script(OPEN_FOLDS)
        page.reload()
        expect(page.locator("#arena-status")).to_contain_text("Ready")
        # every challenge, once for each of the two drivers the arena starts with
        n, jobs, worker_url = page.evaluate("""async () => {
          const entry = document.querySelector('script[type="module"][src*="arena"]').src;
          const {CHALLENGES} = await import(new URL("./challenges.js", entry));
          const {poolSize} = await import(new URL("../bench/drive-pool.js", entry));
          const n = 2 * CHALLENGES.length;
          return [n, poolSize(n), new URL("../bench/drive-worker.js", entry).href];
        }""")
        page.locator("#arena-run").click()
        expect(page.locator("#arena-import")).to_be_disabled()
        # While it runs the setup makes way for the count, and each driver's strip has a mark for every drive.
        expect(page.locator(".arena-steps")).to_be_hidden()
        expect(page.locator("#arena-count")).to_have_text(re.compile(rf"\d+ of {n}$"))
        expect(page.locator("#arena-standing .drive-strip[role=img]")).to_have_count(2)
        expect(page.locator("#arena-standing .drive-strip[role=img]").first.locator("span")).to_have_count(n // 2)
        # Running both drivers on every challenge can take several minutes on a shared CI runner.
        expect(page.locator("#arena-status")).to_contain_text("Complete", timeout=480_000)
        expect(page.locator("#history-status")).to_contain_text("Saved on this browser. Up to 20 recent evaluations")
        assert page.evaluate("localStorage.getItem('jev-fsd-evaluations-v2')") is None, "saved runs belong in IndexedDB"
        expect(page.locator("#arena-results tr")).to_have_count(n)
        expect(page.locator("#arena-results .pass")).to_have_count(n)
        # The verdict and the strips say the same, and the run joins the saved list.
        expect(page.locator(".arena-steps")).to_be_visible()
        expect(page.locator("#arena-verdict")).to_have_text(
            f"Rules passed {n // 2} of {n // 2} and Cautious starter {n // 2} of {n // 2}. No drive tells them apart."
        )
        expect(page.locator("#arena-standing .drive-strip[role=img] .mark-pass")).to_have_count(n)
        expect(page.locator("#arena-saved > li")).to_have_count(1)
        expect(page.locator("#arena-saved > li")).to_contain_text("Rules")
        # The worker uses the same joined or loose module tree as the page. A pool of one stays on the page.
        assert workers == ([worker_url] * jobs if jobs > 1 else []), workers
        if jobs > 1 and not page.evaluate("new URLSearchParams(location.search).get('modules') === '1'"):
            assert re.search(r"/b/[0-9a-f]{16}/js/bench/drive-worker\.js$", worker_url), worker_url
        assert not undriven, undriven
        # Lab item: Fetch each map once per Arena evaluation even when several drives share it.
        if not page.locator('meta[name="jev-demo"]').count():
            assert map_requests and len(map_requests) == len(set(map_requests)), map_requests
        expect(page.locator("#arena-history")).to_have_value("current")
        current_link = copy_view(page)
        assert "run=run-" in current_link and "attempt=" not in current_link, current_link
        # Lab item: Announce the visible attempt count when Arena search changes.
        search = page.locator("#arena-search")
        search.fill("no such drive")
        expect(page.locator("#arena-match-count")).to_have_text(f"0 of {n} attempts")
        search.clear()
        expect(page.locator("#arena-match-count")).to_have_text(f"{n} of {n} attempts")
        expect(page.locator("#arena-summary .agent-summary")).to_have_count(2)
        page.locator("#arena-baseline").select_option("0")
        page.locator("#arena-baseline-agent").select_option("cautious")
        expect(page.locator("#comparison-status")).to_contain_text(f"{n}/{n} attempts match")
        # Lab item: Show duration deltas on matching Arena attempts.
        time_cell = page.locator("#arena-results tr").first.locator("td").nth(4)
        expect(time_cell.locator("small")).to_contain_text(" s vs baseline")
        page.locator(".result-button").first.click()
        expect(page.locator("#arena-details")).to_be_visible()
        heading = page.locator("#details-heading").inner_text()
        attempt_link = copy_view(page)
        assert "attempt=" in attempt_link, attempt_link
        expect(page.locator("#details-content")).to_contain_text("Authored hazard triggered")
        assert "nullnull" not in page.locator("#details-content").inner_text()
        event_type = page.locator("#details-content").get_by_role("combobox", name="Event type")
        event_type.select_option("hazard")
        expect(page.locator("#details-content .timeline > li")).to_have_count(1)
        event_type.select_option("")
        page.locator("#details-content .timeline details summary").first.click()
        expect(page.locator("#details-content .candidate-list").first).to_be_visible()
        # Lab item: Close Arena details and return keyboard focus to the inspected row.
        page.locator("#arena-close-details").click()
        expect(page.locator("#arena-details")).to_be_hidden()
        expect(page.locator(".result-button").first).to_be_focused()
        if output:
            Path(output).mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(Path(output) / "arena-comparison.png"), full_page=True)
        downloaded = click_download(page.locator("#arena-export")).path().read_bytes()
        assert len(downloaded) < 5 * 1024 * 1024
        export = json_file(downloaded)
        original = json.loads(downloaded.decode())
        assert original["schema"] == "jev-agent-evaluation-v3"
        assert len(original["results"]) == n
        assert all(r["decisions_trace"] for r in original["results"])
        assert all(r["events"] for r in original["results"])
        assert all(r["hard_brakes"] == sum(e["type"] == "hard_brake" for e in r["events"]) for r in original["results"])
        page.goto(current_link)
        expect(page.locator("#arena-status")).to_contain_text("Ready")
        expect(page.locator("#arena-history")).to_have_value("0")
        expect(page.locator("#arena-results tr")).to_have_count(n)
        expect(page.locator("#arena-details")).to_be_hidden()
        page.goto(attempt_link)
        expect(page.locator("#arena-status")).to_contain_text("Ready")
        expect(page.locator("#arena-details")).to_be_visible()
        expect(page.locator("#details-heading")).to_have_text(heading)
        expect(page.locator("#arena-baseline")).to_have_value("0")
        expect(page.locator("#arena-baseline-agent")).to_have_value("cautious")
        version = original["challenge_version"]
        delayed_import(page, json_file({**original, "challenge_version": version + 1}))
        expect(page.locator("#arena-status")).to_contain_text(f"Imported {n} attempts")
        expect(page.locator("#arena-stale")).to_be_visible()
        expect(page.locator("#arena-stale")).to_have_text(
            f"This evaluation uses different versions (challenge set {version + 1}, now {version}). "
            "Comparisons check each drive separately."
        )
        expect(page.locator("#comparison-status")).to_contain_text(f"{n}/{n} attempts match")
        old_clock = deepcopy(original)
        for r in old_clock["results"]:
            r["engine_version"] = "drive-lab-3"
        old_clock_file = json_file(old_clock, "old-time-limit.json")
        page.locator("#arena-import").set_input_files(old_clock_file)
        expect(page.locator("#comparison-status")).to_contain_text(f"0/{n} attempts match")
        expect(page.locator("#arena-results .comparison-note").first).to_contain_text("simulation version")
        changed = deepcopy(original)
        changed["plan"]["mode"] = "realtime"
        for r in changed["results"]:
            r["mode"] = "realtime"
        page.locator("#arena-import").set_input_files(json_file(changed))
        expect(page.locator("#comparison-status")).to_contain_text(f"0/{n} attempts match")
        expect(page.locator("#arena-results .comparison-note").first).to_contain_text("decision clock")
        page.locator("#arena-import").set_input_files(json_file({"schema": "other"}))
        expect(page.locator("#history-status")).to_contain_text("Import failed")
        expect(page.locator("#arena-results tr")).to_have_count(n)
        legacy = deepcopy(original)
        legacy.pop("plan")
        legacy["schema"] = "jev-agent-evaluation-v1"
        legacy["challenge_version"] = 1
        for r in legacy["results"]:
            for key in ["decisions_trace", "events", "engine_version", "limit_s"]:
                r.pop(key, None)
        legacy_file = json_file(legacy, "legacy.json")
        delayed_import(page, legacy_file)
        expect(page.locator("#comparison-status")).to_contain_text(f"0/{n} attempts match")
        page.locator(".result-button").first.click()
        expect(page.locator("#details-content")).to_contain_text("no decision context")
        page.locator("#arena-history").select_option("0")
        before = page.locator("#arena-history option").count()
        baseline = int(page.locator("#arena-baseline").input_value())
        page.locator("#arena-delete").click()
        # the first press arms the deletion; the run stays until it is confirmed
        expect(page.locator("#arena-delete")).to_have_text("Confirm delete?")
        expect(page.locator("#arena-history option")).to_have_count(before)
        page.locator("#arena-delete").click()
        expect(page.locator("#arena-history option")).to_have_count(before - 1)
        expect(page.locator("#history-status")).to_contain_text("deleted")
        expect(page.locator("#arena-baseline")).to_have_value(str(baseline - 1))
        expect(page.locator("#arena-baseline-agent")).to_have_value("cautious")
        large_run = first_attempts(original, 1, "Oversized")
        decision = next(d for d in large_run["results"][0]["decisions_trace"] if d.get("context_recorded"))
        decision["state"]["observations"] = "x" * (5 * 1024 * 1024)
        page.locator("#arena-import").set_input_files(json_file(large_run))
        expect(page.locator("#arena-status")).to_contain_text("Imported 1 attempts")
        expect(page.locator("#history-status")).to_contain_text("Saved on this browser")
        page.locator("#arena-mode").select_option("realtime")
        page.locator("#arena-run").click()
        expect(page.locator("#arena-status")).to_contain_text(re.compile(rf"1/{n} .*s into the drive"), timeout=30_000)
        page.locator("#arena-run").click()
        expect(page.locator("#arena-status")).to_contain_text("Stopped", timeout=10000)
        expect(page.locator("#arena-results")).to_contain_text("STOPPED")
        expect(page.locator("#arena-results .pass")).to_have_count(0)
        guarded_and_open = {**original, "results": deepcopy(original["results"][:2])}
        guarded_and_open.pop("plan")
        guarded_and_open["results"][1].update(track="open", flagged_choices=1, flagged_by_check={"red light": 1})
        page.locator("#arena-import").set_input_files(json_file(guarded_and_open, "mixed-tracks.json"))
        expect(page.locator("#arena-status")).to_contain_text("Imported 2 attempts")
        # Lab item: Show tracks explicitly when viewing a mixed imported run.
        expect(page.locator("#arena-results tr").first.locator("td").nth(5)).to_have_text("guarded")
        expect(page.locator("#arena-results tr").last.locator("td").nth(5)).to_have_text("open")
        # Lab item: Keep a measured Open Track flag count distinct from an unmeasured Guarded count.
        expect(page.locator("#arena-results tr").first.locator("td").nth(6)).to_have_text("—")
        expect(page.locator("#arena-results tr").last.locator("td").nth(6)).to_have_text("1")
        # Lab item: Export the current Arena track selection in CSV.
        page.locator("#arena-filter-track").select_option("open")
        csv = click_download(page.locator("#arena-csv")).path().read_text()
        assert "Track,Flagged choices" in csv
        assert len(csv.splitlines()) == 2 and ",open,1," in csv, csv
        # Lab item: Clear the Arena filters together and resume keyboard search.
        page.locator("#arena-clear-filters").click()
        expect(page.locator("#arena-filter-track")).to_have_value("")
        expect(page.locator("#arena-results tr")).to_have_count(2)
        expect(page.locator("#arena-search")).to_be_focused()
        expect(page.locator("#arena-clear-filters")).to_be_disabled()
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Arena overflows a narrow viewport"
        if output:
            page.screenshot(path=str(Path(output) / "arena-mobile.png"), full_page=True)
        page.close()

        @contextmanager
        def history_page(setup=None, **options):
            with closing(browser.new_context(**options)) as context:
                context.add_init_script(OPEN_FOLDS)
                if setup:
                    context.add_init_script(setup)
                yield arena_page(context, url, errors)

        with history_page(COUNT_RUN_READS, viewport=viewport) as page:
            check_saved_history(page, [export, old_clock_file, legacy_file], n)
        one_drive = first_attempts(original, 2, "One drive")
        two_drives = first_attempts(original, 4, "Two drives")
        with history_page(viewport=viewport, has_touch=True) as page:
            check_shared_history(page, url, one_drive, two_drives, errors)
        # history saved in localStorage before IndexedDB moves into IndexedDB, and the old key goes
        seed_legacy = (
            "if (location.origin === new URL(%s).origin && !sessionStorage.getItem('seeded')) {"
            " sessionStorage.setItem('seeded', '1');"
            " localStorage.setItem('jev-fsd-evaluations-v2', JSON.stringify([%s])); }"
            % (json.dumps(url), json.dumps(legacy))
        )
        with history_page(seed_legacy) as page:
            expect(page.locator("#arena-history option")).to_have_count(2)
            assert page.evaluate("localStorage.getItem('jev-fsd-evaluations-v2')") is None
            page.reload()
            expect(page.locator("#arena-status")).to_contain_text("Ready")
            page.locator("#arena-history").select_option("0")
            expect(page.locator("#arena-results tr")).to_have_count(n)
        block_storage = """for (const name of ['localStorage', 'indexedDB'])
          Object.defineProperty(window, name, { get() { throw new Error('Storage blocked'); } });"""
        with history_page(block_storage) as page:
            page.locator("#arena-import").set_input_files(export)
            expect(page.locator("#arena-status")).to_contain_text(f"Imported {n} attempts")
            expect(page.locator("#history-status")).to_contain_text("Could not save locally")
            expect(page.locator("#arena-export")).to_be_enabled()
            assert copy_view(page) is None
            expect(page.locator("#arena-copy-status")).to_contain_text("no saved copy to link to")
        assert not errors, errors
        browser.close()
    print(
        "Arena browser checks passed: evaluation, history, comparisons, details, export/import, legacy data, the saved list and its bundle, the move of localStorage history into IndexedDB, stop, narrow layout and blocked storage."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322/arena")
    parser.add_argument("--chromium")
    parser.add_argument("--output", help="Optional screenshot directory")
    args = parser.parse_args()
    check(args.url, args.chromium, args.output)
