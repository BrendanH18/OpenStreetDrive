// What the drive report's same-drive comparison shows under its table (ui/drive-report.js): where you
// stand among the published drivers, what their verdicts say about the drive, who failed the same way,
// the open track, the other published drivers, a bar per duration, the score's parts, and the
// comparison as text or CSV. Everything is read from lab/versus.js `versusModel`.
import { copyText, h } from "../common.js";
import {
  SCORE_PARTS,
  VERSUS_CSV_HEADERS,
  otherDriverText,
  scoreStandingText,
  sharedFailureText,
  timeStandingText,
  versusCsvRows,
  versusText,
} from "../lab/versus.js";
import { speedDifferenceText, versusLine, versusMeasures } from "../lab/versus-glance.js";
import { downloadCsv } from "./export.js";

// Every driver keeps the same letter: yours is the accent, theirs stay neutral.
const LETTERS = { you: "You", rules: "R", jev: "J", "llm:claude-haiku-5-5": "H" };

// Where each driver's mark goes, from 0 to 1: yours where it is, one that would lie on another beside it, and none
// off either end. `gap` is a mark's width as a share of the scale, which is shorter on a phone. The words next to the
// scale and the mark's tooltip keep the exact figures.
const GAP = 0.038;
const NARROW_GAP = 0.08;
export function spreadMarks(drivers, gap = GAP) {
  const you = drivers.find((d) => d.id === "you");
  const placed = [{ id: you.id, at: you.at }];
  const rest = drivers.filter((d) => d !== you).sort((a, b) => Math.abs(a.at - you.at) - Math.abs(b.at - you.at));
  for (const { id, at: exact } of rest) {
    const side = exact > you.at || you.at < 0.2 ? 1 : -1;
    let at = exact;
    for (const taken of placed.map((d) => d.at).sort((a, b) => side * (a - b)))
      if (Math.abs(taken - at) < gap - 1e-9) at = taken + side * gap;
    placed.push({ id, at });
  }
  placed.sort((a, b) => a.at - b.at);
  placed.reduceRight((limit, d) => (d.at = Math.min(d.at, limit)) - gap, 1);
  placed.reduce((limit, d) => (d.at = Math.max(d.at, limit)) + gap, 0);
  return new Map(placed.map((d) => [d.id, d.at]));
}

// Where you and the published drivers differed, before any table: a line of words, then one scale for each measure
// with every driver on it. The scale's words and the table below say the same without the picture.
export function versusGlance(model) {
  const measures = versusMeasures(model);
  const line = versusLine(model);
  if (!line && !measures.length) return null;
  const widest = [...measures].sort((a, b) => Math.abs(b.gap ?? 0) - Math.abs(a.gap ?? 0))[0];
  const drivers = [model.you, ...model.rows.filter((row) => row.matched)];
  return h(
    "div",
    { class: "versus-glance" },
    line ? h("p", { class: "versus-line" }, line) : null,
    h(
      "ul",
      { class: "versus-drivers" },
      drivers.map((row) =>
        h(
          "li",
          { "data-driver": row.id },
          h("i", { class: "versus-dot", "aria-hidden": "true" }, row.id === "you" ? "" : LETTERS[row.id]),
          h("span", {}, row.label),
          row.pass === null ? null : h("i", { class: row.pass ? "mark pass" : "mark fail", "aria-hidden": "true" }),
          h("span", { class: "versus-verdict" }, row.pass === null ? "No verdict" : row.pass ? "passed" : "failed"),
        ),
      ),
    ),
    measures.length
      ? h(
          "ul",
          { class: "versus-measures", "aria-label": "Each measure, further right is better" },
          measures.map((m) => {
            const marks = spreadMarks(m.drivers);
            const narrow = spreadMarks(m.drivers, NARROW_GAP);
            const percent = (at) => `${(at * 100).toFixed(1)}%`;
            return h(
              "li",
              { class: "versus-measure", "data-widest": m === widest && m.gap ? "true" : null },
              h("span", { class: "versus-name" }, m.name),
              h(
                "span",
                { class: "versus-scale", "aria-hidden": "true" },
                m.drivers.map((d) =>
                  h(
                    "i",
                    {
                      class: "versus-dot",
                      "data-driver": d.id,
                      title: `${d.label}: ${d.text}`,
                      style: { "--at": percent(marks.get(d.id)), "--at-narrow": percent(narrow.get(d.id)) },
                    },
                    d.id === "you" ? "" : LETTERS[d.id],
                  ),
                ),
              ),
              h("span", { class: "sr-only" }, `${m.drivers.map((d) => `${d.label} ${d.text}`).join(", ")}.`),
              h("span", { class: "versus-words" }, m.words),
            );
          }),
        )
      : null,
  );
}

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};
const WIDTH = 900,
  HEIGHT = 150;

