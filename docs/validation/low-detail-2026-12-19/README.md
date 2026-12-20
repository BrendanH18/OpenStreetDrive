# A lighter distance on Low, 19 December 2026

[How it works](../../render-performance.md#a-lighter-distance-on-low-2026-12-19) ·
[Presets](../../reference/graphics.md#surfaces-and-buildings)

Low and High used to submit the same street. Low now swaps the far end of it for cheaper shapes. At the
dry Kitsilano start it submits half the triangles it did. Nothing within 40 m of the camera
changes, and High and Ultra are as they were.

| Low, triangles per frame | First frame, before → after | Share left | Mean of 8 frames, before → after | Share left |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano, dry | 2,473,035 → 1,234,974 | 49.9% | 2,146,954 → 1,065,324 | 49.6% |
| Kitsilano, snow | 2,892,744 → 1,373,589 | 47.5% | 2,513,601 → 1,192,125 | 47.4% |
| Kitsilano, rain | 2,557,919 → 1,319,858 | 51.6% | 2,231,838 → 1,150,208 | 51.5% |
| Ottawa, dry | 2,638,539 → 1,413,727 | 53.6% | 2,256,738 → 1,188,924 | 52.7% |
| Kitsilano, dry, 390 × 844 | 1,785,695 → 926,045 | 51.9% | 1,474,900 → 768,644 | 52.1% |
| Kitsilano, dry, 844 × 390 | 2,624,395 → 1,227,631 | 46.8% | 2,313,600 → 1,070,230 | 46.3% |
| Kitsilano, dry, no multi-draw | 5,961,511 → 3,472,645 | 58.3% | 4,669,056 → 2,593,573 | 55.5% |

The target was half at the dry Kitsilano start, on the first frame and over complete shadow cycles. Rain,
Ottawa, the upright phone window, browsers without multi-draw and some other streets are above half.

| Low, mean of 8 frames | Draw calls, before → after | Draws the driver may issue | Estimated GPU memory |
| --- | ---: | ---: | ---: |
| Kitsilano, dry | 239.75 → 239.75 | 931 → 877 | 237.0 → 235.6 MB |
| Kitsilano, rain | 263.75 → 263.75 | 981 → 927 | 244.8 → 243.5 MB |
| Kitsilano, snow | 271 → 270 | 1,284 → 1,228.5 | 271.3 → 271.1 MB |
| Ottawa, dry | 258 → 257 | 984 → 861.75 | 301.5 → 301.6 MB |
| Kitsilano, dry, 390 × 844 | 206.75 → 206.75 | 744.25 → 678.5 | 236.1 → 234.8 MB |
| Kitsilano, dry, 844 × 390 | 246.75 → 246.75 | 979.25 → 901.5 | 236.1 → 234.8 MB |
| Kitsilano, dry, no multi-draw | 1,553.25 → 1,543.25 | 1,553.25 → 1,543.25 | 215.7 → 213.4 MB |

On the first frame the calls are also the same or fewer, and the driver's draws fall in every case. (Snow varied by
up to two calls and 80 triangles between loads of the same version, until both had [the same clock](#how-it-was-measured).)

The start has no moving car between 60 and 150 m, so we also stopped behind moving cars at four places in Kitsilano.
Low submitted these shares of its old triangles, with fewer draw calls in all 12 cases:

| Mean of 8 frames | 80 m behind | 62 m behind | 75 m behind | 75 m behind |
| --- | ---: | ---: | ---: | ---: |
| Dry afternoon | 54.5% | 45.1% | 43.4% | 63.2% |
| Rain at night | 54.4% | 44.4% | 42.2% | 64.5% |
| Dry, no multi-draw | 60.4% | 53.0% | 52.2% | 61.1% |

## What went

| First dry frame | Before | After | What Low draws there now |
| --- | ---: | ---: | --- |
| Parked cars | 597,192 | 203,738 | Past 110 to 130 m, where their lamps already stopped: a hull, a greenhouse and flat wheels |
| Street trees | 387,752 | 154,822 | Past 110 to 125 m: half the leaf cards at a larger size, a plainer core and a three-sided trunk |
| Moving traffic | 286,752 | 74,782 | Past 60 to 70 m: the parked cars' middle body and wheels, without chrome trim; lamps, lenses, plates, glows and contact shadows unchanged |
| Buildings, curbs, street furniture | 478,583 | 282,856 | Past 120 to 135 m: no gutters or other parts under 18 cm wide, and no curb faces; a steel balcony keeps the street side of its railing |
| Backdrop past the map | 262,756 | 178,558 | No undersides or hidden faces, plainer crowns, and open sea in larger pieces |
| Mulch rings, leaves, potholes | 72,138 | 504 | Nothing past 85 to 100 m at chase height, farther for a higher camera |
| Street lights | 62,344 | 14,196 | Past 80 to 95 m: a four-sided pole, a plain head, a lens of the same area |
| Everything else | 325,518 | 325,518 | The same: people, cyclists, animals, signals, signs, markings, crossings, roads, walls |

Distances are at the standard view. They grow with a longer lens or a taller window and shrink in a short one,
so a swap covers about as many pixels everywhere: a window 600 pixels tall swaps trees at 73 to 83 m. Each has two limits, so a camera that hovers at one does not flicker. Snowbanks also thin past 80 to 95 m in snow. The far sun
shadow draws every caster's cheapest shape, at the same map size and reach.

No distance comes closer than 40 m, whatever the window, `view.setDetailScale` or the browser. At the smallest detail
scale Low now keeps more near the car than before, because the old distances had no floor. Photo mode on Low draws as it did.

## The pictures

Left is before, right is after. The car is at the start of the drive.

| | Pixels that differ, chase | Pixels that differ, hood |
| --- | ---: | ---: |
| Kitsilano, [dry afternoon](dry-chase.jpg) | 0.32% | 0.30% |
| Kitsilano, [rain at night](wet-night-hood.jpg) | 0.14% | 0.15% |
| Kitsilano, [fog at dawn](fog-chase.jpg) | 0.03% | 0.05% |
| Kitsilano, [snow](snow-chase.jpg) | 0.26% | 0.23% |
| Ottawa, [dry afternoon](ottawa-hood.jpg) | 0.13% | 0.29% |
| 390 × 844, [dry afternoon](phone-dry.jpg) | 0.72% | 0.32% |
| 390 × 844, [rain at night](phone-wet-night.jpg) | 0.44% | 0.22% |
| 390 × 844, fog at dawn | 0.21% | 0.13% |
| 390 × 844, snow | 0.63% | 0.26% |

We looked at every pair. The differences are at the far end of the street: leaf edges, and the shading of cars past 110 m.
No vehicle, sign, lamp or shadow is missing. [Enlarged three times](far-end.jpg), dry, at night and in snow:

![The far end of West 8th before and after, enlarged three times: dry, rain at night and snow](far-end.jpg)

**Moving up the street.** Twelve stills 5 m apart, 960 × 600 pixels, differ from the old ones by 0.55 to 1.03% of their pixels. From
one still to the next that share moves by at most 0.26 points. Some far crowns have larger, sparser leaf clumps, and the rear of a
parked car past 110 m shows more of its body color than before, because its dark trim there is gone.

**Trees pop at 110 to 125 m.** A crown changes its outline in one frame there, which shows most against a plain sky. In the
worst view found, Ottawa in snow, 5,295 of 1,296,000 pixels changed across that band, against 616 before.

**Behind moving cars.** [Enlarged five times](cars-ahead.jpg), 75 and 80 m behind a moving car, by day and on a wet night: the
car keeps its plate, lamps and contact shadow. An earlier build of this change dropped the plate, the unlit fog and reverse
lenses and the contact shadow past 60 to 70 m. These stills showed it, and the check below now guards it.

**High and Ultra are the same.** We compared 16 stills at 640 × 400 pixel by pixel: High in dry, rainy, foggy and snowy
weather, in Ottawa and without multi-draw, and Ultra dry and in Ottawa on a rainy night, each from the chase and hood cameras. Twelve
more were taken 75 and 80 m behind moving cars: High dry, on a rainy night, in snow and without multi-draw, and Ultra dry and on a
rainy night. None of the 28 had a different pixel, and the triangles, calls and driver's draws were equal.

## Switching quality in a drive

At the start on a dry afternoon, going from High to Low gives the picture of a fresh Low, pixel for pixel. Going from
Low to High gives the picture the old version gave after the same switch, pixel for pixel. Both versions then differ slightly from a
fresh High, so that difference is not new. After the switch to High the new version submits slightly more triangles than the old one,
because some objects just outside the view keep the wider bounds they had on Low: 0.05% more at the start
(2,107,841 against 2,106,721) and up to 1.1% on other streets. On one of those, 282 pixels also differed.

Photo mode on Low matches the old version from the third still. The first two differ by up to 80 of 256,000 pixels
while the far shadow map catches up.

## How it was measured

Headless Chromium 159 with SwiftShader on Boat, 1440 × 900 unless stated, seed 1, afternoon, the car
where the drive starts. "Before" is `49d45184`, served beside this version from the same machine. The first
frame is the first animation callback on a fresh page, which fills all three shadow maps. The mean
covers the eight frames after a warm-up, two full cycles of the far shadow map. Counts include the main view,
shadows, headlamps, reflections and post-processing. They are counts and not times. GPU memory is the
profiler's estimate.

To repeat the stills that follow moving cars, give both versions the same clock: call the page's first animation callback
with a fixed time before `window.__jev.advance(3)`. `advance` continues from the time the page loaded, and rounding
there can add or drop one simulation step. That moves the rain and the cars, even between two loads of one version.

Two checks run under `node --experimental-default-type=module`, with and without multi-draw where it matters:

- `scripts/test_far_detail.mjs`: the table, the 40 m floor, the lens, live switching, photo mode, and that a far moving
  car loses only its chrome trim.
- `scripts/test_far_detail_draws.mjs`: each cheaper shape against its own, the far shadow's draw lists, and that the view
  tells the scenery and the fleet which preset is on.

## Still open

- **No frame times.** Software rendering cannot show what this saves a phone. Time one minute of Low before
  and after on the same phone with [Drive timing](../../render-performance.md#timing-on-the-device).
- **Not every place is at half.** Rain, Ottawa and the upright phone window are 1 to 4 points over it at the start, the
  lightest of the four streets above keeps 63 to 65%, and the most found on any street was 72%. The largest parts left in the dry first frame are building, curb and
  furniture detail (282,856), parked cars (203,738), the backdrop (178,558) and street trees (154,822).
- **Without multi-draw, Low keeps 56 to 58% at the start** and 61 to 84% on other streets. That path groups trees and
  wheels in cells, and a cell near the camera keeps its detail whole.
- **The first use of Low builds the plainer shapes**, which took about 85 ms more on a server's processor.
- **Memory barely moved.** The cheaper shapes join the detailed ones in memory.
