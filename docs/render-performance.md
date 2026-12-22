# Rendering performance

## Projected detail and shadow casters

Both rendering paths select detail **per parked car**. At 900 drawing-buffer pixels high and
a vertical field of view of 58°, the following bands are in metres from the camera. A car
keeps its current detail while it is inside a band. A camera jump can cross several bands
in one frame.

| Change moving away | Revert when closer than | Switch beyond |
|---|---:|---:|
| Replace the modelled rims with flat spokes | 12 | 16 |
| Replace the body loft with a simple shell | 26 | 34 |
| Keep the silhouette, glass, dark trim and wheels | 110 | 130 |

The scale follows the vertical focal length in device pixels, bounded between 0.6 and
2.5 times the reference. The detail control multiplies that scale. Photo mode holds full
detail through the first two bands. Paint and glass cast as a simpler shape on the
shadow cameras alone. Removing a car from parking also removes the proxy and tire contact.

With multi-draw, the renderer changes a car's geometry ID in each material batch. Otherwise,
[the instanced path](../static/js/render/parked-instances.js) groups cars by body style in
720 m cells. Each set of parts shares a dense list of active cars. A departing car's slot
takes the last member and the submitted count drops. Moving a whole cell into full detail
because one car is nearby was particularly costly on this path. The cell size trades some
additional vertex work for fewer draws. See the [matched captures](validation/graphics-2026-12-12/README.md).

Trees retain two levels. The multi-draw version switches to the distant crown beyond
200 m and back inside 180 m. The instanced version uses a group radius plus 100 m, with
10% hysteresis. Both paths use the same generated crown shapes.

## The first view of Kitsilano

The first dry frame on West 8th fills three shadow maps. With multi-draw,
it took 299 draw calls on High, down from 407, and 283 on Low, down from
391. Over eight frames after warm-up, the dry peak fell from 355 to
275 on High and from 339 to 259 on Low. In rain the High peak fell from
555 to 423. Without multi-draw, the High dry peak fell from 1,681 to 1,662.

The map origin used to be a corner shared by four batches. Even a short street
crossing the origin could require four draws for each material on every pass.
Now [cars and trees](../static/js/render/batching.js) share a 4 km cell centred
on the origin when multi-draw is available. The camera still culls each instance
independently. Streets outside the cell start a new batch.

On both paths, [outlying scenery](../static/js/render/surroundings.js) keeps one
draw per material in each 1.2 km cell. The buildings are often clustered along
the edges. After testing the whole cell, each camera tests the occupied 300 m
patches inside it. A patch includes the full extent of every object assigned to
it, including overhanging roofs. The sun can still see a caster behind the
driver, and a wet road can still reflect something outside the main view.

On the multi-draw path, the sun and headlamps can each draw the visible
[street hardware](../static/js/render/roads.js) in one call. Each camera tests whole
signal masts, street lamps and signs. The printed sign faces use a separate
draw so that the shape of each sign still determines its shadow.

The [matched profiles and camera cuts](validation/driving-cost-2026-12-13/README.md)
compare both paths. The closest detail levels, shadow maps and quality defaults
are unchanged. Use the [device report](#timing-on-the-device) to check frame
times on a particular GPU.

## Street and building geometry

In [matched eight-frame profiles](validation/graphics-2026-12-12/profiles.json), High
at the historical pedestrian pose peaked at 249 draws in daylight, including shadows. Rain used about 51 more calls per
frame and submitted 62% fewer triangles. High snow submitted 75% fewer triangles.
Without multi-draw the parked fleet at the dry start submitted 89% fewer triangles.
Estimated total memory on High dry grew by 15.4 MiB. Smaller backdrop cells can
require more draws.
Each cell has a tighter bound, and trees in the distance use simpler crowns. The wet
mirror culls against its own view depth. The skyline keeps its own haze. Off-screen
shadow casters stay available to the sun and the headlamps.

The original High dry target of fewer than 300 calls applied to the historical pose.
Before the [batching change](#the-first-view-of-kitsilano), at the dry driving start,
Low averaged 311 calls and High averaged 327 in [eight frames](validation/graphics-2026-12-12/repeat.json)
on each setting. Both sent about 2.46 million triangles per frame. The separate
[browser matrix](validation/graphics-2026-12-12/render-matrix.json) recorded 340 calls
on Low and 356 on High in one live sample. Low saves post-processing work here but
sends almost the same geometry. The traced
submission times rose in five of the six initial comparisons and varied widely between
[repeated runs](validation/graphics-2026-12-12/README.md#frame-costs) with identical
geometry. Measure the cost of the added draws on the target devices before changing
the presets.

Snowbanks use 50 m cells with multi-draw and 100 m with instancing. Each section takes
its vertices and normals from the continuous bank. See the
[cell-size trials](validation/graphics-2026-12-12/sweeps.json) for the draw and triangle trade-off.

The [building builder](../static/js/render/buildings.js) shares corners within flat
quads whose stored normals and UVs agree. It omits texture coordinates on untextured
trim, lights and beacons. Static batches drop references to the copied source buffers.
The [12-map indexing comparison](validation/graphics-2026-12-12/buildings.json) includes
the cost of the index arrays. With [all the street details](validation/graphics-2026-12-12/street-art.json),
Ottawa’s building buffers after batching fell from 213.9 MiB to 163.1 MiB, including 315
extra houses along the streets beyond the mapped buildings.

The [house detail](validation/house-detail-2026-12-21/README.md) draws window reveals, siding courses,
corner boards and front doors in the facade shader, so they add no draws. The distances to the wall's
corners on each facade vertex, a house wall's door, and the gutters, downspouts, rake boards and ridge caps
took Ottawa's batched building buffers from 111.9 MiB to 113.3 MiB (+1.2%); a door drawn on its wall drops
its box. Low leaves the gutters, downspouts, rake boards and ridge caps out of the far chunks, and compiles
the facade without its traced relief (`FACADE_TRACE`, set from the preset before the start compiles). The
plane of each house wall's run (a third number in `aWall`, so a window across a point where the outline
runs straight on keeps one room) takes Ottawa to 113.95 MiB (+1.8% over main).

## Parked wheels and sky refreshes

The following WebKit figures describe the earlier 360 m layout and its wheel-only switch.
On an Apple M5 in offscreen WebKit, the frozen Kitsilano afternoon chase view (seed 1, High,
1440 × 900) submitted 0.95 million fewer triangles per dry frame and 1.90 million fewer per
rainy frame. Switching between photo and driving wheel detail at the same pose kept the draw
count identical within each comparison. Rain took 22 ms with the original detail and 21 ms with
the driving detail. Dry took 14–15 ms and 14 ms respectively. These are median render times
over 24 frames after eight warm-ups per switch, including a one-pixel GPU readback.

The visible sky and lights follow every clock update. The prefiltered sky used by reflective
materials refreshes when the weather changes or the sun moves one degree since the previous
capture. Captures reuse the sphere and filter generator and dispose the previous render target.
The generator keeps a roughly 6 MiB scratch texture available for the next capture.
In the same dry view, 120 one-second clock increments reused the reflection map. Ten subsequent
time and weather changes left the renderer counts steady at 643 geometries and 91 textures.

## Road, shadow and reflection stability

Wet frames previously triggered WebGL feedback-loop errors: a reflective material left the
reflection texture bound as input while that same texture was attached to the render target.
Setting reflection strength to zero did not unbind the sampler. The mirror pass now unbinds
the texture and restores it afterward, including when rendering fails.

Reflection and main views also shared different generations of shadow maps. Wet frames now
update shadows in the reflection pass and reuse those fresh maps in the main pass. Scenery
detail is chosen once from the main camera before both passes, so the mirrored camera cannot
switch geometry independently. The reflection clips geometry below the road and fades at texture
borders, and blur dithering follows road coordinates rather than screen pixels.

Windshield trim, the driving instruments, drive coach and incident panel are opaque. Persistent
HUD panels avoid backdrop blur over the moving WebGL canvas; grass and reflected greenery
cannot show through the opaque surfaces. Street signs retain the same 2048² atlas and instance
batches, with proportionate printed rectangles, bold lettering, same-colour gutters, half-texel
UV insets and GPU-capped 8× anisotropy. Both sides show readable text without adding meshes or increasing render resolution.

The base ground plane now writes depth once. Road paint and surface color layers use depth
testing and a small raster bias without rewriting coplanar depth. This keeps the ground depth
stable for occlusion and avoids interpolated depth seams between overlapping triangles.

The high preset now renders at a maximum 1x pixel ratio with 2048 shadows, quarter-size
reflections, bloom and SMAA. Ambient occlusion, 4096 shadows, higher pixel ratios and half-size
reflections remain in ultra. This intentionally trades distant detail and AO for a lower GPU cost. (Since the
five-hundred batch every preset draws three shadow cascades instead, 1024² on Low and 2048² on High
and Ultra; see [graphics](reference/graphics.md).)

Hardware timer queries measured the following GPU render times against the first distance-detail
implementation, at the same 1280 × 800 CSS viewport and frozen spawn poses. Each case warmed up
for 12 renders, then sampled 12 renders. The GPU reported no disjoint clock condition.

| High preset | Mean GPU ms, first pass → current |
|---|---:|
| Dry afternoon | 14.85 → 6.97 |
| Rainy afternoon | 21.28 → 11.83 |
| Rainy night | 21.51 → 11.97 |

The current high preset uses fewer pixels and effects; these are not equal-quality comparisons.
The old wet pipeline also rejected draws due to its feedback loop. Raw GPU measurements are in
[`validation/render-stability-gpu.json`](validation/render-stability-gpu.json). GPU rendering cost
does not include CPU simulation or establish delivered FPS on another machine. Wet frames have
also been checked for zero GL errors across high/ultra/high/low transitions and during an
eight-second Rules drive that moved 50 m.

## Graphics artifact fixes (2026-10-14)

Reported as "weird artifacting, particularly for clouds and trees". Causes and fixes:

- **Dotted, crawling shading inside tree crowns and other partial shadows.** Three.js r183's PCF
  filter takes five taps on a disk rotated by per-pixel interleaved-gradient noise, which only
  averages out with temporal accumulation; this renderer has none, so every penumbra (most of each
  crown) wore a fixed screen-space dot pattern. `scene.js` replaces it with a fixed 3×3 tent of
  hardware-filtered taps (`shadow /= 16.0`): similar softness, no noise. Cost: four more shadow
  taps per shaded fragment on every preset.
- **Shadow blotches swimming over leaves.** Leaf cards sway in the vertex shader, but their shadow
  caster did not, so each card was shadowed by its own offset copy. The leaf and conifer depth
  materials now apply the same wind. The cost was not measured.
- **Salt-and-pepper leaf shading.** Leaf cards carry crown-space normals, but the double-sided
  material flipped them on back faces, lighting about half the cards from inside the crown. The
  flip is undone, and inner leaves receive less sky light (a cheap crown-depth term).
- **Dark ball in every crown.** The core that hides the sky through gaps was a smooth, grey-tinted
  sphere large enough to swallow the inner leaf cards. It is now about 20% smaller, coloured like
  the crown's foliage and textured with the leaf clusters (triplanar: three extra texture reads,
  on the core only).
- **Distant trees thinning, sparkling and darkening.** The leaf texture's mip chain averaged alpha
  below the cutoff (for a leaf-like test texture, the share of texels passing it fell from 0.20 at
  full size to 0.06 at 8×8 and to zero below) and averaged black from transparent texels into the
  leaf colour. `cutoutLevels` (`paint/cutout.js`) builds the chain by hand: alpha-weighted colour pushed into
  transparent texels, and each level's alpha rescaled to approximate full-size coverage. The real
  leaf texture holds 0.34–0.36 from 256² down to 16²; smaller levels have too few texels to match it
  (0.39 at 8², 0.31 at 4², 0.25 at 2², none at 1²), which only matters for cards about two pixels wide. Distant crowns use fewer, larger cards set slightly deeper,
  so their leaf cover matches the detailed crowns. Startup cost only.
- **Hard, crawling leaf edges.** High now renders the scene into a 4× multisampled target (no AO
  there, so no depth texture is needed) and leaves use alpha to coverage; Low gets the same from the
  antialiased canvas. Ultra keeps a single-sample target for AO and relies on its 2× pixel ratio,
  so the view switches alpha to coverage off there: on a single-sample target Three keeps the
  partly transparent edge texels as opaque fragments, which sparkled across every crown. The
  wet-road mirror pass draws the same leaves, so its target takes the main target's sample count.
- **Cloud shimmer toward the horizon.** The deck is projected onto a flat ceiling, so cells shrink
  without limit near the horizon and the finest octaves alias (and the sunward lighting term
  amplifies them fivefold). The noise now measures its pixel footprint with screen derivatives and
  fades each octave to its mean before it drops below about two pixels.
- **Blocky wet-road reflections.** The smear's per-tap jitter was quantized to 3 cm road cells,
  several pixels wide near the camera. The reflection target is now mipmapped and each smear tap
  reads the level whose texels match the tap spacing, so taps overlap without jitter.
- **Square snowflakes.** Points were hard-edged squares that grew into tiles in front of the lens;
  they are round, soft-edged sprites capped at about 1.5% of the view height. Three's `scale`
  uniform is half the CSS height, so the cap also multiplies by the pixel ratio.

Renderer assertions cover the noise-free shadow filter, leaf mip coverage and colour, swaying
shadow casters, multisampling with and without AO, alpha to coverage only where multisampled
(including the reflection pass), and the mipmapped reflection. They pass on
Low, High (rain, 4× MSAA) and Ultra (rain) with no GL errors.

Timing after the change, in a headless WKWebView (Metal) at a 1440 × 900 viewport, spawn pose,
afternoon: each render followed by a 1-pixel readback to wait for the GPU, median of 40 after 15
warm-up renders (1 ms timer resolution). Low 13 ms dry / 13 ms rain; High 15 / 24; Ultra 23 / 33.
A matching baseline run could not be completed in that session, so the added cost is not
measured; the main new cost is High's multisampled scene target (resolve plus 4× colour/depth
storage), then four extra shadow taps per lit fragment on every preset.

