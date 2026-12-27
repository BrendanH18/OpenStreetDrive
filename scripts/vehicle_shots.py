"""Photograph vehicle models from several angles in the real scene, as one contact sheet per light.

Run it on Boat, never on the Pi or the Mac. It starts its own server:

    sfw uv run --with playwright==1.65.3 python scripts/vehicle_shots.py --out .shots/cars
    sfw uv run --with playwright==1.65.3 python scripts/vehicle_shots.py --models sedan,suv --light night --angles rear

Each sheet has a row per model and a column per angle. --models takes the garage's ids, a traffic style as
traffic:N, or a commercial vehicle (bus, school_bus, van, garbage, plow, ambulance, fire_truck, streetcar,
police, tow_truck). --light is day, golden, night, rain or snow (comma separated). --state brakes, reverses or signals,
and "work" opens a bus's doors, flashes beacons and sirens and swings out the stop arm. --root photographs
another checkout.
"""

import argparse
import base64
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from screen_shots import ROOT, STILL, TIMEOUT_MS, positive_int, serve, shot_size, stop_server

GARAGE = ("compact", "sedan", "sport", "wagon", "suv", "pickup")
LIGHTS = {
    "day": "time=13:30",
    "golden": "time=17:45",
    "night": "time=22:30",
    "rain": "time=14:00&weather=rain",
    "snow": "time=12:00&weather=snow",
}
# Camera places in car lengths and metres: (forward, up, right, look forward, look up, lens)
ANGLES = {
    "front": (1.02, 1.25, 0.95, 0.02, 0.62, 30),
    "rear": (-1.02, 1.55, 0.95, -0.02, 0.62, 30),
    "side": (0.0, 1.05, 1.75, 0.0, 0.7, 26),
    "chase": (-1.75, 2.9, 0.0, 0.3, 0.8, 34),
    "nose": (1.35, 0.95, 0.0, 0.0, 0.68, 26),
    "tail": (-1.35, 1.05, 0.0, 0.0, 0.7, 26),
    "top": (-0.55, 5.5, 0.85, 0.0, 0.5, 34),
    "close": (0.72, 1.1, 0.62, 0.28, 0.62, 34),
    "detail": (-0.72, 1.15, 0.62, -0.3, 0.68, 34),
    "far": (-7.0, 3.2, 1.2, 0.0, 0.6, 14),
    "corner": (0.7, 1.0, 0.44, 0.04, 0.66, 46),
    "heel": (-0.7, 1.05, 0.44, -0.04, 0.66, 46),
    "mid": (3.6, 2.2, 1.6, 0.0, 0.6, 16),
}
SHOOT = """async ([models, angles, size, state, paint, lights, first]) => {
  const AHEAD = 7; // (clear of a lamp post)
  const THREE = await import('three');
  const cars = await import('/js/render/cars.js');
  const { world, view, egoMesh, map } = window.__jev;
  // (a commercial vehicle's module, the function that builds it, and the kind its view draws)
  const at = { x: 0, y: 0, psi: 0 };
  const fleet = {
    bus: ['bus', 'bus', (m) => m.createBusMesh('b1', '4 Powell')],
    school_bus: ['school-bus', 'school_bus', (m) => m.createSchoolBusMesh()],
    streetcar: ['streetcar', 'streetcar', (m) => m.createStreetcarMesh('s1', '501 Queen')],
    van: ['delivery-van', 'delivery_van', (m) => m.createVanMesh({ id: 'v1', ...at })],
    garbage: ['collection-truck', 'collection_truck', (m) => m.createTruckMesh({ id: 'g1', ...at })],
    plow: ['snow-plow', 'snow_plow', (m) => m.createPlowMesh({ id: 'p1', ...at })],
    ambulance: ['emergency', 'ambulance', (m) => m.createEmergencyMesh('ambulance')],
    fire_truck: ['emergency', 'fire_truck', (m) => m.createEmergencyMesh('fire_truck')],
    police: ['roadside', null, (m) => m.createRoadsideMesh({ kind: 'police', id: 'c1', ...at })],
    tow_truck: ['roadside', null, (m) => m.createRoadsideMesh({ kind: 'tow_truck', id: 'c2', ...at })],
  };
  const garage = (await import('/js/sim/vehicle-models.js')).VEHICLE_MODELS.map((m) => m.id);
  for (const model of models) {
    if (garage.includes(model) || Object.hasOwn(fleet, model)) continue;
    if (!/^traffic:[+-]?[0-9]+$/.test(model) || !Number.isInteger(Number(model.slice(8))))
      throw Error(`Unknown vehicle model: ${model}`);
  }
  view.render = view.__render;
  world.paused = true;
  document.querySelectorAll('body > :not(#view)').forEach((n) => (n.style.visibility = 'hidden'));
  // Hide what stands in the way, and keep to the driven car's place on the street.
  const dir = [Math.cos(world.ego.psi), Math.sin(world.ego.psi)];
  const ego = { ...world.ego, x: world.ego.x + dir[0] * AHEAD, y: world.ego.y + dir[1] * AHEAD };
  world.parked.list.filter((c) => Math.hypot(c.x - ego.x, c.y - ego.y) < 26).forEach((c) => {
    const handle = view.scene.getObjectByName('Parked cars')?.userData.instances.get(c);
    if (handle) cars.hideParkedCar(handle);
  });
  // (the driven car's parts are drawn by the traffic's batches, which keep their last frame while paused)
  egoMesh.visible = false;
  view.scene.traverse((o) => { if (/^moving[ -]traffic/.test(o.name)) o.visible = false; });
  const update = view.updateCamera;
  view.updateCamera = () => true;
  const [w, h] = size;
  const sheet = document.createElement('canvas');
  sheet.width = w * angles.length;
  sheet.height = h * models.length;
  const pen = sheet.getContext('2d');
  const info = [];
  for (const [row, model] of models.entries()) {
    const traffic = model.startsWith('traffic:');
    const [file, kind, build] = fleet[model] ?? [];
    const module = file && (await import(`/js/render/${file}.js`));
    const sync = module && (kind ? module.view.vehicles[kind].sync : module.syncRoadside);
    const mesh = module ? build(module)
      : traffic ? cars.createCarMesh(paint ?? [0xeeeeea, 0x8d9299, 0x1a1c20, 0x9b1e1e, 0x2b3a55, 0xc4c8cc][(first + row) % 6], `shot-${model}`, Number(model.slice(8)))
      : cars.createCarMesh(paint ?? [0x1f5fd6, 0xa32932, 0xf2f4f5, 0x315b4d, 0x292d34, 0xc4c8ce][(first + row) % 6], 'ego', model);
    if (garage.includes(model)) cars.addHeadlights(mesh);
    view.scene.add(mesh);
    const u = mesh.userData;
    const pose = { ...ego, x: ego.x, y: ego.y, psi: ego.psi, v: state === 'reverse' ? -1 : state === 'brake' ? 0 : 6, ax: state === 'brake' ? -3 : 0, delta: state === 'steer' ? 0.4 : 0, latAccel: 0, signal: state === 'left' ? 'left' : null, hazards: state === 'hazards', ...(state === 'work' && { v: 0, doors: true, beacons: true, siren: true, flashing: true, school: { lights: 'red', arm: true } }), spec: u.spec ?? ego.spec };
    const place = (t) => {
      if (sync) sync(mesh, pose, 0.1, t, lights);
      else cars.syncCar(mesh, pose, 0.1, t, lights);
    };
    for (let i = 0; i < 12; i++) place(0.05);
    const box = new THREE.Box3(), part = new THREE.Box3();
    const inverse = new THREE.Matrix4();
    mesh.updateMatrixWorld(true);
    inverse.copy(mesh.matrixWorld).invert();
    let triangles = 0;
    mesh.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const g = o.geometry;
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
      if (o.material.transparent || /spill|glow|beam|contact|track|skid/.test(o.name)) return;
      g.computeBoundingBox();
      box.union(part.copy(g.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(inverse));
    });
    info.push([model, Math.round(triangles)]);
    const whole = u.spec?.length ?? box.max.x - box.min.x;
    const length = Math.max(4.6, Math.min(12, whole));
    const mid = u.spec ? u.spec.length / 2 - u.spec.rearOverhang : (box.min.x + box.max.x) / 2;
    const tall = Math.max(1, (u.height ?? 2.6) / 1.6);
    for (const [col, [forward, up, right, lookForward, lookUp, lens]] of angles.entries()) {
      const at = (f, y, r) => new THREE.Vector3(ego.x + dir[0] * f + dir[1] * r, y, -(ego.y + dir[1] * f - dir[0] * r));
      const end = mid + (Math.abs(forward) > 0.5 ? (Math.sign(forward) * (whole - length)) / 2 : 0); // (of a long one)
      view.camera.position.copy(at(end + forward * length, up * tall, right * length));
      view.camera.up.set(0, 1, 0);
      view.camera.lookAt(at(end + lookForward * length, lookUp * tall, 0));
      view.camera.fov = lens;
      view.camera.updateProjectionMatrix();
      view.camera.updateMatrixWorld(true);
      for (const light of view.shadowLights()) light.userData.stale = true;
      view.followShadow(ego.x, ego.y);
      place(0.05);
      view.adaptExposure(10);
      view.render(0);
      pen.drawImage(view.renderer.domElement, col * w, row * h, w, h);
    }
    view.scene.remove(mesh);
  }
  view.updateCamera = update;
  return { image: sheet.toDataURL('image/jpeg', 0.94), info };
}"""


