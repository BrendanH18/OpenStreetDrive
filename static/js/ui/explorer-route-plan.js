// Explore's planner: a trip from the car, or from any corner, to any other, seen on the map with its
// length, its difficulty and its directions before anyone sets off (ui/explorer.js holds the map).
import { copyText, h } from "../common.js";
import { driveIcon } from "./drive-icons.js";
import { ordinal } from "./guidance.js";
import { turnInstruction } from "./narrator.js";
import { PlaceField } from "./place-field.js";
import { distanceText, routeDifficulty, routeFacts, routeMinutes } from "./route-brief.js";
import { startSpot } from "./trip-link.js";

const metres = (number) => `${Math.round(number)} m`;
// How far along a turn is: as a route's own length reads, with one more figure past a kilometre.
const alongText = (number) => (number < 995 ? distanceText(number) : `${(number / 1000).toFixed(2)} km`);
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

// Corners of the same two streets are told apart by where each lies among them, along the way they are
// furthest apart: "(north)" and "(south)", with "(middle)" for a third, or "(2nd from the west)" of more.
function tellApart(corners) {
  const spread = (axis) => {
    const along = corners.map(({ point }) => point[axis]);
    return Math.max(...along) - Math.min(...along);
  };
  const upright = spread(1) >= spread(0);
  const [first, last] = upright ? ["north", "south"] : ["west", "east"];
  corners.sort((a, b) => (upright ? b.point[1] - a.point[1] : a.point[0] - b.point[0]));
  for (const [i, corner] of corners.entries()) {
    const where = [first, ...(corners.length === 3 ? ["middle"] : []), last][i];
    corner.name += ` (${corners.length > 3 ? `${ordinal(i + 1)} from the ${first}` : where})`;
  }
}

// Every corner where named streets meet, as something to search for or click: { id, name, point }.
export function intersections(map) {
  const places = [];
  const byName = new Map();
  for (const node of map.nodes.values()) {
    const roads = [...(map.inn.get(node.id) || []), ...(map.out.get(node.id) || [])].map((id) => map.edges.get(id));
    const neighbours = new Set(roads.map((road) => (road.from === node.id ? road.to : road.from)));
    if (neighbours.size < 3) continue;
    const names = [...new Set(roads.map((road) => road.name).filter(Boolean))];
    if (names.length < 2) continue;
    const name = names.sort((a, b) => a.localeCompare(b)).join(" & ");
    const place = { id: node.id, name, point: [node.x, node.y] };
    places.push(place);
    byName.set(name, [...(byName.get(name) ?? []), place]);
  }
  for (const corners of byName.values()) if (corners.length > 1) tellApart(corners);
  return places.sort((a, b) => a.name.localeCompare(b.name));
}

// How a route differs from the first one offered.
function difference(route, primary) {
  const chosen = route.edges,
    first = primary.edges;
  let start = 0,
    commonEnd = 0;
  while (start < Math.min(chosen.length, first.length) && chosen[start] === first[start]) start++;
  while (
    commonEnd < Math.min(chosen.length, first.length) - start &&
    chosen.at(-1 - commonEnd) === first.at(-1 - commonEnd)
  )
    commonEnd++;
  const roads = chosen
    .slice(start, chosen.length - commonEnd)
    .map((edge) => route.map.edges.get(edge)?.name || "Unnamed street");
  const change = route.length - primary.length;
  const distance =
    Math.abs(change) < 5 ? "same distance" : `${distanceText(Math.abs(change))} ${change > 0 ? "longer" : "shorter"}`;
  const via = roads.filter((name, i) => name !== roads[i - 1]).join(" → ");
  return `Compared with Route 1: ${distance}.${via ? ` Different section: ${via}.` : ""}`;
}

// A route as its driver reads it: what it takes, why, and each turn.
export function routeSheet(route, place, number, primary) {
  const name = (edge) => route.map.edges.get(edge)?.name || "an unnamed street";
  const end = route.endPoint();
  const facts = routeFacts(route);
  const offset = place && Math.hypot(end[0] - place.point[0], end[1] - place.point[1]);
  return {
    title: `Route ${number}`,
    facts,
    difficulty: routeDifficulty(facts),
    minutes: routeMinutes(route, facts),
    metrics: [
      distanceText(route.length),
      count(facts.turns, "turn"),
      count(facts.lights, "signal"),
      count(facts.stops, "stop sign"),
    ].join(" · "),
    comparison: number > 1 ? difference(route, primary) : "",
    steps: [
      `Start on ${name(route.edges[0])}`,
      ...route.turns.map((turn) => {
        const action = turnInstruction({ next_turn: turn.dir, turn_street: turn.street, exit: turn.exit });
        return `${alongText(turn.at_m)} · ${action}`;
      }),
      `${alongText(route.length)} · arrive on ${name(route.edges.at(-1))}${
        place?.id === undefined ? "" : `, ${metres(offset)} from the chosen corner`
      }`,
    ],
    end,
  };
}

