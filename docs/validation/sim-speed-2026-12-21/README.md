# A faster simulation step and decision, 21 December 2026

[A faster simulation step, 17 December](../speed-2026-12-17/README.md) ·
[Shorter garbage collections](../less-garbage-2026-12-19/README.md) ·
[Simulation invariants](../../reference/agent-architecture.md)

A step of a city drive now takes 55 to 66% of the time it took, and a step with a decision in it 60 to
72%. That leaves a phone more of each frame to draw in, and finishes benchmarks and arena runs sooner. Every
figure is against `ab83993d`, and every drive that was compared is the same to the last bit.

| What | Before | After | Times faster |
| --- | ---: | ---: | ---: |
| One step, Kitsilano city suite | 1.41 ms | 0.78 ms | 1.8 |
| One step, Toronto city suite | 1.53 ms | 0.84 ms | 1.8 |
| One step, every challenge and road test | 0.24 ms | 0.18 ms | 1.3 |
| Garbage made by one step, two Kitsilano city routes | 1,076 KB | 654 KB | 1.6 |
| A rewind recording after ten minutes of driving | 91 MB | 62 MB | 1.5 |

## Step and decision times

Rules among the suite's traffic, seed 1, dry unless it says otherwise. Medians of three rounds, in ms.

| Suite | Routes | A step | Times faster | A step with a decision (median) | Times faster | 99th percentile, no decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Kitsilano city | 12 | 1.41 → 0.78 | 1.82 | 3.64 → 2.40 | 1.52 | 2.28 → 1.56 |
| Toronto city | 12 | 1.53 → 0.84 | 1.81 | 3.23 → 2.08 | 1.55 | 2.39 → 1.66 |
| Montreal city | 1–4 | 1.41 → 0.79 | 1.78 | 3.27 → 1.97 | 1.66 | 2.10 → 1.38 |
| Calgary city | 1–4 | 1.34 → 0.86 | 1.56 | 3.63 → 2.60 | 1.40 | 2.04 → 1.52 |
| Kitsilano city, rain | 1–4 | 1.36 → 0.86 | 1.59 | 3.60 → 2.48 | 1.45 | 2.26 → 1.75 |
| Kitsilano city, fog | 1–4 | 1.20 → 0.74 | 1.61 | 3.22 → 2.23 | 1.44 | 2.01 → 1.64 |
| Kitsilano city, snow | 1–4 | 1.58 → 1.04 | 1.52 | 3.79 → 2.63 | 1.44 | 2.54 → 2.01 |
| Kitsilano bare | 1–6 | 0.63 → 0.45 | 1.39 | 2.44 → 1.85 | 1.32 | 1.13 → 1.02 |
| Challenges, road tests, compound drives | all | 0.24 → 0.18 | 1.33 | | | |

The aim was 1.5 times on the city suite. Bare drives and challenges fall short of that: they have less
traffic, and most of the savings are in what each driver looks up.

## Long drives

Ten minutes round the device check's loop with the rewind recorder on: 36,000 steps and 1,200 checkpoints,
Kitsilano, dry. Medians of three rounds. All six drives end in the same state.

| | Before | After |
| --- | ---: | ---: |
| One step | 1.39 ms | 0.84 ms |
| One step with a decision, median | 3.89 ms | 2.54 ms |
| One step with a decision, 99th percentile | 7.40 ms | 5.40 ms |
| Steps over 8 ms | 22 | 7 |
| One checkpoint, median | 10.8 ms | 9.3 ms |
| Short garbage collections | 2,749, 1,601 ms | 1,792, 1,113 ms |
| Full garbage collections | 28, 128 ms | 20, 88 ms |
| Largest heap seen | 207 MB | 194 MB (181 to 207) |
| The recording: the last two minutes, 241 checkpoints | 91.0 MB | 62.4 MB |

## What changed

