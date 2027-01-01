// Keep only the editor's immutable snapshots. The recording and its frames belong to Rewind.
import { actionButton, h } from "../common.js";
import { clipTime } from "./clip-timeline.js";

const shelves = new WeakMap();
const LIMIT = 6;

export function clipDrafts({ editor, recorder }) {
  const key = recorder ?? editor;
  const id = recorder?.recordingId;
  const { first, last, zero, edit: opening } = editor;
  let shelf = shelves.get(key);
  if (!shelf || shelf.id !== id) {
    // Slot zero is automatic. Numbered drafts keep their names when another is removed.
    shelf = { id, slots: Array(LIMIT + 1).fill(null) };
    shelves.set(key, shelf);
  }
  const { slots } = shelf;
  // Driving further can retire just the earliest drafts from the rolling recording.
  for (const [i, saved] of slots.entries()) {
    if (!saved) continue;
    if (saved.edit.from < first || saved.edit.to > last) slots[i] = null;
    else if (saved.time < first || saved.time > last) slots[i] = { ...saved, time: saved.edit.from };
  }
  let removed;
  const valid = () =>
    recorder?.recordingId === id && editor.first === first && editor.last === last && shelves.get(key) === shelf;

  function remember() {
    // Seeking, undoing to the start or typing and then clearing a caption leaves the previous edit intact.
    if (
      valid() &&
      editor.edit !== removed &&
      editor.edit !== opening &&
      JSON.stringify(editor.edit) !== JSON.stringify(opening)
    ) {
      slots[0] = editor.snapshot();
    }
  }

  const save = actionButton("Save draft", saveDraft, "button");
  const count = h("span", { class: "studio-note" });
  const note = h("p", { class: "studio-note" });
  const status = h("span", { class: "sr-only", role: "status" });
  const list = h("div", { class: "clip-draft-list" });
  const bar = h("div", { class: "clip-draft-bar" }, save, count);
  const el = h("div", { class: "clip-drafts" }, bar, note, status, list);
  const rows = [];

  function saveDraft() {
    const index = slots.indexOf(null, 1);
    if (!valid() || index < 0) return;
    slots[index] = editor.snapshot();
    refresh();
    status.textContent = `Draft ${index} saved.`;
    if (save.disabled) rows[index].restore.focus();
  }

  function row(snapshot, index) {
    const { edit, time } = snapshot;
    const { from, to, shots, aspect, rate, caption } = edit;
    const title = index ? `Draft ${index}` : "Last edit";
    const name = title.toLowerCase();
    const current = h("span", { class: "clip-draft-current" }, "Current");
    const restore = actionButton("Restore", restoreDraft, { class: "button", "aria-label": `Restore ${name}` });
    const remove = actionButton("Remove", removeDraft, { class: "button quiet", "aria-label": `Remove ${name}` });
    function restoreDraft() {
      if (!valid() || slots[index] !== snapshot) return;
      editor.change(edit, time);
      status.textContent = `${title} restored.`;
    }
    function removeDraft() {
      if (!valid() || slots[index] !== snapshot) return;
      if (index === 0) removed = edit;
      slots[index] = null;
      refresh();
      status.textContent = `${title} removed.`;
      (rows.slice(index).find(Boolean)?.restore ?? rows.findLast(Boolean)?.restore ?? save).focus();
    }
    const range = `${clipTime(from - zero)} – ${clipTime(to - zero)}`;
    const view = shots.length === 1 ? shots[0].camera : `${shots.length} shots`;
    const detail = `${view} · ${aspect} · ${rate === 0.5 ? "½" : rate}×`;
    const card = h(
      "div",
      { class: "clip-draft", role: "group", "aria-label": title },
      h("div", { class: "clip-draft-bar" }, h("b", {}, title), current),
      caption && h("span", { class: "clip-draft-caption", dir: "auto" }, caption),
      h("span", { class: "clip-draft-range" }, range),
      h("span", { class: "clip-draft-detail" }, detail),
      h("div", { class: "studio-actions" }, restore, remove),
    );
    return { snapshot, card, current, restore };
  }

  // Seeking and undo must leave the keyboard on the same control.
  function refresh() {
    if (!valid()) {
      save.disabled = true;
      list.replaceChildren();
      rows.length = 0;
      count.textContent = "";
      note.textContent = "The recording has changed.";
      return;
    }
    if (!rows.length || slots.some((snapshot, i) => snapshot !== (rows[i]?.snapshot ?? null))) {
      for (const [i, snapshot] of slots.entries()) rows[i] = snapshot && row(snapshot, i);
      list.replaceChildren(...rows.filter(Boolean).map((item) => item.card));
      const used = slots.slice(1).filter(Boolean).length;
      count.textContent = `${used} of ${LIMIT}`;
      save.disabled = used === LIMIT;
      if (save.disabled) note.textContent = "Remove a draft to save another.";
      else if (!recorder) note.textContent = "Drafts stay until you close the editor.";
      else note.textContent = "Closing saves your last edit. Drafts stay while Rewind has the footage on this page.";
    }
    for (const item of rows) {
      if (!item) continue;
      const active = item.snapshot.edit === editor.edit && item.snapshot.time === editor.time;
      if (item.current.hidden === active) item.current.hidden = !active;
    }
  }

  refresh();
  return { el, remember, refresh };
}
