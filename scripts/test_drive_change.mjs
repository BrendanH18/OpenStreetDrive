import "./render_actor_test_support.mjs";
import assert, { same } from "./safe_assert.mjs";
import { test } from "./named_checks.mjs";

const THREE = await import("three");
const { challengeById, CHALLENGES } = await import("../static/js/lab/challenges.js");
const { driveKey, driveOnStreet, readDrive } = await import("../static/js/ui/drive-address.js");
const { DriveStage } = await import("../static/js/render/drive-stage.js");
const { setRoadDetail, withRoadDetail } = await import("../static/js/render/road-surface.js");
const { shareActorResources } = await import("../static/js/render/actor-resources.js");
const { homeLightSamples } = await import("../static/js/render/home-lights.js");
const { laterGroup } = await import("../static/js/render/precompile.js");

const door = CHALLENGES.find(({ map }) => map === "kitsilano"),
  away = CHALLENGES.find(({ map }) => map !== "kitsilano");
const NPCS = 40;
const key = (search) => driveKey(readDrive(search), NPCS);

test("an address says which drive it is", () => {
  const challenge = readDrive(`?challenge=${door.id}&drive=rules&seed=3&weather=snow`);
  same(challenge.challenge === challengeById(door.id), true);
  same(challenge.mapQuery, "kitsilano");
  same(challenge.params.get("weather"), door.weather); // (a challenge keeps its own conditions)
  same(challenge.params.get("drive"), "rules");
  const free = readDrive("?map=toronto&seed=3&car=pickup");
  same(
    [free.challenge, free.watch, free.showcase, free.trip].every((part) => part === null),
    true,
  );
  same(free.mapQuery, "toronto");
  same(free.garage.vehicle.id, "pickup");
  same(readDrive("?bbox=1,2,3,4&map=toronto").mapQuery, "1,2,3,4");
  same(typeof readDrive("?showcase=crossing").showcase, "function");
  same(readDrive("?showcase=crossing").mapQuery, "kitsilano");
  assert.throws(() => readDrive("?challenge=nothing-like-it"), /Unknown challenge/);
});

test("the same drive by another address, driver or paint is one drive, and a setting makes another", () => {
  same(key(`?challenge=${door.id}&drive=rules`), key(`?challenge=${door.id}&drive=manual&quality=low`));
  assert.notEqual(key(`?challenge=${door.id}`), key(`?challenge=${away.id}`));
  same(key("?map=kitsilano"), key(`?map=kitsilano&seed=1&traffic=${NPCS}&weather=dry&drive=rules&paint=1f5fd6`));
  same(key("?time=afternoon"), key("?time=15:30"));
  same(key("?time=dawn"), key("?time=7.1"));
  assert.notEqual(key("?time=8.99999"), key("?time=morning"), "08:59 and 09:00 start different drives");
  same(key("?units=mph&stats=1"), key("?"));
  for (const change of [
    "seed=2",
    "traffic=8",
    "weather=rain",
    "time=night",
    "clock=60",
    "weekday=2",
    "car=pickup",
    "school=0",
  ])
    assert.notEqual(key(`?map=kitsilano&${change}`), key("?map=kitsilano"), change);
});

test("the open street has a drive on its own map, asked for in the way the page was", () => {
  const startup = ["stats", "adaptive", "touch", "units", "modules", "pseudo"];
  const here = {
    path: "http://localhost:8322/",
    streets: new Set(["", "kitsilano"]),
    page: Object.fromEntries(startup.map((name) => [name, null])),
    quality: (params) => params.get("quality") !== "ultra",
  };
  const has = (address, more = {}) => driveOnStreet(address, { ...here, ...more }) !== null;
  for (const address of [
    "/",
    "/?seed=9&weather=snow",
    `http://localhost:8322/?challenge=${door.id}&drive=manual`,
    "/?map=kitsilano&quality=low",
  ])
    same(has(address), true, address);
  for (const address of [
    "/arena",
    "http://elsewhere.example/?seed=9",
    "/?map=toronto",
    `/?challenge=${away.id}`,
    "/?challenge=nothing-like-it",
    "/?check=1",
    "/?map=kitsilano&explore=1",
    "/?quality=ultra",
    "/?replay=1", // (no drive is saved for it here, and the page it opens says so)
    ...startup.map((name) => `/?${name}=1`),
  ])
    same(has(address), false, address);
  same(has("/?stats=1", { page: { ...here.page, stats: "1" } }), true);
  same(has("/", { page: { ...here.page, stats: "1" } }), false);
});

// What a geometry, material, texture or mesh frees is counted as it goes.
const watched = (resource, freed) => {
  resource.addEventListener("dispose", () => freed.push(resource.name));
  return resource;
};

