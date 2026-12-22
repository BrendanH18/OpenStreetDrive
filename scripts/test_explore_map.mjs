// Explore without a browser: the names and the route on its map (render/street-map.js), moving from corner
// to corner (ui/atlas-map.js), finding a corner by name (ui/place-field.js), what a route asks of its driver
// (ui/route-brief.js), where a trip starts and the address that carries it (ui/trip-link.js), and a note
// for every neighbourhood there is (ui/neighbourhoods.js).
// node --experimental-default-type=module scripts/test_explore_map.mjs
import assert from "./safe_assert.mjs";

const { load, names } = await import("./drive_lab_maps.mjs");
const { browserRoute } = await import("../static/js/demo/routing.js");
const { Route } = await import("../static/js/map/route.js");
const { CHEVRON, fitView, placeNames, routeStrokes, shortStreet, streetPixels, toMetres, toPixels, zoomView } =
  await import("../static/js/render/street-map.js");
const { nextCorner } = await import("../static/js/ui/atlas-map.js");
const { intersections } = await import("../static/js/ui/explorer-route-plan.js");
const { NEIGHBOURHOOD_NOTES } = await import("../static/js/ui/neighbourhoods.js");
const { matchPlaces } = await import("../static/js/ui/place-field.js");
const { distanceText, routeDifficulty, routeFacts, routeMinutes } = await import("../static/js/ui/route-brief.js");
const { keepRoute, keptRoute, plannedTrip, startAt, startSpot, tripText } = await import(
  "../static/js/ui/trip-link.js"
);
const { World } = await import("../static/js/sim/world.js");

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};
const near = (a, b, within = 1e-6) => Math.abs(a - b) <= within;

test("a view fits the whole neighbourhood into the clear part of the window, and zooms about a point", () => {
  const insets = { left: 400, top: 60, right: 40, bottom: 200 };
  const extent = [-500, -300, 700, 450];
  const view = fitView(extent, 1440, 900, insets);
  const [left, foot] = toPixels(view, [extent[0], extent[1]]);
  const [right, head] = toPixels(view, [extent[2], extent[3]]);
  assert.ok(left >= 400 - 1e-6 && right <= 1400 + 1e-6 && head >= 60 - 1e-6 && foot <= 700 + 1e-6);
  const at = [812, 333];
  const ground = toMetres(view, at);
  const closer = zoomView(view, 2.5, at);
  assert.ok(near(closer.scale, view.scale * 2.5));
  assert.ok(
    toMetres(closer, at).every((v, i) => near(v, ground[i])),
    "the ground under the pointer stays there",
  );
});

test("a street is drawn at its width, and never too thin to see", () => {
  assert.equal(streetPixels(1, 10, 2), 16);
  assert.equal(streetPixels(1, 8, 0.01), 1);
  assert.ok(streetPixels(3, 14, 0.01) > streetPixels(1, 14, 0.01));
});

test("street names are written short, and a name that is all short words keeps them", () => {
  assert.equal(shortStreet("West 4th Avenue"), "W 4th Ave");
  assert.equal(shortStreet("Spring Garden Road"), "Spring Garden Rd");
  assert.equal(shortStreet("West Street"), "West Street");
  assert.equal(shortStreet(null), "");
});

test("names never cover one another, stay in view and are never upside down", () => {
  const street = (text, pts, rank = 1) => {
    const cum = [0];
    for (let i = 1; i < pts.length; i++)
      cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { kind: "street", text, rank, pts, cum, length: cum.at(-1) };
  };
  const list = [
    street(
      "Main",
      [
        [0, 200],
        [400, 200],
      ],
      3,
    ),
    street("Backwards", [
      [400, 100],
      [0, 100],
    ]),
    street("Over Main", [
      [150, 203],
      [250, 203],
    ]),
    street("Up", [
      [60, 0],
      [60, 400],
    ]),
    street("Short", [
      [300, 300],
      [310, 300],
    ]),
  ];
  const view = fitView([0, 0, 400, 400], 400, 400);
  const width = (text, size) => text.length * size * 0.6;
  const placed = placeNames(list, view, width);
  const texts = placed.map((name) => name.text);
  assert.ok(texts.includes("Main") && texts.includes("Backwards") && texts.includes("Up"));
  assert.ok(!texts.includes("Over Main"), "a name that would lie on another is left out");
  assert.ok(!texts.includes("Short"), "a street too short for its name goes without");
  for (const { x, y, angle } of placed) {
    assert.ok(Math.cos(angle) > -0.03, "no name reads upside down");
    assert.ok(x > 0 && y > 0 && x < 400 && y < 400);
  }
  const main = placed.find((name) => name.text === "Main");
  const clear = placeNames(list, view, width, { keep: [[main.x, main.y, 30]] });
  assert.ok(
    clear.every((name) => Math.hypot(name.x - main.x, name.y - main.y) > 30),
    "names keep off the route",
  );
});

