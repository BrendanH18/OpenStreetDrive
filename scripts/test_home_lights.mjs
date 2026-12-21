// node --experimental-default-type=module scripts/test_home_lights.mjs
// Residential streets at night (render/home-lights.js, render/night-lights.js facadeLit): the porch
// lamps buildings.js records are the lit ones it draws, each lighting its own porch; the window
// spill seeds its rooms as the facade shader does (a copy this check holds to the original), so
// only lit windows spill, on the walls that face a street; both are hidden by day and cost no draw,
// and Low leaves out the spill; and walls, trim, hedges and trunks take the facade lamps, as many
// as the quality preset allows (Low half of High's).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KITSILANO, loadMap, patched, THREE } from "./k2_render_world_env.mjs";

const B = await import("../static/js/render/buildings.js");
const H = await import("../static/js/render/home-lights.js");
const N = await import("../static/js/render/night-lights.js");
const { lighting, updateNightMaterials } = await import("../static/js/render/atmosphere.js");
const { facadeLayout, FACADE_STYLES } = await import("../static/js/render/textures.js");
const { hash01 } = await import("../static/js/render/geo.js");
const { MIRROR_SKIP_LAYER } = await import("../static/js/render/reflection.js");
const { NearLights } = await import("../static/js/render/citylights.js");

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log(`✓ ${name}`);
}

const map = loadMap(KITSILANO);
const group = B.buildBuildings(map);
const { porchLamps, shapes } = group.userData;

test("every porch lamp drawn lit is recorded, at the lamp, beside its door", () => {
  // the lit lamps are the glow boxes in the porch lamp's colour (buildings.js PORCH_LAMP)
  const lamp = new THREE.Color(0xffd28c);
  assert.ok(porchLamps.length > 100, `${porchLamps.length} porch lamps`);
  // the recorded lamps by metre cell, in the scene's axes (x, height, -y)
  const cells = new Map();
  porchLamps.forEach((p, i) => {
    const key = `${Math.round(p.x)},${Math.round(-p.y)}`;
    cells.set(key, [...(cells.get(key) ?? []), i]);
  });
  const corners = new Array(porchLamps.length).fill(0);
  let stray = 0;
  const v = new THREE.Vector3();
  for (const mesh of group.children) {
    if (!mesh.isMesh || mesh.material.customProgramCacheKey() !== "building-glow-v1") continue;
    mesh.updateMatrixWorld();
    const color = mesh.geometry.getAttribute("color");
    const position = mesh.geometry.getAttribute("position");
    for (let k = 0; k < color.count; k++) {
      if (
        Math.abs(color.getX(k) - lamp.r) > 1e-4 ||
        Math.abs(color.getY(k) - lamp.g) > 1e-4 ||
        Math.abs(color.getZ(k) - lamp.b) > 1e-4
      )
        continue;
      v.fromBufferAttribute(position, k).applyMatrix4(mesh.matrixWorld);
      // (a corner of the 0.14 m box hung from the lamp's point, 0.12 m above and 0.13 m below it)
      let near = -1;
      for (let dx = -1; dx <= 1 && near < 0; dx++)
        for (let dz = -1; dz <= 1 && near < 0; dz++)
          for (const i of cells.get(`${Math.round(v.x) + dx},${Math.round(v.z) + dz}`) ?? []) {
            const p = porchLamps[i];
            if (Math.hypot(v.x - p.x, v.z + p.y) < 0.11 && Math.abs(v.y - p.z) < 0.14) near = i;
          }
      if (near < 0) stray++;
      else corners[near]++;
    }
  }
  assert.equal(stray, 0, "no lit lamp drawn that is not recorded");
  // (each of a box's four sides and lid gives 4 corners, or 6 where its two triangles part)
  const fewest = Math.min(...corners);
  assert.ok(fewest >= 20 && Math.max(...corners) <= 30, `${fewest} to ${Math.max(...corners)} corners a lamp`);
  for (const porch of porchLamps.slice(0, 400)) {
    const { door } = porch;
    assert.equal(door.part, "door");
    const off = Math.hypot(porch.x - door.cx, porch.y - door.cy);
    assert.ok(off > door.hw && off < door.hw + 0.5, `the lamp stands beside the door (${off.toFixed(2)} m)`);
    assert.ok(porch.z > door.z0 + 1 && porch.z < door.z1, "at about head height");
  }
  // about two lit in three, from the building's own hash (buildings.js houseDetails)
  const lit = shapes.filter((s) => s.kind === "house" && s.pitched && s.boxes?.some((b) => b.part === "door"));
  assert.ok(Math.abs(porchLamps.length / lit.length - 0.68) < 0.08, `${porchLamps.length}/${lit.length} lit`);
  for (const s of lit.slice(0, 200)) {
    const recorded = porchLamps.some((p) => s.boxes.includes(p.door));
    assert.equal(recorded, hash01(s.i, 130) < 0.68);
  }
});

