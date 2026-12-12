// A school crossing guard's hand-held STOP sign (sim/crossing-guard.js): a round red sign with a white
// border and STOP on both faces, on a pole in the guard's right hand. The guard is a person in a hi-vis
// vest (render/people.js `worker`); the sign goes on that person's mesh, held up high, the arm raised,
// while it is up, and carried low at the guard's side while it is down.

import * as THREE from "three";
import { gripAt } from "./people.js";
import { postMaterial, texture } from "./work-zone.js";

const LIFT_SECONDS = 0.3;
const POLE_M = 1.55;
const DISC_R = 0.23;

const face = () =>
  texture("guard-stop", (ctx, n) => {
    ctx.beginPath();
    ctx.arc(n / 2, n / 2, n / 2 - 2, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(n / 2, n / 2, n / 2 - 14, 0, Math.PI * 2);
    ctx.fillStyle = "#c8102e";
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold ${n * 0.27}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("STOP", n / 2, n / 2 + 4);
  });

// Put the sign in a person mesh's right hand (local +X is forward, +Z the right side). Returns the mesh.
export function addGuardSign(mesh) {
  const sign = new THREE.Group();
  sign.name = "crossing-guard-sign";
  sign.add(
    new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, POLE_M, 6).translate(0, POLE_M / 2, 0), postMaterial),
    new THREE.Mesh(
      new THREE.CylinderGeometry(DISC_R, DISC_R, 0.022, 24, 1, true)
        .rotateZ(Math.PI / 2)
        .translate(0, POLE_M + DISC_R * 0.8, 0),
      postMaterial,
    ),
  );
  const material = new THREE.MeshStandardMaterial({ map: face(), transparent: true, alphaTest: 0.5, roughness: 0.5 });
  for (const side of [1, -1]) {
    const disc = new THREE.Mesh(new THREE.CircleGeometry(DISC_R, 24), material);
    disc.rotation.y = (side * Math.PI) / 2;
    disc.position.set(side * 0.012, POLE_M + DISC_R * 0.8, 0);
    sign.add(disc);
  }
  mesh.add(sign);
  mesh.userData.carries = false; // the hand carrying the paddle cannot also hold an umbrella
  mesh.userData.guardSign = sign;
  mesh.userData.guardArm = mesh.userData.arms?.find((a) => a.side > 0) || null;
  return mesh;
}

const grip = new THREE.Vector3();
// Keep both faces aimed along the road even when the guard walks across it.
// While waiting, turn the sign edge-on so it doesn't give a false STOP.
export function syncGuardSign(mesh, ped, post, elapsed = 0) {
  const sign = mesh?.userData.guardSign;
  if (!sign) return;
  const up = ped.paddle === "up";
  // Turn the face on the exact signal tick. Lift and lower the pole with the
  // post's clock so a seek or pause preserves the hand's place in the gesture.
  const moving = post?.phase === (up ? "out" : "idle") && Number.isFinite(post.t);
  const progress = moving ? THREE.MathUtils.smoothstep(post.t + elapsed, 0, LIFT_SECONDS) : 1;
  const lift = up ? progress : 1 - progress;
  const yaw = (post?.heading ?? mesh.rotation.y) - mesh.rotation.y;
  sign.position.set(0.04 + 0.3 * lift, 0.05 + 0.45 * lift, 0.3);
  sign.rotation.set(0, up ? yaw : yaw + Math.PI / 2, -0.15 * (1 - lift), "ZXY");
  const arm = mesh.userData.guardArm;
  if (arm && !(ped.frozen > 0)) {
    grip
      .set(0, 0.96 - 0.16 * lift, 0)
      .applyQuaternion(sign.quaternion)
      .add(sign.position);
    gripAt(mesh, arm, grip.x, grip.y, grip.z);
  }
}

export const view = {
  person: {
    order: 1,
    mount(mesh, person) {
      if (person.crossingGuard) addGuardSign(mesh);
    },
    sync(mesh, person, world, t) {
      if (!person.crossingGuard || !mesh.visible) return;
      // Restoring a recording replaces the post object.
      const post = world?.crossingGuards?.posts.find((p) => p.id === person.crossingGuard);
      syncGuardSign(mesh, person, post, t - world.t);
    },
  },
  // (the children a guard walks across)
  transientPeople: ["kid_g"],
};