test("a route's line breaks at a turn for its chevrons, which point the way it goes on", () => {
  const pts = [
    [0, 0],
    [100, 0],
    [100, 100],
  ];
  const cum = [0, 100, 200];
  const view = { scale: 1, ox: 0, oy: 100, width: 100, height: 100 };
  const { lines, chevrons } = routeStrokes(pts, cum, [100], view);
  assert.equal(lines.length, 2);
  assert.equal(chevrons.length, CHEVRON.count);
  for (const [x, , angle] of chevrons) assert.ok(near(x, 100) && near(angle, -Math.PI / 2));
  // (two turns with no room between them keep a plain line at the first)
  assert.equal(routeStrokes(pts, cum, [100, 110], view).chevrons.length, CHEVRON.count);
  assert.equal(routeStrokes(pts, cum, [100], view, 150).lines.length, 1, "a turn already made is not drawn");
});

test("arrow keys go to the nearest corner that way", () => {
  const corner = (id, x, y) => ({ id, point: [x, y] });
  const corners = [corner("east", 100, 8), corner("far", 190, 0), corner("north", 5, 90), corner("aside", 40, 90)];
  const go = (key) => nextCorner(corners, [0, 0], key)?.id ?? null;
  assert.equal(go("ArrowRight"), "east");
  assert.equal(go("ArrowUp"), "north");
  assert.equal(go("ArrowLeft"), null);
  assert.equal(go("Enter"), null);
  assert.equal(nextCorner(corners, null, "ArrowUp"), null);
});

test("a corner is found by any of its words, whatever the accents", () => {
  const places = [
    "Arbutus Street & West 4th Avenue",
    "Rue Rachel & Rue Saint-André",
    "West 4th Avenue & Yew Street",
  ].map((name) => ({ name }));
  const found = (typed) => matchPlaces(places, typed).map((place) => place.name);
  assert.deepEqual(found("4th yew"), ["West 4th Avenue & Yew Street"]);
  assert.deepEqual(found("andre"), ["Rue Rachel & Rue Saint-André"]);
  assert.deepEqual(found("west"), ["Arbutus Street & West 4th Avenue", "West 4th Avenue & Yew Street"]);
  assert.deepEqual(found("  "), []);
  assert.deepEqual(found("yew arbutus"), []);
});

test("a trip survives its address, and a broken one is no trip", () => {
  const text = tripText({ x: 12.34, y: -5.06, heading: Math.PI / 2 }, [300.04, -80]);
  assert.equal(text, "12.3,-5.1,90,300,-80");
  const trip = plannedTrip(new URLSearchParams({ trip: text }));
  assert.ok(near(trip.from.x, 12.3) && near(trip.from.heading, Math.PI / 2));
  assert.deepEqual(trip.to, [300, -80]);
  for (const broken of ["", "1,2,3", "1,2,3,4,x", "1,2,3,4,", "1,2,3,4,1e9", "1,2,3,4,Infinity"])
    assert.equal(plannedTrip(new URLSearchParams({ trip: broken })), null, broken);
});

test("the route picked for a trip goes along with it, and with no other trip", () => {
  const items = new Map();
  const storage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
  assert.equal(keptRoute("1,2,3,4,5", "15:30", storage), null);
  keepRoute("1,2,3,4,5", { edges: ["e3", "e9"] }, storage);
  assert.equal(keptRoute("1,2,3,4,6", "15:30", storage), null);
  assert.equal(keptRoute("1,2,3,4,5", "15:30", storage).edges.join(), "e3,e9");
  // again after a reload, but not at another hour
  assert.equal(keptRoute("1,2,3,4,5", "15:30", storage).edges.join(), "e3,e9");
  assert.equal(keptRoute("1,2,3,4,5", "08:00", storage), null);
  const full = {
    getItem: () => "{",
    setItem: () => {
      throw new Error("full");
    },
  };
  keepRoute("1,2,3,4,5", { edges: [] }, full);
  assert.equal(keptRoute("1,2,3,4,5", "15:30", full), null);
});

