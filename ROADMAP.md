# Roadmap

## Graphics overhaul

**The graphics overhaul is our sole active priority. All other roadmap work is on hold.**
That includes the Phase 9 investigation, new scenarios, model evaluations and release planning.
The earlier phase order and calendar below are kept for reference.

We're rebuilding the driving view around the first 40 metres of street. Drivers should be able
to read the crossing, the signal and the people around them in daylight, rain, fog and snow,
on desktop and on a phone. We'll put more detail into the car and the street close to it and
reduce the work spent drawing distant vehicles, shadows and reflections.

**[Read the proposal and follow the implementation guide](graphicsoverhaul.md).**
The [11 December 2026 audit](docs/graphics-audit.md) led to the first
[playable Kitsilano block](docs/reference/graphics.md#drive-the-reference-block).
Press `L` and choose **Afternoon** or **Rain at night** to watch West 8th.
Switch between the chase, driver's seat and hood views or rewind to the first brake lights.
The compact controls leave the road clear on a phone. Live guidance shows the route
and the reason for braking. Rewind to compare the alternatives the driver considered.
Photo mode holds the selected moment and restores playback when it closes.

**24 December.** [Replay Studio](docs/reference/graphics.md#replay-studio) turns a recorded drive into a short film.
Choose **Rewind → Make clip** to trim the drive, arrange camera shots and save a silent video or animation.
The [West 8th review](docs/validation/replay-studio-2026-12-24/README.md) covers the finished clip,
phone controls and the view past parked cars.

**31 December.** [Replay Studio on West 8th](docs/validation/replay-studio-2026-12-31/README.md)
now pairs the recorded speed with the picture. Jump to a marked event, step through it frame by
frame, caption each shot and keep alternate edits in Rewind. **Road review** and **Cinematic**
use four new camera moves. Save a still or a timed caption track alongside the clip.
Photo mode also crops to 16∶9 and 9∶16. The [device comparison](docs/render-performance.md#device-check)
now identifies the longest startup phase and missed frame targets. The [viewer tally](docs/reference/graphics.md#viewer-check)
separates restarted clips from uninterrupted viewings and lists which details viewers marked unclear.

**31 December, driving view.** [The driver's seat and wet streets](docs/validation/street-2026-12-31/README.md)
bring turn guidance into the car. Drive Lab's **All scenes** opens any of the three Kitsilano drives
at the time and in the weather you choose. Look for water on the glass, paint and tire tracks.
Use **Driver** to replay a turn from inside the cabin or save a contact sheet of photos from the drive.

The [driving interface review](docs/validation/driving-ui-2026-12-12/README.md)
shows the first drive, route guidance and the library on desktop and phone.
Open **Drive Lab** from the trip card, or **Menu → Drive Lab** on a phone.
The library keeps the selected tab and filters when you return from a drive.
The [game-wide overhaul](docs/validation/game-overhaul-2026-12-21/README.md) of 21 December rebuilt the menus, driving
display, settings, Explore, photo mode, sound, cars, people, trees, houses, roads and light, with the same drives.
[Firefox 159 on Boat](docs/validation/street-start-2026-12-27/firefox.md) opened Kitsilano in rain and Montréal in dry weather.
The sound still needs a listener, and the driving view needs time on a phone and in Safari on a Mac.
In the 21 December comparison the controls on Low and on a cold title screen came 0.2 to 0.5 s later than before
(about 1.6 s with 4 cores and no graphics card). Building the scenery took the largest share of the time to controls.
Since 22 December [another drive on the same map](docs/render-performance.md#another-drive-on-the-open-street-2026-12-22)
opens on the street already there: a retry takes hundredths of a second instead of a page load. Opening the first street
is still the longest wait, though [workers now shape its cars, trees and people](docs/render-performance.md#less-work-before-the-controls-answer-2026-12-23)
and it opens a tenth to a fifth sooner. [Leaving out what stands behind the houses](docs/render-performance.md#leaving-out-what-stands-behind-the-houses-tried-not-shipped-2026-12-23)
would take a fifth to two thirds of the main pass's triangles away. It was built and not shipped, because its gain has to be
measured on a graphics card first.
The [project introduction](README.md) now pairs the afternoon and wet-night
views at the same crossing and links to both drives.

The [12 December review](docs/validation/graphics-2026-12-12/README.md) pairs the two
cameras and records the school bus, six garage models, moving road users, photo exports,
loading and the cost of drawing the scene. The [street review](docs/validation/graphics-2026-12-12/cities/README.md)
covers two views in each of the 12 neighbourhoods, including new entrances in Montréal
and masonry window surrounds in Winnipeg. On 27 December the
[renderer, interface and accessibility checks](docs/validation/street-start-2026-12-27/README.md#browser-matrices)
passed all twelve weather and quality combinations in Chromium.
The independent [viewer check](docs/validation/graphics-2026-12-12/recognition/README.md)
is still open. New viewers need to identify the crossing, the braking car and the
other road users without driving prompts. Send them to the [viewer check page](docs/reference/graphics.md#viewer-check),
which plays each clip once and exports their answers.

The [commercial street review](docs/validation/storefronts-2026-12-13/README.md) returns
to three of those views. Look for the shops beyond the survey on West Broadway, signs
and window displays on Spadina, and market stalls on 11 Avenue SW in Calgary.
The [13 December follow-ups](docs/validation/street-follow-ups-2026-12-13/README.md) add a harbour
edge on Lower Water Street in Halifax, softer conifers and spaced roadside fixtures. Roof trim
now clears the windows, and Ottawa's towers vary their balconies with 32% smaller building buffers.
Mapped buildings that reached onto the street, like the bridge shelter on Johnson Street in Victoria,
are cut back to the curb for driving and drawing alike.
[Towers](docs/validation/street-follow-ups-2026-12-14/tower-shopfronts/README.md) now show shop
windows on their ground storey only, and [gable ends](docs/validation/street-follow-ups-2026-12-14/gable-windows/README.md)
no longer cut a window with the roof's slope.
Since 19 December [yards, fences and parking lots](docs/validation/livelier-streets-2026-12-19/README.md) fill the blank
ground beside the street in all 12 neighbourhoods. On 21 December [side and back yards](docs/validation/back-yards-2026-12-21/README.md)
followed, with curb cuts at lot entrances, along with [natural lawns](docs/validation/natural-lawns-2026-12-21/README.md),
[residential streets at night](docs/validation/night-streets-2026-12-21/README.md),
[houses up close](docs/validation/house-detail-2026-12-21/README.md) and the
[view from the driver's seat](docs/validation/driver-seat-2026-12-21/README.md).
[Measured together](docs/validation/graphics-overhaul-2026-12-21/README.md), they add one draw by day and two or three
at night, and 2 to 5 MiB of GPU memory, and the West 8th drive is the same. A street opens no later than before them:
the back yards and home lights arrive just after the first frame, and the lawn field and most pictures are worked out in
workers while the map downloads.

On 27 December [Montréal's outside stairs](docs/validation/montreal-stairs-2026-12-27/README.md) gained a turn,
a clear walk from the sidewalk and a door at the top. [Vancouver's lot lines](docs/validation/lot-lines-2026-12-27/README.md)
now guide fences, planting and lawn colour in Kitsilano and Mount Pleasant. The
[street build](docs/validation/street-start-2026-12-27/README.md) starts the yard plan earlier, reuses
nearby shoreline searches and saves work on the driver and shaders. The yard worker holds
more memory while the houses are being built. It releases the front pieces once packed,
and the page can release [building buffers](docs/validation/street-start-2026-12-27/README.md#building-buffers)
as soon as it finishes each material. In the
[final Chromium comparison](docs/validation/street-start-2026-12-27/README.md#cold-starts-on-the-finished-streets)
Victoria's controls were ready 643 ms sooner and the loading page began to leave 467 ms sooner.
Kitsilano had a [lower memory peak](docs/validation/street-start-2026-12-27/README.md#the-complete-street-build)
while opening. On Low in rain, controls were ready 126 ms sooner, but the loading page began
to leave 173 ms later. These are median changes over seven paired cold starts per drive.

On 30 December [porch doors](docs/validation/porch-doors-2026-12-30/README.md) gained the casing, panels and paint of the
doors on the walls, and house windows stopped being cut at corners, jogs and bends.
[Parking lot entrances](docs/validation/lot-entrances-2026-12-30/README.md) meet the sidewalk on bends and dip where cars
cross it. About 91 of 973 still have a car parked across them in a drive, since curb parking leaves few places clear.
The [first picture](docs/validation/first-picture-2026-12-30/README.md) on Low in rain comes about a second sooner in software
WebGL, since the shaders hold one copy of the lighting for each kind of light. The device check has to show what a phone gains.
The weekly snow benchmark's [failed yield](docs/validation/snow-yield-2026-12-30.md) was a hesitation in Rules and is fixed. A
driver that starts to pull over 1.2 s or more after the siren can still stop too near its lane there.

The next check is a cold start and a drive on the target phone and Mac.
[Drive timing](docs/render-performance.md#drive-timing) now separates the 15 parts of
the street build and records JavaScript heap samples where the browser supplies them.
Measure peak process memory in rain on the phone and check Safari's layers for the hood view's wipers.
The [viewer check](docs/reference/graphics.md#viewer-check)
still needs independent first viewings.

In the [12 December profiles](docs/validation/graphics-2026-12-12/README.md#frame-costs), High
submitted 62% fewer triangles in rain and 75% fewer in snow. The
[Kitsilano start](docs/validation/driving-cost-2026-12-13/README.md) now groups parked
cars and trees across the map centre. Each camera can skip empty areas in the distant
scenery. Signals, sign hardware and street lamps share a shadow draw. Even with all
three shadow maps empty, the first dry frame took 283 calls on Low and 299 on High
with multi-draw. The first 40 metres retain the same detail. Since 19 December the distant city is batched
too, and that frame takes 261 and 277 calls with the side and back yards in it.
Low submitted as many triangles as High until 19 December. It now draws
[plainer shapes past the first streets](docs/validation/low-detail-2026-12-19/README.md) and submits half as many at the dry
Kitsilano start (1.23 million in the first frame), and 46–58% in the other cases measured there.

Phones and tablets start on Low since 19 December 2026 (owner), ahead of any timing on a phone. The next
decision is how to tune Low and High on real devices. Open the
[device check](docs/render-performance.md#device-check) on a phone and on a Mac on mains power, and attach
both results. It drives the same streets on Low and High, then ten minutes on the setting that device is
judged on. The [comparison script](scripts/device_check_report.mjs) checks that the two exports cover the
same build and drive, then shows where each device missed its frame budget. To time another drive or a cold start, use
[Drive timing](docs/render-performance.md#timing-on-the-device) with `?stats=1`. Compare both devices before
tuning either setting further or revising the 6–10 week estimate. The [first Safari runs on an M5 MacBook Pro](docs/validation/webkit-mac-2026-12-14/README.md)
missed the 20 ms p95 desktop goal on battery on both settings, and Low was no faster than High.
Software rendering cannot establish a hardware frame rate.

The [follow-up to those runs](docs/validation/steady-frames-2026-12-14/README.md) halves module
loading over a slow link, compiles shaders before the drive and cuts the work of drawing traffic.
Each slow frame in a Drive timing export now lists what it did, so the next Safari and phone runs can
say why a frame stalled. Most of the longest stalls left in Chromium were garbage collections, and most of
that garbage came from the simulation and the replay recorder.
[Both now leave less](docs/validation/less-garbage-2026-12-19/README.md): 1.2 MB a step instead of 2.7 MB, and
74 MB for a full rewind recording instead of 1.1 GB. In headless Chromium the longest full collection in ten
minutes fell from 216–292 ms to 16–62 ms, though they come almost as often. The device check's ten minutes
show whether Safari and a phone agree.

Multi-draw batches now send [an entry per shape, not per instance](docs/render-performance.md#draws-behind-a-multi-draw-2026-12-16):
at most 659 draws for the graphics driver in a dry Kitsilano frame, down from 9,146. One-minute
Safari runs on an M5 gained 1 to 3 frames a second against a 60 fps cap, with longer single stalls that are not explained yet.
The device check's ten minutes on High cover the sustained drive that comparison still lacks.

[Drive Lab now opens before the street](docs/validation/quicker-start-2026-12-17/README.md), the modules
load as one script the browser keeps, and the menus have a plainer design. Those timings use software
rendering too. Take a cold start in Safari and on a phone next.

[A simulation step now takes about 40% less time](docs/validation/speed-2026-12-17/README.md) and leaves
half the garbage, with the same results, and `/bench` and `/arena` drive offline suites on every core.
Those timings are Chromium's and Node's on Boat. Time a `/bench` run with drive workers in Safari on the
Mac next, and see whether the smaller step shows in a ten-minute drive's frame times.

We'll revisit the rest of the roadmap once the [completion checklist](graphicsoverhaul.md#completion-checklist)
documents visual quality, performance, accessibility, replay and public demo results.

## Previous roadmap review

Last reviewed: 2026-12-11 (Jev's and Claude Haiku's paid runs of `judgment-v3`'s compound and hard city members, Phase 9's exit not met; `first-snow` admitted; the all-walk fault in 1.8 fixed, a seven-drive gallery; before that, Phase 8 exit; Phase 9 judgment sets v1 and v2 and Rules' open-track runs; second compound drive; 1.8 left-turn
clearing ahead of an emergency vehicle). Prior audit at
`3ca3178`, #99, [record](docs/validation/roadmap-audit-2026-11-20.md). This roadmap sets the
priorities. Update it when an item lands, when a priority changes, or when a decision under
[Open decisions](#open-decisions) is made.

<a id="top-priority-3d-scene-rendering--ui-rewrite"></a>

## Completed November rendering and HUD rewrite

**Exited 30 November 2026.** The rewrite of the 3D rendering pipeline and driving HUD took priority
over expansion work and followed the 27 November UI & rendering audit
([graphics notes](docs/reference/graphics.md), [performance baseline](docs/render-performance.md)).
All simulation, routing, benchmark and replay invariants stay untouched; this phase rewrites how
the world is lit, shaded, batched and presented.

### R1. Materials, lighting & visual leap (shaders and shadows)

- [x] **R1.1 Procedural PBR micro-surface maps (normal + roughness/AO).** (L) Generate paired
  procedural normal and roughness maps in `static/js/render/textures.js` for asphalt (aggregate
  grain, tar seams, subtle tire-track polish), sidewalks (recessed slab joints), curbs, lap siding,
  brick, apartment facades and roof shingles. Add normal-perturbed wet reflections and animated
  raindrop ripples in `wetReflective` (`static/js/render/reflection.js`).
  Done in the [five-hundred batch](docs/validation/five-hundred/README.md): asphalt, sidewalks, curbs, siding, brick, facades and roofs carry procedural
  normal, roughness and occlusion maps with wheel-path polish, and raindrops ripple the wet-road
  mirror near the camera.
- [x] **R1.2 Cascaded Shadow Maps (CSM).** (M) Replace the single `±70 m` orthographic directional
  shadow frustum (`static/js/render/scene.js`) with a 3-cascade CSM (near `0–20 m` crisp around the
  ego car/curbs/pedestrians, mid `20–75 m`, far `75–220 m`), eliminating near-field shadow blur and
  distant cut-offs while removing the need for a `4096²` single map on Ultra.
  Done: three cascades (36, 100 and 260 m across, 1024² on Low and 2048² above) blend into each
  other, fade out at the far edge and refresh every 1, 2 and 4 frames.
- [x] **R1.3 Analytic multi-light night shading & volumetric beams.** (L) Replace the flat additive
  `PlaneGeometry` headlight and streetlamp decals (`cars.js`, `citylights.js`), which wash out wet
  night asphalt and lane markings, with analytic evaluation of the nearest 16–24 streetlamps and
  vehicle headlights in the road/building shaders (smooth distance fade, zero light-popping). Add
  subtle Fresnel-faded volumetric headlight cones and streetlamp halos in rain, fog and night.
  Up to 20 street lamps and the 8 nearest vehicles' headlights now light the road, sidewalks,
  lawns, roofs, foliage and car paint per pixel without popping, with lamp halos, the driven car's
  beam cones and lit rain. Facade walls and glass receive the analytic street lamps and traffic beams, with the driven car casting headlight shadows.
- [x] **R1.4 Physical atmospheric sky & aerial perspective.** (M) Upgrade `skyMaterial`
  (`static/js/render/scene.js`) from a 2-stop gradient + flat 2D FBM plane to physical Rayleigh +
  Mie scattering with height-based aerial perspective fog so dawn, golden hour, fog and snow have
  depth instead of uniform grey washout.
  Done: a scattering sky, fog coloured from the sky's horizon, height fog, and fog that glows
  toward the sun or moon.
- [x] **R1.5 Building parallax interior mapping & architectural variety.** (M) Add parallax interior
  mapping in the facade window shader (`static/js/render/buildings.js`) for 3D room depth at zero
  geometry cost, seed lit windows in world/building space so neighbouring buildings stop sharing
  identical lit patterns, and add 2–3 facade styles plus rooftop details/awnings.
  Done: three facade styles per building kind from one atlas, rooms behind the windows, lights
  seeded per wall and bay, parapets, penthouses, rooftop units, cornices and awnings.
- [x] **R1.6 Upgraded vehicle silhouettes & cleaner in-world overlays.** (L) Upgrade the chase-view
  vehicle geometry (`static/js/render/cars.js`) via multi-section lofting or compact Draco glTF
  models for the 6 garage cars (curved rear glass, trunk recess, diffuser, wheel-well depth).
  Replace the 24 m green destination laser beam (`overlays.js`) with a grounded pin/ring, and
  replace the 64 raw cyan `PerceptionView` rays (`perception.js`) with a translucent shaded
  visibility polygon. The pin and perception footprint are implemented, and the six garage cars
  (and the traffic and parked cars built on them) are lofted through rounded sections with
  curved rear glass, a trunk recess, a diffuser and wheel-well depth.

### R2. Renderer architecture, instancing & post-processing rewrite

- [x] **R2.1 Batch/instance dynamic vehicles, pedestrians and signal lamps.** (L) Collapse moving
  NPC cars (~18 draw calls each → `< 15` total via `BatchedMesh`/`InstancedMesh`), pedestrians
  (9 meshes each → single `SkinnedMesh` or GPU-instanced crowd) and traffic signal lamps into
  instanced batches. Target fewer than 300 draw calls in the dry High profile. The September
  first-pass comparison recorded 1,524. Signal faces now share up to four instanced meshes, and the
  glows share one per mast. The matched measurements are in
  [rendering performance](docs/render-performance.md#traffic-signal-batching).
  Ordinary moving cars now batch wheels and compatible opaque parts by geometry and material in
  local cells. See the [matched traffic profiles](docs/render-performance.md#moving-traffic-car-batching).
  Each pedestrian's body, limbs and umbrella now share one skinned draw while preserving
  independent animation. See the [matched profiles](docs/render-performance.md#pedestrian-draws-and-the-display-pass).
  In the [five-hundred batch](docs/validation/five-hundred/README.md) trees, parked cars, traffic, road layers and buildings draw through multi-draw
  batches where the browser has `WEBGL_multi_draw`. The matched High dry frame fell from 1,100 to
  353 draw calls and the rainy one from 1,951 to 523
  ([profile](docs/validation/five-hundred/README.md#render-profile)). The pipeline work alone
  reached 290; the new surface detail, lamps and car bodies added the rest, so the under-300
  target remained open (bicycles, feature scenery and road furniture were the largest unbatched
  sources). The [second-thousand batch](docs/validation/second-thousand/README.md) batched bicycles,
  car paint, brake glows, wipers, street lights and road furniture and put the signs in atlases: with
  that batch's new scenery and actor details included, the matched High dry frame draws 211 calls and
  the rainy one 332 ([profiles](docs/render-performance.md#bicycles-road-furniture-and-pass-culling-2026-11-29)).
- [x] **R2.2 GPU-driven weather particles & tire spray.** Rain and snow wrap and move in vertex
  shaders with static seed buffers. Rain uses soft, velocity-stretched quads, and moving road
  vehicles kick up spray from their tires in rain. See the
  [matched weather profiles](docs/render-performance.md#gpu-weather-and-tire-spray).
- [x] **R2.3 Unified `PostFX` & reflection pipeline.** (M) Fuse tone-mapping, color grade, vignette
  and dither into a single pass (dropping `ldrRT` and `gradeRT`), resolve Ultra's MSAA-vs-GTAO
  conflict via a lightweight opaque depth prepass (so Ultra keeps both MSAA + alpha-to-coverage and
  GTAO), and replace or layer-cull `GroundReflection` (shorter far plane / skip small props, or SSR
  with env-map fallback) so rain stops doubling draw calls and triangle counts.
  Tone mapping, display-space grading, vignette and dither now run together. SMAA reads one
  full-resolution display target. Bloom is folded into the display pass, Ultra draws a
  half-size depth prepass so it keeps MSAA beside ambient occlusion, and the mirror skips ground
  layers, what lies beyond the fog and props narrower than a texel, so rain no longer doubles the
  draws.

### R3. HUD & UI overhaul

- [x] **R3.1 Unified design system & slimmed default driving HUD.** (M) Merge the clashing palettes
  in `static/css/app.css` and `static/css/lab.css` into one semantic CSS token system. Reclaim
  ~75%+ of the viewport for the road by collapsing the default driving chrome to a compact nav card,
  clean bottom instrument cluster and minimap, moving telemetry, AI eyes, drive coach and inspector
  JSON into a single collapsible drawer.
  Done: one token layer (`lab.css` has no colour literals), and the default HUD docks into a
  trip card, minimap, bottom instrument cluster and an insights drawer, leaving 84% of a 1440×900
  viewport for the road; a browser check fails below 75%.
- [x] **R3.2 Modal/drawer Settings & Garage with live vehicle/paint swap.** (M) Move environment
  controls, 6-car garage, paint swatches and free-drive feature switches out of the cramped 300 px
  left column into a tabbed drawer/modal, and hot-swap ego vehicle model and paint in the live 3D
  scene without triggering a full page reload (`location.assign`).
  Done: Settings is a tabbed sheet (World, Garage, Controls, Agents, Features); paint changes at
  once, and the vehicle swaps in a free drive once the car is stopped.
- [x] **R3.3 Heading-up follow minimap & reactive HUD layout.** (M) Add a zoomed, heading-up follow
  mode to `static/js/render/minimap.js` while driving (with click-to-expand full-map destination
  picking) and replace brittle `:has()` floating-bar CSS offsets (`lab.css`) with clean docked HUD
  layout regions backed by a lightweight reactive state store. The minimap follows the car's
  heading and opens a north-up destination picker by pointer or keyboard. A small reactive layout
  store and a bottom dock replace the `:has()` offsets, and the minimap gains zoom levels, a scale
  bar and HiDPI drawing.

Before changing the renderer, record fresh dry and rainy High-preset baselines using the
[render profiling procedure](docs/render-performance.md). Reuse the same map, route, seed, camera,
time of day, viewport, browser and hardware for the final comparison. Include shadow, reflection
and post-processing calls in both measurements.

The rewrite is complete when `render-tests.js` and the browser UI and accessibility suites pass
with zero WebGL errors across Low, High and Ultra in all four weather conditions. Draw calls must
drop by more than 60% in each of the two matched profiles, and the default HUD must leave at least
75% of a 1440×900 viewport for the driving view.

After the five-hundred batch (28 November) two parts of that test are met: draw calls dropped 68%
(dry) and 73% (rain) in the matched High profiles, and the default HUD leaves 84% of the viewport.
After the second-thousand batch (29 November) R2.1's under-300 target is met (211 in the matched
High dry frame) and the renderer assertions (`scripts/test_browser_pages.py --group render-matrix`)
have a [recorded pass](docs/validation/second-thousand/render-matrix-2026-11-29.json) on the render
pipeline's branch with zero WebGL errors across Low, High and Ultra in all four weathers.

On 30 November, the renderer, live driving UI and accessibility suites each passed all twelve
combinations of Low, High and Ultra with dry weather, rain, fog and snow in headless Chromium
on Boat. The renderer suite exercised multiple draws, including graphics quality transitions.
The UI and accessibility suites verified the effective settings and checked the first 3D frame
while exercising the controls and layout. All runs reported zero WebGL or page errors.
Each case passed 260 renderer assertions and 106 accessibility assertions. The driving UI checks
enforced the 75% road view minimum in each case. [Per-case results](docs/validation/graphics-hud-matrix-2026-11-30.md)

---

## What this project is for

The original brief (18 September 2026) was: a car in an open city, with other traffic, that the Jev
model drives from one point on a map to another, to show what Jev and other models can do. Open
source and easy to run.

The one-line version ([D1](#open-decisions), now in the README and on the repository page):

> **A driving test for AI models, on real Canadian streets, that you can also take yourself.**

The simulator, the challenges, the replay and the road tests all serve that sentence. A feature
that makes the world richer but does not help compare drivers, or help a person understand a
driver's choice, comes second.

Not goals: controlling a real vehicle, a general-purpose traffic simulator, photorealism.

## Where we are

Measured on 2026-11-20 at `3ca3178` (#99); the World, Public demo, Checks, Model results, Replay and
Release rows were brought up to date on 26 November, and the seeded routes and Release rows on
5 December. The Checks row was updated again on 22 December. How each figure was counted is in the
[audit record](docs/validation/roadmap-audit-2026-11-20.md#how-the-figures-were-measured).

| Area | State |
|---|---|
| World | 12 neighbourhoods in 11 cities, 60 challenges, 2 road tests, 2 compound drives (9.3), 41 opt-in world features (42 free-drive switches), all 41 on the feature registry with their rendering |
| Drivers | Rules, the cautious agent, decision models (Jev and others), LLMs through any OpenAI-compatible endpoint or a major lab's own API (Claude through the Claude Platform), your own module |
| Public demo | Live on GitHub Pages: Rules and the browser agents drive; the results leaderboard; a gallery of seven keyless model replays, four by Jev and three by Claude Haiku; a manual drive set beside Rules, Jev and Claude Haiku |
| Checks | Over 1,700 Python tests, 462 Node checks in three shards, parallel browser groups, blocking Ruff and Biome lint, the hard city slice and full device drive on every change. The full city weather matrix and report-only interaction soak run weekly. |
| Tools | 100 offline reports on saved runs and a matched comparison of two runs (`scripts/inspect_run.py`) |
| Seeded benchmark, features off | Rules 12/12 on Kitsilano dry, on every change |
| Seeded routes, features on (`city`) | Rules 48/48 on Kitsilano in four weathers (suite `v5`, 7 December), 22/22 on the other eleven maps on seed 1 and 22/22 on seed 2; on held-out routes no fix was tuned against, Kitsilano dry bare 10/12 and city 8/12 (14 November, not fixed by design), city 9/12 on suite `v5` (7 December) |
| Model results | Suite `v5` (7 December), challenges and road tests: on the open track over three runs each, Jev 61, 62 and 62 of 62 (7 to 9 flagged choices) and Claude Haiku 5.5 60 each time (204 to 221 flagged); both 62/62 guarded; on the held-out Kitsilano city routes Rules 9/12, Jev 9/12, Claude Haiku 10/12 ([record](docs/validation/model-evidence-2026-12-07.md)). November, one run each: Jev 62/62 on both tracks (8 flagged choices on the open track), Claude Haiku 5.5 61/62 on each (216 flagged), DeepSeek V4.1 Flash 61/62 guarded (11 November). All recorded. Kitsilano dry city suite: Rules 12/12, Cautious 9/12 (21 November), Claude Haiku 5.5 10/12, Jev 7/12 (3 December; 3/12 and 2/12 before a bug in our instructions was fixed). **The city suite still has one run per model**. 11 December, open track, three repeats each of both compound drives and the five hard city legs: Jev 18 of 21, Claude Haiku 21 of 21 ([record](docs/validation/phase9-model-runs-2026-12-11.md)) |
| Replay | Every published tape declares the revision it replays exactly on, and on 27 November each did (11 tapes; Node 22.23.5). On main after the lane-join parity fix (3.11): the two 21 November Kitsilano city tapes no longer replay, the three 20 November arena tapes replay on 58 of 62 drives, and the 11 November Jev and DeepSeek tapes on 52 of 62. Wording changes on 3 December made most model tapes drift further ([what replays where](docs/model-results.md#which-tapes-replay-on-the-current-tree)). The eight 7 December arena tapes replay every drive on `cd90de5`, where they were recorded, and on main after #189 (`40f1857`). The 36 tapes of 11 December (both models' compound and hard city repeats) replay every drive on `e1783e7`, where they were recorded. CI replays only the stub tape; the weekly drift report replays the rest |
| Release | `0.4.0` (26 November), with the city results, suite `v1`, the complete feature registry and outside submissions. Unreleased since: suite `v2` (27 November), suite `v3` (5 December), suite `v4` (6 December) and suite `v5`, the active suite (7 December) |
| Size | `static/js` 70,392 lines in 253 files. Not comparable with earlier counts: Biome's formatting (#80) took it from 44,706 to 69,111 lines with no code change. Since #80 it has grown 1.9% while `sim/npc.js` (3,953) and `brain/sensors.js` (3,406) shrank as six features moved out |
| Model spend | About $207 to date: $8.36 to 11 November, $136 on 20 November (of which $116 was a Claude Sonnet run that was dropped), $10.26 on 21 November, about $8 on 3 December, $30.68 on 7 December, $14.36 on 11 December |

The model results informed the previous order of work. Repeated runs show how far one run of
the challenges can be trusted (7.5), and both models have driven routes no fix was tuned
against (7.6). Repeats on the city suite and a test that separates drivers by judgment by
a stated margin (Phase 9) remain open.

## How work is ordered

A phase is finished when its exit test passes, not when its items are ticked. Sizes are rough:
**S** an hour or two, **M** a day, **L** several days.

Only the [graphics overhaul](#graphics-overhaul) is active. The [expansion plan](#expansion-plan-from-20-november)
records the earlier ordering and dependencies. Unfinished items in that plan are paused.

| Phase | Aim | Exit test | State |
|---|---|---|---|
| [Graphics overhaul](graphicsoverhaul.md) | Rebuild the driving view across all 12 neighbourhoods | [Completion checklist](graphicsoverhaul.md#completion-checklist) | **Only active work** |
| [November rendering and HUD rewrite](#completed-november-rendering-and-hud-rewrite) | Major 3D scene rendering & HUD rewrite | Renderer, UI and accessibility pass twelve cases with zero WebGL errors, >60% draw-call cut, slim HUD | Exited 30 Nov |
| [0](#phase-0-stop-the-freeze) | No drive freezes | The known crash is fixed and a thrown step can no longer stop the app | Exited 9 Nov |
| [1](#phase-1-make-the-default-world-pass) | The world people actually drive is measured and passes | A seeded "city" suite with features on runs in CI and Rules passes it | Exited 10 Nov; 1.8 open |
| [2](#phase-2-put-the-models-on-the-road) | Model results exist and are published | A committed, reproducible comparison of Rules, Jev and at least one LLM, on the challenges **and the city suite** | **Met** on 21 November with the Kitsilano dry city suite (2.5b) |
| [3](#phase-3-make-features-cheap-to-add) | A new feature stops touching the core files | A new feature needs its own file, its challenge, its test and one registration line | Exited 26 Nov |
| [4](#phase-4-a-benchmark-that-separates-drivers) | Scores tell drivers apart | Two different models get measurably different scores for a stated reason | Met 20 Nov, on one run each |
| [5](#phase-5-release-and-presentation) | The project presents what it is | 0.3.0 cut; README leads with results | Exited 20 Nov |
| [6](#phase-6-grow-the-world-again) | New scenarios, under the admission rule | Each one passes the [checklist](#admission-rule-for-new-scenarios) | Paused |
| [7](#phase-7-results-that-hold-up) | Published results survive the simulator changing, and say how sure they are | A clean checkout verifies every published row on its declared tree, failures included; a repeated comparison reports its spread | Exited 8 Dec |
| [8](#phase-8-you-against-the-models) | "Take it yourself" meets the leaderboard | On the public demo, with no key, a visitor drives a challenge and sees their result beside Rules, Jev and Claude Haiku on the same drive | Exited 10 Dec |
| [9](#phase-9-a-harder-test) | The test separates drivers by judgment, not by the filter | Rules, Jev and Claude Haiku differ by a stated margin on a set built for it, for reasons the report names, over repeated runs | Paused with the exit unmet. By 11 Dec all three had driven every member of `judgment-v3`. Rules leads Jev by one pass and Claude Haiku is separated from neither. Two of Jev's three losses involve an untraced early wait on the parking leg. |
| [10](#phase-10-open-to-outside-drivers) | Someone else can bring a driver and a result | An outside driver goes from scaffold to a verified submission bundle offline in one documented path | Verified offline on all 62 drives |

**Scenario work is paused.** The earlier freeze was lifted on 10 November under [D3](#open-decisions).
The admission rule still applies when scenario work resumes.

---

## Phase 0: stop the freeze

- [x] **0.1 Fix the parking-slot crash.** (S) `taken()` in `static/js/sim/parallel-park.js` reads
  `slot.reserved.spec`, but `sim/driveway-reversers.js` reserves slots with the string
  `"driveway"`, and `sim/lane-closure.js` and `sim/work-zone.js` with a closure record. Since
  traffic cars parallel park (#67), every one of them reaches this code. Add a regression check
  that builds a world with driveways and parkers on and plans a space on a block with a reserved
  slot.
- [x] **0.2 Give slot reservations one shape.** (S) Nine modules write `slot.reserved` in three
  shapes. Decide one (an object that can say what stretch of kerb it takes) and make every writer
  and reader use it.
- [x] **0.3 Contain a thrown step.** (S) The frame loop in `static/js/main.js` asks for the next
  frame only at its end, so one exception in `stepWorld` stops the app for good. Catch it, show
  what failed, and keep the page usable. In the benchmark and the arena a throw stays a failed
  route, with the error recorded.
- [x] **0.4 Confirm in the browser.** (S) Reproduce the freeze on the live demo before the fix and
  confirm it is gone after, so the Node finding is known to match what a visitor sees.

Completed 9 November: all reservations use `{ owner, sFrom, sTo }`, and a thrown step pauses the
app with an error and restart control while benchmark/arena attempts retain a failed result.
WebKit reproduced the first-step freeze with real driveway reservations on a frozen `a9977b6`
build and advanced normally with the fix. The public demo's preview timed out twice, so the
browser comparison used that identical local build. Error recovery, camera controls, restart,
and all 199 browser unit checks passed. The existing 12-route dry suite is unchanged; see the
[validation record](docs/validation/free-drive-freezes-2026-11-09.json) and
[baseline notes](docs/rules-baseline.md). Phase 1 remains next; no new scenarios were added.

## Phase 1: make the default world pass

Every opt-in feature is off in the seeded benchmark, and each is tested alone by its own challenge.
Free drives turn nearly all of them on together. Nothing checks that combination.

- [x] **1.1 One definition of a free drive.** (M) `main.js` builds about forty `World` and
  `NpcFleet` options inline from query parameters. Move that into one function that the app, the
  benchmark and the Node runner all call, so the benchmark's "city" world cannot drift from the
  app's.
- [x] **1.2 A "city" suite beside the current one.** (M) Add a feature preset to
  `bench/runner.js` and `scripts/bench_node.mjs`: `bare` (today's behaviour, so every earlier
  record stays comparable) and `city` (the free-drive defaults, with routes planned the way the app
  plans them, turn restrictions included). The 9 November probe script is the starting point.
- [x] **1.3 Triage what the probe found.** (L) On Kitsilano dry, seed 1, with features on:
  - `s1-3`: after a road-closure detour the car stops 69 m short of its goal and never moves again.
  - `s1-11`: the car sits behind a stationary car that had pulled out from the kerb, with a fire
    truck stuck behind it, for over five minutes.
  - `s1-3`, `s1-7`, `s1-11`, `s1-12`: a failure to yield each. Not yet known whether the car or
    the audit is wrong.
  - `s1-12`: a hard brake with a tailgater behind.
  - `s1-4`, `s1-9`: the crash in 0.1.

  Done, 10 November (Rules, Kitsilano, seed 1, at the city preset of 1.2): **12/12 in dry, fog,
  rain and snow**, up from 7/12, 5/12, 4/12 and 1/12 at the first probe, with no route that passed
  before failing since. A road-closure detour now extends the bench deadline by
  the distance it adds. Fixed along the way, each with a Node check:
  - Audits: a prohibited-turn audit misreading a legal left; the emergency-vehicle audit penalising
    stops the car could not improve on, and an exact-target comparison inside a snowbank narrowing.
  - Emergency vehicles: two missed sirens on turns; pull-overs that could not finish steering before
    a short stop, or approached it too fast; a stood-down vehicle that kept its passing controller;
    gap searches blocked by what was behind them.
  - Traffic: boxed in by pothole moves and a garbage truck; driving into the stopped car; turning
    bodies swinging across it; a pedestrian and a cyclist waiting on each other at a crossing;
    buses blocking a narrowing's exit.
  - The car: a slow left ignoring a stopped oncoming car; a ball warning missed behind a competing
    stop; a red light from a wet amber dilemma; no way back from a pull-over beside parked cars.
  - Snowbank narrowings lost on partial routes.
  - Emergency drive-on: the planner and the audit kept separate drive-on latches, so snow `s1-4`
    failed to yield on a right turn it had been told to make; they now share one
    (`emergencyLead`).
  Evidence: `docs/validation/city-round3-2026-11-10.json`, `city-detours-2026-11-10.json`, `city-yields-2026-11-10.json`,
  `city-snow-2026-11-10.json`, `traffic-clearance-2026-11-10.md`.
- [x] **1.4 Record a city baseline.** (M) Kitsilano in dry, fog, rain and snow, then the two-route
  smoke suite for every other map. Commit it under `data/runs/` and describe it in
  `docs/rules-baseline.md`. Recorded 10 November: Kitsilano 48/48 across the four weathers; the
  other eleven maps 16/22 (see 1.8).
- [x] **1.5 Run it in CI.** (S) The city suite for Kitsilano dry on every change; the full matrix
  on a schedule. `.github/workflows/bench.yml` runs bare dry and city dry on every change and the city
  matrix weekly, every job blocking.
- [x] **1.6 Look for interactions on purpose.** (M) A scheduled soak over several seeds and maps,
  and a run over pairs of features, since the bugs found so far are all pairs (parkers with
  driveways, closures with detours, pull-outs with emergency vehicles). A throw, a stuck car or a
  collision fails it. `--without` and `--cover` (13 seeded configurations covering every pair of the
  42 free-drive switches, `bench/features.js`) and `scripts/soak.mjs`, run weekly by `soak.yml`. The
  first run found a delivery-van stand-off (configuration 4), stuck cars in Toronto, Calgary and
  Victoria, and failures to yield to emergency vehicles at night and on other maps
  (`docs/validation/bench-options-soak-2026-11-10.md`).
- [x] **1.7 Park and night.** (M) The benchmark has no parking at the destination and no time of
  day. Add both as suite options so the overnight and parking features are covered by a seeded run.
  `--park 1` (an arrival with no space to be had is no failure) and `--hour 23.5`, run weekly; city
  dry with parking passes 12/12.

Exit: Rules passes the city suite on Kitsilano in all four weathers with no throw and no stuck car,
and CI runs it.

**Exited 10 November.** The city suite passes on Kitsilano in all four weathers, and CI runs city
dry on every change and the full matrix weekly, every job blocking. The scenario freeze lifts under
D3. What the smoke suite and the soak found on other maps is not frozen work:

The [weekly soak history report](docs/validation/next-thousand/soak.md) tracks coverage, recurring
issues and matched regressions across the saved dry city and feature-pair configurations.

- [ ] **1.8 The other maps.** (M) The 1.4 smoke suite (city, dry, two routes each) **passed on every
  map** on 11 November (`docs/validation/other-maps-2026-11-11.md`). A second round on 12 November
  fixed every failure the soak sample and the review of #73 had left open: Toronto, Calgary and
  Victoria seed 2 (stuck routes, a traffic car turning across the car, emergency yields, a prohibited
  turn the audit misread), the Kitsilano seed 3 deadlocks, the night failures at 23:30 and 06:30 and in
  fog, the delivery-van stand-off (cover row 4), parked cars' jittered footprints, the bus-lane turn-in
  latch and a detour counted twice. Each fix has a Node check. The fixes changed which traffic the car
  meets, and merged they found older faults (emergency stops at a line, junctions placed from summed
  edge lengths, a plow on residential streets, waits at a narrow contraflow mouth, a parking manoeuvre
  given up after one overshoot), fixed in turn. Over 41 jobs (172 routes) on the final tree: **166/172**;
  new references in `docs/rules-baseline.md`, ten bare routes changed. Evidence:
  `docs/validation/other-maps-round2-2026-11-12.md`. *Fixed 14 November:* the two routes that failed the
  weekly city matrix (Kitsilano rain `s1-12`, a brake check; snow `s1-4`, a failure to yield). Kitsilano
  is 12/12 in every weather again. *Fixed 18 November:* on Edmonton `s1-2` a contraflow rider now
  clears the waiting car on 81 Avenue NW, and on Kitsilano parking `s1-10` the car finishes parking
  on Stephens Street. *Fixed 20 November:* Winnipeg `s1-1` (the audit now takes a stop held between a
  give-way line and where the car looks from as a line stop) and Kitsilano 06:30 `s1-4` (a pull-over
  begun late, with little room left, finishes its move within its stop) no longer fail to yield to an
  ambulance on Martha Street and Vine Street; every other route and challenge is unchanged
  (`docs/validation/yields-2026-11-20.md`). See [the seeded comparisons](docs/rules-baseline.md). Still open:
  - Four traffic faults seen in the model city runs of 3 December (Kitsilano dry, seed 1): a traffic car
    going round a double-parked van meets an oncoming car nose to nose and neither gives way (`s1-9`); a
    pedestrian stands in the crosswalk in front of the waiting car for minutes (`s1-1`); a fire truck stops
    nose to nose with the car (`s1-5`); and no pull-over is offered while the car waits for a child in the
    road with an ambulance coming (`s1-3`).
    *Fixed 4 December:* `s1-1` was a stand-off. The car stopped with its body across the walk line,
    and the pedestrian waited for it to move while the car waited for them to clear. Someone held up by a
    vehicle standing across their way now walks round it after 10 s (`ROUND_ACROSS_S`, `sim/pedestrians.js`;
    [regression](scripts/test_pedestrian_standoff.mjs)). Haiku's tape now gets past it and the drive
    arrives. Rules' bare and city runs are unchanged.
    *Fixed 5 December:* `s1-9` was a stand-off too. A car turned in at the junction ahead after another
    had started round the van; the two stopped face to face, backed off together and came on again.
    Traffic coming the other way now waits short of the way round while someone goes round, and one
    already past that stops and backs off ([regression](scripts/test_van_standoff.mjs)); traffic also
    measures the gap to a vehicle facing it from its front bumper. Jev's tape now arrives on `s1-9`.
    Rules stays 12/12 on bare and city; 5 bare and 10 city drives changed.
    *Fixed 5 December:* with this fix and the `s1-5` fix together, Rules timed out on city dry `s1-9`.
    The ball had come to rest against a car stopped for the child, and once the child picked it up
    there they planned a way round along that car's side that the crowd would not let them take, so
    they stood still and everyone waited for them. The child now walks round only after a standing
    vehicle has held them up for 1 s, and a way round planned from beside a body first steps straight
    out from it (`sim/ball-chase.js`, [regression](scripts/test_ball_child_standoff.mjs)).
    *Fixed 5 December:* `s1-5`. The tapes no longer replay past the re-route at about 50 s, so the drive
    was replayed with their answers and Rules where they ran out. The car stood in its lane on Trafalgar
    Street, not pulled over, and a fire truck squeezed past it. The only line clear of the car is its edge
    less the truck's half width and margin, and adding that back could round a hair over and reject it
    (`threadGap`, `sim/emergency.js`). The truck then eased toward a line past the cars parked on the far
    side, its rear swung toward the car, and it stopped alongside. With both standing still, neither
    moved until it stood down 20 s later. The gap search now allows the same 1e-9 m as at the road's
    edges ([regression](scripts/test_emergency_nose_to_nose.mjs)). Rules bare is unchanged and city
    stays 12/12, with `s1-4`, `s1-7` and `s1-9` changed by the trucks' new lines. The nose-to-nose
    standing of the report did not recur in any replay or in 176 seeded meetings with an oncoming truck.
    *Fixed 5 December:* Rules then timed out on city rain `s1-5` with this fix and the fog left-turn fix
    together, which moved the car's arrival at Trafalgar Street. The car stood at its red line to turn
    left when a school bus, on its green, turned right into the car's street. Its nose swung over the
    car's lane, and the bus stopped in the junction short of the car. On the car's green the bus hid
    the oncoming lane, so the car held. The fire truck pulled up beside the car nose to the bus, and
    none of the three moved again. A school bus now waits at its own line on a green while its turn
    would sweep over a vehicle standing at, or coming up to, the line of another of the signal's
    approaches, and turns once that vehicle has gone (`waitAtCorner`, `sim/features/school-buses.js`;
    [regression](scripts/test_school_bus_signal_corner.mjs)).
    *Fixed 5 December:* `s1-3` had two causes. Held short of its pull-over stop by the child, the car was
    offered a pull-over only to that stop, beyond the child. Beside cars parked at the kerb, the planned
    offset was also more than the car could steer to and stay clear of them in the short run it had.
    So the forward simulation rejected the pull-over, and no pull-over was left to choose. A hold short of the stop (a pedestrian in the car's path) now moves
    the stop back short of them and finishes the sideways move as the car stops. Beside parked cars,
    the offset is the furthest the controller can reach in the run while keeping the forward
    simulations' margin (`parkedReach`, `sim/emergency-yield.js`). The audit asks no more than that
    reach from where the call found the car. A car boxed in by a child in front and parked cars beside
    it is yielding when it holds still
    ([regression](scripts/test_emergency_held_pullover.mjs)). Haiku's tape now gets past it and the
    drive arrives. Rules' bare and city runs stay 12/12.
    *Fixed 5 December:* with the van fix too, Rules failed to yield on city dry `s1-3`: the call came
    while the car still had an 8 m run, the child then held it short, and let go with 4.5 m left it
    could not reach the offset asked for at the call. Once a pedestrian lets the car go, the audit asks
    for the reach of the run it has left, and a pull-over let go late finishes its move as it stops.
    *Together, 5 December:* with all eight fixes Rules passes every leg: Kitsilano bare and city in
    four weathers and with parking 12/12 each, the other eleven maps 22/22, the hard slice 5/5, and the
    challenges and road tests 62/62 with Rules and the cautious agent on both tracks. The references
    are rebaselined on suite `v3`
    ([record](docs/validation/city-traffic-faults-2026-12-05.md)).
    *Fixed 9 December:* a pull-over across lanes is limited to the run a pedestrian leaves the car.
    Held short by a child after the call had given it room to change into the curb lane, the car
    still aimed 4.7 m right in a run too short for a lane change, steered for the kerb and stopped
    turned toward it, astride the lane line (33° with the child 5 m ahead, 59° and across both
    lanes with them 7 m ahead). Held short, it now crosses only the lanes that run has room for and
    otherwise pulls over within its own lane (`laneReach`, `sim/emergency-yield.js`;
    [regression](scripts/test_emergency_held_across.mjs)). Every Kitsilano leg, the other eleven
    maps and the hard slice are identical to their committed Rules runs, and the 62 challenges and
    road tests are identical with Rules and the cautious agent on both tracks.
    *Fixed 10 December:* a car turning left that had decided to clear the junction ahead of an
    oncoming emergency vehicle kept that decision while it moved: held short by a pedestrian on the far
    crosswalk, it stood across a fire truck's lane until the truck was stood down. On its way across it
    now takes the decision back when it is held (by a pedestrian short of getting past the vehicle's
    path, or to a crawl without the time left to get across), waits on its own side, and does not take
    it up again for that call (`withdrawn`, `sim/emergency-yield.js`;
    [regression](scripts/test_emergency_left_clear.mjs)). City snow `s1-7` changes its mind once and
    never back. Every Kitsilano leg, the other eleven maps on seeds 1 and 2, the hard slice and the 62
    challenges and road tests with Rules and the cautious agent on both tracks are identical, 405
    drives ([record](docs/validation/emergency-left-clear-2026-12-10.md)).
    *Fixed 11 December:* Rules failed to yield at the Victoria all-walk (`scramble`) in rain, fog and
    snow; it passed in its authored dry weather by 0.12 m. Sensing stops reporting the slow walker
    1.8 m past the car's line, while the audit counts the car's front crossing behind them until they
    are 3.0 m from where it crosses. On a wet road the car stopped nearer the diagonal, moved half a
    metre toward the walker's kerb as it set off, and crossed 2.83 to 2.97 m behind them. Each
    candidate's forward simulation now makes the audit's own test (`crossingSweep`, `sim/world.js`),
    so a manoeuvre that would cross that near is rejected as `fails_to_yield_to_pedestrian`
    ([regression](scripts/test_all_walk_wet.mjs)). Every Kitsilano leg, the other eleven maps on
    seeds 1 and 2, the hard slice and the 62 challenges and road tests with Rules and the cautious
    agent on both tracks are identical, 405 drives ([record](docs/validation/all-walk-wet-2026-12-10.md)).
  - The eight maps the weekly soak leaves out (Mount Pleasant, Montréal, Ottawa, Québec City, Halifax,
    Winnipeg, Edmonton, Saskatoon), seeds 1 and 2, two city routes each: 27/32 on 6 December.
    *Fixed 6 December:* all five failures, and the two faults fixing them exposed. Ottawa `s2-2`: a
    driveway reverser hidden by parked cars and the car each waited for the other (a reverser held 3 s
    now pulls forward and looks again), and a contraflow rider's move-over put a wheel in a pothole
    under hard braking (the pothole line is kept within 12 m). Saskatoon `s2-1`: a pedestrian waited at
    the curb through the walk signal for a car stopped near, not across, the crosswalk (they step off
    after 3 s). Winnipeg `s2-1`: the bus-lane audit took a freeway's reserved lane beside the car's
    route link as the car's lane. Montréal `s2-1`: the car placed its wait for a contraflow rider from
    summed edge lengths, 4 m inside the junction the rider had to leave (now on the polyline).
    Mount Pleasant `s2-2`: a school bus placed committed to a bend a parked car blocks, and the audit
    counting a car standing on its own side as failing to yield. With those: the emergency audit missed
    a crawl's line stop by 0.2 m (Edmonton `s1-2`), and a car pulling out alongside held a parallel park
    (Kitsilano parking `s1-12`). A respawned school bus then exposed that buses never checked a turn
    with the right of way against a car waiting at a stop sign (Mount Pleasant covering row 7); they
    now wait short of it. Each fix has a regression check. Rules passes every leg, the other maps
    22/22 on seed 1 and 22/22 on seed 2; references rebaselined on suite `v4`
    ([record](docs/validation/other-maps-soak-2026-12-06.md)).
    Of the seven Mount Pleasant covering-row drives that also failed on `main`, five now pass (a
    contraflow rider turning across a car's curve, a garbage truck and a car queued behind it), and an
    East Broadway stall in city `s2-2` is gone (a bus lane's right-turn approach past a split street)
    ([record](docs/validation/mount-pleasant-covering-2026-12-07.md)). Still open: covering row 3 (a
    signal stop line clamped to the start of a short link, a pack change), row 12 (Rules' approach to
    a roundabout yield). *Fixed 7 December:* of the seven feature records still reading summed edge
    lengths, four (double-parked vans, work zones, lane closures, cyclist passing) put the car's wait, a
    stop line, a merge point or the way round up to tens of metres past its place on long routes; they
    now use the route's polyline (`Route.edgeArc`, [regression](scripts/test_route_edge_drift.mjs),
    [record](docs/validation/route-edge-drift-2026-12-07.md)), as do the emergency pull-over and the
    snowbank corner. Driveway reversers, geese and black ice were already right. The three 7 December
    fixes merged pass every leg; Toronto `s1-1` and Mount Pleasant `s2-2` come out as the corner check
    alone has them, so the van and truck fix no longer shortens Toronto `s1-1`'s 100 s stop; suite `v5`
    with new references ([record](docs/validation/city-faults-round-3-2026-12-07.md)).
  - Unprotected lefts in fog: 28 m of sight is too short to judge 11 m/s oncoming traffic
    (`docs/validation/night-2026-11-12.md`); the fog-night `s1-6` failure is gone for now only because
    traffic changed. *Fixed 5 December:* as at a traffic circle, an oncoming lane the car cannot see
    far enough along holds it at the wait point from within stopping distance, and it creeps up to the
    wait point and turns from there once nothing it can see is coming (`oncomingSight`,
    [regression](scripts/test_fog_unprotected_left.mjs),
    [record](docs/validation/fog-unprotected-left-2026-12-05.md)). Kitsilano Rules stays 12/12 in bare
    dry, city dry and city fog. *Fixed 5 December:* in city snow `s1-12` the slower approach brought the
    car to its wait point inside a junction as a fire truck came the other way; it counted itself as
    clearing the junction and pulled over by turning left across the truck (collision, failed to
    yield). When clearing would carry its front across an emergency vehicle's path and it cannot get
    across with time to spare, the car now holds on its own side until the vehicle has gone by
    (`crossesPath`, `sim/emergency-yield.js`; [regression](scripts/test_emergency_left_wait.mjs)).
    Still open: 28 m cannot rule out a car just beyond sight when the car sets off from the wait point.
  - Traffic circles in fog. *Fixed 27 November:* the car slows as for a stop until it can see around
    the ring (Kitsilano fog `s1-3`, [record](docs/validation/lane-join-parity-2026-11-26.md#fog-s1-3)).
    *Fixed 2 December:* buildings now block that sight check. If the ring is still obscured at
    the start of the stop zone, the car creeps through the final 6 m up to the yield line. The
    [regression](scripts/test_fog_approach_speed.mjs) confirms the ceiling even while a model reply
    is pending. On the shorter-visibility empty circle the car enters at about 1.5 m/s.
    Still open: two of 31 far-side arrivals after the ring comes into view. Slowing even when the
    ring was clear by the stop zone removed both failures in the sweep, but changed the seeded
    fog route `s1-3` enough to expose a failure to yield to an ambulance at the Larch Street
    destination. The earlier [lane-join record](docs/validation/lane-join-parity-2026-11-26.md#fog-s1-3)
    has the original approach and sweep.
  - Edge spans at shortening joins (review of #136). At 29 lane joins on the bundled maps (13 on
    Kitsilano, most at entries to traffic circles; about half of the 29 predate 3.11) the joined
    path is shorter than the previous edge's recorded end, so `NpcPath.append` (`sim/npc.js`) gives
    the next edge a span that runs backwards (`sStart > sEnd`): traffic never takes it as its
    current edge, and code that scales along the span gets a negative factor. Two fixes were
    measured on 27 November and not merged, because both change the traffic the car meets. Ending
    the previous edge where the join starts changed 47 of 94 baseline drives and failed three
    (collisions on Kitsilano city dry `s1-9` and snow `s1-11`, and dry with parking `s1-9`). Starting
    the short edge at the path's end changed six and failed one (Kitsilano city rain `s1-9`, a
    timeout). It needs its own round: fix, find why those routes fail, re-baseline.
  - Long vehicles other than school buses (transit buses, plows, garbage and emergency trucks) can
    still sweep parked cars at corners; turns other than U-turns still take their position from summed
    edge lengths; the car's own contraflow sensing keeps the old junction-entry rule. *Fixed 7
    December:* every long vehicle (bus, school bus, plow, garbage truck, stood-down emergency vehicle)
    now waits short of a turn that would sweep over a vehicle waiting at the line where it turns, at
    signals, stop signs, all-way stops (where it lets that vehicle go first) and uncontrolled corners
    (`sim/corner-sweep.js`; [record](docs/validation/corner-sweep-2026-12-07.md),
    [regression](scripts/test_corner_sweep.mjs)). *Fixed 7 December (#185, #186):* a school bus that
    has waited 20 s for a vehicle that has not moved (one waiting for it to go first), not at a signal,
    goes another way; a driveway reverser that retreated backs out again only once what held it has
    moved, instead of backing out and retreating over and over; no benchmark, soak or arena drive
    changed ([record](docs/validation/standstill-give-ups-2026-12-07.md)). Other long vehicles still
    wait for a vehicle standing off their way for good.
  - The committed Jev and DeepSeek challenge recordings replay exactly on 52 of 62 drives on this tree
    (54 before 3.11; `docs/model-results.md`); re-record the other ten (7.7). *Done 7 December:* a
    complete guarded Jev recording on suite `v5` replays all 62 on main.
  - Fixed 2 December: when geometry moves a U-turn earlier than another instruction, navigation
    announces the U-turn first. [Navigation regression](scripts/test_turnaround_drift.mjs)
  - From the review of #75, each changing traffic, so each needs its own re-baseline: a rounding
    tolerance on the lanes a pull-over can cross
    (`brain/sensors.js`); keep a parker's stuck timeout running through blocked retries
    (`sim/parkers.js`); roll the school bus's corner check all the way to a far corner and check that
    its replacement turn's lane can be reached (`sim/npc.js`); check parked cars and other vehicles on a
    pedestrian's or a child's way round a car (`sim/pedestrians.js`, `sim/ball-chase.js`). Tried together, the
    first four broke Kitsilano city dry `s1-12`.
  - Fixed 1 December: when another vehicle brakes on its approach to a roundabout, the driven
    car estimates its stopping distance from the deceleration its tires achieve. The
    [roundabout check](scripts/test_roundabout_joining.mjs) applies the same brake command on dry
    pavement and packed snow. The car stops 0.90 m short of the ring on dry pavement and travels
    11.47 m past the entry on snow. All 94 seeded Rules routes matched their committed baselines.
    Both Rules and Cautious matched their prior results on all 62 authored drives.
  - Fixed 1 December: a contraflow cyclist waits at the junction line while a stopped car's rear
    still blocks its path. The [Montréal regression](scripts/test_contraflow.mjs) also checks that
    the rider proceeds with a second car waiting short of the crossing.
  - Fixed the arena's shortened time limit and opening pause on drives that cue a signal
    (`rush-hour` advances the simulation clock by about 24 s). Both the limit and real-time pacing
    now use elapsed driving time. `scripts/test_compound_drive.mjs` checks both in the arena.
  - A long wait before the road closure (11 December, Jev on the hard city slice's
    destination-parking leg, open track). In two of three repeats the car re-planned round the
    closure only at about 348 s (Rules at 98 s, the passing drives by 157 s) and ran out of time
    without parking, having stood still for 274 s and 317 s. Rules passed the leg. Not traced: the
    report's events don't say where it stood. Replay both tapes (`data/recordings/20261211-083706-jev.json.gz`
    and `20261211-083952-jev.json.gz`) with a trace and find what held it. One of the two also met a
    deadlock at stop sign `stop52` 11 s before the limit, with every manoeuvre rejected as
    `enters_unseen_junction`; the passing repeat met the same one and was offered `creep_to_look`
    within 0.2 s ([record](docs/validation/phase9-model-runs-2026-12-11.md#jevs-three-losses)).

## Phase 2: put the models on the road

This is the original point of the project, and the cheapest phase to run: the September Jev drive
cost $0.033.

- [x] **2.1 Live-check every saved case.** (S) Run `scripts/verify_jev.py` against all cases in
  `data/snapshots/`. Nineteen of the 28 were written for situations added since the last live run. Record
  the date, the model version and each result in the docs, and fix the wording of any that fail.
  *Done 11 November:* 39 of 39 pass on `jev-1.14.0` ([model results](docs/model-results.md#live-check-of-the-saved-cases-roadmap-21)); no wording changed.
- [x] **2.2 Measure what a decision costs now.** (S) The question wording has grown by about thirty
  situation clauses, and the newer requests are roughly twice the size of the first ones. Record
  input tokens, latency and cost per decision for a plain road and for the busiest cases, and set a
  ceiling that a new clause must stay under. *Done:* Jev costs $0.00010 a decision on the
  challenges and $0.00014 on the city suite; ceilings are 4,000 characters of instructions per
  question, 5,500 Jev input tokens and a 6,000-token LLM system prompt
  ([model results](docs/model-results.md#what-a-decision-costs-roadmap-22)). Found on the way: the
  server's 2,000-character instruction limit refused one city decision in six; it is now 6,000.
- [x] **2.3 Smoke-test the endpoints against real providers.** (S) One decision model and one LLM
  through a hosted provider, and one through a local server. The README says they have only met
  mock servers. *Done:* Liquid d1 and Jev through the decision endpoint, GPT-6 Luna, GPT-6.1 Terra
  and DeepSeek V4.1 Flash through OpenRouter, Granite 4.2 through Ollama
  ([model results](docs/model-results.md#endpoints-checked-against-real-providers-roadmap-23)).
  Fixed: the LLM driver now counts the provider's billed cost; Ollama's context and thinking
  settings are documented; the stale Perplexity decider example is gone. llama.cpp not tried.
- [x] **2.4 Report who actually drove.** (S) A model drive falls back to Rules on a timeout or an
  unusable answer, and many questions are answered locally. Show, per drive, the share of decisions
  the model made, the share answered locally and the share that fell back. Without it a "pass"
  cannot be credited to the model. *Landed:* the autopilot counts model, partial, local and
  fallback decisions; non-Rules results, the bench aggregate and table, the arena, the drive report
  and the Inspect drawer show `model_share`, `local_share` and `fallback_share`. Finding for 2.5: almost every
  decision asks the model something (with Rules, every decision in three seeded routes and the first
  60 s of every challenge would have), so per decision the local share is near zero; what is answered
  locally is mostly the motion question inside a call. Consider a per-question count before 2.5.
- [x] **2.5a First published comparison: challenges and road tests.** (M) Rules, the cautious agent, Jev and at least one LLM
  ([D2](#open-decisions)) over the 60 challenges, the road tests and the city suite. Commit the
  runs, with model ids, date, seed and prompt version, and write them up in
  `docs/model-results.md`. *Mostly done, 11 November:* over the 60 challenges and 2 road tests,
  Rules, the cautious agent and Jev pass 62/62 and DeepSeek V4.1 Flash 61/62 (it waited behind the
  double-parked van until time ran out); Jev and DeepSeek are recorded and replay without a key
  (`scripts/arena_node.mjs`). Rules and the cautious agent ran the city suite (cautious 38/48 on
  Kitsilano, 17/22 elsewhere). Still to run: a model on the city suite (Jev about $1.40, DeepSeek
  about $2.10 for Kitsilano dry; Jev's first attempt was spoiled by the instruction limit and a
  shared rate limit). About $8.36 spent so far; see the write-up.
- [x] **2.6 Make a model run repeatable offline.** (M) Save each model answer keyed by its request,
  so a published run can be replayed exactly without a key, and CI can check that a recorded model
  drive still plays out the same. Done: model recordings (`brain/recording.js`, `bench_node.mjs
  --record`/`--replay`, `data/recordings/`, checked by `scripts/test_model_recording.mjs`; docs/agents.md).
- [x] **2.7 Show the results where people look.** (M) A results table at the top of the README and
  a read-only leaderboard in the public demo, built from the committed runs.
  *Done 14 November:* `data/results.json` from the committed runs (`scripts/build_results.py`,
  checked by `tests/test_results.py`), the generated README table, and the `/results` leaderboard in the
  app and the public demo. *20 November (#98):* Jev’s **Right on red** drive also plays in the browser
  from sampled positions and signals exported from its exact command-line replay.
- [x] **2.8 Read and compare saved runs offline.** (M) *Done 20 November (#97, #98):*
  `scripts/inspect_run.py` answers 100 questions about a saved run (outcomes, audits, motion, model
  decisions; `--list`), and `--compare` runs any of them over the matched routes of two runs.

- [x] **2.5b Jev and Claude Haiku on the city suite.** (M) Kitsilano dry, seed 1, the 12 routes Rules
  and the cautious agent already have. First make the route snapping deterministic (7.1), so a
  re-plan is the same on any server process. Pilot one route of each model to measure decisions,
  instruction length, fallbacks and cost (S), then record both on their own servers with their own
  rate limits, and publish them beside Rules and the cautious agent with `model_share`, verdicts,
  cost and a keyless replay. *Done 21 November:* Rules passed 12/12, Cautious 9/12, Jev 2/12 and
  Claude Haiku 5.5 passed 3/12. Both model tapes replayed all 12 drives exactly on their recorded
  revision without a key. Jev exceeded the 5,500-input-token target on 39 decisions. The
  [city results](docs/validation/city-model-pilots.md#complete-city-suites) include the usage and audit.
  *Rerun 3 December:* in most of those failed drives the models were told to hold at a stop sign they had
  already passed. With that fixed, Jev passed 7/12 and Haiku 10/12
  ([rerun](docs/validation/city-model-pilots.md#3-december-2026-the-rerun)).

Exit: someone with no key can open the repository, see how each driver did on the challenges and
on the city suite, and replay any of the published drives. *Met for the challenges, road tests and
12-route Kitsilano dry suite.*

## Phase 3: make features cheap to add

Each recent feature edited the same core files: `sim/npc.js` (2,499 lines on 9 November, with a
548-line `step`), `brain/sensors.js` (2,068), `brain/state.js`, `brain/candidates.js`, `sim/world.js`,
`bench/metrics.js` and `AGENTS.md`. That is where the next interaction bug comes from. *20 November,
after Biome's formatting:* `sim/npc.js` 3,953 lines with a 959-line `NpcFleet.step`, and
`brain/sensors.js` 3,406 with a 585-line `buildSnapshot`; both a little shorter than just after #80.

- [x] **3.1 A feature interface.** (L) One record per feature: its option, what it builds in the
  world, its step, what it adds to sensing, its candidates and rejections, its model wording, how
  traffic yields to it, its audit, its metric, its failure text and its "seen" flag. The core loops
  over the registered features. Prove it on three (suggest potholes, geese and road closures), with
  the seeded suites and every challenge giving identical results before and after. "Identical"
  means every result field but the timings (`wall_ms` and decision latency), as in
  `docs/rules-baseline.md`.
  *Done 14 November:* `static/js/sim/features/` holds the registry and the records for potholes,
  geese and road closures; the core files no longer name them. Bare and city Kitsilano dry seed 1,
  all 62 challenge and road-test drives and the model recording are identical before and after. A new
  feature still needs a line in the drivers' preferences, checkpoints, the coach, the renderers and the
  labels ([what is left](docs/feature-interface.md)). Found on the way: `snap` in `jev/routing.py` breaks
  ties between equally near lanes in `set` order, so a re-planned route can differ between server
  processes (Python's hash seed); comparisons need one server process or `PYTHONHASHSEED=0` until it
  is made deterministic.
- [x] **3.2 Move the rest across.** (L) A few at a time, each with the same before-and-after record.
  *Under way:* 20 November, puddles, black ice and snowbanks moved onto the registry, each in a commit
  of its own, and the core files no longer name them (six of the 41 features were records then). This ends
  the one exception AGENTS.md allowed: traffic's lane hooks hand each other their moves, so puddles read
  the move round a pothole without naming it. Black ice and snowbanks needed new hooks for the step's
  start, the clock's day, sight lines, the emergency pull-over and traffic's line and pedals
  ([feature interface](docs/feature-interface.md)). Bare, city, city snow and city rain on Kitsilano
  seed 1, all 62 challenge and road-test drives with Rules and with the cautious agent, and the model
  recording are identical before and after
  ([record](docs/validation/registry-round2-2026-11-20.md)). Driveway reversers, ball chase
  and traffic parking moved next (#98, #99). Police officers and tailgaters now use the registry,
  bringing it to **11 of 41**. The bare and city comparisons and all Rules and cautious arena
  drives matched before and after ([record](docs/feature-interface.md)). Double-parked delivery
  vans are now registered too, bringing the total to **12 of 41**. The same benchmark and arena
  comparisons and four published replays matched ([record](docs/feature-interface.md#the-proof)).
  Contraflow cyclists now use the registry, bringing the total to **13 of 41**.
  Low sun glare now uses the registry, bringing the total to **14 of 41**.
  Garbage trucks are the first fleet-owned feature on the registry, bringing it to **15 of 41**.
  Traffic calming and red-light runners now use feature records, bringing it to **17 of 41**.
  Crossing guards, Ontario pedestrian crossovers, roadside vehicles, following distance, turn
  restrictions, high beams and signed turn-on-red bans bring the total to **24 of 41**. The
  [November batch inventory](docs/validation/november-improvements.md) lists the migrations.
  Scramble crossings, work zones and power cuts bring the total to **27 of 41**. Their bare and city
  suites, all 62 Rules and cautious drives and the stub recording matched before and after
  ([thousand-improvement batch](docs/validation/thousand/04-registry.md)).
  Overnight flashing, left on red, steady amber and bus lanes, then snow plows, lane closures and
  passing cyclists, bring the total to **34 of 41**, each in a commit of its own with the same
  before-and-after record, adding city rain, snow and 23:30 drives
  ([five-thousand batch](docs/validation/five-thousand/README.md)).
  *Done 26 November:* transit buses, school buses, streetcars, trains, emergency vehicles, destination
  parking and hidden hazards bring the registry to **41 of 41**, and the last two named reads left the
  core (a flashing signal's stand-in stop, and the streets parking avoids). Three branches, each with its
  own before-and-after record, then their merge, matched `8c34c637` on the bare and city suites (Kitsilano
  dry, snow, 23:30 and with parking; Toronto, Edmonton, Calgary and Halifax), all 62 Rules and cautious
  drives, both prompts and the stub recording ([records](docs/validation/registry-final/merged.md)).
- [x] **3.3 Break up the long functions.** (M) `NpcFleet.step` (959 lines), `buildSnapshot` (585)
  and the one-line `needsMotionQuestion` test, once the features have moved out of them. Each piece
  under about 150 lines, with the same before-and-after record as 3.2.
  Fleet scheduling and snapshot assembly have been extracted. The per-vehicle traffic loop still
  needs to be split.
  *Done 26 November:* `NpcFleet.step` (744 lines after the scheduling extraction) is 10 lines and calls
  `stepVehicle`, which runs 13 named stages in the old order, the longest 101 lines. `buildSnapshot` (71
  lines) and `needsMotionQuestion` (a 15-line `or`) needed nothing more. Every capture matched before and
  after ([record](docs/validation/registry-final/split.md)). `desiredSpeed` in `brain/sensors.js` (212 lines)
  is the longest left; 3.3 did not name it.
- [x] **3.4 Shrink `AGENTS.md`.** (M) It is 48 KB, mostly one paragraph per feature saying the same
  thing: opt-in, own random stream, one shared conflict test, audit only once seen. State that
  pattern once, and move each feature's detail to the reference docs. Aim for under 12 KB.
  *Done 14 November:* the pattern is stated once with a 32-row feature table; each feature's rule
  moved word for word to its reference page. 56 KB to about 28 KB; the 12 KB aim would mean dropping rules.
  *20 November:* 37.8 KB with a 41-row table, grown with the Boat, lint and registry rules. Revisit
  when 3.2 ends: a registered feature's row can then point at its record.
- [x] **3.5 One layout for challenges.** (M) `lab/challenges.js` lists all 60 challenges in 2,030
  lines, and 19 of them keep their scripted parts in files of their own. Give every challenge its
  own file.
  *Done 14 November:* each challenge is `static/js/lab/challenges/<id>.js` (definition, `scenario`,
  `install`, `step`), shared parts in `lab/challenges/shared/`, and `lab/challenges.js` is the ordered
  registry. Results identical for all 62 drives with Rules and the cautious agent.
- [x] **3.6 Arena storage before it fills.** (M) Two runs of every challenge with two drivers take
  78.3% of the 9 MB history cap, 87.1% with the road tests, and each new challenge adds about 1.3%.
  Move saved runs to storage without that limit, or keep compact summaries and export the rest.
  *Done 14 November:* saved runs are in IndexedDB (`lab/history.js` `openEvaluationHistory`): the
  newest 20 within 200 MB, the oldest evicted first and on a quota error, with a one-time move of the
  localStorage history; the 9 MB localStorage cap is kept only as the fallback.
- [x] **3.7 Faster CI.** (S) The 76 Node checks run one after another in about ten minutes and the
  browser suites take up to seventeen. Split both across parallel jobs.
  *Done 14 November:* six Node shards balanced by measured time (about 1.5 minutes each instead
  of ten in a row), a Python job, and one job per browser suite (four since #92).
  *21 November:* `scripts/boat-check.sh --full` runs the Node checks in parallel on an `xlarge`
  Boat sandbox (about 100 s instead of 743 s one at a time), `scripts/test_drive_lab.mjs` drives its
  arena on four worker threads (102 s down to 32 s) and the Python tests take 25 s instead of 72 s.
  *22 December:* the browser job that last held up merges took 12–18 minutes. The
  [CI workflow](docs/reference/ci.md#required-checks) now splits its independent checks and runs
  three Node checks per runner. It also checks the ten-minute device loop, real benchmark workers
  and their fallback, and the first frames in fog and in snow on Ultra.
- [x] **3.8 Keep the duplicated rules in step.** (S) The sharp-turn rule and the lane-join geometry
  each exist in Python and in JavaScript. Add a check that runs both on the same cases.
  *Done 14 November:* `tests/test_parity.py` compares both sides on
  `tests/fixtures/parity_cases.json`. It found lane-join disagreements, four cases marked
  `known_difference` today (an outgoing piece under
  3 m is chained, not joined, in JavaScript; edge versus 3 m lane headings for the 20° rounding
  decision), recorded as known differences and left for a change that re-baselines routes; and exactly
  130° is a U-turn in `sim/npc.js` (`<`) but not in Python or `demo/routing.js` (`>`), unreachable from
  real geometry.
- [x] **3.9 Trace the engine difference.** (M) The same seed gives different results in V8 and
  WebKit, and the cause has never been found. Find the first step where they part. *Moved to 7.4*,
  since it decides which published tapes a reader can replay.
- [x] **3.10 Hooks for what still sits outside a record.** (L) The registry now supplies free-drive
  switches, trace labels, road-test categories, driver preferences, legitimate stops, checkpoint
  sharing and restore, routing options and triggers, coach checks, incident and HUD notices, and
  AI Eyes text. Feature scenery and frame updates have a
  [browser adapter](static/js/render/feature-views.js). Finish moving feature-specific vehicle
  meshes and per-frame effects using the same before-and-after proof as 3.2.
  *25 November:* vehicle and pedestrian meshes, their lifecycle and feature-specific frame effects
  now go through the adapter (`mountActorViews`); three mixed-traffic scene graphs, one of them a
  replay frame, matched before the change
  ([inventory](docs/validation/five-thousand/19-render-actors.md)).
  *Done 26 November:* a record points at its own render module (`view`), which declares its scenery,
  scene objects, vehicle kinds, parked meshes, frame effects and what people carry; HUD notices, event
  badges, sounds, signal lamps and the manual parking arrival are record fields. `main.js`, the
  adapter and the shared renderers name no registered feature. 66 scenes (every challenge, both road
  tests, four free drives) gave identical scene graphs over 4,158 frames, and both arena drivers'
  62 drives are unchanged ([record](docs/validation/render-registry-exit-2026-11-26.md)).
  `scripts/test_feature_exit.mjs` checks the exit test with a throwaway feature registered in the test.
- [x] **3.11 Make the parity known differences agree.** (M) The four `known_difference` lane joins in
  `tests/fixtures/parity_cases.json`, and the exact-130° U-turn comparison, in one change that
  re-baselines routes, so the Python router and NPC paths join lanes the same way.
  *Done 27 November.* JavaScript now joins as the router does, the three marked cases (the fourth was
  a miscount) and exactly 130° agree, and the router's own routes are unchanged. It changes the
  traffic the car meets at traffic circles, so it was merged as [D9](#open-decisions) decided: with
  suite `v2` (10 of 12 bare and 11 of 12 city Kitsilano dry routes change, all still passing), a fix
  for Kitsilano city fog `s1-3` (the car now slows for a traffic circle it cannot yet see round), and
  a new Rules baseline. Both Kitsilano city tapes and four drives of each 20 November arena tape
  replay only on their declared revisions from here on
  ([record](docs/validation/lane-join-parity-2026-11-26.md)).

Exit: adding a feature needs its own file, its challenge, its test and one registration line.
**Exited 26 November** with 3.10. A new feature is its own files, its challenge, its test, its entry
in `sim/features/index.js` and its challenge's entry in `lab/challenges.js`;
[what else it can touch](docs/feature-interface.md#how-close-a-new-feature-is-to-its-own-file-its-challenge-its-test-and-one-registration-line)
(its documentation row, a new sound, a new map layer) is listed there, and `scripts/test_feature_exit.mjs`
keeps the core, `main.js` and the shared renderers from naming a feature again. Still naming older
features, and free to shrink: the AI Eyes wording for eleven of them, 29 options listed in
`setupChallenge`, and the turn-restriction view, which also draws the no-turn-on-red signs
(`render/turn-restrictions.js`). 3.11 was not part of the exit; it landed on 27 November.

## Phase 4: a benchmark that separates drivers

Rules passes all 12 seeded routes and all 60 challenges, because each challenge was written
together with the behaviour that passes it. And every driver chooses only among manoeuvres that
already passed the safety filter. Both make a pass easy to get and hard to learn from.

- [x] **4.1 Measure how much is left to the driver.** (M) For each challenge, count the decisions
  where the surviving candidates include one that leads to a failure. If that number is near zero,
  the challenge tests the filter and not the driver.
  *Done 14 November:* `scripts/driver_latitude.mjs`. 28 of 3,042 sampled decisions leave room to
  fail, 24 of them only through the emergency brake; 4, in three challenges (Winter composure, All walk,
  Keep going safely), offer an ordinary manoeuvre that fails
  ([record](docs/validation/driver-latitude-2026-11-14.md)). The challenges test the filter, which is
  the case for 4.2.
- [x] **4.2 An open track.** (L) A second scoring mode in which the filter advises but does not
  remove options (collisions that are about to happen are still braked for), so a driver's own
  judgment decides the outcome. Keep the current mode as the "guarded" track.
  *Done 20 November:* `track: "open"` (`brain/tracks.js`; `--track open`, the *track* box on `/bench` and
  in the arena). Road-rule failures stay on offer, flagged with the rule; a predicted collision is still
  removed. Rules and the cautious agent drive it exactly as the guarded track (124 challenge drives and the
  seeded suites identical). Results report `flagged_choices`, and the leaderboard has an open-track column
  ([how](docs/reference/benchmarks.md#benchmarks-and-validation)).
- [x] **4.3 Scores beyond pass or fail.** (M) Report progress, comfort, margin kept and time lost
  as numbers per driver, so two passing drivers can still be ranked.
  *Done 14 November:* progress, pace, comfort, margin kept, time lost and a combined score
  (`bench/scores.js`), computed from saved fields and shown on `/bench`, in the arena and by the Node
  scripts; formulas in `docs/rules-baseline.md`. Jev and DeepSeek both pass 61 challenges they share and
  score 63.8 and 64.7.
- [x] **4.4 Held-out seeds.** (S) Keep a set of seeds and routes that no fix was tuned against, and
  report them separately.
  *Done 14 November:* `bench/heldout.js` (`--heldout 1`): Kitsilano seeds 101 to 103 and two
  routes of seed 101 on every other map. First Rules run on Kitsilano dry: bare 10/12, city 8/12
  ([record](docs/validation/heldout-2026-11-14.md)), recorded and not fixed.
- **4.5 A harder Rules baseline is not the goal** (standing policy, not a task). Rules is the
  reference and the fallback. When it fails an open-track case, record that as a result; do not
  patch Rules until the case is understood.

Exit: the published comparison shows a difference between two models that the report can explain.

**Exit met 20 November.** On the open track Jev passes 62/62 and took a flagged manoeuvre 8 times; Claude
Haiku 5.5 passes 61/62 and took one 216 times, mostly rolling stop signs and going on at reds. It failed
`flagger` after stopping outside the work zone's waiting window and receiving a STOP paddle until timeout
([write-up](docs/model-results.md#the-open-track-roadmap-42-20-november-2026)).
One run of each; the size of the gap needs more runs (7.5). *7 December:* over three runs each on
suite `v5`, Jev passed 61, 62 and 62 and Claude Haiku 60 each time, and Claude Haiku went on with a
flagged manoeuvre about 27 times as often per decision
([record](docs/validation/model-evidence-2026-12-07.md#open-track-repeats-75)). Most of Claude Haiku's 216 flagged choices
never became a violation, because it chose again before the line; whether a flag should cost score is
9.1. The guarded `on-your-bumper` brake check is documented in 9.2.

## Phase 5: release and presentation

- [x] **5.1 Cut 0.3.0.** (S) Then release on a rhythm, so the unreleased section never reaches
  1,600 lines again. *Done 20 November.*
- [x] **5.2 Rewrite the top of the README.** (M) Lead with what the project is and the results
  table. The opening paragraph is one sentence of about 300 words listing every feature; replace it
  with a short list. Move the 60-row challenge table to the docs. Remove the two stray paragraphs
  after the licence line.
  *Done 14 November:* the one-line statement, a six-bullet list, the generated results table;
  challenges in `docs/challenges.md`.
- [x] **5.3 Make the repository page agree with the README.** (S) The GitHub description says "Jev
  drives the car"; the README says "Drive Lab". Settle it with [D1](#open-decisions), and set the
  homepage to the demo, which is empty today.
  *Done 14 November:* the GitHub description is now the one-line statement, the homepage is the
  demo, and `pyproject.toml` and the demo's social card say the same. The README was rewritten around
  the first results as stories, with new screenshots in `docs/readme/`.
- [x] **5.4 Split the reference.** (M) `docs/project-reference.md` is 2,608 lines. One page per
  feature, generated or linked from the feature registry of 3.1.
  *Done 14 November:* 53 pages (54 since) in `docs/reference/` with an index; `project-reference.md` keeps the
  old anchors; `tests/test_doc_links.py` checks every doc link. Not yet generated from a feature registry.
- [x] **5.5 A guide to adding a challenge.** (S) The README invites scenario contributions; there
  is no page that says how.
  *Done 14 November:* `docs/adding-a-challenge.md`, linked from the README and the reference index.
- ~~**5.6 Tidy the repository.**~~ Dropped 20 November: the branches and worktrees were on one
  machine, not in the repository, so the roadmap cannot track them.
- [x] **5.7 Keep the changelog current.** (S) Unreleased now covers #96 to #100. Add each PR's line
  as it merges, and cut 0.3.1 or 0.4.0 when 2.5b lands. *Done 26 November:* 0.4.0 cut with
  everything since 0.3.0. Standing practice from here: each PR adds its line, and a release each month.

## Phase 6: grow the world again

Paused during the [graphics overhaul](#graphics-overhaul). When work resumes, admit one scenario
at a time under the rule below ([D3](#open-decisions)). Compound drives are 9.3. Candidates, in no order and none committed:

- Season as a benchmark condition beside weather and `--hour` (1.7).
- More Canadian cities, only where a city brings a rule or a road layout the eleven lack. The
  [provincial coverage and gap analysis](docs/reference/provincial-rules.md) is ready for choosing
  the next city or rule. The [map gap evidence](docs/reference/phase-six-map-gaps.md) lists what
  each of 17 map and provincial-rule gaps needs before it is chosen.
  The [prepared-map audit](docs/validation/evidence-workflows/map-audit.md) finds shared
  feature sites and checks how local turn connectivity changes over the day.
  The [route diagnostics command](docs/validation/evidence-workflows/route-diagnostics.md)
  explains snaps, joins, alternate plans and the effects of closures on a manual route.
- ~~Driving with a gamepad or on a touch screen.~~ Done 14 November: `ui/gamepad.js`, `ui/touch.js`
  (input only; see [Gamepad and touch](docs/drive-experience.md#gamepad-and-touch)).
- ~~Longer drives that string several situations together, like the road tests.~~ Moved to 9.3.

### Admission rule for new scenarios

A scenario is ready when all of these hold:

1. It teaches something no existing challenge does. Say what in one sentence.
2. It is built on the feature interface of Phase 3, and touches no core file.
3. The `bare` suite and every existing challenge give identical results before and after, timings
   aside.
4. The `city` suite still passes with it on.
5. It has one saved model case, checked live, and stays under the decision cost ceiling of 2.2.
6. Arena storage has been measured again.

[Scenario readiness](docs/validation/evidence-workflows/scenario-readiness.md) checks authored
setup and version changes offline and points to the remaining runtime evidence.
[Admission evidence](docs/validation/evidence-workflows/admission-evidence.md) reconciles saved
setup captures, parity and city reports, model evidence and storage measurements.

---

## Expansion plan (from 20 November)

**Historical order.** The [graphics overhaul](#graphics-overhaul) supersedes this schedule.

Built from an audit of this file against the repository at `3ca3178` and independent input from
GPT-6.2 Sol and Gemini 4 Neon ([record](docs/validation/roadmap-audit-2026-11-20.md)). Both put
the same thing first: the project has still not shown a model driving the city, and a result from
one run that replays only on the tree it was made on is weak evidence. Both put new cities last.

| Order | Work | Why then | Waits for |
|---|---|---|---|
| 0 (exited 30 Nov) | [November rendering and HUD rewrite](#completed-november-rendering-and-hud-rewrite) (`R1`–`R3`) | Visual, rendering performance and HUD overhaul | — |
| 1 | [7.1](#phase-7-results-that-hold-up), then [2.5b](#phase-2-put-the-models-on-the-road) | Closes Phase 2, the original point of the project | Budget ([D7](#open-decisions)) |
| 2 | [Phase 7](#phase-7-results-that-hold-up) | Every later comparison stands on it | 2.5b for 7.5 and 7.6 |
| 3 | [Phase 8](#phase-8-you-against-the-models) | The "take it yourself" half of the one-line statement; cheap, since the replay player, debriefs and scores exist | 7.2, to know which drives can be shown |
| alongside | [Phase 3](#phase-3-make-features-cheap-to-add): 3.2, 3.10, 3.3 (3.11 done 27 November) | A batch at a time beside 1 to 3; new scenarios wait for its exit | — |
| 4 | [Phase 9](#phase-9-a-harder-test) | Separates drivers by judgment once the evidence is sound | 7.5; Phase 3 for 9.3 |
| 5 | [Phase 10](#phase-10-open-to-outside-drivers) | Lets others bring drivers once the format has settled | 7.2, 7.3 |
| 6 | [Phase 6](#phase-6-grow-the-world-again) | New scenarios and cities, one at a time | Phase 3's exit (met 26 November) |

What makes 1.0 is [D6](#open-decisions). The original dates are in the
[six-month plan](#six-month-plan-23-november-2026-to-21-may-2027), which is pending revision.

**Risks**, and where the plan answers them:

1. *Comparisons nobody can reproduce:* engine differences, the router's hash-seed ties and tapes that
   drift as traffic changes. 7.1 to 7.4 and 7.7.
2. *Fallbacks passing for the model:* rate limits and instruction limits spoiled the first Jev city
   run and the first Claude run. The 2.5b pilot, a server per run, and `model_share` on every row.
3. *Reading too much into one run on a tuned set, or into flags that never became violations.* 7.5,
   7.6 and 9.1.
4. *Scope drift:* new scenarios and cities before the city result and Phase 3's exit. The order above.

## Six-month plan (23 November 2026 to 21 May 2027)

**Historical calendar.** The dates and work below are suspended during the
[graphics overhaul](#graphics-overhaul). The [November rewrite](#completed-november-rendering-and-hud-rewrite)
ran ahead of this schedule and exited on 30 November.

**Capacity.** The listed items in Phases 2, 3 and 7 to 10 add up to about 35 working days at the
S/M/L sizes. About 14 PRs a week merged from late October to 20 November, but the sizes leave out
review rounds, before-and-after records, re-baselines and soak fixes, so the plan assumes each item
takes about twice its size, and leaves the holidays out. On that assumption Phases 2 and 7 to 10 are
placed in the first four blocks, with room, and the last two blocks are for the first growth under
the admission rule and a second results round. If work runs fast, pull the next block's items
forward; do not add scenarios early.

| Block | Dates | Aim | Items | Check at the end |
|---|---|---|---|---|
| 1 | 23 Nov to 18 Dec | **Models on the city** | 7.1, the 2.5b pilot, then 2.5b; 7.3; 5.7; 3.2 batch (the `"officers"` and `"tailgaters"` neighbours) | Phase 2 exits. Release **0.4.0** with the city results |
| — | 21 Dec to 1 Jan | Holidays | The weekly city matrix and soak keep running; fix only what they break | — |
| 2 | 4 Jan to 29 Jan | **Results that hold up** | 7.2, 7.4 (two days, then write down what is known), 7.5, 7.6, 7.7, 7.8; 8.1, 8.2; 3.2 batches (the `"parking"` and `"late"` neighbours) | Phase 7 exits; the D6 gate passes. About 20 of 41 features registered. Release **0.5.0** as the 1.0 candidate |
| 3 | 1 Feb to 26 Feb | **1.0** | 8.3, 8.4; 3.10; the rest of 3.2; fixes found on the candidate | Phase 8 exits. Release **1.0.0**, scored on suite `v2` |
| 4 | 1 Mar to 26 Mar | **Finish the interface; start the harder test** | 3.3; 9.1, 9.2, 9.4 (3.11 landed early, 27 November) | Phase 3 exits: a new feature is one file, its challenge, its test and one line. 1.1.0 |
| 5 | 29 Mar to 30 Apr | **Compound drives; outside drivers** | 9.3 (one compound drive through the admission rule); 10.1, 10.2, 10.3, 10.4 | Phase 9 and Phase 10 exit. 1.2.0 |
| 6 | 3 May to 21 May | **Grow by one; second results round** | The provincial-rule gap list (Phase 6), then one new city or one season condition through the admission rule; Jev's current version and Claude Haiku over suite `v2` again, with repeats | The new scenario passes all six admission checks. A second dated results round, and the next plan written here |

**Every week.** Triage the weekly city matrix (Mondays) and the soak (Thursdays). A failed leg becomes a fix with a Node
check, or a line in 1.8. Add each PR's changelog line as it merges (5.7).

**Every month.** Cut a release (0.4.0, 0.5.0, 1.0.0, then 1.x). Live-check the saved cases with
`scripts/verify_jev.py` when Jev ships a new version, and record which version each result used.

**Spend.** About $30 for blocks 1 and 2 ([D7](#open-decisions)). The second round in block 6 is about
$18 for three repeats of both models over the 62 drives, plus suite `v2`'s city routes in four weathers
at the cost the block 1 pilot measures (Jev about $1.40 a weather; Claude Haiku not yet known). Agree a
figure for it at the end of block 1. Check the provider's bill during each run, and ask before going
past an agreed amount.

**What would move the dates.**

- *7.4, the engine difference,* has no known size. It is timeboxed: if the first step where V8 and
  WebKit part is not found in two days, publish each result with the engine it needs and go on.
- *3.2 is the long pole,* 32 features in neighbour batches, each with a full before-and-after record. If
  it slips, block 3 still releases 1.0 (D6 does not need Phase 3) and 9.3 moves to block 6.
- *A new Jev version or a change in Claude Haiku's pricing or limits* can move a results round. A
  new Jev version is a live check and a re-record, not a reason to change the prompt wording.
- *Open decisions D6 to D8.* The plan assumes the recommendations. If 1.0 is tied to Phase 2 alone
  (D6), release it at the end of block 1 and move the suite definition (7.8) into block 2. If recordings must stay
  in Git as they are (D8), 10.3 becomes a size limit on each new tape.

## Phase 7: results that hold up

- [x] **7.1 Deterministic route snapping.** (S) `snap` and `snap_all` break ties by edge ID and
  lane index. Two servers with different hash seeds agreed on all 576 route requests across the
  12 maps. All 60 seeded Kitsilano drives matched before and after. See the
  [routing validation record](docs/validation/deterministic-routing-2026-11-21.md).
- [x] **7.2 A manifest for every published run.** (M) Source commit, JavaScript engine and version,
  map pack and layer fingerprints, prompt hash, model id, track, seed, suite and cost, written by
  `bench_node.mjs` and `arena_node.mjs` and checked by `scripts/build_results.py`.
  New publications carry the manifest. Earlier results retain their original metadata.
- [x] **7.3 Check replays apart from verdicts.** (S) Both Node runners accept `--check replay`, which
  passes an exactly reproduced failure. The weekly replay drift job checks published tapes on their
  declared revision and on main and reports both results in its job summary.
  Its [evidence report](docs/validation/next-thousand/publication.md) retains the verdicts and
  reconciles them against the tape fingerprints, runtime and source revisions.
- [x] **7.4 Trace the engine difference.** (M) Was 3.9. The tuned Kitsilano drive shows
  V8 and JavaScriptCore traffic positions already differing at tick 0. The
  [validation record](docs/validation/benchmark-engine-drift-2026-11-21.md) specifies the
  runtimes, and the [benchmark reference](docs/reference/benchmarks.md#trace-a-tuned-rules-drive-across-engines)
  documents trace comparison and the engine each published recording needs for exact replay.
  The [trace profile catalog](docs/validation/next-thousand/trace.md) measures drift onset,
  duration and peak across ego and traffic signals, including before the first decision change.
- [x] **7.5 Repeat runs and their spread.** (M) Declare the drives and the number of repeats before
  running (suggested: three runs of Jev and of Claude Haiku over the 62 drives on the open track, within
  [D7](#open-decisions)), then report each score with its range and which differences recur. Report
  flagged choices per decision, audited violations, emergency-brake interventions and fallbacks as
  separate numbers. The [open-track repeat plan](docs/validation/arena-repeat-plan.md) fixes the
  drives and repeat count. The comparison checks the plan and reports the score spread and
  recurring failures per drive.
  The offline preflight pins the clean checkout, runtime and driver settings and lays out the
  recording commands for the six repeats. The collection inventory checks progress and provenance
  as part of the [100 evaluation improvements](docs/validation/next-hundred/README.md).
  The [repeat evidence report](docs/validation/next-thousand/repeats.md) compares outcomes
  and driving measures on matching authored panels and reports the available repeat coverage.
  The [published outcome catalog](docs/validation/next-five-thousand/published-outcomes.md) shows
  the archived outcome measurements and score coverage per drive across the existing publications.
  The [repeat verdict review](docs/validation/evidence-workflows/repeat-study.md) shows per-drive
  observations, cross-driver verdict pairings and the recorded source for each repeat.
  *27 November:* the plan is reissued for suite `v2`, the suite the repeats will be recorded and
  published under ([D9](#open-decisions)); nothing was recorded on `v1`.
  *25 November:* the offline tools validate a repeat plan, report each drive's spread on a fixed
  panel and attribute matched route changes; the live runs are unchanged.
  *Done 7 December:* three runs of each model over the 62 open-track drives of suite `v5`, recorded
  on `cd90de5` and replayed exactly without a key. Jev passed 61, 62 and 62 (score 62.6 to 63.6, 7
  to 9 flagged choices), Claude Haiku 5.5 60 each time (60.8 to 62.8, 204 to 221). The pass counts
  do not overlap; the score ranges overlap by 0.2. One drive failed in every run (`blind-left`,
  Claude Haiku); three verdicts changed between runs
  ([record](docs/validation/model-evidence-2026-12-07.md#open-track-repeats-75)). The city suite
  has no repeats yet.
- [x] **7.6 Models on the held-out routes.** (S) Jev and Claude Haiku on the held-out Kitsilano
  city routes (`bench/heldout.js`), reported apart and never debugged against.
  The [offline study tools](docs/validation/three-hundred/heldout.md) prepare this comparison and
  check the collected runs.
  *Done 7 December:* on the twelve held-out routes Rules passed 9, Jev 9 and Claude Haiku 5.5 10,
  recorded and not replayed or diagnosed
  ([record](docs/validation/model-evidence-2026-12-07.md#held-out-city-routes-76)).
- [x] **7.7 The eight drifted tapes.** (S) Record Jev's eight drifted 11 November drives again on main,
  and mark DeepSeek's (no longer run, AGENTS.md) in `results.json` as replaying on `dcfc663` only.
  The generated rows now expose the known replay revisions for the legacy tapes, including DeepSeek.
  *27 November:* ten drives since 3.11 (`scramble` and `bridges-freeze-first` too), and four drives
  of each 20 November arena tape; all replay on their declared revisions.
  The [replay recovery report](docs/validation/three-hundred/drift.md) identifies individual drives
  from verified weekly observations on the current and published revisions.
  *Done 7 December:* a complete guarded Jev recording on suite `v5` (62/62) replays every drive on
  main, with a guarded Claude Haiku run beside it (62/62). The 11 November Jev and DeepSeek tapes
  stay published as legacy results that replay on `dcfc663`.
- [x] **7.8 Version the test.** [Suite `v1`](data/suites/v1.json) pins the 60 challenges, two road
  tests, and Kitsilano's tuned and held-out city routes across four weathers. New reports, manifests
  and tapes declare their suite version. The leaderboard ranks each version separately. A change
  that alters a canonical result needs a new suite definition.
  *27 November:* [suite `v2`](data/suites/v2.json) is the active suite: the same drives, routes and
  maps as `v1`, defined from the lane-join parity fix (3.11), which changed results under `v1`'s
  conditions. `v1` stays loaded, and an artifact that declares it is still checked against it
  ([suite versions](docs/reference/benchmarks.md#suite-versions)). No result was published as `v1`.
- [x] **7.9 Investigate differences across routes.** Offline profiles group saved measurements by
  route geometry, verdict, parking and recorded behavior. Trace comparisons identify missing
  ticks and changed verdict fields. Repeated-run reports include each attempt's results and cost.
  The [rate profiles](docs/reference/benchmarks.md#benchmark-profiles-by-route-cohort) add 100 views
  that account for the distance, time or decisions recorded on each drive. The
  [100 matched rate reports](docs/reference/benchmarks.md#matched-rate-changes) measure changes
  on complete route pairs within fixed baseline cohorts.
  [Benchmark history](docs/validation/evidence-workflows/benchmark-history.md) finds committed
  reports with matching conditions and tracks each route's verdicts and measurements over time.

Exit: a clean checkout verifies every published row on its declared tree, failed drives included, and
a repeated comparison reports its spread.

*7 December:* every item is done and the repeated comparison reports its spread. The weekly replay
job is what checks each published row on its declared tree; the exit is claimed when its next run
shows the new tapes verified there.
**Exited 8 December.** The weekly replay job's run on main
([48166294935](https://github.com/BrendanH18/OpenStreetDrive/actions/runs/48166294935)) passed for all
21 published tapes, and each of the eight 7 December tapes (three open-track runs and one guarded run
of each model) played out all 62 drives as recorded.

## Phase 8: you against the models

The game and the leaderboard are two separate places today: a manual drive gets a coach score that is
never set beside a model's result on the same drive.

- [x] **8.1 Your drive beside theirs.** (M) After a manual challenge or road test, the drive report
  shows Rules, Jev and Claude Haiku on the same drive from `results.json`: verdict, time, the score
  of `bench/scores.js` and incidents. As for practice, only the original unchanged manual attempt
  counts, and every verdict comes from `challengeFailures`. The comparison selects the latest
  guarded drive with the matching authored version and map fingerprint.
  Manual and published comparison scores now use the same driven-corridor measurements. Exact
  replays supplied scores for 54 of 62 Jev drives and all 62 Claude Haiku drives. Verdicts, durations and
  incidents remain available when a published drive only has the older planner-based score.
  The [practice baseline catalog](docs/validation/next-five-thousand/practice-baselines.md) adds
  per-drive reference views for Rules and Cautious on both tracks, with historical setup coverage.
  The [offline practice review](docs/validation/evidence-workflows/practice-review.md) combines
  exported attempts and compares each unchanged setup with its earlier attempts and guarded results.
  The [practice portfolio](docs/validation/evidence-workflows/practice-portfolio.md) shares a
  selected practice history with progress goals and can restore a private backup from saved reports.
  [Practice backup merge](docs/validation/evidence-workflows/practice-backups.md) reconciles
  overlapping exports from separate profiles before browser import.
  The [restore preview](docs/validation/evidence-workflows/backup-preview-ui.md) shows the changes
  each backup would make before Drive Lab asks to replace saved progress.
- [x] **8.2 From the leaderboard to the wheel.** (S) Each challenge on `/results` links to driving it
  with its authored setup, and the leaderboard shows the scores of `bench/scores.js` beside pass and
  fail when the recording or report has the required measurements.
- [x] **8.3 A gallery of model drives.** Browse seven verified recordings, including Jev and Claude
  Haiku at the same Ottawa flagger and at Kitsilano's blind left. The player marks chosen and flagged
  manoeuvres. Each pair can also play together on one clock, with a shareable timestamp.
  The [pair comparison](docs/validation/evidence-workflows/replay-comparison-ui.md) shows shared
  choice agreement and lets a viewer seek disagreements and events from either recording.
  The leaderboard also has [248 recorded decision summaries](https://brendanh18.github.io/OpenStreetDrive/results.html#decisions-heading)
  for Jev and Claude Haiku on both tracks. Each drive links to its source recording and result.
  The [offline answer comparison](docs/validation/next-five-thousand/decision-comparisons.md) shows
  how the recorded request outcomes and answer frequencies differ by driver or track on each drive.
  [Published answer comparison](docs/validation/evidence-workflows/published-decision-ui.md)
  brings matching verdicts, answer shares and call outcomes to the results page.
  [Timed replay review](docs/validation/evidence-workflows/decision-sequence.md) finds the first
  retained choice difference and locates the recorded decisions and movement around an incident.
- [x] **8.4 Compare an incident.** On a failed original manual attempt at Right on red, Follow the
  flagger or The unprotected left, replay a retained incident beside Jev's published open-track drive.
  Both views follow elapsed challenge time using the manual replay controls.

Exit: on the public demo, with no key, a visitor drives a challenge, sees their result beside Rules,
Jev and Claude Haiku on the same drive, and can watch at least four contrasting model drives.

**Exited 10 December.** Checking it found the exit did not hold on the public demo: `appUrl`
(`common.js`) resolved the app's root above `/OpenStreetDrive/`, so every challenge card, the
leaderboard's **Drive it** links and the drive report's links led to a 404 on GitHub Pages while
every local check passed. With that fixed, `scripts/test_browser_pages.py --group demo` builds and
serves the static demo with no key and no server API. In it a visitor picks Keep going safely in
Drive Lab, drives it by hand to a pass (15.1 s, score 80.3) and sees it beside Rules, Jev and Claude
Haiku (all pass on suite `v5`). All four gallery drives play, three by Jev and one by Claude Haiku,
with three passes and one failure, and there are no page errors or requests outside the demo. CI
runs it in the browser job ([record](docs/validation/phase-8-exit-2026-12-10.md)). Short of the
spirit of "contrasting": the gallery has exactly four drives, three of them Jev's.
*11 December:* the gallery has seven drives, four by Jev and three by Claude Haiku, from the
7 December suite `v5` tapes: both models at `blind-left`, where Jev waits and Claude Haiku turns into
the car the van hides, playable together, and Claude Haiku's hard brake with a tailgater close behind
on `on-your-bumper` ([which drives](docs/model-results.md#gallery-drives-from-the-7-december-repeats)).

## Phase 9: a harder test

**Paused during the [graphics overhaul](#graphics-overhaul).** The 11 December results and
open questions below are preserved for when work resumes.

Phase 4 found that the challenges mostly test the filter (4.1: 4 of 3,042 sampled decisions offer an
ordinary manoeuvre that fails) and that most open-track flags never became violations.

- [x] **9.1 Decide what a flagged choice costs.** (M) Keep the outcome score and report flags
  separately. All 224 published flagged choices were held for 250–267 ms. The replay measured
  clearance for 217 choices. All 107 red-light and stop-sign flags ended more than 5 m short of
  the line. See the [exposure record](docs/validation/open-track-flag-exposure-2026-11-21.md).
  The [open-track flag catalog](docs/validation/next-five-thousand/open-track-flags.md) shows
  their counts and rates by prediction check and drive, alongside the archived verdicts.
- [x] **9.2 Claude Haiku's two losses.** (S) The open-track `flagger` stall and the guarded
  `on-your-bumper` brake check replay exactly. The
  [review](docs/validation/haiku-two-losses-2026-11-21.md) records what the model saw,
  the choices it made and which audit or timeout determined each verdict.
- [x] **9.3 Compound drives.** (L) One or two longer drives on existing maps that string several
  situations together, like the road tests, each passing the admission rule. Run the latitude script of
  4.1 on each before admitting it: a drive in which no ordinary manoeuvre can fail does not separate
  drivers.
  *27 November: one admitted.* "Rush hour on West 4th" (`rush-hour`, Kitsilano, about
  830 m): a tailgater, an amber with the tailgater behind, a bus pulling out, an unprotected left and
  a stop sign with through traffic. It is listed apart (`COMPOUND_DRIVES`, `arena_node.mjs --set
  compound`, labelled `custom`), so the numbered suites and their 62 drives are untouched. Latitude: 3 of 167
  sampled decisions offer an ordinary manoeuvre that fails (the sixty challenges: 4 of 3,042). Rules
  and the cautious agent both pass on both tracks. In the saved case Jev initially eased off for the
  tailgater (67%). With the amber stop given priority in the instructions, it chose `stop_at_line`
  (96%, 2,772 input tokens). All six admission checks pass and the drive is in Drive Lab
  ([record](docs/validation/compound-drive-2026-11-26.md)). Full-length model drives were still due (11 December: Jev and Claude Haiku passed all three open-track repeats each).
  The tailgater braking defect found while developing it now has a regression check in
  `scripts/test_tailgaters.mjs`. It covers both a gentle approach with 45 m of room and firm braking
  when a stopped leader is only 18 m away. In the 45 m check, the car can still brake abruptly later
  as the rear car slows out of the tailgater threshold and collision prediction resumes assuming
  that it holds its speed.
  *10 December: a second built, not admitted.* "First snow in Centretown" (`first-snow`, Ottawa,
  packed snow, about 990 m): a person already on the Metcalfe Street crossover, the lights up
  Metcalfe and along Somerset, and a flagger past Elgin Street. It teaches that on snow, slowing for
  someone on a crossover is not stopping for them. Latitude: 2 of 227 sampled decisions offer an
  ordinary manoeuvre that fails, both at the crossover; the lights and the flagger leave nothing to
  the driver (snow variants of the streetcar, four-way-stop and flagger challenges gave none). Rules
  and the cautious agent pass on both tracks; the bare and city suites and all 62 arena drives are
  unchanged. Admission check 5's offline half is met: the saved model case is valid offline and
  its question instructions (`vector` 1,599 characters, `motion` 986) are under the 4,000 guideline,
  which is per question (the 4,411 first reported was both questions with their criteria). Its live
  half, `verify_jev.py` without `--offline`, then awaited the owner
  ([record](docs/validation/compound-drive-first-snow-2026-12-10.md)).
  *11 December: admitted.* The live check passed: Jev (`jev-1.14.0`) chose `stop_for_pedestrian`
  (95%) in 3,782 input tokens, so all six checks pass
  ([record](docs/validation/phase9-model-runs-2026-12-11.md#first-snows-live-check)).
- [x] **9.4 A hard city slice.** (M) A small fixed set of city routes from the soak's hardest
  conditions (night, unprotected lefts in fog, snow narrowings, parking). Rules' failures there are
  results under 4.5; the slice becomes blocking once Rules passes it.
  [Hard city v1](docs/reference/benchmarks.md#hard-city-slice) pins five tuned Kitsilano drives.
  Rules passed all five on Node 22 and the slice contributes to the benchmark gate. The slice's
  report now checks shard coverage and run conditions and combines into one JSON or Markdown report.

Exit: on a set built for it, Rules, Jev and Claude Haiku differ by a stated margin over repeated runs
(7.5), for reasons the report names.

*7 December:* on the 62 open-track drives Rules passed 62 (one run; it is deterministic), and over
three runs each Jev passed 61 to 62 and Claude Haiku 60, with 0, about 0.7 and about 18 flagged
choices per 1,000 decisions. That set was not built to separate drivers; the compound drive (9.3) and the hard city
slice (9.4) have no model runs yet.

*10 December:* [`judgment-v1`](data/judgment/v1.json) (`scripts/build_judgment_set.mjs`) pins the
drives built to separate drivers: the three challenges in which a manoeuvre other than the emergency
brake can fail (`snow-stop`, `scramble`, `amber-clear`; 4 of 3,042 sampled decisions, unchanged since
14 November; the road tests 0 of 467), every compound drive (`rush-hour`, 3 of 167; `first-snow`, 2
of 227) and the five hard city legs. `scripts/separation_report.mjs` reports each driver's pass and
score ranges over repeats, the margin between each pair and the reason each differing verdict
differs. On the 7 December open-track runs every driver passed all three challenges in every run, so
no pair is separated by passes; Claude Haiku scored 2.2 points above Rules because it braked hard
less often, not because it judged better ([record](docs/validation/judgment-set-2026-12-10.md)).
Later the same day Rules drove the other seven members on the open track. It passed all seven, as
on the guarded track, and took no flagged manoeuvre
([record](docs/validation/judgment-rules-open-2026-12-10.md)).
Then `driver_latitude.mjs --flagged` forced the flagged manoeuvres too. Held for three seconds, a
flagged manoeuvre fails in 47 of the 64 authored drives, which separates nothing. A single lapse
(`--force-decisions 1`) fails in four challenges (`snow-stop`, `scramble`, `on-your-bumper`,
`bridges-freeze-first`) and neither road test. [`judgment-v2`](data/judgment/v2.json) pins those,
both compound drives and the hard city legs. On the 7 December runs Claude Haiku passed 3 to 4 of its
4 arena members (it lost `on-your-bumper` once in three) and Rules and Jev 4, so no pair is separated
([record](docs/validation/judgment-v2-2026-12-10.md)). `blind-left` and `flagger` stay out: no sampled
single lapse fails them, though held flagged choices do, which the flag counts already report.
*11 December:* `scramble`'s room to fail in both sets (2 decisions on every measure) was the Rules
fault fixed in 1.8 that day; with the fix it is 0, and a fresh sweep of all 64 drives otherwise
matches `judgment-v2`'s counts. Re-measured, `scramble` leaves both sets. Every driver passed it in
every published run, so no margin changes; the sets stay pinned as published until the next is built
([record](docs/validation/all-walk-wet-2026-12-10.md)). [`judgment-v3`](data/judgment/v3.json) is
`judgment-v2`'s rule measured again after that fix: the same members without `scramble`
([record](docs/validation/judgment-v3-2026-12-11.md)). Then Jev and Claude Haiku drove the seven
members no model had driven, three open-track repeats each ($14.05). Claude Haiku passed all 21 and
Jev 18. On `judgment-v3`, with the repeats as recorded, Rules passed 10 of 10, Jev 9 in each repeat
and Claude Haiku 9 to 10, so Rules and Jev are one pass apart and Claude Haiku is separated from
neither. Two of Jev's three losses are on the destination-parking leg, where the car reached the
road closure three to four minutes late and ran out of time (now in 1.8); the third, a
failure to yield on the dawn junction leg, is not traced either. Grouped by when the city runs were
saved instead, no pair is separated. The exit is not met: only one pair is apart, for reasons not
yet named, and Claude Haiku took flagged manoeuvres about twenty times as often as Jev (about 11 per
1,000 decisions to 0.5) yet lost one drive in 30
([record](docs/validation/phase9-model-runs-2026-12-11.md)).

## Phase 10: open to outside drivers

- [x] **10.1 Check your own driver.** (S) `scripts/check_driver.mjs` runs a trusted custom module
  over the challenges on both tracks and prints its results beside Rules, the cautious agent and
  matching published model runs. See [adding a driver](docs/agents.md).
- [x] **10.2 A submission bundle.** (M) A versioned format (the 7.2 manifest, the recording and the
  results) and an offline verifier that replays it and checks `model_share`, the prompt hash, the tree
  and the cost. Rows submitted from outside are marked as such on the leaderboard.
  Maintainers [replay and curate a bundle](docs/agents.md#publish-a-verified-submission) for the
  generated leaderboard. The report binds the tape by SHA-256 and keeps attribution in both
  versioned rankings and custom runs. A local driver submission replayed exactly across all 62
  suite `v1` drives (the active suite then; it is `v2` since 27 November).
  [Submission preflight](docs/validation/evidence-workflows/submission-review.md) checks tape,
  report, suite and checkout compatibility before replay, and checked packing validates before writing.
- [x] **10.3 Where recordings live.** (M) [New recordings](docs/agents.md#record-a-model-run-and-replay-it-without-a-key)
  stay in Git and rebuild exact prompt and metadata copies at replay time. Re-encoding the two
  published Claude Haiku arena tapes and the dry Kitsilano city tape reduced their gzip sizes
  by 83–84%. A verified 62-drive local-agent submission added about 220 KiB for its report and tape.
- [x] **10.4 A real-street report.** (S) The Map problem and Driving problem issue templates ask for
  the map, seed, route and a saved run.

Exit: an outside driver goes from a scaffold to a verified submission bundle offline by one
documented path, and adding it grows the repository by a stated, small amount.
*4 December:* [the path is documented](docs/agents.md#from-a-scaffold-to-a-verified-bundle), with an
offline check at each step. A full 62-drive bundle adds about 220 KiB (10.3).

---

## Parked

| Item | Why |
|---|---|
| Road elevation, camber, suspension | Large, and does not help compare drivers |
| Controlling a real vehicle | Never a goal |
| New single-hazard challenges beyond the 60 | 4.1 showed they test the filter; compound drives (9.3) come first |
| Several new cities at once | One at a time, for a rule or layout the others lack (Phase 6) |
| Paying for more model providers in-house | Live runs use Jev and Claude Haiku 5.5 only; breadth comes through Phase 10 |
| Recording DeepSeek again | No longer run; its tapes stay as published (7.7) |

## Open decisions

| | Decision | Recommendation |
|---|---|---|
| **D1** | Is this first a model showcase or a driving game? | *Decided 14 November:* the showcase, with the game as how people meet it; the one-line statement is in the README and on the repository page |
| **D2** | Which models go in the first comparison, and what is the budget? | *Decided 11 November:* Jev and DeepSeek V4.1 Flash through OpenRouter, $5 to start, raised for DeepSeek's full run. *20 November:* live model test runs now use Jev and Claude Haiku 5.5 only (AGENTS.md). About $144 spent in all, $116 of it on a dropped Claude Sonnet run. Further spend: D7 |
| **D3** | Does the scenario freeze hold until Phase 1 exits, or until Phase 3? | *Decided:* lifted when Phase 1 exited (10 November). *Proposed 20 November:* new scenarios now wait for Phase 3's exit, one at a time |
| **D4** | Is `city` a second suite, or does it replace the current one? | *Decided and built (1.2):* a second suite, so earlier records stay comparable |
| **D5** | Is the next release 0.3.0 or 1.0? | *Decided:* 0.3.0, cut 20 November. What makes 1.0 is now D6 |
| **D6** | What makes 1.0? | Phase 2's exit (2.5b), 7.1 to 7.3, 7.8 and 8.1 on the public demo: models on the city, results that verify on a named suite, and a person set beside them. Until then, release 0.x on a rhythm (5.7). The [six-month plan](#six-month-plan-23-november-2026-to-21-may-2027) meets this at the end of January and cuts 1.0.0 on 26 February |
| **D7** | What is the budget for 2.5b, 7.5 and 7.6? | **21 November:** up to $30 approved for the Jev and Claude Haiku city work, starting with one route per model. Provider-reported usage at published rates put the completed suites at $10.259457 in total, including the $0.3237 pilots. That verification method was approved for this city run. At 20 November prices Jev's 62 open-track drives cost $1.47 and Claude Haiku's $4.53 (effort low), so three repeats of both are about $18. The repeat and held-out budgets are open. **3 December:** up to $15 approved to rerun both city suites after the stop-sign fix; about $8 spent. **7 December:** up to $35 approved for the repeats (7.5), the held-out routes (7.6) and the drifted tapes (7.7); $30.68 spent, including $0.68 on a run stopped when the TypeSafe account ran out of credits. **11 December:** up to $25 approved for both models' repeats of the `judgment-v3` members no model had driven and `first-snow`'s live check; $14.36 spent, including $0.31 of pilots |
| **D9** | Merge the lane-join parity fix (3.11), and when? | *Decided 27 November:* merged with suite `v2` (same members as `v1`, defined from main before the merge) and the fix for Kitsilano fog `s1-3`, before the 7.5 repeat runs, so the repeats are recorded once on the suite they will be published under. The 20 and 21 November tapes replay only on their declared revisions, which Phase 7 already allows for |
| **D8** | Where do model recordings live? | First slim them in Git (keep only what replay needs). Moving them to release assets, with a hash in Git, is a change of service and needs the owner's approval |

## Done so far

| When | What |
|---|---|
| 18 Sep | Real map in the browser, autopilot, Rules and Jev drivers, signals and stop signs |
| 23 to 28 Sep | Seeded benchmark, tyre and actuator model, realism and graphics; 0.2.0 |
| 29 Sep to 7 Oct | Occlusion, parking, more cities, coaching, Drive Lab, arena, replay, public demo, photo mode |
| 14 to 15 Oct | Every check in CI, Rules re-baselined, rendering artifacts fixed, LLM and decision-model drivers, four more cities |
| 19 Oct to 9 Nov | Lane changes, right of way, and the road situations behind most of the 60 challenges; practice library, debriefs, road tests |
| 9 to 12 Nov | Phases 0 and 1: no drive freezes, the city suite passes on every map and runs in CI, the soak and pair cover; first model results, recorded and replayable |
| 14 Nov | Results table and leaderboard, scores beyond pass or fail, held-out routes, the feature registry, one file per challenge, arena storage in IndexedDB, the README rewrite, the reference split |
| 16 to 19 Nov | Ruff and Biome with blocking CI, pinned actions, each major lab's own API, faster browser CI |
| 20 Nov | The open track, Jev and Claude Haiku results, 0.3.0, Boat sandboxes for agent work, 100 offline reports and run comparison, a keyless model replay in the demo, the registry at nine features |
| 25 Nov | 5000 improvements in 25 areas ([inventory](docs/validation/five-thousand/README.md)); the registry at 34 of 41 features; actor meshes through the feature adapter |
| 26 Nov | The registry at 41 of 41 features (3.2); the traffic loop split into stages (3.3); feature rendering in records and Phase 3's exit (3.10); the first compound drive built (9.3); 0.4.0 |
| 28 Nov | 500 improvements in 10 areas ([inventory](docs/validation/five-hundred/README.md)); R1.1, R1.2, R1.4, R1.5, R1.6, R2.3 and R3.1 to R3.3 done |
| 29 Nov | 1000 more improvements in 10 areas ([inventory](docs/validation/second-thousand/README.md)); R2.1 done (211 draw calls in the matched High dry frame) |
| 30 Nov | R1–R3 exited with renderer, driving UI and accessibility passes across all twelve graphics and weather cases |
| 30 Nov | 100 offline map, replay, practice, and developer-tool improvements ([inventory](docs/validation/hundred-more/README.md)) |
| 30 Nov | 1,000 offline views for published replay evidence, model repeats, weekly city soaks and trace drift ([inventory](docs/validation/next-thousand/README.md)) |
| 1 Dec | 248 published decision summaries, 26 held-out evaluation improvements and 26 replay recovery improvements ([inventory](docs/validation/three-hundred/README.md)) |
| 2 Dec | 5,000 offline decision, outcome, practice baseline and flag views ([catalogs](docs/validation/next-five-thousand/README.md)) |
| 3 Dec | Two faults in what models are told (stop signs already passed, pulling over for a siren) fixed; Jev and Claude Haiku rerun on the city suite: 7/12 and 10/12 ([rerun](docs/validation/city-model-pilots.md#3-december-2026-the-rerun)) |
| 4 Dec | A third 1000 improvements in 10 areas ([inventory](docs/validation/third-thousand/README.md)); one documented path for outside drivers (Phase 10's exit) |
| 5 Dec | Eight city traffic faults fixed (a van stand-off, a fire truck alongside, pull-overs held by a child, fog lefts, a ball child stand-off, a left-turn wait for a fire truck, a school bus stalled in a junction); Rules passes every leg; suite `v3` with new references ([record](docs/validation/city-traffic-faults-2026-12-05.md)) |
| 6 Dec | The eight maps outside the weekly soak driven on two seeds: five failures and the three faults their fixes exposed fixed (a driveway reverser stand-off, a pothole line, a pedestrian held at the curb, a bus-lane audit, a contraflow wait in a junction, a school bus trapped at a bend and one turning across a waiting car, an audit gap, a parking hold); suite `v4` with new references ([record](docs/validation/other-maps-soak-2026-12-06.md)) |
| 7 Dec | Mount Pleasant covering rows 19/26 to 24/26 and an East Broadway stall gone: a contraflow rider turning across a car's curve, a garbage truck and a car queued behind it, a bus lane's right-turn approach past a split street ([record](docs/validation/mount-pleasant-covering-2026-12-07.md)); four feature records' marks on the route's polyline ([record](docs/validation/route-edge-drift-2026-12-07.md)); every long vehicle waits short of a turn that would sweep over a car at the line ([record](docs/validation/corner-sweep-2026-12-07.md)); merged, no drive went from pass to fail; suite `v5` with new references ([record](docs/validation/city-faults-round-3-2026-12-07.md)) |
| 7 Dec | Repeated model runs on suite `v5`: three open-track runs each of Jev (61, 62, 62 of 62) and Claude Haiku 5.5 (60 each), guarded runs of both (62/62), both on the held-out city routes, and suite `v5` results for Rules and the cautious agent; 7.5 to 7.7 done ([record](docs/validation/model-evidence-2026-12-07.md)) |
| 10 Dec | Phase 8's exit checked on the built demo, after fixing demo links that led to a 404 ([record](docs/validation/phase-8-exit-2026-12-10.md)); the judgment set `judgment-v1` and the separation report, which find no pass margin between the drivers yet ([record](docs/validation/judgment-set-2026-12-10.md)); a second compound drive, `first-snow` (Ottawa), built but not admitted ([record](docs/validation/compound-drive-first-snow-2026-12-10.md)); a left turn no longer stands in an emergency vehicle's path when held ([record](docs/validation/emergency-left-clear-2026-12-10.md)); Rules' open-track runs of the seven `judgment-v1` members that had none, all passed and identical to its guarded drives ([record](docs/validation/judgment-rules-open-2026-12-10.md)); a latitude measure that forces the open track's flagged manoeuvres, and `judgment-v2` built on a single lapse, still with no pass margin ([record](docs/validation/judgment-v2-2026-12-10.md)) |
| 11 Dec | Rules yields to the all-walk's slow walker in rain, fog and snow, with no other drive changed ([record](docs/validation/all-walk-wet-2026-12-10.md)); the model-drive gallery at seven, both models at `blind-left` side by side; `judgment-v3` without `scramble` ([record](docs/validation/judgment-v3-2026-12-11.md)); Jev's and Claude Haiku's open-track repeats of both compound drives and the hard city legs, which leave Rules one pass ahead of Jev and Claude Haiku separated from neither, and `first-snow` admitted ([record](docs/validation/phase9-model-runs-2026-12-11.md)) |
