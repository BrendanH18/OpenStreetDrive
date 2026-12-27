// "Chasing the ball": a ball rolls out from between the cars parked along a residential street in
// Kitsilano (sim/ball-chase.js), and a child runs out after it from behind them (hidden hazards on: the
// parked cars hide the child, sim/hidden-hazards.js). The site: the first block, in the map's edge order,
// of the challenge's `street` (or any, where it has none) that is a straight, two-way residential street
// with one lane each way, a parking lane on the right, a limit of 40 km/h or more, no marked crosswalk,
// school or playground zone or speed hump, and room to park all along BALL_ROW_M either side of the
// gap's line (ballSites). Its right kerb is lined with cars BALL_GAP_M apart, the gap the ball comes out
// of in the middle, wider (BALL_OPEN_M); cars line the far kerb too. The car starts from a standstill in
// its lane, its front BALL_START_M short of the gap's line; the ball rolls out in plain view once the
// car's front is BALL_TRIGGER_M short of it, and the child follows CHILD_AFTER_S later, too late for a
// car still at the street's 50 km/h to stop, in time for one that slowed when it saw the ball. The route
// ends BALL_PAST_M past it.
import { routeFromLanes } from "../../demo/routing.js";
import { CAR } from "../../sim/vehicle.js";
import { parkingBlocks, residentialSites, rowRears, parkBothSides } from "./shared/kerb.js";
import { rng } from "../../common.js";
import { routeScenario } from "./shared/kit.js";

export const challenge = {
  id: "chasing-the-ball",
  title: "Chasing the ball",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 52042,
  icon: "●",
  difficulty: "Anticipation",
  hazard: "ball",
  balls: true,
  hidden: true,
  street: "West 7th Avenue",
  description:
    "A ball rolls out of a gap between parked cars on West 7th Avenue. The cars hide the sidewalk it came from.",
  lesson:
    "Treat the gap the ball came from as the likely place a child will appear. Get down to a speed that lets you stop before that gap, and wait until the child is safely clear before moving on.",
};

export const BALL_START_M = 120,
  BALL_TRIGGER_M = 28,
  BALL_PAST_M = 40,
  CHILD_AFTER_S = 1.2;
export const BALL_ROW_M = [55, 30],
  BALL_GAP_M = 1.4,
  BALL_OPEN_M = 2.2;
const HIDE_IN_M = 0.6,
  FAR_ROW_M = [45, 35];

export const ballSites = residentialSites((map, residential) => {
  const crossed = new Set((map.crosswalks || []).map((c) => c.edge));
  const at = BALL_START_M + (CAR.length - CAR.rearOverhang) + 4;
  const blocks = parkingBlocks(
    map,
    at - BALL_ROW_M[0],
    at + BALL_ROW_M[1],
    at + BALL_PAST_M,
    (e) => residential(e) && (e.limit || 0) >= 40 / 3.6 - 0.1 && !crossed.has(e.id),
  );
  return blocks.map((e) => ({ edge: e.id, at, name: e.name }));
});

export function ballScenario(map, challenge) {
  const site = ballSites(map, challenge.street)[0];
  if (!site) throw new Error(`No residential street with room for the "Chasing the ball" challenge.`);
  const e = map.edges.get(site.edge),
    lane = map.lane(e.id, e.lanes - 1),
    k = lane.length / e.length;
  const front = CAR.length - CAR.rearOverhang;
  const s = (site.at - BALL_START_M - front) * k;
  const route = routeFromLanes(map, [lane], s, (site.at + BALL_PAST_M) * k);
  return routeScenario(challenge, lane, s, route, { ball: { edge: e.id, at: site.at } });
}

// The cars along both kerbs, staying put, and the ball waiting in the gap on the right (the world's own
// balls off).
export function placeBall(world, { edge, at }, seed) {
  const rears = rowRears(
    at - BALL_ROW_M[0],
    at + BALL_ROW_M[1],
    at - BALL_OPEN_M / 2,
    at + BALL_OPEN_M / 2,
    BALL_GAP_M,
  );
  const lat = parkBothSides(world, world.map.edges.get(edge), rng(seed), rears, {
    at,
    row: FAR_ROW_M,
    spacing: 1.2,
    jitter: 1.8,
  });
  const balls = world.balls;
  balls.target = 0;
  const ball = balls.place(
    { edge, s: at, lat: lat - CAR.width / 2 + HIDE_IN_M, side: 1 },
    {
      trigger: BALL_TRIGGER_M,
      speed: 3.6,
      drift: 0.25,
      delay: CHILD_AFTER_S,
      childSpeed: 2.5,
      color: 0xe8322b,
      id: "challenge_ball",
      keep: true,
    },
  );
  return { ballId: ball.id, at: [ball.gap.x, ball.gap.y] };
}

export { ballScenario as scenario };

export function install(world, _fleet, challenge, scenario) {
  Object.assign(world.challenge, placeBall(world, scenario.ball, challenge.seed));
}

export function step(world) {
  const state = world.challenge;
  if (!state.triggered && world.balls.balls.some((b) => b.id === state.ballId && Number.isFinite(b.out)))
    state.triggered = true;
}
