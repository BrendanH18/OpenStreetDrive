"""Playwright checks for the drive lab, arena and leaderboard additions of the 500-improvement batch
(worker 06) against a running local app: the arena's address-bar filters, CSV columns, details
navigation and saved choices; the practice library, drive history and replay deck in the app; and the
leaderboard's gallery links and replay player.

sfw uv run --locked --with playwright==1.65.3 python scripts/test_500_lab_arena_browser.py --url http://127.0.0.1:8322
Requires Playwright and its Chromium browser (or --chromium /path/to/chromium).
"""

import json
import re
from contextlib import closing
from urllib.parse import parse_qs, urlencode, urlsplit

from playwright.sync_api import expect, sync_playwright
from browser_driving_view import MANUAL_FRAMES, browser_main, click_download
from k3_leaderboard_demo_browser import check_k3_results, open_legacy_practice
from practice_goals_browser import check_practice_goals
from test_arena_browser import OPEN_FOLDS, json_file

TIMEOUT_MS = 180_000
HISTORY_KEY = "jev-fsd-drives-v1"
FOUR_WAY_REPORT = {
    "model_version": 1,
    "title": "Four-way stop",
    "map": "Toronto",
    "driver": "manual",
    "status": "arrived",
    "qualified": True,
    "grade": "B",
    "tips": ["x"],
    "incidents": [],
    "categories": {"safety": 90, "legality": 85, "comfort": 80, "control": 88},
    "max_kmh": 40,
    "distance_m": 400,
    "off_road_s": 0,
    "collisions": 0,
    "red_lights": 0,
    "stop_signs": 0,
    "failed_to_yield": 0,
    "resets": 0,
    "config": {"challenge": "four-way-stop"},
}


def pause_lab(page):
    page.wait_for_function("!!window.__jev?.lab", timeout=TIMEOUT_MS)
    page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")


def open_flagger_library(page, record):
    page.evaluate(
        """async record => {
          const { challengeById } = await import('/js/lab/challenges.js');
          const flagger = { version: challengeById('flagger').version || 1, last_at: new Date().toISOString(), ...record };
          localStorage.setItem('jev-fsd-practice-v1', JSON.stringify({ flagger }));
          window.__jev.lab.challenges();
        }""",
        record,
    )
    return page.locator(".lab-dialog")


def refuse_next_copy(page):
    page.evaluate("""() => {
      navigator.clipboard.writeText = async () => {
        delete navigator.clipboard.writeText;
        throw Error('denied');
      };
    }""")


def open_history_tools(dialog):
    """The drive history's filters, exports and clearing wait behind one button."""
    dialog.get_by_role("button", name="Filters and files").click()


def export_history(dialog):
    download = click_download(dialog.get_by_role("button", name="Export JSON"))
    return json.loads(download.path().read_text(encoding="utf-8"))


def check_page_header(page):
    original = page.viewport_size
    header = page.locator("main > header")
    home = header.get_by_role("link", name="OpenStreetDrive")
    expect(home).to_have_attribute("href", "/")
    assert home.locator("img").evaluate("async img => { await img.decode(); return img.naturalWidth > 0; }")
    for width in (320, 390):
        page.set_viewport_size({"width": width, "height": 568})
        assert header.evaluate("""header => document.body.scrollWidth <= innerWidth && [...header.querySelectorAll('a')].every(link => {
          const rect = link.getBoundingClientRect();
          return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth;
        })"""), (page.url, width)
    page.set_viewport_size(original)


def check_arena(page, url):
    page.goto(url + "/arena")
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    check_page_header(page)
    # Map subsets are named for the place, not the map's file key.
    labels = page.locator("#arena-subset option").all_text_contents()
    assert any(label.startswith("Ottawa") and label.endswith("challenges") for label in labels), labels
    # The custom picker selects every drive or none, and counts them.
    page.locator("#arena-subset").select_option("custom")
    page.locator("#arena-custom-all").click()
    total = page.locator("#arena-custom option").count()
    expect(page.locator("#arena-custom-count")).to_have_text(f"{total} of {total} drives selected")
    page.locator("#arena-custom-none").click()
    expect(page.locator("#arena-custom-count")).to_have_text(f"0 of {total} drives selected")
    # (realtime waits out every simulated second: Rules drives these two in about 35 s, where Four-way
    # stop and Right on red took 150)
    page.locator("#arena-custom").select_option(["amber-clear", "bus-lanes"])
    expect(page.locator("#arena-custom-count")).to_have_text(f"2 of {total} drives selected")
    # Only Rules, in realtime, so the remembered choice differs from the defaults.
    page.locator('#agents input[value="cautious"]').uncheck()
    page.locator("#arena-mode").select_option("realtime")
    page.locator("#arena-run").click()
    # While it runs the tab title counts attempts and the progress bar shows.
    page.wait_for_function("document.title.includes('/2 · ')", timeout=TIMEOUT_MS)
    expect(page.locator("#arena-status")).to_contain_text("Complete", timeout=TIMEOUT_MS)
    # (the status says Complete before the run is saved; the title returns once it is)
    expect(page).to_have_title("Agent arena · OpenStreetDrive")
    expect(page.locator("#arena-progress")).to_be_hidden()
    expect(page.locator("#arena-results tr")).to_have_count(2)
    # Sorting and filtering write the page address; a reload restores them.
    page.locator('[data-arena-sort="0"]').click()
    page.locator('[data-arena-sort="0"]').click()
    page.locator("#arena-filter-agent").select_option("rules")
    page.locator("#arena-search").fill("bus")
    # (the address changes in place; read it from the page rather than Playwright's navigation record)
    query = parse_qs(page.evaluate("location.search").lstrip("?"))
    assert query == {"q": ["bus"], "agent": ["rules"], "sort": ["0"], "dir": ["desc"]}, query
    expect(page.locator("#arena-results tr")).to_have_count(1)
    # The CSV keeps the table's columns and adds the attempt's identifiers and conditions.
    csv = click_download(page.locator("#arena-csv")).path().read_text(encoding="utf-8-sig").splitlines()
    assert csv[0].endswith("Cost,Agent ID,Challenge ID,Map,Seed,Weather,Time of day,Decision clock,Failures"), csv[0]
    assert len(csv) == 2 and ",rules,bus-lanes,mount_pleasant," in csv[1] and ",realtime," in csv[1], csv
    page.locator("#arena-search").fill("")
    # Details step through the table, link to the drive and close with Escape.
    page.locator(".result-button").first.click()
    expect(page.locator(".details-position")).to_have_text("1 of 2 in the table")
    page.get_by_role("button", name="Next attempt →").click()
    expect(page.locator(".details-position")).to_have_text("2 of 2 in the table")
    drive = page.get_by_role("link", name="Drive it yourself")
    assert "drive=manual" in drive.get_attribute("href") and "challenge=" in drive.get_attribute("href")
    attempt = click_download(page.get_by_role("button", name="Download this attempt"))
    assert attempt.suggested_filename.startswith("jev-attempt-rules-"), attempt.suggested_filename
    page.keyboard.press("Escape")
    expect(page.locator("#arena-details")).to_be_hidden()
    expect(page.locator(".result-button").first).to_be_focused()
    # (a saved manual challenge drive, for the arena's list of your drives)
    page.evaluate(
        """() => localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([{
      model_version: 1, title: 'The door zone', map: 'Kitsilano', driver: 'manual', status: 'arrived', qualified: true,
      score: 91, grade: 'A', tips: [], incidents: [], elapsed_s: 74.25, started_at: '2026-11-26T09:12:00Z',
      categories: { safety: 90, legality: 85, comfort: 80, control: 88 }, config: { challenge: 'door-zone' } }]))"""
    )
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    expect(page.locator("#manual-attempts")).to_contain_text("74.3 s")
    expect(page.locator("#arena-filter-agent")).to_have_value("")  # no saved run is displayed yet
    assert page.locator('#agents input[value="rules"]').is_checked()
    assert not page.locator('#agents input[value="cautious"]').is_checked()
    expect(page.locator("#arena-mode")).to_have_value("realtime")
    page.locator("#arena-history").select_option("0")
    expect(page.locator("#arena-filter-agent")).to_have_value("rules")
    expect(page.locator('[data-arena-sort="0"]').locator("xpath=..")).to_have_attribute("aria-sort", "descending")
    expect(page.locator(".agent-summary")).to_contain_text("Median clean arrival")
    print("✓ arena: address filters, CSV identifiers, details navigation, saved choices", flush=True)


