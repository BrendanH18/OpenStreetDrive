# The view from the driver's seat · 21 December 2026

The hood view now looks out through the inside of the car. Before, a flat dark frame surrounded the glass.
Now the frame has A-pillars, a dashboard and the cowl at the base of the windshield, and it takes the light
of the time of day and the weather. The driving, the 3D scene and its draw calls are unchanged
([the frame](../../reference/graphics.md#grading-cameras-and-detail), `static/js/ui/cockpit.js`).

Each picture puts the frame before the change on the left (`ab6baade`) and after it on the right.
They come from the West 8th crossing (`?showcase=crossing`) at 10.5 seconds, the moment the
[graphics references](../graphics-2026-12-12/README.md) use, in Chrome 151 with SwiftShader on Boat.
The driving controls are hidden.

## West 8th

The chase view (top) does not show the frame, so it stays the same. In the hood view (bottom) the person
in the yellow coat, the crossing sign and the parked cars are all clear of the trim.

| Afternoon | Rain at night |
| --- | --- |
| ![Chase and hood views of the crossing in the afternoon, before and after](crossing-dry.jpg) | ![The same views in rain at night, before and after](crossing-rain.jpg) |

## The frame

The eye sits on the car's centre line, so the frame is symmetric and has no steering wheel or
instrument hood. Each A-pillar has a lit inner face, a darker side, a rubber seal and the black frit band
of the windshield. The band fades toward the glass in four steps that follow the pillar's curve. On
landscape screens wider than 960 px it also has three rows of dots. The middle row is shifted by half a
dot, so the dots form an even halftone, and the largest row stays clear of the solid black. The pillar
edges bow slightly outward. The dashboard has a padded top with a lit front edge and three defroster
grilles. A dark cowl and the lower frit band join it to the 3D hood.

![The left pillar and dashboard in the afternoon and at night, before and after](close-up.jpg)

**What the frame may cover.** The pillars and the dashboard cover none of the glass the earlier frame
showed. A browser test checks a grid of points against the earlier frame at the desktop lens and the
widest phone lens. The cowl does cover a strip at the foot of that glass: at most 24 of the frame's
1000 units, about 22 px on a 1440 × 900 screen. The strip shows only the car's own hood. The crossing
replay check casts rays through the cowl's top edge at 13 points across the screen and four window sizes,
and every ray meets the car's body. The school bus at 6 seconds is clear of the trim and the cowl on the
desktop and the phone, before and after ([bus.json](bus.json)).

![The school bus ahead in the hood view, before and after](bus.jpg)

## Light and weather

In bright sun the dashboard shows as a faint haze in the lower glass. It fades as the sun goes down and is
absent in rain, fog and snow. A tinted shade band runs along the top of the glass. At night the trim goes
dark and the instruments cast a faint glow on the dashboard. In rain the beads and both blades work as
before. The browser tests still check that no bead sits in the path of either blade. Snow keeps its
blades as before.

| Afternoon | Dusk |
| --- | --- |
| ![Afternoon](day.jpg) | ![Dusk](dusk.jpg) |
| **Night** | **Rain at night** |
| ![Night](night.jpg) | ![Rain at night](rain.jpg) |
| **Fog** | **Snow** |
| ![Fog](fog.jpg) | ![Snow](snow.jpg) |

## Phone

On a 390 × 844 phone (`?touch=1`, Low graphics) the pillars are narrower and the glass is a little wider
than before. The dashboard fills the bottom of the screen, as the plain frame did. Afternoon on the left,
rain at night on the right; each pair is before and after.

![The phone in the afternoon and in rain at night, before and after](phone.jpg)

## High contrast and reduced motion

With high contrast on, the frame keeps the pillars and the dashboard but drops the reflection, the shade
band and the glow, so nothing tints the street. A system preference for more contrast does the same. The
frame has no motion of its own, so reduced motion changes nothing in it. These pictures have both
settings on.

| Desktop | Phone |
| --- | --- |
| ![High contrast and reduced motion on the desktop, before and after](dayhc.jpg) | ![High contrast and reduced motion on the phone, before and after](phone-high-contrast.jpg) |

## Other streets

The same frame on the recorded hood views in three cities (`scripts/street_views.py --camera hood`).
These pictures and the school bus are from the first version of this frame (`e76b207d`). Only the frit
band has changed since, and it is a few pixels wide at this size.

| Street | Before and after |
| --- | --- |
| Kitsilano | ![A residential street in Kitsilano](kitsilano.jpg) |
| Toronto | ![A residential street in Toronto](toronto.jpg) |
| Calgary | ![A residential street in Calgary](calgary.jpg) |

## Cost

The frame is part of the page, not the 3D scene. The six hood views draw the same scene before and after
([views.json](views.json)):

| Street | View | Draw calls | Triangles | Estimated GPU memory |
| --- | --- | ---: | ---: | ---: |
| Kitsilano | street | 170 → 170 | 1,408,008 → 1,408,008 | 414.4 → 414.4 MiB |
| Kitsilano | second | 150 → 150 | 573,311 → 573,311 | 414.4 → 414.4 MiB |
| Toronto | street | 316 → 316 | 1,928,131 → 1,928,131 | 387.5 → 387.5 MiB |
| Toronto | second | 166 → 166 | 854,661 → 854,661 | 387.5 → 387.5 MiB |
| Calgary | street | 431 → 431 | 2,400,883 → 2,400,883 | 405.2 → 405.2 MiB |
| Calgary | second | 202 → 202 | 1,515,181 → 1,515,181 | 405.2 → 405.2 MiB |

**How the frame is drawn.** The frame is a stack of SVG sheets in the page: the cowl and the beads, one
small sheet for each blade, and the inside of the car. Only the blades move. A CSS transform turns each
blade's sheet about its pivot. While the wipers sweep in rain or snow, each blade's sheet gets a layer of
its own (`will-change: transform`), so the compositor turns the blades and nothing is painted again. The
cowl and the beads lie under the blades, so their sheet needs a layer too. With the wipers off, and in
dry weather and fog, the parked blades are not drawn at all; the dashboard would hide them anyway.

The first version of this frame (`e76b207d`) turned the blades inside one SVG. Chrome put that group on a
layer of its own, but WebKit does not do that for a part of an SVG. A middle version drew both blades
in one sheet across the screen. That sheet was painted again every frame, and the desktop held 39.5 to
45.1 MB of tiles in rain.

To measure the page's own work, the app's frame loop was stopped in rain at night on West 8th. Then only
the frame was updated for 120 animation frames, and a Chrome trace, the layer tree and a memory dump were
recorded. The tables compare the plain frame (before), the first version of this frame (`e76b207d`) and
this one (now). Each figure is the range of one to four runs, on a desktop (1440 × 900, High) and a phone
(390 × 844 at 3×, Low) ([cost.json](cost.json)).

| Rain, blades sweeping | Desktop before | `e76b207d` | now | Phone before | `e76b207d` | now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Seconds for 120 frames | 3.03–3.86 | 1.98–1.99 | 1.98–1.99 | 1.99 | 1.99 | 1.98–1.99 |
| Main thread, ms a frame | 1.12–1.58 | 0.98–1.24 | 0.55–0.70 | 0.70–0.74 | 0.89–1.11 | 0.45–0.52 |
| GPU process, ms for 120 frames | 2746–3637 | 1155–1273 | 1007–1127 | 662–663 | 684–792 | 291–342 |
| Layers (drawing) | 10 (6) | 14–15 (9–10) | 13 (9) | 9 (5) | 12 (7) | 12 (8) |

The GPU figure is the time spent drawing frames to the screen and rasterizing the page. Now the main
thread neither paints nor rasterizes while the blades sweep. Before, the desktop could not keep 60 frames
a second in this test.

| Page tiles, MB | Desktop before | `e76b207d` | now | Phone before | `e76b207d` | now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dry | 14.9–16.4 | 14.9–16.4 | 16.4 | 4.3–4.7 | 4.3–4.7 | 4.3 |
| Rain | 23.6 | 30.3–36.2 | 26.1 | 5.5–6.7 | 8.8–11.6 | 7.6–7.7 |
| Snow | 23.6 | 28.8–31.5 | 18.9 | 5.5 | 5.7–7.2 | 5.4–5.8 |

In dry weather the layers are the same as before: 10 on the desktop and 9 on the phone. In rain the
blades' layers are 311 × 450 px each on the desktop and 84 × 422 px on the phone. Compared with the
first version, rain now holds 4 to 10 MB fewer tiles on the desktop and 1 to 4 MB fewer on the phone.
Compared with the plain frame, it holds 2.5 MB more on the desktop and 1 to 2 MB more on the phone, for
the blades' two layers and the layer of beads under them, which spreads over the whole glass. In snow
that layer holds only the cowl, and the desktop holds fewer tiles than with the plain frame, which
painted its whole layer again at every step of the sweep. Holding the blades still changes the tiles by less than
0.1 MB, so a sweep adds none.

These are software-rendered figures (SwiftShader), so they show the relative cost, not a device's frame
rate. The frame adds 90 SVG nodes. Each light level is written only when it changes, at most once a
simulated second. The [device check](../../render-performance.md#device-check) is still the measure for a
real phone.

**Not checked: Safari.** The sheets are meant to give WebKit the same layers, but no WebKit browser ran
these measurements. On a Mac, Safari's Web Inspector (Layers) should show each `svg.cockpit-blade` as a
layer of its own in rain, with a paint count that stays put while the blades sweep.

## Photo mode

Photo mode hides the frame, as before, so the exported photo matches the view on screen. The photo export
checks passed at every window size.

## Reproduction

Run one server from `git archive ab6baade` on port 8323 and one from this branch on 8322, then:

```sh
uv run --with playwright python scripts/graphics_drive.py --url http://127.0.0.1:8322 --weather rain --at 10.5 --out OUT
uv run --with playwright python scripts/street_views.py --url before=http://127.0.0.1:8323 --url after=http://127.0.0.1:8322 \
  --camera hood --map kitsilano --map toronto --map calgary --size 1440x900 --out OUT
```

For the other conditions add `&weather=fog`, `&weather=snow` or `&time=dusk` to
`?showcase=crossing&quality=high`, choose the hood view and step to 10.5 seconds. Settings → Accessibility
has high contrast and reduced motion.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
