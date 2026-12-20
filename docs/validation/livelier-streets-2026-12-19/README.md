# Livelier streets, 19 December 2026

Gardens, fences, low walls and parking lots now fill the blank lawns between the sidewalk and the
buildings, in a different mix for each city. [How it works](../../reference/graphics.md#yards-and-parking-lots) ·
[The earlier street review](../graphics-2026-12-12/cities/README.md)

## Before and after

Each picture shows the two recorded views of a map from the same cameras, with the earlier version
(`49d45184`) on the left.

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

## What it costs

With multi-draw, every recorded view now draws with fewer calls and fewer triangles than before, but not
because the yards are free. This work also draws the distant city in three batches instead of one instanced mesh per square,
and that saves more than the yards add. Measured by taking them out of the same view, the yards
themselves cost 0 to 9 draws, 0 to 2.7% of the triangles and 4.0 to 7.2 MiB (1.3 to 1.8%) on High.

High quality, dry, with all three shadow maps redrawn:

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 193 → 176 | −7.5% | 167 → 153 | −29.1% | 340 → 346 MiB (+1.9%) |
| Mount Pleasant | 218 → 195 | −8.9% | 223 → 203 | −10.3% | 323 → 327 MiB (+1.2%) |
| Victoria | 316 → 283 | −9.7% | 180 → 163 | −9.8% | 318 → 322 MiB (+1.3%) |
| Toronto | 351 → 318 | −8.9% | 195 → 176 | −16.1% | 315 → 319 MiB (+1.4%) |
| Montréal | 436 → 410 | −5.0% | 258 → 239 | −7.3% | 328 → 334 MiB (+2.0%) |
| Calgary | 452 → 427 | −5.3% | 224 → 204 | −8.5% | 332 → 337 MiB (+1.4%) |
| Ottawa | 273 → 255 | −4.7% | 386 → 353 | −6.0% | 406 → 413 MiB (+1.8%) |
| Québec City | 275 → 248 | −4.8% | 316 → 301 | −4.4% | 325 → 330 MiB (+1.5%) |
| Halifax | 201 → 187 | −9.5% | 330 → 308 | −2.7% | 324 → 329 MiB (+1.5%) |
| Winnipeg | 226 → 201 | −10.4% | 205 → 189 | −7.6% | 323 → 327 MiB (+1.4%) |
| Edmonton | 538 → 505 | −6.1% | 200 → 180 | −26.0% | 316 → 321 MiB (+1.6%) |
| Saskatoon | 183 → 167 | −5.4% | 425 → 397 | −4.8% | 333 → 339 MiB (+1.7%) |

Low quality, dry:

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 177 → 160 | −8.2% | 151 → 137 | −29.2% | 229.5 → 235.5 MiB (+2.7%) |
| Mount Pleasant | 202 → 179 | −10.2% | 207 → 187 | −11.0% | 212.5 → 216.3 MiB (+1.8%) |
| Victoria | 300 → 267 | −10.6% | 164 → 141 | −10.0% | 207.2 → 211.3 MiB (+2.0%) |
| Toronto | 335 → 302 | −10.4% | 179 → 160 | −16.7% | 204.4 → 208.7 MiB (+2.1%) |
| Montréal | 420 → 394 | −5.2% | 242 → 223 | −7.6% | 217.4 → 223.8 MiB (+3.0%) |
| Calgary | 436 → 411 | −5.8% | 208 → 188 | −9.3% | 222.2 → 226.7 MiB (+2.0%) |
| Ottawa | 257 → 239 | −5.4% | 370 → 337 | −6.4% | 295.4 → 302.6 MiB (+2.5%) |
| Québec City | 259 → 232 | −5.0% | 300 → 285 | −4.9% | 214.6 → 219.4 MiB (+2.3%) |
| Halifax | 185 → 171 | −10.7% | 314 → 292 | −3.2% | 213.7 → 218.3 MiB (+2.1%) |
| Winnipeg | 210 → 185 | −12.5% | 189 → 173 | −8.0% | 212.3 → 216.6 MiB (+2.0%) |
| Edmonton | 522 → 489 | −6.4% | 184 → 164 | −26.9% | 205.4 → 210.5 MiB (+2.5%) |
| Saskatoon | 167 → 151 | −6.1% | 409 → 381 | −4.8% | 222.6 → 228.0 MiB (+2.4%) |

The same cameras in other conditions, as the smallest and largest change over six views:

| Halifax, Calgary and Ottawa, both views | Draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: |
| Night | −29 to −14 | −9.1% to −2.5% | +1.4% to +1.8% |
| Rain | −66 to −32 | −12.9% to −4.2% | +1.4% to +1.8% |
| Snow | −32 to −16 | −9.8% to −2.2% | +1.3% to +1.7% |
| Without multi-draw | +12 to +18 | +0.3% to +1.0% | +1.2% to +1.8% |

Without multi-draw each square of yards is its own draw, so that path gains more than the 10 draws this
work aimed for. It stays under 3% of that path's total. Its lots have no cars.

| Kitsilano's start, first frame | Draws | Triangles |
| --- | ---: | ---: |
| High, dry | 299 → 275 | 2,473,403 → 2,435,805 (−1.5%) |
| Low, dry | 283 → 259 | 2,472,927 → 2,404,294 (−2.8%) |
| High, rain | 447 → 395 | 3,283,569 → 3,167,571 (−3.5%) |
| High, snow | 330 → 306 | 2,892,572 → 2,854,953 (−1.3%) |

**Changing the setting during a drive.** Low after High holds the same memory as Low from the start, within
0.3 MiB (235.8 and 235.5 MiB on Kitsilano, 224.0 and 223.8 MiB in Montréal), and draws the same picture. Only the
yards near the car hold memory for their pieces, on every setting, and Low reaches less far.

**Opening a street.** Planning and building the yards takes 1.3 to 2.1 seconds here and makes the scenery step
53 to 72% longer. It happens in slices behind the menu, so the menu opens when it did before and the longest
block barely changes.

| High, dry, median | Build scenery | Street ready | Longest block | Visits each |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano | 2.55 → 4.38 s | 4.48 → 6.33 s | 0.26 → 0.28 s | 5 |
| Montréal | 2.38 → 3.63 s | 4.55 → 5.68 s | 0.30 → 0.28 s | 3 |
| Saskatoon | 2.69 → 4.13 s | 4.70 → 6.14 s | 0.27 → 0.29 s | 3 |
| Ottawa | 3.01 → 5.12 s | 5.20 → 7.36 s | 0.31 → 0.29 s | 5 |

## What keeps drivers honest

The simulation doesn't know about any of this, so nothing may hide what it judges a driver on.
[`test_yard_plan.mjs`](../../../scripts/test_yard_plan.mjs) measures the finished plan of all 12 maps
without the planner's own grid, and finds nothing:

- on a road, sidewalk, crossing, curb ramp, driveway, garden walk, bridge, park or rail line, or over water
- overlapping a building, porch, step, hedge, shop door, post, trunk or bench
- over 1 m tall, over 0.45 m between the curb and the sidewalk, or over 0.52 m beside a driveway, crosswalk or sign
- in any of about 3 million sight lines from a driver's eye (1.2 m) to a child's chest (0.7 m) on a
  sidewalk that the simulation treats as visible
- of a parking lot that covers something already there, or of its cars outside it or in its entrance
- of a fence running beside another, or standing alone as a stub

**The sight lines are a sample.** A closer look at 44.7 million lines found 4 covered. A review of the first
version found 144 of 19.9 million.

The test was itself tested: 26 rules were broken on purpose, one at a time, and it failed on each.
[`test_yards.mjs`](../../../scripts/test_yards.mjs) checks the drawing: the size of every shape, the painted ground of all 12 maps on both renderer
paths, the pieces held through a drive with the setting changed on the way, every shader edit, and that the
batched distant city stands where the instanced one did. It failed on each of 15 breaks.

## How it was measured

Both versions ran side by side in one Boat sandbox with 16 vCPUs. Chromium drew with software WebGL, so draws,
triangles and the estimated memory carry over to other machines and times do not. The views are
the poses of the [12 December review](../graphics-2026-12-12/cities/README.md), each on a fresh page held at
time zero. The startup visits ran one at a time and alternated between the versions.

```sh
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --jobs 4 --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --map halifax --weather snow --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --only-at --at saskatoon:-149,-285,1.89 --out shots
python scripts/graphics_drive.py --drive crossing --size 864x540 --at 10.5 --out shots
```

## Still open

- **A real graphics card, Safari and a phone.** Frame times were not measured.
- **People crossing mid-block can walk through a curbside bed.** They cross quiet streets anywhere, and the simulation
  doesn't know about the beds. By geometry, a bed lies across 22 to 42% of the possible places, depending on the map.
- **Back and side lawns.** Only the ground a driver sees from the street is planted. Lawns behind and
  between houses are still plain.
- **Kitsilano, Winnipeg and Edmonton change least.** Long hedges and parked cars already fill their residential views.
- **Lot entrances have no curb cut** where the map has no driveway, because the sidewalk and curb belong to the simulation's street.
- **Nothing is surveyed.** The yards, fences and lots are stylised habits of each city.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
