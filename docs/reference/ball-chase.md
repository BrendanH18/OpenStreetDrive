# A ball, then a child (`sim/ball-chase.js`)

`World` option `balls` is on in free drives unless `?balls=0`, and in the **Chasing the ball**
challenge (`balls: true`). It is independent of `hazards`, which free drives also turn on. One ball
at a time, 20–60 s into a drive and 60–150 s after the last (retrying every 5 s), by day
(`visibility.night < 0.5`) and not in snow, `BallChase.spawn` looks along the residential (or living)
street the car is on for a gap of 0.9–3.5 m between two cars parked parallel at either kerb,
50–110 m ahead of its front and on its route; the ball waits there, 0.6 m in from the cars' traffic
side, until the car's front is 26–42 m short of the gap's line (`frontToGap`), then rolls out (all
from its own random stream). A ball that waits more than 60 s, or that the car has passed, goes.

The ball (radius 0.11 m) leaves the gap across the street at 3–4.5 m/s, with up to 0.5 m/s along
it. Rolling resistance slows it at 0.35 m/s²; at the asphalt's edge, or a parked car's side, it
bounces back keeping 45% of its speed that way (and 85% overall), and it comes to rest below
0.05 m/s. It is not an obstacle: nothing steers round or stops for the ball itself, and a vehicle
whose body passes over it squashes it flat (`burst`) where it is. 1–2 s after it rolls out, a child
(`kid_ball_<ball id>`, a `Pedestrian` with `child`, `dart` and `ballChase` set) comes out of the same
gap at 2.3–2.7 m/s (2.6–3.1 m/s crossing), without looking, on a crossing from the gap to beyond the
far kerb through the ball (so `crosswalkConflict` sees it for everyone), following the ball. Within
0.45 m of it they pick it up (0.8 s), then walk back to the gap at 1.5 m/s, looking, and on to the
sidewalk and home; the ball goes with them. A vehicle standing across that way that has held them
up for 1 s (one that stopped over the gap for them, say, and waits for them in turn) they walk round:
from beside its body first straight out from its side, then round its nearer end 0.6 m clear, and on
(`walkRound`, at most three times on one way back). One they picked the ball up beside, their way
back leading away from it, does not hold them up (`scripts/test_ball_child_standoff.mjs`). The child is one of the crowd: in `obstaclesNear`,
hit as any pedestrian, drawn as any child.

Who has seen what is kept per ball: `seenBy` (driver id, or `"ego"`, to the time it first saw the
ball: `ballVisible`, in its line of sight and, with hazards on, not behind a parked car,
`ballHidden`) and `childSeenBy` (the driven car by `World.sees`, so parked cars hide the child with
hazards on; traffic by line of sight). For a driver that has seen the ball, the warning stands
(`warningStands`) from 0.3 s after it until the child it has seen is back at the kerb (or gone), or
8 s pass with no child seen (40 s at most). Sensing (`ballInRoad`) and traffic (`ballCover`) use
`gapCrossing` to locate the gap's line across the street along the driver's route or path.
`coverSpeed(d)` gives the speed from which a driver reacting within 0.75 s and braking at
`comfort().decel` stops 2 m short of that line, with a floor of 1.5 m/s (on a dry road about 43 km/h
40 m out, 28 km/h at 20 m and 17 km/h at 10 m; in rain 35, 23 and 14). Sensing reports `ball_in_road` (`gap_m`, `stop_s_route`, `side`,
`ball`, `child`: `not_seen`/`in_road`/`clear`, `child_id`, `warning`, `limit_mps`,
`cover_left_s`) and caps `snap.limit`; `desiredSpeed` names it. The `slow_for_ball` candidate
aims at the cover speed for where the car will be at the end of the prediction; forward sims reject
`passes_ball_gap_too_fast` for crossing the gap's line faster than 1 m/s over the crawl while the
warning stands. Rules prefers `slow_for_ball` unless someone is crossing ahead; the cautious agent
takes it whenever it is eligible and no one is. Models get a `ball_in_road` field, a situation
clause saying when `slow_for_ball` is correct, and a line in the system prompt. Traffic
(`ballYield`) caps its speed at the cover speed for where it will be in a second (its IDM eases
off gently above a ceiling).

The audit (`auditBalls`) measures the distance from the car's front bumper to the line (`frontToGap`).
From 1 s after the car sees the ball, while the warning stands and the line is ahead, the audit allows
1 m/s above the higher of the cover speed and the speed achievable by braking at `comfort().decel`
from then on. Exceeding that allowance and crossing the line while the warning stands counts once per
ball as `ball_warnings_ignored`, reported (and failing a drive) only once a ball has rolled out
within 60 m of the car (`World.ballsSeen`). The drive score costs 25 safety points each, with an
incident, a coaching tip and a replay marker. The renderer (`render/ball-chase.js`) draws the
ball panelled in its colour and white, turning as it rolls, resting on the asphalt and
depth-tested; flattened once burst; and in front of the child who carries it. The HUD says BALL IN
THE ROAD · A CHILD MAY FOLLOW (with the cover speed), then CHILD CHASING THE BALL · STOP; AI eyes
outlines the child.

**Chasing the ball** (`chasing-the-ball`, seed 52042, Kitsilano, West 7th Avenue, dry afternoon,
hidden hazards on): the first block of the street that is a straight, two-way residential street
with one lane each way, a parking lane on the right, a limit of 40 km/h or more, no marked
crosswalk, school or playground zone or speed hump, and room to park all along (`ballSites`). Cars
line the right kerb 1.4 m apart from 55 m before the gap's line to 30 m past it, the gap itself
2.2 m, and the far kerb too. The car starts from a standstill 120 m short of the line; the ball
(red, 3.6 m/s, 0.25 m/s drift) rolls out in plain view once its front is 28 m short, and the
child follows 1.2 s later. Rules and the cautious agent both slow down and give the child room to
cross. A driver who keeps to 50 km/h passes the gap
too fast (`ball_warnings_ignored`) and hits the child. Checks: `scripts/test_ball_chase.mjs` (its
`--write-snapshot` writes the live-model case `data/snapshots/chasing_the_ball.json`).

## Agent rules

Follow the [shared opt-in feature rules](../../AGENTS.md#opt-in-features).
The core hooks live in `sim/features/balls.js` ([feature interface](../feature-interface.md)).

- **Balls rolling into the street are opt-in.** Enable `World.balls` in free drives unless `?balls=0`
  and in challenges with `balls: true`. Use its own random stream for daytime, snow-free encounters
  on residential streets. A child (`kid_ball_<ball id>`, with `child` and `ballChase` set) runs out
  after the ball from the same gap between parked cars 1–2 s later, fetches it and goes home.
  Keep the child in `world.obstaclesNear`. A vehicle can squash the ball without a collision.
  The independent `hazards` option lets parked cars hide the child (`World.sees`) and the ball in
  the gap (`ballHidden`). Once in the road the ball is in plain view.
- Use `warningStands` and `coverSpeed` for sensing, traffic and the audit. Drivers who see the
  ball slow to a speed that lets them brake short of the gap, down to a crawl. Keep that limit
  until the child returns to the kerb or 8 s pass without seeing a child, up to 40 s in all.
  The sensed `ball_in_road` caps `snap.limit` and informs `slow_for_ball` and `passes_ball_gap_too_fast`.
  Traffic uses `ballCover` through `ballYield`. Report `ball_warnings_ignored` and apply its
  failure threshold only after `World.ballsSeen`. With balls disabled, skip all placement,
  simulation and random draws to preserve seeded results and report fields.
