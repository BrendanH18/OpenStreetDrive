# Shader programs compiled before the first frame, 14 December 2026

[Graphics overhaul](../../../../graphicsoverhaul.md#step-7-verify-the-complete-drive) ·
[Startup timing](../../startup-2026-12-13/README.md) ·
[Rendering performance](../../../render-performance.md)

The startup precompile left between 10 and 105 shader programs for a drive's first frame to link.
It now covers every pass that frame draws. In the 18 cases below the first frame links four
programs, for the traffic batches it builds itself, or none where `WEBGL_multi_draw` is missing. The
second frame links none.

Since 21 December the programs of what a drive opens without showing are left out of this count: they compile
[after the first picture](../../../render-performance.md#from-the-click-to-the-first-picture-2026-12-21).

The drawn frames are unchanged. Software rendering on Boat shows no measurable change in when the
first frame is complete, so the effect on startup time still has to be measured on a graphics card.

## What the first frame linked

At `45d0f80f` the precompile compiled the scene's materials once, for the canvas, before the weather
and sky were set up. Each column counts programs the first frame then linked, with multi-draw.

| Case | Programs before → after | Linked | Shadow | Render target | Headlamps | Full screen | Prepass | Later objects | Traffic |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Low, dry | 89 → 103 | 14 | 10 | – | – | – | – | – | 4 |
| Low, rain | 90 → 173 | 83 | 10 | – | 66 | – | – | 3 | 4 |
| High, dry | 89 → 178 | 89 | 10 | 64 | – | 11 | – | – | 4 |
| High, rain | 90 → 184 | 94 | 10 | 64 | – | 11 | – | 3 | 6 |
| Ultra, dry | 89 → 189 | 100 | 8 | 64 | – | 15 | 9 | – | 4 |
| Ultra, rain | 90 → 195 | 105 | 10 | 64 | – | 15 | 7 | 3 | 6 |
| High, fog | 89 → 180 | 91 | 10 | 62 | – | 11 | – | 2 | 6 |
| High, snow | 91 → 189 | 98 | 11 | 68 | – | 11 | – | 4 | 4 |
| High, dry, night | 88 → 181 | 93 | 10 | 67 | – | 11 | – | 1 | 4 |

- **Shadow.** Three draws each shadow with a depth material it derives from the caster's own (its
  side, cut-out map and alpha test), or with one the caster brings, as the trees do. Compiling a
  scene covers neither.
- **Render target.** High and Ultra draw the scene, and the wet-road mirror, into a half-float
  target. Three leaves out tone mapping and the sRGB conversion there, so every material needs a
  different program from the canvas's. The canvas programs were never used. In rain, fog and snow
  and at night these also lacked the headlamps.
- **Headlamps.** In poor weather and at night the driven car lights two spot lights, one with a
  shadow. Every lit material's program counts the scene's lights, so Low linked them all again.
- **Full screen.** Bloom has seven programs, the display grade one and SMAA three. Ultra's ambient
  occlusion adds four.
- **Prepass.** Ultra's depth prepass draws with one override material, and cut-outs with their depth
  materials.
- **Later objects.** Rain, splashes, snow, black ice, the brake glows in fog and the headlamp beams
  in the air were made after the precompile.
- **Traffic.** The moving traffic's multi-draw batches, built in the first frame from the cars in
  view ([`MultiDrawTraffic`](../../../../static/js/render/traffic-cars.js)).

Without multi-draw the same cases linked 10 to 96 programs, none of them for traffic batches.

## The change

[`render/precompile.js`](../../../../static/js/render/precompile.js) compiles the scene for the target
its main pass draws into, each shadow caster with the depth material its shadow pass will use, Ultra's
prepass and each full-screen pass. It runs after the weather, sky and headlamps are set. The headlamp
beams and the drive's black ice are now made before it.

`SceneView.precompile` keeps its signature, its 4 s limit and its result. Where the browser offers
`KHR_parallel_shader_compile` it waits for the programs it made. Elsewhere it issues them all and
returns. A change of quality, weather or time of day precompiles again on both paths, and a quality
change first rebuilds the rain or snow at the new particle count.

Which program a shared depth material needs depends on the order the shadow pass draws, so every
caster's variant is compiled, including some the first frame does not use. Startup still ends with
fewer programs on High and Ultra and in rain, because the unused ones are gone.

## After

Programs before → after the first draw. The second frame, which linked 7 to 9 more wherever the
headlamps were lit, now links none.

| Case | Multi-draw, `45d0f80f` | Multi-draw, change | Without, `45d0f80f` | Without, change |
| --- | ---: | ---: | ---: | ---: |
| Low, dry | 89 → 103 | 104 → 108 | 86 → 96 | 99 → 99 |
| Low, rain | 90 → 173 | 108 → 112 | 87 → 163 | 103 → 103 |
| High, dry | 89 → 178 | 114 → 118 | 86 → 168 | 109 → 109 |
| High, rain | 90 → 184 | 118 → 122 | 87 → 174 | 113 → 113 |
| Ultra, dry | 89 → 189 | 128 → 132 | 86 → 177 | 121 → 121 |
| Ultra, rain | 90 → 195 | 132 → 136 | 87 → 183 | 125 → 125 |
| High, fog | 89 → 180 | 114 → 118 | 86 → 170 | 109 → 109 |
| High, snow | 91 → 189 | 120 → 124 | 88 → 180 | 115 → 115 |
| High, dry, night | 88 → 181 | 113 → 117 | 85 → 171 | 108 → 108 |

### Later changes

Programs the next frame linked after each change, made in this order on one page with the HUD's own
controls. The change itself now compiles them.

| Starting drive | Weather change | Then time to night | Then next quality |
| --- | ---: | ---: | ---: |
| Low, dry | to rain, 68 → 0 | 8 → 0 | to high, 87 → 0 |
| Low, rain | to dry, 4 → 0 | 2 → 0 | to high, 84 → 0 |
| High, dry | to rain, 68 → 0 | 8 → 0 | to ultra, 13 → 0 |
| High, rain | to dry, 63 → 0 | 2 → 0 | to ultra, 11 → 0 |
| Ultra, dry | to rain, 75 → 0 | 8 → 0 | to low, 76 → 0 |
| Ultra, rain | to dry, 70 → 0 | 2 → 0 | to low, 73 → 0 |
| High, fog | to dry, 62 → 0 | 2 → 0 | to ultra, 11 → 0 |
| High, snow | to dry, 63 → 0 | 2 → 0 | to ultra, 11 → 0 |
| High, dry, night | to rain, 3 → 0 | 0 → 0 | to ultra, 13 → 0 |

Without multi-draw the same changes linked 0 to 80 programs before and none now.

Switching between the chase and hood cameras linked nothing before or after, except one program in
snow before the change (the exhaust vapour).

### The picture

The first two frames match `45d0f80f` in every pixel at 1440 × 900 in seven cases: Low dry and rain,
High dry, rain, snow and dry at night, and Ultra dry. Two loads of the base also matched each other.
The [render comparison](../../../feature-interface.md#running-the-render-comparison) found all 66
scenes identical, with and without multi-draw.

## Startup time

Six rounds, each loading the base and the change in fresh browsers and alternating which went first.
Median and range in milliseconds, dry afternoon. **Frame complete** is when reading one pixel back
returned after the first frame. Submitting a frame can return before it has been drawn.

| Quality, multi-draw | Commit | Prepare shaders | Submit scene | First frame submitted | Frame complete |
| --- | --- | ---: | ---: | ---: | ---: |
| Low, on | `45d0f80f` | 152 (122–159) | 13,566 (8,198–19,664) | 19,322 (13,080–25,756) | 24,319 (22,587–28,697) |
| Low, on | Change | 166 (139–203) | 9,720 (3,000–20,705) | 15,226 (8,151–26,755) | 23,931 (20,121–30,289) |
| Low, off | `45d0f80f` | 226 (172–307) | 10,448 (2,580–15,889) | 16,633 (6,807–22,765) | 25,432 (18,127–30,977) |
| Low, off | Change | 290 (236–337) | 12,371 (3,325–15,972) | 18,570 (8,143–22,990) | 26,354 (21,083–29,911) |
| High, on | `45d0f80f` | 132 (111–188) | 21,055 (18,349–26,369) | 26,574 (23,105–31,293) | 28,220 (24,405–33,268) |
| High, on | Change | 181 (140–229) | 13,232 (6,971–19,962) | 19,407 (11,130–29,466) | 26,266 (21,115–32,606) |
| High, off | `45d0f80f` | 202 (164–277) | 18,231 (13,107–22,306) | 23,466 (17,914–28,509) | 25,738 (20,154–31,037) |
| High, off | Change | 283 (255–362) | 8,426 (2,144–19,454) | 13,398 (6,143–25,900) | 28,366 (18,663–32,838) |

- On High, **Submit scene** fell. The ranges overlap with multi-draw and without.
- **Frame complete** did not measurably change in any row, so on this renderer the work appears to
  move past the submit and not go away.
- **Prepare shaders** grew by 14 to 81 ms, the cost of asking for the extra programs.

These are software renderings without `KHR_parallel_shader_compile`. They cannot predict a graphics
card. The [first Safari run on a Mac](../../startup-2026-12-13/README.md#mac-webkit) spent 25.1 s in
Submit scene on High, against 0.6 s when repeated. Whether this change shortens that needs a cold
repeat on the Mac.

## Limits

These describe `bdad8643`. The [frame spikes](../frame-spikes/README.md) work that followed also
compiles for later actors, black ice that forms during the drive and both sides of dusk.

- The four traffic programs remain. Building the batches earlier would build them from cars the first
  frame has not placed yet.
- Boat's Chromium has no `KHR_parallel_shader_compile`. [Node checks](../../../../scripts/test_k2_render-pipeline_instruments.mjs)
  cover that path's wait, timeout and failure with a stand-in renderer. Safari now has more programs
  to wait for within the same 4 s.
- Photo mode's weather and time, a loaded replay's weather, and headlamps coming on as a running clock
  reaches dusk still link programs in the frame that shows them. So does black ice that forms after
  the drive has started.
- Actors that appear during a drive are not covered.

## Reproduce

Base `45d0f80f`, and the change in the commit that adds this page. Chromium 159.0.8154.6 from
Playwright 1.65.3, headless with SwiftShader on Boat, 1440 × 900, Kitsilano, drive seed 1, manual
controls, chase view, 15:30 unless the case says night. The program counts come from a held frame
loop stepped by hand. The timing lets it run, and predates the black ice change, which has no effect
in these dry afternoon drives.

With the server running and Playwright available:

```sh
python scripts/test_shader_precompile_browser.py                                  # the check CI runs
python scripts/test_shader_precompile_browser.py --cases high:rain --changes --out FILE
python scripts/test_shader_precompile_browser.py --cases low:dry high:dry --timing 3 --out FILE
```

`--no-multi-draw` hides the extension. Records: programs [before](before-multi-draw.json) and
[after](after-multi-draw.json), without multi-draw [before](before-no-multi-draw.json) and
[after](after-no-multi-draw.json), and [startup timing](timing.json).

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
