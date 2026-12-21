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
of the windshield. The frit's dots show on landscape screens wider than 960 px. Narrower screens get a
plain fade. The pillar edges bow slightly outward. The dashboard has a padded top with a lit front edge
and three defroster grilles. A dark cowl and the lower frit band join it to the 3D hood.

![The left pillar and dashboard in the afternoon and at night, before and after](close-up.jpg)

**What the frame may cover.** The glass opening is the same size or larger everywhere: a browser test
compares a grid of points with the earlier frame at the desktop lens and the widest phone lens. The cowl
covers about 20 px of the car's own hood at the bottom of a 1440 × 900 screen. The crossing replay check
casts a ray through the cowl's top edge at four window sizes and meets the car's body every time. The
school bus at 6 seconds is clear of the trim and the cowl on the desktop and the phone, before and after
([bus.json](bus.json)).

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

To measure the page's own work, the app's frame loop was stopped in rain at night on West 8th. Then only the
frame was updated for 120 animation frames, and a Chrome trace and the layer tree were recorded. Each figure
is the range of two runs with the order of the two servers swapped ([cost.json](cost.json)).

- **Dry weather and fog.** The layer tree and the tile memory are the same as before: 10 layers on the
  desktop and 9 on the phone (390 × 844 at 3×). With nothing moving, a frame takes 0.02 to 0.03 ms of
  page work before and after. The GPU process keeps 1.4 MB more of paths and gradients in its cache on
  the phone.
- **Rain and snow.** The blades move every frame. Without a layer of their own, each sweep repainted the
  new pillars and dashboard, and the phone fell from 60 to 29–46 frames a second in this test. So the
  cowl, beads and blades now get their own layer while they sweep. Both screens then hold 60 frames a
  second. The desktop managed 31–40 before.

| Rain, blades sweeping | Desktop before | Desktop after | Phone before | Phone after |
| --- | ---: | ---: | ---: | ---: |
| Main thread, ms a frame | 0.79–0.89 | 0.72–0.80 | 0.65–0.66 | 0.80–0.94 |
| GPU process, s for 120 frames | 2.75–2.85 | 1.35–1.37 | 0.72–0.74 | 0.86–0.90 |
| Layers (drawing) | 10 (6) | 14–15 (9–10) | 9 (5) | 12 (7) |
| Page tiles, MB | 23.6 | 33.3 | 5.5 | 10.4 |

The new layers are a strip for the cowl and the area of the glass the beads and blades cover. There are as
many full-screen layers as before. In rain the GPU process's cache of paths and gradients grows by 7.8 MB
on the phone and shrinks by 5.2 MB on the desktop.

These are software-rendered figures (SwiftShader), so they show the relative cost, not a device's frame
rate. The frame adds 86 SVG nodes. Each light level is written only when it changes, at most once a
simulated second. The [device check](../../render-performance.md#device-check) is still the measure for a
real phone.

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

The West 8th drives were recorded before the blades got their own layer. The rain, snow and phone pictures
were taken again afterwards; they differ from the first set in at most 0.14% of pixels, where the blades
stood at another point of their sweep.

For the other conditions add `&weather=fog`, `&weather=snow` or `&time=dusk` to
`?showcase=crossing&quality=high`, choose the hood view and step to 10.5 seconds. Settings → Accessibility
has high contrast and reduced motion.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