def check_app(page, url):
    page.goto(url + "/?challenge=flagger&drive=manual&quality=low", wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    page.evaluate("() => { window.__jev.view.render = () => {}; }")
    library = open_flagger_library(
        page, {"attempts": 3, "completed": False, "best_score": None, "last_at": "2026-11-24T00:00:00Z"}
    )
    # Badges come from the published model failures once the results arrive.
    expect(library.locator('[data-challenge="flagger"] .beat-ai-badge')).to_be_visible(timeout=30_000)
    assert "Claude Haiku 5.5" in library.locator('[data-challenge="flagger"] .beat-ai-badge').get_attribute("title")
    expect(library.locator('[data-challenge="door-zone"] .beat-ai-badge')).to_have_count(0)
    expect(library.locator('[data-challenge="flagger"]')).to_contain_text("Not clean yet")
    library.locator('[data-challenge="flagger"]').click()
    expect(library.locator(".detail-record")).to_contain_text("3 attempts")
    # (on the open track: its row in the list above is a pass, and the line says how both can be true)
    expect(library.locator(".detail-lost")).to_contain_text("Claude Haiku 5.5 failed this challenge on the open track.")
    expect(library.locator(".detail-lost")).to_contain_text("only flags a choice that breaks a road rule")
    library.get_by_role("button", name="Back to the library").click()
    expect(library.get_by_role("button", name="Surprise me")).to_be_enabled()
    library.get_by_role("button", name="Filters", exact=True).click()
    library.get_by_role("combobox", name="Filter by weather").select_option("rain")
    page.evaluate("() => window.__jev.lab.dialog.close()")

    # The replay deck: speeds, ends, the drive-time status and the incident ticks.
    page.evaluate("() => { window.__jev.world.paused = false; window.__jev.advance(8); }")
    state = page.evaluate(
        """() => {
      const app = window.__jev, lab = app.lab, frames = app.recorder.frames;
      app.recorder.markers.push({ t: frames.at(-1).t - 0.5, type: 'collision' });
      lab.update(app.recorder, performance.now());
      lab.openReplay();
      const speeds = [...lab.speedSelect.options].map((o) => o.value);
      const target = Math.max(frames[0].t, app.recorder.markers.at(-1).t - 3);
      // (checkpoint times are sums of ticks: 4.499999999999977 and 4.499999999999989 are the same moment)
      const expected = frames.findLastIndex((f) => f.t <= target + 1e-6);
      return { speeds, expected, last: frames.length - 1 };
    }"""
    )
    assert state["speeds"] == ["0.25", "0.5", "1", "2", "4"], state
    assert 0 < state["expected"] < state["last"], state
    deck = page.locator(".replay-deck")
    deck.get_by_text("More ways through this drive").click()
    slider = deck.get_by_role("slider")
    for label, index in (("Oldest", 0), ("Latest", state["last"])):
        deck.locator('button.replay-tick[title^="Collision at "]').click()
        expect(slider).to_have_value(str(state["expected"]))
        deck.get_by_role("button", name="Play replay").click()
        expect(deck.get_by_role("button", name="Pause replay")).to_be_visible()
        deck.get_by_role("button", name=label, exact=True).click()
        expect(slider).to_have_value(str(index))
        expect(deck.get_by_role("button", name="Play replay")).to_be_visible()
    expect(deck).to_contain_text("s into the drive · checkpoint")
    expect(slider).to_have_attribute("aria-valuetext", re.compile("seconds into the drive$"))
    choice = deck.get_by_role("combobox", name="Alternate manoeuvre")
    expect(choice).to_be_disabled()
    expect(choice).to_have_value("")
    expect(choice.locator("option")).to_have_text(["No recorded manoeuvres here"])
    expect(deck.get_by_role("button", name="Try manoeuvre")).to_be_disabled()
    page.evaluate("() => window.__jev.lab.live()")

    # The library keeps its filters through a reload in the same tab.
    page.reload(wait_until="domcontentloaded")
    pause_lab(page)
    page.evaluate("() => window.__jev.lab.challenges()")
    # (a filter in use is named on the toggle and as a chip while the list is closed)
    page.get_by_role("button", name="Filters · 1").click()
    expect(page.get_by_role("combobox", name="Filter by weather")).to_have_value("rain")
    check_backup_preview(page)
    page.evaluate("() => window.__jev.lab.home()")
    # Every bundled map is on the title's line of cities, and whoever has progress is asked to carry on.
    expect(page.locator(".title-cities [data-city]")).to_have_count(12)
    expect(page.locator(".title-continue")).to_contain_text("of 60 challenges clean")
    page.evaluate("() => window.__jev.lab.dialog.close()")

    # Drive history: sort, road-test filter, CSV export and the way back from a report.
    page.evaluate(
        """() => {
      const base = { model_version: 1, driver: 'manual', status: 'arrived', qualified: true, grade: 'B', tips: ['x'], incidents: [],
        categories: { safety: 90, legality: 85, comfort: 80, control: 88 }, max_kmh: 48 };
      localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([
        { ...base, title: 'Free drive', map: 'Kitsilano', score: 70, distance_m: 2400, elapsed_s: 311,
          started_at: '2026-11-27T18:05:00Z' },
        { ...base, title: 'Annex road test', map: 'Annex', score: 91, distance_m: 1800, elapsed_s: 274,
          started_at: '2026-11-26T09:12:00Z', config: { challenge: 'road-test-toronto' } },
      ]));
      window.__jev.driveReport.showHistory();
    }"""
    )
    dialog = page.get_by_role("dialog", name="Drive report")
    entries = dialog.locator(".history-entry")
    expect(entries).to_have_count(2)
    dialog.get_by_role("combobox", name="Sort drive history").select_option("score")
    expect(entries.first).to_contain_text("Annex road test")
    open_history_tools(dialog)
    dialog.get_by_role("combobox", name="Filter by drive type").select_option("road-test")
    expect(entries).to_have_count(1)
    history_csv = click_download(dialog.get_by_role("button", name="Export CSV"))
    rows = history_csv.path().read_text(encoding="utf-8-sig").splitlines()
    assert len(rows) == 2 and ",road-test,road-test-toronto," in rows[1], rows
    entries.first.click()
    dialog.get_by_role("button", name="← Your drives").click()
    expect(dialog.get_by_role("combobox", name="Filter by drive type")).to_have_value("road-test")
    expect(entries).to_have_count(1)
    print("✓ app: library badges and filters, replay deck, history sort, filter, CSV and back", flush=True)


def check_backup_preview(page):
    record = {"version": 1, "attempts": 2, "completed": True, "best_score": 92, "last_at": "2026-11-15T12:00:00Z"}
    road = {
        "version": 1,
        "attempts": 3,
        "passes": 1,
        "last_at": record["last_at"],
        "best": {"at": record["last_at"], "pass": True, "fails": 0, "demerits": 2},
    }
    saved = {"flagger": record, "pothole-season": record, "door-zone": record}
    backup = {
        "format": "jev-practice-backup/1",
        "practice": {
            "flagger": {**record, "attempts": 1, "note": "PRIVATE-NOTE"},
            "door-zone": record,
            "right-on-red": record,
        },
        "road_tests": {"road-test-toronto": {**road, "best": {**road["best"], "demerits": 1}}},
    }
    page.evaluate(
        """([saved, road]) => {
      localStorage.setItem("jev-fsd-practice-v1", JSON.stringify(saved));
      localStorage.setItem("jev-fsd-road-tests-v1", JSON.stringify({"road-test-toronto":road}));
      window.__jev.lab.challenges();
    }""",
        [saved, road],
    )
    page.get_by_role("tab", name="Practice").click()
    input_file = page.get_by_label("Import practice progress JSON")
    panel = page.get_by_role("region", name="Preview progress restore")
    status = page.locator(".practice-backup-status")
    backup_file = json_file(backup, "progress.json")
    input_file.set_input_files(backup_file)
    expect(panel.get_by_role("heading", name="Preview progress restore")).to_be_focused()
    expect(panel).to_contain_text("1 to add · 1 to replace · 1 to remove · 1 unchanged")
    panel.get_by_text("Inspect changes to challenges").press("Enter")
    expect(panel.get_by_text("Attempts · 2 → 1")).to_be_visible()
    panel.get_by_text("Inspect changes to road tests").press("Enter")
    expect(panel.get_by_text("Best attempt demerits · 2 → 1")).to_be_visible()
    assert "PRIVATE-NOTE" not in panel.text_content()
    assert page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))") == saved
    viewport = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        for element in [
            panel,
            panel.get_by_role("button", name="Restore this backup"),
            panel.get_by_role("button", name="Cancel import"),
        ]:
            box = element.bounding_box()
            assert box["x"] >= 0 and box["x"] + box["width"] <= 391
    finally:
        page.set_viewport_size(viewport)
    panel.get_by_role("button", name="Cancel import").press("Enter")
    expect(input_file).to_be_focused()
    expect(panel).to_be_hidden()
    input_file.set_input_files(backup_file)
    expect(panel).to_contain_text("1 to add · 1 to replace · 1 to remove · 1 unchanged")
    page.evaluate("""() => { const k = "jev-fsd-practice-v1"; const records = JSON.parse(localStorage.getItem(k));
      records["door-zone"].attempts = 4; localStorage.setItem(k, JSON.stringify(records)); }""")
    restore = panel.get_by_role("button", name="Restore this backup")
    restore.press("Enter")
    expect(status).to_contain_text("Review the updated preview")
    expect(panel).to_contain_text("1 to add · 2 to replace · 1 to remove · 0 unchanged")
    page.once("dialog", lambda dialog: dialog.dismiss())
    restore.press("Enter")
    expect(status).to_contain_text("Import cancelled")
    assert page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))['door-zone'].attempts") == 4
    input_file.set_input_files(backup_file)
    page.once("dialog", lambda dialog: dialog.accept())
    restore.press("Enter")
    expect(status).to_contain_text("Imported 3 challenges and 1 road test.")
    stored = page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))")
    assert (
        set(stored) == set(backup["practice"])
        and stored["flagger"]["attempts"] == 1
        and "note" not in stored["flagger"]
    )
    expect(input_file).to_be_focused()
    print("✓ Drive Lab restore preview, record differences, cancel, changed storage and consent", flush=True)