export const difficultyTag = ({ level, label }) => h("span", { class: "difficulty", "data-level": level }, label);

export class ExplorerRoutePlan {
  // `load(point, signal, { streets, from })` asks for the routes, `build(data, streets)` makes a Route of
  // one, `drive(trip)` sets off, and `show(trip)` puts it on the map.
  constructor({ load, build, drive, show = () => {}, back = () => {} }) {
    Object.assign(this, { load, build, drive, show, back });
    this.city = null; // { label, streets, corners, start(), car }
    this.from = null;
    this.to = null;
    this.plans = [];
    this.chosen = 0;
    this.fromField = new PlaceField({
      label: "From",
      icon: "wheel",
      placeholder: "Search for a corner",
      places: () => this.city?.corners ?? [],
      onPick: (place) => this.set("from", place),
      onClear: () => this.set("from", null),
    });
    this.toField = new PlaceField({
      label: "To",
      icon: "pin",
      placeholder: "Search for a corner, or pick on the map",
      places: () => this.city?.corners ?? [],
      onPick: (place) => this.set("to", place),
      onClear: () => this.set("to", null),
    });
    this.swap = h(
      "button",
      {
        type: "button",
        class: "icon-button plan-swap",
        "aria-label": "Swap the start and the end",
        "data-tip": "Swap the start and the end",
        onclick: () => this.turnRound(),
      },
      driveIcon("swap"),
    );
    this.status = h("p", { class: "plan-status muted", role: "status" });
    this.result = h("div", { class: "plan-results" });
    this.name = h("span", {});
    this.view = h(
      "section",
      { class: "explorer-route-plan", "aria-label": "Plan a route", hidden: true },
      h(
        "button",
        { type: "button", class: "button quiet plan-back", onclick: () => this.back() },
        driveIcon("back"),
        this.name,
      ),
      h("div", { class: "plan-ends" }, this.fromField.element, this.toField.element, this.swap),
      this.status,
      this.result,
    );
  }

  // The neighbourhood it plans in. `start()` is where the car is, or would be put down.
  setCity(city) {
    if (this.city === city) return;
    this.reset();
    this.city = city;
    this.name.textContent = city?.label ?? "";
    this.fromField.set(null, city?.carText ?? "");
  }

  open(to = null) {
    this.view.hidden = false;
    if (to) this.set("to", to);
    else if (!this.request && !this.plans.length) this.say(); // (a trip left waiting says its own piece)
  }

  reset() {
    this.clear();
    this.from = this.to = this.suggested = null;
    this.fromField.set(null, this.city?.carText ?? "");
    this.toField.set(null);
    this.view.hidden = true;
  }

  clear() {
    this.request?.abort();
    this.request = null;
    this.plans = [];
    this.chosen = 0;
    this.result.replaceChildren();
    this.status.replaceChildren();
    this.view.removeAttribute("aria-busy");
  }

  say() {
    this.status.textContent = this.to ? "" : "Pick where to go on the map, or search for a corner.";
  }

  set(end, place) {
    this[end] = place;
    this.suggested = null;
    this[`${end}Field`].set(place, end === "from" ? (this.city?.carText ?? "") : "");
    return this.preview();
  }

  // A pick on the map: where to go, and then, once there is somewhere, somewhere else to go.
  pick(place) {
    this.view.hidden = false;
    return this.set("to", place);
  }

  turnRound() {
    if (!this.to) return undefined;
    const [from, to] = [this.to, this.from ?? this.city.carPlace()];
    this.from = from;
    this.fromField.set(from);
    return this.set("to", to);
  }

  // Where the trip starts: the car as it stands, or a little way along the street that leaves the corner.
  start() {
    if (!this.from) return this.city.start();
    return startSpot(this.city.streets, this.from, this.to?.point);
  }

  marks() {
    const start = this.from ? { point: this.from.point } : this.city?.start();
    return {
      from: start && (start.point ? start : { point: [start.x, start.y], heading: start.heading }),
      to: this.to,
      routes: this.plans.map((plan) => plan.route),
      chosen: this.chosen,
    };
  }

