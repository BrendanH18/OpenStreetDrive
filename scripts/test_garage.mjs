// The garage's words, figures and drawings: how each car feels and compares, which way the turntable faces
// and where the keys take it (ui/garage.js), and the side view shown where there is no 3D
// (render/car-profile.js). The turntable itself is checked in a browser (scripts/test_browser_pages.py).
// node --experimental-default-type=module scripts/test_garage.mjs
import "./render_actor_test_support.mjs";
import { VEHICLE_MODELS } from "../static/js/sim/vehicle-models.js";
import { FEEL, FIRST_TURN, driveShare, facing, garageFigures, turnFor } from "../static/js/ui/garage.js";
import assert from "./safe_assert.mjs";

const { PROFILE_M, carProfile } = await import("../static/js/render/car-profile.js");

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};
const find = (id) => VEHICLE_MODELS.find((model) => model.id === id);

test("every car has a line on how it feels, and no two share one", () => {
  assert.deepEqual(Object.keys(FEEL).sort(), VEHICLE_MODELS.map((model) => model.id).sort());
  assert.equal(new Set(Object.values(FEEL)).size, VEHICLE_MODELS.length);
  for (const line of Object.values(FEEL)) assert.ok(/^[A-Z].*\.$/.test(line) && line.length <= 90, line);
});

test("what the lines claim is what the physics has", () => {
  const most = (value) => [...VEHICLE_MODELS].sort((a, b) => value(b) - value(a))[0].id;
  // ("The least power here", "Low, light and strong, driven from the back", "Big and heavy")
  assert.equal(
    most((m) => -m.spec.power),
    "compact",
  );
  assert.equal(
    most((m) => -m.height),
    "sport",
  );
  assert.ok(find("sport").spec.driveFront === 0 || driveShare(find("sport")).front < 0.5);
  assert.equal(
    most((m) => m.spec.mass),
    "pickup",
  );
  assert.equal(
    most((m) => m.spec.length),
    "pickup",
  );
  for (const id of ["wagon", "suv"]) assert.ok(/^All four, \d+% front$/.test(driveShare(find(id)).text), id);
});

test("the bars start at zero, share one scale and mark the other five cars", () => {
  for (const model of VEHICLE_MODELS) {
    const figures = garageFigures(model, VEHICLE_MODELS);
    assert.deepEqual(
      figures.map((figure) => figure.id),
      ["length", "power", "mass"],
    );
    for (const { share, others } of figures) {
      assert.equal(others.length, VEHICLE_MODELS.length - 1);
      assert.equal(Math.max(share, ...others), 1);
      assert.ok(Math.min(share, ...others) > 0.2);
    }
    const length = figures[0];
    assert.equal(length.text, `${model.spec.length.toFixed(2)} m`);
    const longest = Math.max(...VEHICLE_MODELS.map((m) => m.spec.length));
    assert.ok(Math.abs(length.share - model.spec.length / longest) < 1e-9);
  }
});

test("the wheels that drive are named, with the front's share", () => {
  assert.deepEqual(driveShare({ spec: { driveFront: 1 } }), { front: 1, text: "Front wheels" });
  assert.deepEqual(driveShare({ spec: { driveFront: 0 } }), { front: 0, text: "Rear wheels" });
  assert.deepEqual(driveShare({ spec: { driveFront: 0.6 } }), { front: 0.6, text: "All four, 60% front" });
  assert.equal(driveShare({ spec: {} }).text, "Front wheels");
});

test("the way the car faces is said in words all the way round", () => {
  assert.equal(facing(0), "right side");
  assert.equal(facing(90), "rear");
  assert.equal(facing(180), "left side");
  assert.equal(facing(270), "front");
  assert.equal(facing(FIRST_TURN), "right side and front");
  assert.equal(facing(-90), facing(270));
  assert.equal(facing(350), facing(0));
  const all = new Set(Array.from({ length: 72 }, (_, i) => facing(i * 5)));
  assert.equal(all.size, 8);
});

test("keys turn the car in steps and wrap; other keys are left alone", () => {
  assert.equal(turnFor("ArrowRight", 350), 5);
  assert.equal(turnFor("ArrowLeft", 5), 350);
  assert.equal(turnFor("ArrowUp", 0), 15);
  assert.equal(turnFor("PageDown", 30), 345);
  assert.equal(turnFor("Home", 123), FIRST_TURN);
  assert.equal(turnFor("End", 0), (FIRST_TURN + 180) % 360);
  for (const key of ["Tab", "Escape", "Enter", "a", "toString"]) assert.equal(turnFor(key, 10), null, key);
  let turn = 0;
  for (let i = 0; i < 24; i++) turn = turnFor("ArrowRight", turn);
  assert.equal(turn, 0);
});

test("every car has a drawing that fits its room, on the ground, at the scale the others have", () => {
  const drawings = new Set();
  for (const model of VEHICLE_MODELS) {
    const profile = carProfile(model);
    const points = [...`${profile.body}${profile.cabin}${profile.glass.join("")}`.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)];
    const xs = points.map((p) => Number(p[1])),
      ys = points.map((p) => Number(p[2]));
    assert.ok([...xs, ...ys].every(Number.isFinite), model.id);
    assert.ok(Math.min(...xs) >= 0 && Math.max(...xs) <= PROFILE_M.width, `${model.id} is wider than its room`);
    assert.ok(Math.min(...ys) >= 0 && Math.max(...ys) <= PROFILE_M.height, `${model.id} is taller than its room`);
    assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - model.spec.length) < 0.1, `${model.id} is not to scale`);
    assert.equal(profile.wheels.length, 2);
    for (const wheel of profile.wheels) assert.ok(Math.abs(wheel.y + wheel.r - (PROFILE_M.height - 0.02)) < 0.002);
    assert.ok(profile.glass.length >= 1, model.id);
    drawings.add(profile.body);
  }
  assert.equal(drawings.size, VEHICLE_MODELS.length);
});

console.log(`${passed} passed`);