def hold_progress_lock(other):
    """Return the lock name once the other tab holds it, until window.release() runs there."""
    return other.evaluate("""async () => {
      const { PRACTICE_LOCK } = await import('/js/lab/practice.js');
      return new Promise((held, reject) => {
        navigator.locks.request(PRACTICE_LOCK, () => new Promise(release => {
          window.release = release;
          held(PRACTICE_LOCK);
        })).catch(reject);
      });
    }""")


def check_progress_locks(page, url):
    page.goto(url + "/?challenge=flagger&drive=manual&quality=low", wait_until="domcontentloaded")
    pause_lab(page)
    with closing(page.context.new_page()) as other:
        other.goto(url + "/favicon.svg")
        lock_name = hold_progress_lock(other)

        def pending(count):
            page.wait_for_function(
                "async ([name, n]) => (await navigator.locks.query()).pending.filter(x => x.name === name).length === n",
                arg=[lock_name, count],
            )

        assert page.evaluate("""() => {
          const app = window.__jev;
          app.world.paused = false;
          window.done = app.finishDrive('finished');
          return window.done === app.finishDrive('finished');
        }""")
        pending(1)
        assert page.evaluate("""() => {
          const app = window.__jev, t = app.world.t;
          app.advance(.25);
          return app.world.t === t && !app.driveReport.dialog.open &&
            !localStorage.getItem('jev-fsd-practice-v1') && !localStorage.getItem('jev-fsd-drives-v1');
        }""")
        other.evaluate("window.release()")
        page.evaluate("window.done")
        assert page.evaluate("""() => window.__jev.driveReport.dialog.open &&
          JSON.parse(localStorage.getItem('jev-fsd-drives-v1'))[0].practice.saved &&
          JSON.parse(localStorage.getItem('jev-fsd-practice-v1')).flagger.attempts === 1""")
        page.evaluate("""() => { window.__jev.driveReport.dialog.close(); window.__jev.lab.challenges(); }""")
        page.get_by_role("tab", name="Practice").click()
        file = {"format": "jev-practice-backup/1", "practice": {}, "road_tests": {}}
        page.get_by_label("Import practice progress JSON").set_input_files(json_file(file, "empty.json"))
        preview = page.get_by_role("region", name="Preview progress restore")
        expect(preview).to_contain_text("1 to remove")
        hold_progress_lock(other)
        other.evaluate("""async () => {
          const { savePractice, saveRoadTest } = await import('/js/lab/practice.js');
          const { challengeById, challengeConfig } = await import('/js/lab/challenges.js');
          const report = JSON.parse(localStorage.getItem('jev-fsd-drives-v1'))[0];
          const next = { ...report, started_at: new Date(Date.parse(report.started_at) + 1000).toISOString() };
          const test = challengeById('road-test-toronto');
          window.saveNext = () => savePractice(challengeById('flagger'), {
            ...next, started_at: new Date(Date.parse(next.started_at) + 1000).toISOString(),
          });
          window.saves = Promise.all([
            savePractice(challengeById('flagger'), next),
            saveRoadTest(test, { ...next, config: challengeConfig(test) }, { available: true, pass: true, demerits: 1, fails: [] }),
          ]);
        }""")
        pending(2)
        # The action obtained consent while the other tab still holds the lock.
        confirmations = []

        def accept(dialog):
            confirmations.append(dialog.message)
            dialog.accept()

        page.once("dialog", accept)
        preview.get_by_role("button", name="Restore this backup").press("Enter")
        assert len(confirmations) == 1 and "Replace all saved" in confirmations[0]
        pending(3)
        page.evaluate(
            "async () => { const m = await import('/js/lab/practice.js'); window.snapshot = m.exportPracticeBackup(); }"
        )
        pending(4)
        other.evaluate("window.release()")
        assert other.evaluate("window.saves.then(values => values.every(v => v.available))")
        snapshot = page.evaluate("window.snapshot")
        assert (
            snapshot["practice"]["flagger"]["attempts"] == 2
            and snapshot["road_tests"]["road-test-toronto"]["passes"] == 1
        )
        expect(page.locator(".practice-backup-status")).to_contain_text("Review the updated preview")
        assert preview.get_by_text("0 to add · 0 to replace · 1 to remove · 0 unchanged").count() == 2

        def check_unchanged():
            stored = other.evaluate("""['jev-fsd-practice-v1', 'jev-fsd-road-tests-v1']
              .map(key => JSON.parse(localStorage.getItem(key)))""")
            assert stored == [snapshot["practice"], snapshot["road_tests"]]

        # Cancelling a restore already queued behind another tab invalidates that request.
        hold_progress_lock(other)
        page.once("dialog", accept)
        preview.get_by_role("button", name="Restore this backup").press("Enter")
        pending(1)
        preview.get_by_role("button", name="Cancel import").press("Enter")
        other.evaluate("window.release()")
        page.evaluate("name => navigator.locks.request(name, () => {})", lock_name)
        check_unchanged()
        status = page.locator(".practice-backup-status")
        undo = page.locator(".practice-reset-undo")

        def confirm_reset():
            page.get_by_role("button", name="Reset progress").click()
            page.get_by_role("button", name="Confirm reset?").click()

        # Without Web Locks a backup can be exported, but Undo cannot restore it.
        page.evaluate("Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })")
        confirm_reset()
        expect(status).to_contain_text("Web Locks")
        expect(undo).to_have_count(0)
        check_unchanged()
        page.evaluate("delete navigator.locks")

        for populated in (True, False):
            if not populated:
                other.evaluate("localStorage.removeItem('jev-fsd-practice-v1')")
            hold_progress_lock(other)
            confirm_reset()
            pending(1)
            assert other.evaluate("!!localStorage.getItem('jev-fsd-road-tests-v1')") == populated
            other.evaluate("() => { window.afterReset = window.saveNext(); }")
            pending(2)
            other.evaluate("window.release()")
            saved = other.evaluate("window.afterReset")
            assert saved["available"] and saved["records"]["flagger"]["attempts"] == 1
            expect(status).to_contain_text("progress cleared")
            if populated:
                undo.click()
                expect(status).to_contain_text("Progress changed since the reset.")
            else:
                expect(undo).to_have_count(0)
            assert other.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))") == saved["records"]
            assert other.evaluate("localStorage.getItem('jev-fsd-road-tests-v1')") is None
    print("✓ two-tab progress lock, finish ordering, stale consent, cancelled restore, export and reset", flush=True)


