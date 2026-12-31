# Pulling over beside parked cars for an ambulance (30 December 2026)

[Issue #239](https://github.com/BrendanH18/OpenStreetDrive/issues/239): on `main` at `76206f4e` the
CI benchmark counts one failed yield for Rules on Kitsilano `city` in snow, seed 1, route `s1-7`
(11 of 12 routes pass).

## What happened

The car is on West 6th Avenue (edge `e219`) after two re-routes round closed roads. An ambulance
(`ambulance_3`) comes up from behind in the other lane.

| Time | What happens |
|---:|---|
| 525.63 s | The siren calls for a pull-over. The car does 2 m/s, with an 8 m steering run planned to 0.30 m right of its lane's centre |
| 525.67 s | `pull_over` is offered and clear. Rules takes `stop_at_line`, for a stop sign about 60 m ahead |
| 527.00 s | After five such decisions Rules takes `pull_over`, with about 5 m of the run left |
| 530.9 s | The car stands 0.192 m right of its lane's centre |
| 544.62 s | The ambulance draws level. The audit wants 0.2 m and counts a failed yield |

## The cause

The driver was wrong and the audit was right. The way over was free, planner and audit agreed that
0.30 m could be reached, and the car had 19 s in which to do it. The 0.2 m test is unchanged.

Rules scores each candidate, lowest first. At 525.67 s `stop_at_line` scored −12.32 and `pull_over`
−10.81, although a pull-over for a siren earns −15. It was charged 10.19 for a closing gap
(`close_gap`: 3 points for each metre under 3 m). The forward sim measures `min_gap_m` straight
ahead of the car as it points at each moment. While the car is angled to the kerb, the parked car it
is about to stop beside is in front of its nose, and the gap read about −0.4 m. The same sim found no
contact.

The delay of 1.3 s was enough to miss. What was left of the run was more than the 4 m below which
the planner steers harder, and too little for ordinary steering to reach 0.2 m.

Snow has no part in it: the regression layouts below fail in the dry too.

## Why only CI saw it

The same commit passed 12 of 12 on Boat, where the car takes a different detour and never meets this
ambulance beside these parked cars. The difference is in the benchmark's connection to the local
server, not in the simulation:

- `server.py` closes a connection that has been idle for 5 s (`KEEP_ALIVE_SECONDS`, #222). Under Node
  22.23.5 with `--jobs 4`, a drive's re-route request can go out on a connection the server has just
  closed, and fails with `UND_ERR_SOCKET`. It did not happen in any run under Node 22.23.2.
- `Autopilot.reroute()` then plans the detour in the page (`browserRoute`). That router gives one
  route where the server gives up to three, so the drive goes another way (`reroute` events with
  `count: 1` instead of 3).

In the failing CI run this changed `s1-6`, `s1-7`, `s1-9` and `s1-12` in all four city weathers, and
the second re-route of `s1-4` in snow. It depends on timing: one dry run under Node 22.23.5 lost no
request. Forcing the in-page router on `s1-7` reproduces the failure under Node 22.23.2 as well.

## The fix

Rules no longer charges `close_gap` to a manoeuvre that is meant to end off its lane's centre
(`static/js/brain/rules.js`). It uses the test it already had for this, `rulesLaneGoal`, which only the
emergency feature's `pull_over` answers. Contact with a parked car, and overrunning the stop, still
reject the pull-over in its forward sim. `close_gap` counts as before for every other candidate.

Sensing, candidates, model wording, traffic and the audit are unchanged.

With the in-page router, `s1-7` in snow now pulls over at the first decision, stands 0.282 m over and
passes.

## Regression

`scripts/test_emergency_kerb_gap.mjs` puts the car at 1.96 m/s beside a row of parked cars, in three
layouts and four weathers, with a stop sign ahead and an ambulance behind. It checks that Rules
chooses the pull-over at the first decision, touches nothing, stops, and passes the audit when the
ambulance draws level, and that `close_gap` still counts for a candidate that stays in the lane.
Before the fix it fails on the first layout, dry, with the car 0.181 m over.

In a wider scan of 684 such layouts the audit counted 12 failed yields before the fix and none after,
with no contact either way.

## Comparison

Rules, lockstep, suite `v6`, seed 1 and 12 routes on Kitsilano unless the row says otherwise. Before
is `76206f4e`. "Changed" counts routes that differ in any field but timings.

| Leg | Before | After | Changed |
|---|---|---|---|
| Node 22.23.2 (no dropped requests): `bare`, dry | 12/12 | 12/12 | 0 |
| `city`, dry | 12/12 | 12/12 | 0 |
| `city`, rain | 12/12 | 12/12 | 0 |
| `city`, fog | 12/12 | 12/12 | 0 |
| `city`, snow | 12/12 | 12/12 | 0 |
| CI's conditions (Node 22.23.5, `--jobs 4`): `city`, dry | 12/12 | 12/12 | 0 |
| `city`, rain | 12/12 | 12/12 | 0 |
| `city`, fog | 12/12 | 12/12 | 0 |
| `city`, snow | 11/12 | 12/12 | 1 (`s1-7`) |
| Hard city slice | 5/5 | 5/5 | 0 |
| Kitsilano held out, `city`, dry | 11/12 | 11/12 | 0 |
| 11 other maps, `city`, dry, two routes each, and Mount Pleasant's covering rows | 43/48 | 43/48 | 0 |
| Challenges and road tests, guarded | 62/62 | 62/62 | 0 |

`s1-7` in snow goes from a failed yield to a pass, 589.4 s to 589.2 s. No other route changed. The
before side of CI's conditions is the failing CI run's own artifacts; the after side ran on Boat. The
dry leg there ran four times: three runs took CI's detours and match CI on all 12 routes, and one lost
no request and matches the Node 22.23.2 leg. The five failures on other maps are all in Mount
Pleasant's covering rows (1, 2, 3, 7 and 12) and are the same before and after.

No result changed under suite `v6`'s own conditions with the server's detours, so the suite stays at
`v6`. The committed stub model recording still replays and no Jev fixture is stale. The ten-minute
device check drive passes.

## The dropped request

The Node runners now send every request on a connection of its own (`scripts/server_fetch.mjs`,
`scripts/test_server_fetch.mjs`), so none goes out on one the server is ending, and a drive's detour no
longer depends on timing. A retry would have fixed it too, but could ask a paid model twice.
Under Node 22.23.5 with `--jobs 4`, all 12 snow routes now match a run under Node 22.23.2 with one job.

## Still open

- **A late start still fails.** With `pull_over` withheld after the siren on `s1-7`, the car passes when
  it starts up to 1.0 s late (0.214 m) and fails from 1.2 s (0.192 m). From 1.8 s the harder steering
  applies and it gets only 0.003 m over. A driver that hesitates there, a model for example, still
  fails to yield.
