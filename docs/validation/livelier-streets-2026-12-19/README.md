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

Every recorded view now draws with fewer calls and fewer triangles than before. The yards add about two
draws and a shadow pass, and drawing the distant city in three batches instead of one instanced mesh per
square saves more than that. Most of the extra memory is the table of piece positions and the plants' texture.

High quality, dry, with all three shadow maps redrawn:

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 193 → 176 | −7.5% | 167 → 153 | −29.1% | 340 → 354 MiB (+4.1%) |
| Mount Pleasant | 218 → 195 | −8.9% | 223 → 203 | −10.3% | 323 → 331 MiB (+2.7%) |
| Victoria | 316 → 283 | −9.7% | 180 → 163 | −9.7% | 318 → 325 MiB (+2.4%) |
| Toronto | 351 → 318 | −8.9% | 195 → 176 | −16.2% | 315 → 324 MiB (+2.8%) |
| Montréal | 436 → 410 | −5.0% | 258 → 239 | −7.3% | 328 → 339 MiB (+3.4%) |
| Calgary | 452 → 427 | −5.2% | 224 → 204 | −8.4% | 332 → 342 MiB (+2.9%) |
| Ottawa | 273 → 255 | −4.7% | 386 → 353 | −6.0% | 406 → 420 MiB (+3.4%) |
| Québec City | 275 → 248 | −4.7% | 316 → 301 | −4.4% | 325 → 335 MiB (+3.1%) |
| Halifax | 201 → 187 | −9.3% | 330 → 308 | −2.7% | 324 → 332 MiB (+2.6%) |
| Winnipeg | 226 → 201 | −10.1% | 205 → 189 | −6.9% | 323 → 330 MiB (+2.4%) |
| Edmonton | 538 → 505 | −6.0% | 200 → 180 | −26.0% | 316 → 326 MiB (+3.3%) |
| Saskatoon | 183 → 167 | −5.2% | 425 → 397 | −4.8% | 333 → 344 MiB (+3.3%) |

The same cameras in other conditions, as the smallest and largest change over six views:

| Halifax, Calgary and Ottawa, both views | Draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: |
| Night | −29 to −14 | −9.0% to −2.5% | +2.6% to +3.4% |
| Rain | −66 to −32 | −12.8% to −4.1% | +2.5% to +3.4% |
| Snow | −32 to −16 | −9.6% to −2.2% | +2.4% to +3.1% |
| Low quality | −33 to −14 | −10.7% to −3.2% | +3.9% to +4.7% |
| Without multi-draw | +13 to +18 | +0.3% to +1.0% | +1.2% to +1.8% |

Without multi-draw each square of yards is its own draw, so that path gains more than the 10 draws this
work aimed for. It stays under 3% of that path's total. Its lots have no cars.

| Kitsilano's start, first frame | Draws | Triangles |
| --- | ---: | ---: |
| High, dry | 299 → 275 | 2,473,403 → 2,437,639 (−1.4%) |
| Low, dry | 283 → 259 | 2,472,927 → 2,406,022 (−2.7%) |
| High, rain | 447 → 395 | 3,283,569 → 3,169,405 (−3.5%) |
| High, snow | 330 → 306 | 2,892,572 → 2,856,802 (−1.2%) |

**Opening a street.** Planning and building the yards takes 0.8 to 1.3 s here. It happens in slices
behind the menu, so the menu opens when it did before and the longest block barely changes.

| High, dry, median | Build scenery | Street ready | Longest block | Visits each |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano | 1.61 → 2.44 s | 2.70 → 3.49 s | 0.17 → 0.16 s | 5 |
| Montréal | 1.25 → 2.06 s | 2.34 → 3.34 s | 0.15 → 0.18 s | 3 |
| Saskatoon | 1.53 → 2.55 s | 2.62 → 3.70 s | 0.16 → 0.17 s | 3 |
| Ottawa | 1.86 → 3.17 s | 3.12 → 4.43 s | 0.17 → 0.17 s | 5 |

## What keeps drivers honest

The simulation doesn't know about any of this, so nothing may hide what it judges a driver on.
[`test_yard_plan.mjs`](../../../scripts/test_yard_plan.mjs) measures the finished plan of all 12 maps
without the planner's own grid, and finds nothing:

- on a road, sidewalk, crossing, curb ramp, driveway, garden walk, building, post or trunk
- over 1 m tall, over 0.45 m between the curb and the sidewalk, or over 0.52 m beside a driveway or sign
- in any of about 670,000 sight lines from a driver's eye (1.2 m) to a child's chest (0.7 m) on a
  sidewalk that the simulation treats as visible
- of a parking lot or its cars outside the lot or on the sidewalk

It also builds a plan twice and compares them. [`test_yards.mjs`](../../../scripts/test_yards.mjs) checks the drawing: the size of every shape,
both renderer paths, detail by distance and on Low, and that the batched distant city stands where the instanced one did.

## How it was measured

Both versions ran side by side in one Boat sandbox with 16 vCPUs. Chromium drew with software WebGL, so draws,
triangles and the estimated memory carry over to other machines and times do not. The views are
the poses of the [12 December review](../graphics-2026-12-12/cities/README.md), each on a fresh page held at
time zero. The startup visits ran one at a time and alternated between the versions.

```sh
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --jobs 4 --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --map halifax --weather snow --out shots
python scripts/street_views.py --url after=http://127.0.0.1:8322 --only-at --at kitsilano:-806,4,2.2 --out shots
python scripts/graphics_drive.py --drive crossing --size 864x540 --at 10.5 --out shots
```

## Still open

- **A real graphics card, Safari and a phone.** Frame times were not measured.
- **Back and side lawns.** Only the ground a driver sees from the street is planted. Lawns behind and
  between houses are still plain.
- **Kitsilano, Winnipeg and Edmonton change least.** Long hedges and parked cars already fill their residential views.
- **Lot entrances have no curb cut** where the map has no driveway, because the sidewalk and curb belong to the simulation's street.
- **Nothing is surveyed.** The yards, fences and lots are stylised habits of each city.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