test("a route's difficulty follows what it asks, and says why", () => {
  const quiet = { metres: 300, turns: 0, lights: 0, stops: 0, allWay: 0, yields: 0, giveWay: 0, leftsAcross: 0 };
  Object.assign(quiet, { zones: 0, railway: 0 });
  assert.equal(routeDifficulty(quiet).level, "easy");
  assert.equal(routeDifficulty(quiet).reasons.length, 1);
  const lefts = routeDifficulty({ ...quiet, turns: 3, leftsAcross: 3, stops: 1 });
  assert.equal(lefts.level, "medium");
  assert.equal(lefts.reasons[0], "3 left turns across traffic without a light");
  const long = routeDifficulty({ ...quiet, metres: 2400, turns: 5, leftsAcross: 3, stops: 4, lights: 6, railway: 1 });
  assert.equal(long.level, "hard");
  assert.ok(long.score > lefts.score && long.reasons.length === 2);
});

test("distances read as people say them", () => {
  assert.equal(distanceText(358), "360 m");
  assert.equal(distanceText(994), "990 m");
  assert.equal(distanceText(1240), "1.2 km");
});

test("every neighbourhood has a note of its own, for what it is known for and what is hard there", () => {
  assert.deepEqual(Object.keys(NEIGHBOURHOOD_NOTES).sort(), Object.keys(names).sort());
  const said = new Set();
  for (const [id, { known, hard }] of Object.entries(NEIGHBOURHOOD_NOTES)) {
    assert.ok(known.length > 20 && known.length < 140, `${id}: a line or two`);
    assert.ok(hard.length > 20 && hard.length < 140, `${id}: a line or two`);
    said.add(known).add(hard);
  }
  assert.equal(said.size, 2 * Object.keys(names).length);
});

// Trips between far corners of three maps: each starts on a street, routes, and is rated.
for (const name of ["kitsilano", "montreal", "halifax"]) {
  const map = load(name);
  test(`${name}: a trip from any of its corners starts on a street and can be rated`, () => {
    const corners = intersections(map);
    assert.ok(corners.length > 50);
    assert.equal(new Set(corners.map((corner) => corner.name)).size, corners.length, "no two corners share a name");
    // (corners of the same two streets are told apart in words, in the order they lie)
    const again = corners.filter(({ name }) => name.endsWith(")"));
    assert.ok(again.length > 0);
    for (const { name } of again)
      assert.match(name, /\((north|south|west|east|middle|\d+(st|nd|rd|th) from the (north|west))\)$/);
    const at = (name) => corners.find((corner) => corner.name === name)?.point;
    for (const { name, point } of again.filter((corner) => corner.name.endsWith("(north)")))
      assert.ok(point[1] >= at(name.replace("(north)", "(south)"))[1], name);
    for (const { name, point } of again.filter((corner) => corner.name.endsWith("(west)")))
      assert.ok(point[0] <= at(name.replace("(west)", "(east)"))[0], name);
    let routed = 0;
    for (let i = 0; i < 12; i++) {
      const from = corners[(i * 17) % corners.length],
        to = corners[(i * 31 + 40) % corners.length];
      if (from.id === to.id) continue;
      const start = startSpot(map, from, to.point);
      assert.ok(start && Math.hypot(start.x - from.point[0], start.y - from.point[1]) < 60, `${from.name}: no start`);
      const data = browserRoute(map, start, { x: to.point[0], y: to.point[1] });
      if (!data) continue;
      routed++;
      const route = new Route(data, map);
      const facts = routeFacts(route);
      assert.equal(facts.turns, route.turns.length);
      assert.ok(facts.allWay <= facts.stops && facts.leftsAcross <= facts.turns);
      assert.ok(routeMinutes(route, facts) >= 1);
      assert.ok(["easy", "medium", "hard"].includes(routeDifficulty(facts).level));
    }
    assert.ok(routed >= 9, `only ${routed} of 12 trips had a route`);
  });
}

test("a trip puts the car down where it starts, facing its way, and nowhere when the map has no such street", () => {
  const map = load("kitsilano");
  const world = new World(map, { parked: 0, pedestrians: 0 });
  const [from, to] = [intersections(map)[20], intersections(map)[70]];
  const start = startSpot(map, from, to.point);
  assert.equal(startAt(world, map, { from: start }), true);
  assert.ok(Math.hypot(world.ego.x - start.x, world.ego.y - start.y) < 12);
  const off = Math.atan2(Math.sin(world.ego.psi - start.heading), Math.cos(world.ego.psi - start.heading));
  assert.ok(Math.abs(off) < 0.35);
  const { x, y } = world.ego;
  assert.equal(startAt(world, map, { from: { x: 90000, y: 90000, heading: 0 } }), false);
  assert.ok(world.ego.x === x && world.ego.y === y);
});

console.log(`${passed} passed`);
process.exit(0);
