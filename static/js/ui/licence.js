// Your licence on screen (lab/licence.js): the plate you have earned, what earns the next one, and a ring for
// each skill that fills as clean drives show it. The drive report draws it small, the Practice tab large.
import { h } from "../common.js";
import { driveIcon } from "./drive-icons.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};

// The plate a new driver carries: a red L, a green N, and a tick on blue for a full licence. Drawn artwork, as
// the road signs are, so it keeps its own colours in every theme.
const PLATES = { learner: ["#fff", "#c8242f", "L"], novice: ["#fff", "#14803c", "N"], full: ["#1465b4", "#fff", null] };
export function licencePlate(stage) {
  const [ground, ink, letter] = PLATES[stage];
  const mark = letter
    ? svg(
        "text",
        {
          x: 24,
          y: 36,
          fill: ink,
          "font-size": 34,
          "font-weight": 800,
          "font-family": "sans-serif",
          "text-anchor": "middle",
        },
        letter,
      )
    : svg("path", {
        d: "M13 25l8 8 14-17",
        fill: "none",
        stroke: ink,
        "stroke-width": 5,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      });
  return svg(
    "svg",
    { class: "licence-plate", viewBox: "0 0 48 48", "aria-hidden": "true", focusable: "false" },
    svg("rect", { x: 1, y: 1, width: 46, height: 46, rx: 8, fill: ground }),
    svg("rect", { x: 3.5, y: 3.5, width: 41, height: 41, rx: 6, fill: "none", stroke: ink, "stroke-width": 1.5 }),
    mark,
  );
}

const RING = 2 * Math.PI * 20;
function skillRing(skill, moved) {
  const share = skill.done / skill.need;
  return h(
    "li",
    {
      class: "licence-skill",
      "data-skill": skill.id,
      "data-shown": String(skill.shown),
      "data-moved": moved ? "true" : null,
    },
    h(
      "span",
      { class: "licence-ring" },
      svg(
        "svg",
        { viewBox: "0 0 48 48", "aria-hidden": "true", focusable: "false" },
        svg("circle", { class: "licence-track", cx: 24, cy: 24, r: 20 }),
        svg("circle", {
          class: "licence-fill",
          cx: 24,
          cy: 24,
          r: 20,
          "stroke-dasharray": `${(share * RING).toFixed(1)} ${RING.toFixed(1)}`,
          transform: "rotate(-90 24 24)",
          // (an empty ring draws no dot where its round cap would be)
          ...(share ? {} : { visibility: "hidden" }),
        }),
      ),
      driveIcon(skill.icon),
      skill.shown ? h("i", { class: "licence-tick" }, driveIcon("arrived")) : null,
    ),
    h("strong", {}, skill.name),
    h("span", { class: "licence-count" }, skill.shown ? "Shown" : `${skill.done} of ${skill.need}`),
  );
}

// `moved` are the ids of the skills the drive just finished added to; `heading` the heading's level;
// `children` what the page puts beside the words (the Practice tab's button for the next drive).
export function licencePanel(model, { moved = [], heading = "h2", large = false } = {}, ...children) {
  return h(
    "section",
    { class: large ? "licence licence-large" : "licence", "aria-label": "Your licence", "data-stage": model.stage },
    h(
      "div",
      { class: "licence-holder" },
      licencePlate(model.stage),
      h("div", { class: "licence-words" }, h(heading, {}, model.name), h("p", {}, model.next)),
      children,
    ),
    h(
      "ul",
      { class: "licence-skills" },
      model.skills.map((skill) => skillRing(skill, moved.includes(skill.id))),
    ),
  );
}

// Three stars, the earned ones filled, said in `words` for assistive technology.
export function starRow(stars, words = `${stars} of 3 stars`) {
  return h(
    "span",
    { class: "stars" },
    [1, 2, 3].map((i) => {
      const icon = driveIcon("star");
      icon.classList.toggle("earned", i <= stars);
      return icon;
    }),
    h("span", { class: "sr-only" }, words),
  );
}
