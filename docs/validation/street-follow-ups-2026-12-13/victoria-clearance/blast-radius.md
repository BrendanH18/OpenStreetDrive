# Blast radius on the other maps

[Return to the clearance notes](README.md#blast-radius) · [Data](blast-radius.json)

The clearance rule changes 293 buildings on 10 of the 12 maps. The first check covered only the
Kitsilano benchmark. This page measures the rest: every published tape, the Rules challenges and
road tests, and the Rules city suite on the nine other maps the rule changes. The numbers describe
`be7a36e7` ("the branch" below) against the base commit (`b3546c24`, main). The rule as shipped is
`5dd65104`, which changes one more Kitsilano building and was measured against its parent
`a098b261`: nothing moved ([Largest-band rule](#largest-band-rule)). Every run used Node 22.23.2
on Boat xlarge sandboxes.

The first measurement ran on `4e2696f7`. After it, `77028cb7` stopped the cut from running past a
street segment's ends, which reshaped four buildings (Victoria 450, Ottawa 266, Québec City 174 and
Halifax 976) and removes 5,450 m² instead of 5,887 m². The tapes, the arena and the city suite were
rerun on `be7a36e7`, next to a fresh run of `4e2696f7` on the same sandbox, and nothing moved
([Fixed rule](#fixed-rule)). The base numbers come from the first measurement.

**Summary.** The published tapes and the Rules arena did not move at all. The Rules city suite moved
on 5 of the 9 other maps, through 13 changed buildings. Two of those drives no longer crash into a
building, and the city suite passes 3 more routes. Two drives that already failed at base now fail
with an at-fault collision further on. Both collisions are Rules faults the drive could not reach
before, not something the cut-back building does.

## Published tapes

All 57 tapes in [`data/results.json`](../../../../data/results.json) were replayed with
`arena_node.mjs` or `bench_node.mjs` `--replay TAPE --check replay`, the 62-drive tapes in four shards,
as in [`replay-drift.yml`](../../../../.github/workflows/replay-drift.yml). Twenty tapes (820 drives)
include drives on maps other than Kitsilano. "Same result" compares each drive's full result with
base, field by field, leaving out wall time, latency and cost. A drive that matches its tape on both
commits has the same result. The drives that did not match were compared with `4e2696f7`, which had
matched base on all of them.

| Tape | Maps | Drives | Matched at base | Matched on `be7a36e7` | Same result |
| --- | --- | ---: | ---: | ---: | ---: |
| jev-arena-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| jev-open-1-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| jev-open-2-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| jev-open-3-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| jev-arena-2026-11-11 | 11 maps | 62 | 45 | 45 | 62 |
| jev-open-2026-11-20 | 11 maps | 62 | 50 | 50 | 62 |
| claude-haiku-arena-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| claude-haiku-open-1-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| claude-haiku-open-2-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| claude-haiku-open-3-2026-12-07 | 11 maps | 62 | 62 | 62 | 62 |
| claude-haiku-arena-2026-11-20 | 11 maps | 62 | 0 | 0 | 62 |
| claude-haiku-open-2026-11-20 | 11 maps | 62 | 0 | 0 | 62 |
| deepseek-arena-2026-11-11 | 11 maps | 62 | 0 | 0 | 62 |
| jev-compound-open-1, 2, 3 (2026-12-11) | Kitsilano, Ottawa | 3 × 2 | 6 | 6 | 6 |
| claude-haiku-compound-open-1, 2, 3 (2026-12-11) | Kitsilano, Ottawa | 3 × 2 | 6 | 6 | 6 |
| granite-local-2026-11-11 | Calgary, Mount Pleasant | 2 | 0 | 0 | 2 |
| deepseek, luna, liquid-d1 door-zone (2026-11-11) | Kitsilano | 3 × 1 | 0 | 0 | 3 |
| 20261203-233248-jev, 20261121-075524-jev | Kitsilano city | 2 × 12 | 0 | 0 | 24 |
| 20261204-002204-, 20261121-092730-llmclaudehaiku55 | Kitsilano city | 2 × 12 | 0 | 0 | 24 |
| 15 one-route Jev tapes (2026-12-11) | Kitsilano city | 15 × 1 | 15 | 15 | 15 |
| 15 one-route Claude Haiku tapes (2026-12-11) | Kitsilano city | 15 × 1 | 15 | 15 | 15 |
| **All 57 tapes** | | **901** | **633** | **633** | **901** |

No drive that replays exactly at base drifts on `be7a36e7`. The 268 drives that do not match are
older tapes, and they mismatch the same way at base, so the drift was already there. No changed
building affects any of the arena's 62 drives. Each of the published city tapes is on Kitsilano, and
none of the five changed buildings there affects them.

## Rules challenges and road tests

`arena_node.mjs --brain rules --set all`, in eight shards: 62 drives on 11 maps (Kitsilano 20,
Toronto 8, Montréal 6, Calgary 5, Ottawa 5, Halifax 4, Winnipeg 4, Mount Pleasant 3, Edmonton 3,
Victoria 2, Saskatoon 2). All 62 passed on base, `4e2696f7` and `be7a36e7`, with identical results
in every field. No challenge is set on Québec City, the map with the most changed buildings.

## Rules city suite on the other maps

The run was `bench_node.mjs --map MAP --features city --weather dry --seed 1 --count 12 --brain rules`,
lockstep. On the five maps that moved, the base suite was run twice and matched itself on all
60 routes, so every difference below comes from the rule. `be7a36e7` matched `4e2696f7` on all
108 routes, field for field.

| Map | Passed (base → `be7a36e7`) | Arrived | Collisions (at fault) | Routes changed |
| --- | --- | --- | --- | --- |
| Victoria | 11 → **12** | 11 → 12 | 1 (1) → 0 (0) | 4: s1-1, s1-3, s1-6, s1-12 |
| Québec City | 7 → **9** | 7 → 10 | 3 (1) → 3 (1) | 5: s1-1, s1-2, s1-4, s1-9, s1-10 |
| Halifax | 9 → 9 | 10 → 11 | 1 (0) → 1 (0) | 1: s1-9 |
| Montréal | 8 → 8 | 10 → 10 | 1 (0) → 1 (0) | 1: s1-4, metrics only |
| Ottawa | 7 → 7 | 9 → 9 | 2 (1) → 3 (**2**) | 1: s1-11 |
| Toronto, Calgary, Winnipeg, Saskatoon | unchanged | unchanged | unchanged | none |
| **Nine maps** | **83 → 86 of 108** | 91 → 96 | 8 (3) → 8 (3) | 12 |

## Which building moved each route

On `4e2696f7`, each changed route was rerun with only some of its map's changed buildings cleared.
Maps with up to 21 changed buildings were rerun one building at a time. Ottawa and Québec City were
rerun in groups of 12, and the groups that moved the result were split into single buildings. As
controls, every route with nothing cleared matched base, and every route with everything cleared
matched `4e2696f7`. None of the four buildings the fixed rule reshaped is in this table, and
`be7a36e7` gives the same results, so the attribution holds for the rule as shipped.

| Route | Building (street, how far it reached past the asphalt edge) | Base → `be7a36e7` | Cause |
| --- | --- | --- | --- |
| Victoria s1-12 | 680, the Johnson Street shelter on the bridge, 1.67 m, travel lane | fail → **pass** | At base the car hit the shelter at 12.9 s at 6.7 m/s (`building:680`, at fault). On the branch it drives the 1.7 km route. **More correct.** |
| Québec City s1-10 | 1407, Rue Olivier-Robitaille, 3.77 m, travel lane | fail → **pass** | At base the route starts with the car inside the building (collision at 0 s, 0 m/s). Clearing 1407 alone makes it pass. **More correct.** |
| Québec City s1-4 | 1353 (also 55 and 1352), Rue des Augustines, 3.5–4.0 m, travel lane | fail → **pass** | At base the car times out after 769 m. On the branch it arrives. 1353 alone is enough. |
| Québec City s1-9 | 48 (also 46 and 58), Rue des Augustines, 3.6 m, travel lane | fail → fail | At base the car stalls at 125 m on Rue des Augustines (edge `e83`) beside parked cars and a school bus. With 48 cleared, it gets through and drives 1.2 km. Then, about 100 m away on Rue Saint-Jean, it fails to yield to an ambulance and touches it at 1.2 m/s, at fault. The collision is a Rules weakness that the drive could not reach before. |
| Ottawa s1-11 | 2887, Radstock Private, 1.43 m, parking lane | fail → fail | Both runs stop at the same spot, 19 m from the start (`e170`). At base the car waits for 300 s and times out. On the branch the deadlock override creeps forward and clips the parked car `parked_501` at 1.4 m/s, at fault, then gets stuck. 2887 alone gives the same verdict and events. The private lane is impassable either way. The new collision comes from the deadlock override, not from the building. |
| Halifax s1-9 | 767, Brunswick Street, 1.2 m, travel lane | fail → fail | Both runs have the same no-fault collision with a school bus at 70.9 s. At base the car then times out. On the branch it arrives. |
| Victoria s1-1, s1-6 | 320, Belleville Street, 1.51 m, travel lane | pass → pass | Different traffic. s1-1 takes 39 s longer and has two following brakes (minimum time to collision 1.1 s). s1-6 changes very little. |
| Victoria s1-3, Montréal s1-4, Québec City s1-1, s1-2 | 559 (Mason St), 1689 (Rue Lionais), 316 (Rue Saint-Crépin), 780 and 781 (Rue Horatio-Nelson): 0.5–1.5 m, no travel lane | unchanged | Small changes in time, jerk and gaps. Québec City s1-1 needs one reroute fewer and arrives 21 s sooner. |

For three Québec City routes (s1-2, s1-4, s1-9), two or three buildings each move the result. No
single building reproduces the branch exactly, because the route passes all of them. For Ottawa
s1-11 and Québec City s1-10, the one building reproduces the branch's verdict and closely
matches its events, but not every field.

## Fixed rule

`77028cb7` changed four buildings compared with `4e2696f7`. Where a street ends inside or just short
of a footprint, the rule now removes only the street's own band instead of a slot through the
building, so each keeps one more part:

| Map | Building | Parts left on `4e2696f7` (m²) | Parts left on `be7a36e7` (m²) |
| --- | --- | --- | --- |
| Victoria | 450 | 4,159.7 | 4,159.7 and 104.5 |
| Ottawa | 266 | 50.3 | 50.3 and 15.8 |
| Québec City | 174 | 2,522.6 and 406.9 | 2,522.6, 406.9 and 39.1 |
| Halifax | 976 | 2,072.8 | 2,072.8 and 266.4 |

Both commits were run side by side on one sandbox (`4e2696f7` only for the tapes with unmatched drives):

| Check | `4e2696f7` → `be7a36e7` |
| --- | --- |
| All 57 tapes, `--check replay` | 633 of 901 drives matched on `be7a36e7`, the same drives as at base and in the first run |
| The 13 tapes with unmatched drives (363 drives, 268 unmatched) | 363 of 363 results identical |
| Rules arena, `--set all` | 62 of 62 passed on both, 62 identical |
| Rules city suite, nine maps | 108 of 108 routes identical, so the 12 routes changed from base are the same |

The `4e2696f7` reruns reproduced the first measurement's numbers. No result depends on the parts
the fix keeps.

## Largest-band rule

Where the curb lines would cut away building beyond a segment's end, the rule checks how much of
that building other streets' bands cover. Up to `a098b261` it added up the cover of every other
band. Bands overlap, though (a two-way street's two directions, the segments either side of a
bend), so the sum counted shared area twice. `5dd65104` counts only the largest single band's
cover. On every bundled map this changes one building:

| Map | Building | Parts left on `a098b261` (m²) | Parts left on `5dd65104` (m²) |
| --- | --- | --- | --- |
| Kitsilano | 186, Redbud Lane (a lane under a 9-storey building) | 727.2 and 698.7 | 727.2, 698.7 and 134.5 |

The rule now removes 5,316 m² in all instead of 5,450 m². Every other map's cleared buildings are
identical, so only Kitsilano results could move. Both commits ran side by side on one sandbox
(the benchmark on `5dd65104` only, against the committed runs):

| Check | `a098b261` → `5dd65104` |
| --- | --- |
| Kitsilano benchmark, bare and city, `--check 1 --baseline newest` | 12 of 12 passed in each suite, all 24 routes identical to `20261207-104613-rules` and `20261207-105434-rules` |
| Rules arena, `--set all` | 62 of 62 passed on both, 62 identical (20 on Kitsilano) |
| All 57 tapes, `--check replay` | 633 of 901 drives matched on both, the same drives; 901 of 901 results identical (347 on Kitsilano) |
| Audit, `--cleared` | No building on the asphalt on any map, on both |

Nothing moved, so the part of building 186 the rule now keeps affects no drive.

## Verdict

**(b) Acceptable drift that is more correct.** The rule does what it was meant to do. Cars no longer
start inside buildings or drive into a shelter that stands in a lane, and three city routes that
stalled behind footprints in the lane now arrive. Nothing published moves: no tape drifts and no
arena result changes, so there is no silent divergence today. The two new at-fault collisions are
in drives that already failed. Each one happens because the car now gets further, and it exposes an
existing Rules weakness: the deadlock override in a tight private lane, and yielding to an
ambulance. Neither one is a reason to narrow the rule.

Two caveats, neither a reason to narrow the rule:

- **The street width is wrong, so the rule widens the street.** The Rue des Augustines buildings
  reach to 1.1–2.6 m from the centreline. The real street is that narrow, but the pack assumes
  10.2 m of asphalt with parking on both sides. The rule cuts the buildings back to the pack's
  street, so the simulated street is now wider than the real one. The fix the
  [notes](README.md#audit-of-the-twelve-packs) already name, a better width estimate in the next
  pack version, is still the right one.
- **The map fingerprint ignores the rule.** A tape recorded at base on routes like Victoria s1-12
  or Québec City s1-10 would now drift with no map mismatch, because the fingerprint hashes the pack
  as served. None of the published tapes is affected. A later change to the rule should add its
  version to the fingerprint (for example `map_sha` over the served pack plus a clearance version),
  so a replay on changed buildings stops before driving.

## Reproducing

```sh
python3 scripts/report_replay_drift.py matrix            # the 57 tapes and their drive counts
node --experimental-default-type=module scripts/arena_node.mjs --port P --replay TAPE --shard 1/4 --check replay --json out.json
node --experimental-default-type=module scripts/arena_node.mjs --port P --brain rules --set all --json arena.json
node --experimental-default-type=module scripts/bench_node.mjs --port P --map victoria --features city --weather dry \
  --seed 1 --count 12 --brain rules --jobs 2 --json victoria.json
```

To trace one route, clear only some buildings. This needs a temporary local edit, not committed:
in `clearBuildings`, after `if (!parts) return;`, skip every index missing from a comma-separated
`JEV_CLEAR_ONLY` environment variable (`-1` clears none). Then run `bench_node.mjs ... --only s1-12`.
