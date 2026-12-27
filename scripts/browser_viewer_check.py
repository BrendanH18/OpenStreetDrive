"""Playwright checks for the viewer check page (/viewer-check, viewer-check.html in the demo).

scripts/test_browser_pages.py runs the whole viewing on desktop and on a 390 × 844 phone with reduced
motion against the local app (`--group pages`), and a load of the built demo's page (`--group demo`).
Both run under the page's own Content-Security-Policy, so a clip the policy refused would show up as a
console error. The first clip probes the browser's H.264 decoder before Play. Only browsers without
that codec may take the fallback path.
"""

import json
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect

from browser_driving_view import click_download

TIMEOUT_MS = 60_000
CLIPS = "ABCDEFGH"
PAIRS = [("C", "H"), ("G", "A"), ("F", "D"), ("B", "E")]
VIEWPORTS = (
    ("desktop", {"width": 1440, "height": 900}, False, "no-preference"),
    ("phone", {"width": 390, "height": 844}, True, "reduce"),
)

# Observe native media events without relaxing the page's Content-Security-Policy.
FIRST_CLIP = """document.addEventListener("DOMContentLoaded", () => {
  const video = document.querySelector("#vc-video");
  video.addEventListener("loadeddata", () => { video.dataset.decoder = "ready"; }, {once: true});
  video.addEventListener("error", () => {
    const unsupported = video.error.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED &&
      !video.canPlayType('video/mp4; codecs="avc1.640016"');
    video.dataset.decoder = unsupported ? "unsupported" : video.error.message;
  }, {once: true});
  video.addEventListener("playing", () => {
    video.pause();
    video.currentTime = video.duration - 0.04;
  }, {once: true});
});"""


def download_answers(page):
    download = click_download(page.get_by_role("button", name="Download answers (JSON)"))
    assert download.suggested_filename.startswith("viewer-check-")
    return json.loads(download.path().read_text(encoding="utf-8"))


