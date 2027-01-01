import { h, selectInput } from "../common.js";
import { choiceGroup } from "./choice-group.js";

// Guides belong to the editor, outside both the clip's undo history and its pixels.
export function clipGuides(preview) {
  const label = "Composition guide (preview only)";
  const select = selectInput({ "aria-label": label }, [
    ["off", "Off"],
    ["thirds", "Rule of thirds"],
    ["safe", "Title-safe"],
  ]);
  const control = h("div", { class: "field" }, label, select);
  choiceGroup(select);

  const frame = h("div", { class: "studio-guide-frame" });
  const overlay = h("div", { class: "studio-guides", "aria-hidden": "true", hidden: true }, frame);
  function resize() {
    frame.style.setProperty("--guide-ratio", String(preview.width / preview.height));
  }
  function change() {
    overlay.hidden = select.value === "off";
    frame.dataset.guide = select.value;
  }
  resize();
  select.addEventListener("change", change);
  function destroy() {
    select.removeEventListener("change", change);
    overlay.remove();
    control.remove();
  }
  return { control, overlay, resize, destroy };
}
