# Side and back yards, 21 December 2026

The lawns beside and behind the houses now have fences, hedges, gates, sheds, patios, vegetable beds, swing
sets and bins, in a different mix for each city. A parking lot's entrance lowers the curb where the map has no
driveway. The street opens sooner than it did without them.
[How it works](../../reference/graphics.md#yards-and-parking-lots) ·
[The front yards](../livelier-streets-2026-12-19/README.md)

## Before and after

Each picture puts the version without side and back yards on the left. The car is parked where the most of
them can be seen from the street, and the camera is raised 17 m, 28 m behind it.

**Kitsilano and Mount Pleasant.** Hedges along the lot lines behind the houses across Kitsilano's junction.
Little changes in Mount Pleasant's view, where blocks of flats face the street.

![Kitsilano and Mount Pleasant from above the street, before and after](back-1.jpg)

**Victoria and Toronto.** Hedges behind Victoria's houses, and board fences round Toronto's back lots.

![Victoria and Toronto from above the street, before and after](back-2.jpg)

**Montréal and Calgary.** A board fence round a back lot across Calgary's junction.

![Montréal and Calgary from above the street, before and after](back-3.jpg)

**Ottawa and Québec City.** Hedges and fences down the lot lines behind Québec City's houses.

![Ottawa and Québec City from above the street, before and after](back-4.jpg)

**Halifax and Winnipeg.** Hedges between Halifax's back lots, and a fence behind a Winnipeg house.

![Halifax and Winnipeg from above the street, before and after](back-5.jpg)

**Edmonton and Saskatoon.** These views change least.

![Edmonton and Saskatoon from above the street, before and after](back-6.jpg)

From 130 m up, the new fences and hedges are the thin brown and dark lines along the lot lines of Kitsilano,
Ottawa, Calgary and Québec City. They stay behind the fronts of the houses.

![Four maps from above, before and after](top.jpg)

From the driver's own cameras: Victoria and Toronto from the chase camera, then Kitsilano, Ottawa and
Calgary from the hood. Across Ottawa's junction a board fence, a green bin and a hedge now stand behind the
house beside the stop sign, and the sign stays clear.

![Victoria and Toronto from the chase camera, before and after](back-street.jpg)

![Kitsilano, Ottawa and Calgary from the hood, before and after](hood.jpg)

### Curb cuts

A parking lot used to open onto the sidewalk behind an unbroken curb and grass. Where the map has no driveway,
the curb now drops to a letdown in front of the lot's entrance, with a concrete apron across the grass, as at a
driveway. The car stands 4 m before the entrance and the camera looks across it.

In Mount Pleasant the lot now opens where a bed stood, and the apron crosses the grass:

![A lot entrance in Mount Pleasant, before and after](curb-cut-mount-pleasant.jpg)

In Saskatoon the rail fence and bed make way for the entrance:

![A lot entrance in Saskatoon, before and after](curb-cut-saskatoon.jpg)

In Edmonton a car the simulation parked stands across the new cut (see [still open](#still-open)):

![A lot entrance in Edmonton behind a parked car, before and after](curb-cut-edmonton.jpg)

The simulation never sees the lots or their curb cuts. `test_yards.mjs` builds the roads with and without the
entrances and finds only the curb faces and the walks changed: the asphalt, markings and stop lines are the same.

### Rain, fog, snow and night

Ottawa's junction and a Kitsilano lot, in rain, fog, snow and at night. The fence across the junction is
drawn in every weather, and the stop sign stays clear.

![Ottawa in rain, fog, snow and at night, before and after](weather-ottawa.jpg)

![Kitsilano in rain, fog, snow and at night, before and after](weather-kitsilano.jpg)

### The crossing on West 8th

The chase and hood cameras at 10.5 seconds, dry and in rain. The walker and the crossing sign stay clear, and
the recorded drives are identical: the same positions, speeds, choices and collisions at each still.

![The West 8th crossing from both cameras, before and after](west8.jpg)

### Low, and a phone

Low draws the side and back yards near the car as High does and leaves them out past 80 m. Kitsilano, Ottawa,
Halifax and Calgary on Low:

![Four streets on Low, before and after](low.jpg)

The same four at 390 × 844, where a phone starts on Low:

![Four streets on Low in a phone-sized window, before and after](phone-low.jpg)

## What it costs

With multi-draw, the side and back yards add one draw at most to each view measured: their shapes join the
front yards' batch, and their ground is one more batch. They add up to 0.6% of the triangles and 0.2 to 0.7 MiB
of GPU memory (0.1 to 0.3%). Without multi-draw a view gains up to two draws.

High quality, dry, 864 × 540, with all three shadow maps redrawn:

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 176 → 177 | +0.2% | 153 → 153 | −0.0% | 345.3 → 345.7 MiB (+0.1%) |
| Mount Pleasant | 195 → 196 | +0.2% | 203 → 203 | +0.0% | 326.0 → 326.4 MiB (+0.1%) |
| Victoria | 283 → 284 | +0.2% | 158 → 158 | −0.0% | 320.9 → 321.2 MiB (+0.1%) |
| Toronto | 318 → 319 | +0.2% | 176 → 177 | +0.1% | 318.5 → 318.9 MiB (+0.1%) |
| Montréal | 410 → 411 | +0.2% | 239 → 240 | +0.0% | 333.5 → 334.2 MiB (+0.2%) |
| Calgary | 427 → 428 | +0.1% | 204 → 204 | +0.0% | 336.2 → 336.5 MiB (+0.1%) |
| Ottawa | 255 → 256 | +0.1% | 353 → 354 | +0.0% | 411.7 → 412.1 MiB (+0.1%) |
| Québec City | 248 → 249 | +0.0% | 301 → 301 | −0.0% | 328.5 → 328.7 MiB (+0.1%) |
| Halifax | 187 → 188 | +0.5% | 308 → 308 | +0.0% | 327.8 → 328.1 MiB (+0.1%) |
| Winnipeg | 201 → 202 | +0.1% | 189 → 189 | −0.0% | 326.0 → 326.3 MiB (+0.1%) |
| Edmonton | 505 → 506 | +0.1% | 180 → 181 | +0.2% | 320.1 → 320.4 MiB (+0.1%) |
| Saskatoon | 167 → 168 | +0.3% | 398 → 398 | −0.0% | 337.5 → 337.8 MiB (+0.1%) |

Low quality, dry:

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 160 → 161 | +0.2% | 136 → 136 | −0.0% | 238.1 → 238.4 MiB (+0.1%) |
| Mount Pleasant | 179 → 180 | +0.2% | 186 → 186 | −0.0% | 218.6 → 218.8 MiB (+0.1%) |
| Victoria | 267 → 268 | +0.2% | 141 → 141 | +0.0% | 213.4 → 213.6 MiB (+0.1%) |
| Toronto | 302 → 303 | +0.2% | 159 → 159 | +0.0% | 210.9 → 211.2 MiB (+0.2%) |
| Montréal | 393 → 394 | +0.1% | 223 → 224 | +0.0% | 225.9 → 226.6 MiB (+0.3%) |
| Calgary | 411 → 412 | +0.1% | 188 → 188 | +0.0% | 229.5 → 229.8 MiB (+0.1%) |
| Ottawa | 239 → 240 | +0.1% | 337 → 338 | +0.1% | 306.7 → 307.1 MiB (+0.1%) |
| Québec City | 231 → 231 | +0.0% | 285 → 285 | +0.0% | 220.8 → 221.1 MiB (+0.1%) |
| Halifax | 170 → 171 | +0.6% | 291 → 291 | +0.0% | 220.2 → 220.5 MiB (+0.1%) |
| Winnipeg | 185 → 186 | +0.2% | 170 → 170 | −0.0% | 218.7 → 218.9 MiB (+0.1%) |
| Edmonton | 489 → 490 | +0.2% | 164 → 165 | +0.2% | 212.4 → 212.6 MiB (+0.1%) |
| Saskatoon | 151 → 152 | +0.3% | 382 → 382 | +0.0% | 230.1 → 230.3 MiB (+0.1%) |

Low still draws 44 to 78% of High's triangles in these 24 views (median 58%), as before.

The same cameras elsewhere, as the smallest and largest change:

| Views | Draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: |
| 16 back-yard and lot poses, High | +0 to +1 | −0.0% to +0.4% | +0.1% to +0.2% |
| 16 back-yard and lot poses, Low | +0 to +1 | −0.0% to +0.2% | +0.1% to +0.3% |
| 18 raised views (above) | +0 to +1 | −0.1% to +0.4% | +0.1% to +0.2% |
| Rain, fog and snow, 3 views each | +0 to +1 | −0.0% to +0.2% | +0.1% |
| Night, 3 views | +0 to +1 | −0.0% to +0.4% | +0.1% |
| Hood, 3 views | +1 | +0.1% to +0.3% | +0.1% |
| Low at 390 × 844, 4 views | +1 | +0.0% to +0.2% | +0.1% |
| Without multi-draw, 6 maps, both views | −1 to +2 | −0.0% to +0.3% | +0.0% to +0.2% |

The first frame at the start of a drive, 1440 × 900 unless stated. It fills all three shadow maps. The side
and back yards are in it, so these counts don't depend on how soon they arrive. Two fresh pages each gave
the same counts.

| First frame | Draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: |
| Kitsilano, High, dry | 275 → 276 | 2,437,737 → 2,445,543 (+0.3%) | 419.6 → 420.2 MiB |
| Kitsilano, High, rain | 395 → 396 | 3,169,503 → 3,177,297 (+0.2%) | 427.7 → 428.3 MiB |
| Kitsilano, High, snow | 306 → 307 | 2,856,885 → 2,864,757 (+0.3%) | 454.1 → 454.7 MiB |
| Kitsilano, Low, dry | 259 → 260 | 1,204,409 → 1,209,808 (+0.4%) | 240.3 → 240.7 MiB |
| Kitsilano, Low, dry, 390 × 844 | 235 → 235 | 861,297 → 862,538 (+0.1%) | 239.4 → 239.7 MiB |
| Kitsilano, High, dry, no multi-draw | 1835 → 1835 | 6,013,968 → 6,019,265 (+0.1%) | 397.3 → 397.9 MiB |
| Kitsilano, Low, dry, no multi-draw | 1805 → 1805 | 3,505,472 → 3,510,727 (+0.1%) | 218.3 → 218.9 MiB |
| Ottawa, High, dry | 250 → 251 | 2,567,979 → 2,576,105 (+0.3%) | 486.1 → 486.7 MiB |
| Ottawa, Low, dry | 233 → 234 | 1,351,056 → 1,358,964 (+0.6%) | 308.9 → 309.3 MiB |

**Low stays about half of High.** Low's first frame at the dry Kitsilano start has 49.5% of High's triangles,
against 49.4% before. Its extra cost there is one draw and 5,399 triangles.

## Opening a street

The street is ready a little sooner than before the side and back yards, which come after it. These are
medians of 12 visits to each version, taking turns, in Chromium on 4 vCPUs. "Paired" is the median of the
differences between the visits of each turn.

| High, dry | Build scenery | Street ready | Paired | Longest block |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano | 2.39 → 2.41 s | 4.03 → 3.94 s | −0.12 s | 0.49 → 0.39 s |
| Ottawa | 2.80 → 2.70 s | 4.49 → 4.46 s | −0.03 s | 0.48 → 0.46 s |

An earlier run of 10 visits each, with the same code before its last formatting, gave −0.16 s for Kitsilano and
−0.26 s for Ottawa. Single visits of one version differed by up to 0.8 s here, so the gain is small and uncertain.
The street is not slower.

What changed:

- **The side and back yards wait for the first frame.** Once the street is on screen they are planned and
  added in slices of about 4 ms between frames. That work comes to about 0.1 s on Kitsilano and 0.3 s on Ottawa
  here (0.2 and 0.4 s in the earlier run).
- **The yards' pictures are painted while the map downloads.** They need no map, so `main.js` starts them beside
  the requests for the map and the drive's status. Here both arrive in about 20 ms, so the painting shows up as
  50 ms more waiting for them and comes off building the scenery. Over a real network more of it is hidden.
- **The street furniture is placed once**, for the yards and for its own drawing.
- **The planner looks less.** The squares a driver looks across have a grid of their own, one cell to a 2 m
  square, and a parking lot's ground is tried at every fourth cell before every cell. Together these take about
  25 ms off Ottawa's sight lines. The plans are the same.

The roads are now built after the yards, so they can lower the curb at each lot's entrance.

## What keeps drivers honest

The simulation doesn't know about any of this, so nothing may hide what it judges a driver on.
[`test_yard_plan.mjs`](../../../scripts/test_yard_plan.mjs) and [`test_yard_plan_east.mjs`](../../../scripts/test_yard_plan_east.mjs)
measure the finished plan of all 12 maps between them, without the planner's own grid. On top of the front
yards' rules, they now find:

- nothing over 1 m tall except the side and back yards' fences and hedges (at most 2 m) and their sheds and
  play sets (2.3 m)
- none of those in front of the front line of any street it is beside, which they work out again from the
  buildings' outlines, one metre of street at a time, so a corner lot's side yard counts as a front yard, nor
  past the end of a dead end within that side's setback
- no piece and no car in a lot covering a child on the sidewalk, or a car in a lane of the street ahead, from
  a driver's eye in a lane
- every lot's curb cut in front of its entrance, clear of junctions, crossings, driveways, bus stops and
  anything standing in the grass
- each city's side and back yards with a mix of fences and contents of their own, all of kinds the yards' batch
  is built with (`LATER_KINDS`)

[`test_yards.mjs`](../../../scripts/test_yards.mjs) checks the drawing: every kind the side and back yards
place is in the batch from the start, their ground is drawn under them, they join the squares of pieces as a
drive goes on, and a lot's entrance changes only the curb faces and the walks of the roads, nothing else.

The tests were themselves tested. The rules were broken on purpose in 39 ways, one at a time, and the tests
failed on each. Among them: fences 2.2 m tall, a shed in a front yard, a side gate ahead of the house, no front
line across the gaps between houses or on open ground, back fences across the sight lines or through a house,
bins 1.4 m tall, a back yard from `Math.random`, two cities with the same mix, a curb cut 4 m from its entrance
or into a junction, no apron, a curb lowered across the street, stop lines that move with an entrance, and a
back yard's shape left out of the batch. A first set had 38. The tests caught 34, and the four they missed
changed no plan on any map, because other rules already kept those pieces out. Two were rewritten so they did,
and three new ones were added.

The simulation, sensing, collision shapes, drivable footprint, routing and replays are untouched. The yards
hash map ids as before and draw nothing from the simulation's random streams.

**The front yards change a little, on purpose.** A lot's entrance now needs a stretch of curb that can drop:
no ramp, driveway, junction, bus stop, tree or bench in the way. So 10 to 45 lots on each map open at another
place or on another side, and the beds between the curb and the sidewalk give way to the new aprons. Each map
keeps the same lots. Between 0.5% (Toronto, Edmonton) and 1.8% (Winnipeg) of the front-yard pieces moved or
went, and slightly more went than came. The planner's speedups (below) left every plan of the 12 maps as it was
without them.

## Fixed after review

An independent review found four problems. All four are fixed.

**The planner stayed in memory for the whole drive.** The steps that draw the side and back yards held the
planner and the front yards' plan until the page closed. They now let both go when they finish, though
`main.js` still holds the steps. In Node, after a forced collection, that frees 51 MiB on Victoria, 76 MiB on
Saskatoon, 85 MiB on Kitsilano and 104 MiB on Ottawa, the same on each of two runs. The new
[`test_back_yard_slices.mjs`](../../../scripts/test_back_yard_slices.mjs) checks that the planner is collected.

**Some slices took 11 to 18 ms, not 4.** The last look over the back fences judged every panel in one step. It
now yields every 512 pieces. The ground of a wide square without multi-draw now yields every 4,096 quads, and
choosing the street each house faces yields after every side. The longest step on each map, the shortest of
three builds in Node on Boat:

| Map | With multi-draw | Without |
| --- | ---: | ---: |
| Kitsilano | 12.3 → 1.8 ms | 12.7 → 2.4 ms |
| Mount Pleasant | 5.5 → 0.8 ms | 6.4 → 1.3 ms |
| Victoria | 2.6 → 1.2 ms | 2.6 → 0.8 ms |
| Toronto | 11.1 → 1.6 ms | 10.9 → 1.5 ms |
| Montréal | 5.6 → 1.4 ms | 5.0 → 0.8 ms |
| Calgary | 5.2 → 1.1 ms | 5.2 → 0.9 ms |
| Ottawa | 17.5 → 2.1 ms | 16.5 → 2.6 ms |
| Québec City | 3.2 → 0.7 ms | 2.8 → 0.7 ms |
| Halifax | 3.6 → 0.8 ms | 3.2 → 0.7 ms |
| Winnipeg | 2.2 → 1.8 ms | 2.6 → 1.3 ms |
| Edmonton | 5.9 → 1.0 ms | 6.1 → 1.3 ms |
| Saskatoon | 7.2 → 1.3 ms | 8.3 → 1.3 ms |

The work as a whole takes as long as before: 173 ms on Ottawa with multi-draw, against 170 ms.
`test_back_yard_slices.mjs` fails a step over 8 ms on Kitsilano and Ottawa, with and without multi-draw.

**Tall hedges stood just past the end of a dead end.** Cedar hedges 1.7 m tall stood up to 0.7 m past the end
of a dead end's sidewalk on Kitsilano, Mount Pleasant and Ottawa. The planner and the check had both looked only
beside a street. The ground before the front now runs on round the end of a dead end, as deep as that side's
setback, and the check measures it there too. On the 12 maps, 274 of the 208,124 pieces of the side and back
yards moved or went, 259 of them taller than a metre: 102 on Mount Pleasant, 79 on Ottawa, 36 on Kitsilano, 30
on Québec City, 16 on Calgary, 7 on Victoria and 4 on Winnipeg. Edmonton, Halifax, Toronto, Montréal and
Saskatoon did not change. In their place came 273, mostly lower fences and hedges (`slat`, `box`). The front
yards are the same.

Both had also skipped streets under 8 m, which are too short to measure. Those now take the least setback
there is (6 m) in both. On the 12 maps there are 199 of them, one a dead end, and no piece taller than a metre
stands within 6.6 m of one's sidewalk, so no plan changed.

**Only Saskatoon's side and back yards were checked against `LATER_KINDS`.** The yard plan checks now fail on
any kind outside it on all 12 maps.

Four faults were planted on purpose, one at a time, and the checks failed on each:

- no front past a dead end: 6, 42 and 14 front faults on Kitsilano, Mount Pleasant and Ottawa
- a planner kept after the back yards
- a sweep that never yields: a 12.4 ms step on Kitsilano
- `veg` left out of `LATER_KINDS`

The code as reviewed failed the new check too. A fifth fault, no front beside a street under 8 m, changed no
plan, because nothing tall stands near one, so no check could fail on it.

## How it was measured

"Before" is `ab6baade`, the merge of #229, served beside this version in one Boat sandbox with 4 vCPUs.
Chromium drew with software WebGL, so the draws, triangles and estimated memory carry over to other machines
and the times do not. The recorded views are those of the [12 December review](../graphics-2026-12-12/cities/README.md),
with a fresh page for each map, held at time zero. The other poses were chosen where the most side and back
yards can be seen from a lane, and just before a lot's entrance. The curb cuts were taken with the orbit camera
held at azimuth 2.4, elevation 0.75 and distance 8, and the first frames on fresh pages at the start of a drive,
each the first frame drawn. The startup visits ran one at a time, alone in the sandbox, stopped before the first
frame.

```sh
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --jobs 4 --out shots
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --only-at --at calgary:-195.6,-646.9,4.508 --camera far --out shots
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --only-at --at ottawa:749.2,-605.0,0.525 --weather snow --out shots
python scripts/graphics_drive.py --drive crossing --at 10.5 --quick --out shots
```

## Still open

- **A real graphics card, Safari and a phone.** Frame times were not measured.
- **The side and back yards arrive just after the street.** They are planned and added in slices once the
  first frame is on screen, done 0.1 to 0.4 s later on these maps. Someone looking between the houses at once
  may see them appear.
- **A parked car can stand in front of a lot's curb cut.** The simulation parks cars along the curb and
  doesn't know about the lots, which are only drawn.
- **Where the sidewalk meets the curb**, with no grass between them, a curb cut is only a lower curb and is hard
  to see.
- **On the inside of a bend**, where a lot's straight front meets the curve, its entrance can stand up to about
  2 m behind the sidewalk.
- **Nothing is surveyed.** The fences, hedges and sheds are stylised habits of each city.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
