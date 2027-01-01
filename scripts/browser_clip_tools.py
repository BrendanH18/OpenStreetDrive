"""Exercise Replay Studio's editing tools independently of the street renderer."""


def _check_layout(page, studio):
    # A tab can scroll vertically. Its controls must still fit across the panel and take a click.
    viewport = page.viewport_size
    scale = page.evaluate("""() => {
      const {classList, style} = document.body;
      return [classList.contains('ui-scaled'), style.getPropertyValue('--ui-scale')];
    }""")
    set_scale = """([scaled, value]) => {
      document.body.classList.toggle('ui-scaled', scaled);
      document.body.style.setProperty('--ui-scale', value);
    }"""
    try:
        for w, h, factor in [(320, 568, 2), (568, 320, 1.5)]:
            page.set_viewport_size({"width": w, "height": h})
            page.evaluate(set_scale, [True, factor])
            for tab, control in [("Shots", "Auto cut"), ("Drafts", "Restore draft 2"), ("Frame", "Rule of thirds")]:
                studio.get_by_role("tab", name=tab).click()
                overflow = studio.evaluate("""s => {
                  const boxes = s.querySelectorAll(
                    '.studio-top, .studio-deck, .studio-tools, .studio-tabs, [role=tabpanel]:not([hidden])');
                  return [s, ...boxes].filter(el => !el.clientHeight || el.scrollWidth > el.clientWidth + 1)
                    .map(el => el.id || el.className);
                }""")
                assert not overflow, (w, h, tab, overflow)
                if tab == "Frame":
                    studio.get_by_role("radio", name=control).click()
                else:
                    studio.get_by_role("button", name=control).click(trial=True)
            # Guides follow the centred, letterboxed picture even when the inspector changes sides.
            assert studio.evaluate("""s => {
              const canvas = s.querySelector('.studio-preview'), box = canvas.getBoundingClientRect();
              const guide = s.querySelector('.studio-guide-frame').getBoundingClientRect();
              const k = Math.min(box.width / canvas.width, box.height / canvas.height);
              return k > 0 && Math.abs(guide.width - k * canvas.width) < 1 &&
                Math.abs(guide.height - k * canvas.height) < 1 &&
                Math.abs(guide.x + guide.width / 2 - box.x - box.width / 2) < 1 &&
                Math.abs(guide.y + guide.height / 2 - box.y - box.height / 2) < 1;
            }"""), (w, h)
    finally:
        page.evaluate(set_scale, scale)
        page.set_viewport_size(viewport)