def watch(page, url, label, viewport, phone, motion, full):
    origin = urlsplit(url)[:2]
    assets = urljoin(url, "assets/viewer-check/")
    errors, failed, requests = [], [], []

    def track(request):
        # Changing clips can cancel a blob read. A failed clip fetch can silently fall back to a media URL.
        if request.url.startswith(("data:", "blob:")):
            return
        if request.failure:
            failed.append(f"{request.url} ({request.failure})")
        else:
            requests.append(request.url)

    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.on("request", track)
    page.on("requestfailed", track)
    page.on("response", lambda response: failed.append(response.url) if response.status >= 400 else None)
    if full:
        page.add_init_script(FIRST_CLIP)
    page.goto(url, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    expect(page.locator("main")).to_have_attribute("aria-busy", "false", timeout=TIMEOUT_MS)
    checks = {
        "prefilled": all(page.locator(f"#vc-{field}").input_value() for field in ("device", "browser", "screen")),
        "motion note": page.locator("#vc-motion").is_visible() == (motion == "reduce"),
    }
    stage_width = None
    if full:
        answers = []
        page.get_by_role("button", name="Start the first viewing").click()
        for index, clip in enumerate(CLIPS):
            expect(page.locator("#vc-clip-heading")).to_have_text(f"Clip {clip}")
            expect(page.locator("#vc-clip-heading")).to_be_focused()
            play = page.get_by_role("button", name=f"Play clip {clip}")
            expect(play).to_be_enabled(timeout=TIMEOUT_MS)
            if index == 0:
                stage_width = page.locator(".vc-stage").bounding_box()["width"]
                video = page.locator("#vc-video[data-decoder]")
                video.wait_for(state="attached", timeout=TIMEOUT_MS)
                decoder = video.get_attribute("data-decoder")
                assert decoder in ("ready", "unsupported"), decoder
                playback = "ended" if decoder == "ready" else "error"
                if playback == "ended":
                    # A real pause just short of the end must still offer another attempt.
                    play.click()
                    play = page.get_by_role("button", name="Resume clip A")
                    expect(play).to_be_enabled()
            # (by keyboard: the Play button is reached and pressed without a pointer)
            play.focus()
            page.keyboard.press("Enter")
            page.locator("#vc-answers").wait_for(state="visible", timeout=TIMEOUT_MS)
            if playback == "error":
                note = page.locator("#vc-video-note")
                expect(note).to_be_visible()
                expect(note).to_contain_text(f"Clip {clip} could not play in this browser.")
            expect(page.get_by_label("Who moved or waited?")).to_be_focused()
            who = f"A cyclist and a parked car in clip {clip}"
            risk = "" if clip == "E" else f"The parked car door in clip {clip}"
            lights = f"Red brake lights in clip {clip} at 1 s"
            answers.append((who, risk, lights))
            page.get_by_label("Who moved or waited?").fill(who)
            page.get_by_label("Where was the risk?").fill(risk)
            page.get_by_label("Lights and time").fill(lights)
            if clip == "E":
                page.locator("#vc-risk-unclear").check()
            page.get_by_role("button", name="Go to the pairs" if clip == "H" else "Next clip").click()
        expect(page.locator("#vc-pairing-heading")).to_be_focused()
        arrow = """el => {
          const style = getComputedStyle(el);
          return style.backgroundImage.split('linear-gradient(').length === 3 && parseFloat(style.paddingInlineEnd) >= 20;
        }"""
        for i, pair in enumerate(PAIRS):
            for side, clip in enumerate(pair):
                select = page.locator(f"#vc-pair-{i}-{side}")
                if i == 0:
                    assert select.evaluate(arrow), side
                    if not phone:
                        select.hover()
                        assert select.evaluate(arrow), side
                select.select_option(clip)
        expect(page.locator(".vc-compare")).to_have_count(4)
        expect(page.locator(".vc-compare video")).to_have_count(8)
        details = [f"The brake lights in clip {choice}" for _, choice in PAIRS]
        for i, (_, choice) in enumerate(PAIRS):
            page.locator(f"#vc-easier-{i}-{choice}").check()
            page.get_by_label("The first visual detail that helped").nth(i).fill(details[i])
        page.get_by_role("button", name="Check and submit").click()
        submit = page.get_by_role("button", name="Submit answers")
        expect(submit).to_be_enabled()
        checks["key unseen before submitting"] = not any(seen.endswith("key.json") for seen in requests)
        submit.click()
        expect(page.locator("#vc-done-heading")).to_be_focused()
        data = download_answers(page)
        checks["clip answers"] = [(a["who"], a["risk"], a["lights"]) for a in data["clips"]] == answers
        checks["pair details"] = [pair["detail"] for pair in data["pairs"]] == details
        checks["playback"] = all(answer["watched"] and answer["playback"] == playback for answer in data["clips"])
        checks["export"] = (
            data["format"] == "jev-viewer-check/1"
            and [answer["clip"] for answer in data["clips"]] == list(CLIPS)
            and data["clips"][4]["unclear"] == ["risk"]
            and [pair["easier"] for pair in data["pairs"]] == [choice for _, choice in PAIRS]
            and data["environment"]["detected"]["plays_h264"] == (playback == "ended")
            and data["environment"]["detected"]["viewport"] == [viewport["width"], viewport["height"]]
            and data["environment"]["detected"]["reduced_motion"] == (motion == "reduce")
        )
        # Progress survives a reload, and the submitted response opens on its export.
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#vc-done")).to_be_visible(timeout=TIMEOUT_MS)
        page.get_by_role("button", name="Show the recorded events").click()
        expect(page.locator(".vc-score")).to_contain_text("You matched 4 of 4 pairs", timeout=TIMEOUT_MS)
        expect(page.locator(".vc-key-table tbody tr")).to_have_count(4)
        checks["key after submitting"] = assets + "key.json" in requests
        checks["one fetch per clip"] = all(requests.count(f"{assets}{clip}.mp4") == 1 for clip in CLIPS)
        if phone:
            checks["fits the phone"] = stage_width is not None and 0 < stage_width <= viewport["width"]
    else:
        expect(page.get_by_role("button", name="Start the first viewing")).to_be_enabled()
        page.get_by_role("button", name="Start the first viewing").click()
        expect(page.get_by_role("button", name="Play clip A")).to_be_enabled(timeout=TIMEOUT_MS)
        checks["clips from the page's own assets"] = assets + "A.mp4" in requests
        checks["key unseen"] = not any(seen.endswith("key.json") for seen in requests)
    outside = [seen for seen in requests if urlsplit(seen)[:2] != origin]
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