def check_finish_before_navigation(page, url):
    def open_library():
        more = page.locator("#trip-more-toggle")
        if more.get_attribute("aria-expanded") == "false":
            more.click()
        page.get_by_role("button", name="Drive library", exact=True).click()

    with closing(page.context.new_page()) as other:
        other.goto(url + "/favicon.svg")
        for challenge, collection, target in (
            ("flagger", "jev-fsd-practice-v1", "map=kitsilano"),
            ("road-test-toronto", "jev-fsd-road-tests-v1", "challenge=door-zone"),
            ("door-zone", "jev-fsd-practice-v1", "challenge=flagger"),
            ("school-bus", "jev-fsd-practice-v1", "showcase=crossing"),
        ):
            page.goto(
                url + f"/?challenge={challenge}&drive=manual&quality=low",
                wait_until="domcontentloaded",
                timeout=TIMEOUT_MS,
            )
            page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
            # (the loading page waits for a first picture, which a held frame loop never brings by itself)
            page.evaluate(
                "() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; window.__jev.advance(0); }"
            )
            original = page.url
            lock = hold_progress_lock(other)
            page.evaluate("() => { window.__jev.finishDrive('finished'); }")
            other.wait_for_function(
                "async name => (await navigator.locks.query()).pending.some(x => x.name === name)", arg=lock
            )
            if challenge == "flagger":
                page.locator("#explore-world").click()
                page.locator('.city-card[data-map="kitsilano"]').click()
                page.get_by_role("button", name="Drive in Kitsilano", exact=True).click()
            elif challenge == "school-bus":
                page.locator("#drive-lab").click()
                page.get_by_role("link", name="Rain at night on West 8th").press("Enter")
            elif challenge == "door-zone":
                page.evaluate("""async () => {
                  const { GOAL_KEY, storeGoal } = await import('/js/lab/practice-goals.js');
                  await storeGoal({objective: 'attempts', scope: 'flagger', target: 2, version: 1}, localStorage.getItem(GOAL_KEY));
                }""")
                open_library()
                page.get_by_role("tab", name="Practice").press("Enter")
                goal_region = page.get_by_role("region", name="Your practice goal")
                goal_region.get_by_role("link", name="Practise", exact=False).press("Enter")
            else:
                open_library()
                link = page.locator('a[data-challenge="door-zone"]')
                page.evaluate(
                    """() => {
                      window.linkClicks = [];
                      window.addEventListener('click', e => {
                        if (e.target.closest('a[data-challenge="door-zone"]'))
                          window.linkClicks.push([e.ctrlKey, e.defaultPrevented]);
                      });
                    }"""
                )
                with page.context.expect_page() as opened:
                    link.click(modifiers=["Control"])
                opened.value.close()
                link.focus()
                link.press("Enter")
                assert page.evaluate("window.linkClicks") == [[True, False], [False, True]]
                page.get_by_role("link", name="Start", exact=True).press("Enter")
            assert page.url == original, (
                f"Navigation left the finished {challenge} while its save was queued: {page.url}"
            )
            if challenge == "flagger":
                expect(page.locator("#explorer-maps")).to_have_attribute("aria-busy", "true")
                expect(page.get_by_text("Opening Kitsilano…", exact=True)).to_be_visible()
            assert other.evaluate(
                "([key, id]) => !JSON.parse(localStorage.getItem(key))?.[id]", [collection, challenge]
            )
            assert other.evaluate(
                "id => !(JSON.parse(localStorage.getItem('jev-fsd-drives-v1')) || []).some(r => r.config.challenge === id)",
                challenge,
            )
            other.evaluate("window.release()")
            page.wait_for_url(re.compile(re.escape(target)), wait_until="commit", timeout=TIMEOUT_MS)
            assert page.evaluate(
                """([key, id]) => JSON.parse(localStorage.getItem(key))[id].attempts === 1 &&
                  JSON.parse(localStorage.getItem('jev-fsd-drives-v1')).filter(r => r.config.challenge === id && r.practice.saved).length === 1""",
                [collection, challenge],
            )
    print("✓ city switch and Drive Lab links preserve a queued finish and native modified clicks", flush=True)


def check_results(page, url):
    # (the gallery's replays were sampled from the legacy suite's tapes)
    page.goto(url + "/results?suite=legacy")
    expect(page.locator("#results-status")).to_contain_text("committed", timeout=TIMEOUT_MS)
    check_page_header(page)
    link = page.locator("#results-open").get_by_role("link", name="Watch the replay").first
    expect(link).to_be_visible()
    link.click()
    page.wait_for_function("new URL(location.href).searchParams.has('replay')")
    replay = parse_qs(page.evaluate("location.search").lstrip("?")).get("replay")
    assert replay in (["jev-flagger"], ["claude-haiku-flagger"], ["jev-right-on-red"], ["jev-unprotected-left"]), replay
    player = page.locator(".published-replay-player")
    expect(player).to_be_visible(timeout=60_000)
    expect(page.get_by_role("checkbox", name="Loop playback")).to_be_visible()
    expect(page.locator(".published-replay-keys")).to_contain_text("comma and full stop")
    # (and the blind left from the 7 December repeats, linked from the suite v5 run each drive came from)
    page.goto(url + "/results?suite=v5")
    expect(page.locator("#results-status")).to_contain_text("committed", timeout=TIMEOUT_MS)
    links = page.locator("#results-open").get_by_role("link", name="Watch the replay")
    expect(links).to_have_count(2)
    row = page.locator("#results-open tbody tr").filter(has=page.get_by_role("link", name="Watch the replay"))
    expect(row).to_have_count(1)
    expect(row.get_by_role("link", name="Watch the replay")).to_have_count(2)
    expect(row.locator("th")).to_contain_text("Blind left")
    links.nth(1).click()
    page.wait_for_function("new URL(location.href).searchParams.get('replay')?.endsWith('-blind-left')")
    assert page.evaluate("new URL(location.href).searchParams.get('suite')") == "v5"
    expect(player).to_be_visible(timeout=60_000)
    expect(player).to_contain_text("Open track")
    expect(player).to_contain_text("Suite v5")
    speed = player.get_by_role("combobox", name="Playback speed")
    speed.select_option("4")
    jev = url + "/results?suite=legacy&replay=jev-flagger"
    page.goto(jev + "&speed=1#replay-heading")
    expect(speed).to_have_value("1", timeout=60_000)
    # Choosing the drive drops the explicit speed. Only that parameter differs across Back and Forward.
    page.get_by_role("combobox", name="Published drive").select_option("jev-flagger")
    expect(speed).to_have_value("4")
    assert "speed" not in parse_qs(urlsplit(page.url).query)
    page.go_back()
    expect(speed).to_have_value("1")
    page.go_forward()
    expect(speed).to_have_value("4")
    page.goto(jev + "&at=0&speed=0.5#replay-heading")
    expect(speed).to_have_value("0.5", timeout=60_000)
    print("✓ results: gallery links from the open track, loop, keys and speed links", flush=True)


# ---- Second-thousand batch (lab-arena): the arena, library, history and leaderboard additions ----


def arena_export(page, selector="#arena-export"):
    download = click_download(page.locator(selector))
    # The download must fit a limit between the compact and indented sizes, with its decision traces intact.
    return page.evaluate(
        """async text => {
          const { readEvaluationFile } = await import('/js/lab/arena-history-tools.js');
          const run = JSON.parse(text);
          const bytes = indent => new Blob([JSON.stringify(run, null, indent)]).size;
          return readEvaluationFile(new File([text], 'evaluation.json'), (bytes(0) + bytes(2)) / 2);
        }""",
        download.path().read_text(encoding="utf-8"),
    )


