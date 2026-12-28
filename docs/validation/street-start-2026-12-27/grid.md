# Measuring the ground for yards

The [yard planner](../../../static/js/render/yard-plan.js) used to mark every driveway in two grids.
The [ground grid](../../../static/js/render/yard-grid.js) now stores its driveway flag in the
same byte as the other obstacles. A parking lot can still use a driveway as its entrance.
Looking up both flags at once saves a grid of 0.47 MiB in Kitsilano and 2.08 MiB in Ottawa
while the planner is alive.

Each polygon edge now visits only the rows it crosses, with space for 128 rows reused between
polygons. A fence checks the cells between the corners of its square directly. At each metre
along the street, the tests for water share the same position and direction.

## Same plans

On Boat, with Node 22.23.2, a one-off comparison used the maps, buildings, walks and furniture
from `0bcb3013` and changed just the grid and planner calculations. The SHA-256 digests of
the packed front and back yards matched on **all 12 maps** with multi-draw. The comparison
covered every array's type and bytes, the pieces, ground, counts, lots, cars and curb cuts,
using the digest in [the worker check](../../../scripts/test_yards_ahead.mjs).
[The yard check](../../../scripts/test_yards.mjs) now also checks an outline with a notch
across three batches of rows, overlapping driveway flags and fence clearance on all three grids.

## Time to the curb cuts

On the same inputs, the two versions took turns going first in a four-core sandbox. The
table gives median milliseconds of CPU time on the planning thread in 12 pairs per map,
after two warm-up pairs. Each pass started a fresh planner on the loaded map and ran from
painting the grid through laying out every parking lot. The last column is the median of the
differences within pairs for that whole pass.

| Map | Paint | Trace sight lines | Measure ground | Lay out lots | Whole pass | Paired change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 123 → 114 | 177 → 182 | 88 → 76 | 63 → 42 | 446 → 404 | −52 ms |
| Ottawa | 203 → 169 | 236 → 261 | 104 → 87 | 106 → 59 | 651 → 555 | −110 ms |

Sight lines still took about as long or longer. The whole pass was faster in eight of
twelve pairs on each map. Starting a fresh Node process for each version in ten more pairs
per map, the time to lay out the lots fell in every pair, from 86 to 53 ms in Kitsilano
and 141 to 89 ms in Ottawa. The change over the entire front yard build, including packing,
was less consistent, a paired median of −24 ms and −100 ms respectively. These timings
exclude the [earlier start in the worker](worker.md), the new parcel and house details,
and the time to draw the street.
