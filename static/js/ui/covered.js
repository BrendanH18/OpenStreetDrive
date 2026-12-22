// What an open panel hides must not take the focus. Settings, the full map and the Insights drawer lie over
// other controls where the window is small: those become inert until the panel closes or no longer covers them.
// Only the controls do, so the live regions beside them go on speaking.

const CONTROLS = ["#hud", "#touch-controls"].flatMap((region) =>
  ["a[href]", "button", "input", "select", "textarea", "summary", "[tabindex]:not([tabindex='-1'])"].map(
    (control) => `${region} ${control}`,
  ),
);

// The controls whose middle lies under one of `panels`; `at(x, y)` is the element on top there.
export function coveredControls(controls, panels, at) {
  const boxes = panels.map((panel) => panel.getBoundingClientRect());
  return controls.filter((control) => {
    const { left, top, width, height } = control.getBoundingClientRect();
    if (!(width > 0 && height > 0)) return false;
    const x = left + width / 2,
      y = top + height / 2;
    if (!boxes.some((box) => x > box.left && x < box.right && y > box.top && y < box.bottom)) return false;
    const hit = at(x, y);
    if (!hit || control.contains(hit)) return false;
    return panels.some((panel) => panel.contains(hit) && !panel.contains(control));
  });
}

// Keeps it so. Call it before anything else that listens to the layout and gives the focus back as a panel
// closes: this lets go of the controls first.
export function holdCovered(root, store, { Observer = globalThis.ResizeObserver } = {}) {
  const doc = root.ownerDocument;
  const panels = ["#settings", "[data-map-view]", "#insights"].map((panel) => root.querySelector(panel));
  let held = new Set(),
    due = false;
  const hold = () => {
    due = false;
    // (one that something else has made inert is not this module's to give back)
    const controls = [...doc.querySelectorAll(CONTROLS.join())].filter((c) => held.has(c) || !c.inert);
    const covered = new Set(coveredControls(controls, panels, (x, y) => doc.elementFromPoint(x, y)));
    for (const control of held) if (!covered.has(control)) control.inert = false;
    for (const control of covered) control.inert = true;
    held = covered;
  };
  const later = () => {
    if (!due) requestAnimationFrame(hold);
    due = true;
  };
  store.subscribe(() => {
    for (const control of held) control.inert = false;
    held = new Set();
    later();
  });
  if (Observer) {
    const observer = new Observer(later);
    for (const box of [root, ...panels]) observer.observe(box);
  }
  // (a sheet slides in: what it covers is known once it rests)
  root.addEventListener("animationend", later);
  // (a control may have come up under the panel since: look again as the focus moves about in it)
  root.addEventListener("focusin", (event) => {
    if (panels.some((panel) => panel.contains(event.target))) later();
  });
}
