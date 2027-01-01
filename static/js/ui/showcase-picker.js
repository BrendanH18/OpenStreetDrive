// Short Watch drives on the title screen. The route and crowd live in graphics-drive.js.
import { appUrl, h, selectInput } from "../common.js";
import { WEATHER } from "../sim/weather.js";
import { TIME_PRESETS } from "../sim/world-clock.js";
import { PAGE_PARAMS } from "./drive-address.js";
import { conditionsText } from "./drive-card.js";
import { driveIcon } from "./drive-icons.js";

export const SCENES = [
  { id: "crossing", title: "Crossing on West 8th", icon: "person" },
  { id: "stop", title: "Stop on West 6th", icon: "car" },
  { id: "turn", title: "Right turn from Yew to West Broadway", icon: "right" },
];

// Keep the page's settings so an open Kitsilano street can take the drive in place.
export function showcaseUrl(showcase, weather, time, current) {
  const params = new URLSearchParams({ showcase, weather, time });
  for (const key of ["quality", ...PAGE_PARAMS]) if (current.has(key)) params.set(key, current.get(key));
  return appUrl("", params);
}

function scenes(current) {
  const field = (name, presets, fallback) =>
    selectInput(
      { onchange: update },
      Object.keys(presets).map((key) => [key, conditionsText({ [name]: key })]),
      Object.hasOwn(presets, current.get(name)) ? current.get(name) : fallback,
    );
  const weather = field("weather", WEATHER, "dry");
  const time = field("time", TIME_PRESETS, "afternoon");
  const links = SCENES.map(({ title, icon }) => h("a", {}, driveIcon(icon), h("span", {}, title), driveIcon("play")));
  // Real links go through Drive Lab's normal navigation and can also open in another tab.
  function update() {
    const conditions = conditionsText({ weather: weather.value, time: time.value });
    SCENES.forEach(({ id, title }, i) => {
      links[i].href = showcaseUrl(id, weather.value, time.value, current);
      links[i].setAttribute("aria-label", `Watch ${title} · ${conditions}`);
    });
  }
  update();
  const fields = h("div", {}, h("label", {}, "Weather", weather), h("label", {}, "Time of day", time));
  return [fields, ...links];
}

export function showcasePicker(lab) {
  const current = new URLSearchParams(location.search);
  const crossing = (label, weather, time) =>
    h(
      "a",
      {
        href: showcaseUrl("crossing", weather, time, current),
        "aria-label": `${label} on West 8th, watch the crossing`,
      },
      driveIcon(weather === "rain" ? "rain" : "sun"),
      label,
    );
  const panel = h(
    "section",
    { id: "title-scenes", hidden: true, "aria-labelledby": "scenes-heading" },
    h("h2", { id: "scenes-heading" }, "Watch in Kitsilano, Vancouver"),
  );
  const toggle = h(
    "button",
    { type: "button", "aria-expanded": "false", "aria-controls": panel.id, onclick: () => show(panel.hidden) },
    "All scenes",
    driveIcon("down"),
  );
  function show(open) {
    if (open) {
      lab.choose(null); // Cancel a drive queued while the street was being built.
      if (!panel.querySelector("select")) panel.append(...scenes(current));
    }
    toggle.setAttribute("aria-expanded", String(open));
    panel.hidden = !open;
    picker.closest(".title-main").classList.toggle("scenes-open", open);
    picker.scrollIntoView({ block: "nearest" });
  }
  const picker = h(
    "div",
    {
      class: "title-showcase",
      onkeydown: (event) => {
        if (panel.hidden || event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
        event.preventDefault();
        show(false);
        toggle.focus();
      },
    },
    h(
      "div",
      { class: "title-shortcuts" },
      h(
        "p",
        { class: "title-crossing", role: "group", "aria-labelledby": "crossing-title" },
        h("span", { id: "crossing-title" }, "West 8th", h("span", {}, " crossing")),
        crossing("Afternoon", "dry", "afternoon"),
        crossing("Rain at night", "rain", "night"),
      ),
      toggle,
    ),
    panel,
  );
  return picker;
}
