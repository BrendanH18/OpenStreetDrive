// Sheets a finger can put away: on a narrow screen the Menu, Insights, the full map, Settings and the drive
// report rise from the bottom edge (css/touch.css), and dragging one down by its header closes it. The
// header's buttons still take their taps, and what is under the header scrolls as usual.

// Let go past this share of the sheet's height (or this many pixels, if that is nearer), it closes...
export const CLOSE_SHARE = 0.3;
export const CLOSE_PX = 140;
// ...and so does a flick this fast, in pixels a millisecond, however short.
export const FLICK_PX_MS = 0.55;
// A finger may wander this far and still be a tap.
export const SLOP_PX = 8;

// Closes the driving view's sheets by their headers: the menu, Insights and the full map, wherever the HUD is
// `compact` (ui/hud-layout.js), and Settings and the help where they cover the screen.
export function bindSheets(root, { compact, closeMenu, closeInsights, closeMap, closeSettings, closeKeys }) {
  const small = () => !!compact?.matches;
  const isNarrow = () => window.matchMedia(NARROW_SHEET).matches;
  const sheets = [
    ["#drive-menu", ".sheet-head", closeMenu, small],
    ["#insights", ".insights-head", closeInsights, small],
    [".hud-top-right", ".map-head", closeMap, small],
    ["#settings", ".settings-title, .settings-page-title, .settings-back", closeSettings, isNarrow],
    ["#keys-help", ".card-heading", closeKeys, isNarrow],
  ];
  for (const [selector, handle, close, enabled] of sheets)
    dragToClose(root.querySelector(selector), { handle, close, enabled });
}

// How far the sheet follows a finger that has moved `dy` down: all the way, but hardly at all upwards.
export function dragOffset(dy) {
  if (!Number.isFinite(dy)) return 0;
  return dy > 0 ? dy : dy / 8;
}

// Whether letting go here closes a sheet `height` tall: far enough, or flicked down.
export function closesAt(dy, speed, height) {
  if (!Number.isFinite(dy) || dy <= SLOP_PX) return false;
  return dy >= Math.min(CLOSE_PX, height * CLOSE_SHARE) || speed >= FLICK_PX_MS;
}

// Where Settings and the dialogs fill the screen as sheets. Keep this in sync with css/touch.css.
export const NARROW_SHEET = "(max-width: 760px), (max-width: 1100px) and (max-height: 500px)";
// The band at the top of a sheet that is its grabber, whatever lies in it.
const GRIP_PX = 48;

// `handle` picks the parts of the sheet a drag may start on, besides the bare band at its top; `enabled` says whether it is a sheet just now
// (on a wide screen the same element stands beside the road). Returns a function that lets go of it.
export function dragToClose(sheet, { handle, close, enabled = () => true }) {
  if (!sheet?.addEventListener) return () => {};
  let drag = null;
  const settle = () => {
    sheet.style.removeProperty("translate");
    delete sheet.dataset.dragging;
  };
  const down = (event) => {
    if (drag || event.button !== 0 || !enabled()) return;
    const bare = event.target === sheet && event.clientY - sheet.getBoundingClientRect().top < GRIP_PX;
    if (!bare && !event.target.closest?.(handle)) return;
    if (event.target.closest("input, select, textarea, [role='slider']")) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, dy: 0, speed: 0, on: false };
  };
  const move = (event) => {
    if (event.pointerId !== drag?.id) return;
    const dy = event.clientY - drag.y;
    if (!drag.on) {
      const dx = Math.abs(event.clientX - drag.x);
      if (Math.max(dx, Math.abs(dy)) < SLOP_PX) return;
      // (a sideways slide belongs to the tabs under the header)
      if (dx > Math.abs(dy)) {
        drag = null;
        return;
      }
      drag.on = true;
      sheet.dataset.dragging = "true";
      try {
        sheet.setPointerCapture(event.pointerId);
      } catch {
        /* synthetic pointers have no capture */
      }
    }
    const span = Math.max(1, event.timeStamp - drag.at);
    // (the last few moves count most, so a pause before letting go is not a flick)
    drag.speed = drag.speed * 0.4 + ((dy - drag.dy) / span) * 0.6;
    Object.assign(drag, { dy, at: event.timeStamp });
    sheet.style.translate = `0 ${dragOffset(dy).toFixed(1)}px`;
  };
  const up = (event) => {
    if (event.pointerId !== drag?.id) return;
    const { on, dy, speed, at } = drag;
    drag = null;
    if (!on) return;
    // (the press that dragged the sheet is not also a press on the button it started on)
    const swallow = (click) => {
      click.preventDefault();
      click.stopPropagation();
    };
    sheet.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => sheet.removeEventListener("click", swallow, { capture: true }), 60);
    const still = event.timeStamp - at > 90;
    const closing = event.type === "pointerup" && closesAt(dy, still ? 0 : speed, sheet.offsetHeight);
    settle();
    if (closing) close();
  };
  const release = (event) => {
    if (event.pointerId !== drag?.id || sheet.hasPointerCapture?.(event.pointerId)) return;
    drag = null;
    settle();
  };
  const listeners = {
    pointerdown: down,
    pointermove: move,
    pointerup: up,
    pointercancel: up,
    pointerleave: release,
    lostpointercapture: release,
  };
  for (const [type, listener] of Object.entries(listeners)) sheet.addEventListener(type, listener);
  return () => {
    for (const [type, listener] of Object.entries(listeners)) sheet.removeEventListener(type, listener);
    settle();
  };
}
