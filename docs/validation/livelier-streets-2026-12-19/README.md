# Livelier streets, 19 December 2026

Gardens, fences, low walls and parking lots now fill the blank lawns between the sidewalk and the
buildings, in a different mix for each city. [How it works](../../reference/graphics.md#yards-and-parking-lots) ·
[The earlier street review](../graphics-2026-12-12/cities/README.md)

## Before and after

Each picture shows the two recorded views of a map from the same cameras, with the version without yards on
the left.

**Kitsilano.** Granite walls, ground cover and shrubs on West 13th Avenue, and planting beside West Broadway.

![West 13th Avenue and West Broadway, before and after](kitsilano.jpg)

**Mount Pleasant.** Slatted and timber edges, orange and purple flowers, and planted ground before the shops.

![West 14th Avenue and West 7th Avenue, before and after](mount_pleasant.jpg)

**Victoria.** White pickets and flower beds on Green Street. Nothing is added on the Johnson Street bridge.

![Green Street and the Johnson Street bridge, before and after](victoria.jpg)

**Toronto.** Iron rails, brick edges and flowers around the street trees, and tubs on the paving before the shops.

![Lippincott Street and Spadina Avenue, before and after](toronto.jpg)

**Montréal.** Red and white flowers around the trees on Avenue Henri-Julien and a clipped hedge on the boulevard.

![Avenue Henri-Julien and Boulevard Saint-Laurent, before and after](montreal.jpg)

**Calgary.** Gravel yards with boulders, a planted shop front, and a parking lot behind a rail fence.

![5A Street SW and 11 Avenue SW, before and after](calgary.jpg)

**Ottawa.** Beds of red and yellow flowers, an iron fence, and a long parking lot behind a hedge on Slater Street.

![Bay Street and Slater Street, before and after](ottawa.jpg)

**Québec City.** Small beds by the curb where the houses stand on the sidewalk, and a lot on Boulevard Charest.

![Rue de la Tourelle and Boulevard Charest Est, before and after](quebec_city.jpg)

**Halifax.** Coloured pickets, stone walls and blue and purple flowers.

![Maynard Street and Lower Water Street, before and after](halifax.jpg)

**Winnipeg.** Prairie flowers by the curb, and lots on both sides of Main Street.

![Harriet Street and Main Street, before and after](winnipeg.jpg)

**Edmonton.** Flower borders on 79 Avenue, and raised vegetable beds and pickets on Tommy Banks Way.

![79 Avenue NW and Tommy Banks Way NW, before and after](edmonton.jpg)

**Saskatoon.** Rail fences and orange flowers on 11th Street. Nothing is added on the Broadway Bridge.

![11th Street East and the Broadway Bridge, before and after](saskatoon.jpg)

The same goes for Saskatoon's Traffic Bridge, where a review of the first version found beds over the river.

![The Traffic Bridge from two places, before and after](traffic-bridge.jpg)

### Night, rain and snow

Halifax's Maynard Street, Calgary's 11 Avenue and Ottawa's Slater Street, in that order.

![Three streets at night, before and after](night.jpg)

![Three streets in rain, before and after](rain.jpg)

![Three streets in snow, before and after](snow.jpg)

### The crossing on West 8th

The chase and hood cameras at 10.5 seconds, dry and on a wet night. The walker and the crossing sign stay
clear, and the recorded drives are identical: same positions, speeds, choices and collisions at each still.

![The West 8th crossing from both cameras, before and after](west8.jpg)

### Low, and a phone

Low draws the yards near the car as High does, and leaves them out past 80 to 110 m. Kitsilano, Halifax, Calgary and
Ottawa on Low:

![Four streets on Low, before and after](low.jpg)

The same four at 390 × 844. A phone starts on Low.

![Four streets on Low in a phone-sized window, before and after](phone-low.jpg)

## What it costs

With multi-draw, every recorded view draws with fewer calls and fewer triangles than before, but not
because the yards are free. This work also draws the distant city in three batches instead of one instanced mesh per square,
and that saves more than the yards add. Measured by taking them and the cars in their lots out of the same view, the yards
themselves cost 1 to 9 draws, 0.1 to 2.0% of the triangles and 4.6 to 8.0 MiB (1.4 to 2.2%) on High, and 0 to 10 draws,
0.2 to 2.9% and 4.4 to 7.8 MiB (2.0 to 3.3%) on Low. In most views it is 4 draws.

High quality, dry, with all three shadow maps redrawn:

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 193 → 176 | −7.5% | 167 → 153 | −29.1% | 339 → 345 MiB (+2.0%) |
| Mount Pleasant | 218 → 195 | −9.1% | 223 → 203 | −10.4% | 322 → 326 MiB (+1.3%) |
| Victoria | 316 → 283 | −10.0% | 180 → 158 | −10.0% | 317 → 321 MiB (+1.4%) |
| Toronto | 351 → 318 | −9.7% | 195 → 176 | −16.2% | 314 → 319 MiB (+1.5%) |
| Montréal | 436 → 410 | −5.0% | 258 → 239 | −7.3% | 327 → 333 MiB (+2.1%) |
| Calgary | 452 → 427 | −5.4% | 224 → 204 | −8.8% | 331 → 336 MiB (+1.5%) |
| Ottawa | 273 → 255 | −4.9% | 386 → 353 | −6.0% | 404 → 412 MiB (+1.9%) |
| Québec City | 275 → 248 | −4.7% | 316 → 301 | −4.6% | 323 → 328 MiB (+1.6%) |
| Halifax | 201 → 187 | −9.7% | 330 → 308 | −3.0% | 323 → 328 MiB (+1.5%) |
| Winnipeg | 226 → 201 | −11.5% | 205 → 189 | −7.7% | 321 → 326 MiB (+1.4%) |
| Edmonton | 538 → 505 | −6.0% | 200 → 180 | −26.0% | 315 → 320 MiB (+1.7%) |
| Saskatoon | 183 → 167 | −5.4% | 425 → 398 | −4.8% | 332 → 338 MiB (+1.8%) |

Low quality, dry, against the [lighter Low](../low-detail-2026-12-19/README.md):

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 177 → 160 | −10.9% | 150 → 136 | −36.7% | 231.7 → 238.1 MiB (+2.8%) |
| Mount Pleasant | 202 → 179 | −12.1% | 206 → 186 | −12.6% | 214.6 → 218.6 MiB (+1.9%) |
| Victoria | 300 → 267 | −12.0% | 164 → 141 | −10.0% | 209.2 → 213.4 MiB (+2.0%) |
| Toronto | 335 → 302 | −13.8% | 178 → 159 | −19.2% | 206.5 → 210.9 MiB (+2.1%) |
| Montréal | 419 → 393 | −6.4% | 242 → 223 | −8.6% | 219.2 → 225.9 MiB (+3.1%) |
| Calgary | 436 → 411 | −7.4% | 207 → 188 | −11.7% | 224.9 → 229.6 MiB (+2.1%) |
| Ottawa | 257 → 239 | −6.3% | 369 → 337 | −9.3% | 299.3 → 306.7 MiB (+2.5%) |
| Québec City | 258 → 231 | −7.0% | 299 → 285 | −6.5% | 215.7 → 220.8 MiB (+2.4%) |
| Halifax | 184 → 170 | −11.2% | 313 → 291 | −3.7% | 215.5 → 220.2 MiB (+2.2%) |
| Winnipeg | 210 → 185 | −14.9% | 190 → 170 | −10.5% | 214.3 → 218.7 MiB (+2.1%) |
| Edmonton | 522 → 489 | −10.1% | 184 → 164 | −28.1% | 207.0 → 212.4 MiB (+2.6%) |
| Saskatoon | 167 → 151 | −7.8% | 410 → 382 | −6.6% | 224.5 → 230.1 MiB (+2.5%) |

Low still draws 44 to 78% of High's triangles in these 24 views (median 58%). It was 46 to 78% (median 60%).

The same cameras in other conditions, as the smallest and largest change over six views:

| Halifax, Calgary and Ottawa, both views | Draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: |
| Night | −29 to −14 | −9.2% to −2.8% | +1.5% to +1.9% |
| Rain | −66 to −32 | −13.1% to −4.6% | +1.4% to +1.9% |
| Snow | −32 to −16 | −9.9% to −2.5% | +1.3% to +1.7% |
| Without multi-draw | +13 to +18 | +0.3% to +1.0% | +1.2% to +1.8% |

Without multi-draw each square of yards is its own draw, so that path gains more than the 10 draws this
work aimed for. It stays under 3% of that path's total. Its lots have no cars.

| First frame | Draws | Triangles |
| --- | ---: | ---: |
| Kitsilano, High, dry | 299 → 275 | 2,473,403 → 2,437,737 (−1.4%) |
| Kitsilano, High, rain | 447 → 395 | 3,283,569 → 3,169,503 (−3.5%) |
| Kitsilano, High, snow | 330 → 305 | 2,892,572 → 2,856,805 (−1.2%) |
| Kitsilano, Low, dry | 283 → 259 | 1,234,866 → 1,204,409 (−2.5%) |
| Kitsilano, Low, rain | 307 → 283 | 1,319,750 → 1,289,293 (−2.3%) |
| Kitsilano, Low, snow | 314 → 290 | 1,373,401 → 1,342,940 (−2.2%) |
| Kitsilano, Low, dry, 390 × 844 | 250 → 235 | 925,973 → 861,297 (−7.0%) |
| Kitsilano, Low, dry, no multi-draw | 1793 → 1805 | 3,476,853 → 3,505,472 (+0.8%) |
| Ottawa, High, dry | 272 → 250 | 2,637,291 → 2,567,979 (−2.6%) |
| Ottawa, Low, dry | 255 → 233 | 1,412,463 → 1,351,056 (−4.3%) |

**Low stays as light as it was.** At the dry Kitsilano start the yards themselves add 4 draws and 30,517 triangles (2.6%) on the first
frame, and batching the distant city takes away more. Drawing them in full out to 40 m therefore fits. Low's first frame there has
49.4% of High's triangles.

**Fewer triangles is not a faster frame.** In software WebGL on 4 vCPUs, a frame at the Kitsilano start took longer with the
yards: 9.0 s against 8.5 s on Low (+6%) and 12.1 s against 10.6 s on High (+15%). These are medians of four visits each, with the
two versions taking turns, and single visits differed by up to a third. Software rendering pays for every pixel a plant or a fence
covers in a way a graphics card does not, so this says nothing about a phone's frame rate. Only a device can.

**Changing the setting during a drive.** In Kitsilano and Montréal, Low after High and High after Low gave the same
picture as a fresh page, pixel for pixel. Low after High holds 0.1 to 0.2 MiB more than a fresh Low. High after Low holds 2.9 to
3.3 MiB more than a fresh High and submits 0.1 to 0.2% more triangles.

**Opening a street.** Planning and building the yards adds 0.82 s to opening Kitsilano here and 0.88 s to Ottawa. The first version
added 1.35 and 1.36 s, so this one takes 39% and 35% less, short of the half we aimed for. No large cost is left: in a profile of
Kitsilano the costliest function takes 53 of 753 ms. The plans of all 12 maps are unchanged. The work happens in slices
behind the menu, so the menu opens when it did before and the longest block barely changes.

| High, dry, median | Build scenery: without yards | First version of the yards | Now | Street ready: without yards | Now | Longest block | Visits each |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 1.85 s | 3.19 s | 2.67 s | 3.06 s | 4.01 s | 0.20 → 0.21 s | 12 |
| Ottawa | 1.99 s | 3.34 s | 2.86 s | 3.21 s | 4.10 s | 0.18 → 0.18 s | 12 |

## What keeps drivers honest

The simulation doesn't know about any of this, so nothing may hide what it judges a driver on.
[`test_yard_plan.mjs`](../../../scripts/test_yard_plan.mjs) and [`test_yard_plan_east.mjs`](../../../scripts/test_yard_plan_east.mjs)
measure the finished plan of all 12 maps between them, without the planner's own grid, and find nothing:

- on a road, sidewalk, crossing, curb ramp, driveway, garden walk, bridge, park or rail line, or over water
- overlapping a building, porch, step, hedge, shop door, post, trunk or bench
- over 1 m tall, over 0.45 m between the curb and the sidewalk, or over 0.52 m beside a driveway, crosswalk or sign
- planted between the curb and the sidewalk without a bed under it
- in any of about 3 million sight lines from a driver's eye (1.2 m) to a child's chest (0.7 m) on a
  sidewalk that the simulation treats as visible
- of a parking lot that covers something already there, or of its cars outside it or in its entrance
- of a fence running beside another, or standing alone as a stub

**The sight lines are a sample.** A closer look at 44.7 million lines found 4 covered. A review of the first
version found 144 of 19.9 million.

They also unpack the painted ground as it is drawn, with and without multi-draw, and compare it with the plan.

The tests were themselves tested. The plan's rules were broken on purpose in 35 ways, one at a time, and the tests failed on
each. They would miss one finer change: the planner treats a line as blocked once a building covers 12 m of it, and the
tests still pass at 6 m.

[`test_yards.mjs`](../../../scripts/test_yards.mjs) checks the drawing: the size of every shape, the pieces held through a
drive with the setting changed on the way, the same yards within 40 m on every setting, the lot cars, the ground under
everything that is drawn, and every shader edit.
[`test_far_detail.mjs`](../../../scripts/test_far_detail.mjs) checks that Low draws the same plainer distant city with and
without multi-draw. Between them they failed on each of 28 breaks.

**A last look at the pictures found cars parked on grass.** In a window 540 px high or less, such as a phone held sideways, a lot's paving
could appear after its cars. The paving was measured from the middle of a 60 m square, and on High the cars alone ignored the
window's height. From up to 150 points along the roads of each of the 12 maps, 1,039 of 1,338 lots had cars on grass from some point on High in such a
window, most of them far off, and Low left out ground within 40 m of the car. Now none do on either setting, at 540, 900 or 1,440 px.

**Two more reviews found faults in the beds beside the curb.** They had lost their mulch and stone edge, so the plants stood in plain
grass. And about 150 of some 14,700 lay across a driveway, because the planner only knew a driveway from the back of the sidewalk. On
bends some trees stood outside their own bed, a few beds had lost most of their plants, and three lay under the grass of a roundabout.
All of it is fixed, and the plan tests fail when any of these fixes is taken out.

## How it was measured

"Before" has the [lighter Low](../low-detail-2026-12-19/README.md) and no yards: `7a1eaf1a`, the merge of #228. The
pictures and the draws, triangles and memory are from the version with the beds off the driveways. The last fix to the beds came after them. It
dropped 59 and moved about 220 on the 12 maps, none within 140 m of a recorded camera. The times are older: they come from before the
fixes to the ground's distances and the beds, and compare with `772e283f`, the last commit of #228, which draws the same as its merge.

Both versions ran side by side in one Boat sandbox with 16 vCPUs. Chromium drew with software WebGL, so draws,
triangles and the estimated memory carry over to other machines and times do not. A phone will take longer to open a street. The views are
the poses of the [12 December review](../graphics-2026-12-12/cities/README.md), with a fresh page for each map, held at
time zero. The startup visits ran one at a time, alone in the sandbox, with the three versions taking turns. They stopped short of drawing the first
frame, which software WebGL would make slow. This version beat the first one in all 24 rounds.

```sh
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --jobs 4 --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --map halifax --weather snow --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --map ottawa --quality low --size 390x844 --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --only-at --at saskatoon:-149,-285,1.89 --out shots
python scripts/graphics_drive.py --drive crossing --size 864x540 --at 10.5 --out shots
```

## Still open

- **A real graphics card, Safari and a phone.** Frame times were not measured.
- **On Low in a short window, a lot fills at once.** At 844 × 390 an empty paved lot gets its cars about 50 m ahead of the car.
- **People crossing mid-block can walk through a curbside bed.** They cross quiet streets anywhere, and the simulation
  doesn't know about the beds. By geometry, a bed lies across 22 to 42% of the possible places, depending on the map.
- **Back and side lawns.** Only the ground a driver sees from the street is planted. Lawns behind and
  between houses are still plain.
- **Kitsilano, Winnipeg and Edmonton change least.** Long hedges and parked cars already fill their residential views.
- **Lot entrances have no curb cut** where the map has no driveway, because the sidewalk and curb belong to the simulation's street.
- **Nothing is surveyed.** The yards, fences and lots are stylised habits of each city.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