STACK = """async (strips) => {
  const images = await Promise.all(strips.map(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  }));
  const sheet = document.createElement('canvas');
  sheet.width = images[0].width;
  sheet.height = images.reduce((sum, image) => sum + image.height, 0);
  let y = 0;
  for (const image of images) {
    sheet.getContext('2d').drawImage(image, 0, y);
    y += image.height;
  }
  const image = sheet.toDataURL('image/jpeg', 0.9);
  if (image === 'data:,') throw Error('Could not encode the vehicle sheet');
  return image;
}"""


def browse(work):
    """Run work(page) in a browser of its own; returns its result and what the page complained of."""
    from playwright.sync_api import Error, sync_playwright

    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(bypass_csp=True)
        page.set_default_timeout(TIMEOUT_MS)
        page.on("pageerror", lambda error: problems.append(str(error)))
        page.on("console", lambda m: problems.append(m.text[:3000]) if m.type == "error" else None)
        try:
            result = work(page)
        except Error as error:
            problems.append(str(error)[:1500])
            result = None
        browser.close()
    return result, problems


def strip(url, light, models, first, args):
    """The rows of one sheet for some of the models."""

    def work(page):
        page.set_viewport_size({"width": args.size[0], "height": args.size[1]})
        page.goto(
            f"{url}/?drive=manual&seed=1&traffic=0&modules=1&quality={args.quality}&{LIGHTS[light]}",
            wait_until="domcontentloaded",
        )
        page.wait_for_function("!!window.__jev?.advance")
        page.evaluate(STILL)
        lights = 1 if light == "night" else 0.6 if light in ("rain", "snow") else 0
        paint = int(args.paint, 16) if args.paint else None
        angles = [ANGLES[name] for name in args.angles]
        return page.evaluate(SHOOT, [models, angles, args.size, args.state, paint, lights, first])

    return browse(work)


