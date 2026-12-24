// Explore: one neighbourhood's map fills the window, with what it is like on the left and all of them along
// the bottom, west to east, as the title screen has its cities. The map is the way to a trip too: pick a
// place on it, see the route and what it asks, and set off (ui/explorer-route-plan.js).
import { $, api, appUrl, h } from "../common.js";
import { PLACES } from "../lab/practice.js";
import { nearestStreet } from "../render/minimap.js";
import { fitView, mapLayers, paintStreets, readPalette, sketchLayers } from "../render/street-map.js";
import { AtlasMap } from "./atlas-map.js";
import { driveIcon } from "./drive-icons.js";
import { difficultyTag, intersections } from "./explorer-route-plan.js";
import { NEIGHBOURHOOD_NOTES } from "./neighbourhoods.js";
import { plainText } from "./place-field.js";
import { preference } from "./preferences.js";
import { distanceText, routeDifficulty, routeFacts } from "./route-brief.js";
import { keepRoute, startSpot, tripText } from "./trip-link.js";

const SORTS = [
  ["west", "West to east"],
  ["catalog", "Catalog order"],
  ["city", "City A–Z"],
  ["name", "Neighbourhood A–Z"],
];
const sortPreference = preference("explorer-sort", "west", undefined, {
  valid: (value) => SORTS.some(([sort]) => sort === value),
});
const WEST_TO_EAST = new Map(PLACES.map(({ id }, i) => [id, i]));

export const searchText = plainText;

export function filterMaps(maps, { query = "", region = "", character = "" } = {}) {
  const words = searchText(query).trim().split(/\s+/).filter(Boolean);
  return maps.filter(
    (m) =>
      (!region || m.province === region) &&
      (!character || m.character === character) &&
      words.every((word) =>
        searchText([m.name, m.city, m.province, m.character, m.description].join(" ")).includes(word),
      ),
  );
}

