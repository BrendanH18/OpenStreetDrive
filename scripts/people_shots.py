"""Photograph people and cyclists at set distances in the real scene, or measure how well they stand out.

Run it on Boat, never on the Pi or the Mac. It starts its own server:

    sfw uv run --with playwright==1.65.3 python scripts/people_shots.py --out .shots/people
    sfw uv run --with playwright==1.65.3 python scripts/people_shots.py --light night,rain --cast riders --at 5
    sfw uv run --with playwright==1.65.3 python scripts/people_shots.py --measure --light night,rain-night

Each sheet has a row per distance, seen from the driver's eye with a lens that keeps the figures the same
height, so the rows show what is lost with distance. --cast is street, riders, crew, faces or stride.
--measure stands people at the unlit kerbs the driver is meant to see them at (sim/visibility.js: 45 m ahead
on dipped beams, less in fog and snow), at the size the game draws them, and prints how far their pixels are
from the street behind them in CIE lightness (0 to 100), then with colour too. --root photographs another checkout.
"""

import argparse
import base64
import json
import math
import statistics
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from screen_shots import ROOT, STILL, TIMEOUT_MS, positive_int, serve, shot_size, stop_server
from vehicle_shots import browse, names

LIGHTS = {
    "day": "time=13:30",
    "golden": "time=17:45",
    "dusk": "time=19:20",
    "night": "time=22:30",
    "rain": "time=14:00&weather=rain",
    "snow": "time=12:00&weather=snow",
    "fog": "time=09:00&weather=fog",
    "rain-night": "time=22:30&weather=rain",
    "snow-night": "time=22:30&weather=snow",
    "fog-night": "time=22:30&weather=fog",
}

# The people of a sheet: metres to the right of its middle, heading from the way the driver looks (rad, 0 is
# walking away), and what they are.
CASTS = {
    "street": [
        {"right": -3.6, "turn": 2.7, "v": 1.3, "phase": 0.18, "look": 1},
        {"right": -2.6, "turn": 1.57, "v": 1.4, "phase": 0.5, "look": 2},
        {"right": -1.7, "turn": 3.14, "v": 0, "look": 3},
        {"right": -0.7, "turn": -1.57, "v": 1.3, "phase": 0.02, "look": 14},
        {"right": 0.2, "turn": 2.2, "v": 1.2, "phase": 0.3, "look": 5, "child": True},
        {"right": 1.1, "turn": 0.4, "v": 1.3, "phase": 0.9, "look": 6},
        {"right": 2.1, "turn": -2.5, "v": 0, "look": 17},
        {"right": 3.1, "turn": 1.57, "v": 1.3, "phase": 0.75, "look": 8},
    ],
    "riders": [
        {"right": -3.0, "turn": 1.57, "bike": True, "v": 5, "look": "rider_1", "color": 0x2B6CB0},
        {"right": -0.9, "turn": 2.75, "bike": True, "v": 5, "look": "rider_2", "color": 0xC0392B, "signal": "left"},
        {"right": 0.9, "turn": 0.15, "bike": True, "v": 5, "look": "rider_3", "color": 0x2E8B57},
        {"right": 3.0, "turn": -1.45, "bike": True, "v": 0, "look": "rider_4", "color": 0xE0A020},
    ],
    "crew": [
        {"right": -3.0, "turn": 2.6, "v": 0, "look": "crew:1", "worker": True, "hard": True},
        {"right": -1.8, "turn": 3.14, "v": 0, "look": "guard", "worker": True, "guard": "up"},
        {"right": -0.6, "turn": 2.0, "v": 1.2, "phase": 0.4, "look": "crew:2", "worker": True},
        {"right": 0.8, "turn": 3.14, "officer": True},
        {"right": 2.0, "turn": 2.4, "v": 1.2, "phase": 0.2, "look": 21, "child": True},
        {"right": 2.9, "turn": -2.4, "v": 1.2, "phase": 0.6, "look": 22, "child": True},
    ],
    "faces": [{"right": 0.62 * (i - 4), "turn": 3.14 + 0.35 * ((i % 3) - 1), "v": 0, "look": 30 + i} for i in range(9)],
    "stride": [{"right": 1.02 * (i - 3.5), "turn": -1.57, "v": 1.3, "phase": 0.6 * i / 4, "look": 2} for i in range(8)],
}

