"""Playwright checks for the viewer check page (/viewer-check, viewer-check.html in the demo).

scripts/test_browser_pages.py runs the whole viewing on desktop and on a 390 × 844 phone with reduced
motion against the local app (`--group pages`), and a load of the built demo's page (`--group demo`).
Both run under the page's own Content-Security-Policy, so a clip the policy refused would show up as a
console error. Clips play to their end where the browser decodes H.264 and report that they cannot play
where it does not (Playwright's Chromium); either way the answers open and the flow continues.
"""

import json
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect

TIMEOUT_MS = 60_000
CLIPS = "ABCDEFGH"
PAIRS = [("C", "H"), ("G", "A"), ("F", "D"), ("B", "E")]
VIEWPORTS = (
    ("desktop", {"width": 1440, "height": 900}, False, "no-preference"),
    ("phone", {"width": 390, "height": 844}, True, "reduce"),
)


def watch(page, url, label, viewport, phone, motion, full):
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(url))
    assets = urljoin(url, "assets/viewer-check/")
    errors, outside, failed, requests = [], [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.on("request", lambda request: requests.append(request.url))
    page.on(
        "request",
        lambda request: outside.append(request.url) if not request.url.startswith((origin, "data:", "blob:")) else None,
    )
    page.on("response", lambda response: failed.append(response.url) if response.status >= 400 else None)
    page.goto(url, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    expect(page.locator("main")).to_have_attribute("aria-busy", "false", timeout=TIMEOUT_MS)
    checks = {
        "prefilled": all(page.locator(f"#vc-{field}").input_value() for field in ("device", "browser", "screen")),
        "motion note": page.locator("#vc-motion").is_visible() == (motion == "reduce"),
    }
    stage_width = None
    if full:
        page.get_by_role("button", name="Start the first viewing").click()
        for index, clip in enumerate(CLIPS):
            expect(page.locator("#vc-clip-heading")).to_have_text(f"Clip {clip}")
            expect(page.locator("#vc-clip-heading")).to_be_focused()
            play = page.get_by_role("button", name=f"Play clip {clip}")
            expect(play).to_be_enabled(timeout=TIMEOUT_MS)
            if index == 0:
                stage_width = page.locator(".vc-stage").bounding_box()["width"]
            # (by keyboard: the Play button is reached and pressed without a pointer)
            play.focus()
            page.keyboard.press("Enter")
            page.locator("#vc-answers").wait_for(state="visible", timeout=TIMEOUT_MS)
            expect(page.get_by_label("Who moved or waited?")).to_be_focused()
            page.get_by_label("Who moved or waited?").fill(f"A cyclist and a parked car in clip {clip}")
            page.get_by_label("Lights and time").fill("red brake lights at 1 s")
            if clip == "E":
                page.locator("#vc-risk-unclear").check()
            page.get_by_role("button", name="Go to the pairs" if clip == "H" else "Next clip").click()
        expect(page.locator("#vc-pairing-heading")).to_be_focused()
        for i, pair in enumerate(PAIRS):
            for side, clip in enumerate(pair):
                page.locator(f"#vc-pair-{i}-{side}").select_option(clip)
        expect(page.locator(".vc-compare")).to_have_count(4)
        expect(page.locator(".vc-compare video")).to_have_count(8)
        for i, (_original, revised) in enumerate(PAIRS):
            page.locator(f"#vc-easier-{i}-{revised}").check()
            page.get_by_label("The first visual detail that helped").nth(i).fill("the brake lights")
        page.get_by_role("button", name="Check and submit").click()
        submit = page.get_by_role("button", name="Submit answers")
        expect(submit).to_be_enabled()
        checks["key unseen before submitting"] = not any(seen.endswith("key.json") for seen in requests)
        submit.click()
        expect(page.locator("#vc-done-heading")).to_be_focused()
        with page.expect_download() as download:
            page.get_by_role("button", name="Download answers (JSON)").click()
        data = json.loads(Path(download.value.path()).read_text(encoding="utf-8"))
        checks["export"] = (
            data["format"] == "jev-viewer-check/1"
            and [answer["clip"] for answer in data["clips"]] == list(CLIPS)
            and all(answer["watched"] and answer["playback"] in ("ended", "error") for answer in data["clips"])
            and data["clips"][4]["unclear"] == ["risk"]
            and [pair["easier"] for pair in data["pairs"]] == [revised for _, revised in PAIRS]
            and data["environment"]["detected"]["viewport"] == [viewport["width"], viewport["height"]]
            and data["environment"]["detected"]["reduced_motion"] == (motion == "reduce")
        )
        checks["download name"] = download.value.suggested_filename.startswith("viewer-check-")
        # Progress survives a reload, and the submitted response opens on its export.
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#vc-done")).to_be_visible(timeout=TIMEOUT_MS)
        page.get_by_role("button", name="Show the recorded events").click()
        expect(page.locator(".vc-score")).to_contain_text("You matched 4 of 4 pairs", timeout=TIMEOUT_MS)
        expect(page.locator(".vc-key-table tbody tr")).to_have_count(4)
        checks["key after submitting"] = assets + "key.json" in requests
        checks["clips from the page's own assets"] = all(f"{assets}{clip}.mp4" in requests for clip in CLIPS)
        if phone:
            checks["fits the phone"] = stage_width is not None and 0 < stage_width <= viewport["width"]
    else:
        expect(page.get_by_role("button", name="Start the first viewing")).to_be_enabled()
        page.get_by_role("button", name="Start the first viewing").click()
        expect(page.get_by_role("button", name="Play clip A")).to_be_enabled(timeout=TIMEOUT_MS)
        checks["clips from the page's own assets"] = assets + "A.mp4" in requests
        checks["key unseen"] = not any(seen.endswith("key.json") for seen in requests)
    return {
        "name": f"The viewer check works on {label}, with no page error, failed request or request elsewhere",
        "ok": all(checks.values()) and not errors and not outside and not failed,
        "detail": json.dumps({"checks": checks, "errors": errors, "outside": outside, "failed": failed}),
    }


def check_viewer_check(browser, url, full=True):
    """The page at `url` (the local /viewer-check, or the demo's viewer-check.html with full=False)."""
    results = []
    for label, viewport, phone, motion in VIEWPORTS if full else VIEWPORTS[:1]:
        context = browser.new_context(
            viewport=viewport, is_mobile=phone, has_touch=phone, reduced_motion=motion, accept_downloads=True
        )
        try:
            page = context.new_page()
            try:
                results.append(watch(page, url, label, viewport, phone, motion, full))
            except (AssertionError, PlaywrightError) as error:
                results.append({"name": f"The viewer check works on {label}", "ok": False, "detail": str(error)})
        finally:
            context.close()
    return results
