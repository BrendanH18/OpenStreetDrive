# Montréal exterior stairs, 27 December 2026

Each image shows the same street before (left) and after (right). The old
flights ended at windows. Follow the new handrail round the bend to the
upper door, then look down at the pad and its walk to the sidewalk.

| Hood view | What to look for | Draw calls | Triangles | Estimated GPU memory |
| --- | --- | ---: | ---: | ---: |
| [Porch](porch.jpg) | A flight on either side of the lot line and separate steps to the red door | 312 → 312 | 1,964,098 → 1,986,660 | 325.9 → 327.3 MiB |
| [Paired doors](pair.jpg) | The balcony door takes the window bay above the pair | 293 → 293 | 1,938,049 → 1,954,634 | 328.8 → 330.1 MiB |
| [Corner](corner.jpg) | A straight approach into the turn, a second door on the balcony above | 256 → 256 | 1,779,605 → 1,793,380 | 329.0 → 330.4 MiB |

On this map 578 flights serve paired entrances and 237 serve porches.
The old placement drew 911 flights. The new placement requires room for
the turn, a wall behind the upper door and a clear approach from the sidewalk.
A balcony without a flight keeps its end rail. The 2,188 upper doors on
1,310 buildings are inferred from the façades. They are scenery only.

[The house check](../../../scripts/test_house_looks.mjs) tests the treads and
turn in both directions. Each flight clears the other houses, their porches
and hedges, driveways and earlier flights. Exactly one paving slab meets
each pad. The Montréal run sampled 74,160 points below head height and
found zero new intrusions on roads or sidewalks.

The narrowest margin from an upper door's centre to the wall edge was
69 cm, enough for the 60 cm half-width including the casing. Storing the
door position in the façade mesh as a 32-bit float moved it by at most
1.95 mm. [The shader check](../../../scripts/test_home_lights.mjs) runs
the landing code across the 3 m and 6 m floor boundaries.

After the first comparison, checking every walk against the flights caught one
crossing. House 915 lost its flight and pad so house 914's walk stays
clear. The affected corner is over 650 m from all three cameras.

## The finished street

These are the same three hood views after the walk correction and all the other
changes to the street build. Each row uses the same eye position in both weathers.

| High, dry afternoon | Low, snow at night without multi-draw |
| --- | --- |
| ![Two flights beside the steps to a red door](combined/montreal-at0-hood-1024x640-poses-after.jpg) | ![The same railings lit by the headlights](combined/montreal-at0-snow-night-low-hood-fallback-1024x640-poses-after.jpg) |
| ![The curved flight beside paired doors](combined/montreal-at1-hood-1024x640-poses-after.jpg) | ![The upper landing above two clear entrances](combined/montreal-at1-snow-night-low-hood-fallback-1024x640-poses-after.jpg) |
| ![A straight run around the corner up to the balcony](combined/montreal-at2-hood-1024x640-poses-after.jpg) | ![The lower flight and turn in snow](combined/montreal-at2-snow-night-low-hood-fallback-1024x640-poses-after.jpg) |

The [High captures](combined/views-hood-1024x640-poses.json) kept all three draw
counts and used 150, 148 and 102 fewer triangles than the first comparison's
revised views. In [snow on Low](combined/views-snow-night-low-hood-fallback-1024x640-poses.json)
the railings, treads and landings remained visible. Headlight glare obscured
some of the paving at the foot of the stairs. In both conditions the top edge
of the corner view cuts off part of the highest door. Chrome 151 on Boat with
SwiftShader reported no page or WebGL errors in the six captures.

## Reproduction

The first comparison used `0bcb3013`, with only the changes in
[`buildings.js`](../../../static/js/render/buildings.js) and
[`house-fronts.js`](../../../static/js/render/house-fronts.js) applied on the
right. [Street views](../../../scripts/street_views.py) holds the car at
simulation time zero, seed 1, without traffic. The first pairs use High,
dry weather and afternoon light. Boat ran headless Chrome with
SwiftShader through Playwright's installed Chrome channel. These figures
measure scene cost. Frame rates on a device remain unmeasured.

```sh
sfw uv run --locked --with playwright==1.65.3 python scripts/street_views.py \
  --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 \
  --map montreal --camera hood --size 1024x640 --only-at \
  --at montreal:-101.322,172.559,-0.507 --at montreal:-29.017,188.086,-2.042 \
  --at montreal:-34.082,191.288,-2.449 --out stairs
```

For the finished street, omit the `before` URL and point `after` at the current
build. Add `--quality low --weather snow --time night --no-multi-draw` for the
second column.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