- **Kept while it holds.** The turn at the end of each street of a driver's path, the lights, holes,
  humps and snowbanks along it, the fastest speed for the bends ahead, where a car standing still is
  on its path, the angle between two streets, the sun: each was worked out 60 times a second for
  every driver, and is now worked out when what it depends on changes
  ([`sim/path-way.js`](../../../static/js/sim/path-way.js),
  [`map/polyline-index.js`](../../../static/js/map/polyline-index.js)).
- **Turned down sooner.** A driver looks closely only at the vehicles within its reach and at the
  parked cars close to its path, a building is passed over when it stands wholly to one side of a line
  of sight, and a straight stretch of road is not searched for bends.
- **Lengths by their squares.** Which of two lengths is greater is settled by their squares when
  these are clearly apart, and by `Math.hypot` when they are not, so a near tie falls as it did.
- **Objects that stay compact.** V8 reads an object made with all its fields in one go straight from
  its place. One that gets more later, or has one deleted, can become a table of names, and then each
  function that ever meets it is slower for every other object too. A car parking in Toronto, a cyclist
  in a contraflow lane and an open car door were such objects, and so was the World itself. All now have
  their fields from the start.
- **Less thrown away.** Grid cells and lanes keep their names instead of joining them anew for every
  look-up, and the hooks of a feature that has nothing to say return `null` instead of an object that
  says so.
- **Smaller recordings.** A traffic car that parked kept its path, and with it the World and the fleet's
  random stream, which change in every step. So every checkpoint copied the parking slots, list and grid
  again. The car now lets go of them (`NpcPath.end`).

## A decision that makes a frame late

The decision is not spread over frames, because that cannot be done with the same result. Rules decides from
the car as one step leaves it, and the next step drives by the answer. An answer that came a frame later would
steer a car that had moved on, and the drive would differ. Holding the simulation back until the answer is
ready keeps the drive, but the car then stands still for a frame, which is the same hitch. The decision was
made cheaper instead.

The rewind checkpoint is the longest regular job, about 9 ms in Node, and 136 of the 1,200 above fell in the
same step as a decision. Taking it two steps later was tried and taken out: recordings then had their
checkpoints at other times, and the browser check that replays a crossing looks for one at an exact time.

## Why the drives are the same

The drives were run in both trees in one sandbox and compared bit for bit: where every vehicle and person was
and how it moved, at each step; everything the driver sensed, at every tenth step and every decision; each
decision with its candidates; everything the vehicles and people held, every ten seconds; and the whole
report except its timings. That is 380 drives, 3,338,852 steps and 194,354 decisions, with no difference.

- Kitsilano, bare and city, in dry weather, rain, fog and snow: all 12 routes.
- Toronto, Calgary and Montreal, bare and city, dry: all 12 routes.
- City routes 1, 2, 5 and 6 in Ottawa and Saskatoon (snow), Victoria (fog) and Halifax (rain).
- Every challenge, road test and compound drive with Rules and the cautious agent, and with Rules on the open
  track. Two of the suites above with the cautious agent as well.

`scripts/test_graphics_drives.mjs` and `scripts/test_model_recording.mjs` pass unchanged. Two new checks hold
the work in place: `scripts/test_sim_shortcuts.mjs` compares each shortcut with the plain way of asking, and
`scripts/test_sim_speed.mjs` fails when an object that every step reads stops being compact or gains a field
during a drive.

## How it was measured

Node 22.23.2 on a Boat sandbox with 8 vCPUs (AMD EPYC). Each suite ran in a process of its own, the two trees
taking turns, with the first to go swapped every round. For the step times two
suites ran side by side; the ten-minute drives ran alone. A sandbox's speed moves with its host, so the
ratios carry over and the milliseconds do not. The step times and the garbage of one step were taken just
before the change to parked cars' paths, which runs only when a car parks; the ten-minute drives and the
comparison are of the final code.

Not measured: Safari, Firefox, a phone, and frame times in the app.

## Still open

- The first decision of a drive takes about 70 ms in Node, before and after: V8 is still compiling it.
- A checkpoint still takes about 9 ms, most of it looking through some 17,000 objects for the 1,000 or so that
  changed.