test("a porch lamp lights its deck, steps, wall, ceiling and the ground before it, and nothing else", () => {
  const porch = porchLamps.find((p) => p.boxes.some((b) => b.part === "porch"));
  const quads = H.porchQuads(porch);
  const deck = porch.boxes.find((b) => b.part === "porch");
  const steps = porch.boxes.filter((b) => b.part === "porch_step");
  // the deck's top, each step's, the door wall, the porch ceiling and the ground: every one faces the lamp
  assert.equal(quads.length, 1 + steps.length + 3);
  for (const [corners, n] of quads) {
    assert.equal(corners.length, 4);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-9);
    // flat: every corner on the quad's own plane
    const d0 = corners[0][0] * n[0] + corners[0][1] * n[1] + corners[0][2] * n[2];
    for (const c of corners) assert.ok(Math.abs(c[0] * n[0] + c[1] * n[1] + c[2] * n[2] - d0) < 1e-6);
    // and within reach of the lamp, the ground's corners at most a rectangle round its circle
    const reach = (c) => Math.hypot(c[0] - porch.x, c[1] - porch.y, c[2] - porch.z);
    const centre = [0, 1, 2].map((k) => corners.reduce((sum, c) => sum + c[k], 0) / 4);
    assert.ok(reach(centre) < H.PORCH_LIGHT.reach, `a quad ${reach(centre).toFixed(2)} m from its lamp`);
    for (const c of corners) assert.ok(reach(c) < H.PORCH_LIGHT.reach * Math.SQRT2);
    const toward = [porch.x - centre[0], porch.y - centre[1], porch.z - centre[2]];
    assert.ok(toward[0] * n[0] + toward[1] * n[1] + toward[2] * n[2] > 0, "a quad the lamp shines on");
  }
  // the deck's own top, at its height
  assert.equal(
    quads[0][0].every(([, , z]) => z === deck.z1),
    true,
  );
  // the wall quad faces out of the house just before the door's face, so the door takes the light
  const wall = quads.find(([, n]) => n[2] === 0 && Math.abs(n[0] - porch.door.ux) < 1e-9 && n[1] === porch.door.uy);
  assert.ok(wall);
  const { door } = porch;
  const before = (c) => (c[0] - door.cx) * door.ux + (c[1] - door.cy) * door.uy - door.hl;
  assert.ok(wall[0].every((c) => before(c) > 0 && before(c) < 0.02));
  const mesh = H.buildPorchLights(porchLamps);
  assert.equal(mesh.geometry.getAttribute("aLamp").count, mesh.geometry.getAttribute("position").count);
});

