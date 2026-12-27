// Between the cars: hidden hazards on (sim/hidden-hazards.js). A straight block of a quiet two-way street
// with one lane each way, a parking lane on the right, a limit of 40 km/h or more and no school or
// playground zone, its right kerb lined with cars STEP_GAP_M apart (bumper to bumper) from STEP_ROW_M[0]
// before the child's line to STEP_ROW_M[1] past it, wherever one may park; the child stands hidden
// between two of them, STEP_HIDE_M in from their traffic side. The car starts from a standstill in its
// lane, its front STEP_START_M short of the child's line; the route ends STEP_PAST_M past it, on its
// street. Once the car's front is STEP_OUT_M from their line, they step out and walk across the street
// at STEP_MPS without looking: at the blind-spot speed the car stops short of them, at the street's 50 it
// cannot.
// (On the challenge's `street`, where it has a block long enough.)
import { pointAt, headingAt } from "../../map/mapdata.js";
import { CAR } from "../../sim/vehicle.js";
import { curbOffset } from "../../sim/roadside.js";
import { parkingBlocks, rowRears } from "./shared/kerb.js";
import { QUIET, STEP_OUT_M } from "../../sim/hidden-hazards.js";
import { rng } from "../../common.js";
import {
  byLaneEdge,
  blockPlan,
  frontWithin,
  streetScenario,
  parkCar,
  placeWalker,
  releasePedestrian,
  stepAuthored,
} from "./shared/kit.js";

export const challenge = {
  id: "step-out",
  title: "Between the cars",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 26042,
  icon: "⁞",
  difficulty: "Sight lines",
  hazard: "step-out",
  hidden: true,
  street: "Stephens Street",
  description:
    "Parked cars line the kerb on Stephens Street. You can see the road ahead, but someone beside the cars could be hidden.",
  lesson:
    "Set your speed for the nearest gap someone could step through. Lower it again when rain or snow lengthens your stopping distance, even if the posted limit stays the same.",
};

const STEP_START_M = 110,
  STEP_ROW_M = [55, 25],
  STEP_GAP_M = 1.6,
  STEP_HIDE_M = 0.6,
  STEP_PAST_M = 30,
  STEP_MPS = 1.5;
function stepOutSites(map) {
  const sites = [],
    front = CAR.length - CAR.rearOverhang,
    crossed = new Set((map.crosswalks || []).map((c) => c.edge));
  const at = STEP_START_M + front + 4;
  const blocks = parkingBlocks(
    map,
    at - STEP_ROW_M[0],
    at + STEP_ROW_M[1],
    at + STEP_PAST_M,
    (e) => QUIET.has(e.cls) && (e.limit || 0) >= 40 / 3.6 - 0.1 && !crossed.has(e.id),
  );
  for (const e of blocks) {
    sites.push(blockPlan(map, e, at - STEP_START_M - front, at + STEP_PAST_M, { stepOut: { edge: e.id, at } }));
  }
  return sites.sort(byLaneEdge);
}

export const scenario = streetScenario(
  stepOutSites,
  "This map has no straight block of a quiet two-way street with one lane each way and a parking lane, long enough and outside any school or playground zone.",
);

// The cars lining the kerb (see stepOutSites), staying put, and the child hidden between the two either
// side of their line, who will walk straight across the street to just past the far kerb without
// looking (`dart`).
function placeStepOut(world, { edge, at }, seed) {
  const map = world.map,
    random = rng(seed),
    e = map.edges.get(edge),
    lat = curbOffset(e, CAR);
  const colors = [0x8d9299, 0x2b3a55, 0xeeeeea, 0x1a1c20, 0x6b7f5e, 0x9b1e1e];
  const rears = rowRears(at - STEP_ROW_M[0], at + STEP_ROW_M[1], at - STEP_GAP_M / 2, at + STEP_GAP_M / 2, STEP_GAP_M);
  for (const [i, rear] of rears.entries()) {
    parkCar(world, e, rear + CAR.rearOverhang, lat, i + 1, colors[i % colors.length], [2, 0, 4, 1, 5, 3][i % 6]);
  }
  const p = pointAt(e.pts, e.cum, at),
    h = headingAt(e.pts, e.cum, at);
  const off = (right) => [p[0] + Math.sin(h) * right, p[1] - Math.cos(h) * right];
  const from = off(lat - CAR.width / 2 + STEP_HIDE_M),
    to = off(e.asphalt[0] - 0.4);
  const pedestrianId = placeWalker(world, from, to, h + Math.PI / 2, {
    id: "challenge_child",
    speed: STEP_MPS,
    child: true,
    dart: true,
    stepOut: true,
    look: Math.floor(random() * 1e6),
  });
  return { pedestrianId, at: from };
}

export function install(world, _fleet, challenge, scenario) {
  Object.assign(world.challenge, placeStepOut(world, scenario.stepOut, challenge.seed));
}

export const step = (world, fleet) =>
  stepAuthored(world, fleet, {
    trigger: frontWithin(STEP_OUT_M),
    release: (world, _fleet, state) => releasePedestrian(world, state),
  });