  // One of the suggested drives, as a trip to look over first.
  suggest(drive) {
    this.clear();
    this.from = null;
    this.fromField.set(null, this.city.carText);
    const route = this.build(drive.route, this.city.streets);
    const name = this.city.nameAt(drive.destination);
    this.to = { name, point: drive.destination };
    this.toField.set(this.to);
    this.suggested = drive;
    this.view.hidden = false;
    this.plans = [{ data: drive.route, route, ...routeSheet(route, null, 1, route) }];
    this.showChoices();
  }

  async preview() {
    this.clear();
    if (!this.to || !this.city?.streets) {
      this.say();
      this.show(this.marks());
      return;
    }
    const { to, city } = this;
    const from = this.start();
    const request = (this.request = new AbortController());
    this.status.textContent = "Finding a route…";
    this.view.setAttribute("aria-busy", "true");
    this.show(this.marks());
    try {
      const result = await this.load(to.point, request.signal, { streets: city.streets, from });
      if (request.signal.aborted) return;
      const routes = result.routes.map((data) => this.build(data, city.streets));
      this.view.removeAttribute("aria-busy");
      if (!routes.length) {
        this.status.textContent = result.reason
          ? `No route there: ${result.reason}.`
          : "No route there. Pick another corner.";
        return;
      }
      this.plans = routes.map((route, i) => ({
        data: result.routes[i],
        route,
        ...routeSheet(route, to, i + 1, routes[0]),
      }));
      this.startedFrom = from;
      this.showChoices();
    } catch (err) {
      if (request.signal.aborted) return;
      this.view.removeAttribute("aria-busy");
      this.status.replaceChildren(
        `Could not plan this trip. ${err.message} `,
        h("button", { type: "button", class: "chip-button", onclick: () => this.preview() }, "Retry route"),
      );
    }
  }

  showChoices() {
    const { plans } = this;
    this.status.textContent = this.suggested
      ? this.suggested.title
      : `${count(plans.length, "route")} to ${this.to.name}.`;
    this.sheet = h("div", { class: "plan-sheet" });
    this.result.replaceChildren(
      plans.length > 1
        ? h(
            "fieldset",
            { class: "plan-choices" },
            h("legend", { class: "sr-only" }, "Compare routes"),
            plans.map((plan, index) =>
              h(
                "label",
                {},
                h("input", {
                  type: "radio",
                  name: "explorer-route-choice",
                  checked: index === 0,
                  onchange: () => this.choose(index),
                }),
                h("strong", {}, plan.title),
                h("span", {}, distanceText(plan.facts.metres)),
                difficultyTag(plan.difficulty),
              ),
            ),
          )
        : "",
      this.sheet,
    );
    this.choose(0);
  }

  choose(index) {
    this.chosen = index;
    this.showSheet(this.plans[index]);
    this.show(this.marks(), { frame: true });
  }

  trip() {
    const plan = this.plans[this.chosen];
    return {
      city: this.city,
      from: this.from ? this.startedFrom : null,
      data: plan.data,
      end: plan.end,
      name: this.to.name,
      suggested: this.suggested,
    };
  }

  showSheet(plan) {
    const message = h("div", { role: "status", class: "muted" });
    const copy = async () => {
      const text = [
        this.city.label,
        `Destination: ${this.to.name}`,
        `${plan.title} · ${plan.metrics}`,
        ...plan.steps,
      ].join("\n");
      if (await copyText(text)) message.textContent = "Directions copied.";
      else {
        if (!message.isConnected) return;
        const field = h("textarea", { readonly: true, "aria-label": "Directions to copy" }, text);
        message.replaceChildren("Select and copy these directions.", field);
        field.select();
      }
    };
    this.sheet.replaceChildren(
      h(
        "p",
        { class: "plan-headline" },
        h("strong", {}, distanceText(plan.facts.metres)),
        h("span", {}, `about ${plan.minutes} min`),
        difficultyTag(plan.difficulty),
      ),
      h(
        "ul",
        { class: "plan-reasons" },
        plan.difficulty.reasons.map((reason) => h("li", {}, reason)),
      ),
      h("p", { class: "plan-metrics muted" }, plan.metrics),
      plan.comparison ? h("p", { class: "plan-comparison muted" }, plan.comparison) : "",
      h(
        "div",
        { class: "plan-actions" },
        h(
          "button",
          { type: "button", class: "button primary", onclick: () => this.drive(this.trip()) },
          driveIcon("play"),
          "Drive this route",
        ),
      ),
      h(
        "details",
        { class: "plan-directions" },
        h("summary", {}, `Directions for ${plan.title}`),
        h(
          "ol",
          {},
          plan.steps.map((step) => h("li", {}, step)),
        ),
        h("button", { type: "button", class: "chip-button", onclick: copy }, "Copy directions"),
        message,
      ),
    );
  }
}