test("the window spill seeds each room exactly as the facade shader does", () => {
  const source = readFileSync(new URL("../static/js/render/buildings.js", import.meta.url), "utf8");
  const spill = readFileSync(new URL("../static/js/render/home-lights.js", import.meta.url), "utf8");
  const squash = (text) => text.replace(/\s+/g, " ").trim();
  const wall = squash(source);
  // the lines home-lights.js copies from wallMaterial, word for word
  const copied = [
    "p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z );",
    "float inUse = step( fract( roomSeed * 11.3 ), 0.42 );",
    "float onAt = fract( roomSeed * 17.9 ) * 0.7;",
    "float bedtime = fract( roomSeed * 31.7 ) * 0.8;",
    "inUse *= 1.0 - smoothstep( bedtime, bedtime + 0.05, uLate );",
    "* step( 0.12, uNight ) * ( 1.0 - 0.75 * uClosed );",
    "float lit = max( inUse * smoothstep( onAt, onAt + 0.08, uNight ), shopLit );",
    "float screen = step( 0.94, fract( roomSeed * 23.1 ) ) *",
    "float bulb = fract( roomSeed * 29.7 );",
    "vec3 lamp = bulb < 0.55 ? vec3( 1.0, 0.68, 0.36 ) : bulb < 0.86 ? vec3( 1.0, 0.83, 0.6 ) : vec3( 0.86, 0.9, 1.0 );",
    "vec3 tone = mix( lamp, vec3( 0.62, 0.74, 1.0 ), screen );",
    "tone *= 1.0 - screen * 0.35 * ( 0.5 + 0.5 * sin( uTime * ( 7.0 + 9.0 * roomSeed ) ) * sin( uTime * 3.1 + roomSeed * 40.0 ) );",
  ];
  for (const line of copied) {
    assert.ok(wall.includes(line), `buildings.js no longer has: ${line}`);
    assert.ok(squash(spill).includes(line), `home-lights.js no longer has: ${line}`);
  }
  // the seed: the wall's plane in half metres and the room's 3 m cell along it (the facade tile in quarters)
  assert.ok(
    wall.includes("float wallPlane = floor( dot( - vViewPosition - viewMatrix[ 3 ].xyz, wallN ) * 2.0 + 0.5 );"),
  );
  assert.ok(wall.includes("vec2 roomCell = floor( vMapUv * 4.0 )"));
  assert.ok(wall.includes("float roomSeed = facadeHash( vec3( roomCell, mod( wallPlane, 4096.0 ) + 0.5 ) );"));
  // (the spill's shader as drawn: its bay comes from the facade tile)
  const drawn = squash(H.buildWindowSpill([[0, 0, 10, 0, 0, 31]]).material.fragmentShader);
  assert.ok(
    drawn.includes("float roomSeed = facadeHash( vec3( floor( u / 3.0 ), 0.0, mod( plane, 4096.0 ) + 0.5 ) );"),
  );
  // (the plane and the code arrive as varyings: rounded back to whole numbers before their bits are read)
  assert.ok(drawn.includes("float code = floor( vCode + 0.5 ), plane = floor( vPlane + 0.5 );"));
  assert.ok(!/floor\( vCode \/|step\( 15\.5, vCode/.test(drawn), "no raw varying reaches a bit test");
  // the windows of a bay from the facade layout: a house's ground-floor bays, every bay of a shop row
  for (const kind of ["house", "block"])
    for (const style of FACADE_STYLES[kind]) {
      const code = H.spillCode(kind, style);
      for (const w of facadeLayout(kind, style).filter((x) => x.floor === 0)) assert.ok(code & (1 << w.bay));
      assert.equal(!!(code & 16), kind === "block");
    }
  assert.equal(H.spillCode("block", "render"), 31);
});

test("each spill strip lies along a wall, on its outside, in the wall's own plane", () => {
  const square = {
    kind: "house",
    i: 7,
    h: 6,
    pts: [
      [0, 0],
      [10, 0],
      [10, 8],
      [0, 8],
    ],
  };
  const walls = H.spillWalls([square]);
  if (H.spillCode("house", B.facadeStyle("house", 7, 6)) & 15) {
    assert.equal(walls.length, 4);
    const [x0, y0, x1, y1, plane] = walls[0];
    assert.deepEqual([x0, y0, x1, y1], [0, 0, 10, 0]);
    // the outward normal of the south wall is -y: n.p = 0 there; the east wall's is +x at x = 10
    assert.equal(plane, 0);
    assert.equal(walls[1][4], Math.floor(10 * 2 + 0.5));
  }
  const near = H.spillWalls(shapes, map);
  const all = H.spillWalls(shapes);
  // (the walls that face a street: fronts and the street side of a corner lot, not the sides and backs)
  assert.ok(near.length > 1000 && near.length < all.length / 2, `${near.length} of ${all.length} walls face a street`);
  for (const [x0, y0, x1, y1] of near.slice(0, 300)) {
    const mx = (x0 + x1) / 2,
      my = (y0 + y1) / 2,
      len = Math.hypot(x1 - x0, y1 - y0);
    const out = [(y1 - y0) / len, -(x1 - x0) / len];
    assert.ok(map.roadDistance(mx + out[0] * 6, my + out[1] * 6).distance < map.roadDistance(mx, my).distance);
  }
  const mesh = H.buildWindowSpill(near);
  assert.equal(mesh.geometry.instanceCount, near.length);
  assert.equal(mesh.isInstancedMesh, undefined, "no instance matrices: the strips carry their own walls");
  assert.ok(mesh.geometry.boundingSphere.radius > 100);
});

test("home lights draw only after dark: no draw, shadow or mirror by day", () => {
  lighting.night.value = 0;
  const home = H.buildHomeLights(group, map);
  assert.equal(home.visible, false);
  assert.equal(home.children.length, 2);
  for (const mesh of home.children) {
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.material.transparent && !mesh.material.depthWrite, true);
    assert.equal(mesh.material.blending, THREE.AdditiveBlending);
    assert.equal(mesh.layers.mask, 1 << MIRROR_SKIP_LAYER);
  }
  lighting.night.value = 0.4;
  updateNightMaterials();
  assert.equal(home.visible, true);
  // Low keeps the porch lamps and leaves out the window spill
  const [porch, spill] = home.children;
  N.setNightQuality("low");
  assert.equal(porch.visible && !spill.visible, true);
  N.setNightQuality("high");
  assert.equal(porch.visible && spill.visible, true);
  lighting.night.value = 0;
  updateNightMaterials();
  assert.equal(home.visible, false);
});

test("walls, trim, porches, hedges and trunks take the facade lamps; the ground keeps its own", () => {
  const wall = new THREE.MeshStandardMaterial();
  wall.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${N.NIGHT_LIGHT_PARS}`)
      .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>\n${N.NIGHT_LIGHT_FRAGMENT}`);
  };
  wall.customProgramCacheKey = () => "own";
  N.facadeLit(wall);
  const s = patched(wall);
  assert.equal(wall.defines.NIGHT_FACADE, "");
  assert.equal((s.fragmentShader.match(/uniform vec3 nightLampColor/g) ?? []).length, 1, "declared once");
  assert.equal(wall.customProgramCacheKey(), "own", "its own key stays (the define tells the programs apart)");
  for (const key of ["nightFacadeCount", "nightFacadeLamps", "nightFacadeAims"])
    assert.equal(s.uniforms[key], N.nightLights[key]);
  // a plain material (a trunk) gains the lights in place of the real point lights
  const bark = N.facadeLit(new THREE.MeshStandardMaterial());
  const b = patched(bark);
  assert.match(b.fragmentShader, /uniform vec4 nightFacadeLamps\[ 12 \]/);
  assert.match(b.fragmentShader, /NUM_POINT_LIGHTS > 0 \) && defined\( RE_Direct \) && 0/);
  assert.match(b.fragmentShader, /if \( nightFacadeCount > 0 \|\| nightBeamCount > 0 \)/);
  // wrapping twice changes nothing
  assert.equal(N.facadeLit(bark), bark);
  assert.equal(bark.customProgramCacheKey().startsWith("facade-lit-facade-lit"), false);
  // the buildings' own materials
  const keys = group.children.filter((m) => m.isMesh).map((m) => [m.material.customProgramCacheKey(), m.material]);
  const facade = keys.filter(([, m]) => m.defines?.NIGHT_FACADE === "");
  assert.ok(
    facade.some(([k]) => k.includes("facade-atlas")),
    "the walls",
  );
  assert.ok(
    facade.some(([, m]) => m.userData.surface === "roof" && !m.map),
    "the trim and porches",
  );
  assert.ok(
    facade.some(([, m]) => m.userData.surface === "leaf"),
    "the hedges",
  );
  assert.ok(
    keys.some(([, m]) => m.userData.surface === "roof" && m.map && m.defines?.NIGHT_FACADE === undefined),
    "the roofs keep the ground's lamps",
  );
});