// Arrow-key movement in a grid of cards laid out in rows: the index of the card to move to from
// `index`, given each card's box ({ left, top, width, height }), or `index` when there is none that
// way. Left and right step through the reading order; up and down go to the nearest card in the
// row above or below. Home and End go to the first and last card.
export function gridMove(rects, index, key) {
  const n = rects.length;
  if (!n || index < 0 || index >= n) return index;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  if (key === "ArrowLeft") return Math.max(0, index - 1);
  if (key === "ArrowRight") return Math.min(n - 1, index + 1);
  if (key !== "ArrowUp" && key !== "ArrowDown") return index;
  const centre = (r) => [r.left + r.width / 2, r.top + r.height / 2];
  const [x, y] = centre(rects[index]);
  const down = key === "ArrowDown";
  let best = index,
    bestScore = Infinity;
  rects.forEach((rect, i) => {
    const [cx, cy] = centre(rect);
    const dy = down ? cy - y : y - cy;
    if (i === index || dy < Math.max(4, rects[index].height / 4)) return;
    const score = dy * 4 + Math.abs(cx - x);
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

const STRIP_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);
const ANNOUNCE_DELAY_MS = 700;
const DWELL_MS = 200; // arrow keys fetch the map of a neighbourhood once it has been looked at this long
const TILE = [240, 150];
const FACT = { roads: "street", signals: "light", stops: "stop sign" };

export class Explorer {
  // `map` is the city outside; `streets` its MapData. `loadMap(id, signal)` fetches another's. `routePlan`
  // (ui/explorer-route-plan.js) may be left out, and is put away where a drive cannot be replaced (allowTrips).
  constructor({
    map,
    streets = null,
    loadMap = null,
    getStart,
    onDrive,
    onMap,
    onOpen,
    onClose,
    routePlan,
    request = api,
  }) {
    Object.assign(this, { map, streets, loadMap, getStart, onDrive, onMap, onOpen, onClose, routePlan, request });
    this.planner = routePlan;
    this.maps = [];
    this.tiles = new WeakMap();
    this.drives = [];
    this.generation = 0;
    this.mapsLoading = false;
    this.loading = false;
    this.filters = { query: "", region: "", character: "" };
    this.shown = map.id;
    this.cities = new Map(); // what is known of each neighbourhood looked at: streets, corners, a start
    this.dialog = h("dialog", {
      class: "explorer-dialog",
      "aria-label": "Explore neighbourhoods and drives",
    });
    // Native close events are queued: an old event must not cancel a newly opened session.
    this.dialog.addEventListener("close", () => {
      if (!this.dialog.open) this.finishClose();
    });
    // (Escape and a gamepad's B step out of the planner first, and the trip waits there)
    this.dialog.addEventListener("cancel", (ev) => {
      ev.preventDefault();
      if (this.placeView.hidden) this.leavePlanner();
      else this.close();
    });
    this.buildView();
    document.body.append(this.dialog);
    $("#explore-world").addEventListener("click", () => this.open());
    if (routePlan) {
      routePlan.show = (trip, { frame = false } = {}) => {
        if (!this.placeView.hidden) return; // (left while its route was still being found)
        this.atlas.setTrip(trip);
        if (frame) this.atlas.frame(trip.routes.flatMap((route) => route.pts));
      };
      routePlan.back = () => this.leavePlanner();
    }
  }

  // Whether trips can be planned here: not over a challenge or a replay, which keep their own route.
  allowTrips(on) {
    this.routePlan = on ? this.planner : null;
    this.planTrip.hidden = !this.routePlan;
    for (const city of this.cities.values()) if (city.source) city.source.corners = on ? city.corners : null;
  }

  buildView() {
    this.atlas = new AtlasMap({
      onPick: (place) => this.pick(place),
      onPoint: (place) => {
        const text = place ? place.name : "";
        if (this.readout.textContent !== text) this.readout.textContent = text;
      },
    });
    this.readout = h("p", { class: "sr-only", role: "status" });
    this.summary = h("span", { class: "explorer-summary muted" });
    this.search = h("input", {
      type: "search",
      placeholder: "Find a city or a kind of street",
      "aria-label": "Search neighbourhoods",
      "aria-controls": "explorer-maps",
      autocomplete: "off",
      oninput: () => {
        this.filters.query = this.search.value;
        this.renderMaps({ typing: true });
      },
      // Escape empties a search first, as search fields do; a second Escape closes the explorer.
      onkeydown: (ev) => {
        if (ev.key !== "Escape" || ev.isComposing || !this.search.value) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.search.value = "";
        this.filters.query = "";
        this.renderMaps();
      },
    });
    const filter = (label, key) =>
      h("select", {
        "aria-label": label,
        "aria-controls": "explorer-maps",
        onchange: (ev) => {
          this.filters[key] = ev.currentTarget.value;
          this.renderMaps();
        },
      });
    this.region = filter("Filter by region", "region");
    this.character = filter("Filter by driving style", "character");
    this.sortMaps = h(
      "select",
      {
        "aria-label": "Sort neighbourhoods",
        "aria-controls": "explorer-maps",
        onchange: () => {
          sortPreference.write(this.sortMaps.value);
          this.renderMaps();
        },
      },
      SORTS.map(([value, label]) => h("option", { value }, label)),
    );
    this.sortMaps.value = sortPreference.read();
    this.resetFilters = h(
      "button",
      { class: "chip-button", type: "button", hidden: true, onclick: () => this.clearFilters() },
      "Clear filters",
    );
    this.filterRow = h(
      "div",
      { id: "explorer-filters", class: "atlas-filters", hidden: true },
      h("label", {}, h("span", {}, "Region"), this.region),
      h("label", {}, h("span", {}, "Driving style"), this.character),
      h("label", {}, h("span", {}, "Order"), this.sortMaps),
      this.resetFilters,
    );
    this.filterToggle = h(
      "button",
      {
        type: "button",
        class: "icon-button",
        "aria-label": "Filter and sort neighbourhoods",
        "aria-expanded": "false",
        "aria-controls": "explorer-filters",
        "data-tip": "Filter and sort",
        onclick: () => {
          this.filterRow.hidden = !this.filterRow.hidden;
          this.filterToggle.setAttribute("aria-expanded", String(!this.filterRow.hidden));
          this.layOut();
        },
      },
      driveIcon("filter"),
    );
    this.mapsView = h("div", {
      id: "explorer-maps",
      class: "atlas-tiles",
      role: "group",
      "aria-label": "Neighbourhoods, west to east",
      tabindex: -1,
      "aria-keyshortcuts": "ArrowLeft ArrowRight Home End",
      onkeydown: (ev) => this.moveAlong(ev),
    });
    this.mapStatus = h("div", { class: "explorer-status", "aria-live": "polite", "aria-atomic": "true" });
    this.driveStatus = h("div", { class: "explorer-status", "aria-live": "polite", "aria-atomic": "true" });
    this.drivesView = h("div", { class: "explorer-drives" });
    this.backButton = h(
      "button",
      { type: "button", class: "button quiet lab-back", hidden: true, onclick: () => this.close() },
      driveIcon("back"),
      "Drive Lab",
    );
    this.place = {
      where: h("p", { class: "atlas-where" }),
      name: h("h2", { class: "atlas-name" }),
      known: h("p", { class: "atlas-known" }),
      hard: h("p", { class: "atlas-hard" }),
      facts: h("p", { class: "atlas-facts muted" }),
    };
    this.driveHere = h(
      "button",
      { type: "button", class: "button primary", onclick: () => this.goHere() },
      driveIcon("wheel"),
      h("span", {}),
    );
    this.planTrip = h(
      "button",
      { type: "button", class: "button", hidden: !this.routePlan, onclick: () => this.showPlanner() },
      driveIcon("pin"),
      h("span", {}, "Plan a route"),
    );
    this.placeView = h(
      "div",
      { class: "atlas-place" },
      Object.values(this.place),
      h("div", { class: "atlas-actions" }, this.driveHere, this.planTrip),
      h("h3", { class: "atlas-heading" }, "Suggested drives"),
      this.driveStatus,
      this.drivesView,
    );
    this.words = h("div", { class: "atlas-words" }, this.placeView, this.routePlan?.view);
    const zoom = (icon, label, act) =>
      h(
        "button",
        { type: "button", class: "icon-button", "aria-label": label, "data-tip": label, onclick: act },
        driveIcon(icon),
      );
    this.zooms = h(
      "div",
      { class: "atlas-zoom" },
      zoom("plus", "Zoom in", () => this.atlas.zoomBy(1.6)),
      zoom("minus", "Zoom out", () => this.atlas.zoomBy(1 / 1.6)),
      zoom("expand", "Show the whole neighbourhood", () => this.atlas.home && this.atlas.goTo(this.atlas.home)),
    );
    this.benchmark = h("a", { target: "_blank", rel: "noopener" }, "Benchmark this map ↗");
    this.strip = h(
      "div",
      { class: "atlas-strip" },
      h(
        "div",
        { class: "atlas-find" },
        h("label", { class: "atlas-search" }, driveIcon("search"), this.search),
        this.filterToggle,
        this.summary,
      ),
      this.filterRow,
      this.mapStatus,
      this.mapsView,
      h(
        "div",
        { class: "lab-footer" },
        h("span", {}, "Real streets, and the drive waits while you look"),
        h(
          "span",
          { class: "lab-footer-links" },
          this.benchmark,
          h(
            "a",
            { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" },
            "© OpenStreetMap contributors · ODbL",
          ),
        ),
      ),
    );
    this.view = h(
      "div",
      { class: "atlas" },
      h("div", { class: "dialog-header" }, h("h1", { class: "sr-only" }, "Explore cities"), this.backButton),
      this.atlas.canvas,
      this.words,
      this.zooms,
      this.strip,
      this.readout,
      h(
        "button",
        {
          type: "button",
          class: "button quiet lab-close",
          "aria-label": "Back to street, close Explore",
          onclick: () => this.close(),
        },
        h("span", {}, "Back to street"),
        driveIcon("close"),
      ),
    );
    this.dialog.append(this.view);
    this.sizes = globalThis.ResizeObserver && new ResizeObserver(() => this.layOut());
    for (const part of [this.dialog, this.words, this.strip]) this.sizes?.observe(part);
    this.updateFilters();
  }

  // The part of the window the map has to itself: right of the words and above the strip on a wide window,
  // above both on a tall one.
  layOut() {
    if (!this.dialog.open) return;
    const all = this.dialog.getBoundingClientRect(),
      words = this.words.getBoundingClientRect(),
      strip = this.strip.getBoundingClientRect(),
      foot = strip.height ? strip.top : all.bottom; // (a phone on its side hides the strip while planning)
    if (!all.width || !all.height) return;
    const beside = words.right < all.width * 0.7;
    this.atlas.resize(
      beside
        ? { left: words.right + 20, top: 72, right: 72, bottom: Math.max(16, all.bottom - foot + 28) }
        : { left: 16, top: 60, right: 16, bottom: Math.max(16, all.bottom - Math.min(words.top, foot) + 12) },
    );
  }

  // ---- Which neighbourhood

  entry(id = this.shown) {
    return this.maps.find((m) => m.id === id) ?? null;
  }

  // What is known of a neighbourhood so far. The one outside has its streets already.
  city(id = this.shown) {
    if (!this.cities.has(id))
      this.cities.set(id, { id, streets: id === this.map.id ? this.streets : null, drives: null });
    return this.cities.get(id);
  }

  // Shows a neighbourhood: at once from the catalogue's outline, then in full when its map is here. Its map
  // is asked for now, or with `dwell`, on the way along the strip, once somebody has stopped on it.
  look(id, { focus = false, dwell = false } = {}) {
    if (this.pendingMap) return;
    const changed = this.shown !== id;
    this.shown = id;
    for (const tile of this.mapsView.querySelectorAll("[data-map]")) {
      const on = tile.dataset.map === id;
      tile.setAttribute("aria-pressed", String(on));
      if (!on) continue;
      if (focus) tile.focus({ preventScroll: true });
      const strip = this.mapsView;
      const left = tile.offsetLeft - (strip.clientWidth - tile.offsetWidth) / 2;
      strip.scrollTo?.({ left, behavior: "instant" });
    }
    if (changed) {
      this.showWords();
      this.loadDrives({ dwell });
    } else this.renderPlace();
    this.renderAtlas();
  }

  renderAtlas() {
    const { streets } = this.city();
    const entry = this.entry();
    if (streets?.extent) this.atlas.show(this.sourceOf(this.city()));
    else if (Array.isArray(entry?.extent))
      this.atlas.show({ id: entry.id, extent: entry.extent, layers: sketchLayers(entry) });
    const name = entry?.name ?? this.map.label;
    this.atlas.canvas.setAttribute(
      "aria-label",
      `Map of ${name}. ${this.routePlan ? "Arrow keys go from corner to corner, Enter plans a route there, " : ""}plus and minus zoom.`,
    );
    this.layOut();
  }

  sourceOf(city) {
    const { streets } = city;
    city.corners ??= streets.nodes ? intersections(streets) : [];
    city.source ??= {
      id: city.id,
      extent: streets.extent,
      layers: mapLayers(streets),
      corners: this.routePlan ? city.corners : null,
      // (a spot along a street, between its corners)
      street: (x, y, within) => {
        const near = streets.nearestLane(x, y, null, within + 12);
        const name = near && near.distance <= within + 6 && nearestStreet(streets.edges, x, y, within + 12);
        return name ? { name, point: [near.point[0], near.point[1]] } : null;
      },
    };
    return city.source;
  }

  // Its streets, from the page or fetched. Resolves to the city, or null when it is no longer wanted.
  async loadStreets(id, signal) {
    const city = this.city(id);
    if (city.streets || !this.loadMap) return city;
    city.streets = await this.loadMap(id, signal);
    if (id === this.shown && this.dialog.open) this.renderAtlas();
    return city;
  }

  // Where a trip here starts: the car as it stands, or in another neighbourhood a corner near its middle.
  startOf(city) {
    if (city.id === this.map.id) return this.getStart();
    if (city.start) return city.start;
    this.sourceOf(city);
    const [x0, y0, x1, y1] = city.streets.extent;
    const gap = ({ point }) => Math.hypot(point[0] - (x0 + x1) / 2, point[1] - (y0 + y1) / 2);
    const middle = [...city.corners].sort((a, b) => gap(a) - gap(b))[0];
    city.start = startSpot(city.streets, middle ?? { point: [(x0 + x1) / 2, (y0 + y1) / 2] });
    return city.start;
  }

  // ---- Words

  // Back from the planner to the neighbourhood, with the trip kept for the next look.
  leavePlanner() {
    this.showWords({ keepTrip: true });
    this.planTrip.focus({ preventScroll: true });
  }

  showWords({ keepTrip = false } = {}) {
    if (!keepTrip) this.routePlan?.reset();
    else this.routePlan.view.hidden = true;
    this.atlas.setTrip(null);
    this.planning(false);
    this.renderPlace();
    if (this.city().streets && this.atlas.isMoved()) this.atlas.goTo(this.atlas.home);
    this.showCar();
  }

  // The car, on the map of the city it is in.
  showCar() {
    if (this.shown !== this.map.id || !this.city().streets) return;
    const { x, y, heading } = this.getStart();
    this.atlas.setTrip({ from: { point: [x, y], heading } });
  }

  renderPlace() {
    const entry = this.entry();
    const here = this.shown === this.map.id;
    const note = NEIGHBOURHOOD_NOTES[this.shown];
    const { where, name, known, hard, facts } = this.place;
    where.textContent = entry ? [entry.city, entry.province].filter(Boolean).join(", ") : "";
    name.textContent = entry?.name ?? this.map.label;
    known.textContent = note?.known ?? entry?.description ?? "";
    hard.replaceChildren(...(note ? [h("strong", {}, "The hard part"), note.hard] : []));
    facts.textContent = Object.entries(FACT)
      .slice(1)
      .map(([key, noun]) => count(entry?.stats?.[key], noun))
      .concat(entry?.area_km2 ? `${entry.area_km2.toFixed(1)} km²` : "")
      .filter(Boolean)
      .join(" · ");
    this.driveHere.querySelector("span").textContent = here ? "Drive from here" : `Drive in ${this.spoken(entry)}`;
    this.driveHere.disabled = !!this.pendingMap;
    this.planTrip.querySelector("span").textContent = this.routePlan?.to ? "Back to your trip" : "Plan a route";
    const bench = document.querySelector('meta[name="jev-demo"]') ? "bench.html" : "bench";
    this.benchmark.href = appUrl(bench, { bbox: (entry?.bbox ?? this.map.bbox).join(",") });
  }

  // What to call a neighbourhood by itself: its city, unless that has two here.
  spoken(entry) {
    if (!entry) return "this city";
    return this.maps.filter((m) => m.city === entry.city).length > 1 ? entry.name : entry.city || entry.name;
  }

  goHere() {
    if (this.shown === this.map.id) this.close();
    else this.chooseMap(this.shown);
  }

  // ---- Trips

  pick(place) {
    if (!this.routePlan || this.pendingMap) return;
    // (a trip being planned here keeps its start; one left waiting makes way for this one)
    if (this.placeView.hidden) this.routePlan.pick(place);
    else {
      this.routePlan.reset();
      this.showPlanner(place);
    }
  }

  showPlanner(to = null) {
    const city = this.planned();
    if (!city) return;
    this.planning(true);
    if (to) this.routePlan.pick(to);
    else {
      this.routePlan.open();
      this.routePlan.show(this.routePlan.marks(), { frame: this.routePlan.plans.length > 0 });
      this.routePlan.toField.input.focus();
    }
  }

  // While a trip is planned, small windows give the neighbourhoods' place to the map.
  planning(on) {
    this.placeView.hidden = on;
    this.view.toggleAttribute("data-planning", on);
    this.words.scrollTop = 0;
    this.layOut();
  }

  // The neighbourhood as the planner sees it, or null until its map is here.
  planned() {
    const city = this.city();
    if (!this.routePlan || !city.streets) return null;
    // (a trip left waiting here)
    if (this.routePlan.city?.id === city.id && (this.routePlan.from || this.routePlan.to)) return city;
    const here = city.id === this.map.id;
    const start = this.startOf(city);
    this.sourceOf(city);
    const nameAt = ([x, y]) => nearestStreet(city.streets.edges, x, y, 60) || "an unnamed street";
    const street = nameAt([start.x, start.y]);
    this.routePlan.setCity({
      ...city,
      label: here ? this.map.label : [this.entry()?.name, this.entry()?.city].filter(Boolean).join(", "),
      start: () => this.startOf(city),
      carText: here ? `The car, on ${street}` : `In the middle, on ${street}`,
      carPlace: () => ({ name: street, point: [start.x, start.y] }),
      nameAt,
    });
    return city;
  }

  // Sets off on a planned trip. From the car, on the street outside, the drive only changes its route;
  // from anywhere else a new drive begins at the start.
  async setOff({ city, from, data, end, name, suggested }) {
    if (city.id === this.map.id && !from) {
      if (suggested) {
        this.close();
        return this.onDrive(suggested);
      }
      const problem = await this.onDrive({ route: data, destination: end, title: `Drive to ${name}`, planned: true });
      if (problem) this.routePlan.status.textContent = problem;
      else this.close();
      return undefined;
    }
    const trip = tripText(from ?? this.startOf(this.city(city.id)), end);
    keepRoute(trip, data);
    return this.leave(city.id, { drive: "manual", trip });
  }

  // Arrow keys go along the strip, showing each neighbourhood as it is reached; Tab still leaves it.
  moveAlong(ev) {
    if (!STRIP_KEYS.has(ev.key) || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const tiles = [...this.mapsView.querySelectorAll("[data-map]")];
    const index = tiles.indexOf(ev.target.closest?.("[data-map]"));
    if (index < 0) return;
    ev.preventDefault();
    const next =
      tiles[
        gridMove(
          tiles.map((tile) => tile.getBoundingClientRect()),
          index,
          ev.key,
        )
      ];
    if (next && next !== tiles[index]) this.look(next.dataset.map, { focus: true, dwell: true });
  }

  updateFilters() {
    for (const [control, key, field, label] of [
      [this.region, "region", "province", "All regions"],
      [this.character, "character", "character", "All styles"],
    ]) {
      const values = [...new Set(this.maps.map((m) => m[field]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      if (!values.includes(this.filters[key])) this.filters[key] = "";
      control.replaceChildren(
        h("option", { value: "" }, label),
        ...values.map((value) => h("option", { value }, value)),
      );
      control.value = this.filters[key];
    }
  }

  async loadMaps() {
    this.mapRequest?.abort();
    const request = (this.mapRequest = new AbortController());
    this.mapsLoading = true;
    this.mapError = null;
    if (this.dialog.open) this.renderMaps();
    try {
      const data = await this.request("/api/maps", undefined, { signal: request.signal });
      if (request !== this.mapRequest) return;
      if (!Array.isArray(data?.maps)) throw new Error("The server returned an invalid map list.");
      const maps = new Map();
      for (const entry of data.maps) {
        if (typeof entry?.id === "string" && typeof entry.name === "string" && !maps.has(entry.id))
          maps.set(entry.id, entry);
      }
      this.maps = [...maps.values()];
      this.mapsLoaded = true;
      this.updateFilters();
    } catch (err) {
      if (request !== this.mapRequest || request.signal.aborted) return;
      this.mapError = err.message;
    }
    if (request !== this.mapRequest) return;
    this.mapRequest = null;
    this.mapsLoading = false;
    if (!this.dialog.open) return;
    this.renderMaps();
    this.renderPlace();
    this.renderAtlas();
    // (the strip had nothing in it to hold the focus until now)
    if (document.activeElement === this.mapsView) this.look(this.shown, { focus: true });
  }

  // ---- Coming and going

  finishClose() {
    if (!this.sessionOpen) return;
    this.sessionOpen = false;
    this.generation++;
    clearTimeout(this.dwelling);
    this.driveRequest?.abort();
    this.driveRequest = null;
    this.routePlan?.reset();
    document.body.classList.remove("menu-open");
    this.onClose();
  }

  close() {
    this.dialog.close();
    this.finishClose();
  }

  // `fromTitle`: opened from the title screen, which leaving it goes back to (ui/lab.js returnFrom).
  async open({ fromTitle = false } = {}) {
    if (this.dialog.open) return;
    // Reconcile a native close even if its queued close event has not fired yet.
    this.finishClose();
    this.onOpen();
    this.sessionOpen = true;
    this.backButton.hidden = !fromTitle;
    document.body.classList.add("menu-open");
    // (the theme may have changed since the map and the tiles were drawn)
    this.atlas.palette = null;
    this.tiles = new WeakMap();
    this.dialog.showModal();
    this.pendingMap = null;
    this.switchError = null;
    this.shown = this.map.id;
    this.planning(false);
    if (!this.mapsLoaded && !this.mapsLoading) this.loadMaps();
    this.renderMaps();
    this.look(this.shown, { focus: true });
    if (!this.dialog.contains(document.activeElement) || !this.maps.length)
      this.mapsView.focus({ preventScroll: true });
    this.showCar();
    return this.loadDrives();
  }

  // The drives suggested from the car, or from the middle of a neighbourhood that is only being looked at.
  async loadDrives({ dwell = false } = {}) {
    if (!this.dialog.open) return;
    clearTimeout(this.dwelling);
    this.driveRequest?.abort();
    const request = (this.driveRequest = new AbortController()),
      generation = ++this.generation;
    const id = this.shown,
      here = id === this.map.id;
    const stale = () => generation !== this.generation || !this.dialog.open;
    this.drives = [];
    this.drivesReason = "";
    this.driveError = null;
    this.loading = true;
    this.renderDrives();
    try {
      if (dwell && !this.city(id).streets) await new Promise((done) => (this.dwelling = setTimeout(done, DWELL_MS)));
      if (stale()) return;
      const city = await this.loadStreets(id, request.signal);
      if (stale()) return;
      if (here || !city.drives) {
        const bbox = here ? this.map.bbox : city.streets.routingBbox;
        const data = await this.request(
          "/api/drives",
          {
            bbox: bbox.join(","),
            ...(here && this.map.synthetic ? { synthetic: true } : {}),
            from: this.startOf(city),
          },
          { signal: request.signal },
        );
        if (stale()) return;
        if (!Array.isArray(data?.drives)) throw new Error("The server returned an invalid drive list.");
        city.drives = data.drives.filter(
          (drive) => drive?.route && typeof drive.title === "string" && Array.isArray(drive.destination),
        );
        // Why the server found none, when it says (the static demo does not).
        city.reason = typeof data.reason === "string" && data.reason.trim() ? data.reason.trim() : "";
      }
      this.drives = city.drives;
      this.drivesReason = city.reason;
    } catch (err) {
      if (generation !== this.generation || request.signal.aborted || !this.dialog.open) return;
      this.driveError = err.message;
    }
    if (stale()) return;
    this.driveRequest = null;
    this.loading = false;
    this.renderDrives();
  }

  // Replace only results, so asynchronous requests never replace an active search control.
  render() {
    this.renderMaps();
    this.renderDrives();
  }

  sorted(maps) {
    const sort = this.sortMaps.value;
    const west = (m) => WEST_TO_EAST.get(m.id) ?? WEST_TO_EAST.size;
    if (sort === "west") return maps.sort((a, b) => west(a) - west(b));
    if (sort === "catalog") return maps;
    return maps.sort(
      (a, b) => String(a[sort] || "").localeCompare(b[sort] || "") || String(a.name || "").localeCompare(b.name || ""),
    );
  }

  renderMaps({ typing = false } = {}) {
    const visible = this.sorted(filterMaps(this.maps, this.filters)),
      cityCount = new Set(visible.map((m) => m.city)).size;
    this.resetFilters.hidden = !visible.length || !Object.values(this.filters).some(Boolean);
    this.filterToggle.classList.toggle("is-on", !!(this.filters.region || this.filters.character));
    this.summary.textContent = this.maps.length
      ? `${visible.length} of ${this.maps.length} neighbourhoods · ${cityCount} ${cityCount === 1 ? "city" : "cities"}`
      : "";
    this.mapsView.setAttribute("aria-busy", String(this.mapsLoading || !!this.pendingMap));
    this.mapStatus.replaceChildren();
    if (this.mapsLoading && !this.maps.length)
      this.mapStatus.append(h("p", { class: "explorer-loading" }, "Loading real street maps…"));
    else if (this.mapError)
      this.mapStatus.append(
        this.errorState("Could not load the map catalog.", this.mapError, "Retry maps", () => this.loadMaps()),
      );
    else if (this.switchError)
      this.mapStatus.append(
        this.errorState("Could not open this neighbourhood.", this.switchError, "Try again", () => this.failed()),
      );
    else if (this.pendingMap)
      this.mapStatus.append(
        h("p", { class: "explorer-loading" }, `Opening ${this.entry(this.pendingMap)?.name || "neighbourhood"}…`),
      );
    else this.announceSummary(typing);
    const active = document.activeElement?.dataset?.map;
    this.mapsView.replaceChildren(
      ...(visible.length
        ? visible.map((m) => this.tile(m))
        : this.mapsLoading || this.mapError
          ? []
          : [
              h(
                "div",
                { class: "explorer-empty" },
                h("strong", {}, this.maps.length ? "No neighbourhoods match your search." : "No maps available yet."),
                h(
                  "button",
                  { class: "button", onclick: () => (this.maps.length ? this.clearFilters() : this.loadMaps()) },
                  this.maps.length ? "Clear filters" : "Retry maps",
                ),
              ),
            ]),
    );
    if (active)
      [...this.mapsView.querySelectorAll("[data-map]")]
        .find((node) => node.dataset.map === active)
        ?.focus({ preventScroll: true });
  }

  // The result count for screen readers: while typing, only once the typing pauses, so each key
  // press does not interrupt the reader with a new count.
  announceSummary(typing) {
    clearTimeout(this.announceTimer);
    const say = () => {
      this.announceTimer = null;
      if (this.mapsLoading || this.mapError || this.switchError || this.pendingMap) return;
      this.mapStatus.replaceChildren(h("span", { class: "sr-only" }, this.summary.textContent));
    };
    if (typing) this.announceTimer = setTimeout(say, ANNOUNCE_DELAY_MS);
    else say();
  }

  clearFilters() {
    this.filters = { query: "", region: "", character: "" };
    this.search.value = "";
    this.region.value = "";
    this.character.value = "";
    this.renderMaps();
    this.search.focus();
  }

  renderDrives() {
    this.drivesView.setAttribute("aria-busy", String(this.loading));
    this.driveStatus.replaceChildren();
    if (this.loading) this.driveStatus.append(h("p", { class: "explorer-loading" }, "Finding good routes…"));
    else if (this.driveError)
      this.driveStatus.append(
        this.errorState("Could not find suggested drives.", this.driveError, "Retry drives", () => this.loadDrives()),
      );
    this.drivesView.replaceChildren(
      ...(this.loading || this.driveError
        ? []
        : this.drives.length
          ? this.drives.map((d) => this.driveRow(d))
          : [
              h(
                "p",
                { class: "muted" },
                this.drivesReason
                  ? `No suggested routes: ${this.drivesReason}. Choose a destination on the minimap.`
                  : "No suggested routes from this position. Return to a lane or choose a destination on the minimap.",
              ),
            ]),
    );
  }

  errorState(title, detail, action, retry) {
    return h(
      "div",
      { class: "explorer-error" },
      h("div", {}, h("strong", {}, title), h("p", {}, detail)),
      h("button", { type: "button", class: "button", onclick: retry }, action),
    );
  }

  // Leaves for another neighbourhood, whose street a new page builds, or for this one from another start: a new
  // drive on the street already open.
  async leave(id, also = {}) {
    if (this.pendingMap) return;
    const generation = this.generation;
    this.pendingMap = id;
    this.switchError = null;
    this.renderMaps();
    this.renderPlace();
    try {
      const changed = await this.onMap(id, also);
      if (changed === false) throw new Error("Choose another neighbourhood or try again.");
    } catch (err) {
      if (generation !== this.generation) return;
      this.pendingMap = null;
      this.failed = () => this.leave(id, also);
      this.switchError = err.message;
      if (!this.dialog.open) return;
      this.renderMaps();
      this.renderPlace();
    }
  }

  // The page came back from the browser's back/forward cache after leaving for another street: choose again.
  stay() {
    if (!this.pendingMap) return;
    this.pendingMap = null;
    if (!this.dialog.open) return;
    this.renderMaps();
    this.renderPlace();
  }

  async chooseMap(id) {
    if (id === this.map.id || !this.maps.some((map) => map.id === id)) return;
    return this.leave(id, { drive: "manual" });
  }

  tile(m) {
    const current = m.id === this.map.id;
    let canvas = this.tiles.get(m);
    if (!canvas) {
      canvas = h("canvas", { width: TILE[0], height: TILE[1], "aria-hidden": "true" });
      drawTile(canvas, m);
      this.tiles.set(m, canvas);
    }
    return h(
      "button",
      {
        type: "button",
        class: "city-card",
        "data-map": m.id,
        "aria-pressed": String(m.id === this.shown),
        "aria-current": current ? "location" : null,
        "aria-label": `${m.name}, ${m.city}. ${m.character || "Street map"}.${current ? " The car is here." : ""}`,
        "aria-disabled": this.pendingMap ? "true" : null,
        onclick: () => this.look(m.id),
      },
      canvas,
      h("strong", {}, m.city),
      h("span", {}, m.name),
    );
  }

  driveRow(d) {
    const { routePlan } = this;
    const route = routePlan && this.city().streets ? routePlan.build(d.route, this.city().streets) : null;
    return h(
      "button",
      {
        type: "button",
        class: "mission-card",
        "data-drive": d.id,
        onclick: () => {
          if (routePlan && this.planned()) {
            this.planning(true);
            routePlan.suggest(d);
            return;
          }
          this.close();
          this.onDrive(d);
        },
      },
      h("strong", {}, d.title),
      Number.isFinite(d.length_m) && h("span", { class: "muted" }, distanceText(d.length_m)),
      route ? difficultyTag(routeDifficulty(routeFacts(route))) : h("span", { class: "difficulty" }, d.difficulty),
    );
  }
}

const count = (number, label) =>
  Number.isFinite(number) ? `${number.toLocaleString()} ${label}${number === 1 ? "" : "s"}` : "";

// A neighbourhood's own shape, small: its streets, water and parks from the catalogue's outline.
function drawTile(canvas, map) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !Array.isArray(map.extent) || map.extent.length !== 4 || !map.extent.every(Number.isFinite)) return;
  const pad = canvas.width * 0.04;
  const view = fitView(map.extent, canvas.width, canvas.height, { left: pad, top: pad, right: pad, bottom: pad });
  const palette = readPalette(getComputedStyle(document.documentElement));
  paintStreets(
    ctx,
    sketchLayers(map),
    view,
    { ...palette, minor: palette.major, major: palette.text },
    { marks: false },
  );
}