// Your speed and a published drive's along the same route (lab/versus-glance.js speedDifference), with the stretch
// where they were furthest apart marked and a readout under the pointer.
export function speedChart(difference, label) {
  const { you, rival, step_m, top, widest } = difference;
  const x = (metres) => (metres / ((you.length - 1) * step_m)) * WIDTH;
  const y = (kmh) => HEIGHT - 4 - (kmh / top) * (HEIGHT - 12);
  const path = (speeds) =>
    speeds
      .map((v, i) =>
        v === null ? "" : `${i && speeds[i - 1] !== null ? "L" : "M"}${x(i * step_m).toFixed(1)} ${y(v).toFixed(1)}`,
      )
      .join("");
  const cursor = svg("line", { class: "speed-cursor", y1: 0, y2: HEIGHT, visibility: "hidden" });
  const picture = svg(
    "svg",
    { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" },
    svg("rect", {
      class: "speed-widest",
      x: x(widest.from_m),
      y: 0,
      width: x(widest.to_m) - x(widest.from_m),
      height: HEIGHT,
    }),
    svg("line", { class: "speed-ground", x1: 0, x2: WIDTH, y1: y(0), y2: y(0) }),
    svg("path", { class: "speed-rival", d: path(rival) }),
    svg("path", { class: "speed-you", d: path(you) }),
    cursor,
  );
  const words = speedDifferenceText(difference, label);
  const readout = h("p", { class: "speed-words" }, words);
  const said = (v) => (v === null ? "not recorded" : `${Math.round(v)} km/h`);
  picture.addEventListener("pointermove", (event) => {
    const box = picture.getBoundingClientRect();
    const i = Math.max(
      0,
      Math.min(you.length - 1, Math.round(((event.clientX - box.left) / box.width) * (you.length - 1))),
    );
    for (const key of ["x1", "x2"]) cursor.setAttribute(key, x(i * step_m));
    cursor.setAttribute("visibility", "visible");
    readout.textContent = `${i * step_m} m in: you ${said(you[i])}, ${label} ${said(rival[i])}.`;
  });
  picture.addEventListener("pointerleave", () => {
    cursor.setAttribute("visibility", "hidden");
    readout.textContent = words;
  });
  return h(
    "figure",
    { class: "speed-chart" },
    h(
      "figcaption",
      {},
      h("strong", {}, "Speed along the route"),
      h("span", { class: "speed-top" }, `up to ${Math.round(top)} km/h`),
      h("span", { "data-driver": "you" }, "You"),
      h("span", { "data-driver": "rival" }, `${label}, open track`),
    ),
    picture,
    readout,
  );
}

const partsLine = (row) =>
  `${row.label}: ${Object.entries(SCORE_PARTS)
    .map(([key, name]) => `${name.toLowerCase()} ${row.parts[key]}${key === "progress" ? "%" : ""}`)
    .join(", ")}`;

// `title` names the drive in the copied text and the CSV file; `slug` is its id.
export function comparisonExtras(data, model, { title, slug }) {
  const standing = [timeStandingText(model.timeStanding), scoreStandingText(model.scoreStanding)].filter(Boolean);
  const shared = sharedFailureText(model.shared);
  const withParts = [model.you, ...model.rows].filter((row) => row.parts);
  const status = h("span", { class: "comparison-copy-status muted", role: "status" });
  return h(
    "div",
    { class: "comparison-extras" },
    standing.length ? h("p", { class: "comparison-standing" }, `${standing.join(" · ")}.`) : null,
    model.difficulty ? h("p", { class: "comparison-difficulty muted" }, model.difficulty) : null,
    shared ? h("p", { class: "comparison-shared" }, shared) : null,
    model.open.length
      ? h("p", { class: "comparison-open muted" }, `On the open track: ${model.open.map((o) => o.text).join(" · ")}.`)
      : null,
    model.others.length
      ? h(
          "p",
          { class: "comparison-others muted" },
          `Also published: ${model.others.map(otherDriverText).join(" · ")}.`,
        )
      : null,
    model.bars.length
      ? h(
          "ul",
          { class: "comparison-bars", "aria-label": "Durations compared" },
          model.bars.map((bar) =>
            h(
              "li",
              { class: bar.pass === false ? "comparison-bar failed" : "comparison-bar" },
              h("span", { class: "comparison-bar-label" }, bar.label),
              h(
                "span",
                { class: "comparison-bar-track", "aria-hidden": "true" },
                h("i", { style: { width: `${Math.max(2, Math.round(bar.share * 100))}%` } }),
              ),
              h("span", { class: "comparison-bar-value" }, `${bar.time_s.toFixed(1)} s`),
            ),
          ),
        )
      : null,
    withParts.length > 1
      ? h(
          "div",
          { class: "comparison-parts" },
          h("h4", { class: "comparison-parts-heading" }, "What the benchmark scores are made of"),
          h(
            "ul",
            {},
            withParts.map((row) => h("li", {}, partsLine(row))),
          ),
          h(
            "p",
            { class: "muted" },
            "The score is progress times the mean of pace, comfort and margin. Pace compares the time with an unimpeded drive, comfort reads jerk, harsh braking and cornering, and margin reads time to collision, headway and emergency braking.",
          ),
        )
      : null,
    h(
      "div",
      { class: "comparison-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: async () => {
            status.textContent = (await copyText(versusText(title, model)))
              ? "Comparison copied."
              : "Could not copy the comparison.";
          },
        },
        "Copy comparison",
      ),
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: () => {
            downloadCsv(`jev-comparison-${slug}.csv`, VERSUS_CSV_HEADERS, versusCsvRows(data, model));
            status.textContent = "Comparison exported as CSV.";
          },
        },
        "Export CSV",
      ),
      status,
    ),
  );
}
