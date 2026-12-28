# Building a street, 27 December 2026

A drive needs the parking lot entrances before the road builder can put in curb cuts.
It can build the houses while a worker traces sight lines. The front yards then need
to be ready in time for the first frame. The back yards can arrive afterwards.

**[Results for the complete change](#the-complete-street-build).** The early yard
plan helped most in Victoria. In Kitsilano, the clearest gain was a lower peak
memory use while the street opened. The following sections show where the time
went and how a higher memory peak in the first tests led to a change in the
way the page handles building geometry.

## Where the time went

- [The worker](worker.md) starts on the map as soon as it arrives. In 24 paired Node
  runs it returned the entrances and front yards sooner after receiving the buildings.
  The tradeoff is that the worker holds its grids while the page builds the houses.
  On four maps, heap and array buffers for this part rose from 4–7 to 34–54 MiB.
  The worker exits after the back yards. These figures measure that interval alone.
- [The ground grid](grid.md) stores driveways with the other obstacles and reuses
  space for polygon edges. Median CPU time to the entrances fell by 52 ms in
  Kitsilano and 110 ms in Ottawa, measured within pairs.
- [The driver](driver.md) comes seated with the car shapes. Preparing the first car
  saved 23 ms of main-thread CPU time with a ready worker and 9 ms on the page alone.
- [The first shader lookups](primer.md) share a completed WebGL fence until the frame
  or programs change. This saved 424–460 ms between lookups in software Chromium.
  A browser with parallel shader compilation still checks individual programs.

The savings overlap. The [browser measurements](#opening-a-drive) time the whole load.
The [first 140 individual visits](street-start.json) keep each pair at the same position in the
`before` and `after` arrays. Times are in milliseconds. Only replies received by the
end of the visit have times.

## Along the waterfront

[The waterfront search](../../../static/js/map/waterfront.js) collects nearby shoreline
segments once per grid cell and search radius. It checks a segment that crosses several
cells once, reuses its direction and shares the pier index. The temporary search tables
are released when the plan is complete.

Boat, Node 22.23.2, one warm-up and seven alternating pairs on identical prepared maps.
The table shows median milliseconds against `0bcb3013` for `waterfrontRuns` with each
version's `harbourShore` inputs and for the whole uncached harbour preparation.

| Map | Search before | Search after | Harbour before | Harbour after |
| --- | ---: | ---: | ---: | ---: |
| Victoria | 738 | 48 | 763 | 52 |
| Halifax | 724 | 60 | 732 | 63 |

On all 12 maps the apron JSON, harbour plans and geometry buffers were byte-identical.
The comparison included 40,000 searches and 13,535 pier queries. The
[harbour check](../../../scripts/test_harbour.mjs) exercises repeated lookups at different radii.

## Roof trim and windows

When a roof edge would cut a window, [the building generator](../../../static/js/render/buildings.js)
tries the plain strips above and below the openings. It now checks clearance only for a
candidate that could beat the best height found so far. Equally close heights still favour
the higher one. The [façade check](../../../scripts/test_k2_render-world_facades.mjs)
tests both choices, a tie and a minimum wall height for each house style.

For the Kitsilano inputs, this cut the number of window tests from 45,333 to 9,079.
In 30 paired replays of just the roof-height choices on Boat with Node 22, the median
saving was 16.8 ms. Making points on walls without a temporary pair of coordinates
saved another 5.3 ms over 147,573 points. The results were less consistent when timed
as part of a whole building pass. The four-drive controls test includes these changes.

A separate before-and-after comparison isolated the roof, wall, downspout and belt
board changes from the new Montréal stairs. It compared every city's building buffers
with ordinary chunks, then Kitsilano, Mount Pleasant, Montréal and Victoria with small
chunks. All 16 digests matched, covering 19,216 geometries and 97,993 buffers including
roof snow and the trim normally built only when the car comes close.

## Opening a drive

The following comparison used a four-core Boat sandbox, headless Chromium with software
WebGL, 1440 × 900, dry weather, the joined script and a new browser profile for each visit.
The two versions took turns going first. `before` is `0bcb3013`. `after` includes the
worker, waterfront, driver and shader changes, the [new stairs](../montreal-stairs-2026-12-27/README.md)
and the [Vancouver parcels](../lot-lines-2026-12-27/README.md). This run preceded the
roof trim changes and the last adjustments to garden beds, fences, walks and map credits.

Times are median milliseconds from navigation. `ready` is when the controls work.
`linked` is when the initial shader programs are ready to draw. The browser stopped
before drawing the frame. The freeze is the longest main-thread task before the controls
were ready. The last two columns use the seven individual pairs, including a slow first
Kitsilano baseline visit (17.6 s to controls).

| Drive | Measure | Before | After | Paired change | Shorter |
| --- | --- | ---: | ---: | ---: | ---: |
| Kitsilano High | Controls | 7,655 | 7,505 | −327 | 5/7 |
| | Shaders | 12,375 | 11,561 | −555 | 6/7 |
| | Freeze | 752 | 769 | −33 | 4/7 |
| Victoria Low | Controls | 8,180 | 6,834 | −1,267 | 7/7 |
| | Shaders | 11,860 | 11,437 | −423 | 7/7 |
| | Freeze | 1,065 | 700 | −391 | 7/7 |

The browser probe also timed the yard worker's replies, starting when the page sent
the finished building shapes. It marked those messages and their replies in the
test harness, without changing the code running in the worker. Both maps received
entrances and front yards sooner in every pair.

| Drive | Entrances before → after | Front yards before → after | Time the page still waited for front yards after roads |
| --- | ---: | ---: | ---: |
| Kitsilano High | 1,731 → 694 | 2,743 → 1,766 | 184 → 0 |
| Victoria Low | 2,323 → 560 | 3,203 → 1,686 | 44 → 0 |

The gains vary with the rest of the load. In Kitsilano the building phase took
100 ms longer within pairs. In Victoria that phase includes work on the harbour and
took 821 ms less. The time from controls to linked shaders there grew by 573 ms.
An earlier 16-core run, before the driver and shader work, stopped at controls. In
that run Kitsilano took 231 ms longer within pairs (two of seven faster) and Victoria
took 789 ms less (seven of seven faster).

## Sending the first frame

Another set of seven pairs on 16 cores ran through submission of the first frame. It used
the same dry drives, viewport and alternating order, with the driver and shader
changes included. This preceded the last changes to roof trim, shared fences
and clip credits. Submission comes before the picture reaches the display.

| Drive | Measure (ms) | Before | After | Paired change | Shorter |
| --- | --- | ---: | ---: | ---: | ---: |
| Kitsilano High | Controls | 2,870 | 3,001 | +51 | 3/7 |
| | First frame sent | 6,230 | 6,252 | −81 | 5/7 |
| | Freeze before controls | 383 | 405 | +25 | 2/7 |
| Victoria Low | Controls | 3,489 | 2,479 | −1,093 | 7/7 |
| | First frame sent | 6,592 | 6,034 | −618 | 7/7 |
| | Freeze before controls | 558 | 328 | −235 | 7/7 |

Victoria spent 298 ms waiting for the entrances at the end of sky preparation
in the baseline and zero after the change. Some of the gain went into waiting
for shaders after controls, where the paired time grew by 428 ms. Kitsilano
had little wait for the worker even before this change. Its front yards came
289 ms sooner within pairs, while the delay after roads fell by only 4 ms.
Kitsilano's overall result was mixed. The two median submission times differ
by 22 ms in the opposite direction to the median of the seven paired changes.

## Controls across four drives

This run included the roof trim and final fence positions. It preceded the change to
[release the front yards](worker.md#releasing-the-front-yards) after packing.
It stopped at controls on a 16-core Boat sandbox. All four drives
used the same 1440 × 900 viewport, seed 1, a fresh profile per visit and the joined
script. The two versions alternated as before. Each row gives the median time to
controls on each version, followed by the median change within the seven pairs.
The last column times a different interval, from sending the house shapes to
receiving the front yards.

| Drive | Before (ms) | After (ms) | Paired change (ms) | Controls sooner | Front yards sooner by (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano High, dry | 3,178 | 3,099 | −8 | 4/7 | 313 |
| Kitsilano Low, rain | 2,773 | 2,756 | −47 | 4/7 | 251 |
| Montréal High, dry | 2,678 | 2,422 | −122 | 5/7 | 268 |
| Victoria Low, dry | 3,667 | 2,903 | −676 | 7/7 | 661 |

Both the parking entrances and the front yards came sooner in every pair. In
Victoria, 407 ms of waiting for the entrances disappeared. In Kitsilano the page
was usually still busy elsewhere when the replies arrived. The small change in
time to controls there varied in both directions across the runs above.

At controls, the browser reported more JavaScript heap in use in Kitsilano.
The medians rose from 698 to 790 MB on High and from 534 to 818 MB on Low in
rain. These samples include garbage awaiting collection. In the earlier
first-frame submission test on High, the medians were 401 and 378 MB.

A [second set of 56 visits](startup-post.json) repeated this test after the
worker began releasing the front pieces sooner. It used a separate Boat sandbox
and the same baseline tree. All three yard replies arrived sooner in every pair.
The change to controls in Victoria held up. The small difference in Montréal
changed direction.

| Drive | Before (ms) | After (ms) | Paired change (ms) | Controls sooner | Front yards sooner by (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano High, dry | 3,481 | 3,375 | −103 | 5/7 | 334 |
| Kitsilano Low, rain | 3,570 | 3,660 | −34 | 4/7 | 378 |
| Montréal High, dry | 3,108 | 3,047 | +15 | 3/7 | 243 |
| Victoria Low, dry | 4,416 | 3,128 | −1,204 | 7/7 | 901 |

## What stays in memory

To separate retained data from garbage, [the memory test](../../../scripts/page_memory.py)
collected garbage three times after submitting the first frame and again after
15 simulated seconds with Rules. It prepared the buffers, textures and programs
but skipped WebGL draws. Each version ran seven times per setting in fresh
Chromium processes, two at a time on a 16-core Boat sandbox. The test sampled
the JavaScript heap every 10 ms and read the renderer process's high-water mark
from Linux. Held memory includes JavaScript objects and their backing storage.
Process memory also includes workers and canvases. Both are in decimal MB.

In two of the 126 visits below, Linux reported a slightly lower high-water
mark after driving than at startup. The original files retain those readings.
The test now keeps the highest process reading it has seen in each visit.
Applying that rule to the saved data raised two values by 1.07 MB and
0.14 MB. Every median stayed the same.

In [the first run](memory-before-release.json), held memory after driving changed
by less than 1 MB on each setting. The renderer process's median peak rose by
55 MB on Low in rain and 32 MB on High in dry weather. That led to the change
to release the front pieces and, with multi-draw, the ground once packed.

In [the repeat](memory.json), the difference in held memory after driving was
again under 1 MB. The peak rose by 162 MB on Low and 88 MB on High. Memory
in the changed version peaked at about the same level in both tests. Most of
the difference between tests came from the baseline.

| Kitsilano | Held at open (MB) | Held after drive (MB) | Sampled heap peak to open (MB) | Process peak through drive (MB) |
| --- | ---: | ---: | ---: | ---: |
| Low, rain | 270.2 → 270.1 | 293.7 → 293.5 | 580.7 → 837.9 | 953.6 → 1,115.6 |
| High, dry | 360.9 → 360.4 | 384.1 → 383.3 | 585.9 → 812.0 | 967.1 → 1,054.9 |

## Building buffers

Sampling the heap alongside the progress bar showed a large swing when the page
combined the wall meshes. In some visits the heap fell by more than 200 MB around
that point. In others much of that memory remained in use until after the controls
became available. This happened in both versions. Three changes limit how much
the page has to allocate and how long it keeps it.

- [Builders with a shared pool](../../../static/js/render/geo.js) now double the
  space for an attribute when it fills. They can reuse the smaller buffers. Builders
  with their own buffers still grow fourfold.
- [Batching the buildings](../../../static/js/render/buildings.js) copies the
  chunks into the final geometry. The page releases unused buffers with
  `transfer(0)` before the first material and after each material. Without
  multi-draw, it can release them as soon as it has made the chunks. If one
  mesh still uses part of a buffer it keeps the whole buffer. Browsers without
  `transfer` let the garbage collector handle it and never keep a list of
  the buffers. [The upload check](../../../scripts/test_sent_arrays.mjs)
  covers the order of release and both fallbacks.
- [Distant shapes on Low](../../../static/js/render/scene-batch.js) can omit
  triangles without needing any new vertices. When every addition to a batch
  does that, only the index grows. The shapes get fresh upload state around
  the same vertex arrays. [The batch check](../../../scripts/test_scene_batch.mjs)
  exercises 16-bit and 32-bit indices and a later addition with new vertices.

Changing the growth factor alone reduced the total size of the 4 MiB slabs
allocated for Kitsilano buildings from 240 to 164 MiB with regular chunks and
from 224 to 156 MiB with small chunks and multi-draw. Regular chunks across
the 12 neighbourhoods saved 36–96 MiB. A separate Kitsilano road build without
parking entrances saved 12 MiB and the street furniture saved 4 MiB. All 20
geometry comparisons matched, including those two and the 18 building cases.

There is a cost to more frequent resizing. The regular building pass copied
141 MB while growing arrays, up from 71 MB. On Boat with Node 22 the paired
median main-thread CPU time for that pass with multi-draw rose by 2.1% over
ten pairs and 2.2% over a separate twelve. The difference including batching
was 11–12 ms. Other layouts varied. The whole-page comparison below includes
the changes to the index and the lifetime of the buffers too.

For the release check, each map ran with and without multi-draw, requesting
regular and small chunks in turn. Without multi-draw both requests use regular
chunks. All 48 builds matched ordinary batching on both High and Low, including
the later roof snow and trim. Photo mode and the return to Low picked the same
shapes on each camera path. The following figures count buffers detached as
soon as the buildings were batched. They show space reclaimed at this point
in startup. The change in peak memory depends on when the browser collects.

| Drawing path | Released across the 12 maps (MiB) | Kitsilano (MiB) |
| --- | ---: | ---: |
| Multi-draw, regular | 100–216 | 164 |
| Multi-draw, small | 92–220 | 156 |
| Without multi-draw | 100–216 | 164 |

Québec City and Edmonton each kept a single live 4 MiB slab in both multi-draw
layouts. Forcing a wall to stay out of the batch in Kitsilano kept the 4 MiB it
used and released 152 MiB.

### Measuring a shape once

The geometry builder already measures every position to find the sphere around a
shape. Keeping the box it used for that calculation saves a second scan before a
mesh lets go of its positions. The nearby trim and roof snow use the same measurements.
The [array tests](../../../scripts/test_sent_arrays.mjs) compare both bounds against
Three.js for copied, shared and empty geometry.

In a separate Kitsilano check on Boat with Node 22, skipping the second scan
avoided reading 604,861 building vertices on High and 2,103,125 on Low without
multi-draw. Across twelve alternating pairs the median saving for batching and
preparing the setting was 7 ms on High and 24 ms on Low. With multi-draw the
same comparison showed no clear saving. The extra boxes retained after batching
were estimated at 27 KiB on High without multi-draw. Roof snow, usually built
later, took 10 ms less without multi-draw and 23 ms less with it in a separate
18-pair comparison. The last [two-drive check](#cold-starts-on-the-finished-streets)
includes this change.

## Opening with the smaller buffers

The first version waited for all the materials to finish before releasing the
slabs. In [seven more cold starts per drive and version](startup-buffers.json)
with that code, all three yard replies came sooner in all 28 pairs. Heap at
controls fell in 26 pairs. Against `0bcb3013`, controls came 225 ms sooner
in Kitsilano on High and 792 ms sooner in Victoria on Low within pairs.
They came 9 ms later in Kitsilano on Low in rain and 66 ms later in Montréal.
The [separate memory check](memory-buffers.json) found the median renderer
peak in Kitsilano fell from 955 to 938 MB on Low in rain and from 1,042 to
922 MB on High in dry weather.

Holding all the slabs until the last material finishes can still make two full
sets of geometry live at once. The current version releases each material as
it finishes. The same High → Low → High cycle drew all three frames in Chromium
with software WebGL. In Kitsilano, with rain at 15:30, 40 cars and a 512 × 320
viewport, Low reused the two batches' original position arrays and uploaded
their 20,219,976 bytes again. The change saves the browser a copy when preparing
the new shapes. It leaves the graphics card's upload cost in place.

| Browser capabilities | First High draws | Low draws | Return to High draws | Temporary building slabs released |
| --- | ---: | ---: | ---: | --- |
| Multi-draw and transfer | 357 | 261 | 359 | 41, as the materials finished |
| Without multi-draw | 3,107 | 2,255 | 3,111 | 41, before the yard worker received its inputs |
| Without transfer | 357 | 261 | 359 | Left to collection |

All nine pictures contained the street. With multi-draw the RGB checksums
matched at every step with and without transfer. The simulated drive advanced
by 1/30 s on each change. There were no page errors, WebGL errors or lost
contexts. Reading back the pixels to check them prompted GPU stall warnings.

## The complete street build

In [the last four-drive comparison](startup-materials.json), each browser had
the sandbox to itself. The original and revised streets took turns going
first, as in the earlier controls tests. The following are medians of seven
cold visits per drive and version. The change column uses differences within
each pair. The last column counts from the page sending the house shapes.

| Drive | Before (ms) | After (ms) | Paired change (ms) | Controls sooner | Front yards sooner by (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano High, dry | 2,785 | 2,744 | −4 | 4/7 | 262 |
| Kitsilano Low, rain | 2,712 | 2,685 | −46 | 5/7 | 279 |
| Montréal High, dry | 2,423 | 2,309 | −58 | 5/7 | 244 |
| Victoria Low, dry | 3,002 | 2,376 | −657 | 7/7 | 518 |

All three yard replies came sooner and heap use at controls was lower in
all 28 pairs. Controls came sooner in 21. Victoria had the clearest change
across the tests. Taking out any one pair leaves its median gain between
643 and 672 ms. In Kitsilano on High the same calculation ranges from
25 ms sooner to 6 ms later. The smaller differences in the other drives
varied across the earlier builds and sandboxes.

The [last memory comparison](memory-materials.json) ran the same Kitsilano
cases again. Each round ran three browsers together on a 16-core sandbox.
`before` is `0bcb3013`, `together` releases the slabs after the last batch
and `after` releases them one material at a time. Each figure is the median
of seven visits, in decimal MB.

| Drive | Measurement | Before | Together | After |
| --- | --- | ---: | ---: | ---: |
| Low in rain | Held at first frame | 271.5 | 269.9 | 270.3 |
| | Held after 15 s | 293.4 | 293.2 | 292.6 |
| | Sampled heap peak to first frame | 580.0 | 553.7 | 509.9 |
| | Renderer peak through drive | 971.4 | 941.6 | 911.4 |
| High in dry weather | Held at first frame | 364.7 | 362.1 | 362.9 |
| | Held after 15 s | 383.2 | 382.7 | 383.3 |
| | Sampled heap peak to first frame | 808.0 | 533.4 | 535.8 |
| | Renderer peak through drive | 1,091.3 | 921.6 | 917.0 |

Both settings held within 1 MB of the original after driving. The highest
renderer peak in the final seven visits was below the lowest baseline peak
on each setting. The baseline varied between trials, so use the differences
within this test. The extra change to release each material sooner mattered
more on Low. These are software WebGL runs with draws skipped, as in the
[first memory test](#what-stays-in-memory). A phone can have a different peak.

The [Low comparison through the first frame](submission.json) then took seven
more cold visits per build and drive, alternating the order on 16 cores. These
measures include the building buffer releases. They preceded the final adjustment
to Vancouver's corner gardens and the optional Drive timing breakdown.

| Drive | Milestone | Before (ms) | After (ms) | Paired change (ms) | Sooner |
| --- | --- | ---: | ---: | ---: | ---: |
| Kitsilano in rain | Controls ready | 3,271 | 3,129 | −143 | 6/7 |
| | First frame submitted | 6,905 | 7,094 | +128 | 2/7 |
| Victoria in dry weather | Controls ready | 3,769 | 2,807 | −1,057 | 7/7 |
| | First frame submitted | 6,528 | 5,652 | −773 | 7/7 |

In Kitsilano the street took less time to build, but the first frame went
to the renderer later in five pairs. Within pairs the loading page began to
leave 306 ms later in Kitsilano and 953 ms sooner in Victoria.
All 28 visits kept the same program count going
into and coming out of the first draw, 104 in Kitsilano and 106 in Victoria.
Submission measures the browser sending work. The `picture` mark records a
WebGL fence passing and `shown` records the page uncovering the street.
None measures the instant the picture reaches a display.

### Cold starts on the finished streets

We [repeated the two drives](submission-integrated.json) after the final garden, geometry and timing
changes. Both ran on Low in software Chromium at 1440 × 900. Each pair
opened the original build and the revised one in fresh browser profiles.
The two builds alternated going first. The paired change is the median
of the seven differences. This can have a different sign from the difference
between the two medians, as it does for submission in Kitsilano.

| Drive | Milestone | Before (ms) | After (ms) | Paired change (ms) | Sooner |
| --- | --- | ---: | ---: | ---: | ---: |
| Kitsilano in rain | Controls ready | 3,121 | 3,009 | −126 | 6/7 |
| | First frame submitted | 7,175 | 7,140 | +58 | 2/7 |
| | Loading page starts to leave | 16,361 | 16,534 | +173 | 2/7 |
| Victoria in dry weather | Controls ready | 3,476 | 2,707 | −643 | 7/7 |
| | First frame submitted | 6,454 | 5,941 | −492 | 6/7 |
| | Loading page starts to leave | 14,727 | 14,363 | −467 | 6/7 |

In Victoria the worker returned the front yards 614 ms sooner after it
received the houses, and the loading page began to leave nearly half a
second sooner. In rainy Kitsilano the worker saved about
0.28 s, but the loading page still covered the road when the controls were
ready. Both comparisons found a longer wait for the street in Kitsilano.
The program count stayed at 104 in Kitsilano and 106 in Victoria across
the first draw on every visit.

## Repeating the measurements

To repeat the whole-load comparison from a checkout containing the baseline commit,
use [the startup timer](../../../scripts/startup_times.py) with the project's browser setup.

```sh
sfw uv run --locked --with playwright==1.65.3 python scripts/startup_times.py \
  --version before=0bcb3013 --version after=. \
  --case kitsilano:high:drive:cold --case victoria:low:drive:cold \
  --runs 7 --yards --until linked --out .shots/dec27
```

For either two-drive first-frame comparison, replace the two cases with
`--case kitsilano:low:drive:cold:rain --case victoria:low:drive:cold`
and use `--until submitted`. For the four-drive controls test use
`--until ready` and add `--case kitsilano:low:drive:cold:rain --case montreal:high:drive:cold`.
The timing runs used a copy of the baseline tree in Boat.
Read `frozen before controls` for the longest task that began before `marks.ready`. The standard timer's `frozen before`
extends through linking with `--until linked`. The optional `--yards` probe records the
three worker replies from the page sending the house shapes. The delay after roads
is the time between reaching 59% on the progress bar and receiving the front yards,
or zero if those yards arrived first.

Repeat the separate memory check with the same browser setup.

```sh
sfw uv run --locked --with playwright==1.65.3 python scripts/page_memory.py \
  --version before=0bcb3013 --version after=. \
  --case kitsilano:low:rain --case kitsilano:high:dry \
  --drive 15 --runs 7 --jobs 2 --out .shots/dec27-memory
```

The [Firefox check](firefox.md) covers the first picture, controls, hood wipers and
yard worker on two drives using software WebGL without multi-draw.

These numbers cannot predict a physical GPU's compilation time, picture latency
or sustained frame rate. Those need the [device check](../../render-performance.md#device-check).

## Checking the drive

Against `0bcb3013`, [the scene comparison](../../../scripts/render_parity.mjs) matched all
66 scenes and 4,158 frames in each of two runs, with and without multi-draw.
This comparison covers the driving features, their transforms, shapes and materials,
including replay frames. The separate garden and stair pictures show the intended
changes to the static scenery.

Both revisions also ran the [full device loop](../../../scripts/test_device_check.mjs)
on Boat with Node 22 and `DEVICE_CHECK_FULL=1`. Both covered 3,553 m on three routes
with the same route changes at 246 and 555 seconds. The longest wait was 24 seconds.
Both recorded two safety brakes, zero collisions and zero failures to yield.
The loop checks the simulated journey that a real device will time.

## Browser matrices

Chromium on Boat ran Low, High and Ultra in dry weather, rain, fog and snow
in Kitsilano. All 12 combinations passed in each group. The pages reported
the requested conditions with no page or WebGL errors.

| Results | Coverage in each combination |
| --- | --- |
| [Renderer](render-matrix.json) | 323 checks of the rendered scene |
| [Driving controls](ui-matrix.json) | Two widths, 1440 and 860 pixels, including reduced motion at 860 |
| [Input and accessibility](accessibility-matrix.json) | 135 checks across touch and keyboard controls, forced colours and longer translated labels |

The [renderer and controls](../../../scripts/test_browser_pages.py) groups use
`--group render-matrix` and `--group ui-matrix`. The [accessibility check](../../../scripts/test_500_input-a11y_browser.py)
uses `--matrix`. Add `--record` and a file name for each report. These runs
exercise one driving frame per page with software WebGL. They preceded the
final check for [planting beds across a hedge](../lot-lines-2026-12-27/README.md#a-bed-seen-from-two-streets).
After that change we repeated Low in rain and High in dry weather. Both
passed the [renderer](after-gardens/render-matrix.json), [controls](after-gardens/ui-matrix.json)
and [accessibility](after-gardens/accessibility-matrix.json) checks.

## Small screens and interrupted checks

The [phone layout check](../../../scripts/phone_layout.py) opened free driving,
the expanded map and the viewer check with the game's text size set to 100%
and 200%. All 36 views passed across 320 × 568, 360 × 640, 390 × 844,
568 × 320, 844 × 390 and 820 × 1180. At the larger setting the driving display
caps its zoom at 150%. It left 79% of the centre of the screen clear at
320 × 568 and 84% at 568 × 320. Both map credits accepted taps. The separate
viewer page keeps its own text size. When the browser refused playback, Retry
and Continue stayed in reach even at 320 × 568.

The [device check tests](../../../scripts/browser_driving_view.py) pressed
Start before the first picture, filled the browser's storage, interrupted
a retry, reloaded and recovered the finished drives. The
[viewer tests](../../../scripts/browser_viewer_check.py) covered a denied
play request, hiding a clip mid-play, a stale second tab, reloading with
matches locked and downloading earlier responses. Both the desktop and
phone layouts passed. The [tally](../../reference/graphics.md#viewer-check)
lists older responses separately because they allowed edits after replay.
These are browser tests. The recognition exercise still needs people seeing
the clips for the first time.

## The static demo

The [demo browser group](../../../scripts/test_browser_pages.py) ran in Chromium 159
against the packaged site on Boat. All nine checks passed. The demo included all
twelve neighbourhoods, 1,328 files and 37.0 MB. The manual challenge finished in
15 simulated seconds with no collisions. The rainy West 8th drive loaded, and all
seven recordings in the gallery advanced and drew a new picture. The test also
opened the device check and the first viewer clip. There were no requests outside
the demo, failed requests, page errors or WebGL errors.
