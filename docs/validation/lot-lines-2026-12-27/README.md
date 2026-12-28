# Vancouver gardens, 27 December 2026

The [City of Vancouver's property parcel polygons](https://opendata.vancouver.ca/explore/assets/property-parcel-polygons/)
give the renderer approximate property boundaries. The houses come from the street map.
The fences, gates, lawn colours and planting are inferred. A fence in a picture is no
evidence of a fence at that address.

| View | Before | With property outlines |
| --- | --- | --- |
| Kitsilano. Look for the band of grass outside the pickets and the path through the planting. | ![Pickets along the sidewalk](kitsilano-before.jpg) | ![Pickets and planting set back together](kitsilano-after.jpg) |
| Mount Pleasant. The slatted fence and the low wall next door meet at the side of the property. | ![Slatted fence at the sidewalk](mount-pleasant-before.jpg) | ![Fences offset from each other along the path](mount-pleasant-after.jpg) |
| Above Mount Pleasant. Follow the hedges on either side of the long garden behind the brick house. | ![A short hedge divides the garden](shared-before.jpg) | ![Two long boundaries and a continuous lawn](shared-after.jpg) |

## Where the outlines fit

The [importer](../../../scripts/import_parcels.py) keeps four-cornered, nearly rectangular
lots. A lawn can use one of these outlines even where the house and street are too
far out of alignment to place a fence. The [yard planner](../../../static/js/render/lot-lines.js)
requires a unique parcel at the house's centre and a footprint inside that parcel.
It checks the projected corners against the street and the neighbouring houses. It
keeps the estimate on curves, on disputed lots and where a footprint spans two lots.
Two houses with a common side use one dividing line, extended to the deeper yard.
The street, driveway, visibility and water tests can still shorten or remove a fence.

| Map | Outlines in export | Kept | House fronts matched | Distinct lots matched | With a back yard | Low panels on a boundary | Tall panels on a boundary |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 1,849 | 1,702 | 526 of 2,193 | 524 | 441 | 2,062 | 6,794 |
| Mount Pleasant | 1,494 | 1,312 | 198 of 1,173 | 197 | 134 | 709 | 2,477 |

The counts use the city's house style and the finished plan. A house front counts
if there is at least 30 cm between the wall and the sidewalk, enough for the
planner to consider a yard. Three lots matched on two frontages. A panel counts
once if its centre, direction and full length lie on a segment between two
imported corners. Public sidewalks, porch paths and parking entrances keep their
places. The approximate lot line never moves a house.

On a corner, a porch facing the side street can suggest a garden across the
neighbour's property. The back yard now follows the surveyed frontage when only
one of the two streets has a match. That corrected seven misplaced back yards.
The last planting bed now uses only the space left in its lot. Across 14
mapped lots, 28 patches of stone or mulch and 29 plant centres used to cross
the boundary. Beds on lots estimated from the street also spilled onto 15
neighbouring mapped lots. Checking both sides of those lines in the finished
plans found no remaining crossings by these beds or plant centres.

## A bed seen from two streets

From Ontario Street the gap between two houses looks like open lawn. From West
14th Avenue it belongs to separate gardens. In the first picture the centre of
the bed is 53 cm east of the lot line, but its stone rim extends 68 cm west
of it. The cedar hedge goes up after the first frame, straight through the mulch.

| Before checking the rim | With the rim checked |
| --- | --- |
| ![Stone and mulch visible on both sides of a cedar hedge](ontario-before.jpg) | ![The same hedge with clear lawn on either side](ontario-after.jpg) |

This pair isolates the initial outline check, before allowing for the width
of a hedge. Both pictures use the same property data.
The control passes no lot lines to the open-ground planner. The second plan
leaves out the stone, mulch and seven plants. All nine cedar sections within
six metres are unchanged. Both frames took 154 draws.

Across the two neighbourhoods, 25 open-ground beds in Kitsilano and 10 in Mount
Pleasant crossed a matched property line. Seventeen of the 35 also crossed a
fence, wall or hedge. Moving the beds sometimes moved them into a different
property, so these spots stay grass. The finished plan allows 40 cm for a
cedar hedge on each side of a matched line and leaves a further 20 cm between
the leaves and the stone. The hedge width ruled out seven more beds and the
grass gap another four. All 12,042 panels on mapped boundaries were identical
to the first plan that checked the stone rim, down to the order of the panels.

For the same view use dry High at 09:00, seed 1, no traffic, 1280 × 800, at
simulation time zero with the back yards finished. The car was at
(−153.893, −491.676, heading −1.6), the camera at (−181.2, −485.25, 14.2)
looking at (−177.82, −490.9, 0.52) with a 39° vertical field of view.

## Where the fences arrive later

The planner marks the first six metres beside the sidewalk as used, but a
planting bed can stand more than 20 metres back. On West 11th Avenue this let
an estimated board fence pass through 56 cm of a bed. Two streets in
Kitsilano even planted the same patch of ground. Now the bed takes up space
on the grid as soon as its own plants are in. At a large building set far
back, the hedge along the wall gets the same protection beyond the first
12 metres of lawn.

The [twelve-map comparison](open-beds.json) isolates the reservation for the
distant beds. Both runs include the property outlines, the gap for hedges
and the protection along building walls. In the control, the planner skips
only the last `grid.polygon` call for the beds in `openGround`. Each run
checks every fence, hedge, gate and wall panel at its full width against the
stone outline of each nearby shrub bed placed on open ground.

| Across 12 neighbourhoods | Control | With the beds reserved |
| --- | ---: | ---: |
| Planted islands on open ground | 15,271 | 14,758 |
| Of those, beyond six metres | 11,084 | 10,661 |
| Panels touching those islands | 671 | 0 |
| Back yards | 10,733 | 10,733 |
| Gates | 2,871 | 2,870 |

The parking entrances, lots and parked cars matched in every pair. The
planner left out one gate in Saskatoon. The
[yard tests](../../../scripts/yard_plan_check.mjs) also check gravel beds.
In Halifax a picket fence was already in place when the planner laid a bed
across it. Checking the rim against existing fences removed the stone and
gravel, two rocks and one plant. The remaining 110 gravel beds in Halifax
and 404 in Calgary cleared every panel.

This check covers islands on open ground. The beds attached to individual
houses and buildings have 83 panel contacts in Kitsilano and 39 in Mount Pleasant.
All 122 involve estimated lines and were present without parcel data.

## Checking the maps

Repeating the import from the same two exports produced byte-identical layer
files. The [map audit](../../../scripts/fetch_map.py) checked all 182 files across
the twelve maps and reported no issues.

- [Lot tests](../../../scripts/test_lot_lines.mjs) exercise both sides of the street,
  skewed and deeply set-back front fences, unequal neighbours, ambiguous ownership,
  the fallback and the recording fingerprint. In a narrow passage, a single back yard
  can still have a shared side fence. Bins must stay on their own side.
- [Lawn tests](../../../scripts/test_lawn.mjs) compare each texel against the polygons,
  including overlaps and the field's neutral border. The three distance channels
  match the bake without the layer. The fourth carries the lot shade. Previously
  1,513 Kitsilano parcels and 1,081 Mount Pleasant parcels contained more than one
  shade. The change needs no additional texture. In one Node 22 run on Boat the
  Kitsilano plan took 13 ms in 22 steps, the longest 1.6 ms, and used 0.80 MiB of
  typed arrays. The field was 784 × 629 texels at 2.24 m spacing.
- [The yard checks](../../../scripts/yard_plan_check.mjs) measure panels independently
  of the matching code. They sample the centre of each aligned panel every
  10 cm along its length. None of those points fell inside a stone island bed.
  All 4,705,705 sight lines across the twelve maps stayed clear,
  including 534,789 in Kitsilano and 479,773 in Mount Pleasant.
  The [worker check](../../../scripts/test_yards_ahead.mjs)
  compares the entrances, front and back yards against the page's plan in Kitsilano.

## Showing the source

The driving display links to the licence alongside the OpenStreetMap credit. The
expanded map, Replay Studio preview and saved clip contain the full statement.
The [frame check](../../../scripts/test_clip_picture.mjs) keeps both credits in
the lower corner, even on a narrow picture. In Chromium the credits fit at 12
frame sizes down to 96 × 96. A six-frame export retained the statement in every
frame, including after decoding the WebM and animated WebP files. Maps without
the parcel layer keep their existing credit.

## Repeating the pictures

The first three pairs come from [street_views.py](../../../scripts/street_views.py)
in Chromium on Boat, comparing `0bcb3013` to the working tree. High quality,
multi-draw, dry afternoon, seed 1, traffic 0, 960 × 600. The camera is raised above
parked cars to show both sides of the fence. The first three rows below are
the pictures at the top of this page. We also measured three other angles.
Positions use simulation metres, headings use radians and fields of view use degrees.

| View | Car x, y, heading | Camera x, y, z | Look at x, y, z | FOV | Draws | Triangles before → after |
| --- | --- | --- | --- | ---: | ---: | ---: |
| Kitsilano | 83.061, 263.006, −0.023 | 93.269, 263.272, 4.6 | 99.723, 248.119, 1.45 | 49 | 241 | 1,991,959 → 1,990,548 |
| Mount Pleasant | −152.112, −427.399, 1.542 | −149.896, −416.458, 3.9 | −139.627, −410.751, 1.1 | 47 | 278 | 2,100,644 → 2,099,727 |
| Above Mount Pleasant | −205.377, −444.182, −0.023 | −204.608, −454.202, 33 | −189.095, −475.564, 0 | 48 | 158 | 744,168 → 744,040 |
| Kitsilano, second street | −527.137, −200.063, −0.025 | −516.188, −202.237, 3.9 | −510.442, −212.484, 1.1 | 47 | 169 | 1,633,807 → 1,630,695 |
| Above Kitsilano | −242.624, 175.455, 3.118 | −243.388, 185.476, 33 | −258.888, 206.847, 0 | 48 | 161 | 1,062,487 → 1,062,440 |
| Mount Pleasant, second street | −530.598, −424.019, −0.030 | −520.388, −423.825, 4.6 | −514.041, −439.022, 1.45 | 49 | 154 | 1,144,697 → 1,146,145 |

For each row the capture used the car pose in `SHOOT` and these lines in place
of `view.setCamera(camera)`, with the camera position, target and FOV from the table.

```js
view.setCamera("cinematic");
view.cinematic.pose = () => ({ position, look, fov, cut: true, lag: 0.1 });
```

All six camera pairs kept the same draw counts. Triangle counts changed
by less than 0.2%. Estimated GPU memory fell by 48,648 bytes in each
Kitsilano view and 72,612 bytes in each Mount Pleasant view.
There were no WebGL errors. These are fixed pictures, so they say nothing about
the frame rate on a phone.

See [how to refresh the source data](../../maps.md#vancouver-parcel-outlines).
Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
Contains information licensed under the [Open Government Licence – Vancouver](https://opendata.vancouver.ca/pages/licence/).