def check_clip_tools(page):
    """Recut a marked moment, then recover both versions on the same recording."""
    handle = page.evaluate_handle("""async () => {
      const {ClipEditor} = await import(new URL("./js/ui/clip-editor.js", location.href));
      const trace = Array.from({length: 31}, (_, i) => ({t: 10 + i, speed: i / 2}));
      const moments = [{t: 15, kind: "stop", label: "Stop"}, {t: 31, kind: "turn", label: "Turn"}];
      const recorder = {recordingId: 1};
      const options = {trace, moments, recorder, zero: 10, time: 30, place: "Kitsilano"};
      return {
        editor: new ClipEditor(options),
        reopen(newRecording = false) {
          this.editor.destroy();
          if (newRecording) recorder.recordingId++;
          this.editor = new ClipEditor(options);
        },
      };
    }""")
    studio = page.get_by_role("dialog", name="Replay Studio")

    def button(name):
        return studio.get_by_role("button", name=name, exact=True)

    def snapshot():
        return handle.evaluate("s => s.editor.snapshot()")

    try:
        studio.locator(".studio-moments summary").click()
        jump = button("Jump to Stop at 0:05.00")
        jump.click()
        assert snapshot()["time"] == 15 and button("Undo edit").is_disabled()
        button("Make clip around Stop at 0:05.00").click()
        clip = snapshot()["edit"]
        assert (clip["from"], clip["to"]) == (11, 19)
        button("Next frame").click()
        assert abs(snapshot()["time"] - 15 - 1 / 24) < 1e-8
        page.keyboard.press(",")
        assert snapshot()["time"] == 15 and jump.get_attribute("aria-current") == "time"
        page.keyboard.press("]")
        assert snapshot()["time"] == 31 and button("Next moment").is_disabled()
        button("Previous moment").click()
        assert snapshot()["time"] == 15

        drafts = studio.get_by_role("tab", name="Drafts")
        drafts.click()
        button("Save draft").click()
        shots = studio.get_by_role("tab", name="Shots")
        shots.click()
        style = studio.get_by_role("combobox", name="Auto cut style")
        style.select_option("review")
        button("Auto cut").click()
        studio.locator(".studio-shot").nth(1).click()
        frame = studio.get_by_role("tab", name="Frame")
        frame.click()
        studio.get_by_label("Caption", exact=True).fill("Drive")
        studio.get_by_role("checkbox", name="Change caption for shot 2").check()
        caption = studio.get_by_label("Shot caption", exact=True)
        assert caption.input_value() == "Drive"
        caption.fill("Turn")
        caption.press(".")  # Punctuation in a caption must not step the timeline.
        review = snapshot()
        assert [shot["camera"] for shot in review["edit"]["shots"]] == ["hood", "aerial", "curb"]
        assert review["edit"]["shots"][1]["caption"] == "Turn."

        shots.click()
        cameras = studio.get_by_role("radiogroup", name="Shot camera")
        assert cameras.get_by_role("radio").count() == 13
        driver = cameras.get_by_role("radio", name="Driver", exact=True)
        driver.click()
        review = snapshot()
        assert driver.is_checked()
        assert [shot["camera"] for shot in review["edit"]["shots"]] == ["hood", "driver", "curb"]
        style.select_option("cinematic")
        button("Auto cut").click()
        cinematic = snapshot()
        assert [shot["camera"] for shot in cinematic["edit"]["shots"]] == ["dolly", "profile", "reveal"]
        assert cinematic["edit"]["caption"] == "Drive"
        assert all("caption" not in shot for shot in cinematic["edit"]["shots"])
        button("Undo edit").click()
        frame.click()
        assert snapshot() == review and caption.input_value() == "Turn."

        # Removing a slot leaves the other number intact. Guides must leave redo intact too.
        drafts.click()
        button("Save draft").click()
        button("Remove draft 1").click()
        assert button("Restore draft 1").count() == 0
        _check_layout(page, studio)
        field = studio.get_by_label("Caption", exact=True)
        field.fill("Changed")
        field.fill("Drive")
        assert snapshot() == review and button("Redo edit").is_enabled()
        button("Redo edit").click()
        handle.evaluate("s => s.reopen()")
        drafts.click()
        button("Restore last edit").click()
        assert snapshot() == cinematic
        button("Restore draft 2").click()
        assert snapshot() == review
        button("Undo edit").click()
        assert snapshot() == cinematic
        button("Remove last edit").click()
        handle.evaluate("s => s.reopen()")
        drafts.click()
        assert button("Restore last edit").count() == 0 and button("Restore draft 2").count() == 1
        handle.evaluate("s => s.reopen(true)")
        drafts.click()
        assert studio.locator(".clip-draft").count() == 0

        # A touch seek can leave the same input focused. Editing the next shot must
        # preserve the previous one, and Undo must affect only the latest caption.
        shots.click()
        button("Auto cut").click()
        studio.locator(".studio-shot").nth(0).click()
        frame.click()
        field.fill("Drive")
        studio.get_by_role("checkbox", name="Change caption for shot 1").check()
        studio.locator(".studio-shot").nth(1).click()
        studio.get_by_role("checkbox", name="Change caption for shot 2").check()
        caption.fill("Middle")
        handle.evaluate("s => s.editor.seek(s.editor.edit.from)")
        assert caption.evaluate("el => el === document.activeElement")
        caption.fill("Opening")
        assert [s.get("caption") for s in snapshot()["edit"]["shots"]] == ["Opening", "Middle", None]
        button("Undo edit").click()
        assert [s.get("caption") for s in snapshot()["edit"]["shots"]] == ["Drive", "Middle", None]
    finally:
        handle.evaluate("s => s.editor.destroy()")
        handle.dispose()
