// A police officer directing traffic in the middle of a junction (sim/traffic-officer.js): a person in a
// hi-vis vest with reflective bands, a peaked cap and white gloves, turned to face the traffic they hold.
// Waving one axis through, one arm is held up palm out toward the held traffic (STOP) and the other, out
// to the side, beckons the waved traffic on; holding everyone, both arms are out, still. Their cruiser,
// lights flashing, is drawn here when it stands up on the kerb (render-only); one parked in a bay is a
// parked car, drawn with the others (main.js). Render-only throughout; depth-tested, above the ground.

import { animationTime } from "./actor-motion.js";
import { retireActor } from "./actor-resources.js";
import { createPersonMesh, syncPerson } from "./people.js";
import { createRoadsideMesh, syncRoadside } from "./roadside.js";

const TURN_RAD_S = 2.5; // how fast the officer turns to face the traffic held
const WAVE_S = 1.1; // one beckoning wave
// The officer: a hi-vis vest over a dark uniform, a peaked cap and white gloves (render/people.js).
export function createOfficerMesh(officer) {
  const m = createPersonMesh(`${officer.id}:officer`, { worker: true, police: true });
  m.name = "traffic-officer";
  m.userData.officer = { psi: officer.face, t: 0 };
  return m;
}

// Place the officer, turn them toward the traffic they hold, and pose their arms. Call each frame.
export function syncOfficer(mesh, officer, dt, camera) {
  const u = mesh.userData,
    o = u.officer;
  dt = animationTime(dt);
  const d = Math.atan2(Math.sin(officer.face - o.psi), Math.cos(officer.face - o.psi));
  o.psi += Math.max(-TURN_RAD_S * dt, Math.min(TURN_RAD_S * dt, d));
  o.t += dt;
  syncPerson(mesh, { x: officer.x, y: officer.y, psi: o.psi, v: 0, phase: 0, frozen: 0 }, camera);
  if (!mesh.visible) return;
  const [left, right] = u.arms;
  // (the right hand up, palm out, toward the traffic held: STOP)
  right.shoulder.rotation.set(0, 0, Math.PI / 2);
  right.elbow.rotation.set(0, 0, Math.PI / 2);
  // (the left arm out to the side: beckoning the waved traffic on, or still while everyone is held)
  left.shoulder.rotation.set(Math.PI / 2, 0, 0);
  left.elbow.rotation.set(
    0,
    0,
    officer.phase === "clear" ? 0 : 0.25 + 1.1 * (0.5 + 0.5 * Math.sin((2 * Math.PI * o.t) / WAVE_S)),
  );
}

// Every officer standing now, and their cruisers up on the kerb: a mesh each, by id, made and dropped as
// they come and go (a restored checkpoint included).
export class OfficerView {
  constructor(scene) {
    this.scene = scene;
    this.officers = new Map();
    this.cruisers = new Map();
  }
  sync(world, dt, camera, lightsOn = 0, t = world.t, seek = false) {
    const officerIds = new Set();
    const cruiserIds = new Set();
    const jumped = seek || (this.lastT != null && (world.t < this.lastT || world.t - this.lastT > 1));
    this.lastT = world.t;
    for (const o of world.officers?.list || []) {
      officerIds.add(o.id);
      let m = this.officers.get(o.id);
      if (!m) {
        m = createOfficerMesh(o);
        this.scene.add(m);
        this.officers.set(o.id, m);
      }
      if (jumped) {
        m.userData.officer.psi = o.face;
        m.userData.officer.t = 0;
      }
      syncOfficer(m, o, dt, camera);
      const car = o.cruiser && !o.cruiser.parked ? o.cruiser.vehicle : null;
      if (!car) continue;
      cruiserIds.add(car.id);
      let c = this.cruisers.get(car.id);
      if (!c) {
        c = createRoadsideMesh(car);
        this.scene.add(c);
        this.cruisers.set(car.id, c);
      }
      syncRoadside(c, car, dt, t, lightsOn);
    }
    for (const [map, ids] of [
      [this.officers, officerIds],
      [this.cruisers, cruiserIds],
    ])
      for (const [id, m] of map)
        if (!ids.has(id)) {
          retireActor(m);
          map.delete(id);
        }
  }
}

export const view = {
  mount: {
    order: 13,
    run({ scene, world }) {
      return world.officers?.enabled ? new OfficerView(scene) : null;
    },
    frame: (officers, { world, camera, dt, lightsOn, t, seek }) => officers.sync(world, dt, camera, lightsOn, t, seek),
  },
  // (an officer's cruiser parked in a bay at the corner, its lights on: sim/traffic-officer.js)
  parked: {
    order: 2,
    sync(world, meshOf, { dt, t, lightsOn }) {
      for (const o of world.officers?.list || [])
        if (o.cruiser?.parked) syncRoadside(meshOf(o.cruiser), o.cruiser.vehicle, dt, t, lightsOn);
    },
  },
};
