# Starting the yard plan with the map

Previously the [yard worker](../../../static/js/render/yard-worker.js) unpacked the map and then
waited for the buildings. It now marks the streets, surveyed walls, crossings and driveways and
traces sight lines while the page builds the houses. The map already has all the building outlines
the sight lines need. The porch steps, extra houses, shop doors and walks still come from the page
before the worker places anything. Without a worker, the page takes the same steps in short slices.

## Same yards

On Boat with Node 22.23.2, a one-off comparison isolated this change and the packing changes against
`0bcb3013`, using that revision's maps and houses. On each of the 12 maps, with and without multi-draw,
the worker received a structured copy of the map followed by a copy of the buildings and street furniture.
It transferred its buffers just as in [the worker test](../../../scripts/test_yards_ahead.mjs).
**All 24 pairs matched.** The digest covered all three replies in order, including the entrances, lots,
cars, counts, ground and piece tables, with the type and bytes of each array.

With the new houses, yard grid and parcel data in place, a second comparison checked the worker
against the page's fallback. All 24 plans matched again, including both paths in Kitsilano and Mount
Pleasant, where the parcel outlines change the plan. After the final fence adjustments the
[worker test](../../../scripts/test_yards_ahead.mjs) again matched Kitsilano with multi-draw
and Saskatoon with both drawing paths.

## When the plan arrives

For the timings, the two versions took turns going first, six pairs per map with multi-draw. The
table gives median milliseconds in the worker's message handlers, including the structured copies
and transfers. The first column of times starts when the map is sent. The next two start when the
buildings are sent. The last is the median of the differences within each pair.

| Map | Preparing the map, before → after | Lot entrances, before → after | Front yards, before → after | Front yards, paired change |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano | 30 → 421 | 737 → 316 | 1,412 → 953 | −465 |
| Montréal | 51 → 393 | 596 → 263 | 1,028 → 697 | −332 |
| Ottawa | 85 → 623 | 990 → 422 | 1,770 → 1,141 | −619 |
| Victoria | 37 → 1,235 | 1,497 → 316 | 1,916 → 719 | −1,177 |

The entrances and front yards came sooner after the buildings in all 24 pairs. Total time in both
handlers, through the last back yard, changed little (paired median −17 ms). How much sooner the
controls work depends on how much the page and worker can do at the same time. These measurements
exclude browser scheduling, drawing and the separate waterfront and grid improvements.

[Packing the pieces](../../../static/js/render/yard-pack.js) now indexes variants by number and
writes positions and colours directly into the tables. On the same front yards, in 20 alternating
pairs per map, packing went from 22 to 14 ms in Kitsilano, 26 to 17 in Ottawa and 17 to 11 in
Montréal. The tables matched and 59 of the 60 pairs were faster.

## What it costs

The worker holds its grids earlier. In a fresh Node process, the increase in live JavaScript heap and
array buffers from just before copying the map to just after preparing it, with forced collections at
both ends, was 37 MiB in Kitsilano, 54 in Ottawa, 34 in Montréal and 35 in Halifax. Previously the worker
held just its unpacked map at that point, 4–7 MiB. The sight lines' temporary pavement outlines are
dropped as soon as they have been used. The worker exits once the back yards arrive. These figures cover
the interval while the page is building the houses, and do not measure the application's peak.

## Releasing the front yards

Once the pieces and ground are packed for drawing, the planner now starts fresh lists for
the back yards. Previously it copied the front lists, appended the back yards, then sliced
off the additions. Only the path without multi-draw needs to keep the original ground sheets.
It can redraw a whole square with its new ground on top. The planner also drops the links
between front and side fence panels after deciding which of them can stand.

An isolated Node 22 test paused just after packing the front yards. With the packed result,
map and planner still live, it forced two collections, dropped the planner's front lists and
panel links, then forced two more collections. The figures below are the decrease in heap
and array buffers in MiB, one trial for each map and path. The browser can choose when to
reclaim the space.

| Map | Multi-draw | Without multi-draw |
| --- | ---: | ---: |
| Calgary | 28.3 | 11.5 |
| Edmonton | 32.2 | 11.4 |
| Halifax | 25.4 | 9.6 |
| Kitsilano | 40.6 | 15.8 |
| Montréal | 26.8 | 9.6 |
| Mount Pleasant | 23.0 | 9.8 |
| Ottawa | 43.8 | 14.5 |
| Québec City | 33.2 | 11.6 |
| Saskatoon | 32.7 | 12.8 |
| Toronto | 26.4 | 9.8 |
| Victoria | 23.6 | 8.9 |
| Winnipeg | 23.2 | 9.2 |

Applying the change to the planner produced the same digests for the packed front and
back yards in all 24 cases, using each city's house colours, frontage and style.
The [slice check](../../../scripts/test_back_yard_slices.mjs) now keeps weak references
to an original piece and ground sheet. With multi-draw both can go before the back yards
start. Without it the piece can go then and the sheet must go when the back yards finish.

Running that check alone on Boat with Node 22.23.2 and `all` exercised 48 cases,
covering all 12 neighbourhoods on the page and in the worker with both drawing paths.
All passed again after the [planting changes](../lot-lines-2026-12-27/README.md#where-the-fences-arrive-later).
The slowest adjusted step took 4.2 ms on the page and 2.2 ms when applying a worker
result, both in Toronto. The limit is 8 ms. The check times individual steps against
a reference geometry build and can repeat a slow case, keeping the shortest time
for each step.