SCENE = """
  const THREE = await import('three');
  const people = await import('/js/render/people.js');
  const cars = await import('/js/render/cars.js');
  const app = window.__jev, { world, view, map } = app;
  view.render = view.__render;
  document.querySelectorAll('body > :not(#view)').forEach((n) => (n.style.visibility = 'hidden'));
  world.crowd.list.length = 0;
  const weather = world.weather;
  const clear = (x, y, r) => world.parked.list.filter((c) => Math.hypot(c.x - x, c.y - y) < r).forEach((c) => {
    const handle = view.scene.getObjectByName('Parked cars')?.userData.instances.get(c);
    if (handle) cars.hideParkedCar(handle);
  });
  const settle = () => {
    for (const light of view.shadowLights()) light.userData.stale = true;
    view.adaptExposure(10);
    view.render(0);
  };
"""

SHOOT = (
    """async ([cast, distances, size, first]) => {"""
    + SCENE
    + """
  const { ego } = world;
  const dir = [Math.cos(ego.psi), Math.sin(ego.psi)];
  clear(ego.x + dir[0] * 20, ego.y + dir[1] * 20, 34);
  app.advance(0.04, 25);
  world.paused = true;
  view.updateCamera = () => true;
  const [w, h] = size;
  const sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = h * distances.length;
  const pen = sheet.getContext('2d');
  const info = [];
  const nose = (ego.spec?.length ?? 4.6) - (ego.spec?.rearOverhang ?? 0.9) + 0.4;
  const at = (ahead, right) => [ego.x + dir[0] * ahead + dir[1] * right, ego.y + dir[1] * ahead - dir[0] * right];
  const eye = at(nose, 0);
  view.camera.position.set(eye[0], 1.35, -eye[1]);
  view.camera.up.set(0, 1, 0);
  const guards = await import('/js/render/crossing-guard.js');
  const officers = await import('/js/render/traffic-officer.js');
  for (const [row, d] of distances.entries()) {
    const target = at(nose + d, 0);
    view.camera.lookAt(target[0], d < 4 ? 1.52 : 0.98, -target[1]);
    view.camera.fov = (360 / Math.PI) * Math.atan((d < 4 ? 0.36 : 1.2) / d);
    view.camera.updateProjectionMatrix();
    view.camera.updateMatrixWorld(true);
    view.followShadow(target[0], target[1]);
    const drawn = [];
    for (const [i, p] of cast.entries()) {
      const [x, y] = at(nose + d + (p.ahead ?? 0), p.right);
      const psi = ego.psi + p.turn;
      const look = typeof p.look === 'number' ? p.look + first : p.look;
      let mesh;
      if (p.bike) {
        mesh = cars.createBikeMesh(p.color, look);
        const pose = { x, y, psi, v: p.v, ax: 0, delta: 0, latAccel: 0, signal: p.signal ?? null };
        for (let k = 0; k < 14; k++) cars.syncBike(mesh, pose, 0.05, 0.1, world.visibility.night);
        mesh.position.x -= Math.cos(psi) * 0.5;
        mesh.position.z += Math.sin(psi) * 0.5;
      } else if (p.officer) {
        const officer = { id: 'o1', x, y, face: psi, phase: 'wave' };
        mesh = officers.createOfficerMesh(officer);
        for (let k = 0; k < 8; k++) officers.syncOfficer(mesh, officer, 0.1, view.camera);
      } else {
        mesh = people.createPersonMesh(look, { child: !!p.child, worker: !!p.worker, hardHat: !!p.hard, weather });
        const pose = { x, y, psi, v: p.v, phase: p.phase ?? 0, frozen: 0, ...(p.pose ?? {}) };
        if (p.guard) guards.addGuardSign(mesh);
        for (let k = 0; k < 14; k++) people.syncPerson(mesh, pose, view.camera, weather, 40 + i * 2.3 + k * 0.05);
        if (p.guard) guards.syncGuardSign(mesh, { paddle: p.guard }, { phase: 'out', t: 2, heading: ego.psi }, 0);
      }
      view.scene.add(mesh);
      drawn.push(mesh);
      if (row === 0) {
        let triangles = 0;
        mesh.traverse((o) => {
          const g = o.isMesh && o.visible && o.geometry;
          if (!g) return;
          const all = g.index ? g.index.count : g.attributes.position.count;
          triangles += Math.min(g.drawRange.count, all - g.drawRange.start) / 3;
        });
        info.push([look, Math.round(triangles)]);
      }
    }
    settle();
    settle();
    pen.drawImage(view.renderer.domElement, 0, row * h, w, h);
    for (const mesh of drawn) view.scene.remove(mesh);
  }
  return { image: sheet.toDataURL('image/jpeg', 0.94), info };
}"""
)

