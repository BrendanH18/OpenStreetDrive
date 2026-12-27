// Track stop-line entry and place crossing pedestrians for turns on red.
import { Pedestrian } from "../static/js/sim/pedestrians.js";
import { phaseOf, STOP_ZONE_M } from "../static/js/sim/signals.js";

// Measure the longest uninterrupted pause before the bumper first crosses the line,
// independently of the driver's stop memory and the audit's entry decision.
export function trackEntry(signal, group, hz) {
  let ticks = 0;
  return {
    stoppedFor: 0,
    light: null,
    sample(t, speed, bumperToLine) {
      if (this.light !== null) return;
      if (bumperToLine <= 0) {
        this.light = phaseOf(signal, t)[group];
        return;
      }
      ticks = bumperToLine < STOP_ZONE_M && Math.abs(speed) < 0.2 ? ticks + 1 : 0;
      this.stoppedFor = Math.max(this.stoppedFor, ticks / hz);
    },
  };
}

// Waiting at the near curb of West Street, or already crossing in front of the car.
export function pedestrian(world, { crossing = false } = {}) {
  const info = world.crowd.legsAt.get("c"),
    leg = info.list.find((l) => l.st.edge.id.startsWith("w"));
  const side = leg.ends[1][1] < 0 ? 1 : -1,
    from = leg.ends[side],
    to = leg.ends[-side];
  const cross = { node: "c", leg, from, to };
  const at = crossing ? [from[0] + (to[0] - from[0]) * 0.3, from[1] + (to[1] - from[1]) * 0.3] : from;
  const ped = new Pedestrian({
    id: "ped",
    x: at[0],
    y: at[1],
    psi: Math.PI / 2,
    v: crossing ? 1.3 : 0,
    speed: 1.3,
    path: [{ p: to, cross }],
    crossing: crossing ? cross : null,
    waiting: 0,
    phase: 0,
    look: 1,
  });
  world.crowd.list.push(ped);
}
