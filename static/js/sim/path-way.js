// What lies along a traffic driver's path, worked out once for as long as the path stays as it is: the turn at
// the end of each street, the streets with a traffic control or with snowbanks that narrow them, and the potholes
// and calming devices with where each is along the path. Every driver asks for these 60 times a second, and they
// change only when its path is extended, trimmed or planned again.
//
// Kept with the path's index (map/polyline-index.js), so with its points: NpcPath (sim/npc.js) replaces those
// whenever it adds a street or moves the start of the path. Dropping a street behind it can leave them as they
// are, so the streets are checked too.

import { polylineIndex } from "../map/polyline-index.js";

class Way {
  constructor(edges) {
    this.edges = edges;
    this.first = edges[0];
    this.count = edges.length;
    this.turns = [];
    this.controlled = null;
    this.holes = this.holesOf = null;
    this.devices = this.devicesOf = null;
    this.zoned = this.zonedOf = null;
    this.narrowed = this.narrowedOf = null;
  }

  // The turn from street `i` of the path onto the next ("straight" from the last).
  turn(map, i) {
    const known = this.turns[i];
    if (known !== undefined) return known;
    for (let k = this.turns.length; k <= i; k++) {
      const next = this.edges[k + 1];
      this.turns.push(next ? map.classifyTurn(map.turnAngle(this.edges[k].id, next.id)) : "straight");
    }
    return this.turns[i];
  }

  // The places on the path of its streets with a traffic control, in order.
  controls() {
    if (!this.controlled) {
      this.controlled = [];
      for (let i = 0; i < this.count; i++) if (this.edges[i].control) this.controlled.push(i);
    }
    return this.controlled;
  }

  // The streets of the path with something `on(street)` gives (a list, or null), each with what `place(street, thing)`
  // makes of it: [{ street, start, things }], `start` the furthest along that any street so far starts.
  gather(on, place) {
    const out = [];
    let start = -Infinity;
    for (const street of this.edges) {
      start = Math.max(start, street.sStart);
      const list = on(street);
      if (list?.length) out.push({ street, start, things: list.map((thing) => place(street, thing)) });
    }
    return out;
  }
}

export function wayOf(path) {
  const index = polylineIndex(path.pts, path.cum),
    { edges } = path,
    { way } = index;
  if (way !== null && way.edges === edges && way.count === edges.length && way.first === edges[0]) return way;
  return (index.way = new Way(edges));
}