# Stand the car on a straight street whose kerbs are dark `sight` metres on, and compare the picture with and
# without a person there. The view is the part of a 1440 x 900 chase or hood frame round the person.
MEASURE = (
    """async ([sight, looks, size, camera]) => {"""
    + SCENE
    + """
  const { sceneryFor } = await import('/js/map/scenery.js');
  const { pointAt, headingAt } = await import('/js/map/mapdata.js');
  const { sidewalkOffset } = await import('/js/map/streets.js');
  const { ego } = world;
  sight ??= world.visibility.lightRangeAt(ego, ego.x + Math.cos(ego.psi), ego.y + Math.sin(ego.psi));
  if (!Number.isFinite(sight) || sight < 0) throw Error('Invalid sight distance');
  const lamps = sceneryFor(map).lamps;
  const dark = (x, y) => Math.min(...lamps.map((l) => Math.hypot(l.lx - x, l.ly - y)));
  let best = null;
  for (const e of map.edges.values()) {
    if (e.ring || !(e.length > sight + 30)) continue;
    for (let s = 8; s + sight + 12 < e.length; s += 6) {
      const psi = headingAt(e.pts, e.cum, s);
      const bend = headingAt(e.pts, e.cum, s + sight) - psi;
      if (Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend))) > 0.03) continue;
      const [x, y] = pointAt(e.pts, e.cum, s), [tx, ty] = pointAt(e.pts, e.cum, s + sight);
      if (world.visibility.occluded([x, y], [tx, ty])) continue;
      const far = Math.min(60, dark(tx, ty));
      if (!best || far > best.far + 0.5) best = { e, s, psi, x, y, far };
    }
  }
  if (!best) throw Error(`No straight street for a measurement at ${sight} m`);
  const { e, s, psi } = best;
  const across = (p, r) => [p[0] + Math.sin(psi) * r, p[1] - Math.cos(psi) * r];
  const lane = 1.7;
  const [x, y] = across([best.x, best.y], lane);
  Object.assign(ego, { x, y, psi, v: 0 });
  const halfway = Math.max(30, sight / 2);
  clear(x + Math.cos(psi) * halfway, y + Math.sin(psi) * halfway, halfway + 15);
  const cam = view.camera;
  const [back, height, lens] = camera === 'hood' ? [2.05, 1.32, 64] : [-6.5, 2.6, 58];
  cam.position.set(x + Math.cos(psi) * back, height, -(y + Math.sin(psi) * back));
  cam.up.set(0, 1, 0);
  cam.lookAt(cam.position.x + Math.cos(psi) * 30, height, cam.position.z - Math.sin(psi) * 30);
  cam.fov = lens;
  cam.updateMatrixWorld(true);
  // (with the camera there first, since the lamps and beams of a frame are those near it, and the drive held,
  // or it would put the car back on its way)
  view.updateCamera = () => true;
  world.paused = true;
  app.advance(0.2, 10);
  if (Math.hypot(world.ego.x - x, world.ego.y - y) > 0.5) throw new Error('the car did not stay where it was put');
  const [w, h] = size;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const read = () => {
    settle();
    pen.drawImage(view.renderer.domElement, 0, 0, w, h);
    return pen.getImageData(0, 0, w, h).data;
  };
  const linear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  // (CIE Lab: lightness, then two axes of colour)
  const root = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const lab = (d, i) => {
    const r = linear(d[i]), g = linear(d[i + 1]), b = linear(d[i + 2]);
    const x = root((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505);
    const y = root(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = root((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const flat = new THREE.MeshBasicMaterial({ color: 0xff00ff, fog: false, toneMapped: false });
  const out = [], strips = [], nearest = {};
  // (the nose of the car to the person)
  const nose = (world.ego.spec?.length ?? 4.6) - (world.ego.spec?.rearOverhang ?? 0.9);
  const spot = pointAt(e.pts, e.cum, s + sight + nose);
  const kerb = Math.abs(sidewalkOffset(e, 1)) - 1.2;
  for (const [place, r, turn, v] of [['right kerb', kerb, 1.57, 0], ['left kerb', -kerb, -1.57, 0], ['in the lane', lane, 1.57, 1.3]]) {
    const [px, py] = across(spot, r);
    nearest[place] = lamps.length ? Math.round(dark(px, py)) : null;
    // the pixels of a full 1440 x 900 frame round them
    cam.aspect = 1440 / 900;
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    const p = new THREE.Vector3(px, 0.9, -py).project(cam);
    cam.setViewOffset(1440, 900, (p.x * 0.5 + 0.5) * 1440 - w / 2, (0.5 - p.y * 0.5) * 900 - h / 2, w, h);
    cam.updateMatrixWorld(true);
    view.followShadow(px, py);
    const empty = read();
    for (const look of looks) {
      const mesh = people.createPersonMesh(look, { weather });
      const pose = { x: px, y: py, psi: psi + turn, v, phase: 0.4, frozen: 0 };
      for (let k = 0; k < 8; k++) people.syncPerson(mesh, pose, cam, weather, 40 + k * 0.05);
      view.scene.add(mesh);
      const shown = read();
      if (look === looks[0] || look === looks[1]) {
        const copy = document.createElement('canvas');
        copy.width = w; copy.height = h;
        copy.getContext('2d').drawImage(canvas, 0, 0);
        strips.push(copy);
      }
      const own = mesh.material;
      mesh.material = flat;
      const mask = read();
      mesh.material = own;
      view.scene.remove(mesh);
      let n = 0, sum = 0, signed = 0, clearly = 0, colour = 0;
      for (let i = 0; i < mask.length; i += 4) {
        if (mask[i] - mask[i + 1] < 90 || mask[i + 2] - mask[i + 1] < 90) continue;
        const a = lab(shown, i), b = lab(empty, i);
        const delta = a[0] - b[0];
        n++;
        sum += Math.abs(delta);
        signed += delta;
        colour += Math.hypot(delta, a[1] - b[1], a[2] - b[2]);
        if (Math.abs(delta) > 6) clearly++;
      }
      if (!mesh.visible || !n) throw Error(`No visible pixels for look ${look} at ${place}, ${sight} m`);
      out.push({ place, look, pixels: n, contrast: sum / n, signed: signed / n, clearly, colour: colour / n });
    }
  }
  const sheet = document.createElement('canvas');
  sheet.width = (w * 3) * 3;
  sheet.height = h * 3 * 2;
  const ink = sheet.getContext('2d');
  ink.imageSmoothingEnabled = false;
  strips.forEach((c, i) => ink.drawImage(c, Math.floor(i / 2) * w * 3, (i % 2) * h * 3, w * 3, h * 3));
  return { image: sheet.toDataURL('image/jpeg', 0.94), out, sight, nearest };
}"""
)


