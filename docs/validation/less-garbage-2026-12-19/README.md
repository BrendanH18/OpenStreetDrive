# Shorter garbage collections while driving, 19 December 2026

[A faster simulation step](../speed-2026-12-17/README.md) ·
[Frame spikes in long drives](../steady-frames-2026-12-14/frame-spikes/README.md) ·
[Feature records](../../feature-interface.md)

Full garbage collections stopped the simulation for a third of a second and more, and what they had
to go through came mostly from the simulation and the rewind recorder
([14 December](../steady-frames-2026-12-14/frame-spikes/README.md#causes-ranked)). Both now leave
less. Every figure is against `49d45184`, and every drive compared is the same to the last bit.

| What | Before | After |
| --- | ---: | ---: |
| Short-lived objects from a city step | 2.66 MB | 1.16 MB |
| Allocated for one rewind checkpoint | 33.5 MB | 4.7 MB |
| Kept alive by a full two-minute recording | 1,143 MB | 74 MB |
| One simulation step, five drives | 1.66 to 1.88 ms | 1.08 to 1.30 ms |
| **Ten-minute drive in Node, five rounds** | | |
| Full collections | 22 or 23 | 4 |
| The longest | 660 to 812 ms | 10 to 12 ms |
| **Ten-minute drive in headless Chromium, four rounds** | | |
| Full collections | 18 | 16 |
| The longest | 216 to 292 ms | 16 to 62 ms |
| Frames over 100 ms, of 7,200 | 21 to 57 | 4 to 7 |

In Chromium the collections come almost as often as before. They are shorter, and the one long pause
each drive had, over 200 ms, is gone from all four.

## Ten-minute drives

A Kitsilano free drive of ten simulated minutes with every default feature, Rules, 40 cars, dry,
and the recorder on (36,000 steps, 1,200 checkpoints). Node 22.23.2 on 4 vCPUs, the two trees
taking turns in one session and the first to go swapping each round. All ten drives end in the same
state. Pauses are from Node's own `gc` performance entries.

| Round | Full collections | Longest | Together | Minor collections | Longest step |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 23 → 4 | 770 → 12 ms | 3,203 → 34 ms | 20.0 → 2.4 s | 560 → 68 ms |
| 2 | 23 → 4 | 682 → 11 ms | 4,479 → 31 ms | 20.2 → 2.2 s | 708 → 68 ms |
| 3 | 23 → 4 | 664 → 11 ms | 5,391 → 32 ms | 20.8 → 2.4 s | 634 → 67 ms |
| 4 | 22 → 4 | 660 → 10 ms | 5,083 → 29 ms | 19.3 → 2.1 s | 682 → 76 ms |
| 5 | 22 → 4 | 812 → 12 ms | 6,265 → 36 ms | 18.8 → 2.2 s | 665 → 70 ms |

The same drive in the page, with `scripts/frame_spikes.py drive --leg dry --minutes 10`: Chromium
159.0.8154.6 from Playwright 1.65.3, High, software WebGL with the draws skipped, 12 frames a
simulated second with five steps each. Two sandboxes of 8 vCPUs drove each tree twice, one drive at a
time, in opposite orders. Pauses are from V8's own log (`--js-flags=--trace-gc`), counted from the
end of the page's load. All eight drives end in the same state.

| Round | Full collections | Longest | Together | Minor collections | Frames over 60 ms | Over 100 ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 18 → 16 | 216 → 19 ms | 509 → 222 ms | 8.7 → 2.1 s | 759 → 122 | 23 → 5 |
| 2 | 18 → 16 | 250 → 16 ms | 657 → 203 ms | 8.7 → 2.1 s | 848 → 163 | 27 → 4 |
| 3 | 18 → 16 | 268 → 62 ms | 579 → 255 ms | 12.7 → 2.1 s | 1,120 → 168 | 57 → 7 |
| 4 | 18 → 16 | 292 → 19 ms | 603 → 197 ms | 9.0 → 2.1 s | 766 → 101 | 21 → 7 |

- The page's heap after a full collection is at most 132 MB, where it reached 719 MB.
- The median frame went from 34 to 39 ms to 30 to 31 ms, and p99 from 83 to 97 ms to 63 to 68 ms.
- Round 3's drive before had one minor collection of 2.7 s. No other run had anything like it, so it
  is probably the host's doing and not counted as a gain.
- The 14 December record saw pauses of 0.3 to 0.6 s about every 50 simulated seconds. These runs of
  `49d45184` had one of over 200 ms in ten minutes. The machines differ, so compare within a row.

## Step time and garbage

The five drives of the [17 December record](../speed-2026-12-17/README.md#simulation-step) (two bare,
three city; 42,896 steps), in one session on 4 vCPUs, the trees taking turns as above:

| Round | A step before | A step after |
| ---: | ---: | ---: |
| 1 | 1.66 ms | 1.10 ms |
| 2 | 1.70 ms | 1.09 ms |
| 3 | 1.78 ms | 1.08 ms |
| 4 | 1.88 ms | 1.13 ms |
| 5 | 1.85 ms | 1.30 ms |

Each of the five drives is faster in every round. The garbage figure is that record's too: a sampled
allocation profile of `s1-1` and `s1-3`, 14,843 steps, taken twice on each tree (2.660 and 2.658 MB
before, 1.166 and 1.159 MB after). A checkpoint's allocation is sampled the same way over a
three-minute drive, once on each tree.

## What changed

- **Checkpoints share what stayed the same.** The recorder copied the whole drive, some 37,000
  objects, every half second. Half of those are fixed lists of which bays a street has, now shared
  outright. It looks at each of the other 18,000 again, most of them parked cars and their bays, and
  makes a new copy only of those that changed and of whatever holds them
  ([`lab/checkpoint-copier.js`](../../../static/js/lab/checkpoint-copier.js)). Nothing relies on the
  simulation to say what it changed. A stored copy is never written to again, and a rewind drives on
  from a fresh copy of it.
- **Copies stay compact.** V8 turns an object given more than a dozen or so fields one by one into a
  hash table, several times larger. Every checkpoint was made of those, and so was the drive after a
  rewind.
- **Vehicles have one layout.** The 58 vehicles of a drive had 22 hidden classes, because each driver
  got its optional fields in an order of its own, and V8 then makes an object of every number it
  reads. [`sim/traffic-vehicle.js`](../../../static/js/sim/traffic-vehicle.js) declares the fields
  from the start. This alone took a step from 1.52 to 1.22 MB.
- **Fewer temporary objects in the step.** Physics, projections onto a path, lane and obstacle
  searches and the Rules predictions reuse working objects that never leave their module, or skip
  work that cannot change the answer. The arithmetic behind each answer is the same.

No remaining place makes more than 6% of a step's garbage, so the work stopped there.

## Why the drives are the same

- A digest of every vehicle's state at every step agrees on 124 challenge attempts and 56 drives
  across the twelve maps, dry, rain, fog and snow, day and night, Rules and the cautious starter,
  bare and city (1,230,552 steps).
- The six Kitsilano reference legs (`bench_node.mjs --jobs 8 --baseline newest --check baseline`)
  match the committed runs on every route but the city snow leg's `s1-4`, which
  [already differed on `main`](../speed-2026-12-17/README.md#simulation-step). It was driven again on
  `49d45184` and here: every field but the wall time is the same.
- `scripts/test_model_recording.mjs` replays the committed recording, and
  `scripts/build_jev_fixtures.mjs --check` finds no stale fixture.
- `scripts/test_checkpoint_sharing.mjs` is new. It compares checkpoints of a dry and a snowy drive
  with whole copies taken at the same moments, after driving on, after a rewind and after a second
  one. It checks that a checkpoint shares nothing with the live drive, that both replays and the
  drive as first driven agree at every step, and that 2,000 rounds of random edits leave every
  earlier copy as it was.

Four existing checks asked whether a vehicle *has* a field (`"phShift" in n`). They now ask whether it
is set, because the fields are there from the start. `test_5k_routing_map.mjs` counted exact reads of
a lane's points and now allows fewer.

## Still open

- **Safari and real devices are not measured.** JavaScriptCore stores numbers differently, so the
  shared layout may help it less. The recorder's smaller memory should carry over.
- **Chromium still runs a full collection about every 40 simulated seconds.** Most now pause for 10
  to 20 ms, longer than a 60 Hz frame has to spare.
- **A checkpoint still takes 9 ms** in Node, about half a frame, every half second, because it
  looks at all 18,000 objects each time. Spreading that over several steps is not safe while the
  drive moves on.
- **The longest step left is a drive's first**, about 70 ms, when the code has yet to be compiled.
- **New vehicle fields.** A field that many vehicles get belongs in `sim/traffic-vehicle.js`. Leaving
  it out changes no result and costs only garbage, so nothing fails to say so.