test("Low lights the facades with half of High's lamps, fading in and out of that set", () => {
  assert.equal(N.FACADE_LAMPS.low * 2, N.FACADE_LAMPS.high);
  for (const q of ["low", "high", "ultra"]) {
    const { wanted, held } = N.setNightQuality(q);
    assert.equal(wanted, N.FACADE_LAMPS[q]);
    assert.ok(held >= wanted && held <= N.FACADE_SLOTS);
  }
  assert.equal(N.setNightQuality("low").held * 2, N.setNightQuality("high").held);
  const lamps = Array.from({ length: 60 }, (_, i) => {
    const side = i % 2 ? 1 : -1;
    return { x: i * 20, y: side * 9, lx: i * 20, ly: side * 7, h: 7, tall: false, heading: 0 };
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute("poolFade", new THREE.InstancedBufferAttribute(new Float32Array(lamps.length).fill(1), 1));
  const pools = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), lamps.length);
  const uniforms = {
    nightLampCount: { value: 0 },
    nightLamps: { value: new Float32Array(N.LAMP_SLOTS * 4) },
    nightLampAims: { value: new Float32Array(N.LAMP_SLOTS * 4) },
    nightFacadeCount: { value: 0 },
    nightFacadeLamps: { value: new Float32Array(N.FACADE_SLOTS * 4) },
    nightFacadeAims: { value: new Float32Array(N.FACADE_SLOTS * 4) },
  };
  const camera = new THREE.PerspectiveCamera();
  const place = (x) => {
    camera.position.set(x, 3, 0);
    camera.lookAt(x + 20, 1, 0);
    camera.updateMatrixWorld();
  };
  lighting.night.value = 1;
  for (const q of ["high", "low"]) {
    N.setNightQuality(q);
    const near = new NearLights(new THREE.Group(), lamps, pools, null, uniforms);
    place(400);
    near.update(camera, 0.016);
    assert.equal(uniforms.nightFacadeCount.value, N.FACADE_LAMPS[q]);
    // the facade lamps are the nearest of the analytic set, at full strength
    const xs = Array.from(
      { length: uniforms.nightFacadeCount.value },
      (_, i) => uniforms.nightFacadeLamps.value[i * 4],
    );
    const ground = new Set(
      Array.from({ length: uniforms.nightLampCount.value }, (_, i) => uniforms.nightLamps.value[i * 4]),
    );
    assert.ok(xs.every((x) => ground.has(x)));
    assert.ok(
      xs.every((x) => Math.abs(x - 400) < 120),
      `${xs}`,
    );
    for (let i = 0; i < xs.length; i++) assert.equal(uniforms.nightFacadeLamps.value[i * 4 + 3], 95);
    // moving on, one lamp fades in and one out, never more than the preset holds
    place(420);
    near.next = 0;
    near.update(camera, 0.1);
    assert.ok(uniforms.nightFacadeCount.value > N.FACADE_LAMPS[q]);
    assert.ok(uniforms.nightFacadeCount.value <= N.facadeLamps.held);
    const fading = [...near.facades.values()].filter((w) => w > 0 && w < 1);
    assert.ok(fading.length >= 2);
    near.clear();
    assert.equal(uniforms.nightFacadeCount.value, 0);
    assert.equal(near.facades.size, 0);
  }
  N.setNightQuality("high");
  lighting.night.value = 0;
});

console.log(`${checks} home-light checks passed`);
process.exit(0);