## HUD design review (2026-09-30)

The redesigned HUD refreshes text and statistics at most once every 100 ms. Unchanged text and
mode classes retain their DOM nodes. The decision card rebuilds only when the decision object
or autopilot state changes. Manual navigation caches route projection and turn lookup for
100 ms and invalidates the cache when the route changes. Indicator blinking still follows the
render loop; physics and decisions keep their existing cadence.

In a paused Kitsilano scene in the T3 Chromium preview, 120 repeated calls with unchanged HUD
state produced 2,040 DOM mutations before the review fixes and zero after warm-up with the
fixes. `MutationObserver` counted child, text and attribute changes across the HUD subtree.
The new HUD regression suite checks zero mutations for an unchanged update and verifies that
speed changes wait for the next 100 ms refresh. This measures avoided DOM work, not GPU time,
compositing cost or delivered FPS; the older GPU measurements above do not include this review.

Persistent panels use a dark background without backdrop filtering; instruments, drive coach
and incidents use a solid background. The low preset also removes HUD panel shadows. Speeding
uses a static highlight instead of an infinite glow animation. Reduced-motion preferences
disable CSS transitions and animations. The temporary toast retains its blur, and modal-dialog
backdrops may blur while the simulation is paused.

## First-pass geometry comparison

These earlier measurements describe the distance-detail changes before the stability fixes and
preset changes above; they are retained as the geometry baseline.

Measured on 2026-09-29 against commit `96bbd34`, using T3 Code's Electron 44 / Chromium 152
preview on macOS. Both versions used the included Kitsilano map, world seed 1, NPC seed 7,
40 traffic cars and 60 pedestrians, with the spawn poses frozen at simulation time zero and
the chase camera settled. The CSS viewport was 1280 × 800 (1920 × 1200 render buffer on high).
Each case warmed up for 12 renders, then sampled 60 renders. Counts include shadow,
reflection and post-processing passes. Raw measurements are in
[`validation/render-lod.json`](validation/render-lod.json).

| Case | Triangles before → after | Draw calls before → after | Mean CPU submission, ms before → after |
|---|---:|---:|---:|
| High, dry afternoon | 10,994,280 → 5,415,513 | 1,953 → 1,524 | 5.24 → 3.81 |
| Low, dry afternoon | 10,994,259 → 5,415,492 | 1,932 → 1,503 | 3.13 → 3.60 |
| High, rainy afternoon | 19,563,147 → 9,335,965 | 3,610 → 2,836 | 10.85 → 7.32 |
| High, dry night | 10,620,606 → 5,442,087 | 1,923 → 1,535 | 15.89 → 11.51 |

Submitted geometry falls by about 49–52%, and draw calls by 20–22%. These are single-view
samples, not guaranteed frame-rate gains. CPU timings vary with browser scheduling, garbage
collection and queued GPU work; low quality was slightly slower in this sample. The preview's
frame cadence is throttled, so it cannot establish delivered FPS. The hardware GPU profiler below
measures rendering work independently; check actual FPS in a visible browser while driving.

Smaller parked-car batches were also evaluated. They culled more geometry but increased draw
calls and CPU submission time. That measurement predates the per-car selection above.

## Traffic signal batching

Vehicle lenses, turn arrows, walk figures and hands each share one instanced mesh for the map.
Camera-facing glows share one mesh per mast so they sort near the mast's depth alongside weather
and glass. They use the same phase as their lenses. Steady phases leave the instance buffers
alone. The pedestrian face shows the walk figure and hand in turn so the opaque symbols cannot
cover each other.

Matched profiles used Boat's headless Chromium 151 with SwiftShader at 1440 × 900, High, on
Kitsilano at a frozen afternoon chase pose. Set the drive seed to 1, pause at simulation time
zero, and place the ego 28 m back from the first signal approach's far-side mast
(`sig0`, edge `e354`), centered on that approach and facing the signal. Snap the camera and
use `profileRendering` with one warm-up and two sampled frames. The counts cover the full
frame, including shadows, reflections and post-processing.

| Weather | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| Dry | 1,426 → 1,350 (−5.3%) | 2,980,675 → 2,992,841 |
| Rain | 2,646 → 2,494 (−5.7%) | 5,006,699 → 5,031,031 |

Map-wide face batches submit some off-screen lamp geometry, adding less than 0.5% to the frame's
triangle count in each profile. These measurements cover draw submission in a single view with
software WebGL. Use hardware timings to evaluate GPU performance.

## GPU weather and tire spray

Rain and snow keep their seeded positions on the GPU. The vertex shaders wrap them around the
viewing camera and apply wind, fall and snowfall sway. Each frame updates only the precipitation
clock and camera anchor, eliminating the 120,000-byte rain or 72,000-byte snow position upload
on moving frames. Rain now uses soft-edged quads stretched along the fall direction. Snow keeps
its round texture and on-screen size cap.

In rain, forward-moving road vehicles near the camera share one tire-spray batch. The closest
24 vehicles whose spray can reach the view get a slot. The shader spreads
and fades the spray behind the wheels using each vehicle's rendered pose and speed. Spray phase
follows the drive clock, so paused and replayed poses produce a consistent spray pattern.

The matched High-preset profiles reused the frozen Kitsilano chase pose above, at 1440 × 900 on
Boat Chromium 151 (ANGLE, Intel UHD 620). Counts include shadows, reflections and post-processing.

| Weather | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| Dry | 1,350 → 1,350 | 2,992,841 → 2,992,841 |
| Rain | 2,494 → 2,494 | 5,031,031 → 5,051,031 |

The rain quads add 20,000 triangles across the main and reflection passes, about 0.4% of the
matched frame. The frozen pose had no vehicle moving fast enough to spray. With spray active, the
batch adds one draw per scene pass. These profiles measure submitted geometry and calls.

## Moving traffic car batching

Ordinary fleet cars share instanced draws for repeated opaque parts with matching geometry and
material in the same 120 m cell. All four wheels share a batch even when a car is alone in its
cell. The individual parts still supply the suspension, steering, wheel spin and turn signal state.
Rear lamps with per-car emissive intensity and transparent effects keep their individual draws.
The sun shadow, wet reflection and main camera cull the batches independently.

Matched High-preset profiles used Boat Chromium 151 (ANGLE, Intel UHD 620) at 1440 × 900
on Kitsilano with seed 1 and afternoon light. Advance free drive by one second, then pause
with the ego 12 m behind the first ordinary car moving above 0.2 m/s (`car_3`), facing the same way.
Snap the chase camera and run `profileRendering` with one warm-up and two sampled frames.
Counts include the shadow, reflection and post-processing passes.

| Weather | Draw calls before → after | Triangles in both profiles |
|---|---:|---:|
| Dry | 1,958 → 1,862 (−4.9%) | 4,641,667 |
| Rain | 3,666 → 3,492 (−4.7%) | 7,783,613 |

The scene graph comparison matched all 4,158 frames across 66 drives after filtering the
new batch nodes from the capture. The actor adapter check compares the instance transforms
against the animated parts and covers light changes and cars leaving the fleet.

## Pedestrian draws and the display pass

Each person submits one skinned mesh for their body, limbs and open umbrella. The existing joints
still drive walking, cycling and carried props. The merged mesh casts and receives shadows.
Tone mapping, display-space grading, vignette and dither now share one full-screen draw. This saves
one full-resolution RGBA8 target and one draw per High or Ultra frame. SMAA reads the combined
output.

The matched High profiles used Boat Chromium 151 with ANGLE on Intel UHD 620 at 1440 × 900.
On Kitsilano with seed 1 and afternoon light, pause at simulation time zero and place the ego car
12 m behind the first pedestrian (`ped_1`), facing the same way. Snap the chase camera and use
`profileRendering` with one warm-up and two sampled frames. The counts include shadows,
reflections and post-processing.

| Weather | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| Dry | 1,149 → 1,100 (−4.3%) | 3,004,084 → 3,004,083 |
| Rain | 2,024 → 1,951 (−3.6%) | 4,873,242 → 4,873,241 |

The pedestrian scene comparison matched 4,158 frames across 66 drives after accounting for the
change from rigid parts to a skinned mesh. It covers person and joint transforms, umbrella state,
attached props and the rest of the scene graph. The animated vertices and normals were also
compared across 72 poses, including walking, falling, cycling and carrying a guard sign.
Chromium also rendered all twelve combinations of Low, High and Ultra with dry weather, rain,
fog and snow without WebGL errors.

