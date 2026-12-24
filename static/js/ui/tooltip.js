// One tooltip for every control with data-tip: its name and its shortcut, on hover and on keyboard focus.
// The name is data-tip's own text, or else what a screen reader already hears (aria-label, then the text), so
// a tooltip never says anything new and is hidden from assistive technology. The shortcut comes from
// data-tip-key or aria-keyshortcuts, which goes away with the letter shortcuts (ui/input.js).

const SHOW_AFTER_MS = 350;
const GAP_PX = 8;
const EDGE_PX = 8;

export function tipLabel(el) {
  return (el.dataset.tip || el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
}

// "? /" is two keys for one action and "ArrowDown ArrowUp" moves inside a control: show the first only.
export function tipKey(el) {
  const keys = el.dataset.tipKey || el.getAttribute("aria-keyshortcuts") || "";
  const first = keys.trim().split(/\s+/)[0] ?? "";
  return first.startsWith("Arrow") ? "" : first;
}

// Centred under the control, or above it with no room below, and always inside the window.
export function tipPlace(control, tip, view, gap = GAP_PX, edge = EDGE_PX) {
  const centre = control.left + control.width / 2 - tip.width / 2;
  const below = control.bottom + gap;
  return {
    left: Math.round(Math.max(edge, Math.min(view.width - tip.width - edge, centre))),
    top: Math.round(below + tip.height + edge <= view.height ? below : Math.max(edge, control.top - gap - tip.height)),
  };
}

export function bindTooltips(doc = document) {
  const label = doc.createElement("span");
  const key = doc.createElement("kbd");
  const tip = doc.createElement("div");
  tip.className = "tooltip";
  tip.setAttribute("aria-hidden", "true");
  tip.hidden = true;
  tip.append(label, key);
  doc.body.append(tip);
  let owner = null,
    timer = null;
  const hide = () => {
    clearTimeout(timer);
    owner = null;
    tip.hidden = true;
    if (tip.parentElement !== doc.body) doc.body.append(tip);
  };
  const show = (el) => {
    const text = tipLabel(el);
    if (!el.isConnected || !text) return hide();
    // Modal dialogs sit above even a fixed tooltip on the page.
    const host = el.closest?.("dialog[open]") ?? doc.body;
    if (tip.parentElement !== host) host.append(tip);
    label.textContent = text;
    key.textContent = tipKey(el);
    key.hidden = !key.textContent;
    tip.hidden = false;
    const { left, top } = tipPlace(el.getBoundingClientRect(), tip.getBoundingClientRect(), {
      width: doc.documentElement.clientWidth,
      height: doc.documentElement.clientHeight,
    });
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };
  const find = (event) => event.target?.closest?.("[data-tip]") ?? null;
  doc.addEventListener("pointerover", (event) => {
    const el = event.pointerType === "touch" ? null : find(event);
    if (el === owner) return;
    // (moving along a toolbar shows the next name at once)
    const wait = tip.hidden ? SHOW_AFTER_MS : 0;
    clearTimeout(timer);
    owner = el;
    if (!el) hide();
    else if (wait) timer = setTimeout(() => show(el), wait);
    else show(el);
  });
  doc.addEventListener("focusin", (event) => {
    const el = find(event);
    if (!el?.matches(":focus-visible")) return hide();
    clearTimeout(timer);
    owner = el;
    show(el);
  });
  doc.addEventListener("focusout", hide);
  // (a press does what the name says, and the window or its size can change under an open one)
  for (const type of ["pointerdown", "keydown", "wheel"])
    doc.addEventListener(type, hide, { capture: true, passive: true });
  doc.defaultView?.addEventListener("blur", hide);
  doc.defaultView?.addEventListener("resize", hide);
  return { tip, show, hide };
}
