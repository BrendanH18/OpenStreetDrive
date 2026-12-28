"""Playwright checks for the viewer check page (/viewer-check, viewer-check.html in the demo).

scripts/test_browser_pages.py runs the whole viewing on desktop and on a 390 × 844 phone rotated to
844 × 390 with reduced motion and blocked storage against the local app (`--group pages`), and a load
of the built demo's page (`--group demo`).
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
LANDSCAPE = {"width": 844, "height": 390}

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


def check_playback_failures(page, url):
    """A failed attempt can be accepted or retried once. Only a completed viewing counts as played."""
    errors, requests = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append(request.url))
    page.goto(url, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    expect(page.locator("main")).to_have_attribute("aria-busy", "false", timeout=TIMEOUT_MS)
    page.locator("#vc-start").click()
    play = page.locator("#vc-play")
    video = page.locator("#vc-video")
    proceed = page.locator("#vc-continue")
    note = page.locator("#vc-video-note")
    assets = urljoin(url, "assets/viewer-check/")

    def reject(clip, error="NotSupportedError", *, action="Play"):
        expect(play).to_have_text(f"{action} clip {clip}")
        expect(play).to_be_enabled(timeout=TIMEOUT_MS)
        if error == "NotAllowedError":
            before = requests.count(f"{assets}{clip}.mp4")
            source = video.get_attribute("src")
            answer = page.evaluate("clip => window.__viewerCheck.state().clips[clip]", clip)
        video.evaluate(
            """(video, error) => {
              video.play = () => Promise.reject(new DOMException("Play rejected", error));
            }""",
            error,
        )
        play.click()
        expect(play).to_have_text(f"Retry clip {clip}")
        expect(play).to_be_visible()
        expect(proceed).to_be_visible()
        if error == "NotAllowedError":
            expect(note).to_contain_text("blocked playback")
            expect(play).to_be_enabled()
            assert source and source.startswith("blob:")
            expect(video).to_have_attribute("src", source)
            assert requests.count(f"{assets}{clip}.mp4") == before
            assert page.evaluate("clip => window.__viewerCheck.state().clips[clip]", clip) == answer

    def hide_while_playing():
        # A muted video may keep running in the background. Send only visibility events, never a pause.
        video.evaluate("""video => {
          delete video.play;
          video.addEventListener("timeupdate", function hideTab() {
            if (video.paused || video.currentTime < 0.1) return;
            video.removeEventListener("timeupdate", hideTab);
            Object.defineProperty(document, "hidden", { configurable: true, value: true });
            Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
            document.dispatchEvent(new Event("visibilitychange"));
            delete document.hidden;
            delete document.visibilityState;
            document.dispatchEvent(new Event("visibilitychange"));
          });
        }""")
        play.click()
        expect(video).to_be_hidden(timeout=TIMEOUT_MS)
        expect(video).to_have_js_property("paused", True)

    def delay_replacement():
        page.evaluate("""() => {
          const fetch = window.fetch;
          window.fetch = (...args) => {
            window.fetch = fetch;
            return new Promise(resolve => { window.releaseRetry = () => resolve(fetch(...args)); });
          };
        }""")

    # A viewer can still accept a blocked clip. Only continuing records the failure.
    reject("A", "NotAllowedError")
    proceed.click()
    page.locator("#vc-prev").click()
    expect(play).to_be_hidden()
    page.locator("#vc-next").click()
    # A first gesture denial leaves both the original attempt and one fresh copy for a decode failure.
    reject("B", "NotAllowedError")
    reject("B", action="Retry")
    play.click()
    expect(proceed).to_be_focused()
    expect(play).to_be_hidden()
    assert requests.count(assets + "A.mp4") == 1 and requests.count(assets + "B.mp4") == 2
    page.reload(wait_until="domcontentloaded")
    expect(proceed).to_be_visible()
    expect(play).to_be_hidden()
    proceed.click()

    # Continue while the new source is pending. Its late arrival must not start playback on the next clip.
    delay_replacement()
    reject("C")
    expect(play).to_be_disabled()
    expect(note).to_contain_text("Loading a fresh copy")
    proceed.click()
    expect(play).to_have_text("Play clip D")
    expect(play).to_be_enabled(timeout=TIMEOUT_MS)
    source = video.get_attribute("src")
    with page.expect_response(assets + "C.mp4") as response:
        page.evaluate("window.releaseRetry()")
    response.value.finished()
    expect(video).to_have_attribute("src", source)
    expect(video).to_have_js_property("paused", True)

    # A partial view followed by a refresh while downloading the replacement still has one retry.
    delay_replacement()
    video.evaluate("""video => {
      delete video.play;
      video.addEventListener("timeupdate", function failPartway() {
        if (video.currentTime < 0.1) return;
        video.removeEventListener("timeupdate", failPartway);
        video.dispatchEvent(new Event("error"));
      });
    }""")
    play.click()
    expect(play).to_have_text("Retry clip D")
    expect(play).to_be_disabled()
    page.locator("#vc-who").fill("A first impression")
    page.reload(wait_until="domcontentloaded")
    expect(play).to_have_text("Retry clip D")
    expect(play).to_be_enabled(timeout=TIMEOUT_MS)
    # Model a browser that requires play() inside the user's tap, before it returns to the event loop.
    video.evaluate("""video => {
      let tapping = false;
      document.addEventListener("click", e => { tapping = e.isTrusted && e.target.id === "vc-play"; }, true);
      document.addEventListener("click", () => { tapping = false; });
      video.play = () => tapping && navigator.userActivation.isActive
        ? HTMLMediaElement.prototype.play.call(video)
        : Promise.reject(new DOMException("No gesture", "NotAllowedError"));
    }""")
    play.click()
    expect(note).to_contain_text("You have watched clip D", timeout=TIMEOUT_MS)
    expect(page.locator("#vc-who")).to_have_value("A first impression")
    expect(play).to_be_hidden()
    page.locator("#vc-next").click()

    # Repeated gesture denials before any frames still allow a clean viewing.
    reject("E", "NotAllowedError")
    reject("E", "NotAllowedError", action="Retry")
    video.evaluate("video => delete video.play")
    play.click()
    expect(note).to_contain_text("You have watched clip E", timeout=TIMEOUT_MS)
    expect(play).to_be_hidden()
    page.locator("#vc-next").click()

    # Reload during ordinary playback, without firing a pause or error in the test.
    video.evaluate("""video => {
      video.addEventListener("timeupdate", () => { if (video.currentTime > 0.1) location.reload(); });
    }""")
    with page.expect_event("domcontentloaded", timeout=TIMEOUT_MS):
        play.click()
    expect(play).to_have_text("Resume clip F")
    play.click()
    expect(note).to_contain_text("You have watched clip F", timeout=TIMEOUT_MS)
    page.reload(wait_until="domcontentloaded")
    expect(note).to_contain_text("You have watched clip F")
    expect(play).to_be_hidden()
    page.locator("#vc-next").click()

    # An unavailable replacement must leave Continue usable without starting a fetch loop.
    page.evaluate("""() => {
      const fetch = window.fetch;
      window.fetch = () => {
        window.fetch = fetch;
        return Promise.reject(new TypeError("Offline"));
      };
    }""")
    reject("G")
    expect(note).to_contain_text("Could not download clip G again")
    expect(play).to_be_disabled()
    proceed.click()
    expect(play).to_have_text("Play clip H")
    expect(play).to_be_enabled(timeout=TIMEOUT_MS)
    before = requests.count(assets + "H.mp4")
    hide_while_playing()
    expect(play).to_have_text("Resume clip H")
    expect(proceed).to_be_hidden()
    expect(page.locator("#vc-next")).to_be_disabled()
    expect(page.locator("#vc-answers")).to_be_hidden()
    partial = page.evaluate("window.__viewerCheck.state().clips.H")
    assert partial["interrupted"] and not partial["watched"] and not partial["playback"], partial
    assert requests.count(assets + "H.mp4") == before

    # The retry survives a denied tap. Once it starts, hiding the tab cannot grant another attempt.
    reject("H", action="Resume")
    reject("H", "NotAllowedError", action="Retry")
    hide_while_playing()
    expect(proceed).to_be_visible()
    expect(play).to_be_hidden()
    assert requests.count(assets + "H.mp4") == before + 1
    expected = [("error", False)] * 3 + [
        ("ended", True),
        ("ended", False),
        ("ended", True),
        ("error", False),
        ("error", True),
    ]
    clips = page.evaluate("window.__viewerCheck.exportAnswers().clips")
    assert all(answer["watched"] for answer in clips), clips
    assert [(answer["playback"], answer["interrupted"]) for answer in clips] == expected, clips
    assert not errors, errors


def check_legacy_matches(page):
    """Older versions allowed corrections to the matches even after playing the comparisons."""
    saved = page.evaluate("""() => {
      const complete = localStorage.getItem("jev-viewer-check");
      const earlier = JSON.parse(complete);
      earlier.submitted_at = null;
      earlier.step = "pairing";
      delete earlier.protocol;
      earlier.pairs[1].clips[1] = earlier.pairs[0].clips[1];
      localStorage.setItem("jev-viewer-check", JSON.stringify(earlier));
      return complete;
    }""")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#vc-pairing")).to_be_visible()
    expect(page.locator("#vc-earlier")).to_be_visible()
    expect(page.locator("#vc-back-to-clips")).to_be_hidden()
    expect(page.locator("#vc-lock")).to_be_disabled()
    page.locator("#vc-pair-1-1").select_option(PAIRS[1][1])
    page.locator("#vc-lock").click()
    expect(page.locator("#vc-replays")).to_be_visible()
    expect(page.locator("#vc-easier-0-H")).to_be_checked()
    # Even with no recorded preference, the old version opened replays as soon as the last pair was chosen.
    page.evaluate("""() => {
      const saved = JSON.parse(localStorage.getItem("jev-viewer-check"));
      saved.step = "pairing";
      delete saved.protocol;
      for (const pair of saved.pairs) pair.easier = pair.detail = "";
      localStorage.setItem("jev-viewer-check", JSON.stringify(saved));
    }""")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#vc-replays")).to_be_visible()
    assert page.evaluate("window.__viewerCheck.exportAnswers().protocol") == 1
    page.evaluate('raw => localStorage.setItem("jev-viewer-check", raw)', saved)
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#vc-done")).to_be_visible()
    expect(page.locator("#vc-earlier")).to_be_hidden()


def check_saved_scores(page):
    """Two failures can affect one recorded moment. One failure in each leaves nothing to score."""
    for failed, expected in (
        ("CH", "You matched 3 of 3 pairs. 2 clips could not play"),
        ("CGFB", "No pairs could be scored. 4 clips could not play"),
        (None, None),
    ):
        page.evaluate(
            """failed => {
              const saved = JSON.parse(localStorage.getItem("jev-viewer-check"));
              if (failed === null) saved.response_id = "";
              else for (const [clip, answer] of Object.entries(saved.clips))
                answer.playback = failed.includes(clip) ? "error" : "ended";
              localStorage.setItem("jev-viewer-check", JSON.stringify(saved));
            }""",
            failed,
        )
        page.reload(wait_until="domcontentloaded")
        page.get_by_role("button", name="Show the recorded events").click()
        if expected:
            expect(page.locator(".vc-score")).to_contain_text(expected, timeout=TIMEOUT_MS)
        else:
            expect(page.locator("#vc-key [role=alert]")).to_be_visible(timeout=TIMEOUT_MS)
            expect(page.locator(".vc-score, .vc-key-table")).to_have_count(0)


def match_and_compare(page, playback, phone):
    """Correct first impressions before the lock, then edit only preferences after the replays."""
    expect(page.locator("#vc-pairing-heading")).to_be_focused()
    lock = page.get_by_role("button", name="Lock answers and open replays")
    expect(lock).to_be_disabled()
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
    expect(lock).to_be_enabled()
    expect(page.locator(".vc-compare video")).to_have_count(0)
    # Completing the matches does not lock them. A repeated clip still blocks the replays.
    page.locator("#vc-pair-0-1").select_option("A")
    expect(lock).to_be_disabled()
    page.locator("#vc-pair-0-1").select_option("H")
    back = page.get_by_role("button", name="Back to the clips")
    back.click()
    expect(page.locator("#vc-play")).to_be_hidden()
    page.get_by_label("Who moved or waited?").fill("A cyclist and a parked car in clip H")
    page.locator("#vc-who-unclear").uncheck()
    page.get_by_role("button", name="Go to the pairs").click()
    expect(page.locator("#vc-pair-0-1")).to_have_value("H")
    expect(page.locator(".vc-compare video")).to_have_count(0)
    if not phone:
        # Restoring a complete set of matches before the lock still allows corrections, even in a second tab.
        other = page.context.new_page()
        other.goto(page.url, wait_until="domcontentloaded")
        other.get_by_role("button", name="Back to the clips").click()
        expect(other.locator("#vc-who")).to_have_value("A cyclist and a parked car in clip H")
    lock.click()
    expect(page.locator("#vc-replays-heading")).to_be_focused()
    expect(page.locator(".vc-compare")).to_have_count(4)
    expect(page.locator(".vc-compare video[controls]")).to_have_count(8)
    if playback == "ended":
        page.get_by_role("button", name="Play both from the start").first.click()
        expect(page.locator(".vc-compare video").first).to_have_js_property("paused", False)
    expect(back).to_be_hidden()
    expect(page.locator("#vc-pairs select, #vc-answers textarea, #vc-answers input")).to_have_count(0)
    if not phone:
        expect(other.locator("#vc-replays")).to_be_visible()
        expect(other.locator("#vc-answers textarea")).to_have_count(0)
        other.close()
        # Refresh before any preference has been chosen. The replays alone must lock the first pass.
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("#vc-replays")).to_be_visible(timeout=TIMEOUT_MS)
        expect(back).to_be_hidden()
        expect(page.locator("#vc-pairs select")).to_have_count(0)
    page.locator("#vc-easier-0-neither").check()
    page.locator("#vc-detail-0").fill("An early detail")
    page.locator("#vc-notes").fill("A note")
    review = page.get_by_role("button", name="Check and submit")
    review.click()
    expect(page.get_by_role("button", name="Submit answers")).to_be_disabled()
    page.get_by_role("button", name="Back to the pairs").click()
    expect(back).to_be_hidden()
    expect(page.locator("#vc-pairs select")).to_have_count(0)
    expect(page.locator("#vc-easier-0-neither")).to_be_checked()
    expect(page.locator("#vc-detail-0")).to_have_value("An early detail")
    expect(page.locator("#vc-notes")).to_have_value("A note")
    details = [f"The brake lights in clip {choice}" for _, choice in PAIRS]
    for i, (_, choice) in enumerate(PAIRS):
        page.locator(f"#vc-easier-{i}-{choice}").check()
        page.get_by_label("The first visual detail that helped").nth(i).fill(details[i])
    page.locator("#vc-notes").fill("A revised note")
    review.click()
    return details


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
        if phone:
            page.add_init_script("""Object.defineProperty(window, "localStorage", {
                get() { throw new DOMException("Storage blocked", "SecurityError"); }
            });
            Object.defineProperty(navigator, "clipboard", {value: undefined});""")
    page.goto(url, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    expect(page.locator("main")).to_have_attribute("aria-busy", "false", timeout=TIMEOUT_MS)
    checks = {
        "prefilled": all(page.locator(f"#vc-{field}").input_value() for field in ("device", "browser", "screen")),
        "motion note": page.locator("#vc-motion").is_visible() == (motion == "reduce"),
    }
    about = page.get_by_role("link", name="About this check")
    expect(about).to_have_attribute("href", "#vc-about")
    about.click()
    expect(page.locator("#vc-about")).to_be_focused()
    expect(page.locator("#vc-reveal")).to_be_hidden()
    if full:
        checks["storage warning"] = page.locator("#vc-storage").is_visible() == phone
        answers = []
        if not phone:
            # The other tab starts on the introduction too. Let it follow the first Start,
            # then hold back storage events as if its main thread had been suspended.
            other = page.context.new_page()
            other.add_init_script("""window.addEventListener("storage", event => {
              if (window.holdProgress) event.stopImmediatePropagation();
            });""")
            other.goto(url, wait_until="domcontentloaded")
            expect(other.locator("#vc-start")).to_be_visible()
        page.get_by_role("button", name="Start the first viewing").click()
        if not phone:
            expect(other.locator("#vc-play")).to_be_enabled(timeout=TIMEOUT_MS)
            other.evaluate("window.holdProgress = true")
        for index, clip in enumerate(CLIPS):
            expect(page.locator("#vc-clip-heading")).to_have_text(f"Clip {clip}")
            expect(page.locator("#vc-clip-heading")).to_be_focused()
            play = page.get_by_role("button", name=f"Play clip {clip}")
            expect(play).to_be_enabled(timeout=TIMEOUT_MS)
            if phone and index == 1:
                # The next clip starts in landscape, even if this browser has no decoder.
                expect(page.locator(".vc-stage")).to_be_in_viewport(ratio=1)
            if index == 0:
                expect(page.locator(".vc-stage")).to_be_in_viewport(ratio=1)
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
            if phone and index == 0:
                page.set_viewport_size(LANDSCAPE)
            if phone and index < 2 and playback == "ended":
                expect(page.locator("#vc-video")).to_be_in_viewport(ratio=1)
                expect(page.locator(".vc-stage")).to_be_in_viewport(ratio=1)
            page.locator("#vc-answers").wait_for(state="visible", timeout=TIMEOUT_MS)
            if phone and index == 1:
                page.set_viewport_size(viewport)
            if playback == "error":
                note = page.locator("#vc-video-note")
                expect(note).to_be_visible()
                expect(note).to_contain_text(f"Clip {clip} could not play in this browser.")
                expect(page.locator("#vc-continue")).to_be_focused()
            else:
                expect(page.get_by_label("Who moved or waited?")).to_be_focused()
            who = f"A cyclist and a parked car in clip {clip}"
            risk = "" if clip == "E" else f"The parked car door in clip {clip}"
            lights = f"Red brake lights in clip {clip} at 1 s"
            answers.append((who, risk, lights))
            page.get_by_label("Who moved or waited?").fill(who if clip != "H" else "A first draft")
            page.get_by_label("Where was the risk?").fill(risk)
            if not phone and index == 0:
                # An older page must see that A is finished before it can play or change it.
                other.locator("#vc-play").click()
                expect(other.locator("#vc-play")).to_be_hidden()
                expect(other.locator("#vc-who")).to_have_value(who)
            page.get_by_label("Lights and time").fill(lights)
            if not phone and index == 0:
                other.locator("#vc-who").fill("Stale answer")
                expect(other.locator("#vc-lights")).to_have_value(lights)
                expect(other.locator("#vc-who")).to_have_value(who)
                other.close()
            if clip == "E":
                page.locator("#vc-risk-unclear").check()
            if clip == "H":
                page.locator("#vc-who-unclear").check()
            page.get_by_role("button", name="Go to the pairs" if clip == "H" else "Next clip").click()
        details = match_and_compare(page, playback, phone)
        submit = page.get_by_role("button", name="Submit answers")
        expect(submit).to_be_enabled()
        checks["key unseen before submitting"] = not any(
            seen.endswith(("key.json", "viewer-check-score.js")) for seen in requests
        )
        submit.click()
        expect(page.locator("#vc-done-heading")).to_be_focused()
        data = download_answers(page)
        checks["clip answers"] = [(a["who"], a["risk"], a["lights"]) for a in data["clips"]] == answers
        checks["pair details"] = [pair["detail"] for pair in data["pairs"]] == details
        checks["locked matches"] = [tuple(pair["clips"]) for pair in data["pairs"]] == PAIRS
        checks["edited notes"] = data["notes"] == "A revised note"
        checks["playback"] = all(answer["watched"] and answer["playback"] == playback for answer in data["clips"])
        checks["interruptions"] = [answer["clip"] for answer in data["clips"] if answer["interrupted"]] == (
            ["A"] if playback == "ended" else []
        )
        checks["export"] = (
            data["format"] == "jev-viewer-check/1"
            and data["protocol"] == 2
            and [answer["clip"] for answer in data["clips"]] == list(CLIPS)
            and data["clips"][4]["unclear"] == ["risk"]
            and data["clips"][7]["unclear"] == []
            and [pair["easier"] for pair in data["pairs"]] == [choice for _, choice in PAIRS]
            and data["environment"]["detected"]["plays_h264"] == (playback == "ended")
            and data["environment"]["detected"]["viewport"] == [viewport["width"], viewport["height"]]
            and data["environment"]["detected"]["reduced_motion"] == (motion == "reduce")
        )
        if phone:
            page.get_by_role("button", name="Copy answers").click()
            expect(page.locator("#vc-copy-text")).to_be_visible()
            assert json.loads(page.locator("#vc-copy-text").input_value()) == data
        else:
            # Progress survives a reload, and the submitted response opens on its export.
            page.reload(wait_until="domcontentloaded")
            expect(page.locator("#vc-done")).to_be_visible(timeout=TIMEOUT_MS)
            restored = download_answers(page)
            assert all(restored[field] == data[field] for field in ("response_id", "clips", "pairs", "notes"))
        page.get_by_role("button", name="Show the recorded events").click()
        score = (
            "You matched 4 of 4 pairs" if playback == "ended" else "No pairs could be scored. 8 clips could not play"
        )
        expect(page.locator(".vc-score")).to_contain_text(score, timeout=TIMEOUT_MS)
        expect(page.locator(".vc-key-table tbody tr")).to_have_count(4)
        checks["key after submitting"] = assets + "key.json" in requests
        checks["one fetch per clip per viewing page"] = all(
            requests.count(f"{assets}{clip}.mp4") == (1 if phone else 2) for clip in CLIPS
        )
        if not phone:
            check_legacy_matches(page)
            check_saved_scores(page)
        page.get_by_role("button", name="Start a new response").click()
        page.get_by_role("button", name="Press again to clear these answers").click()
        expect(page.get_by_role("button", name="Start the first viewing")).to_be_visible()
        expect(page.locator(".vc-compare, .vc-key-table")).to_have_count(0)
        if playback == "ended":
            check_playback_failures(page.context.new_page(), url)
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
