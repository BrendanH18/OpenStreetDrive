# Model evidence round (7 December 2026)

ROADMAP [7.5, 7.6 and 7.7](../../ROADMAP.md#phase-7-results-that-hold-up): repeated open-track
runs with their spread, both models on the held-out city routes, and Jev's drifted guarded tape
recorded again. Every run used `cd90de58` (main, suite `v5`), Node 22.23.5 (V8
12.4.254.21-node.57) and the lockstep clock. Jev answered as `jev-1.14.0` on every call. Claude
Haiku 5.5 ran through the Claude Platform at low effort. Each run had its own Boat sandbox and
loopback server with its own spend limit; the Jev runs went one at a time and the Claude Haiku
runs side by side.

## Open-track repeats (7.5)

Three runs of each model over the 60 challenges and both road tests, 372 drives, as the
[repeat plan](arena-repeat-plan.md) declared before recording. The [pinned plan](model-evidence-2026-12-07/repeat-plan.json)
and the [comparison](model-evidence-2026-12-07/repeat-report.json) (`scripts/compare_repeats.mjs`)
are committed. Ranges are minimum / mean / maximum.

| Driver | Repeats | Passed of 62 | Score | Flagged choices | Flags per 1,000 decisions | Emergency brakes | Fallbacks | Cost |
|---|---:|---|---|---|---|---|---|---|
| Jev (`jev-1.14.0`) | 3 | 61 / 61.7 / 62 | 62.6 / 63.2 / 63.6 | 7 / 8 / 9 | 0.59 / 0.66 / 0.75 | 4 / 4.7 / 5 | 0 / 1.3 / 3 | $1.45 / $1.47 / $1.50 |
| Claude Haiku 5.5 | 3 | 60 / 60 / 60 | 60.8 / 61.6 / 62.8 | 204 / 213.7 / 221 | 16.9 / 18.0 / 19.3 | 4 / 4.3 / 5 | 0 | $4.40 / $4.49 / $4.54 |

Audited violations: Jev had none in any run; its one failure was a timeout. Claude Haiku had one
failure to yield in every run and a collision in two of the three, all on `blind-left`, and one
hard brake with a tailgater close behind.

Rules and the cautious agent pass 62/62 on the same tree with no flagged choice (scores 65.1 and
63.8). Both are deterministic, so one run each is the whole record.

Verdicts that changed between repeats:

| Driver | Drive | Passed | Failure |
|---|---|---|---|
| Jev | `after-midnight` | 2 of 3 | timeout (repeat 1) |
| Claude Haiku 5.5 | `flagger` | 1 of 3 | timeout (repeats 1 and 3) |
| Claude Haiku 5.5 | `on-your-bumper` | 2 of 3 | braked hard with a tailgater close behind (repeat 2) |

Failed in every repeat: Claude Haiku 5.5 on `blind-left` (a failure to yield each time, with a
collision in two).

What the three runs say:

- **The pass counts do not overlap.** Jev passed 61 or 62 drives and Claude Haiku 60 each time. No
  drive failed by one model was failed by the other.
- **The score ranges overlap by 0.2.** Jev's lowest run (62.6) is under Claude Haiku's highest
  (62.8), so the combined score alone does not separate them over three runs.
- **The flag rate separates them most.** Claude Haiku went on with a flagged manoeuvre 204 to 221
  times a run and Jev 7 to 9 times, about 27 times as often per decision.
- **One run is weak evidence for a single drive.** Two of the three drives Claude Haiku failed,
  and the one Jev failed, were passed in at least one other repeat. Only 3 of Jev's 62 drives and
  6 of Claude Haiku's scored the same in all three runs.
- **Fallbacks stayed out of the way.** Claude Haiku had none, and at most three of Jev's roughly
  12,000 decisions in a run fell back to Rules.

The 20 November runs on the legacy suite (Jev 62/62 with 8 flagged choices, Claude Haiku 61/62
with 216) were one run each on an earlier simulator, so they are not a fourth repeat.

## Guarded runs on suite `v5` (7.7)

| Driver | Passed | Score | Cost |
|---|---|---|---|
| Rules | 62/62 | 65.1 | $0 |
| Cautious agent | 62/62 | 63.8 | $0 |
| Jev (`jev-1.14.0`) | 62/62 | 63.6 | $1.24 |
| Claude Haiku 5.5 | 62/62 | 63.7 | $3.98 |

Ten drives of the 11 November Jev tape no longer replay on main. A complete guarded recording on
`cd90de58` takes their place for current-tree replays. The 11 November tape stays published
as a legacy result that replays on `dcfc663`, as does DeepSeek's, which is no longer run. The
Claude Haiku guarded run was added so that suite `v5` has all four drivers on both tracks, which
the leaderboard and the manual drive comparison read. Jev's run recorded 7 fallback events in
11,886 decisions and Claude Haiku's none.

## Held-out city routes (7.6)

The twelve held-out Kitsilano routes (`bench/heldout.js`), city preset, dry, guarded track, one run
per driver, as the [pinned plan](model-evidence-2026-12-07/heldout-plan.json) declared. This is a
record only. Under the [held-out policy](../rules-baseline.md#held-out-routes-roadmap-44) nothing
here was replayed, diagnosed or fixed, and no failed route is named.

| Driver | Passed of 12 | Arrived | Model share | Fallback decisions | Cost |
|---|---|---|---|---|---|
| Rules | 9 | 12 | n/a | n/a | $0 |
| Jev (`jev-1.14.0`) | 9 | 11 | 99.7% | 0 | $1.83 |
| Claude Haiku 5.5 | 10 | 12 | 98.7% | 2 | $5.07 |

`scripts/heldout_study.mjs report --check` accepts the collected pair. On the tuned seed 1 routes
the 3 December runs were Rules 12/12, Claude Haiku 10/12 and Jev 7/12, on an earlier tree.

## Replays

All eight arena tapes replayed every drive exactly, failures included, with no key and no model
call, on a clean `cd90de58` with Node 22.23.5:

```sh
PORT=8331 uv run --locked server.py
node --experimental-default-type=module scripts/arena_node.mjs --port 8331 \
  --replay data/recordings/jev-open-1-2026-12-07.json.gz --check replay
```

The tapes are `jev-open-1`, `-2`, `-3`, `claude-haiku-open-1`, `-2`, `-3`, `jev-arena` and
`claude-haiku-arena`, each ending `-2026-12-07.json.gz` under `data/recordings/`. All eight also
replay every drive on `40f18577`, main after the school bus and driveway changes of #189, which
landed while the round was being recorded. The two held-out
tapes (`20261207-215804-llmclaudehaiku55`, `20261208-034006-jev`) are checked against their reports
without being driven.

## Spend

| Run | Cost |
|---|---:|
| Jev, open track, three repeats | $4.41 |
| Jev, open track, the stopped attempt below | $0.68 |
| Jev, guarded | $1.24 |
| Jev, held-out routes | $1.83 |
| Claude Haiku 5.5, open track, three repeats | $13.48 |
| Claude Haiku 5.5, guarded | $3.98 |
| Claude Haiku 5.5, held-out routes | $5.07 |
| **Total** | **$30.68** |

These are the servers' counts from provider-reported usage at published rates, within the $35 the
owner approved for the round. The total is of the unrounded costs.

## The stopped attempt

The TypeSafe account ran out of credits during the first attempt at Jev's third repeat. From its
30th drive the provider answered HTTP 402 and every decision fell back to Rules, so the run was
stopped after 33 drives and is not counted. Its [tape](model-evidence-2026-12-07/jev-3-stopped.tape.json.gz)
is kept here, apart from the published recordings. The third repeat was recorded again in full
once the account had credits. A server's own spend limit (`JEV_FSD_BUDGET_USD`) and `--reserve` do
not see the provider's balance, so check it before a run.