On 2026-12-21 the same one mesh took on faces, hair, hands and clothes: about 3,500 triangles near by
and 900 further off ([people and cyclists](reference/graphics.md#people-and-cyclists)). Boat Chromium
drew the same frame of Kitsilano, seed 1, with and without the change (`render_profile.py`, four frames).
No case took a draw more, and falling snow and the powder behind cars still share one draw:

| Case | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| High, dry, at the start | 222 → 222 | 2,190,330 → 2,206,274 (+0.7%) |
| Low, dry, at the start | 205 → 205 | 1,110,947 → 1,126,891 (+1.4%) |
| High, rain, at the start | 330 → 330 | 2,976,231 → 2,994,239 (+0.6%) |
| High, snow, at the start | 251 → 251 | 2,526,287 → 2,554,231 (+1.1%) |
| High, dry, 12 m behind `ped_1` | 177 → 177 | 1,175,950 → 1,203,514 (+2.3%) |
| High, rain, 12 m behind `ped_1` | 273 → 273 | 1,781,517 → 1,815,762 (+1.9%) |

## Multi-draw batches and the wet-road mirror (2026-11-28)

Where the browser offers `WEBGL_multi_draw`, static scenery and traffic draw through `BatchedMesh`
batches ([`render/batching.js`](../static/js/render/batching.js)): one draw per material for a 1 km
cell instead of one per chunk and variant, with every instance culled against each camera on its
own. `SceneView` records the extension before the scenery is built; without it
the instanced chunks above stay. What changed:

- **Detail per object.** `BatchLOD` selects the [current bands](#projected-detail-and-shadow-casters)
  for each tree and parked car. A parked car's four wheels are two instances in a multi-draw
  wheel batch: a rear pair every car shares, and a front pair with the steering angle baked in. A pull-out hides the car at every level.
- **Trees and parked cars** share one batch per material and cell, whatever the variant or body
  style. **Road layers and building walls** fold every chunk mesh of a material into one batch
  (`batchStaticMeshes`); each chunk stays its own culled instance.
- **Moving traffic** shares one batch per material for every car in the fleet, the driven car
  included. The rear lamps join them: each car's brake and light glow rides in its instance
  colour's alpha. Contact-shadow decals of one size share a batch. Past 150 m a car leaves out its
  plates and brightwork.
- **Street signs** merge their 250 m chunks into one instanced mesh per atlas page (with or without
  multi-draw), and the outskirts' houses, apartment blocks and towers share one facade material, with
  the window pattern per instance, in 1.5 km chunks.
- **Daylight headlamps.** The driven car's unlit spot lights stay out of the frame, so no daytime
  frame renders the headlamp's shadow map (about 90 draws).
- **The mirror** draws no ground layer (they face away from it: they now sit on a layer only the main
  camera renders), nothing wholly beyond the fog's reach (2% of a surface's colour left), no prop
  narrower than one of its texels, and no contact shadow or light pool. Rain rings the reflections
  in standing water near the camera.
- **Post-processing.** The display pass adds the half-size composited bloom as it tone-maps, so the
  bloom no longer copies itself onto the full-size scene target. Ultra multisamples like High: its
  ambient occlusion reads a half-size depth prepass (opaque surfaces with one colourless material;
  leaves with their swaying shadow-depth material), so leaf edges keep alpha to coverage.

Matched profiles: Boat Chromium (SwiftShader, which offers `WEBGL_multi_draw`) at 1440 × 900,
Kitsilano, drive seed 1, afternoon, simulation time zero, the ego car 12 m behind the first
pedestrian (`ped_1`) facing the same way, chase camera snapped; `profileRendering` with one warm-up
and two sampled frames, measured by `scripts/render_compare.sh` against `52461513` with each tree on
its own server. Counts include shadows, the mirror, the Ultra prepass and post-processing.

| Case | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| High, dry | 1,100 → 290 (−74%) | 3,004,083 → 1,682,578 (−44%) |
| High, rain | 1,951 → 468 (−76%) | 4,873,241 → 2,874,783 (−41%) |
| Ultra, dry | 1,104 → 457 (−59%) | 3,004,087 → 2,820,896 (−6%) |
| Low, dry | 1,083 → 274 (−75%) | 3,004,066 → 1,682,562 (−44%) |

In the dry High frame the main pass went from 837 draws to 207 and the shadow pass from 159 to 67;
the headlamp shadow pass is gone. In rain the mirror pass went from 841 draws to 138, so rain no
longer doubles the frame. Ultra's 183 post-pass draws include the new depth prepass. Triangles fall
because detail is chosen per object rather than per chunk. The remaining dry draws are mostly the
road layers and road furniture (63), two cyclists (35), feature scenery (32), the outskirts (28),
parked cars (28) and street trees (20). The software-rendered frame's CPU submission time fell in
every matched case, by 29–63% over two runs, but SwiftShader rasterises on the CPU, so these are
not GPU timings or frame rates; check those in a visible browser with `?stats=1`. The frames before
and after look the same in each case (the screenshots, at 640 × 400 after profiling, are in
[`validation/five-hundred/shots/03-render-pipeline/`](validation/five-hundred/shots/03-render-pipeline/)).

## Work that interrupted a drive (2026-12-14)

A frame that links a shader program, rebuilds a batch or triggers a garbage collection can miss
its turn even when the average frame is quick. Counting [each frame's work](#reading-spike-records)
over ten-minute drives found these causes in the renderer, now removed:

- **Later actors compile before the drive.** A hidden group holds one sample of each material a
  later actor can bring (a feature view's [`warm`](feature-interface.md), the route's overlays). It
  is never in the scene, so it is never drawn, and it covers a change of weather, time or quality too
  ([`laterGroup`](../static/js/render/precompile.js)). It compiles [after the first
  picture](#from-the-click-to-the-first-picture-2026-12-21).
- **Dusk compiles before it comes.** With a running clock the headlamps go on at dusk, which changes
  the light count in every lit material's program. Each precompile now covers both sides of it.
- **Traffic batches grow in place.** A batch used to be rebuilt, and all its geometry sent again,
  whenever a car with a new body style arrived. [`MultiDrawTraffic`](../static/js/render/traffic-cars.js)
  now keeps half as much room again for new shapes and adds them to the batch. One that outgrows
  its room is rebuilt, without the shapes that have not been drawn for a while.
  A batch no car uses is hidden, and released after 1,800 frames rather than 120 (two seconds at
  60 Hz). Cars with their high beams up share one lens material, so they share a batch: each used
  to bring its own.
- **Culling leaves little garbage.** `SceneBatch` ([`render/scene-batch.js`](../static/js/render/scene-batch.js))
  keeps each instance's bounding sphere in a typed array and tests it there. Three's own loop left
  5.5 MB a frame to collect in the dry drive, and this one leaves 0.09 MB. A batch that sorts,
  an array camera and wireframes still use Three's loop. What it sends has since
  [changed](#draws-behind-a-multi-draw-2026-12-16).

The [measurements](validation/steady-frames-2026-12-14/frame-spikes/README.md) rank the causes before
and after, and list what remains.

## Draws behind a multi-draw (2026-12-16)

The draw counts in this file count calls from JavaScript. A multi-draw is one call however many
entries it holds, and Three gives it one entry per visible instance. A driver without native
multi-draw issues every entry as a draw of its own. We expect that of Safari and of Chrome on a Mac
(Metal) and on Windows (Direct3D), but have not traced it there. The dry Kitsilano
frame was a few hundred calls and over 9,000 of those draws.

- **One entry per shape.** [`SceneBatch`](../static/js/render/scene-batch.js) sends an instanced entry
  for each shape in view, not one for each instance. Two small patches carry it: one to Three's
  batching shader chunk, made at load, and one to the [vendored renderer](../static/vendor/three/README.md).
  Transparent batches keep their instance order, so an entry there covers a run of neighbours that
  share a shape. The batches' lists have since moved into [one texture](#cheaper-steadier-frames-2026-12-21).
- **Parts in the same place are culled together.** A parked car is an instance in ten batches, and a
  tree's core and crown share a pose. Batches whose instances have the same poses share a `BatchSite`,
  which tests each pose once for a camera, 64 m ground cells first. A site's sphere covers all its
  parts, so a few more are drawn just outside the view (0.4% more triangles).
- **One walk of the scene a frame.** Three walks every object for the world matrices, again for each
  camera and again for each shadow map. [`FrameScene`](../static/js/render/frame-scene.js) walks once,
  updates the matrices and lists what can be drawn. Every pass then visits about 630 objects, not 3,200.

Measured in headless Chromium on Boat (SwiftShader), Kitsilano, seed 1, 40 vehicles, High, against
`81b082d7`:

| Per frame | Dry before → after | Rain before → after |
|---|---:|---:|
| Draws the driver may issue | 9,146 → 659 (13.9× fewer) | 10,659 → 960 (11.1× fewer) |
| Calls from JavaScript | 240 → 240 | 377 → 377 |
| Render script time, median | 9.1 → 7.6 ms (1.2×) | 23.2 → 16.0 ms (1.45×) |
| Whole frame's script time, median | 19.4 → 18.0 ms (1.1×) | 38.1 → 30.8 ms (1.2×) |

Script times come from 1,200 frames a side in alternating slices on a shared host, with the GPU work
skipped, so compare the ratios and not the milliseconds. SwiftShader rasterises on the CPU and cannot
show what fewer draws save a real driver.

**In Safari the gain is small.** One-minute [timed drives](#timing-on-the-device) on an M5 MacBook Pro
on mains power, Safari 27.3, 1512 × 830, Kitsilano, seed 1, 40 vehicles, dry, 16 December:

| | High before → after | Low before → after |
|---|---:|---:|
| Frames per second | 57.8 → 59.0 | 57.0 → 59.6 |
| Frame interval, p95 | 22 → 21 ms | 23 → 19 ms |
| Render script time, mean | 3.1 → 2.4 ms | 3.2 → 2.2 ms |
| Worst interval | 34 → 73 ms | 54 → 143 ms |
| Stalls over 50 ms | 0 → 4 | 1 → 3 |

Safari appears to cap the page at 60 frames a second, so these runs had little room to improve. That cap
is also the likely reason [Low was no faster than High](validation/webkit-mac-2026-12-14/README.md) on
14 December. Read the table as a first look, because the runs do not match: the ones after the change
ran at 18:18 and the ones before at 15:30, on different streets, and one used Rules where the rest used
Jev. The High run before the change carried no note, and is identified by how it counted uploads.

**The longer stalls are unexplained.** The 143 ms frame first drew 17 new geometries; others slowed the
simulation and the render together. Ten-minute High drives on both versions, with the same hour, route
and driver, would show whether the change causes them and what it gains where High used to slow down.
Chrome on Metal and Direct3D is not measured.

The picture is the same. Each revision drove the same route, and 34 stills were compared pixel by pixel at
640 × 400: High in six mixes of weather and light, Low, Ultra, Calgary, and High without multi-draw.
33 were identical. In one rainy Ultra night still, 2 of 256,000 pixels differed by one level of 255.
(Ultra seeds its occlusion noise at random, so any two loads differ until that noise is fixed, as it
was here.)

`profileDrawCalls()` reports the first row as `driver_draws`.
`scripts/test_scene_batch.mjs` checks the patches, the entries and the shared culling, and
`scripts/test_frame_scene.mjs` checks the list and its matrices against Three's own walk. After a
Three upgrade, the first fails if either patch no longer applies. The `/tests` renderer checks draw a
small batch on the GPU and compare it with separate meshes.

Two rules follow for new render code:

- Nothing may add to the scene, remove from it, or show a hidden object while `SceneView.render` runs.
- Nothing may move a fleet car or bicycle after `updateVehicles` has added it to its batch, until the
  frame is drawn. `FrameScene` takes those as already placed (`posed`).

## Opening the app and its menus (2026-12-17)

- **One script.** The page's modules arrive as [one script](reference/development.md#joined-modules)
  that the browser keeps, instead of 400-odd requests on every visit.
- **The menu comes first.** A plain visit opens Drive Lab as soon as the app's code runs, over the
  street being built behind it. Until the street is there, the map's own streets light up behind the title
  ([`ui/title-backdrop.js`](../static/js/ui/title-backdrop.js)) and a line across the top shows how far it has got.
  The [loading page](#from-the-click-to-the-first-picture-2026-12-21) of a drive opened by its link shows the same.
  Pick a drive early and the card says **Starts when the street is ready…**. A challenge opens
  without waiting.
- **The street is built in slices.** A builder that takes long is a generator that yields between
  streets, houses or parked car styles, and [`inSlices`](../static/js/slices.js) lets the page handle
  input and draw every 8 ms. `buildRoads` and the other plain functions still build everything at once.
- **The builders do less.** Window and wall textures, merged geometry and house fronts are made with
  fewer canvas operations, copies and lookups. The 12 bundled maps' scenery (156 pieces) and 47
  generated textures hash the same as before.
- **Nothing is drawn behind a menu.** While a dialog is open over a paused world, the app skips
  frames until something in view changes, such as the window's size, the weather, the hour or the
  camera. The title screen is the exception: its camera drifts at about 30 frames a second
  ([`ui/title-view.js`](../static/js/ui/title-view.js)). It holds still with reduced motion, after 90 seconds, and on a
  device that takes over 70 ms a frame.

When you add a builder that takes more than a few milliseconds, write it as a generator and run it
with `inSlices`. `scripts/test_slices.mjs` checks the helpers, and **Drive Lab before the street** in
`scripts/test_browser_pages.py` holds the map back and picks a drive before it arrives.

The [measurements](validation/quicker-start-2026-12-17/README.md) compare startup before and after,
with the menus side by side.

## A lighter distance on Low (2026-12-19)

Low and High submitted the same geometry. Low now draws cheaper shapes at the far end of the street, and at the
dry Kitsilano start it submits half the triangles it did: 1,234,974 on the first frame, down from 2,473,035. Its
draw calls did not rise, and High and Ultra draw what they did. The [results](validation/low-detail-2026-12-19/README.md) have
the other weathers, Ottawa, a phone-sized window and the pictures.

One table, `FAR_DETAIL` in [`far-detail.js`](../static/js/render/far-detail.js), holds a distance for
each kind of scenery. A preset without a row draws every shape as built, so High and Ultra never make the
cheaper ones.

- **The last level changes, not the number of levels.** Past its distance a parked car, tree or street light swaps its
  farthest shape for a cheaper one. The cheaper shape joins the same batch, so it adds no draw call. The two limits
  at each distance keep the hysteresis.
- **Static chunks leave out their thin parts.** A builder marks them as it emits them (`thin` and `fine` in
  [`geo.js`](../static/js/render/geo.js)), and a far chunk draws the rest with another index over the same vertices.
- **The houses' fine trim ends sooner.** Railings, brackets, stair treads and shop doors are [built as the car comes
  near](reference/graphics.md#surfaces-and-buildings) (`near-trim.js`), within 88 m, or 48 m on Low.
- **Yards end sooner.** Past their distances the [fences, plants, painted ground and lot cars](reference/graphics.md#yards-and-parking-lots)
  are left out instead of swapped, because their farthest shapes are already a few triangles.
- **The backdrop changes shape inside its batches.** With multi-draw it is one batch per material, and
  `MeshSwap.swapBatch` adds the plainer shapes to each batch the first time Low asks and switches every instance to them.
  Without multi-draw `MeshSwap.swap` changes each mesh's geometry.
- **The far sun shadow draws every caster's cheapest shape.** Its map and reach are unchanged.
- **The first 40 m never change** (`KEEP_M`). The user's detail scale multiplies the table's distances, but no scale or window
  size brings a cheaper shape closer than that. The distances follow the lens and the window's height. Photo mode ignores the table.
- **People, cyclists, animals, signals, signs, markings, crossings and the cars' lamps have no entry.** Don't add one.

To make new scenery lighter on Low, give its `BatchLOD` a `kind` and its parts a `far` shape, or pass a static group
through `batchStaticMeshes`, and add it with `SceneView.addScenery`. A part made only of thin pieces would vanish whole, so pass
`box` the side a viewer sees as `face`. `scripts/test_far_detail.mjs` checks the table, the 40 m floor and that switching
presets in a drive gives what a fresh load gives. `scripts/test_far_detail_draws.mjs` compares each cheaper shape with its own.

## Large vehicles, and Low's budget (2026-12-22)

The detailed buses, trucks and emergency vehicles, the new house fronts and the people of 2026-12-21 had put Low 10%
over what it drew before them, and eight large vehicles cost 210,000 triangles, up from 19,000. Now:

| Triangles | Before the overhaul | With it | Now |
| --- | ---: | ---: | ---: |
| Low, median of the 24 recorded views (dry, 14:00) | 874,572 | 963,893 | 813,278 |
| Low, most of any view | 1,426,197 | 1,594,599 | 1,255,146 |
| Low, view furthest over what it drew before | | +26.8% | +3.2% |
| Eight mixed large vehicles in a Toronto street, High or Low | 18,796 | 210,000 | 29,750 |

- **A large vehicle has two plainer versions**, on every preset, because no preset may change anything within 40 m.
  `model()` in [`coachwork.js`](../static/js/render/coachwork.js) builds a vehicle three times. In the plainer ones, rounds
  have fewer sides, bevels are square and parts under a pixel wide are left out, by how far a corner may stray
  (`STRAY_M`). `VehicleDetail` swaps the shapes in place at 10 m and 25 m (`LARGE_DETAIL_M`), where a pixel is as wide as
  that, so there are no more draws. Give a part a setting of its own with `detail(near, plainer, plainest)`. The plainer
  versions are built one a frame, once the first vehicle of a kind has been drawn whole, so it holds up no more than before.
- **Its shadow is one draw.** The closest shadow map gets the plainest body and wheels, and the wider ones a few long
  boxes round them. Add a vehicle with `VehicleDetail` and `SceneView.addScenery`, as `feature-views.js` does. Without
  them it is drawn whole at any distance, so a script that measures one has to do the same, and call `prepare(true)`.
- **Low opens a map with its houses' walls and all trim in 60 m chunks** instead of 180 m ones, so each camera takes fewer
  it cannot see. They are nearly nine triangles in ten; with the rest in small chunks too a street opened 0.2 s later.
  High keeps its chunks, because their order decides a few pixels where two surfaces meet. After a change from High to Low
  the large chunks stay until the next map.
- **On Low the houses' fine trim casts a shadow in the closest map alone**, and parked police cars take the fleet's
  far body.
- **Parked cars share their rear wheels**, whatever the angle of the front ones. That takes 8 MB off the graphics
  memory.

`scripts/test_large_vehicle_detail.mjs` fails if the eight cost over 30,000 triangles or a version adds a draw, changes the
outline from any side or loses a part. **Low's budget** in `scripts/test_browser_pages.py` draws two recorded streets and
fails 5% over what they came to before the overhaul.

## Natural lawns (2026-12-21)

The ground, traffic islands and park lawns now share one [world-space grass](reference/graphics.md#lawns-and-sidewalks)
instead of a picture repeated every 14 m. It adds no draw call and no triangle on any preset: the 24 recorded views draw
what they drew, on High and Low, in every weather and at night. Kitsilano's first frame draws 276 calls on High and 260
on Low as it did (397 and 284 in rain), and its estimated GPU memory rises 1.5 to 1.6 MiB (1.0 to 1.1 MiB measured
before the field followed the streets past the map, plus the 0.5 MiB that added). The
[results](validation/natural-lawns-2026-12-21/README.md) have the pictures and the tables.

- **Low reads what it read.** A pixel of lawn reads three textures on Low, as the old ground did: the map's lawn field,
  the shared noise and the blades. High and Ultra add a second blade sample, a larger noise and the blades' tilt, behind
  the `LAWN_DETAIL` define, which `SceneView.setQuality` sets before the startup precompile.
- **One field per map.** The field (2.5 MiB with its mip chain, at most 700 × 700 texels) and the blades (1.3 MiB) are
  the new memory. The field covers the map and follows its streets out to 150 m past its extent, fading out over its
  last 30 m. The old grass picture goes where no park garden bed uses it. Each map holds 2.5 MiB more on either preset,
  3.8 MiB on the four whose garden beds keep the old grass.
- **The estimate counted a copy.** The old ground's copy of the grass picture shared its upload but was counted as a
  second texture. The noise was never counted, because the streets bind it inside their shaders, and the lawns list it.
  So the estimate rises about 1.5 MiB, or 2.8 to 2.9 MiB on the four garden-bed maps, less than the card holds.
- **The bake runs in a worker.** While the roads are built, the page only turns the curbs, walks, walls and lots into
  typed arrays (under 4 ms in Node). A worker (`render/lawn-worker.js`) draws the field from them in 50 to 110 ms while
  the rest of the street is built, and the street doesn't wait for it. Against the integration tree, building the
  scenery took 0.13 s less on Kitsilano and 0.22 s less on Ottawa, and the street was ready 0.07 and 0.14 s sooner
  (paired medians of 14 turns). The worker answered over a second before the street was ready in all 28 visits.
  A field that comes after the street is on screen fades in over a second. If the worker can't start or fails while
  the street is being built, the page bakes the field in 4 ms slices before the first frame; if it fails later, or
  sends nothing for 5 s once the street is on screen, the page bakes it between frames.

Keep new lawn detail inside `#ifdef LAWN_DETAIL`, so Low keeps its three reads. `scripts/test_lawn.mjs` counts them.

## Residential streets at night (2026-12-21)

Street lamps light the house fronts, porch lamps light their porches and lit rooms spill a little light
below their windows. By day a frame draws exactly what it did. A night frame adds two draws on High and
one on Low. The [results](validation/night-streets-2026-12-21/README.md) have the 12 maps, the weathers
and the pictures.

- **No new lights by day.** The porch light and the window spill are two meshes that are hidden while
  `lighting.night` is zero (`showsAtNight` in [`atmosphere.js`](../static/js/render/atmosphere.js)). By day
  the 24 recorded views are the same picture, byte for byte, with the same draws and triangles.
- **The house fronts reuse the street lamps.** Walls, porches, hedges, fences and trunks take the
  [analytic street lamps](reference/graphics.md#night-lighting-and-weather) the ground already takes, but
  only the nearest 8 on High (10 on Ultra, 4 on Low) instead of 16, so the wall shader's loop is shorter
  than the road's. These materials add no draw.
- **Low leaves out the window spill.** It keeps the porch lamps, which are a few hundred quads, and its
  night frame adds one draw and up to 5% of its triangles.
- **Only street-facing walls spill.** A wall within 40 m of a road whose outside faces it gets a strip,
  so fewer than half of Kitsilano's walls get one.
- **Built in slices after the first frame.** The porch quads and the wall strips are built by a generator
  that yields every 64 porches and 16 buildings ([`home-lights.js`](../static/js/render/home-lights.js)).
  `main.js` runs it in 4 ms slices once the first frame is on screen, after the back yards, rather than in
  the scenery phase, where it cost 30 to 120 ms; `window.__jev.advance` finishes it first, as it does the
  back yards, so a headless picture at night has the lights. A drive that opens after dark builds them first.
- **Three more programs.** A porch quad and a wall strip in the porch light's and the window spill's own
  materials are among the samples compiled for later (`homeLightSamples`, in `laterGroup`), and the first
  two night frames link nothing new.

The buffers stay in memory by day, about 1.2 MB at the Kitsilano start. `scripts/test_home_lights.mjs`
checks the porch quads, the street-facing walls, the hiding by day and on Low, and that each strip
carries its wall's facade (its run's corners and plane, door, style: 36 bytes a wall) and lights the windows
that wall draws. The spill takes the walls the buildings were drawn from (`userData.facadeWalls`, let go once
it is laid) rather than working them out again, and one road lookup from each building's middle skips the
buildings out of reach of a street.

## Back yards after the first frame (2026-12-21)

The [side and back yards](reference/graphics.md#yards-and-parking-lots) add a third more pieces to the yards, and the
street still opens sooner than it did without them. The [results](validation/back-yards-2026-12-21/README.md) have the
timings, the costs and the pictures.

- **The side and back yards wait for the first frame**, unless the
  [yard worker](#from-the-click-to-the-first-picture-2026-12-21) has planned them by then. `yardSteps` draws the front
  yards while the street loads. The steps in its `userData.later` plan the rest where no worker has (`laterSteps` in
  `yard-plan.js`) and add them in 4 ms slices once the first frame is on screen. Their shapes are in the yards' batch from the start (`LATER_KINDS`), so they add
  no draw call. Their ground is one more batch.
- **No step of theirs is long.** The last look over the back fences yields every 512 pieces (`SWEEP_STEP`), the ground
  of a wide square without multi-draw every 4,096 quads (`GROUND_STEP`), and choosing the street each house faces
  after every side. In Node on Boat the longest step of any map is under 3 ms, where it was up to 15 ms.
- **The planner is let go when they finish.** Its grids and the front yards' plan stayed in memory for the whole
  drive, 51 to 104 MiB of JavaScript memory on the maps measured. The steps now drop them, even though `main.js`
  still holds the steps for `__jev.advance`.
- **The yards' pictures are painted while the map downloads.** `atlasSteps` needs no map, so `main.js` starts it beside
  the map request and hands the pixels to `yardSteps`. The paint worker now paints them, and their mip chain
  ([pictures painted ahead](#pictures-painted-ahead-2026-12-21)).
- **The street furniture is placed once**, for the yards, which keep clear of it, and for `buildStreetFurniture`.
- **The roads are built after the lots are planned**, so `roadSteps` can drop the curb at each one's entrance
  (`entrances`).
- **The planner looks less.** The squares a driver looks across have a grid of their own, one cell to a 2 m square,
  and a parking lot's ground is tried at every fourth cell before every cell. The plans of all 12 maps are the same.

A builder that needs the yards' plan, as the curb cuts do, waits for its part of it (`yardsAhead.part`). Anything the side and back yards
place must be in `LATER_KINDS`: `scripts/test_yards.mjs` fails on a shape the batch was not built with, and the yard
plan checks on a kind outside it on any of the 12 maps. `scripts/test_back_yard_slices.mjs` fails a step over 8 ms,
or a planner a forced collection does not free, on Kitsilano and Ottawa with and without multi-draw.

## Pictures painted ahead (2026-12-21)

The graphics overhaul painted new pictures on the page's thread while the street was built (the lawn's blades, the
walls' fine finish, the yards' atlas), and the street opened later than on `main`. A worker now paints every startup
picture that needs no map and no canvas while the map downloads and the graphics are set up, and the street opens no
later than on `main`. The [summary page](validation/graphics-overhaul-2026-12-21/README.md#opening-a-street) has the
timings.

- **21 pictures move off the page's thread.** `render/paint-worker.js` paints them in the order the street makes them:
  the walls' finish, the shingles, flat roofs and their surface maps, hedges, sidewalk concrete, the yards' atlas with
  its mip chain, curbs, asphalt and their surface maps, crack sealing, mulch, the conifers' needles with their mip
  chain, bark, the garden grass, the water's ripples and the lawn's blades (`PAINTERS` in `paint/pictures.js`). The
  recipes moved unchanged from `textures.js` and `yard-kit.js` into `static/js/paint/`, which the textures and the
  worker share.
- **The same bytes.** Under Node, the 50 textures, pictures and mip chains a one-off check made hash the same as before
  the move. The 24 recorded views are the same to the byte on High and on Low, with the same draws, triangles and
  estimated memory.
- **A texture takes what has come.** `painted("name", recipe)` gives the worker's pixels if they have come and paints
  them on the page otherwise, so the first frame is the same either way. The lawn's blades are made in the scene's
  constructor, before the worker can answer: `paintedLater` fills them in as they come, and `paintsDone` waits for them
  (2 s at most) before the scenery phase ends. The yards wait for their atlas the same way (`paintedSoon`). With no
  worker, with one that fails, and in Node, every texture paints its own.
- **The worker starts without a message.** A message to a worker that is still loading waits for the page's thread
  to pass it on, and that thread sets up the graphics in one task of about 1.4 s. When the page sent the worker its
  list, the worker had loaded by 0.6 s but began to paint at 1.9 s, after the scenery had started. Now it paints as
  soon as it loads, and all 21 pictures reach the page within 10 ms of the scenery starting.
- **What it saves.** Against the overhaul before it (`08bba9a2`), the page's thread spends 0.36 s less CPU building
  Kitsilano's scenery and 0.33 s less on Ottawa, 66 ms less setting up the graphics and 32 ms less waiting for the
  drive's status (paired medians of 20 turns). Against `main` it spends 0.17 s less on the scenery of both maps.
- **What it costs.** The worker takes the joined script the browser has kept and compiles it in about 0.1 s, then paints
  for about 0.6 s on its own thread. With SwiftShader, which draws on the same CPU, the graphics setup took 0.09 to
  0.21 s longer than on `08bba9a2`, about as long as on `main`; on a GPU it should not, but that was not measured.
  A picture a map doesn't use (the water's ripples where there is no water) is painted and let go.

**Agent rules.**

- Give the worker a picture only if it needs no map, no canvas and no document. Put its recipe in `static/js/paint/`,
  which may not reach Three.js (`scripts/import_graph.mjs` holds it to the headless layer) and draws no random number.
- List it in `PAINTERS` where the street first makes it, and have its texture ask for it with a literal name,
  `painted("name", recipe)`, `paintedLater` or `paintedSoon`. `scripts/test_paint_ahead.mjs` fails on a painter no one
  asks for, a name with no painter, a picture that differs from the page's or draws a random number, and the
  fallbacks.
- Don't send the worker anything during startup: the message would wait for the graphics setup.
- A texture the page makes before the scenery (in the scene's constructor) must take its pixels with `paintedLater`.

## From the click to the first picture (2026-12-21)

Two versions take turns in [`scripts/startup_times.py`](../scripts/startup_times.py), which says when the controls work
(`ready`), when every shader made so far has compiled (`linked`) and how long the page stopped answering (`frozen`).

- **A worker plans the yards.** Planning the gardens and parking lots took about a second of the page's thread.
  [`yard-worker.js`](../static/js/render/yard-worker.js) runs the same `YardPlanner` on the map the page sends it and
  answers in three parts: the lots' entrances for the roads, the front yards, then the side and back yards
  ([`yards-ahead.js`](../static/js/render/yards-ahead.js)). While it works, the page builds what needs none of them.
  The plan comes back as numbers in transferred arrays ([`yard-pack.js`](../static/js/render/yard-pack.js)).
  `scripts/test_yards_ahead.mjs` checks that it matches the page's own, and that a worker that fails, never answers
  or can't start leaves the page to plan its own. The worker reads only modules without Three.js
  (`scripts/import_graph.mjs --check`).
- **Shaders compile while the street is built.** The page used to ask for every program at the end, then wait for all of
  them. `SceneView.compileAhead` now asks for a piece's programs when the piece is finished, for the lights the street
  will have (`lights` in `main.js`).
- **What the first picture doesn't show compiles after it**, one program at a time and never while the compiler is
  behind (`compileRest`): hidden objects and samples of later actors. Mark an object each frame shows or hides for
  itself just before it draws, as the lit signals' glow does, with `userData.drawsSoon`, and its programs compile before
  the first frame. A change of weather, time or quality goes the same way: what shows first, then the rest.
- **Three asks its questions before anything is drawn.** The first time Three draws with a program it reads its log and
  looks up its uniforms, and the answer waits for everything the GPU process was sent before. In the middle of the first
  frame that was all of the frame's drawing so far. `ProgramPrimer.all` asks in 8 ms slices once the programs
  have linked, and only then is the first frame drawn. What compiles later is asked about after the picture is up.
  No other frame is sent until then, since each would only queue behind the first.
  A drive that opens with its route compiles the ribbon, ring and pin before that too. A tab opened in the background,
  whose timers are slowed, asks what is left when it is looked at.
- **The roofs' snow is made ahead**, in 4 ms slices after the yards and home lights, and holds 11 MB on Kitsilano. The
  first change from dry to snow stops the page for 151 ms (it was 266 ms). Most of what is left is the snow's own
  shaders, which still compile as it comes.

Medians of seven visits a side to Kitsilano in dry weather, the versions taking turns on one 16-core Boat sandbox. It
runs headless Chromium, which compiles and draws with the CPU, so shaders take far longer than on a graphics card.
Times are from the click:

| | `ab83993d` | Now |
| --- | ---: | ---: |
| High, first visit: the controls work | 4.9 s | 4.9 s |
| High, first visit: every shader ready | 9.5 s | 6.6 s |
| High, first visit: longest freeze | 4.7 s | 1.8 s |
| High, return visit: the controls work | 4.3 s | 4.3 s |
| High, return visit: every shader ready | 8.3 s | 5.3 s |
| High, return visit: longest freeze | 4.1 s | 0.7 s |
| Low, first visit: the controls work | 5.2 s | 5.2 s |
| Low, first visit: every shader ready | 10.1 s | 7.6 s |
| Low, first visit: longest freeze | 5.3 s | 2.3 s |
| Low, return visit: the controls work | 5.5 s | 5.4 s |
| Low, return visit: every shader ready | 10.0 s | 6.0 s |
| Low, return visit: longest freeze | 4.7 s | 0.7 s |

The controls work no sooner. They used to work behind an empty canvas, and the street can now be seen when they do.
The compiler shares the processor with the page here: on a sandbox with busy neighbours, the controls on High came
1.3 s later on a first visit, while the shaders were still ready 2.3 s sooner. With 4 cores they come
[about 1.6 s later](validation/game-overhaul-2026-12-21/README.md#opening-a-street). A first visit downloads 0.3 MB more.

Behind the title screen (High, a first visit, five visits a side), the title's longest frozen frame went from 5.0 s to
0.7 s and every shader was ready in 7.9 s rather than 9.8 s. The street's controls were ready about 0.4 s later.

Both were measured before the page asked Three's questions ahead of the first frame. With that, the longest freeze is
[0.3 to 0.6 s](validation/game-overhaul-2026-12-21/README.md#opening-a-street) in all of these but Low's return visit,
which was not measured again.

### What the page keeps

A phone's browser may close a page that holds too much. [`scripts/page_memory.py`](../scripts/page_memory.py) opens a
street on several versions, collects the garbage, and says what is still held at the first picture and after a drive
with the later yards, home lights and roof snow done. `dd141991` had the faster start, the closer house detail and the
new art, but let nothing go. Medians of two visits a side to Kitsilano in dry weather, driving a minute, in MB:

| | `ab83993d` | `dd141991` | Now |
| --- | ---: | ---: | ---: |
| Low, held at the first picture | 418 | 624 | 257 |
| Low, held after a minute's drive | 395 | 663 | 300 |
| Low, peak heap while opening, garbage included | 692 | 976 | 854 |
| Low, peak of the page's process | 966 | 1,245 | 1,114 |
| High, held at the first picture | 419 | 616 | 351 |
| High, held after a minute's drive | 395 | 662 | 396 |
| High, peak heap while opening, garbage included | 650 | 890 | 751 |
| High, peak of the page's process | 913 | 1,160 | 1,054 |

What is held repeats within 10 MB. The peaks depend on when the browser collects its garbage, and vary by up to 150 MB
between visits. They are still 100 to 160 MB over `ab83993d`. The page holds less than that version at the first
picture, so the rest is garbage not collected yet and, in the process, the workers that plan the yards and paint the
ground, which end once they have answered. A phone was not measured.

- **The houses' builders are emptied** (`release()` in [`geo.js`](../static/js/render/geo.js)), about 230 MB. The fronts
  drawn only up close ([`near-trim.js`](../static/js/render/near-trim.js)) keep the functions that draw them, and those
  keep every builder of their block. The builders also hand their numbers over instead of copying them (`own`), so the
  street isn't in memory three times while it is built.
- **Shapes that never change go once the graphics card has them**
  ([`sent-arrays.js`](../static/js/render/sent-arrays.js)), about 125 MB on Low. A lost graphics device already meant
  reloading the page, so nothing needs them back. On High the page keeps the ones Low would make its cheaper shapes
  from, about 95 MB, until Low is chosen.
- **The roofs' snow is still made ahead** on a dry drive. It holds 11 MB, and leaving it until it snows would add
  about 80 ms to the first snowfall's freeze.

**Agent rules.**

- Nothing may read or change a shape after `batchStaticMeshes` has it, or after a `BatchLOD` made with `fixed: true`
  has drawn it: its arrays are empty. Leave `fixed` out for a batch that takes more shapes later.
- Use `attributeBytes` for an attribute's size, not `array.byteLength`.
- Call `release()` on a builder once its geometry is made if any function that outlives the building can reach it.
- `scripts/test_sent_arrays.mjs` checks what the houses and parked cars keep. To see who holds the rest, save heap
  snapshots with `page_memory.py --snapshots` and read them with [`scripts/heap_owners.mjs`](../scripts/heap_owners.mjs),
  which can also compare two.

### The loading page

A drive opened by its link shows the neighbourhood's name, its city and a line about it (the map's own description)
over its streets, which light up as the street is built. The line across the top is the share of the measured time
each finished piece stands for (`STREET_DONE` in [`ui/loading.js`](../static/js/ui/loading.js)), so it moves at a
steady rate and never goes back. When a change moves the pieces' times, `startup_times.py` prints them (`line`) and how
far the line strays from the clock (`line off`).

The page stays until the first picture is on screen, back yards and home lights included where they are ready, then
fades off it in 0.2 s; it goes at once with reduced motion. Until then the simulation's clock is stopped and input
is dropped, so a drive starts at the same moment whatever the graphics card took. Nothing behind the page takes the
focus or answers a shortcut (only `L` and `X`, which open over it). `__jev.advance` uncovers the street at once.

## Cheaper, steadier frames (2026-12-21)

A minute of driving was profiled on Kitsilano, Ottawa and Toronto, on Low and High, in dry weather and rain. Then the
largest costs were removed in order. The pictures are the same.

### Where a frame's time went

On `ab83993d`, a dry High frame on Kitsilano spent about 60% of its script time in `SceneView.render`, 20% in the
simulation, and the rest on placing the actors, the minimap (2%), the rewind recorder (2%), style and layout (1.5%)
and the instruments (1%). Rain adds the wet road's mirror to the render. Three things stood out:

- Each batch sent its own list of instances just before it was drawn: about 125 small texture uploads a frame, most of
  them in the middle of a pass. A tile-based GPU has to put a pass aside to take one.
- Every wheel, lamp and crank of about 59 vehicles was placed each frame, though a camera or a shadow map could show
  only 16 to 23 of them.
- Batches and plain meshes shared one shadow material, and Three looked its program up again 36 times a frame.

### What changed

- **One list for all batches.** [`FrameLists`](../static/js/render/batch-lists.js) culls every batch for a camera at
  once, writes the lists into one texture and sends it before the camera's first draw. A batch with nothing in view is
  passed over before its material is set up.
- **Only the traffic some view can show is placed.** [`Reach`](../static/js/render/reach.js) tests each vehicle against
  the camera, the wet road's mirror of it, the three sun shadows and the headlamps' own shadows. If a frame is then
  drawn from another place (a still, a profiler's camera), the traffic is placed again first.
- **Shadow maps keep no colour.** Three gives a shadow map a colour texture nothing reads. It now takes one byte a
  texel, is never written, and is discarded after the pass. That is 36 to 39 MiB less GPU memory on High and 6 to
  12 MiB less on Low.
  Each kind of caster has a shadow material of its own ([the patches](../static/vendor/three/README.md)).
- **The instruments ask less.** The minimap checks its interval before it reads the page's layout, and the replay
  controls and vehicle option are written only when they change.

Before and after, on `ab83993d` and on this change (600 frames a side, three cases at a time):

| Street | Script a frame, median | Garbage a frame | WebGL calls a frame | Draw calls (draws the driver may issue) |
|---|---:|---:|---:|---:|
| Kitsilano, High, dry | 30.1 → 23.5 ms (0.83×) | 1,600 → 1,308 KiB | 3,801 → 2,935 | 223 (948), as before |
| Kitsilano, High, rain | 37.5 → 27.1 ms (0.74×) | 2,019 → 1,573 KiB | 7,147 → 5,659 | 387 (1,419), as before |
| Kitsilano, Low, dry | 31.3 → 24.5 ms (0.79×) | 1,805 → 1,496 KiB | 3,621 → 2,758 | 207 (807), as before |
| Kitsilano, Low, rain | 34.5 → 26.2 ms (0.77×) | 2,023 → 1,628 KiB | 4,522 → 3,466 | 236 (907), as before |
| Ottawa, High, dry | 30.5 → 22.7 ms (0.72×) | 1,360 → 1,050 KiB | 4,206 → 3,422 | 288 (1,127), as before |
| Ottawa, High, rain | 30.1 → 24.3 ms (0.83×) | 1,627 → 1,243 KiB | 7,276 → 5,879 | 407 (1,431), as before |
| Ottawa, Low, dry | 37.5 → 29.8 ms (0.79×) | 1,562 → 1,253 KiB | 4,018 → 3,240 | 271 (942), as before |
| Ottawa, Low, rain | 38.2 → 28.0 ms (0.76×) | 1,621 → 1,282 KiB | 4,645 → 3,691 | 272 (975), as before |
| Toronto, High, dry | 38.1 → 30.4 ms (0.82×) | 1,675 → 1,395 KiB | 3,930 → 3,158 | 371 (1,124), as before |
| Toronto, High, rain | 53.6 → 44.4 ms (0.80×) | 2,044 → 1,710 KiB | 7,897 → 6,562 | 513 (1,431), as before |
| Toronto, Low, dry | 41.3 → 31.3 ms (0.79×) | 1,767 → 1,488 KiB | 3,741 → 2,960 | 354 (952), as before |
| Toronto, Low, rain | 42.5 → 33.8 ms (0.81×) | 1,955 → 1,571 KiB | 5,067 → 4,116 | 346 (946), as before |

The script time of a frame fell to 0.79 times what it was (the median of the 12; 0.72 to 0.83), and its p95 to 0.83 times.
Triangles are the same to 0.02%. The collections themselves cost about what they did, 0.13 ms a frame, because Chrome
collects a little less often.

### Long frames

Ten-minute drives with Rules (`scripts/frame_spikes.py`), before and after, found these causes:

- **Dusk.** One frame of about half a second when the headlamps came on. The traffic's batches did not exist yet when
  the programs were compiled, so theirs were linked in that frame, and about 80 more programs were used for the first
  time in it: Three then reads a program's log and looks up its uniforms, and each question waits for the GPU process.
  `makeBatches` now makes the batches before the precompile, and `ProgramPrimer`
  ([`precompile.js`](../static/js/render/precompile.js)) asks about linked programs ahead: all of them before the first
  picture, then for 2 ms of each frame. Without `KHR_parallel_shader_compile`, which the headless browser lacks, a fence
  put after each frame says when they have linked and that frame is drawn.
  The frame the lamps come on in fell from 555 ms, with four programs linked in it, to no longer than its neighbours.
- **The rewind recorder's checkpoint**, every half second. It compares the drive's state with the last checkpoint to
  share what has not changed. The comparison now takes 15 to 26% less time. The rest is reading memory, and skipping
  any of it would make a rewind inexact.
- **The `?stats=1` readout** added up the scene's GPU memory every 2 seconds, about 20 ms each time. It now does so every
  10 seconds. It never did during a timed drive.

The same ten minutes on both commits (7,176 frames a side, Kitsilano on High, without the first 24 frames):

| Drive | Whole frame, median | p99 | Frames over 100 ms | Longest render call |
|---|---:|---:|---:|---:|
| Dry | 53.3 → 45.5 ms | 113 → 93 ms | 199 → 47 | 48 → 52 ms |
| Rain | 61.4 → 54.9 ms | 118 → 98 ms | 284 → 57 | 83 → 60 ms |
| Into dusk | 54.0 → 47.7 ms | 109 → 93 ms | 163 → 38 | 519 → 121 ms |

These frames are drawn by SwiftShader on a host with six drives at once, so the times are far above a real computer's.
Two frames a drive are still over 200 ms. Five of those six wait for the software renderer in the first 15 seconds and
are long on both commits. The sixth, in rain, stalled in the simulation and was ordinary in another run.

What remains is ordinary scene work: a road closure's barriers took 45 ms on this host as they appeared.

### Opening a street

The first frame draws what it did: 275 calls on Kitsilano on High, 303 on Toronto. Its own script work is about 170 ms
shorter on Toronto (14 pairs of openings on Boat, draws skipped). The rest of it is a wait of about 5 seconds for
SwiftShader to compile the same programs, and that varies more than this from one opening to the next. The whole
opening takes 10 to 12 seconds there. Over 48 pairs its median came 0.07 to 0.19 seconds later on this change. Compiled
side by side, the programs took 4.82 and 4.89 seconds, within the noise, but a delay of that size cannot be ruled out.

The first lists used to make that frame about 0.3 seconds later on Kitsilano. Three asks the browser for three unpack
settings before it first sends part of a texture, and the answer waits for every program. `FrameLists` tells it
instead.

### Resolution that follows the device

When frames run longer than the device's goal (60 a second on a computer, 30 on a phone or tablet), the street is drawn
with fewer pixels. This used to need `?adaptive=1`. It is now on by default, and
**Settings → Graphics → Lower the resolution when frames run slow** turns it off.

- **Steps.** 100, 85, 70 and 60% of the preset's pixel ratio. A step down needs 2 seconds of frames 1.25 times the goal
  or longer, and a step up 8 seconds of quick ones. The first 5 seconds decide nothing, and neither does one long frame.
- **It gives up when pixels are not the problem.** If two steps do not shorten the frames, the full resolution comes back
  and the next try waits a minute, then two, up to 16. The page's thread may be busy, or the browser may be holding the
  frame rate down.
- **It does not flip back and forth.** A step up that has to be undone within 10 seconds doubles the wait before the next.
- **Only the pixels change.** Level of detail, shadows and effects stay as the preset has them, and the page draws the
  instruments at full resolution.
- **It holds still when a picture has to be comparable:** in photo mode, a replay, `?stats=1`, the device check, a
  showcase drive and a browser driven by a script. `?adaptive=1` and `?adaptive=0` in a link win over the setting.

### How it was measured

`scripts/frame_costs.py` opens both commits in headless Chromium on Boat, drives them from the same seed and gives them
turns of 30 frames, so a slow moment on the host slows both. Draws are skipped, so a time is the page thread's script
and uploads. Compare the ratios, not the milliseconds. `scripts/same_pixels.py` reads the canvas back at the same
moments of the same drive and compares every byte. All 60 moments compared were identical, at least four on each of the
12 maps. So were the 54 pictures from `scripts/street_views.py`: both views of every map on High by day and on Low in
rain at 19:30, and of three maps without multi-draw. `scripts/render_compare.sh` gave three more identical pictures,
with the same draws.

The resolution was tried in the real page and frame loop with a stand-in graphics chip (draws skipped, and a wait that
grows with the pixels). At 300 ms a frame it stepped down to 60% in 12 seconds and stayed there for the 20 it was
watched. With a page thread that was slow whatever the pixels, it tried two steps and gave them back after 5 seconds.

**Not measured:** a real GPU, a phone, Safari, frame rates and power. With SwiftShader drawing every pixel on the CPU, a
frame took as long as before (0.98 to 1.0 times), so what the shadow maps and the single upload save a GPU is reasoned,
not shown. The [device check](#device-check) can show both.

**Tried and dropped.** Drawing the sky after everything solid saved nothing that SwiftShader could show, and changed two
pixels at a leaf's edge by up to 11 levels of 255. Sorting draws by program saved 1% of the WebGL calls and no time, and
changed a few pixels. Moving the recorder's checkpoints between decisions would have moved the moments a rewind can reach.

**Agent rules.**

- A vehicle a feature draws beyond 40 m from its own place (9 m for a car, 4 m for a bicycle) must raise its reach in
  `feature-views.js`, or it vanishes while its place is out of view.
- A new kind of traffic batch must be made in `makeBatches`, or its program links in the middle of a drive.
- `scripts/test_batch_lists.mjs` checks the lists, the reach, the primer and the patches to Three. After a change to any
  of them, run `scripts/same_pixels.py` against the commit before it.

## The driver's mirrors (2026-12-22)

A mirror's picture is 512 × 134 or 264 × 160 pixels, yet a pass for one drew more triangles than the street ahead:
whole-map meshes such as the signals, signs, mulch and porch railings, and every house and tree to the horizon. Each
pass now has a budget, and `scripts/test_shader_precompile_browser.py` fails when one of three views goes over it:

| Preset | Dry day | Night, rain or snow |
|---|---:|---:|
| High, Ultra | 350,000 | 500,000 |
| Low | 250,000 | 275,000 |

What brought it down ([`render/rear-mirrors.js`](../static/js/render/rear-mirrors.js)):

- **A reach of 240 m.** Every instance of a batch past it is left out, not only whole meshes. The mirror's haze is at
  least 0.0036, so half of a thing's own colour is left where the picture ends. The ground and the sky go on to the horizon.
- **What a mirror has no pixels for.** `UNSEEN_PAST` lists it by name: mulch rings and fallen leaves, garden walks,
  potholes, puddles, chimney smoke, and the fine woodwork of house fronts past 45 m. The sea is one mesh, so it is drawn
  only when some of it is within reach.
- **Low's far shapes** for trees, houses and street furniture at any distance. Vehicles and the ground keep their own,
  and so does whatever has no shape for the far end, such as a curb's face.
- **Signals, sign posts and sign faces in squares of 160 m**, in one draw as before. Every view now leaves out the squares
  it does not see, which also takes 20,000 to 40,000 triangles off the main view.

Triangles (and draws) for one pass of the centre mirror and of the left one, Kitsilano, seed 1:

| Case | View | Before | After |
|---|---|---:|---:|
| High, day | Start | 1.19M (89), 1.10M (90) | 0.28M (87), 0.31M (85) |
| | West 13th Avenue | 1.17M (86), 0.91M (80) | 0.25M (58), 0.27M (64) |
| | West Broadway | 2.70M (63), 1.97M (65) | 0.11M (47), 0.12M (49) |
| High, night | Start | 1.23M (95), 1.13M (96) | 0.32M (94), 0.35M (92) |
| High, snow | Start | 1.37M (98), 1.25M (99) | 0.32M (97), 0.34M (95) |
| Low, day | Start | 0.57M (89), 0.54M (90) | 0.21M (85), 0.23M (83) |
| Low, night | Start | 0.60M (94), 0.57M (95) | 0.23M (91), 0.25M (89) |
| Low, snow | Start | 0.62M (98), 0.58M (99) | 0.22M (95), 0.24M (93) |

The page's own time for a pass went from 1.3 to 2.0 ms to 0.9 to 1.3 ms on a Boat machine. No pass redraws a shadow map.
Three views on each of the 12 maps stay within High's budget. A browser without `WEBGL_multi_draw` can't leave out single
instances, so the budget doesn't hold there: at night on High a pass still draws 0.6 to 1.5M triangles.

**The first switch to the driver's seat** used to build the cabin in the frame that began the glide, and to draw both
mirrors for the first time in the frame that ended it. `DriverSeat.prepare` now makes the cabin from the 60th frame on, a
part to a frame, and the mirrors take turns while the camera glides. In software rendering, the first frame of the glide
no longer spends 30 to 95 ms on the cabin, and the frame of arrival takes 1.2 times as long as an ordinary one instead
of 2.2 times. The street opens as soon as it did.

## Bicycles, road furniture and pass culling (2026-11-29)

The second-thousand batch took the matched High dry frame under the 300-draw target of
[ROADMAP R2.1](../ROADMAP.md#r2-renderer-architecture-instancing--post-processing-rewrite). The
five-hundred batch left its largest unbatched sources named: bicycles, feature scenery and road
furniture. What changed:

- **Bicycles.** Every rigid part of a bicycle (frame, tires, hubs and spokes, bars, saddle, lamps,
  cranks, mudguards and rack) and its rider's helmet draws through the moving-traffic multi-draw
  batches ([`render/traffic-cars.js`](../static/js/render/traffic-cars.js)), in the fleet or kept
  beside it by a feature. Frames share one white material and carry their paint in the instance
  colour (a material marks itself with `userData.batchTint`). The contact shadow joins the decal
  batch. Every bicycle shares one copy of each shape, and past 150 m a bicycle leaves out its spokes,
  cranks and mudguards while its rider stops casting a shadow. The rider's skinned body keeps its
  own draw.
- **Car paint.** Every paint colour is the same finish, so moving traffic's bodywork draws as one
  batch with the colour per instance instead of one batch per colour (seven draws a pass in the
  matched frame). The batch keeps the paint's own shader hooks, so snow and the analytic night
  lights reach it through the same uniforms, and it takes the paint's finish each frame.
- **Brake glows.** Every braking car's two glow sprites became one instanced draw of camera-facing
  quads for the fleet (additive light adds up in any order), each glow's opacity in its strength. A
  car a feature keeps beside the fleet draws its own body but its glows join that draw. So does the glare
  of every vehicle's headlamps, trucks and buses included.
- **Uploads.** Batched parts write their instance matrix and colour only when they change, so a
  fleet waiting at a light uploads no matrix or colour texture that frame.
- **Road furniture.** Turn-restriction signs and their hours plates (one mesh, material and canvas
  texture each before) draw from shared atlas pages, one mesh a page and one for every post. The
  posts and backs of every stop, yield, crosswalk and zone sign merge into one mesh each, and their
  printed faces share one atlas and one cut-out mesh. A yield sign's face is one triangle printed from
  that atlas (a red and a white mesh for the map before) with a grey back like the other signs. Signal
  poles, housings and backplates carry names, so profiles say what they are. Street lights' two designs share a multi-draw
  batch per material (three draws instead of six). The driven car's wiper blades join the traffic
  batches. A road closure's barricades, signs, cones and tents merge into a mesh per material for
  each end and tent (`mergeByMaterial` in [`render/batching.js`](../static/js/render/batching.js)).
  A work-zone or lane-closure crew truck's arrow board is one mesh for its ten lamps.
- **Cells.** This pass used 2 km cells for scenery and 3 km chunks for the outskirts.
  See [the current sizes](#the-first-view-of-kitsilano).
- **Ultra's depth prepass** leaves out what lies wholly deeper than the ambient occlusion's 160 m fade
  and props narrower than half a prepass texel (`AO_FADE_M` in [`render/post.js`](../static/js/render/post.js);
  the culling is shared with the wet-road mirror in [`render/pass-culling.js`](../static/js/render/pass-culling.js)).
- **GPU memory.** The last street-name atlas page keeps only the rows its labels use, and the turn
  sign atlas is exactly as tall as its shelves.
- **Shaders** compile before the first frame (in parallel where the browser offers
  `KHR_parallel_shader_compile`), each piece of the street's as soon as the piece is built and the rest once the drive's
  weather and light are set, for every pass the frame draws: the scene for the canvas or for the
  render target High and Ultra draw it into, each shadow caster's depth material, Ultra's prepass and
  the full-screen passes ([`render/precompile.js`](../static/js/render/precompile.js)). They compile
  again after a quality, weather or time change. The first two frames link only the moving traffic's
  multi-draw batches, which the first frame builds
  ([shader precompile](validation/steady-frames-2026-12-14/shader-precompile/README.md)).

Matched profiles: `scripts/render_compare.sh c69d21fe --pose pedestrian --matrix` on Boat
(headless Chromium on SwiftShader, which offers `WEBGL_multi_draw`, at 1440 × 900; Kitsilano, drive
seed 1, afternoon, simulation time zero, the ego car 12 m behind `ped_1`), each tree on its own
server. Counts include shadows, the mirror, the Ultra prepass and post-processing. No case logged a
WebGL or page error.

The matched High dry frame fell from 353 to 194 draw calls (under the 300 target) and the rainy one
from 523 to 301; every quality and weather dropped by 159 to 323 draws. The base tree reports no GPU
memory (its profiler has no estimator).

| Server | Case | Draw calls | main | post | prepass | reflection | shadow | Triangles | GPU MB | WebGL errors |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| base | Low, dry | 337 | 214 | 0 | 0 | 0 | 61 | 3,465,828 | ? | 0 |
| head | Low, dry | 178 (-159) | 99 | 0 | 0 | 0 | 39 | 3,314,746 | 212 | 0 |
| base | Low, rain | 377 | 218 | 0 | 0 | 0 | 97 | 3,825,979 | ? | 0 |
| head | Low, rain | 204 (-173) | 103 | 0 | 0 | 0 | 61 | 3,586,825 | 220 | 0 |
| base | Low, fog | 374 | 215 | 0 | 0 | 0 | 97 | 3,799,519 | ? | 0 |
| head | Low, fog | 201 (-173) | 100 | 0 | 0 | 0 | 61 | 3,560,365 | 220 | 0 |
| base | Low, snow | 381 | 219 | 0 | 0 | 0 | 99 | 7,041,137 | ? | 0 |
| head | Low, snow | 208 (-173) | 104 | 0 | 0 | 0 | 63 | 6,801,983 | 246 | 0 |
| base | High, dry | 353 | 214 | 16 | 0 | 0 | 61 | 3,465,844 | ? | 0 |
| head | High, dry | 194 (-159) | 99 | 16 | 0 | 0 | 39 | 3,314,762 | 390 | 0 |
| base | High, rain | 523 | 218 | 16 | 0 | 142 | 91 | 5,717,789 | ? | 0 |
| head | High, rain | 301 (-222) | 103 | 16 | 0 | 85 | 59 | 5,561,123 | 398 | 0 |
| base | High, fog | 490 | 215 | 16 | 0 | 112 | 91 | 5,672,345 | ? | 0 |
| head | High, fog | 292 (-198) | 100 | 16 | 0 | 79 | 59 | 5,515,991 | 398 | 0 |
| base | High, snow | 397 | 219 | 16 | 0 | 0 | 99 | 7,041,153 | ? | 0 |
| head | High, snow | 224 (-173) | 104 | 16 | 0 | 0 | 63 | 6,801,999 | 424 | 0 |
| base | Ultra, dry | 525 | 214 | 20 | 168 | 0 | 61 | 5,758,276 | ? | 0 |
| head | Ultra, dry | 269 (-256) | 99 | 20 | 71 | 0 | 39 | 5,517,370 | 416 | 0 |
| base | Ultra, rain | 699 | 218 | 20 | 168 | 142 | 93 | 8,020,941 | ? | 0 |
| head | Ultra, rain | 376 (-323) | 103 | 20 | 71 | 85 | 59 | 7,774,131 | 424 | 0 |
| base | Ultra, fog | 666 | 215 | 20 | 168 | 112 | 93 | 7,965,097 | ? | 0 |
| head | Ultra, fog | 367 (-299) | 100 | 20 | 71 | 79 | 59 | 7,718,599 | 424 | 0 |
| base | Ultra, snow | 570 | 219 | 20 | 169 | 0 | 99 | 10,140,939 | ? | 0 |
| head | Ultra, snow | 300 (-270) | 104 | 20 | 72 | 0 | 63 | 9,811,961 | 450 | 0 |

The table measures the render pipeline's changes alone. With the same batch's new scenery (parks,
water, street furniture) and actor details (lamps, lamp pools, a blinking rear lamp that keeps its own
draw on every bicycle) on top, the same command gave these draw calls (base → head):

| Quality | Dry | Rain | Fog | Snow |
|---|---:|---:|---:|---:|
| Low | 337 → 195 | 377 → 229 | 374 → 227 | 381 → 233 |
| High | 353 → 211 | 523 → 332 | 490 → 323 | 397 → 249 |
| Ultra | 525 → 289 | 699 → 412 | 666 → 404 | 570 → 328 |

The matched High dry frame stays under the 300 target at 211.

SwiftShader rasterises on the CPU, so the frame times it reports are not GPU timings; check frame
rate and GPU time in a visible browser with `?stats=1`. Screenshots of the matched frames before and
after are in [`validation/second-thousand/shots/01-render-pipeline/`](validation/second-thousand/shots/01-render-pipeline/).

### Measuring

- `profileDrawCalls` counts every shadow cascade (and the headlamp's) as the shadow pass and Ultra's
  depth prepass as its own `prepass` pass, gives each row its triangles and a batch's instances that
  survived culling, and labels an unnamed mesh by its shape and material and an unnamed top-level
  group by the names inside it. A feature's unnamed scene objects take its key.
- `profileMemory` estimates the GPU memory the scene and the view's render targets hold
  ([`render/gpu-memory.js`](../static/js/render/gpu-memory.js)): buffers, textures with their mip
  chains, render targets with their samples, shadow maps, and the largest textures by name (an
  unnamed texture by the object and material slot that first uses it, "Sign faces map").
  `profileScene` adds the shader programs most materials share and how many meshes are kept only as
  animation targets for a batch.
- `scripts/render_profile.py --matrix` profiles every quality in every weather, `--pose` can repeat,
  `--table FILE` writes a Markdown table (each later server's draw calls with their change from the
  first server's same case), `--fail-memory-above MB` sets a memory budget beside
  `--fail-above DRAWS`, and the comparison prints each pass's change and the memory's.
  `scripts/render_compare.sh` takes `BASE_PORT` and `HEAD_PORT` and refuses a port that is already
  serving, which would otherwise have been measured in place of the tree it was meant to serve.
- `?stats=1` adds the window's 95th-percentile and slowest frame, hitches over 50 ms, the CPU time
  of the frame's rendering, GPU time where timer queries exist, long tasks where reported, the
  mirror's draws apart from the rest, a flag over 300 draws, and every two seconds the GPU memory
  estimate with the renderer's geometry, texture and program counts and the JavaScript heap.
  `window.__jev.frameStats()` returns the same numbers for scripts.
- `scripts/test_browser_pages.py --group render-matrix [--record FILE]` runs the renderer assertions
  in each of Low, High and Ultra in dry weather, rain, fog and snow, and fails on any WebGL error. It
  is not part of the default run. Its record also gives each case's draw calls, triangles and GPU
  memory estimate.

### Keeping new render code within budget

Every mesh is a draw in each pass that sees it: the main view, each shadow cascade that holds it, the
wet-road mirror and Ultra's prepass. A prop built from twenty boxes costs twenty draws a pass. So:

- Build static props from merged geometry, or call `mergeByMaterial` on the prop before it is first
  drawn; keep apart only the parts something animates (`keep`).
- Give parts that differ only in colour one material per colour marked `userData.batchTint`; the
  moving-traffic batches then draw every colour together with the colour per instance.
- Draw many copies of one shape with an `InstancedMesh`, or a `BatchBuilder` where multi-draw exists.
- Print several sign faces from one atlas texture rather than a material and canvas each.
- Name what you add (or let the feature adapter name it `feature <key>`), so a profile says whose
  draws they are, and leave small far parts out past a detail distance as the traffic batches do.
- Give a feature whose actors arrive in mid-drive a [`warm`](feature-interface.md) function that
  returns a mesh of each material they use, so their shaders link with the first frame.
- Check with `scripts/render_compare.sh <base> --pose pedestrian` on Boat: the matched High dry frame
  must stay under 300 draws (`--fail-above 300`).
- Add what the first frame draws to the scene before the startup precompile runs, hidden if need be,
  and light any real light as that frame will (`precompileNextFrame` in `main.js` does so for the
  headlamps): a mesh made in the frame itself links its programs there, one by one, and a light that
  comes on relinks every lit material. `scripts/test_shader_precompile_browser.py` fails on any
  program the first two frames link that its `EXCUSED` list does not explain.
- Leave small clutter out of [the driver's mirrors](#the-drivers-mirrors-2026-12-22) by its name in `UNSEEN_PAST`, and
  split a mesh that spans the map into squares. The same check fails when a mirror's pass goes over its budget.

## Reproduce and test

Start `uv run server.py`, open `/?quality=high&weather=dry&time=afternoon`, and pause with `P`.
Use identical map, pose, time, weather, quality and viewport on both revisions. From the
simulator's browser console:

```js
const { profileRendering, profileGPU } = await import('/tests/render-profile.js');
profileRendering(window.__jev, { frames: 8, warmup: 1, top: 60 });
await profileGPU(); // reports unavailable if hardware timing is unsupported or invalid

const { runRenderTests } = await import('/tests/render-tests.js');
runRenderTests(); // each result should have ok: true
```

The profiler restores the pause state and renderer statistics configuration after sampling.
The Python runner samples eight frames by default, covering two four-frame shadow cycles.
Each sample records its frame ID, a three-bit mask of refreshed cascades (near first in the
low bit), and calls and triangles for five passes. Shadow work inside the wet mirror
counts once, under shadows. With `top` set, the profiler traces individual submissions on
every server and checks the pass boundaries where available. The CPU summary includes
that overhead but skips the last frame's object labelling when other samples are available.
The JSON gives means, ranges and worst frame IDs. Absolute draw budgets use the highest
sample. The comparison table and relative changes use means.

`profileDrawCalls()` breaks one frame's draws down by pass (shadow, mirror, depth prepass, main, post) and by the
scene object that submitted them, `setProfilePose(app, "pedestrian")` places the matched pose above
(also `spawn` and `traffic`), and `profileScene()` counts the scene's meshes, batches, instances,
materials and programs. `?stats=1` shows the live frame rate, draw calls and triangles of the whole
frame while driving. For a matched before-and-after comparison on Boat:

```sh
scripts/boat-check.sh -- scripts/render_compare.sh <base commit> --case high:dry --case high:rain \
    --pose pedestrian --out data/runs/render-compare.json --shots data/runs/render-shots
```

`scripts/render_profile.py` (which the comparison runs) prints each case's draws by pass and its
busiest draw sources, the change against the first server, and fails on a WebGL or page error, or
when a case on the last server (the "after") submits more than `--fail-above DRAWS`.
Renderer tests cover world transforms, paint, detail selection, hysteresis, geometry reduction,
nearby shadows, removal of a parked car from every detail level without removing its neighbor,
reflection clipping, sampler/state restoration, quality changes and actual wet WebGL draws
(106 assertions when run from the simulator, including city lighting, sign proportions, city skyline
silhouettes, artifact regressions and front/rear WebGL lettering).
The `/tests` suite remains independent of Three.js and also passes (146 assertions: 99 simulation,
27 HUD and 20 explorer), as do the 158 Python tests and offline fixture checks. The subsequent drive-experience changes add
visual interpolation and gentler manual steering; the Rules/Jev controller and decision pipeline
remain shared with the benchmark.

## Reading the frame readout

`?stats=1` shows the live readout (`static/js/render/frame-stats.js`), which is also reachable as `window.__jev.view.frameStats`. Besides the frame rate, draw calls and pass shares it shows:

- **1% low**: the frame rate of the slowest hundredth of the window's frames.
- **jitter**: the standard deviation of the frame times, which tells an uneven 50 fps from a smooth one.
- **Scenery** lists logical instances before frustum culling in four slots. Full detail is
  first, then flat spokes, simple shells and silhouettes. Trees only use the first and last.
  `lod_near` sums the first three and `lod_far` is the last. These fields counted chunks
  before the December overhaul. A tree group still changes detail as a unit on the fallback
  path. Parked cars switch individually on both paths.
- **over N MB** on the GPU line when the readout was built with a `memoryBudgetMB` and the scene's estimate is over it.

A gap of a second or more between frames (a hidden tab) is counted as a pause, not as a hitch or the window's worst frame. The readout keeps its last 120 half-second windows:

```js
const stats = window.__jev.view.frameStats;
stats.summary();    // mean and lowest frame rate, worst frame, hitches, most draw calls
stats.hitchesLog(); // the latest 20 hitches: when, and how long
copy(stats.toCSV()); // the windows as CSV, for a spreadsheet
stats.setVisible(false); // keep collecting without the overlay
```

`window.__jev.view.adaptive.snapshot()` gives the scale of the [resolution that follows the device](#resolution-that-follows-the-device), its waits and its latest changes. The readout holds the resolution still; add `?adaptive=1` to watch both.

### Timing a visible drive

Use [Kitsilano on High](http://localhost:8322/?drive=manual&stats=1&map=kitsilano&seed=1&quality=high)
or [Low](http://localhost:8322/?drive=manual&stats=1&map=kitsilano&seed=1&quality=low)
on the device under test. Leave the viewport fixed. `?stats=1` keeps the resolution fixed too.
Record the device, browser version, power mode, viewport, route, traffic, camera,
light and weather alongside each result. Use a fresh browser cache for a cold
start. Keep that startup result separate from the warm and sustained drives.

On a phone, open the [GitHub Pages demo](https://brendanh18.github.io/OpenStreetDrive/)
once the deployment matches the revision under test. Append
`?drive=manual&stats=1&map=kitsilano&seed=1&quality=low` to its home page. For a
local build, share only the [static demo output](browser-demo.md#build-and-serve-a-local-copy)
on a trusted local network. Keep the simulator server on loopback. Check that the build has
`window.__jev.view.frameStats.measureDrive` before timing. Choose a circuit that
you can repeat without finishing the drive. Follow the same turns in each run and
record any stops. Keep the browser bars in the same position throughout the sample.

#### Timing on the device

##### Device check

One tap times a phone, tablet or computer and says whether it met its goal. It takes about 13 minutes.

1. Open the link on the device.
   - Phone or tablet: <https://brendanh18.github.io/OpenStreetDrive/?check=1>
   - Computer running the simulator: <http://localhost:8322/?check=1>
   - In the app: **Settings → Graphics → Check this device**
2. Plug it in, turn off Low Power Mode or battery saver, and put it down the way it will stay.
3. Tap **Start**. If the browser will not keep the screen on, the page says so before it drives.
   Change the screen's own timeout, then start.
4. Leave it alone. A card shows which drive is running and the time left.
5. Read the result, then **Share**, **Save** or **Copy** it. Nothing is uploaded.

The car drives itself with Rules around a 2 km loop of Kitsilano: one minute on Low, one minute
on High, then ten minutes on the setting this kind of device is judged on. It is a dry
afternoon with 40 traffic cars, seed 1, the chase camera and adaptive resolution off. Anything else in
the address is ignored.

| Device | Judged on | Goal |
| --- | --- | --- |
| Phone or tablet | Low | 30 fps, p95 at or below 35 ms |
| Computer | High | 60 fps, p95 at or below 20 ms |

A rate counts once it rounds to the goal, because a 60 Hz display delivers about 59.9 frames a second.

**The drives can be compared.** Each one starts by rewinding to the same moment, then drives for 10
simulated seconds before the timing begins. Low and High see the same streets and the same traffic for
as long as the device keeps up with real time. The result says when it could not. Two browsers can part
ways slowly, because their maths differs in the last digits.

**The car never arrives.** With 230 m of its route left it is given the next lap, so it does not look for
a parking space and no arrival report opens. Closed roads are off, because one would send it around the
block. Every other street feature of a free drive is on.

**If a drive is interrupted** by a locked screen, another app, a call or a turned phone, the page says
what happened and offers that drive again. Finished drives are kept, also after a reload, for a day.

**What does not count.** The result reads "Not valid evidence" when the browser draws without a graphics
chip or the car hardly moved. Safari hides the name of the graphics chip, so the first of these cannot be
told there. An unfinished drive reads "not finished", never as a pass.

The file is the same `openstreetdrive-timing/1` export as below, with a `summary` in plain words and a
`check` record. `uv run --locked python scripts/frame_spikes.py rank FILE` reads it. Each run also holds where its drive
began and how far the car went. The startup record is of a load that opens paused, on the judged
setting. Chromium shares it as a `.txt` file, because it refuses to share `.json`.

The drives run in one page. Reloading between them would start each the same way, but Safari
keeps the screen on only after a tap on the page that asks, so an iPhone would lock during the second drive.
[What was checked](validation/device-check-2026-12-19/README.md), and what only a real device can show.

##### Drive timing

Use this to time a drive of your own. With `?stats=1` in the address, open **Settings → Graphics → Drive timing**. On a
phone, tap **Menu** first. Expand **Startup** to see what took time on this load.
You can **Save JSON** or **Copy JSON** as soon as the app submits its first frame,
before timing a drive. If graphics are lost before the first draw or the draw
fails, the panel marks startup timing unavailable. Reload the page to try again.

Record the physical device, power mode, route and whether you started with a cold
cache in the notes field. A reload alone cannot establish that the cache was cold.

Startup measures from navigation until the app has processed input and submitted
the first scene and instruments for display. The screen can show the result later.
The app does not force a GPU readback or measure input latency. For a live sample,
use a direct drive link and keep the tab visible. A hidden tab, a paused start
or a manual frame step is flagged in the [breakdown](validation/startup-2026-12-13/README.md).

**Page and modules** runs until the app's code starts. The page loads its modules
as [one script](reference/development.md#joined-modules), which the browser keeps
for the next visit. With `?modules=1` it loads the 400-odd separate files, and over
a slow link that is mostly [round trips](validation/steady-frames-2026-12-14/module-loading/README.md).

You can hide the live frame statistics while warming up.
For a hands-off drive, turn on **Settings → Driving → Keep the screen awake**.
The device can refuse the request, especially on low battery. Locking the
screen or switching apps interrupts the sample.

1. Resume the drive. Choose **1 minute**, then **Start timing**. Settings closes
   and the live readout disappears for the sample. Keep the game visible, drive
   the route and leave the camera and graphics settings alone.
2. After the completion notice, return to **Drive timing** for the frame rate,
   frame intervals and stalls. Repeat with **10 minutes** for sustained driving.
   **Cancel timing** abandons an attempt without pausing the simulation.
3. Use **Save JSON** or **Copy JSON** before leaving the page. The page keeps
   only the last completed run of each length in memory. A cancelled or
   interrupted attempt leaves the last successful sample intact.

The export (`openstreetdrive-timing/1`) contains a `startup` record and a `runs`
array, empty until a timed drive finishes. Each includes the browser, viewport,
pixel ratio, neighbourhood, driver, seed, traffic and adaptive-resolution setting.
Startup takes the notes at export. Each timed drive keeps the notes entered at
its start and the same `timing` readout as the console method below. Review the
notes before sharing. Nothing is uploaded.

`window.__jev.view.frameStats.startup` holds the startup record without notes.
In its `timing` field, `phases_ms` adds up to `first_frame_ms`. The earlier
`controls_ready_ms` marks the point when the app has wired the controls and
is about to request the first frame. Vehicles and simulation includes the
weather and sky setup, so the shader phase that follows compiles for the light
the drive starts in. The shader phase measures the precompile: issuing every
compile, and with `KHR_parallel_shader_compile` the wait for them, up to 4 s.
Without the extension the browser finishes the compiles while setup goes on,
and the first draw waits for whatever is left, inside Submit scene. Even when
`precompile_completed` is true, the first draw adds the programs of the moving
traffic's multi-draw batches, which it builds (four in Kitsilano where
`WEBGL_multi_draw` exists). Compare
`programs_before_draw` with `programs_after_draw`. These counts cannot tell you
how long compilation took.

`buffers` measures WebGL buffer calls during that draw. `upload_bytes` counts
source data, including repeated writes. Buffer allocations without source data
have a separate `allocation_only_bytes` count. Texture uploads are unmeasured.
`cpu_ms` estimates the time inside those calls, already included in `frame_render`.
The browser clock can round individual calls down to zero, even for a large upload.
The trace adds some overhead and returns `null` if the browser prevents it.

#### Timing from the console

For a script or a remote inspector, use the same readout directly. After warming
up, start the sample, keep the game visible and drive the chosen route.

```js
const readout = window.__jev.view.frameStats;
readout.setVisible(false);
const minute = await readout.measureDrive(60);
console.log(JSON.stringify(minute));
```

Repeat with `await readout.measureDrive(600)` for sustained driving. You can pass
an `AbortSignal` as `readout.measureDrive(60, { signal })` to cancel a run. A [timed
sample](../static/js/render/frame-stats.js) starts on the next frame. Call it
while driving. A paused frame interrupts the sample. It ends on the first
frame at or past the requested duration. It uses the browser's
animation timestamps. Compare the actual drawing buffer and quality in the result
before comparing frame times. The readout still collects statistics while hidden.

- `median_ms`, `p95_ms`, `p99_ms`, `worst_ms` and `stalls_over_50_ms` use every
  interval in the run, including long visible stalls. The two high percentiles use
  the same rank as the live p95. The median averages the middle pair for even counts.
  Check `gaps_at_least_1s` for stalls of a second or longer before drawing conclusions.
- `sim_per_wall` divides the simulation seconds advanced by elapsed seconds. It
  can fall below one when the physics loop hits its catch-up limit.
- The CPU mean and p95 cover render submission. `long_tasks` counts reports
  received during the run where the browser supports them. Delivery is asynchronous,
  so a report can miss either endpoint.
- `gpu_ms` averages valid timer queries issued and received during this run.
  Read it alongside the GPU median, p95 and `gpu_coverage`, the fraction of
  intervals with samples. If eight queries are outstanding, sampling waits for a
  result. This can underrepresent busy stretches. A clock reset discards the
  outstanding queries. With no results the timings are `null`.
- The renderer estimates GPU memory before and after the timed frames. It suspends
  the readout's periodic scene walk in between. The figures exclude the compositor.

Finishing the drive, pausing, entering replay review or Photo mode and stepping
frames by hand all interrupt measurement. So do tab changes, simulation or render
errors, graphics loss and changes in resolution, quality, detail, camera or weather.
The timeout starts when you call the method. If the closing frame never arrives,
the sample expires after the requested duration plus 30 seconds, subject to browser
timer throttling. Start a fresh run once driving resumes. The [readout tests](../scripts/test_k3_render_stats.mjs)
exercise ten minutes of synthetic timestamps, including a two-second stall.
The [hardware goals](../graphicsoverhaul.md#step-7-verify-the-complete-drive)
still need measurements from a visible game on real devices.

#### Reading spike records

A timed drive also counts each frame's work ([frame-work.js](../static/js/render/frame-work.js))
and adds two fields to its `timing` record. The earlier fields keep their meaning, so
exports made before these counters existed still compare. The counters run only during
a timed drive: they wrap the WebGL buffer, texture and program calls and Three's
`Object3D.add` and `remove`, and restore them when the run ends. Without `?stats=1`
nothing is wrapped.

A frame's record runs from the top of its frame loop to the top of the next one, so it
covers the simulation steps, the render, the instruments and anything else the page ran
before the next frame. A long interval is explained by the record of the frame at its
left end (`frame`) and the one before it (`before`), whose GPU work can still be running.

| Field | Meaning |
|---|---|
| `t`, `frame_id` | Simulation seconds when the frame rendered, and the renderer's frame number. |
| `span_ms` | `performance.now()` from this frame's start to the next frame's start. |
| `update_ms`, `render_ms`, `ui_ms` | Script time before the render (simulation, actors), in render submission, and in the instruments after it. `ui_ms` is `null` for a frame that failed. |
| `steps`, `cascades`, `draws` | Simulation steps run, shadow cascades redrawn, draw calls. |
| `programs`, `program_names`, `program_links`, `program_wait_ms` | Shader programs new to Three's cache (up to six `type:name` labels), `linkProgram` calls, and the time spent waiting in program and shader status queries. |
| `buffer_calls`, `buffer_bytes`, `buffer_alloc_bytes`, `buffers_created`, `buffers_deleted` | Buffer calls, the bytes they sent (as `buffers` in startup), allocations without data, and GPU buffers created and deleted. |
| `texture_calls`, `texture_bytes`, `textures_created`, `textures_deleted` | Texture upload calls, their approximate bytes (four a pixel for an image or canvas), and GPU textures created and deleted. |
| `geometries`, `textures` | The change in Three's geometry and texture counts. |
| `objects_added`, `objects_removed`, `batch_geometries`, `built` | Scene objects added and removed, geometries added to a batch, and up to six owners of the added objects with their counts. An owner is the outermost group an object joins below the scene. |
| `heap_delta_bytes` | The JavaScript heap's change where the browser reports it (Chromium), otherwise `null`. Chrome rounds this value and refreshes it rarely unless started with `--enable-precise-memory-info`. |

`work` totals the counters over the run's frames, lists up to 24 new program names, and
gives `steps_histogram` (frames with 0 to 5 or more steps), `cascades_histogram` and
`bursts`: frames that linked a program, sent 1 MiB or more, added 20 or more objects, or
ran three or more steps. On a 60 Hz or faster display three steps mean the frame was
catching up after a slow one.

`spikes` keeps the records of every interval over 50 ms, at most 100 of them (the
slowest when there are more), and of the ten slowest intervals of the run. Each record has
`at_s` from the start of the run, `interval_ms`, `over_median` (the interval over the run's
median) and a likely `cause`: the first of shader programs, uploads, scene builds,
garbage collection (a heap drop of 1 MiB or more) and catch-up steps that `frame` or else
`before` shows, then main-thread work when the frame's own script time took half the
interval or more, and otherwise unattributed (GPU, compositor, browser or system work that
the counters cannot see). `over_threshold` counts every interval over 50 ms and `causes`
tallies the kept ones over it. Drive timing shows that tally under each run. A ten-minute
export with both runs stays under about 250 KB.

To tally the causes in exports from a device:

```sh
uv run --locked python scripts/frame_spikes.py rank openstreetdrive-timing.json
```

Safari's clock has a resolution of one millisecond, so short phases can read as zero.
Work the counters cannot see, such as the browser compositing or the GPU finishing a frame,
shows only as unattributed time. [Frame spikes](validation/steady-frames-2026-12-14/frame-spikes/README.md)
ranks the causes on deterministic software-rendered drives.

## Scene inspection

`inspectScene` (`static/js/render/scene-inspection.js`), which `view.inspect()` runs on the live scene, looks the scene over for what breaks rendering without an error. Each issue has a code, a level, the object's path of names and a detail. Errors and warnings make the report not clean; notes do not.

| Code | Level | What it means |
|---|---|---|
| `nan_transform` | error | A world matrix is not finite: the object vanishes. |
| `nan_geometry` | error | A vertex position is not finite: the mesh's bounds are NaN and it flickers or vanishes. |
| `nan_uniform` | error | A shader uniform is NaN: the material draws black. |
| `ground_layer` | error | A coplanar ground layer writes depth, lacks its polygon offset, is not depth-tested or casts a shadow (see `LAYER` in `render/scene.js`). |
| `cascade_lights` | error | The scene has a number of shadowed directional lights other than three, which turns the sun's cascades off. |
| `below_ground` | warning | Geometry reaches more than 5 cm under the ground. |
| `lod_unregistered`, `lod_stale` | warning | A scenery chunk was added with `scene.add` instead of `view.addScenery`, or still switches in every pass. |
| `empty_draw` | warning | A visible mesh has nothing to draw. |
| `batch_full` | warning | A batch has no room for another instance. |
| `oversize_texture` | warning | A texture is larger than the GPU's limit (when the limit is given). |
| `batch_spare`, `instances_spare` | note | A batch or instanced mesh has over eight times the room it uses. |
| `many_lights` | note | More than eight point and spot lights are lit. |
| `never_culled`, `unnamed_root`, `duplicate_root` | note | A mesh is drawn in every pass, or a top-level object has no name or shares one, so profiles cannot tell it apart. |

Without a browser, `scripts/render_inspect.mjs` builds a bundled map's static scenery in Node and inspects it:

```sh
scripts/boat-check.sh -- node --experimental-default-type=module scripts/render_inspect.mjs --memory --census
scripts/boat-check.sh -- node --experimental-default-type=module scripts/render_inspect.mjs --map 623b012bc8b5 --json --top 5
```

`--memory` adds the memory under each part of the scene and `--census` its meshes, instances and triangles; `--list` prints the map keys; `--strict` fails on a warning too. The exit status is 1 for an error or a builder that throws.

## Profiler and looks options

`scripts/render_profile.py` (and `scripts/render_compare.sh`, which passes its arguments on) takes:

- `--inspect`: run the scene inspection in each case; an error fails the run.
- `--cameras`: also measure one frame's draw calls and triangles from every camera view.
- `--csv FILE`: write the records as CSV, a row a case with a column for each pass's draws.
- `--fail-pass shadow=90`: a draw budget for one pass on the last server (repeatable).
- `--fail-increase 5`: fail a case whose draw calls on the last server exceed the first server's by more than 5%.

`scripts/render_looks.py` takes `--manifest` (a `looks.json` with each shot's cost, camera, preset and inspection), `--index` (an HTML contact sheet), `--inspect`, `--list`, and the camera options `--orbit-view`, `--heading-up`, `--chase-distance`, `--detail-scale` and `--shots`.

In the console, `view.qualityReport()` says what the preset comes to on this display, `view.shadowReport()` lists each cascade's reach and texel size, and `memoryByRoot`, `memoryDiff` (`render/gpu-memory.js`), `sceneCensus` and `censusDiff` (`render/scene-census.js`) say where the memory and the triangles are and what a change added.
