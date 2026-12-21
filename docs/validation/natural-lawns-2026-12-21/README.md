# Natural lawns, 21 December 2026

The ground, the traffic islands and the park lawns now share one grass, worked out from where each point lies
on the map instead of from a picture repeated every 14 m. [How it works](../../reference/graphics.md#lawns-and-sidewalks) ·
[The earlier street review](../graphics-2026-12-12/cities/README.md)

## Before and after

Each picture shows the two recorded views of a map from the same cameras, with the version before on the left.

**Kitsilano.** The boulevards on West 13th Avenue are a deeper, less even green, darker by the curb and the hedges, with a dry stretch beside the walk.

![West 13th Avenue and West Broadway, before and after](kitsilano.jpg)

**Halifax.** Deeper green by the curbs on Maynard Street, and lighter and darker stretches along the boulevards by Lower Water Street.

![Maynard Street and Lower Water Street, before and after](halifax.jpg)

**Calgary.** The boulevards change from house to house on 5A Street, and the park on 11 Avenue is a duller green in drifts.

![5A Street SW and 11 Avenue SW, before and after](calgary.jpg)

**Ottawa.** Patches along Bay Street, and the mulch ring under the tree now sits in the lawn without a ring of the old grass around it.

![Bay Street and Slater Street, before and after](ottawa.jpg)

**Montréal.** Deeper, patchier boulevards on Avenue Henri-Julien. Boulevard Saint-Laurent has little lawn and barely changes.

![Avenue Henri-Julien and Boulevard Saint-Laurent, before and after](montreal.jpg)

**Winnipeg.** The boulevards on Harriet Street are darker by the curb and lighter in patches. Main Street has little lawn.

![Harriet Street and Main Street, before and after](winnipeg.jpg)

### Close up

The ground beside the car in Kitsilano, Halifax, Calgary and Ottawa. The old grass was one even green to the curb. Now it is deeper by the curb, has dry blades by the walk in Kitsilano, and in Ottawa the lawn runs up to the bark of the tree's mulch ring.

![The boulevards beside the car on four streets, before and after](close.jpg)

### The hood camera

Kitsilano, Calgary, Halifax and Ottawa from the driver's seat. The blades show within a few metres of the car, and the far lawn stays calm.

![Four streets from the hood camera, before and after](hood.jpg)

### Night, rain, fog and snow

Halifax's Maynard Street, Calgary's 5A Street and Ottawa's Bay Street, in that order. The night lights still light the grass, rain darkens it a little, and fog and snow cover it as before.

![Three streets at night, before and after](night.jpg)

![Three streets in rain, before and after](rain.jpg)

![Three streets in fog, before and after](fog.jpg)

![Three streets in snow, before and after](snow.jpg)

### Low, and a phone

Low has no blade tilt and reads three textures for each pixel of lawn, as the old ground did. Kitsilano, Halifax, Calgary
and Ottawa on Low:

![Four streets on Low, before and after](low.jpg)

The same four at 390 × 844. A phone starts on Low.

![Four streets on Low in a phone-sized window, before and after](phone-low.jpg)

### The crossing on West 8th

The chase and hood cameras at 10.5 seconds, dry and on a wet night. The walker and the crossing sign stay clear.

![The West 8th crossing from both cameras, dry and on a wet night, before and after](west8.jpg)

## What it costs

**No draws and no triangles.** Every one of the 24 recorded views draws the same number of calls and triangles as
before, on High and on Low, and so do the views in rain, fog, snow and at night, from the hood camera and in a
phone-sized window. Low still draws 44 to 78% of High's triangles in the 24 views.

High quality, dry, with all three shadow maps redrawn:

| Map | Street: draws | Triangles | Second view: draws | Triangles | Estimated GPU memory | Added |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 176 | 1,353,531 | 153 | 554,476 | 345.3 → 346.3 MiB (+1.0) | 2.0 MiB |
| Mount Pleasant | 195 | 1,384,042 | 203 | 1,033,855 | 326.0 → 327.1 MiB (+1.0) | 2.0 MiB |
| Victoria | 283 | 1,687,767 | 158 | 850,709 | 320.9 → 323.5 MiB (+2.6) | 3.6 MiB |
| Toronto | 318 | 1,821,485 | 176 | 831,176 | 318.5 → 319.7 MiB (+1.2) | 2.2 MiB |
| Montréal | 410 | 2,137,874 | 239 | 1,354,103 | 333.5 → 334.6 MiB (+1.1) | 2.1 MiB |
| Calgary | 427 | 2,267,818 | 204 | 1,431,145 | 336.2 → 338.5 MiB (+2.3) | 3.3 MiB |
| Ottawa | 255 | 1,599,755 | 353 | 2,671,496 | 411.7 → 413.2 MiB (+1.5) | 2.5 MiB |
| Québec City | 248 | 2,283,782 | 301 | 1,872,978 | 328.5 → 329.3 MiB (+0.8) | 1.8 MiB |
| Halifax | 187 | 804,852 | 308 | 2,009,885 | 327.8 → 330.4 MiB (+2.6) | 3.6 MiB |
| Winnipeg | 201 | 1,224,169 | 189 | 1,399,644 | 326.0 → 327.2 MiB (+1.1) | 2.1 MiB |
| Edmonton | 505 | 3,038,366 | 180 | 516,369 | 320.1 → 322.3 MiB (+2.2) | 3.2 MiB |
| Saskatoon | 167 | 1,538,564 | 398 | 1,753,903 | 337.5 → 339.1 MiB (+1.6) | 2.6 MiB |

Low quality, dry:

| Map | Street: draws | Triangles | Second view: draws | Triangles | Estimated GPU memory | Added |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 160 | 746,629 | 136 | 323,148 | 238.1 → 239.1 MiB (+1.0) | 2.0 MiB |
| Mount Pleasant | 179 | 787,604 | 186 | 638,459 | 218.6 → 219.7 MiB (+1.0) | 2.0 MiB |
| Victoria | 267 | 1,099,387 | 141 | 659,929 | 213.4 → 216.0 MiB (+2.6) | 3.6 MiB |
| Toronto | 302 | 954,769 | 159 | 516,841 | 210.9 → 212.1 MiB (+1.2) | 2.2 MiB |
| Montréal | 393 | 1,257,395 | 223 | 906,778 | 225.9 → 227.0 MiB (+1.1) | 2.1 MiB |
| Calgary | 411 | 1,203,558 | 188 | 808,806 | 229.5 → 231.8 MiB (+2.3) | 3.3 MiB |
| Ottawa | 239 | 944,463 | 337 | 1,404,568 | 306.7 → 308.2 MiB (+1.5) | 2.5 MiB |
| Québec City | 231 | 1,171,239 | 285 | 1,015,396 | 220.8 → 221.7 MiB (+0.8) | 1.8 MiB |
| Halifax | 170 | 530,860 | 291 | 1,238,076 | 220.2 → 222.8 MiB (+2.6) | 3.6 MiB |
| Winnipeg | 185 | 704,027 | 170 | 817,702 | 218.7 → 219.8 MiB (+1.1) | 2.1 MiB |
| Edmonton | 489 | 1,345,433 | 164 | 353,603 | 212.4 → 214.5 MiB (+2.2) | 3.2 MiB |
| Saskatoon | 151 | 810,891 | 382 | 964,794 | 230.1 → 231.6 MiB (+1.6) | 2.6 MiB |

**What the memory is.** Two textures are new: each map's field (1.8 to 2.6 MiB with its mip chain) and the blades
(1.3 MiB). The old ground's grass picture goes unless a park's garden bed still uses it for its leaves, which it does
in Calgary, Edmonton, Halifax and Victoria. "Added" is what the graphics card holds that it did not before: 1.8 to 3.6 MiB, on Low as on
High, within the budget of 8 MiB on High and 4 MiB on Low. The estimate rises less than that for two reasons, and
both are in its counting, not in the card. It counted the old ground's copy of the grass picture as a second
texture, though the copy shares the picture's upload, and it now sees the noise texture (0.3 MiB) the streets and
walks always read, because the lawn lists it among its uniforms. The estimate of each view rises by the field, plus
the noise, minus the copy, minus the grass picture where it went.

**The first frame.** Kitsilano's start (`?stats=1&drive=manual&seed=1&traffic=40`, afternoon), the very first
animation frame of a fresh load, which redraws all three shadow maps. It draws what it drew on every preset and in
every weather:

| Case | Draws | Triangles | Estimated GPU memory |
| --- | ---: | ---: | ---: |
| High, dry | 276 | 2,437,845 | 421.4 → 422.4 MiB (+1.0) |
| High, rain | 397 | 3,169,647 | 429.3 → 430.4 MiB (+1.1) |
| High, snow | 309 | 2,857,073 | 455.8 → 456.9 MiB (+1.1) |
| Low, dry | 260 | 1,204,517 | 242.2 → 243.2 MiB (+1.0) |
| Low, rain | 284 | 1,289,401 | 250.1 → 251.1 MiB (+1.0) |
| Low, snow | 293 | 1,343,128 | 277.6 → 278.6 MiB (+1.0) |
| Low, dry, 390 × 844 | 236 | 861,369 | 241.2 → 242.3 MiB (+1.1) |

Dry and rain gave the same counts on every load. The snowy start varies from load to load, on either tree: over four
loads of each, High drew 306 to 309 calls before and 309 every time after, and Low 291 to 293 before and 290 to 293
after. What comes and goes is one shadow draw of 80 triangles and two main draws of 108 triangles between them, and
the table gives the last two loads, where both trees drew exactly alike.

**The shader.** Low reads three textures for each pixel of lawn, as the old ground did: the field, the noise and the
blades. High and Ultra read five, with a second blade sample and a larger noise, and tilt the normal near the car.
The sidewalk reads what it read before. No figure here says what the extra arithmetic costs a phone's frame.

**Opening a street.** The field is baked once per map while the streets are built, a street or a few buildings at a
time, in 526 steps in Kitsilano. In Node on Boat it takes 0.25 to 0.57 s on the 12 maps, and its longest step took
12 ms. The page builds the street in slices behind the menu, so the bake adds to the time until the street is ready,
not to the longest block. We did not time a full visit in a browser.

**No new shimmer.** From the hood camera in Kitsilano, Calgary and Halifax we took two frames 0.3 m apart, and two
turned half a degree, and measured how much the lawn pixels change between them and how much fine detail they hold.
In the distant rows (about 30 to 200 m) the new lawn changes as much as the old, and holds as much detail:

| Distant lawn, change between frames (0 to 255) | Moved 0.3 m: before → after | Turned 0.5°: before → after | Fine detail: before → after |
| --- | ---: | ---: | ---: |
| Kitsilano, High | 5.82 → 5.68 | 7.06 → 6.94 | 10.6 → 10.2 |
| Calgary, High | 9.80 → 10.10 | 14.02 → 14.15 | 21.0 → 19.6 |
| Kitsilano, Low | 5.95 → 5.95 | 7.99 → 7.80 | 14.2 → 13.6 |
| Calgary, Low | 8.62 → 8.85 | 12.07 → 12.05 | 20.3 → 19.0 |

Near the car the lawn changes more than it did, because the blades now show there: in Halifax's nearest rows, 4.2 to
5.3 when moved and 2.4 to 3.1 when turned on High. The blades' tilt fades out by 40 m, and the blades, the field and the
noise are mipmapped, so the far lawn takes their averages.

## After the merge: lot entrances and the field past the map

Two fixes from the review of the merged branch, with the side and back yards in. "Before" here is the merged
branch (`7c02ddb4`), "after" this version, both Kitsilano on High.

**Lot entrances.** Where a parking lot's entrance crosses the grass between the curb and the sidewalk, the
field now counts it as walk, as it does the crossings and driveways, so the worn edge runs round it instead of
stopping. The apron covers the grass it crosses, so what changes on screen is a strip about half a metre wide
at each end of an apron, and only where that lawn wears: from the hood camera, the before and after views differ
in a few dozen pixels.

![A lot entrance from the hood camera, before and after](entrance.jpg)

The field there as the shader reads it, before and after (48 by 30 m): asphalt dark, walks and aprons pale, the
band where grass may wear tan, and the lawn tinted by its lot. The entrance is the bulge in the walk on the right
of the street.

![The field at the same lot entrance, before and after](entrance-field.jpg)

**Past the map's edge.** The field used to stop at the map's extent, and streets run on 144 to 1,651 m past it,
so their curbs, walks and the lots beside them ended on a straight line there. The field now follows the
streets out to 150 m past the extent and fades to plain lawn over its last 30 m, so no line shows where it ends.
From above, the old edge ran down the middle of each half of the picture below: a dry patch was cut straight
by it.

![Above the old west edge of the map, before and after](edge.jpg)

The field across the old west edge (160 by 100 m, the edge at the middle of each half): before, everything
west of it was plain lawn.

![The field across the old west edge, before and after](edge-field.jpg)

The field holds the same number of texels as the largest one did, at most 700 × 700, so every map's field
now takes 2.51 MiB with its mip chain, 1.83 to 2.58 MiB before. The texels are a little larger, 2.13 to
2.68 m. Each map holds 2.5 MiB more than before the lawns, or 3.8 MiB on the four maps whose garden beds keep the
old grass picture, within the 4 MiB Low may add. The four views above draw the same calls and triangles as
before, and their estimated memory rises 0.5 MiB. Each map's estimate gains its field's difference
over the tables above, so it now rises about 1.5 MiB over the old ground, or 2.8 to 2.9 MiB on the four maps with
garden beds, where those tables show 0.8 to 2.6 MiB. The bake is as fast as before, with shorter steps: the
junctions and buildings now yield by the work done.

| Map | Field | Texel | Bake | Longest step |
| --- | ---: | ---: | ---: | ---: |
| Kitsilano | 2.02 → 2.51 MiB | 2.02 → 2.24 m | 171 → 147 ms | 7.4 → 6.5 ms |
| Mount Pleasant | 2.04 → 2.51 MiB | 2.00 → 2.23 m | 149 → 131 ms | 5.2 → 6.3 ms |
| Victoria | 2.31 → 2.51 MiB | 2.00 → 2.32 m | 142 → 120 ms | 7.2 → 6.2 ms |
| Toronto | 2.23 → 2.51 MiB | 2.01 → 2.33 m | 273 → 226 ms | 28.1 → 9.0 ms |
| Montréal | 2.12 → 2.51 MiB | 2.00 → 2.19 m | 218 → 191 ms | 6.7 → 5.4 ms |
| Calgary | 1.92 → 2.51 MiB | 2.33 → 2.45 m | 139 → 142 ms | 7.8 → 12.0 ms |
| Ottawa | 2.50 → 2.51 MiB | 2.28 → 2.68 m | 319 → 251 ms | 11.0 → 9.1 ms |
| Québec City | 1.83 → 2.51 MiB | 2.00 → 2.13 m | 135 → 132 ms | 9.9 → 5.7 ms |
| Halifax | 2.23 → 2.51 MiB | 2.20 → 2.50 m | 152 → 128 ms | 12.9 → 9.2 ms |
| Winnipeg | 2.13 → 2.51 MiB | 2.00 → 2.25 m | 181 → 163 ms | 23.7 → 13.0 ms |
| Edmonton | 1.85 → 2.51 MiB | 2.21 → 2.30 m | 134 → 126 ms | 6.3 → 5.4 ms |
| Saskatoon | 2.58 → 2.51 MiB | 2.15 → 2.61 m | 132 → 100 ms | 16.2 → 9.6 ms |

(In Node on Boat, baked as the streets bake it, each figure the best of three. The cost tables above were
measured before these fixes.)

## Off the path to the first frame

With all five workstreams together the street opened later than on `main`, and the lawn field's bake, which ran
inside the road build, was the largest single part of that. The page now only works out the shapes the field is
drawn from (under 4 ms in Node, no step much over 1 ms) and hands them to a worker as typed arrays. The worker draws
the field while the rest of the street is built. The street no longer waits for it. The worker's field is the
same, byte for byte, as the old bake's on all 12 maps, and it takes 50 to 110 ms in Node, less than half the old
bake, because it reads flat arrays.

Kitsilano and Ottawa, High, dry, 40 traffic cars, Chromium 151 with software WebGL: `main` (`ab6baade`), the
integration tree (`10930cd3`) and this version on three servers in one Boat sandbox, a fresh browser for each
visit and the three taking turns in every order, 14 turns a map. "Paired" is the median of the differences
within each turn.

| | Build scenery | Street ready |
| --- | ---: | ---: |
| Kitsilano: `main`, integration, this | 2.37, 2.68, 2.58 s | 4.61, 4.88, 4.70 s |
| Kitsilano: this − integration, paired | **−0.13 s** (faster in 10 of 14) | **−0.07 s** (faster in 8 of 14) |
| Kitsilano: this − `main`, paired | +0.20 s (slower in 13 of 14) | +0.17 s (slower in 11 of 14) |
| Ottawa: `main`, integration, this | 2.93, 3.38, 3.09 s | 5.31, 5.61, 5.52 s |
| Ottawa: this − integration, paired | **−0.22 s** (faster in 13 of 14) | **−0.14 s** (faster in 10 of 14) |
| Ottawa: this − `main`, paired | +0.15 s (slower in 13 of 14) | +0.23 s (slower in 11 of 14) |

The integration tree measured +0.30 and +0.37 s against `main` in building the scenery here, as on the
[overhaul's page](../graphics-overhaul-2026-12-21/README.md#opening-a-street), so the runs agree. Taking the
bake off the path wins back 0.13 s of that on Kitsilano and 0.22 s on Ottawa. The street still opens later than
on `main`, by what the other workstreams add before it is ready. The worker answered in all 28 visits, 0.29 to
0.55 s after it started and 1.05 to 1.61 s before the street was ready, so on these visits the first frame
already had the whole field and nothing changed on screen. The longest task before the street was ready stayed
about 1.0 s on both maps (0.99 → 1.00 s on Kitsilano, 0.96 → 1.01 s on Ottawa): it is the graphics setup. The
worker loads with the page's own Content Security Policy, from the joined script and with `?modules=1`.

**A field that comes late fades in.** A slower machine could show the street before the worker answers. The
lawns then show plain grass, and the field fades in over a second: its distances go from far to their own, and
each lot's looks from the plain lawn's to its own. The top row below is a visit as it goes, the field already in:
two frames 0.4 s apart. The bottom row holds the worker's answer back and draws the frames the fade passes through,
from the placeholder to 1 s after it comes. Over the lawn pixels (7% of the frame), the frames differ from the one
before by 0.6, 0.9, 2.1 and 2.9 levels of 255 on average, where the whole change at once would be 4.5, and the
same frame drawn twice differs by 0.5. A frame at 60 Hz moves the fade by at most 2.5% of the whole change.

![A visit as it goes, and a late field fading in](startup-fade.jpg)

## What keeps drivers honest

The simulation doesn't know about any of this, so it changes colour and light only. Nothing grows, so nothing new can
hide a road user, a signal or a sign.

- The field comes from the map's geometry and from hashes of building indices. `scripts/test_lawn.mjs` bakes it twice
  and gets the same bytes, with `Math.random` set to throw.
- At 10.5 s on West 8th, dry and on a wet night, the recorded drive is the same before and after, from both cameras:
the same position, speed, braking, choice, pedestrian and collisions (`graphics_drive.py`'s states).
- No file under `static/js/sim/`, `static/js/brain/` or `static/js/bench/` changed.

## How it was measured

"Before" is `ab6baade`, the merge of #229, served beside this version from the same Boat sandbox with 16 vCPUs.
Chromium drew with software WebGL, so draws, triangles and the estimated memory carry over to other machines and
times do not. The views are the poses of the [12 December review](../graphics-2026-12-12/cities/README.md), with a
fresh page for each map, held at time zero.

```sh
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --jobs 8 --out shots
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --quality low --jobs 8 --out shots
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --map halifax --weather rain --out shots
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --map ottawa --quality low --size 390x844 --out shots
python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --only-at --camera hood --at kitsilano:-515.369,-500.817,3.12096 --out shots
python scripts/graphics_drive.py --url http://127.0.0.1:8322 --drive crossing --size 864x540 --at 10.5 --out shots
python scripts/render_profile.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 --case high:dry --case low:dry
```

The shimmer frames are `street_views.py --only-at --camera hood` poses, each with one copy 0.3 m along and one
turned 0.5° (`--at kitsilano:-515.369,-500.817,3.12096 --at kitsilano:-515.669,-500.811,3.12096 --at
kitsilano:-515.369,-500.817,3.12969`, and the same for Calgary at `-39.259,-455.930,1.57011` and Halifax at
`-383.127,544.240,2.39284`), compared over the green pixels of each band of rows by a one-off script. The first frame
came from another one-off Playwright script: it held the page's first animation callback, called it once and read
`window.__jev.view.lastFrame` and a forced memory sample from the `?stats=1` readout
(`view.frameStats.sampleMemory`). Neither script is kept in the repository.

For the fixes after the merge, the merged branch was served beside this version with its `lawn.js` and `roads.js`.
The entrance is `--camera hood --at kitsilano:-180.4,-254.3,-2.07` and the old edge `--camera top --at
kitsilano:-701.394,0.642,3.112`, both at `--size 1440x900` and cropped. The field pictures and the bake table come
from one-off Node scripts that load both versions of `lawn.js`, with the lot entrances of Kitsilano's own yard plan.

For the startup timing, a one-off Playwright script visited each server in turn with the frame loop held,
waited for `__jev.advance`, drew one frame and read the `?stats=1` startup record (`controls_ready_ms` and
`phases_ms.scenery`), as the overhaul's measurement did. A wrapper round `Worker` noted when the lawn worker
started and answered. The fade frames were drawn by hand from `street_views.py`'s far camera over a Kitsilano block
(`-344.455,-356.727,1.55`), each with the lawn uniforms set to the fade's values, because a software renderer
takes seconds a screenshot. The lawn pixels are those a red tint of the lawn material changes. Neither script is
kept.

## Still open

- **A real graphics card, Safari and a phone.** Frame times were not measured. High's lawn reads two more textures
  than Low's for each pixel of grass.
- **The field reaches 150 m past the map.** Further out, where a few streets run on, the lawn has no curbs, walks
  or lots and is plain grass in drifts.
- **Lots are guessed.** A lot is the ground nearest a building's middle, out to 32 m, not a property line, so a
  change of lawn can fall across a garden or a drive.
- **Narrow walks.** A sidewalk 1.5 m wide is narrower than a texel of the field, so the worn edge beside it can
  sit up to about 0.4 m off, a little more on the maps whose texels grew most (Ottawa and Saskatoon).
- **The ground of a parking lot** is not in the field, so the lawn beside a lot's paving doesn't wear at its
  edge as it does at a walk's.
- **A late field behind the menu.** Behind the Drive Lab's open menu the paused street is drawn only when
  something about it changes, so a field that came that late would show whole when the menu closes, not fade.
  No measured visit came that late.
- **Park garden beds still colour their leaves from the old grass picture,** so it stays in memory on the four maps
  that have them (1.3 MiB). Giving the leaves their own colour would free it.