def names(text):
    selected = [part.strip() for part in text.split(",") if part.strip()]
    if not selected:
        raise argparse.ArgumentTypeError("choose at least one value")
    return selected


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=Path(".shots/cars"))
    parser.add_argument("--models", type=names, default=list(GARAGE))
    parser.add_argument("--angles", type=names, default=["front", "side", "rear"])
    parser.add_argument("--light", type=names, default=["day"])
    parser.add_argument("--state", default="", choices=["", "brake", "reverse", "left", "hazards", "steer", "work"])
    parser.add_argument("--paint", help="a hex colour for every model")
    parser.add_argument("--quality", default="high")
    parser.add_argument("--size", type=shot_size, default=[640, 400], metavar="WIDTHxHEIGHT")
    parser.add_argument("--root", type=Path, default=ROOT, help="the checkout to photograph")
    parser.add_argument("--jobs", type=positive_int, default=4, help="browsers to run at once")
    parser.add_argument("--tag", default="", help="a word added to the file names")
    args = parser.parse_args()
    for flag, selected, choices in (("--angles", args.angles, ANGLES), ("--light", args.light, LIGHTS)):
        for name in selected:
            if name not in choices:
                parser.error(f"{flag}: unknown {name!r}, choose from {', '.join(choices)}")
    args.out.mkdir(parents=True, exist_ok=True)
    each = max(1, -(-len(args.models) * len(args.light) // args.jobs))
    parts = [(light, i, args.models[i : i + each]) for light in args.light for i in range(0, len(args.models), each)]
    process, url = serve(args.root)
    try:
        with ThreadPoolExecutor(args.jobs) as pool:
            strips = list(pool.map(lambda part: strip(url, part[0], part[2], part[1], args), parts))
    finally:
        stop_server(process)
    problems = {problem for _, errors in strips for problem in errors}
    for light in args.light:
        done = [result for (name, _, _), (result, _) in zip(parts, strips, strict=True) if name == light]
        if not all(done):
            continue
        path = args.out / f"{'-'.join(filter(None, [args.tag, light, args.state]))}.jpg"
        image, errors = browse(lambda page, done=done: page.evaluate(STACK, [r["image"] for r in done]))
        problems.update(errors)
        if not image:
            continue
        path.write_bytes(base64.b64decode(image.split(",")[1]))
        print(f"{path} {[row for r in done for row in r['info']]}", flush=True)
    for problem in sorted(problems):
        print(f"vehicle_shots: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