def open_street(page, url, light, size, args):
    page.set_viewport_size({"width": size[0], "height": size[1]})
    page.goto(
        f"{url}/?drive=manual&seed=1&traffic=0&modules=1&quality={args.quality}&{LIGHTS[light]}{args.query}",
        wait_until="domcontentloaded",
    )
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    page.evaluate(STILL)


def photograph(url, light, args):
    def work(page):
        open_street(page, url, light, args.size, args)
        return page.evaluate(SHOOT, [CASTS[args.cast], args.at, args.size, args.looks])

    return browse(work)


def measure(url, light, sight, args):
    size = [240, 180]
    looks = [args.looks + 100 + i for i in range(args.count)]

    def work(page):
        open_street(page, url, light, size, args)
        return page.evaluate(MEASURE, [sight, looks, size, args.camera])

    return browse(work)


def main():
    def distances(text):
        return [float(n) for n in text.split(",")]

    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--out", type=Path, default=Path(".shots/people"))
    parser.add_argument("--light", type=names, default=["day"], help=", ".join(LIGHTS))
    parser.add_argument("--cast", type=names, default=["street"], help=", ".join(CASTS))
    parser.add_argument("--at", type=distances, default=[5, 15, 30])
    parser.add_argument("--looks", type=int, default=0, help="added to every look, for other people")
    parser.add_argument("--quality", default="high")
    parser.add_argument("--size", type=shot_size, default=[1600, 520], metavar="WIDTHxHEIGHT")
    parser.add_argument("--measure", action="store_true", help="measure contrast instead of taking photos")
    parser.add_argument(
        "--sight",
        type=distances,
        help="how far ahead --measure stands them (m), instead of as far as the driver is meant to see",
    )
    parser.add_argument("--camera", default="hood", help="the view --measure looks through")
    parser.add_argument("--count", type=int, default=10, help="how many people --measure stands there")
    parser.add_argument("--root", type=Path, default=ROOT, help="the checkout to photograph")
    parser.add_argument("--jobs", type=positive_int, default=4, help="browsers to run at once")
    parser.add_argument("--query", default="", help="more of the page's address, such as &contrast=high")
    parser.add_argument("--tag", default="", help="a word added to the file names")
    args = parser.parse_args()
    unknown = [name for name in args.light if name not in LIGHTS] + [name for name in args.cast if name not in CASTS]
    if unknown:
        parser.error(f"unknown {', '.join(unknown)}")
    if args.measure and args.count < 1:
        parser.error("--count must be positive")
    if any(not math.isfinite(d) or d < 0 for d in args.sight or ()):
        parser.error("--sight needs finite, nonnegative distances")
    if any(not math.isfinite(d) or d <= 0 for d in args.at):
        parser.error("--at needs finite, positive distances")
    args.out.mkdir(parents=True, exist_ok=True)
    process, url = serve(args.root)
    failed = False
    # (a measurement has distances where a photograph has casts)
    subjects = (args.sight or [None]) if args.measure else args.cast
    jobs = [(light, cast) for light in args.light for cast in subjects]

    def run(job):
        light, cast = job
        if args.measure:
            return measure(url, light, cast, args)
        return photograph(url, light, argparse.Namespace(**{**vars(args), "cast": cast}))

    try:
        with ThreadPoolExecutor(args.jobs) as pool:
            for (light, cast), (result, problems) in zip(jobs, pool.map(run, jobs), strict=True):
                label = light if cast is None else f"{light} {cast}"
                for problem in sorted(set(problems)):
                    print(f"people_shots: {label}: {problem}", file=sys.stderr)
                    failed = True
                if not result:
                    failed = True
                    continue
                if args.measure:
                    sight = str(result["sight"]).removesuffix(".0")
                    name = f"measure-{sight}"
                    try:
                        data = json.dumps(result["out"], allow_nan=False)
                    except ValueError as error:
                        print(f"people_shots: {light} {sight} m: {error}", file=sys.stderr)
                        failed = True
                        continue
                else:
                    name = cast
                path = args.out / f"{'-'.join(filter(None, [args.tag, name, light]))}.jpg"
                image = base64.b64decode(result["image"].split(",")[1])
                if not image:
                    print(f"people_shots: {label}: empty image", file=sys.stderr)
                    failed = True
                    continue
                path.write_bytes(image)
                if not args.measure:
                    print(f"{path} {result['info']}", flush=True)
                    continue
                path.with_suffix(".json").write_text(data)
                for place, distance in result["nearest"].items():
                    rows = [row for row in result["out"] if row["place"] == place]
                    values = sorted(row["contrast"] for row in rows)
                    lamp = f"nearest lamp {distance} m" if distance is not None else "no lamps"
                    print(
                        f"{light}, {sight} m, {place} ({lamp}): lightness"
                        f" difference median {statistics.median(values):.1f}, least {values[0]:.1f};"
                        f" pixels {statistics.median(row['pixels'] for row in rows):.0f},"
                        f" clearly different {statistics.median(row['clearly'] for row in rows):.0f};"
                        f" lightness and colour together {statistics.median(row['colour'] for row in rows):.1f},"
                        f" least {min(row['colour'] for row in rows):.1f}",
                        flush=True,
                    )
    finally:
        stop_server(process)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
