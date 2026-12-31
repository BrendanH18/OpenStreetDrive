# Lot entrances, lawn edges and garden beds, 30 December 2026

Fewer lot entrances open behind parked cars, and none stands back from a curved sidewalk. The walk now visibly
dips where cars cross it, the lawn wears along a lot's paving, and the park garden beds no longer need the old
grass picture.
[How the lots work](../../reference/graphics.md#yards-and-parking-lots) ·
[The lawns and walks](../../reference/graphics.md#lawns-and-sidewalks) ·
[The first curb cuts](../back-yards-2026-12-21/README.md#curb-cuts)

## What was wrong, counted

The 12 maps have 1,018 parking lots. At 973 of them the map has no driveway, so the entrance has a curb cut of its own.

| Fault | Before | After |
| --- | ---: | ---: |
| Curb cuts that parked cars could block | 158 | 158 |
| ... of those, by two cars at once | 143 | 51 |
| Curb cuts blocked in a drive, mean of 10 seeds | 107 | 91 |
| Entrances more than 5 cm behind the sidewalk | 34 | 0 |
| Lowered curbs with no grass and nothing drawn on the walk | 645 | 1 |
| Lots whose lawn is mostly unworn along the paving | 914 | 0 |
| Maps that keep the old grass picture for garden beds | 4 | 0 |

The 645 are 544 lot entrances and 101 of the map's own driveways. The one left is a driveway in Halifax, too near a
corner or crossing for its flares.

Each picture has the version before on the left, from the same place.

## Parked cars

In Edmonton the entrance was behind the green car. It has moved 15.5 m along the lot, clear of it:

![A lot in Edmonton with its entrance moved from behind a parked car, before and after](moved-entrance.jpg)

![Another lot in Edmonton from across the street, before and after](moved-entrance-lot.jpg)

The planner looks at every curb parking space the map gives the simulation, not at the cars of one drive, because
the street is kept when a new drive starts. It moves an entrance only to a place that fewer spaces reach.

**No entrance on a curb with parking is sure to be clear.** The spaces are 6.4 m long and mostly follow each
other without a gap, and an entrance is 6.4 m wide. Of the 158 lots, one (in Saskatoon) has any frontage out of reach of a
space, and something else stands there. An entrance can only be placed so that one car can block it rather than two.
About half the spaces are taken in a drive. Clearing the rest would take either fewer lots or a change to where the
simulation parks.

## Bends

A lot's front is straight, so on the inside of a bend grass showed between its entrance and the sidewalk. The
entrance now runs on to the walk. The old notes said the gap could be 2 m, which was what the check allowed. The
widest was 0.38 m, in Calgary, and four were 0.3 m or more.

![A lot on a bend in Victoria, before and after](bend-victoria.jpg)

![A lot on a bend in Halifax, before and after](bend-halifax.jpg)

## Where the walk meets the curb

With no grass between them, only the curb's height showed that cars cross here. The walk now has a scored panel
that seems to fall to the road between two flares. The panel is laid on the walk's own rows, so it turns
with the walk at a bend (laid square to one stretch of the street, 345 of 1,991 openings on the 12 maps would be more
than 5 cm off it, and the worst 2 m). In Calgary, by day, in rain and at night:

![A letdown in Calgary, before and after](letdown.jpg)

![The same in rain, before and after](letdown-rain.jpg)

![The same at night, before and after](letdown-night.jpg)

From a driver's seat 16 m away the panel is a slightly darker patch. Snow and the bank along the curb cover it.

The first version shaded the flares and the panel as real slopes, 11° and 14°. At night one flare was a black triangle.
Headlights skim the ground, so a face turned even a little away from them gets none of their light. With a car
coming from behind the walk, as from a side street, the whole panel went black. Halving the slope would not have
helped: at 32 m a fall of 0.045 was as dark as one of 0.19, and at 45 m one of 0.02 was dark too. The shading now
falls 0.004 (a quarter of a degree), which stays lit through the 70 m a low beam reaches. By day that changed the
brightness by at most 4 levels of 255 where it was measured. The joints, the scoring and the darker concrete show the dip.

| Brightness at night, of 255 | No dip | First version | Now |
| --- | ---: | ---: | ---: |
| Flare facing away from a car 32 m off | 163 | 90 | 154 |
| The same, 45 m off | 135 | 90 | 126 |
| Panel, with a car 25 m behind the walk | 162 | 76 | 142 |

## The lawn beside a lot

The lot's paving is now in the lawn's field, so the grass thins to soil along it in stretches, as it does beside a walk.
This is in Winnipeg:

![The lawn behind a lot in Winnipeg, before and after](lawn-edge.jpg)

The first version put all the paving in the field. The small lawns between a lot and the sidewalk then turned
brown from side to side, because the field's texels are too coarse to keep two edges so close apart. The paving now
counts from 5 m behind the sidewalk, and a check compares those lawns with and without it.

## Garden beds

The beds' leaves took their green from a 512-pixel picture of grass that nothing else used. Each plant now has its own
green, from bluish to yellow, with lighter and darker leaves up close. This is Calgary:

![Garden beds in Calgary, before and after](garden.jpg)

The estimated graphics memory falls by 1.3 MiB on Calgary, Edmonton, Halifax and Victoria (in Victoria, 294.7 to
293.4 MiB). The worker has one picture fewer to paint on every map.

## What it costs

- **Draws.** The same in every pair of pictures. Each has 57 fewer to 244 more triangles.
- **Planning.** Within the noise. Median of eight plans under Node, with the quartiles:
  Kitsilano 1.71 s (1.65 to 2.00) before and 1.55 s (1.39 to 1.70) after,
  Ottawa 2.26 s (2.13 to 2.40) and 2.30 s (2.00 to 2.51).
- **Memory.** Nothing new is held on the page. On Winnipeg, which has no garden beds, the estimate rises by 0.08 MiB.

## Checks

The simulation sees none of this. `test_yards.mjs` still finds the same asphalt, markings and stop lines with and
without the entrances, and neither the map packs nor the parking changed.

New checks, each of which failed when its fix was taken out:

| Check | Without the fix |
| --- | --- |
| At most half the entrances that parked cars can reach are open to two (`yard_plan_check.mjs`) | 29 of 30 on Edmonton |
| No grass between an entrance and the sidewalk as drawn (`yard_plan_check.mjs`) | 197 points on Victoria |
| Letdowns on the walks with no grass, with flares that tilt each way (`test_yards.mjs`) | none drawn |
| Every triangle of a letdown faces up (`test_yards.mjs`) | 224 of 356 faced down |
| No letdown leans far enough to go dark in a low beam (`test_yards.mjs`) | 0.094 at half the first slope; the bound is 0.0053 |
| Each lot's edge is in the lawn's field (`test_yards.mjs`) | 102 of 102 missing |
| The lawn before a lot stays as it was (`test_yards.mjs`) | 55 worn through |
| The garden beds keep no picture (`test_k2_render-world_parks.mjs`) | the grass picture |

The fourth found a real fault: in the first pictures the letdowns did not show at all, because most of them were
drawn facing the ground.

## How it was measured

"Before" is `76206f4e`, served beside this version in one Boat sandbox with 16 vCPUs. Chrome drew with software WebGL, so the
draws, triangles and estimated memory carry over to other machines and the times do not. The camera was placed by hand at
the same point in both, with the driven car out of the way, no traffic, seed 1 and High graphics.

"Could block" counts a parking space whose car, anywhere it may stand in it, reaches over the flat of the entrance.
"Blocked in a drive" counts the cars that seeds 1 to 10 park, before any bus stops clear some of them.

## Still open

- **A real graphics card, Safari and a phone.** Frame times were not measured.
- **Entrances behind parked cars.** About 91 of the 973 in a drive, for the reason [above](#parked-cars).
- **The dip is drawn, not built.** The ground is flat, and the dip takes almost no shading of its own, so from low
  down and far away it is hard to tell from the walk.
- **On some bends a thin line of grass shows between an apron and the curb,** as in Halifax above. It was there before.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