test("a drive takes away what it added, by any way in, and nothing of the street", () => {
  const scene = new THREE.Scene(),
    scenery = [];
  const view = {
    scene,
    addScenery(object) {
      scenery.push(object);
      scene.add(object);
    },
  };
  const street = new THREE.Group();
  scene.add(street);
  const stage = new DriveStage(view);
  const [car, left, planted, own] = [new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group()];
  stage.scene.add(car, left);
  same(stage.scene.children === scene.children, true); // (the same scene to look at)
  stage.addScenery(planted);
  same(scenery.length, 1);
  const before = scene.children.length;
  scene.add(own);
  same(stage.adopt(before).length, 1);
  stage.scene.remove(left); // (a car that drove off)
  same(stage.objects.size, 3);
  scene.add(left); // (and the street has it now)
  stage.clear();
  same(scene.children.map((child) => [street, left].indexOf(child)).join(), "0,1");
  same(stage.objects.size, 0);
  // (nothing is remembered of what the next drive does)
  scene.remove(left);
  new DriveStage(view).scene.add(car);
  same(stage.objects.size, 0);
});

test("what a drive held is freed once, but for what is shared or still drawn with", () => {
  const freed = [];
  const geometry = (name) => watched(Object.assign(new THREE.BufferGeometry(), { name }), freed);
  const material = (name) => watched(Object.assign(new THREE.MeshBasicMaterial(), { name }), freed);
  const [own, both, everyone] = [geometry("own shape"), geometry("both drives'"), geometry("every car's")];
  const [paint, asphalt, glass] = [material("own paint"), material("the street's"), material("shared glass")];
  shareActorResources([everyone, glass]);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(both, asphalt));
  const root = new THREE.Group();
  root.add(new THREE.Mesh(own, paint), new THREE.Mesh(own, [paint, glass]), new THREE.Mesh(both, asphalt));
  root.add(new THREE.Mesh(everyone, glass), new THREE.Sprite(material("a lamp's glow")));
  const many = watched(
    Object.assign(new THREE.InstancedMesh(geometry("instance shape"), paint, 2), { name: "instances" }),
    freed,
  );
  const markings = withRoadDetail(material("markings"));
  const batch = new THREE.BatchedMesh(2, 6, 6, markings);
  watched(Object.assign(batch.geometry, { name: "batch shape" }), freed);
  withRoadDetail(asphalt);
  root.add(many, batch);
  const waiting = material("compiled ahead");
  const samples = homeLightSamples();
  for (const sample of samples) watched(sample.material, freed);
  const view = { scene, later: laterGroup([...samples, new THREE.Mesh(own.clone(), waiting)]) };
  root.add(new THREE.Mesh(new THREE.BufferGeometry(), waiting));
  const stage = new DriveStage(view);
  stage.scene.add(root);
  const free = stage.clear();
  same(root.parent, null);
  same(freed.length, 0); // (not before the next drive is there: it may draw with the same)
  const next = new THREE.Mesh(new THREE.BufferGeometry(), paint);
  scene.add(next);
  view.later = laterGroup([new THREE.Mesh(own.clone(), waiting), ...homeLightSamples()]);
  free();
  same(
    freed.sort().join(),
    "Porch light,Window spill,a lamp's glow,batch shape,instance shape,instances,markings,own shape",
  );
  const retired = markings.version;
  for (const quality of ["low", "high"]) {
    const live = asphalt.version;
    setRoadDetail(quality);
    same(markings.version, retired);
    same(asphalt.version, live + 1);
  }
});

const { load } = await import("./drive_lab_maps.mjs");
const { mountFeatureViews } = await import("../static/js/render/feature-views.js");
const { World } = await import("../static/js/sim/world.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
// (between them these two streets have what Kitsilano has not: bus lanes, contraflow lanes and crossovers)
for (const city of ["montreal", "ottawa"]) {
  const map = await load(city);
  test(`the next drive in ${city} leaves no picture of the last one's features behind`, () => {
    const scene = new THREE.Scene(),
      painted = new Set(),
      seen = new Set();
    const view = { scene, camera: new THREE.PerspectiveCamera(), addScenery: (object) => scene.add(object) };
    const drive = () => {
      const { world: options } = freeDriveOptions(new URLSearchParams(), { hour: 8 });
      const stage = new DriveStage(view);
      const views = mountFeatureViews(view, new World(map, { seed: 1, ...options }), stage);
      scene.traverse((object) => {
        for (const material of [object.material].flat())
          for (const texture of Object.values(material ?? {}))
            if (texture?.isTexture && !seen.has(texture)) {
              seen.add(texture);
              painted.add(texture);
              texture.addEventListener("dispose", () => painted.delete(texture));
            }
      });
      const free = stage.clear();
      views.end();
      free();
      return painted.size;
    };
    const first = drive();
    same(seen.size > 0, true);
    same(drive(), first);
  });
}

process.exit(0);
