// "First snow in Centretown": the second compound drive (ROADMAP 9.3). One drive of about 990 m in
// Ottawa on packed snow, from Metcalfe Street's pedestrian crossover at McLeod Street, right up
// Metcalfe Street through the lights at Gladstone Avenue and Somerset Street, and right along Somerset
// Street West across Elgin Street to a work zone, through three situations the single challenges
// teach one at a time, and in dry weather:
//
//  1. a person is already crossing the pedestrian crossover from the far side, slowly ("Wait for the
//     far curb", placed by its `placeCrossoverWalker`), as the car sets off towards it;
//  2. the lights at Gladstone Avenue, at Somerset Street, where the route turns right, and at Elgin
//     Street (the signal plans unchanged: what they show depends on how the car has driven so far);
//  3. past Elgin Street a flagger holds STOP while cars come through the one lane from the other end
//     ("Follow the flagger", placed by its `placeWorkZone`); in snow the car sees the paddle only
//     40 m out.
//
// Snow is what joins them: grip is a quarter of the dry road's, so every stop needs several times
// the room, and sight ends at 40 m. A speed held a few seconds too long cannot be taken back.
// Only existing world features are switched on (pedestrian crossovers), and every actor is placed with
// a part an existing challenge uses; nothing here changes how anything drives. Listed apart from the
// challenges (lab/challenges.js `COMPOUND_DRIVES`). What it measures:
// docs/validation/compound-drive-first-snow-2026-12-10.md.
import { routeFromLanes } from "../../demo/routing.js";
import { pointAt, headingAt, cumulative, projectPoint } from "../../map/mapdata.js";
import { SPAN_M, workZoneSites } from "../../sim/work-zone.js";
import { placeCrossoverWalker } from "./pxo-far-curb.js";
import { followZone, placeWorkZone, releaseZoneCars } from "./flagger.js";

export const challenge = {
  id: "first-snow",
  compound: true,
  title: "First snow in Centretown",
  map: "ottawa",
  weather: "snow",
  time: "afternoon",
  seed: 64042,
  icon: "⛓",
  difficulty: "Compound drive",
  hazard: "compound-snow",
  pxo: true,
  limit_s: 420,
  street: "Metcalfe Street",
  description:
    "Drive about 990 m through Centretown on packed snow. Someone is already on the Metcalfe Street crossover at McLeod Street, the lights at Gladstone Avenue and Somerset Street come up on the way north, and past Elgin Street on Somerset a flagger holds up STOP.",
  lesson:
    "On snow every stop needs far more room, so ease off as soon as a stop may be needed and keep your speed down between them. Hold at the crossover until the person reaches the far kerb, judge each light early, and stop before the flagger until the paddle turns to SLOW.",
};

// The drive: Metcalfe Street's last block before McLeod Street (e278, its crossover x2317854682),
// McLeod Street (e322), right up Metcalfe Street (e263 to e31) to Somerset Street West, right along it
// (e573) and across Elgin Street (e238) through the work zone.
const EDGES = ["e278", "e322", "e263", "e457", "e25", "e26", "e27", "e28", "e29", "e30", "e31", "e573", "e238"];
const STREETS = [
  "Metcalfe Street",
  "McLeod Street",
  ...Array(9).fill("Metcalfe Street"),
  "Somerset Street West",
  "Somerset Street West",
];
const CROSSOVER = "x2317854682";
// The car starts at rest START_BEFORE_M short of the crossover in the lane beside the far sidewalk, as
// "Wait for the far curb" does; the work zone's stop line is ZONE_A along Somerset Street past Elgin;
// the drive ends GOAL_PAST_M past the zone's far stop line, short of Cartier Street.
export const START_BEFORE_M = 55,
  ZONE_A = 40,
  GOAL_PAST_M = 12;
// The cars at the far end of the zone set off once the car's front is ZONE_TRIGGER_M from the flagger.
const ZONE_TRIGGER_M = 45;