def check_k2_arena(page, url):
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    page.goto(url + "/arena")
    # (a saved manual drive of a challenge the run below includes, for Your challenge drives)
    manual = {**FOUR_WAY_REPORT, "score": 84, "collisions": 1, "elapsed_s": 41, "started_at": "2026-11-26T09:12:00Z"}
    page.evaluate("([key, report]) => localStorage.setItem(key, JSON.stringify([report]))", [HISTORY_KEY, manual])
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    expect(page.locator("#manual-attempts")).to_contain_text("failed: collision")
    # The plan line counts drives × agents before anything runs.
    expect(page.locator("#arena-plan")).to_contain_text("× 2 agents")
    expect(page.locator("#arena-plan")).to_contain_text("no model calls")
    page.locator("#arena-subset").select_option("custom")
    page.locator("#arena-custom").select_option(["four-way-stop", "right-on-red"])
    expect(page.locator("#arena-plan")).to_have_text("2 drives × 2 agents = 4 attempts · no model calls")
    page.locator("#arena-run").click()
    expect(page.locator("#arena-status")).to_contain_text("Complete", timeout=TIMEOUT_MS)
    expect(page).to_have_title("Agent arena · OpenStreetDrive")
    expect(page.locator("#arena-status")).to_contain_text("Rules ")
    expect(page.locator("#arena-run-description")).to_contain_text("2 agents (Rules")
    expect(page.locator("#arena-run-description")).to_contain_text("2 drives · lockstep clock · guarded track")
    expect(page.locator("#arena-results tr")).to_have_count(4)
    page.locator("#arena-search").fill("Beltline")
    expect(page.locator("#arena-match-count")).to_have_text("2 of 4 attempts")
    page.locator("#arena-search").clear()
    expect(page.locator("#arena-totals")).to_contain_text("4 attempts shown")
    expect(page.locator("#manual-attempts")).to_contain_text("In the evaluation shown: Rules ")
    # The map facet lists the places in the run and is kept in the address.
    page.locator("#arena-filter-map").select_option("calgary")
    expect(page.locator("#arena-results tr")).to_have_count(2)
    copy = page.get_by_role("button", name="Copy link to this view")
    copy.click()
    expect(page.locator("#arena-copy-status")).to_have_text("Link copied.")
    copied = page.evaluate("navigator.clipboard.readText()")
    query = parse_qs(urlsplit(copied).query)
    assert copied == page.evaluate("location.href") and query["map"] == ["calgary"] and query["run"], copied
    refuse_next_copy(page)
    copy.click()
    expect(page.locator("#arena-copy-status")).to_have_text(f"Copy this link: {copied}")
    run = arena_export(page)
    shown = arena_export(page, "#arena-export-shown")
    pairs = [["right-on-red", "rules"], ["right-on-red", "cautious"]]
    assert len(run["results"]) == 4 and all(r["decisions_trace"] for r in run["results"])
    assert shown["plan"] == {"mode": "lockstep", "track": "guarded", "attempts": pairs}
    assert [[r["challenge"], r["brain"]] for r in shown["results"]] == pairs
    assert shown["results"] == [r for r in run["results"] if r["map"] == "calgary"]
    page.locator("#arena-filter-split").check()
    assert parse_qs(page.evaluate("location.search").lstrip("?")).get("split") == ["1"]
    page.get_by_role("button", name="Clear filters").click()
    expect(page.locator("#arena-results tr")).to_have_count(4)
    assert page.evaluate("location.search") == ""
    # A summary card narrows the table to its agent.
    page.locator(".agent-summary").first.get_by_role("button", name="Show only its attempts").click()
    expect(page.locator("#arena-filter-agent")).to_have_value("rules")
    expect(page.locator("#arena-results tr")).to_have_count(2)
    page.get_by_role("button", name="Clear filters").click()
    # / focuses the search from outside a field.
    page.locator("h1").click()
    page.keyboard.press("/")
    expect(page.locator("#arena-search")).to_be_focused()
    # The open attempt is marked in the table; ← and → step through it.
    page.locator(".result-button").first.click()
    expect(page.locator("#arena-results tr.current")).to_have_count(1)
    page.locator("#details-heading").focus()
    page.keyboard.press("ArrowRight")
    expect(page.locator(".details-position")).to_have_text("2 of 4 in the table")
    page.get_by_role("button", name="Copy summary").click()
    expect(page.locator(".details-copy-status")).to_have_text("Summary copied.")
    summary_text = page.evaluate("navigator.clipboard.readText()")
    assert summary_text.splitlines()[:2] == [
        "Cautious starter on Right on red (cautious / right-on-red)",
        "Outcome: pass",
    ]
    expect(page.locator("#details-content")).to_contain_text("The lesson:")
    # (the second attempt is the cautious starter's: its own agent can be watched too)
    expect(page.get_by_role("link", name="Watch Cautious starter drive it")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(page.locator(".result-button").first).to_be_focused()
    expect(page.locator("#arena-results tr.current")).to_have_count(0)
    # The summary exports one row per agent.
    lines = click_download(page.locator("#arena-summary-csv")).path().read_text(encoding="utf-8-sig").splitlines()
    assert lines[0].startswith("Agent,Agent ID,Attempts,Passes") and len(lines) == 3, lines
    # Drop a copy with just one changed verdict. Both versions share a timestamp.
    run["results"][1]["collisions"] = 1
    page.evaluate(
        """(text) => {
      const data = new DataTransfer();
      data.items.add(new File([text], 'evaluation.json', { type: 'application/json' }));
      const panel = document.querySelector('.arena-history');
      panel.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
      panel.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }""",
        json.dumps(run),
    )
    expect(page.locator("#arena-status")).to_contain_text("Imported 4 attempts", timeout=60_000)
    # The imported Cautious attempt regressed. Both Rules attempts still match.
    baseline = page.locator("#arena-baseline")
    expect(baseline.locator("option").nth(2)).to_contain_text("2 shared drives")
    baseline.select_option("1")
    expect(page.locator("#comparison-status")).to_contain_text("0 now pass, 1 now fails, 3 unchanged.")
    page.locator("#arena-filter-agent").select_option("rules")
    page.locator("#arena-filter-changed").check()
    expect(page.locator("#arena-results")).to_contain_text("No matching drives.")
    page.get_by_role("button", name="Clear filters").click()
    header = click_download(page.locator("#arena-csv")).path().read_text(encoding="utf-8-sig").splitlines()[0]
    assert header.endswith("Baseline outcome,Baseline time s,Time delta s,Incident delta"), header
    # Set up again selects the run's drives and agents.
    page.locator("#arena-repeat").click()
    expect(page.locator("#arena-custom-count")).to_contain_text("2 of ")
    expect(page.locator("#arena-plan")).to_have_text("4 selected attempts · no model calls")
    expect(page.locator("#arena-run")).to_be_focused()
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    # The subset and its drives are remembered.
    expect(page.locator("#arena-subset")).to_have_value("custom")
    expect(page.locator("#arena-custom-count")).to_contain_text("2 of ")
    # At phone width the controls stack and the page does not scroll sideways.
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth") <= 391
    page.set_viewport_size({"width": 1440, "height": 900})
    check_retry_link(page, url, run)
    print("✓ k2 arena: plan, facets, totals, details, summary CSV, drop import, baseline, set up again", flush=True)


def check_retry_link(page, url, run):
    # Fail disjoint pairs in reverse catalog order, without ever running Jev.
    pairs = [["four-way-stop", "jev"], ["right-on-red", "rules"]]
    originals = {r["challenge"]: r for r in run["results"] if r["brain"] == "rules"}
    run["plan"]["attempts"] = pairs
    run["results"] = [{**originals[drive], "brain": agent, "collisions": 1} for drive, agent in pairs]
    page.locator("#arena-import").set_input_files(json_file(run, "sparse.json"))
    expect(page.locator("#arena-status")).to_contain_text("Imported 2 attempts")
    expect(page.locator("#arena-verdict")).to_contain_text("No drive has a result from every driver.")
    panel = page.locator("#arena-differences")
    expect(panel.get_by_role("heading")).to_have_text("Failed drives")
    expect(panel.locator(".difference-drive small")).to_contain_text(["1 of 2 drivers finished"] * 2)
    expect(panel.locator(".difference-outcome.fail")).to_have_count(2)
    page.locator("#arena-rerun-failed").click()
    page.locator("#arena-copy-setup").click()
    expect(page.locator("#arena-setup-status")).to_have_text("Setup link copied.")
    link = page.evaluate("navigator.clipboard.readText()")
    assert json.loads(parse_qs(urlsplit(link).query)["setup_plan"][0]) == run["plan"]
    calls = []

    def block_run(route):
        calls.append(route.request.url)
        route.abort()

    page.route("**/api/**", block_run)
    page.route("**/api/status", lambda route: route.fulfill(json={"decision": {"jev": {"configured": True}}}))
    page.goto(link)
    expect(page.locator("#arena-plan")).to_have_text("2 selected attempts · 1 call a model and use your API budget")
    expect(page.locator("#arena-targeted-list li")).to_have_text(["Jev · Four-way stop", "Rules · Right on red"])
    expect(page.locator("#arena-run")).to_be_focused()
    assert not calls, calls

    # A blocked first map request witnesses a start without letting the drive call a model.
    attempts = page.locator("#arena-custom option").evaluate_all(
        "(options) => options.slice(0, 20).map(o => [o.value, 'jev'])"
    )
    button = page.locator("#arena-run")
    status = page.locator("#arena-status")
    page.clock.install()
    for count in (20, 19):
        plan = json.dumps({**run["plan"], "attempts": attempts[:count]})
        page.goto(url + "/arena?" + urlencode({"setup_plan": plan}))
        expect(page.locator("#arena-plan")).to_contain_text(f"{count} call a model")
        if count == 20:
            page.clock.pause_at(page.evaluate("Date.now() / 1000 + 60"))
            button.click()
            page.clock.fast_forward(9_999)
            expect(button).to_have_text("Start 20 paid attempts?")
            page.clock.fast_forward(1)
            expect(status).to_have_text("The paid evaluation was not started.")
            button.click()
            expect(button).to_have_text("Start 20 paid attempts?")
            assert not calls, calls
        button.click()
        expect(status).to_contain_text("Evaluation failed: could not load")
        assert [urlsplit(call).path for call in calls] == ["/api/map"]
        calls.clear()


def check_arena_recovery(page, url):
    page.route("**/api/status", lambda route: route.abort())
    page.goto(url + "/arena?jobs=2")
    expect(page.locator("#arena-status")).to_contain_text("Ready · server status unavailable")
    subset = page.locator("#arena-subset")
    subset.select_option("compound")
    expect(page.locator("#arena-plan")).to_contain_text("2 drives × 2 agents = 4 attempts")
    expect(page.locator("#arena-road-tests")).to_be_disabled()
    subset.select_option("custom")
    catalog = page.locator("#arena-custom")
    assert catalog.locator("optgroup").evaluate_all("(groups) => groups.map(g => g.label)") == [
        "Challenges",
        "Road tests",
        "Compound drives",
    ]
    catalog.select_option(["door-zone", "four-way-stop"])
    page.locator('#agents input[value="rules"]').uncheck()
    page.locator('#agents input[value="cautious"]').uncheck()
    page.reload()
    expect(page.locator("#arena-plan")).to_have_text("Select at least one agent.")
    expect(page.locator("#arena-run")).to_be_disabled()
    assert set(catalog.evaluate("(el) => [...el.selectedOptions].map(o => o.value)")) == {"door-zone", "four-way-stop"}
    page.locator('#agents input[value="rules"]').check()
    page.route("**/api/map?*", lambda route: route.abort())
    page.locator("#arena-run").click()
    expect(page.locator("#arena-status")).to_contain_text("Evaluation failed")
    expect(page.locator("#arena-run-description")).to_contain_text("0/2 attempts finished")
    saved = arena_export(page)
    assert saved["results"] == []
    assert saved["plan"]["attempts"] == [["door-zone", "rules"], ["four-way-stop", "rules"]]
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready")
    page.locator("#arena-history").select_option("0")
    page.locator("#arena-unfinished").click()
    expect(page.locator("#arena-plan")).to_have_text("2 selected attempts · no model calls")
    page.locator("#arena-targeted summary").click()
    expect(page.locator("#arena-targeted-list li")).to_have_count(2)
    expect(catalog).to_be_disabled()
    page.locator("#arena-clear-targeted").click()
    expect(catalog).to_be_enabled()

    page.unroute("**/api/map?*")
    # Stop while both maps are loading. Release both requests even when the arena
    # finishes stopping as soon as the first map arrives.
    held = []
    page.route("**/api/map?*", lambda route: held.append(route))
    try:
        with page.expect_request("**/api/map?map=kitsilano"), page.expect_request("**/api/map?map=toronto"):
            page.locator("#arena-run").click()
        progress = page.locator("#arena-progress")
        expect(progress).to_be_visible()
        expect(progress).to_have_js_property("max", 2)
        page.get_by_role("button", name="Stop evaluation").click()
        expect(page.locator("#arena-run")).to_be_disabled()
        expect(page.locator("#arena-status")).to_contain_text("Stopping")
    finally:
        page.unroute("**/api/map?*")
        for route in held:
            route.fulfill(json={})
    assert len(held) == 2
    expect(page.locator("#arena-status")).to_contain_text("Stopped")
    expect(progress).to_be_hidden()
    expect(page.locator("#arena-run")).to_be_enabled()
    stopped = arena_export(page)
    assert stopped["status"] == "stopped" and stopped["results"] == []
    assert stopped["plan"]["attempts"] == saved["plan"]["attempts"]
    subset.select_option("")
    page.locator('#agents input[value="cautious"]').check()
    page.locator("#arena-road-tests").check()
    page.get_by_text("Add a trusted local agent").click()

    def serve_agent(route):
        index = route.request.url.rsplit("-", 1)[-1].removesuffix(".js")
        route.fulfill(
            body=f'export default {{ id: "arena-test-{index}", label: "Arena test {index}", create() {{}} }};',
            content_type="text/javascript",
        )

    page.route("**/arena-test-agent-*.js", serve_agent)
    for i in range(3):
        field = page.locator("#agent-module")
        field.fill(f"/arena-test-agent-{i}.js")
        field.press("Enter")
        expect(page.locator(f'#agents input[value="arena-test-{i}"]')).to_be_checked()
    expect(page.locator("#arena-plan")).to_contain_text("Choose at most 300 attempts")
    expect(page.locator("#arena-run")).to_be_disabled()
    saved["plan"]["attempts"] = [["door-zone", "jev"]]
    page.locator("#arena-import").set_input_files(json_file(saved, "jev-recovery.json"))
    expect(page.locator("#arena-status")).to_contain_text("Imported 0 attempts")
    page.locator("#arena-unfinished").click()
    expect(page.locator("#arena-plan")).to_contain_text("1 call a model and use your API budget")
    expect(page.locator("#arena-run")).to_be_disabled()
    page.locator("#arena-history").select_option("0")
    expect(page.locator("#arena-targeted")).to_be_hidden()
    expect(page.locator('#agents input[value="jev"]')).not_to_be_checked()
    print(
        "✓ arena recovery: offline setup, compound selection, pre-run preferences, zero results and stopping two drives",
        flush=True,
    )


def check_k2_app(page, url):
    page.goto(url + "/?quality=low", wait_until="domcontentloaded")
    pause_lab(page)
    library = open_flagger_library(page, {"attempts": 2, "completed": True, "best_score": 82})
    expect(library.locator(".library-progress-count")).to_contain_text("1 of 60 challenges completed cleanly")
    expect(library.locator(".library-progress-text")).to_contain_text("road tests passed")
    library.locator('[data-challenge="flagger"]').click()
    expect(library.locator(".challenge-last-tried")).to_contain_text("Last tried today")
    library.get_by_role("button", name="Back to the library").click()
    library.get_by_role("button", name=re.compile(r"^Filters")).click()
    city = library.get_by_role("combobox", name="Filter by city")
    assert any("(" in text for text in city.locator("option").all_text_contents())
    library.get_by_role("combobox", name="Sort challenges").select_option("recent")
    expect(library.locator(".challenge-grid [data-challenge]").first).to_have_attribute("data-challenge", "flagger")
    models = library.get_by_role("combobox", name="Filter by published model results")
    models.select_option("model-failed")
    expect(library.locator('[data-challenge="flagger"]')).to_be_visible(timeout=30_000)
    models.select_option("beaten")
    expect(library.locator(".challenge-grid [data-challenge]")).to_have_count(1, timeout=30_000)
    expect(library.locator(".library-progress-text")).to_contain_text("you beat a published model on 1 of")
    chip = library.locator(".challenge-chip")
    expect(chip).to_have_count(1)
    chip.click()
    expect(models).to_have_value("")
    expect(library.locator(".challenge-chip")).to_have_count(0)
    library.get_by_role("tab", name="Practice").click()
    progress = click_download(library.get_by_role("button", name="Export CSV"))
    rows = progress.path().read_text(encoding="utf-8-sig").splitlines()
    assert rows[0] == "Type,ID,Title,City,Status,Attempts,Passes,Best,Last tried", rows[0]
    assert len(rows) == 1 + 60 + 2 and any(",flagger," in row and ",completed," in row for row in rows), rows[:3]
    page.evaluate("() => window.__jev.lab.dialog.close()")

    # Drive history: verdicts, personal bests, day headings, trend, undo, filters and the report.
    page.evaluate(
        """base => {
      const midnight = new Date().setHours(0, 0, 0, 0);
      const at = ms => new Date(midnight + ms).toISOString();
      localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([
        { ...base, score: 88, elapsed_s: 40, started_at: at(1) },
        { ...base, score: 61, elapsed_s: 44, collisions: 1, incidents: [{ at_s: 3, at_m: 20, message: 'Collision' }],
          started_at: at(0) },
        { ...base, title: 'Older drive', config: null, score: 73, elapsed_s: 50, started_at: at(-1) },
      ]));
      window.__jev.driveReport.showHistory();
    }""",
        FOUR_WAY_REPORT,
    )
    dialog = page.get_by_role("dialog", name="Drive report")
    entries = dialog.locator(".history-entry")
    expect(entries).to_have_count(3)
    expect(dialog.locator(".history-day")).to_have_text(["Today", "Yesterday"])
    expect(dialog.locator(".history-verdict")).to_have_text(["Passed", "Failed"])
    expect(dialog.locator(".history-best")).to_have_count(1)
    expect(dialog.locator(".history-sparkline polyline")).to_have_count(1)
    expect(dialog.locator(".history-trend")).to_contain_text("Event-free: 2")
    assert "drive=manual" in dialog.locator(".history-retry").first.get_attribute("href")
    open_history_tools(dialog)
    dialog.get_by_role("combobox", name="Filter by challenge verdict").select_option("fail")
    expect(entries).to_have_count(1)
    expect(entries.locator(".history-verdict")).to_have_text("Failed")
    dialog.get_by_role("combobox", name="Filter by challenge verdict").select_option("")
    dialog.locator(".history-delete").nth(1).click()
    expect(entries).to_have_count(2)
    dialog.get_by_role("button", name="Undo").click()
    expect(entries).to_have_count(3)
    when = dialog.get_by_role("combobox", name="Filter by when the drive started")
    when.select_option("today")
    expect(entries).to_have_count(2)
    expect(entries.locator("b")).to_have_text(["Four-way stop", "Four-way stop"])
    saved = export_history(dialog)
    assert [r["score"] for r in saved] == [88, 61], saved
    history_csv = click_download(dialog.get_by_role("button", name="Export CSV"))
    lines = history_csv.path().read_text(encoding="utf-8-sig").splitlines()
    assert len(lines) == 3 and lines[0].endswith(",Verdict"), lines
    assert lines[1].endswith(",pass") and "fail: collision" in lines[2], lines
    when.select_option("")
    expect(entries.locator("b")).to_have_text(["Four-way stop", "Four-way stop", "Older drive"])
    when.select_option("today")
    entries.first.click()
    expect(dialog.locator(".report-previous")).to_contain_text("Since your last try")
    expect(dialog.locator(".report-previous")).to_contain_text("27 points higher")
    expect(dialog.locator(".report-position")).to_have_text("1 of 2")
    # The old report owns its copy result, including a manual fallback on refusal.
    page.evaluate("""() => {
      navigator.clipboard.writeText = link => new Promise((resolve, reject) => {
        window.pendingLink = { link, resolve, reject };
      });
    }""")
    for direction, position, action in (("Next", 2, "resolve"), ("Previous", 1, "reject")):
        dialog.locator(".report-keep > summary").click()
        dialog.get_by_role("button", name="Copy challenge link").click()
        assert "challenge=four-way-stop" in page.evaluate("window.pendingLink.link")
        dialog.get_by_role("button", name=f"{direction} drive in the list").click()
        expect(dialog.locator(".report-position")).to_have_text(f"{position} of 2")
        page.evaluate("action => { window.pendingLink[action](); delete window.pendingLink; }", action)
        status = dialog.locator(".report-share-status")
        expect(status).to_have_text("")
        expect(status.locator("input")).to_have_count(0)
    print("✓ k2 app: library progress, filters, chips, CSV; history verdicts, bests, undo; report", flush=True)


def check_k2_results(page, url):
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    open_legacy_practice(page, url)
    expect(page.locator("#results-status")).to_contain_text("committed", timeout=TIMEOUT_MS)
    expect(page.locator("#results-summary")).to_contain_text("%")
    challenges = page.locator("#results-challenges")
    expect(challenges.get_by_role("columnheader", name="You")).to_have_count(1)
    expect(challenges.locator("tfoot")).to_contain_text("shown")
    assert challenges.locator("tbody th").first.get_attribute("title")
    assert challenges.locator(".row-agreement").count() > 0
    challenges.get_by_role("searchbox").fill("flagger")
    expect(challenges.locator("tbody tr").first.locator(".you-cell")).to_have_text("✓ completed")
    challenges.get_by_role("button", name="Reset filters").click()
    hardest = challenges.locator(".results-hardest-link").first
    expect(hardest).to_be_visible()
    name = hardest.inner_text()
    hardest.click()
    expect(challenges.locator("tbody tr").first.locator("th")).to_contain_text(name)
    copy = challenges.get_by_role("button", name="Copy link to this view")
    copy.click()
    expect(challenges.locator(".results-copy-status")).to_have_text("Link copied.")
    copied = page.evaluate("navigator.clipboard.readText()")
    assert copied == page.evaluate("location.origin + location.pathname + location.search + '#challenges-heading'")
    search = challenges.get_by_role("searchbox").input_value()
    assert search and parse_qs(urlsplit(copied).query)["challenges-query"] == [search]
    refuse_next_copy(page)
    copy.click()
    expect(challenges.locator(".results-copy-status")).to_have_text("Copy the selected link.")
    fallback = challenges.get_by_role("textbox", name="Link to the challenges view")
    expect(fallback).to_have_value(copied)
    expect(fallback).to_be_focused()
    challenges.get_by_role("button", name="Reset filters").click()
    expect(page.locator("#results-city tfoot")).to_contain_text("shown")
    page.locator("h1").click()
    page.keyboard.press("/")
    assert page.evaluate("document.activeElement?.type") == "search"
    # The player: speed keys, digit jumps, the distance readout, the flagged-only log and next drive.
    page.goto(url + "/results?suite=legacy&replay=jev-flagger&at=0#replay-heading")
    player = page.locator(".published-replay-player")
    expect(player).to_be_visible(timeout=60_000)
    player.focus()
    page.keyboard.press("]")
    expect(page.get_by_role("combobox", name="Playback speed")).to_have_value("1.5")
    page.keyboard.press("[")
    page.keyboard.press("[")
    expect(page.get_by_role("combobox", name="Playback speed")).to_have_value("0.5")
    page.keyboard.press("5")
    half = page.evaluate(
        "() => { const s = document.querySelector('.published-replay-track input'); return Number(s.value) / Number(s.max); }"
    )
    assert abs(half - 0.5) < 1e-3, half
    expect(page.locator(".published-replay-readout")).to_contain_text("m driven")
    flagged = page.get_by_role("checkbox", name="Flagged decisions only")
    expect(flagged).to_be_disabled()
    page.get_by_role("combobox", name="Published drive").select_option("claude-haiku-flagger")
    expect(flagged).to_be_enabled(timeout=60_000)
    flagged.check()
    expect(player.locator(".published-replay-log-filter")).to_contain_text("Showing 8 of 11 decisions")
    visible = player.locator(".published-replay-log li:visible")
    assert visible.evaluate_all("rows => rows.map(row => Number(row.dataset.index))") == list(range(1, 9))
    expect(visible.locator(".log-flag")).to_have_text(["runs_flagger_stop"] * 8)
    player.focus()
    for key, time in (("f", "6.917"), ("f", "7.183"), ("Shift+KeyF", "6.917"), ("Shift+KeyF", "8.733")):
        page.keyboard.press(key)
        expect(player.get_by_role("slider", name="Replay time")).to_have_value(time)
    # A moment copied with Loop on opens with it on.
    page.goto(url + "/results?suite=legacy&replay=jev-flagger&at=2&loop=1#replay-heading")
    expect(page.get_by_role("checkbox", name="Loop playback")).to_be_checked(timeout=60_000)
    page.get_by_role("button", name="Next published drive").click()
    expect(page.get_by_role("combobox", name="Published drive")).to_have_value("jev-unprotected-left")
    print("✓ k2 results: percentages, You column, totals, hardest drives, copy link, player keys", flush=True)


def check_k3_arena(page, url):
    page.add_init_script(
        """window.notices = [];
      window.Notification = class { constructor(title, { body }) { window.notices.push([title, body]); }
        static permission = 'granted'; static requestPermission = async () => 'granted'; close() {} };"""
    )
    page.goto(url + "/arena")
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    page.locator('#agents input[value="cautious"]').uncheck()
    page.locator("#arena-subset").select_option("custom")
    page.locator("#arena-custom").select_option(["amber-clear"])
    page.get_by_role("checkbox", name="Notify me when an evaluation finishes").check()
    page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })")
    page.locator("#arena-run").click()
    page.wait_for_function("window.notices.length > 0", timeout=TIMEOUT_MS)
    assert page.evaluate("window.notices") == [["Evaluation complete", "1/1 passes"]]
    page.evaluate("delete document.hidden")
    # Run details set the same attempt up again.
    page.locator(".result-button").first.click()
    page.get_by_role("button", name="Set up this attempt again").click()
    expect(page.locator("#arena-targeted-list li")).to_have_count(1)
    expect(page.locator("#arena-targeted-list li")).to_contain_text("Rules")
    expect(page.locator("#arena-run")).to_be_focused()
    # An attempt that ran out of time says so in its outcome cell.
    run = arena_export(page)
    result = run["results"][0]
    result.update(arrived=False, **{"pass": False}, failures=["timeout"])
    result["report"]["status"] = "timeout"
    page.locator("#arena-import").set_input_files(json_file(run, "late.json"))
    expect(page.locator("#arena-results tr").first).to_contain_text(
        f"Did not arrive within the {result['limit_s']} s limit"
    )
    print("✓ k3 arena: background notification, setting an attempt up again, time limit in the outcome", flush=True)


