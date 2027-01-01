// The clip supplies the usual caption. A shot can replace it, including with silence.
import { actionButton, h } from "../common.js";
import { CAPTION_MAX, fitCaptionInput } from "./caption-text.js";
import { setShotCaption, shotAt } from "./clip-edit.js";
import { clipSubtitles } from "./clip-subtitles.js";
import { downloadBlob } from "./export.js";

function captionField(editor, perShot) {
  function input({ target, isComposing }) {
    if (isComposing) return;
    const { edit, time } = editor;
    const index = perShot ? shotAt(edit, time).index : null;
    const before = perShot ? edit.shots[index].caption : edit.caption;
    if (before === undefined) return;
    fitCaptionInput(target, before);
    if (before === target.value) return;
    // Build the whole typing session from its first value. Erasing what was typed
    // then reinstates the original snapshot and its redo history, just like a drag.
    const start = editor.group?.key === target ? editor.past.at(-1) : null;
    if (start && perShot && shotAt(start.edit, start.time).index !== index) editor.group = null;
    const source = start && editor.group ? start.edit : edit;
    const next = perShot
      ? setShotCaption(source, time, target.value)
      : target.value === source.caption
        ? source
        : { ...source, caption: target.value };
    editor.change(next, time, target);
  }
  return h("input", {
    type: "text",
    autocomplete: "off",
    "aria-description": `Up to ${CAPTION_MAX} characters`,
    placeholder: perShot ? "Leave blank to hide the caption" : "Add a caption",
    oninput: input,
    onfocus: () => editor.seek(editor.time),
    oncompositionstart: () => editor.seek(editor.time),
    oncompositionend: input,
    onblur: () => {
      editor.group = null;
    },
  });
}

export function clipCaptions(editor) {
  const caption = captionField(editor, false);
  const override = captionField(editor, true);
  const name = h("span");
  const check = h("input", {
    type: "checkbox",
    onfocus: () => editor.seek(editor.time),
    onchange() {
      const { edit, time } = editor;
      editor.change(setShotCaption(edit, time, check.checked ? edit.caption : undefined));
      if (check.checked) override.select();
    },
  });
  const field = h("label", { class: "field" }, "Shot caption", override);
  const custom = h("label", { class: "studio-override" }, check, name);
  const download = actionButton(
    "Download captions (.vtt)",
    () => {
      const text = clipSubtitles(editor.edit);
      if (!text) return;
      const start = Math.round((editor.edit.from - editor.zero) * 1000);
      downloadBlob(`OpenStreetDrive-${start}.vtt`, new Blob([text], { type: "text/vtt;charset=utf-8" }));
    },
    "button",
  );
  function refresh(index, outside) {
    const { edit } = editor;
    const shot = edit.shots[index];
    if (caption.value !== edit.caption) caption.value = edit.caption;
    if (override.value !== (shot.caption ?? "")) override.value = shot.caption ?? "";
    check.checked = shot.caption !== undefined;
    custom.hidden = outside;
    field.hidden = outside || !check.checked;
    name.textContent = `Change caption for shot ${index + 1}`;
    download.disabled = !edit.shots.some((shot) => (shot.caption ?? edit.caption).trim());
  }
  return { fields: [h("label", { class: "field" }, "Caption", caption), custom, field], download, refresh };
}