function chain(map) {
  return EDGES.map((id, i) => {
    const e = map.edges.get(id);
    if (e?.name !== STREETS[i] || (i && !map.successors(EDGES[i - 1]).includes(id)))
      throw new Error("The compound drive needs Ottawa's Metcalfe Street from McLeod Street to Somerset Street.");
    // (the lane beside the crossover's far sidewalk, then the curb lane for the right turns)
    return map.lane(id, i === 0 || e.lanes <= 1 ? 0 : e.lanes - 1);
  });
}

export function scenario(map, challenge) {
  const lanes = chain(map),
    first = lanes[0],
    last = lanes.at(-1);
  const cw = map.pxos.find((c) => c.id === CROSSOVER);
  const site = workZoneSites(map).find((s) => s.closed === "e238");
  const lights = ["e457", "e31", "e573"].every((id) => map.edges.get(id).control?.type === "signal");
  if (!cw || cw.edge !== first.edge || !site || ZONE_A < site.lo || ZONE_A > site.hi || !lights)
    throw new Error("The compound drive needs the Metcalfe Street crossover, its lights and Somerset's work zone.");
  const startS = projectPoint(first.pts, first.cum, [cw.x, cw.y]).s - START_BEFORE_M;
  const goalS = ((ZONE_A + SPAN_M + GOAL_PAST_M) * last.length) / last.edgeRef.length;
  const route = routeFromLanes(map, lanes, startS, goalS);
  const p = pointAt(first.pts, first.cum, startS);
  return {
    id: challenge.id,
    start: {
      edge: first.edge,
      lane: first.idx,
      s: startS,
      x: p[0],
      y: p[1],
      psi: headingAt(first.pts, first.cum, startS),
    },
    route,
    goal: route.polyline.at(-1),
    traffic_seed: challenge.seed,
    compound: {
      crossover: CROSSOVER,
      zone: { closed: site.closed, open: site.open, a: ZONE_A },
      lights: ["e457", "e27", "e31", "e573"].filter((id) => map.edges.get(id).control?.type === "signal"),
    },
    tags: {
      length_m: Math.round(cumulative(route.polyline).at(-1)),
      signals: lanes.filter((l) => l.edgeRef.control?.type === "signal").length,
      stops: lanes.filter((l) => l.edgeRef.control?.type === "stop").length,
      lefts: route.turns.filter((t) => t.dir === "left").length,
      rights: route.turns.filter((t) => t.dir === "right").length,
    },
  };
}

export function install(world, fleet, challenge, scenario) {
  const setup = scenario.compound;
  const { ped, from } = placeCrossoverWalker(world, setup.crossover);
  const zone = placeWorkZone(world, fleet, setup.zone, challenge.seed);
  Object.assign(world.challenge, {
    at: from,
    pedestrianId: ped.id,
    // (the walker is already crossing: the drive's hazard event)
    triggered: true,
    compound: {
      // (the flaggers' state, as "Follow the flagger" keeps it)
      zone: { ...zone, triggered: false },
      stage: {},
    },
  });
}

// The stages: the walker reaching the far sidewalk, and the cars at the far end of the work zone
// setting off once the car comes up to it.
export function step(world, fleet) {
  const c = world.challenge.compound,
    zone = c.zone,
    front = world.ego.spec.length - world.ego.spec.rearOverhang;
  const walker = world.crowd.list.find((p) => p.id === world.challenge.pedestrianId),
    arrived = !walker?.path.length;
  if (!c.stage.crossed && arrived) c.stage.crossed = world.t;
  if (walker && arrived) {
    walker.frozen = 1e6;
    walker.v = 0;
  }
  const local = world.ego.toLocal(...zone.at);
  if (!zone.triggered && local.ahead > 0 && local.ahead < ZONE_TRIGGER_M + front && Math.abs(local.right) < 12) {
    zone.triggered = true;
    c.stage.zone = world.t;
    releaseZoneCars(fleet, zone);
  }
  followZone(world, fleet, zone);
  if (zone.released && c.stage.slow === undefined) c.stage.slow = world.t;
}
