# The graphics overhaul together, 21 December 2026

Five pieces of graphics work, each checked on its own page, are now merged as `f4e41a72`. This page measures
them together against `main` (`ab6baade`): what the first frame costs, how long a street takes to open, and
how the streets look by day and at night. `42762214` then made the street open sooner without changing what is
drawn.

**Summary.** By day the first frame draws one more mesh than on `main` (none more without multi-draw). At night
it draws three more on High and two more on Low. That stays inside every draw budget. The scene holds 2 to 5 MiB
more estimated GPU memory, and its triangles change by under 2%. The recorded West 8th drive is the same, tick for
tick. Nothing in the pictures looks broken. **The street opens no later than on `main`.** As first merged, it opened
0.12 s later on Kitsilano and 0.39 s later on Ottawa. `42762214` paints the startup pictures in a worker while the
map downloads. With it the street is ready 0.38 s sooner than on `main` on Kitsilano and 0.09 s sooner on Ottawa
(paired medians of 20 visits each), and every recorded view is the same, pixel for pixel, as before it.

**Which numbers are final.** Each number is from the latest commit it was measured on:

| Section | Measured on | Holds for the final tree because |
| --- | --- | --- |
| [The first frame](#the-first-frame) | `f4e41a72` | The later commits add no draw to the recorded views and move their memory by under 1 MiB (below) |
| [The recorded views](#the-recorded-views) | `42762214`, final | |
| [Opening a street](#opening-a-street) | `42762214`, final | |
| [Pictures](#pictures) | `f4e41a72` | The recorded views are the same, pixel for pixel, on `08bba9a2` and `42762214` |
| [The recorded drive](#what-was-checked) | `f4e41a72`, and its ticks on `42762214` | `scripts/test_graphics_drives.mjs` gives the same ticks on both |

## What changed

| Work | What it does | Evidence |
| --- | --- | --- |
| The driver's seat | The hood view looks out past A-pillars, a dashboard and a cowl, lit by the time of day and the weather | [The view from the driver's seat](../driver-seat-2026-12-21/README.md) |
| Natural lawns | Ground, islands and park lawns share one grass that varies across the map, darker by curbs and hedges and worn by the walks | [Natural lawns](../natural-lawns-2026-12-21/README.md) |
| Night streets | Street lamps light the house fronts, porch lamps light porches and walks, lit rooms spill light below their windows, and low cloud returns the city's glow | [Residential streets at night](../night-streets-2026-12-21/README.md) |
| Back yards | Fences, hedges, gates, sheds, patios, beds, play sets and bins beside and behind the houses, added after the first frame, and curb cuts at lot entrances | [Side and back yards](../back-yards-2026-12-21/README.md) |
| House detail | Set-back windows with sills and heads, corner boards, siding shadows, foundations, painted front doors, gutters, rake boards and per-house trim | [Houses up close](../house-detail-2026-12-21/README.md) |

Commit `09f51643` joins two of them: the yards' fences, hedges, sheds and play sets now take the nearest street
lamps at night as the house fronts do (`facadeLit(material)` in `yardMaterialSteps`, `static/js/render/yard-kit.js`).
How each works: [night lighting](../../reference/graphics.md#night-lighting-and-weather),
[cameras](../../reference/graphics.md#grading-cameras-and-detail),
[buildings](../../reference/graphics.md#surfaces-and-buildings),
[lawns](../../reference/graphics.md#lawns-and-sidewalks) and
[yards](../../reference/graphics.md#yards-and-parking-lots).

## The first frame

The first frame of a drive at 1440 × 900, seed 1, 40 traffic cars, chase camera. The back yards had finished
before the frame was drawn. Each case was loaded on three fresh pages (two without multi-draw), and every page
gave the same counts. Memory is the app's own estimate of what the GPU holds.

| Map and setting | Draws | Triangles | Estimated GPU memory |
| --- | ---: | ---: | ---: |
| Kitsilano, High, dry | 276 → 277 | 2,437,845 → 2,439,679 (+0.1%) | 421.4 → 424.7 MiB |
| Kitsilano, High, rain | 397 → 398 | 3,169,647 → 3,169,689 (+0.0%) | 429.3 → 432.6 MiB |
| Kitsilano, High, snow | 309 → 310 | 2,857,073 → 2,858,185 (+0.0%) | 455.8 → 459.1 MiB |
| Kitsilano, High, dry night | 282 → 285 | 2,382,853 → 2,411,263 (+1.2%) | 420.6 → 423.9 MiB |
| Kitsilano, Low, dry | 260 → 261 | 1,204,517 → 1,197,404 (−0.6%) | 242.2 → 244.9 MiB |
| Kitsilano, Low, rain | 284 → 285 | 1,289,401 → 1,281,500 (−0.6%) | 250.1 → 252.8 MiB |
| Kitsilano, Low, snow | 293 → 294 | 1,343,128 → 1,335,282 (−0.6%) | 277.6 → 280.4 MiB |
| Kitsilano, Low, dry night | 266 → 268 | 1,195,743 → 1,204,780 (+0.8%) | 241.3 → 244.1 MiB |
| Ottawa, High, dry | 276 → 277 | 2,569,243 → 2,574,027 (+0.2%) | 486.2 → 490.7 MiB |
| Ottawa, Low, dry | 259 → 260 | 1,352,320 → 1,346,818 (−0.4%) | 309.0 → 313.0 MiB |
| Kitsilano, High, no multi-draw | 1,838 → 1,838 | 5,996,486 → 5,995,811 (−0.0%) | 399.1 → 402.5 MiB |
| Kitsilano, Low, no multi-draw | 1,808 → 1,808 | 3,501,264 → 3,494,855 (−0.2%) | 220.1 → 223.3 MiB |

The added draws, from a list of each draw by mesh name:

- **By day**, on both settings, the only new draw is the back yards' ground (`Back yard ground`).
- **At night on High**, the porch lights and the window spill add one draw each, three in all with the yards.
- **At night on Low**, the porch lights add one draw, two in all. Low has no window spill.
- **Without multi-draw**, the count is the same as on `main`.

| Budget | Measured | Holds |
| --- | --- | --- |
| Kitsilano's first dry frame on High stays under 300 draws | 277 | Yes |
| Low has about half of High's triangles | Kitsilano 49.4% → 49.1%, Ottawa 52.6% → 52.3%, Kitsilano at night 50.2% → 50.0% | Yes |
| By day, nothing adds a draw beyond the yards' one | +1 in every day case | Yes |
| A night frame adds at most 2 draws on High and 1 on Low, beyond the yards | +2 on High, +1 on Low | Yes |

Programs: the page holds three more shader programs than on `main` (129 → 132 on High, dry). The first frame
links four programs on both versions. They are the traffic's multi-draw batches, which the
[precompile check](../../../scripts/test_shader_precompile_browser.py) already allows.

### The recorded views

These are the 24 recorded street views of the [12 December review](../graphics-2026-12-12/cities/README.md), at
864 × 540 on High in the afternoon, from `main` to the final tree (`42762214`). Each map has a street view and a
second view of a notable place.

| Map | Street: draws | Second view: draws | Estimated GPU memory |
| --- | ---: | ---: | ---: |
| Kitsilano | 176 → 177 | 153 → 153 | 345.3 → 348.8 MiB |
| Mount Pleasant | 195 → 196 | 203 → 203 | 326.0 → 328.9 MiB |
| Victoria | 283 → 284 | 158 → 158 | 320.9 → 324.6 MiB |
| Toronto | 318 → 319 | 176 → 177 | 318.5 → 322.2 MiB |
| Montréal | 410 → 411 | 239 → 240 | 333.5 → 338.9 MiB |
| Calgary | 427 → 428 | 204 → 204 | 336.2 → 340.2 MiB |
| Ottawa | 255 → 256 | 353 → 354 | 411.7 → 416.7 MiB |
| Québec City | 248 → 249 | 301 → 301 | 328.5 → 331.6 MiB |
| Halifax | 187 → 188 | 308 → 308 | 327.8 → 331.6 MiB |
| Winnipeg | 201 → 202 | 189 → 189 | 326.0 → 328.3 MiB |
| Edmonton | 505 → 506 | 180 → 181 | 320.1 → 324.5 MiB |
| Saskatoon | 167 → 168 | 398 → 398 | 337.5 → 340.5 MiB |

Every view gains no draw or one draw. Triangles change by −0.4% to +0.5%, and memory rises by 2.3 to 5.4 MiB
(0.7% to 1.6%). The draws and the range of triangles are as they were on `f4e41a72`. Memory is 0.1 to 0.7 MiB
higher, from the review fixes merged after it. On High and on Low, `08bba9a2` and `42762214` give the same pictures,
byte for byte, with the same draws, triangles and memory.

The night and phone views below were measured on `f4e41a72`:

| Other views | Draws | Triangles | Estimated GPU memory |
| --- | ---: | ---: | ---: |
| Kitsilano street at night, High | 190 → 193 | +1.7% | 344.6 → 347.7 MiB |
| Toronto street at night, High | 330 → 333 | +0.8% | 317.9 → 321.2 MiB |
| Ottawa street at night, High | 276 → 279 | +1.7% | 411.1 → 415.4 MiB |
| Halifax street at night, High | 201 → 204 | +1.0% | 327.1 → 330.7 MiB |
| Kitsilano street on a 390 × 844 phone window, Low | 154 → 155 | −1.6% | 238.0 → 240.7 MiB |

## Opening a street

These are timed from navigation to the moment the street is ready and the controls respond, on High in dry weather
with 40 traffic cars. Each visit used a fresh browser. `main`, the overhaul as merged before the startup fix
(`08bba9a2`) and the final tree (`42762214`, with the [paint worker](../../render-performance.md#pictures-painted-ahead-2026-12-21))
took turns in alternating order, 20 turns per map. "Paired" is the median of the differences from `main` within each
turn, and "later in" counts the turns where that version was slower than `main`. The CPU is the page thread's own time
in its tasks while the scenery was built, from a Chrome trace. **The `42762214` column is final.**

| High, dry | `main` | `08bba9a2` | `42762214` (final) |
| --- | ---: | ---: | ---: |
| Kitsilano: street ready | 6.51 s | 6.94 s (paired +0.08 s, later in 11 of 20) | 6.69 s (paired **−0.38 s**, later in 7 of 20) |
| Kitsilano: build scenery | 3.30 s | 3.50 s (+0.16 s, 13 of 20) | 3.27 s (−0.19 s, 6 of 20) |
| Kitsilano: page thread CPU while building scenery | 3.36 s | 3.53 s (+0.12 s, 13 of 20) | 3.15 s (−0.17 s, 4 of 20) |
| Kitsilano: longest task before ready | 1.58 s | 1.44 s | 1.55 s |
| Ottawa: street ready | 7.41 s | 7.74 s (paired +0.19 s, later in 13 of 20) | 7.22 s (paired **−0.09 s**, later in 7 of 20) |
| Ottawa: build scenery | 4.05 s | 4.18 s (+0.33 s, 16 of 20) | 3.78 s (−0.08 s, 8 of 20) |
| Ottawa: page thread CPU while building scenery | 4.11 s | 4.14 s (+0.18 s, 14 of 20) | 3.83 s (−0.17 s, 7 of 20) |
| Ottawa: longest task before ready | 1.40 s | 1.43 s | 1.49 s |

**The street opens no later than on `main`.** The paired street-ready difference favours the final tree on both maps,
and in both halves of the run: −0.53 and −0.38 s on Kitsilano, −0.03 and −0.18 s on Ottawa. Single visits of each
version ranged from about 5 to 11 s on this sandbox, so the size of the gain is uncertain. Building the scenery takes
0.17 s less of the page thread's CPU than on `main` on both maps. Against `08bba9a2`, the final tree builds the scenery
0.30 s sooner on Kitsilano and 0.33 s sooner on Ottawa (slower in 2 and 5 of 20 turns), with 0.36 and 0.33 s less
CPU, and the street is ready 0.15 and 0.46 s sooner. The first measurement of the merged overhaul (`f4e41a72`, 28
turns on another sandbox) had the street 0.12 s later than on `main` on Kitsilano and 0.39 s later on Ottawa.

Other startup phases, final tree against `main`:

- Waiting for the drive's status takes 3 ms more CPU, to start the worker. On `08bba9a2` it took 36 ms more in every
  turn, painting the yards' pictures.
- Setting up the graphics takes 17 to 21 ms less CPU (66 ms less than on `08bba9a2`, in every turn): the grass is no
  longer painted there and the lawn's blades come from the worker. Its wall time is about the same as on `main` (+0.01
  and +0.08 s), but 0.09 to 0.21 s longer than on `08bba9a2`. The worker paints while the graphics are set up, and
  SwiftShader draws on the same CPU.
- The longest task is the graphics setup, which runs as one task. Building the scenery runs in slices.

**Where the time went.** Before the fix, a sampled profile of the page's thread (6 turns a map) put the extra
scenery time of `08bba9a2` in two places:

- the house detail: `buildingSteps` took 142 ms more on Kitsilano and 103 ms more on Ottawa, mostly pitched roofs,
  eaves, downspouts and walls;
- new pictures painted on the page's thread: the walls' detail, the lawn's blades and the yards' atlas.

The fix moves those pictures, and most of the textures `main` already painted while building the street, to a worker. A profile
of the final tree, 4 turns a map, in mean ms a visit:

| Page thread while building the scenery | Kitsilano: `main` → final | Ottawa: `main` → final |
| --- | ---: | ---: |
| Buildings (`buildingSteps`, without their textures) | 785 → 828 | 978 → 1,085 |
| The walls' textures (`facadeTextures`) | 148 → 69 | 132 → 57 |
| The other pictures the worker paints (conifer needles, bark, asphalt, curbs, cracks, concrete, hedges, roofs, water) | 190 → 4 | 176 → 6 |
| Yards (`yardSteps`) | 1,207 → 1,154 | 1,405 → 1,211 |
| Everything sampled | 4,217 → 3,877 | 4,826 → 4,399 |

Two more pictures leave the graphics setup: the garden grass (41 and 34 ms on `main`) and the lawn's blades. Ottawa's
water surface took under 5 ms on both versions and is not in its row. The remaining rows move by tens of ms between
builders that share a cache, such as the building shapes, and are left out.

The houses' new detail still costs 40 to 110 ms more than on `main`. It is geometry, built on the page's thread.
Making it cheaper would mean building the houses' shapes in a worker too. The leaves, the walls' colour and the
street signs' lettering are still painted on the page's thread, because they use a canvas's drawing calls.

**After the first frame.** The side and back yards are planned and added in slices of about 4 ms between frames.
Under Node on 4 vCPUs (`scripts/test_back_yard_slices.mjs`), they took:

- Kitsilano: 217 ms in 7,298 steps, with the longest step 5.2 ms, or 186 ms without multi-draw.
- Ottawa: 241 ms in 8,487 steps, with the longest step 3.9 ms, or 224 ms without multi-draw.

## Pictures

Each pair puts `main` on the left and `f4e41a72` on the right. All are from Chromium 151 with software WebGL
(SwiftShader), on High unless marked.

### By day

Each picture holds two maps. For each map, the street view comes first and the second view follows it.

**Kitsilano and Mount Pleasant.** The boulevards are a less even green, darker by the curb. A Mount Pleasant
house's front door now takes one of the city's door paints.

![Kitsilano and Mount Pleasant: the street view and second view of each, main on the left and this version on the right; the lawns are less uniform and a house door is newly painted](kitsilano-mount-pleasant.jpg)

**Victoria and Toronto.** A board fence and gate now stand in the side yard beside Victoria's house on the right.
Toronto's brick fronts show windows set back in the wall, and the grass strip in its second view has worn, drier
patches.

![Victoria and Toronto: the street view and second view of each, main on the left and this version on the right; a side-yard fence appears in Victoria and Toronto's grass strip shows worn patches](victoria-toronto.jpg)

**Montréal and Calgary.** The near wall on Montréal's street shows a window in a deep opening. Its doors have
casings. Calgary's lawns vary in colour.

![Montréal and Calgary: the street view and second view of each, main on the left and this version on the right; Montréal's near window has depth and the lawns vary](montreal-calgary.jpg)

**Ottawa and Québec City.** In Ottawa's second view the nearest house has green corner boards and window trim.
On Québec City's narrow street the eaves have gutters and downspouts, the houses stand on foundations, and the grass
beside the walk is worn.

![Ottawa and Québec City: the street view and second view of each, main on the left and this version on the right; Ottawa's near house has trim and corner boards, Québec City's houses have gutters and foundations](ottawa-quebec-city.jpg)

**Halifax and Winnipeg.** The lawns vary. The near brick building in Halifax's second view shows set-back
windows. Winnipeg's bus-lane view does not change.

![Halifax and Winnipeg: the street view and second view of each, main on the left and this version on the right; the lawns vary and Halifax's near building shows set-back windows](halifax-winnipeg.jpg)

**Edmonton and Saskatoon.** Bins and a side fence stand beside the orange house in Edmonton's second view.
Saskatoon's bridge view does not change.

![Edmonton and Saskatoon: the street view and second view of each, main on the left and this version on the right; bins and a side fence appear beside a house in Edmonton](edmonton-saskatoon.jpg)

### At night

The street views of Kitsilano, Toronto, Ottawa and Halifax at night, dry, from top to bottom. The house
fronts across the street catch the street lamps instead of falling to black. Toronto's porches glow warm under
their lamps. Lit windows are as bright as before.

![Night street views of Kitsilano, Toronto, Ottawa and Halifax, main on the left and this version on the right; house fronts are lit by the street lamps and Toronto's porches glow](night.jpg)

### Yards at night

This is the effect of `09f51643` alone. On the left is `f4e41a72` with only the `facadeLit(material)` line
removed, a scratch copy that is not committed. On the right is `f4e41a72`. The views are crops of chase-camera
pictures at 1280 × 800 in Victoria (top) and Ottawa (bottom), each near a street lamp.

![Side yards at night in Victoria and Ottawa, the yard fences unlit on the left and lit by the street lamps on the right; Victoria's board fence goes from black to brown boards and Ottawa's fence from dark grey to grey-brown](yards-night.jpg)

It reads well:

- **Victoria.** The board fence beside the house is almost black without the line. With it, the fence shows as
  brown vertical boards. It faces the street, as the lit front wall does, and is dimmer than that wall because it
  stands further back. The house's side wall, which faces away from the lamp, stays dark.
- **Ottawa.** The gate and fence go from dark grey to the grey-brown of the walls beside them. The hedge in front
  is a little brighter and more even.

It is not too bright or flat, and the light does not come from above the lamp: the board grooves show, and the
light falls from the street side. At most about 2.5% of the pixels change by more than 8 levels.

### The West 8th crossing

The [recorded crossing](../graphics-2026-12-12/README.md) at 10.5 s, from top to bottom:

1. chase camera, dry afternoon;
2. hood camera, dry afternoon;
3. chase camera, rain at night;
4. hood camera, rain at night.

The cars, the walker and the camera stand in the same places on both versions. The hood view now has
A-pillars and a dashboard, which darken at night.

![The West 8th crossing at 10.5 seconds from the chase and hood cameras, in a dry afternoon and rain at night, main on the left and this version on the right; the hood view gains A-pillars and a dashboard](west8.jpg)

### A phone window

Kitsilano's street view on Low at 390 × 844. Only the lawn's colour changes noticeably.

![Kitsilano's street on Low in a 390 by 844 phone window, main on the left and this version on the right; nearly the same, with a less even lawn](phone.jpg)

In all of these pictures there is no z-fighting, popping, blown-out highlight or black patch. No window that
should be lit is dark, and no door cuts through a porch. The yard pieces were all in place when the pictures
were taken, so no popping in was caught. The back yards could appear as they are added just after the street
opens (see the limits below).

## What was checked

All of these ran on Boat.

- **The recorded West 8th drive is the same as on `main`.** In the dry afternoon and in rain at night,
  `scripts/graphics_drive.py --quick` gave the same trace at 6, 10.5 and 13 s on both versions: speed, braking,
  the walker's distance, the plan and the camera, which was 0.0 m apart. At 10.5 s the dry drive is at
  2.694 m/s and the plan is `keep_lane_hold`. In rain the car is at 3.573 m/s with full braking (`keep_lane_slow`),
  and at 13 s the plan is `stop_for_pedestrian`. There were no collisions.
- **`scripts/test_graphics_drives.mjs` passed.** The crossings and braking moments did not move.
  - Dry: the walker appears at tick 398, braking starts at 512 and the crossing is clear at 1076.
  - Rain: 398, 407 and 1047.
  - Fog: 398, 621 and 1076.
  - Snow: 398, 727 and 1076.
- **`scripts/test_back_yard_slices.mjs kitsilano ottawa` passed.**
- **`scripts/test_shader_precompile_browser.py` passed all five cases.** The cases are Low rain, High rain,
  Ultra dry, High snow, and High dry night without multi-draw.
- **The night cases link nothing new.** These extra cases ran:
  - with multi-draw: High and Low on dry nights and on rainy nights;
  - without multi-draw: Low on a dry night and High on a rainy night.

  None linked a program outside the allowed traffic batches. The second frame linked none and there were no
  GL errors. In particular, the yard material's lamp-lit version is never linked on its own.
- **Changing the time to night links nothing.** With `--changes` on High and Low in dry weather, it linked 0
  programs on both versions, for example 260 → 260 programs. The lamp-lit yard material uses a program the
  page already has.

**The startup fix (`42762214`).** These ran on it:

- **It draws the same pictures.** The 24 recorded views on High and on Low were the same, byte for byte, on
  `08bba9a2` and `42762214`, with the same draws, triangles and memory. The scenery's textures and the yards'
  material gave the same bytes on both, mip chains included: 50 of 50 hashes matched.
- **`scripts/test_paint_ahead.mjs` passed.** It is new. It checks that:
  - the worker paints every picture the textures ask for, the same bytes each time, without random numbers;
  - the textures use the worker's pixels;
  - a page whose worker fails, refuses or never answers paints the same pictures itself.
- **The Node checks passed:**
  - `test_lawn`, `test_home_lights`, `test_yards` and `test_back_yard_slices`;
  - the `k2_render-world` conifers, doors, facades, parks and surfaces checks;
  - the 500 render surface maps and world, the 5k world geometry and views, and `k2_render-pipeline_extras`;
  - `test_harbour`, `test_far_detail_draws`, `test_frame_scene`, `test_warm_up` and `test_shader_precompile`;
  - `test_graphics_drives`, with the same ticks as above in all four weathers.

  `test_back_yard_slices` failed once, when four checks shared a small sandbox. It times its slices, and it passed
  twice on its own.
- **`scripts/test_shader_precompile_browser.py` passed all five cases.** The second frame linked no program.
- **`tests/test_bundle.py` passed.** The joined script holds the worker and its pictures.
- **`scripts/build_demo.py` built and verified the demo.** It has 1,072 files, the worker included.
- **Lint and the repository checks passed:** `npm run lint`, `scripts/import_graph.mjs --check` and
  `scripts/check_repo.mjs`. The import check keeps the worker free of Three.js and the renderer.

CI runs the full suite on the pushed commit. The full suite did not run here.

## How it was measured

`main` (`ab6baade`) and `f4e41a72` ran on two local servers in one Boat sandbox with 16 vCPUs and 32 GB. The
scratch copy without the yard line ran on a third. Chromium 151 drew with SwiftShader, so draws, triangles and
estimated memory carry over to other machines and times do not.

**The first frames.** A one-off script held `requestAnimationFrame`, waited for the back yards to finish, then
waited one more second so that each page had run the same simulation ticks. Without that wait, a collection truck
came and went between loads, changing the draws by 26. The script then drew the frame once and read `view.lastFrame`
and the memory sample. **The startup visits** stopped before the first frame with the drawing stubbed out, and
read the `?stats=1` startup record. They ran alone in the sandbox. The one-off scripts are not kept.

**The startup table** ran later, on another sandbox of the same size. `main`, `08bba9a2` and `42762214` ran on three
local servers there, under Chrome 151.0.7922.108 with SwiftShader. Each visit opened a fresh browser on
`?drive=manual&stats=1&seed=1&traffic=40&quality=high&weather=dry&time=afternoon`, held the frame loop, stubbed the
drawing, and read the startup record. Within a turn the versions ran in the order `main`, `08bba9a2`, `42762214`,
reversed on every other turn. A Chrome trace of the page's thread gave the CPU time of its tasks in each phase.
The visits ran alone in the sandbox, 20 turns on each map.

The attribution came from separate runs with the trace's sampled profile:
- 6 turns a map of `main`, `08bba9a2` and an early version of the fix;
- 4 turns a map of `main` and the final tree.

The samples were assigned to the scenery builder on the stack, with textures counted apart. These one-off scripts
are not kept either.

```sh
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --jobs 6 --out day
python scripts/street_views.py --url before=… --url after=… --time night --map kitsilano --map toronto --map ottawa --map halifax --view street --out night
python scripts/street_views.py --url before=… --url after=… --map kitsilano --view street --quality low --size 390x844 --out phone
python scripts/graphics_drive.py --url http://127.0.0.1:8322 --drive crossing --weather rain --quick --at 6 --at 10.5 --at 13 --out west8
python scripts/street_views.py --url unlit=http://127.0.0.1:8324 --url after=… --only-at --at victoria:641.8,648.4,-0.95 --at ottawa:432.0,-732.8,-3.6 --time night --size 1280x800 --out yards
python scripts/test_shader_precompile_browser.py --url http://127.0.0.1:8322
python scripts/test_shader_precompile_browser.py --url http://127.0.0.1:8322 --cases high:dry:night low:dry:night high:rain:night low:rain:night
python scripts/test_shader_precompile_browser.py --url http://127.0.0.1:8322 --cases high:dry low:dry --changes
node --experimental-default-type=module scripts/test_graphics_drives.mjs
node --experimental-default-type=module scripts/test_back_yard_slices.mjs kitsilano ottawa
```

## Known limits

- **Real hardware.** No timings were taken on a real graphics card, in Safari or WebKit, or on a phone. Everything
  here is software WebGL.
- **Opening the street.** It is no slower than on `main`, with these limits:
  - Setting up the graphics is one task of about 1.5 s, and it is where the street now waits longest.
  - With software WebGL, that setup takes 0.09 to 0.21 s longer than on `08bba9a2`, because the worker paints at the
    same time. A real graphics card was not measured.
  - The houses' detail adds 40 to 110 ms of geometry to building the scenery.
  - The leaves, the walls' colour and the street signs are still painted on the page's thread.
  - A page waits at most 2 s for a picture from the worker before painting it itself.
- **The driver's seat.**
  - It has no steering wheel, because the eye sits at the car's centre line.
  - Its cost on a phone was measured only in software.
- **Lawns.**
  - The lawn field reaches only 150 m past the map.
  - The worn edge can sit up to 0.4 m off where the walks are narrow.
  - The paving of parking lots is not part of the field.
  - Garden beds keep the old grass picture, which holds 1.3 MiB.
- **Night lighting.**
  - Low takes 4 facade lamps instead of 8 and has no window spill.
  - The porch and spill meshes stay in memory by day.
- **Back yards.**
  - They arrive 0.1 to 0.4 s after the street opens.
  - A parked car can stand in front of a lot's curb cut.
  - A curb cut is hard to see where the walk meets the curb with no grass between them.
  - On a bend, a lot's entrance can stand up to 2 m back from the sidewalk.
  - The lots and the yards' fences, hedges and sheds are guessed, not surveyed.
- **House detail.**
  - The window relief is traced and fades from about 15 m (35 m at 1080p). Outlines against the sky stay flat.
  - Corner bays follow the building outline, so a jog under 2 m can still cut a window.
  - Porch doors are still plain boxes.
  - Trim colours are stylised.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