def check_history_changes(page, other, dialog, drives):
    entries = dialog.locator(".history-entry")
    status = dialog.locator(".history-dialog-status")
    city = dialog.get_by_role("combobox", name="Filter by city")
    driver = dialog.get_by_role("combobox", name="Filter by driver")
    open_history_tools(dialog)
    city.select_option("Toronto")
    driver.select_option("manual")
    expect(entries).to_have_count(1)
    # Confirmation only covers the history the user saw, even when the saved list is filtered.
    dialog.get_by_role("button", name="Clear history").click()
    assert other.evaluate(
        "async r => (await import('/js/sim/drive-score.js')).saveDrive(r)",
        {**drives[0], "started_at": "2026-12-24T10:00:00Z"},
    )
    pending = other.evaluate("key => localStorage.getItem(key)", HISTORY_KEY)
    dialog.get_by_role("button", name="Confirm clear?").click()
    assert page.evaluate("key => localStorage.getItem(key)", HISTORY_KEY) == pending
    expect(status).to_contain_text("Drive history changed")
    expect(entries).to_have_count(2)


def check_k3_app(page, url):
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    page.goto(url + "/?quality=low", wait_until="domcontentloaded")
    pause_lab(page)
    record = {"version": 1, "attempts": 2, "completed": True, "best_score": 82, "last_at": "2026-12-01T10:00:00Z"}
    key = "jev-fsd-practice-v1"
    library = open_flagger_library(page, record)
    meter = library.locator("[aria-valuetext]").first
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"1 of 60"))
    expect(library.locator(".practice-day a")).to_have_count(3)
    search = library.get_by_role("searchbox").first
    search.fill("flagger")
    flagger = library.locator('[data-challenge="flagger"]')
    expect(library.locator(".challenge-grid [data-challenge]:visible")).to_have_attribute("data-challenge", "flagger")
    library.get_by_role("button", name="Copy links").click()
    expect(library.locator(".challenge-link-status")).to_have_text("Copied 1 link.")
    copied = page.evaluate("navigator.clipboard.readText()")
    link = flagger.get_attribute("href")
    assert copied == f"Follow the flagger: {link}", copied
    query = parse_qs(urlsplit(link).query)
    assert query["challenge"] == ["flagger"] and query["drive"] == ["manual"], query
    search.clear()
    # Keep the detail open across independent progress and note changes in another tab.
    other = page.context.new_page()
    other.goto(url + "/favicon.svg")
    driver = library.get_by_role("combobox", name="AI driver to watch")
    back = library.get_by_role("button", name="Back to the library")
    flagger.click()
    expect(library.locator(".challenge-to-beat")).to_contain_text(
        re.compile(r"Time to beat: [\d.]+ s \("), timeout=30_000
    )
    driver.select_option("cautious")
    other.evaluate(
        "([key, saved]) => localStorage.setItem(key, JSON.stringify(saved))",
        [key, {"flagger": {**record, "attempts": 3}, "door-zone": record}],
    )
    expect(library.locator(".detail-record")).to_contain_text("3 attempts")
    assert other.evaluate(
        "async () => (await import('/js/lab/practice-notes.js')).saveNote('flagger', 'Watch the paddle.')"
    )
    expect(library.locator(".challenge-note")).to_have_text("Your note: Watch the paddle.")
    expect(driver).to_have_value("cautious")
    expect(library.get_by_role("link", name="Watch an AI")).to_have_attribute("href", re.compile("drive=cautious"))
    back.click()
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"2 of 60"))
    library.get_by_role("tab", name="Practice").click()
    # Only the examiner fails a clean arrival for more than ten seconds of speeding.
    other.evaluate(
        """async ([key, base]) => {
          const { challengeById, challengeConfig } = await import('/js/lab/challenges.js');
          const test = challengeById('road-test-toronto'), midnight = new Date().setHours(0, 0, 0, 0);
          window.saveTests = speeds => localStorage.setItem(key, JSON.stringify(speeds.map((speeding_s, i) => ({
            ...base, title: test.title, score: 80, elapsed_s: 100, config: challengeConfig(test),
            modified: false, branched: false, parking: { result: 'parked', within_kerb: true },
            started_at: new Date(midnight + 1 - i).toISOString(), speeding_s,
          }))));
          window.saveTests([10, 10.1]);
        }""",
        [HISTORY_KEY, FOUR_WAY_REPORT],
    )
    today = library.locator(".practice-summary-today")
    expect(today).to_have_text("Today: 2 manual challenge drives, 1 passed")
    other.evaluate("window.saveTests([10, 0])")
    streak = library.locator(".library-progress-text")
    expect(streak).to_contain_text("2 clean drives in a row")
    # Reset progress can be undone.
    library.get_by_role("button", name="Reset progress").click()
    library.locator("button.confirming").click()
    expect(library.locator(".practice-backup-status")).to_contain_text("progress cleared")
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"0 of 60"))
    library.locator(".practice-reset-undo").click()
    expect(library.locator(".practice-backup-status")).to_have_text("Reset undone. Your progress is back.")
    assert set(page.evaluate("key => JSON.parse(localStorage.getItem(key))", key)) == {"flagger", "door-zone"}
    # A clear broadcasts a null key. Both the open card and its library should refresh.
    library.get_by_role("tab", name="Challenges").click()
    flagger.click()
    driver.select_option("cautious")
    other.evaluate("localStorage.clear()")
    expect(library.locator(".detail-record")).to_have_text("You have not tried this one yet.")
    expect(library.locator(".challenge-note")).to_have_count(0)
    expect(driver).to_have_value("cautious")
    back.click()
    library.get_by_role("tab", name="Practice").click()
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"0 of 60"))
    expect(today).to_have_count(0)
    expect(streak).not_to_contain_text("clean drives in a row")
    # Saved progress that cannot be read is said to be.
    expect(library.locator(".practice-unreadable")).to_be_hidden()
    page.evaluate("key => { localStorage.setItem(key, '{broken'); window.__jev.lab.challenges(); }", key)
    expect(page.locator(".practice-unreadable")).to_be_visible()
    page.evaluate(
        """key => { localStorage.removeItem(key); localStorage.removeItem('jev-fsd-drives-v1');
      window.__jev.lab.dialog.close(); window.__jev.driveReport.showHistory(); }""",
        key,
    )

    # Importing into an empty history brings its filters and exports with it.
    dialog = page.get_by_role("dialog", name="Drive report")
    expect(dialog.locator(".history-filters")).to_be_hidden()
    drives = [
        {**FOUR_WAY_REPORT, "score": 88, "elapsed_s": 80, "started_at": "2026-12-02T10:00:00Z"},
        {**FOUR_WAY_REPORT, "score": 61, "elapsed_s": 100, "started_at": "2026-12-01T10:00:00Z", "driver": "rules"},
    ]
    dialog.locator(".history-import input").set_input_files(json_file(drives, "drives.json"))
    expect(dialog.locator(".history-entry")).to_have_count(2)
    expect(dialog.locator(".history-filters")).to_be_visible()
    open_history_tools(dialog)
    expect(dialog.get_by_role("button", name="Export CSV")).to_be_enabled()
    expect(dialog.locator(".history-driven")).to_have_text("Driven: 0.8 km in 3 min")
    city = dialog.get_by_role("combobox", name="Filter by city")
    assert "Toronto" in city.locator("option").all_text_contents()
    # A report compares with any other saved drive of the same one, and keeps a note for its card.
    dialog.locator(".history-entry").first.click()
    dialog.locator(".report-keep > summary").click()
    picker = dialog.get_by_role("combobox", name="Saved drive to compare with")
    picker.select_option(index=1)
    table = dialog.locator(".attempt-compare-table")
    expect(table.locator("tr").filter(has_text="Score")).to_contain_text("+27")
    dialog.get_by_role("textbox", name="Your note").fill("Look left twice.")
    dialog.get_by_role("button", name="Save note").click()
    expect(dialog.locator(".drive-note-status")).to_contain_text("Note saved")
    expect(dialog.get_by_role("link", name=re.compile("^Practise next"))).to_have_attribute(
        "title", re.compile("^Suggested because")
    )
    # An AI's drive has no same-drive comparison: the report says why and links the published results.
    dialog.get_by_role("button", name="Next drive in the list").click()
    expect(dialog.locator(".comparison-unavailable")).to_contain_text("when you drive a challenge yourself, unchanged")
    assert "/results" in dialog.locator(".comparison-unavailable a").get_attribute("href")
    page.evaluate(
        """key => {
          const saved = JSON.parse(localStorage.getItem(key));
          delete saved[0].started_at;
          localStorage.setItem(key, JSON.stringify(saved));
          window.__jev.driveReport.showHistory();
        }""",
        HISTORY_KEY,
    )
    expect(dialog.locator(".history-entry").filter(has_text="undated")).to_have_count(1)
    assert "Invalid Date" not in dialog.inner_text()
    check_history_changes(page, other, dialog, drives)
    other.close()
    page.evaluate("() => { window.__jev.driveReport.dialog.close(); window.__jev.lab.challenges(); }")
    page.get_by_role("tab", name="Challenges").click()  # (the library remembers the Practice tab)
    page.locator('.challenge-grid [data-challenge="four-way-stop"]').click()
    expect(page.locator(".drive-detail .challenge-note")).to_have_text("Your note: Look left twice.")
    print("✓ k3 app: progress sync, undo and notices, today's drives, links, history import, notes", flush=True)


def check(url, chromium=None):
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        for name, run in (
            ("arena", check_arena),
            ("app", check_app),
            ("app", check_progress_locks),
            ("app", check_finish_before_navigation),
            ("app", check_practice_goals),
            ("results", check_results),
            ("arena", check_k2_arena),
            ("arena", check_arena_recovery),
            ("app", check_k2_app),
            ("results", check_k2_results),
            ("results", check_k3_results),
            ("arena", check_k3_arena),
            ("app", check_k3_app),
        ):
            # (the app's content security policy forbids the eval Playwright's helpers use)
            context = browser.new_context(
                viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True
            )
            context.add_init_script(OPEN_FOLDS)
            # The library, reports and progress tests advance the simulation by hand.
            # Stop the automatic draw before it can queue software WebGL work on each
            # navigation, including reloads and the tab opened by Ctrl-click.
            if name == "app":
                context.add_init_script(MANUAL_FRAMES)
            context.on("weberror", lambda event: errors.append(str(event.error)))
            run(context.new_page(), url)
            context.close()
        browser.close()
    if errors:
        print("page errors:", errors)
    return not errors


if __name__ == "__main__":
    raise SystemExit(browser_main(check))
