import { actionButton, h } from "../common.js";
import { createEdit } from "./clip-edit.js";
import { clipTime } from "./clip-timeline.js";

export function clipMoments(editor) {
  // The ruler already excludes marks outside the retained recording.
  const { moments } = editor.timeline;
  if (!moments.length) return { el: null, refresh() {} };

  const jumps = new Map();
  const rows = moments.map(({ t, label }) => {
    const time = clipTime(t - editor.zero);
    const name = `${label} at ${time}`;
    const jump = actionButton([label, h("small", {}, time)], () => editor.seek(t), {
      class: "button quiet studio-moment-jump",
      "aria-label": `Jump to ${name}`,
    });
    jumps.set(t, jump);
    const make = () => {
      const { from, to, shots } = createEdit(editor.first, editor.last, t);
      editor.change({ ...editor.edit, from, to, shots }, t);
    };
    const clip = actionButton("Make clip", make, { class: "button", "aria-label": `Make clip around ${name}` });
    return h("li", {}, jump, clip);
  });
  const summary = h("summary", {}, `Recorded moments (${rows.length})`);
  // Let Space open the disclosure without also starting playback.
  summary.addEventListener("keydown", (event) => {
    if (event.key === " ") event.stopPropagation();
  });
  const el = h("details", { class: "studio-moments" }, summary, h("ol", { role: "list" }, rows));
  let current;
  function refresh() {
    const next = jumps.get(editor.time);
    if (next === current) return;
    current?.removeAttribute("aria-current");
    next?.setAttribute("aria-current", "time");
    current = next;
  }
  return { el, refresh };
}
