# Graphics and recent rendering fixes

The [11 December 2026 graphics audit](../graphics-audit.md) reviews the driving view, profiles
all twelve combinations of quality and weather, and proposes the next round of work.

## Drive the reference block

Open Drive Lab with `L` and choose **Afternoon** or **Rain at night** beside **West 8th crossing**.
For any of the three drives, open **All scenes**, set **Weather** and **Time of day** and
follow the link for a drive. Copy the link to repeat those conditions. Escape closes the list.
You can also [go straight to the crossing](http://localhost:8322/?showcase=crossing&quality=high) or
[repeat it in rain at night](http://localhost:8322/?showcase=crossing&quality=high&weather=rain&time=night).
Use **View** or `C` twice to go from chase through the driver's seat to the hood. Watch the
pedestrian crossing from the left. **Pedestrian ahead** reports what the driver senses and
**Braking** reports deceleration. They can appear separately. New drives show the route.
Rewind also shows the paths the driver considered. Use **candidates** in the decision
inspector to change either view. AI eyes always includes those paths. See the
[paired views and recordings](../validation/graphics-2026-12-12/README.md).

Two other bookmarks follow [West 6th](http://localhost:8322/?showcase=stop&quality=high)
and [a right turn from Yew to West Broadway](http://localhost:8322/?showcase=turn&quality=high).
Each uses the Watch player with a fixed Kitsilano route, the local Rules driver, parked
vehicles and a seeded crowd. There is no moving traffic in these drives. `weather` and
`time` work as in free drive. An explicit challenge or Watch replay takes priority.
Changing cameras leaves the driver, clock and route alone. **Copy setup link** in
the drive report shares the same bookmark and conditions.

For a quick replay check, let the wet drive run for 12 seconds. Choose **Rewind**
and step to 10.5 seconds. The centre stop lamp and **Braking** should be on.
At 9 seconds the lamp is dark and the pedestrian is still ahead. During review
the lamp uses the saved acceleration, since speed is constant between half-second
checkpoints. Wheel rotation follows elapsed replay time. At a seek the suspension
starts at the load for the recorded acceleration. Its exact earlier oscillation
is absent from the recording.

If the browser loses its WebGL context, the drive and replay pause and the shutter
timer is cancelled. Close any dialog to reach **Reload graphics**. Reloading starts
the drive over. It discards the current recording and any photos saved only in
the live gallery.

## Weather and light

![Kitsilano in rain at night with the driving HUD](../night-hud.jpg)

The sky draws a drifting procedural cloud deck. Each cloud is lit from the sun's side, with a
silver rim near the sun. Coverage follows the weather: scattered fair-weather cumulus when dry and
a continuous low deck in rain or snow; fog hides it. At dusk the clouds take the sun's colour, and
at night they reflect the city's glow. Wet roads and car paint reflect the same clouds through the
environment map.

The light where no sun, lamp or headlight reaches is a table by sun elevation (`FILL` in
`static/js/render/atmosphere.js`): the skylight on what faces up, the light that comes back off the
ground, and the exposure an eye adapts to. It falls off smoothly through dusk and stops at the glow of a
lit city, so shade keeps its shape and a cool colour at every hour. A low sun is a warm key light over those
cool shadows, the blue hour follows it, and moonlight shows only once the twilight has gone. Cloud evens the
skylight out, and snow throws it back up. Street lamps come up to full strength as the last daylight goes
(`lighting.lamps`). `scripts/test_light.mjs` checks that asphalt in the shade is never black and that an
evening only gets darker, every quarter hour in each weather from Victoria to Halifax.

`scripts/light_sheet.py` photographs a street at a list of hours in every weather on one sheet and measures
the ground half of each photo: the brightness 5%, 50% and 95% of it stay below, and how much is black (under
10 of 255) or blown out. `--maps all` covers the 12 maps, `--base COMMIT` adds an earlier commit beside this
one, and `--check` fails a street with more than 5% black or 6% white. Run it after changing any light.

## Sky and aerial perspective

In clear daylight the sky's colour and its variation around the sky come from single scattering
of sunlight by air (Rayleigh) and haze (Mie), using the air mass along each ray (`scatterSky` in
`static/js/render/scene.js`, mirrored by `skyScatter` in `atmosphere.js`). The tuned keyframes keep
the brightness from horizon to zenith; scattering makes the sky deepest blue a quarter-turn from
the sun, whiter and brighter toward it, and red toward a low sun. Haze is heavier in rain, snow and
fog. Cloud and night hand back to the keyframed greys and blues. While the sun is just below the
horizon, the pink Belt of Venus stands over the Earth's blue shadow opposite it; a clear night
glows faintly orange over the city; stars scintillate, and the moon wears a soft corona in haze.
The sun is a limb-darkened disk.

The night sky has more in it than stars of one colour. Stars range from blue-white to orange, a few
in each hundred are bright, and the city's light washes all but the brightest out of the low sky.
The moon is lit on the side that faces the sun, so it shows a phase, with darker maria and a faint
earthshine on its dark side. In the half hour after sunset the evening star stands low in the west
(before sunrise, the morning star in the east). On a fair day thin cirrus streaks run high above
the cumulus; because it is so high it stays lit gold and then pink after the street has lost the
sun, and the undersides of the cumulus glow orange for a few minutes after sunset too. A low sun
behind broken cloud fans out crepuscular rays, and near the horizon the sun's disk is squashed into
an oval, as refraction lifts its lower limb more than its upper one. Lawns carry dew on a clear
early morning, darker and glossier until mid-morning. On a clear night the Milky Way crosses the dark
part of the sky, a shooting star falls now and then, and airliners pass over with their red and green
wingtip lights and a white flash.

Fog is aerial perspective. The fog colour is the sky's own horizon, and the sky turns to that
colour near the horizon (more so in thicker fog), so distant streets fade into the sky behind
them and distant clouds sink into the haze. Fog thins with height, so towers and hilltops rise
out of a fog bank (the thicker the fog, the shallower its layer), and in lit materials the fog
toward the sun or moon glows with its light. A dry morning carries a light haze that burns off by
mid-morning. These are patches to Three's fog shader chunks in `scene.js` and apply to every
fogged material.

Thick fog lies in banks about 90 m across (`FOG_BANK_M`): the fog along each ray is scaled by
noise at the ray's middle and end, so a street thickens and clears as you drive through it.

When the light changes (a new weather, a jump of the clock) the exposure adapts over about a
second instead of jumping.

## Shadows

The sun (or moon) casts three cascaded shadow maps around the car: a crisp near cascade 36 m
across, a mid cascade 100 m across and a far one 260 m across, each placed ahead of the car along
the camera's view (`SUN_CASCADES` in `scene.js`). Their sizes are fixed and their centres snap to
whole texels, so they neither shimmer as the camera turns nor crawl as the car moves. Each pixel
takes its shadow from the finest cascade that covers it, blends across a band at each cascade's
edge, and the far cascade fades out instead of cutting off. The near cascade is redrawn every
frame, the mid every second frame and the far every fourth; any cascade that jumps (a camera
change or a replay seek) or whose light turns is redrawn at once. Filter width and normal offset
follow each cascade's texel size, so the penumbra is equally soft in all three. Under cloud the
penumbra widens and shadows pale; when the key light is too faint to show a shadow (moonlight
behind cloud) no shadow passes are drawn. Under a broken fair-weather deck, cloud shadows drift
across the streets, roofs and cars with the wind the sky's clouds move on.

The cascades are three directional lights sharing one direction; the first carries all the light.
A patch to Three's `lights_fragment_begin` chunk picks the cascade per pixel in any scene with
exactly three shadowed directional lights, and leaves other scenes on Three's own path.

## Night lighting and weather

After dark the nearest street lamps (up to 20) and the headlights of the 8 road vehicles nearest
the camera (the driven car's among them) are evaluated per pixel in the road, sidewalk, curb, paint, lawn, roof, facade, foliage and car-paint
materials (`static/js/render/night-lights.js`), through each material's own BRDF, so wet asphalt
shows real highlights instead of being washed out by flat additive decals. A lamp throws its light
down and out over the street; a dipped beam spreads wide below the horizon and a high beam reaches
further, and the road takes a beam at no less than half its head-on strength so the lit road ahead
reads as it does from a driver's seat. Grain in the asphalt or snow that is turned slightly away from so low
a beam only darkens; it does not go black beside grain lit in full. Lamps fade into and out of this set as the camera moves (`citylights.js`); further lamps
keep a cheap pool of light on the ground that fades in only where the per-pixel light fades out.

Building walls, their trim and porches, hedges, tree trunks and everything in the yards (fences, sheds, play sets)
take the nearest of those lamps only:
8 on High, 10 on Ultra and 4 on Low (`FACADE_LAMPS`, through `facadeLit` in `night-lights.js`),
fading in and out of that set as the camera moves. On an upright face a lamp reaches half as far
again as on the ground. The beam fades out just above the height of the lamp head, so house fronts
across the street are visible and their upper storeys stay darker. Tree trunks take these lamps in
place of the real point lights. The driven car's two real spot lights illuminate all these surfaces.
Its analytic beam takes over where the cone falls off (`EGO_SPOTLIGHTS`: the beam scaled by one minus
Three's spot attenuation over the cone `EGO_SPOT` names, the same as `cars.js` gives the spots). So a
surface is lit once inside the cone, and a hedge or trunk past it, beside lawn the beam lights, takes the
beam the lawn takes instead of standing dark. By day the lamp count is zero and the shader skips the loop.

About two porch lamps in three are on at night. Each lights its deck, steps, door wall, porch
ceiling and the front walk with a warm pool. It lights the door wall only where the wall is, within
2.1 m of the door and no higher than the wall; a door that stands in front of its wall it lights
on the face of the door's entry (`scripts/test_k2_render-world_doors.mjs` checks every lit porch of the 12 maps). A lit ground-floor room spills a faint patch of its own
lamp's colour on the ground below its window, on the walls that face a street, and a shop front
spills more until it closes. Both are additive decals in two draws
([`home-lights.js`](../../static/js/render/home-lights.js)), hidden by day and kept out of the
wet-road mirror, and built in slices once the first frame is up (a sample of each is compiled at the
start: `homeLightSamples`). Low keeps the porch lamps and leaves out the window spill. Each strip of the spill
carries its wall's facade as the wall itself does (its run's corners and plane, its door, its style and
seed: `facadeWalls` in `buildings.js`, the very walls the buildings were drawn from), and its shader lays
the windows and lights their rooms with the facade shader's own GLSL (`FACADE_ROOMS`). So a patch lies
under each window the wall draws, laid from the house's corners, a dark window spills nothing and a
window that goes dark at bedtime takes its patch with it. `scripts/test_home_lights.mjs` checks that
every strip carries its wall's values and lights that wall's windows, on walls laid from their corners,
runs and under gables, and runs the spill's and the facade's own layout statements at points along every
strip, which must agree.

Under the low cloud of rain, fog and snow the night sky and the cloud deck reflect the city's warm
glow back down, so roofs and trees stand dark against them, and the skylight is a little warmer and
brighter. A clear night keeps its darker sky and the faint glow over the city.

Facades and car paint keep the driven car’s real spotlights and take its matching analytic beam
only past their cone. This prevents a white vehicle in the beam from losing its bumper and wheel edges. On the road,
the analytic beam spreads the foreground light over the first four metres to protect the
markings and returns to its original brightness at 22 m. Hiding the car in Photo mode
also removes its light pool and tire spray.

A small specular highlight can otherwise spread a veil across the hood camera at night.
The [bloom pass](../../static/js/render/post.js) keeps highlights unchanged through a peak
linear channel value of 8. Brighter highlights approach 16 in the blurred image, scaling
all channels together to keep the colour. The unblurred reflection keeps its brightness.
Compare the [same night crossing](../validation/graphics-2026-12-12/README.md#the-view-through-the-windshield).

The six nearest lamps are also real point lights for people and the scenery the analytic lamps
don't reach, and each fades out
before it moves to another lamp. Lamps differ a little in colour temperature. A power cut puts all
of it out at once.

In mist, rain and snow each lamp head wears a soft halo, the driven car's headlights show as faint
beams in the air, and rain, snow and tyre spray glitter where a lamp or headlight shines through
them (drops between the eye and a low sun glitter too). Precipitation takes the light of the sky
it falls through, so it is dim at night except where it is lit, and the wind gusts slowly. Low
draws half the drops and flakes; Ultra draws more. Rain darkens and glosses roofs, lawns and
foliage as well as paving. Snow lies in drifts and bare patches on fixed surfaces (most thinly on
plowed roads) and throws a cool, bright light back up.

Drops and flakes fall in three volumes round the camera ([`weather-particles.js`](../../static/js/render/weather-particles.js)),
so there are large, quick ones close by and faint ones as far as the houses, and each streaks the way it moves past the
eye. Rain leaves spreading rings and small splashes on the ground nearby. Each rear tire throws a
fan of streaks out from its tread, then a mist that spreads and fades behind it. In snow, some flakes blow
low over the road in bands and powder swirls behind moving vehicles, drawn with the falling flakes. Falling rain, its marks on the
ground and the mist are a draw each, and snow is one. From the driver's seat nothing falls nearer than the windshield.

`scripts/render_looks.py` screenshots the driving view at a list of times and weathers (for
example `--looks night:rain,golden:dry`) against any running server, for before-and-after
comparisons.

## Grading, cameras and detail

One display transform turns the scene's light into screen colour on every preset (`static/js/render/tone.js`):
in the display pass on High and Ultra, and in each material on Low. It starts in a straight line at black, so
a dark street keeps its shape, rolls off softly toward white, and holds a strong red or blue to its hue. It
fills in Three's `CustomToneMapping`; if a Three upgrade changes that chunk, the game falls back to Three's
film curve with a console warning. `static/tests/render-light-tests.js` compares the shader with its
JavaScript twin.

On High and Ultra, a light grade follows it: contrast (an S-curve that never clips to black), saturation, a
faint time-of-day tint (warm at golden hour, cool at night) and a slight vignette. Ultra's ambient occlusion
is half as strong at night, because the pass darkens lamplight as well as skylight, and it fades with the fog.
The grade also adds a ±½-step dither that removes
8-bit banding in smooth sky gradients.

The **chase** camera holds the car low in the frame with the road above its roof, and trails it along a
heading that follows the car's with a short lag, so a turn swings the view round behind the car instead of
dragging it sideways. Its aim moves into the curve as the wheel goes over. With speed the lens widens while
the eye moves in and down, so the car keeps its size and the street rushes past. Braking eases the eye back.
Every one of those moves is a critically damped spring, so none of them overshoots
(`static/js/render/chase-camera.js`). In an upright window the aim drops, which lifts the car and the road
clear of the panels and touch controls. A wall, trunk or post between the car and the camera
pulls the eye in. It eases back once clear and can dip under foliage. Turning camera motion
off removes speed and turn effects and applies clearance immediately. A replay seek clears
the previous obstruction while retaining framing for the recorded speed. The hood view
keeps its own physical line of sight, including parked vehicles. The 360° camera glides
to the distance a wheel or pinch asks for, and comes in ahead of a wall.

A change of view is a glide of 0.45 s, measured from the moving car (`view-blend.js`): round the car between
two outside views, over the roof into or out of the car. The cinematic view is cut to and from. With camera
motion off, or while time stands still, every view is cut to. `view.arrived` is false during a glide.

The **driver** view sits in the driver's seat (`driver-seat.js`). The cabin is built from the car's own body,
a part to a frame once the street has settled: dashboard, pillars, a wheel that turns 14 times as far as the front wheels,
a cluster with the speed, limit, gear and indicators, and a centre display. The display shares its
turn arrow, roundabout exit and distance with the driving card. With no turn ahead it shows
the remaining distance. Without guidance it shows the clock alone.
[See the turn at Yew](../validation/street-2026-12-31/README.md). The cabin is on a layer only the main camera
draws. The centre and left mirrors show the road behind (`rear-mirrors.js`), each through a small camera of its own
that reaches 240 m, where a thicker haze hides the end. They leave out small clutter such as fallen leaves and
puddles. They take turns: on High and Ultra one of them is drawn every second frame, which adds 50 to 100 draw calls
and [at most half a million triangles](../render-performance.md#the-drivers-mirrors-2026-12-22) to that frame, and
on Low every third frame. Traffic only a mirror can see is kept (`reach.js`). No other view draws them.

The **hood** view is framed by the inside of the car (`static/js/ui/cockpit.js`). The eye sits on
the car's centre line, so the frame is symmetric and has no steering wheel or instrument hood. Each
A-pillar has a lit inner face, a shaded side, a rubber seal and the black frit band of the
windshield, which fades toward the glass along the pillar's curve. On landscape screens wider than
960 px the band adds a staggered halftone of dots. The pillar edges bow slightly outward, so the
pillars and the dashboard cover none of the glass the earlier plain frame showed. The dashboard has
a padded top with a lit front edge and three defroster grilles. A dark cowl and the lower frit band
join it to the 3D hood. They take a strip of up to 24 viewBox units off the foot of that glass, and
the strip shows only the car's own hood: the crossing replay check casts rays through their top edge
at 13 points and four window sizes, and each meets a drawn part of the car's body. In bright sun the
dashboard is faintly reflected in the lower glass. The reflection fades as the sun sets and is
absent in rain, fog and snow. A tinted shade band runs along the top of the glass. At night the trim
goes dark and the instruments cast a faint glow on the dashboard. High contrast, or a system
preference for more contrast, removes the reflection, the shade band and the glow. Beads of rain
cling to the unswept glass. Water along each blade moves with it.
The frame is a page layer of SVG shapes and gradients with no filters,
so it adds no draw calls and shadow and reflection passes never draw it. It is a stack of SVG
sheets: what lies beyond the glass (the cowl and the beads), one small sheet for each blade, and the
inside of the car. A CSS transform turns each blade's sheet about its pivot. While the wipers sweep
in rain or snow, those two sheets get compositing layers of their own, so the compositor turns them
and nothing is painted again. Photo mode hides the frame, as before, so the photo matches the view
on screen. This view has no mirrors: one overhead would cover the signals. The driver's seat has them.
[Before and after](../validation/driver-seat-2026-12-21/README.md).

The **cinematic** camera cuts automatically between six shots: a roadside camera the car sweeps
past, a low bumper chase, a slow helicopter orbit, a tracking shot from ahead, a wheel-height
side profile and a low hero shot from ahead on a long lens. A shot that loses sight of the car behind a wall
or a post for a third of a second is cut. The chase shots follow a reversing car
from its front, and the low shots keep their height to the vehicle's.

### Replay Studio

Drive for a few seconds, choose **Rewind** and find a moment on the speed trace. **Make clip** starts with
eight seconds around that instant, or the whole recording if it is shorter. Drag the blue ends to trim up
to 20 seconds from the recording. To choose a different part of a long drive, move the playhead outside
the selection and choose **Select around playhead**.

- For a recording longer than 20 seconds, **Zoom to clip** spreads your selection across the ruler for
  finer cuts. **Show full recording** takes you back to the entire speed trace. Zoom leaves your edit intact.
- Step a video frame with the two arrow buttons, comma or full stop. Recordings with markers add
  two more arrows. Use these or `[` and `]` to jump to the exact time of a recorded moment.
  Under **Shots → Recorded moments**, choose a time to inspect it or **Make clip** to centre a
  new selection on it. [Keyboard and touch controls](drive-coach-and-hud.md#replay-timeline).
- In **Shots**, choose a style and press **Auto cut**. **Classic** starts above the street and finishes
  with a sweep round the car. **Cinematic** pulls back from the front and rises behind the car.
  Clips of at least five seconds add a wheel or profile shot in the middle. **Road review** looks
  over the hood, holds an overhead view for the middle half and ends over the parking lane.
  Auto cut replaces shots and their individual captions. Undo restores them. Under three seconds,
  choose a camera by hand.
- **Split** starts another shot at the playhead. Choose its camera, then drag the gold cut to adjust the timing.
  Select a numbered shot to return to its start. **Join** extends the previous shot through this one.
  A clip holds up to eight shots, with at least half a second on each side of a cut.
- **Driver** looks out from behind the wheel. At each frame, the recording supplies the steering,
  body movement and turn of the driver's head. Both mirrors refresh on a cut, seek or exported
  frame. During continuous preview they take turns as they do on the road.
  Turning camera motion off keeps the driver's head still relative to the cabin.
- Among the thirteen cameras, **Aerial** keeps north up through turns, **Curb** glides along the
  passenger side, **Dolly** changes perspective while keeping the car about the same size, and
  **Reveal** rises behind the car. A close wall can make the camera climb and widen the view.
  **Curb** also pulls in to clear overhanging branches. Turning camera motion off holds each
  move at its midpoint. [Compare the views on West 8th](../validation/replay-studio-2026-12-31/README.md).
- Use **Play clip** and **Loop preview** to watch the result. **Expand preview** makes room for the picture.
  **½×** slows both playback and the saved clip. The timeline always shows the original drive time.
- Under **Frame**, keep the original shape or choose wide, square or portrait. The renderer draws the street
  at that shape. The **Rule of thirds** and **Title-safe** guides appear only in the preview.
  **Speed** shows the recorded speed in the HUD’s units. **Speed + graph** adds a moving point
  on the speed trace for the selection. Between checkpoints, the reading follows the line between
  recorded speeds. Half speed leaves the readings unchanged.
- **Caption** supplies the text for the whole clip. Select a shot and check **Change caption** to
  replace the text or leave it blank for that shot. A split copies the caption. A join keeps the
  preceding shot’s text. Captions hold up to 60 characters. A joined emoji counts as one character.
  Narrow frames shorten the caption with an ellipsis. **Download captions (.vtt)** saves the full text
  as timed subtitles at the chosen playback speed. The video still includes the visible captions.
- Pause and choose **Save frame as PNG** for the current picture at preview resolution, including
  the speed display and caption when selected. The OpenStreetMap credit stays in the
  picture on real maps. Clips from maps with Vancouver property outlines also carry the City's
  licence statement. Both credits wrap to fit the picture.
- **Drafts** keeps up to six versions of the edit and a separate **Last edit** when you close the
  editor after making changes. Reopen **Make clip** and restore a draft to return to its cuts and
  playhead. Undo takes you back. Drafts live in memory while Rewind still has that part of the drive.
  A new drive, a branch or a page reload clears them.
- **Export** shows each frame as the device renders it. Longer jobs show an estimate of the time left.
  Keep the tab open until the finished clip appears. **Cancel export** takes you back to the editor.
  Use **Download WebM** or **Download WebP**, or **Share clip** on devices that can share that file.
  **Back to edit** keeps your cuts. Closing the editor restores Rewind, including
  the selected manoeuvre and whether playback was running.

| Silent export | Frames per second | Long edge | When it is used |
|---|---:|---:|---|
| WebM video (VP8) | 24 | 1280 px | The browser's WebCodecs encoder can write the video |
| Looping animated WebP | 12 | 720 px | VP8 is unavailable or fails and the browser can encode WebP stills |

The editor works even when neither encoder is available. The speed of the device affects how long export
takes. [Clip export](../../static/js/ui/clip-export.js) advances by one output frame at a time, so a busy
encoder cannot change the duration. [Replay Studio](../../static/js/ui/replay-studio.js) copies the WebGL
picture before the browser clears the drawing buffer. No driving controls, route lines or decision paths
are part of the file. The camera rebuilds its springs on a fixed clock from checkpoints and follows
the camera motion setting. See the [West 8th checks and pictures](../validation/replay-studio-2026-12-24/README.md).

### Photo mode

**Photo mode** (`O`) pauses the world and leaves only the picture and its controls. The picture steps back to
make room, so the controls sit beside it and never over it, and a crop, border or stamp shows as it will be
saved. If you open it during replay, it holds the
exact pose between checkpoints. Closing it restores the previous weather and playback state.
The controls are in seven tabs. **Camera** frames the car with
the free, cinematic, chase, driver or hood camera. **Lens** has focal lengths from 24 to 135 mm (or any field of view
from 10° to 100°, or the camera's own), exposure (±2 EV), an f-number and the focus: tap the picture to focus
there, or keep it on the car. **Light** sets the time of day and the weather, and **Look** the contrast,
saturation and vignette; **Natural**, **Vivid**,
**Moody**, **Muted** and **Faded** set the four grades at once. **Frame** offers the rule of thirds,
the golden ratio, a centre cross and five crop guides. Choose square, 4:5 portrait, 2.39:1 cinema,
16:9 landscape or 9:16 vertical. The guide shades what would be cut away. Turn on **Crop to guide**
to keep the largest centred rectangle of that shape in the preview and the saved photo.

Add a white or black border, or choose **Print** to put the place, time and lens below the picture.
**Stamp place and time** puts the stamp in a corner you choose. Both the stamp and the print can
include a caption of up to 60 characters. An accented letter, a flag or a joined emoji counts as one.
With the view focused, Space saves, `H` hides the controls, `G` changes the guide, the arrows orbit and
`+` / `−` zoom. A gamepad
moves through the controls and `B` leaves. **Save photo** downloads the rendered frame at the
canvas resolution, as a PNG unless **Save** says JPEG or WebP, and names the file; **Copy** puts it on the clipboard where the browser allows
images there. The controls and guides are never included.

An open lens (`static/js/render/photo-lens.js`) blurs as a camera does. It draws the frame from many points on the glass, each
turned to hold the plane in focus still, and averages them, so it works at every graphics quality. The live picture
adds one view a frame up to 48 and then rests; a saved one takes 96. At **All sharp** none of it runs.
`scripts/test_photo_lens.mjs` checks the lens and the framing.
Leaving photo mode restores the previous
camera, field of view, look and pause state, and shows the car again if **Show the car** hid it.
A 2× photo uses twice the drawing-buffer width and height unless either would exceed
8,192 px. Save, Copy and Share capture the pixels before returning the live view to its
original size. A worker then encodes them (`static/js/ui/photo-encoder.js`, `photo-worker.js`), because the
browser would encode a canvas in the page's idle time, and drawing the street leaves little. In Chromium,
Firefox and Playwright's WebKit the file is the canvas's own, byte for byte. The worker encodes one dot before
it takes a photo. Until that has worked, about a third of a second after photo mode opens, and wherever it
doesn't or a photo has failed, the canvas encodes the picture itself.
The exported street is opaque. At a leaf edge, alpha selects
which samples show the leaf and the sky fills the others. The red lane and its lettering
blend with the road without making the photo see-through.
Photo mode also has a 3 or 10 s self-timer, buttons that jump to dawn,
noon, golden hour, dusk or night, `[` / `]` for the look presets, comma and full stop for a quarter
hour and `R` to reset the look, a strip of the session's last six photos, **Share** where the
browser shares files, and a shutter sound. It remembers the last look and the saving options
(`static/js/ui/photo-mode.js`).

After two photos, choose **Contact sheet** in the strip. Pick two to six photos. They start in
capture order. Deselect a frame and select it again to move it to the end. The preview fits each
photo at its original shape and shows the order and the map credits. The download keeps the same
layout, up to four megapixels and 2,400 pixels on the longer edge. Press `B` on a gamepad or
`Escape` to return to the photo strip. Press it again to leave Photo mode.

Each car style is a [design](../../static/js/render/car-designs.js): curves along the body for its shoulder,
character line, sill and roof, with its own lamps, grille, wheels and paint finish. `car-loft.js` turns the
design into one smooth skin at each level of detail, with open wheel arches, and a greenhouse with pillars
round the glass. `car-body.js` adds the shut lines, handles, mirrors, trim and cabin, and `car-wheels.js` the
tires, rims and brake discs. Body, glass and parts each use one material
([`car-finish.js`](../../static/js/render/car-finish.js)) with no textures: vertex numbers say how glossy or
metallic a part is and how much sky it sees. Paint has a clear coat, flake on the metallic colours, road dirt
near the sills, and a wet film or snow by the weather. In rain, beads break up the reflections on
paint and glass. They fade with distance and as they shrink below a pixel. Merged parts keep named vertex ranges
(`geometry.userData.parts`). The Wipers setting controls the exterior and cockpit blades together in rain and
snow. `createGarageCar(modelId, paint)` in `cars.js` builds one model with no scene or drive round it.

The shapes of cars, people and trees are made without Three.js, as typed arrays, because the paint worker makes them
while the map downloads. [`solid.js`](../../static/js/render/solid.js) has the boxes, cylinders and the rest, bit for
bit as Three.js makes them (`scripts/test_solid.mjs`), and
[`shape-makers.js`](../../static/js/render/shape-makers.js) lists what the worker can make and by what name. The page
turns them into geometries (`car-geometry.js`, `tree-geometry.js`, `people.js`) and makes any that has not come
itself. Keep Three.js out of the shape modules (`scripts/import_graph.mjs --check` fails otherwise), and give a shape
everything it depends on as an argument, since its name is made of them.

[Rear bodywork](../../static/js/render/car-fascia.js) gives each style a different set
of lamp outlines, a shaped bumper and an inset for the plate. The driver gets a fictional
mountain plate that lights up at night. The centre stop lamp on both the driver and moving traffic stays dark
under the position lights. The brake lamps follow signed longitudinal acceleration,
including when backing up. In a live drive the lamps stay lit across the display
frames between physics ticks and fade out on release. Replay shows the recorded state
immediately at each checkpoint.
In fog a far signal or a car's tail lamp shows as a disc in its own hue round a pale core (`signalGlowMaterial`
in `signal-lamps.js`), so red and green can be told apart as far off as the lamps can be seen. Draw a lamp's own glow with
`glowSprite` from the same file, which fog tints the same way. Pale fog would still drown them for a
driver who sees little red or green, so a lamp deep in fog covers part of it with its own deep colour: a red signal,
tail or brake lamp is a solid disc, darker than the fog by day and lighter after dark, and by day an amber or green
one wears a rim round its bright core. The lenses of a truck's or bus's lamps are matt (`brakeLamp` in
`coachwork.js`), because a gloss throws the headlamps behind it back and washes out the red.

A lit headlamp on traffic wears a glare, a hot spot and a wide faint halo ([`head-glare.js`](../../static/js/render/head-glare.js)),
seen only from ahead of the vehicle. The lenses are small, and a car coming the other way looks unlit without it.
On an ambulance or a fire truck each lamp has a glare of its own, which flashes with it. The brake lamps of trucks and
buses glow as a car's do while lamps are lit. All of it shares the cars' brake glows' one draw.

The garage models have a full cabin behind tinted glass. The seat height and backrest
angle set the driver's head position. The arms reach the steering wheel at nine and
three o'clock and the driver's heels stay on the floor. The coupe has a lower seat
under its sloping roof. Parked and moving street cars draw their seats, wheel and dashboard in the glass's
shader, which costs no triangles.

A street car's body, paint, wheels and roof rack come from a hash of its ID, so they stay the same when it
parks or a replay seeks. Colours follow what Canadians drive: mostly white, black, grey and silver, some blue
and red. The simulation never sees them.

Buses, the streetcar, trucks, vans and emergency vehicles are built from
[`coachwork.js`](../../static/js/render/coachwork.js). A `Coach` joins a stack of outlines into one skin, and
windows, lamps, stripes and lettering are laid on it by their place on the front, side or rear. They share one
paint material with the colour in the vertices, so each has a handful of draws. The bus, school bus and
streetcar show their seats, poles and riders behind the glass, lit at night. `scripts/vehicle_shots.py`
photographs any car or commercial vehicle from several angles, by day, at night and in rain or snow. Past 10 m
and 25 m each takes a [plainer version](../render-performance.md#large-vehicles-and-lows-budget-2026-12-22) with the
same outline, lamps and lettering.

The nearest parked vehicles use the same bodies as traffic. When their wheels
get smaller on screen, plain wheels take over. The simpler body keeps the outline, the
window band, the lamps and the wheel arches, and the distant one the dark shapes at the grille and tail. About a third
of parked cars rest with
their front wheels turned toward the kerb. A car leaving a bay gets a new traffic
ID. If it has no explicit body style, the renderer matches the original vehicle at
the stationary rear axle and keeps its body when the car moves, parks again or
reappears on a replay seek. The [opening door](../../static/js/render/car-door.js)
takes its panel height, glass and windshield slope from the same body. The frame,
armrest and edge reflector move with the door. The sill and seat stay with the car.
While signalling, the driver straightens the parked wheels
as the remaining gap wait drops from one second to half a second. Actual wheel
steer and forward motion take precedence. This leaves the recording unchanged.

### People and cyclists

A person is built from their look, a seeded id. `personTraits` ([`person-look.js`](../../static/js/render/person-look.js))
gives the body: height, build, age, skin, hair, a beard, glasses, a headscarf or turban, how long their steps are
and how they stand and wait. `outfitFor` dresses it for the weather: raincoats, hoods and rubber boots in rain;
a jacket or a coat in fog; parkas, toques, scarves, gloves and boots in snow. `personShape`
([`person-shape.js`](../../static/js/render/person-shape.js)) makes both into one skinned mesh over 15 bones, so
a person is one draw and one shadow draw. When the weather changes, people dress for it on a seek or past 45 m, so
nobody changes clothes in view.

- **The look says nothing about what a person will do.** Clothes and poses come from the look or from what is
  already happening (walking up to a crossing, waiting at the curb). Never read the simulation's plans for them. The one
  exception withholds something: a child who runs out without looking (`dart`) doesn't glance either way first.
- **One index, three runs.** The near figure (about 3,500 triangles), the open umbrella and a plain figure (about
  900) for beyond 30 m, or further through a long lens. `geometry.userData.ranges` has the offsets and one draw range
  picks what to show. `ranges.vertices` is how many vertices the near figure has.
- **One material.** The alpha of the vertex colour says what a surface is made of (`KIND`):
  [`person-material.js`](../../static/js/render/person-material.js) gives skin, denim, wool, quilting, rainwear, hair and
  reflective tape their own shine, folds and pattern in one program. Folds fade out by 18 m.
- **Lay strips on `surfaceOf(rings)`.** Fronts, straps and tape take their rows from it, so the cloth under them never
  cuts through.

Walking, the heel lands first, the foot rolls flat and the heel lifts over bent toes, and whatever part of a shoe is on
the ground stays where it landed ([`walk-cycle.js`](../../static/js/render/walk-cycle.js)). The hips dip as the weight
passes from foot to foot and the shoulders turn against them. People look left, then right, as they step into the road,
and wait with their hands in their pockets, clasped, crossed or at their sides. Children bounce more, twist on the spot
and hold their straps; older people take shorter steps. On a tight turn or as a person changes pace the stance can still
slide slightly. Two small contact shadows fade as the feet lift.

**At night** the driven car's dipped beams light people and riders out to about 60 m (`personBeam` in the material), since a
real beam is brightest just under its cut-off: legs and coat well, the face only dimly. `setPersonWeather` makes it stronger in
rain, fog and snow. The simulation counts on a driver seeing a person 45 m ahead on dipped beams, 40 m in snow and 28 m in
fog. `scripts/people_shots.py --measure` stands people at those distances (or at `--sight`) where no lamp reaches and prints how
far their pixels are from the street behind them, in lightness and in lightness and colour together. Run it, and again with
`--root` on an older checkout, after changing people, clothes, headlights or fog.

**By day in rain and fog** a person shows as a dark figure against a paler street, so damp cloth is darker (`personDamp`),
more so far down the road than close by, and past 40 m it mirrors less of the pale sky. Hi-vis vests, yellow raincoats and other vivid clothes keep their colour.

Every bicycle shares one copy of each part ([`bicycle-shape.js`](../../static/js/render/bicycle-shape.js)): a tubed frame,
laced spokes, a fork that turns with the bars, a chainring and a saddle on its post. The rider is a person with fists.
A cyclist's palms follow the steering angle, except when the rider signals. Shoes
follow separate level pedals. At a stop the left shoe steps clear of the pedal,
the knee bends to suit the rider's height and the sole rests flat on the street.
Some bikes carry mudguards and a rack. Review uses the recorded acceleration to
choose whether a rider coasts, pedals or stands. A seek resets the crank angle.
[Compare the strides, gestures and grips from eight metres away](../validation/graphics-2026-12-12/README.md#people-at-eight-metres).

A crossing guard turns the STOP sign towards traffic when the crossing opens.
The lift takes 0.3 seconds and follows the recorded phase of the crossing. On
the way back the sign stays readable until the guard reaches the sidewalk.
The guard's right arm follows the shaft, including during a turn. Guards and
flaggers wear reflective bands and keep their paddle hand free of umbrellas.

Emergency vehicles, snow plows and collection trucks wash the road with the colour of their lit
beacons, most visibly at night. Buses and streetcars light their cabins after dark, and the
reflective bands on cones, barrels and police officers' vests shine at night.

The [route line and the driver's paths](#the-route-and-the-drivers-paths) are light over the road, not
paint on it. The destination pin grows with distance so it stays readable. In the
perception view the visibility footprint follows the car every frame and eases between its
quarter-second samples, has an outlined edge, and hidden road users are outlined with dashes as
well as in red.

[Parked cars change detail by projected size](../render-performance.md#projected-detail-and-shadow-casters),
individually on both render paths. Trees change by distance. Each transition has separate
inward and outward limits so small camera movements do not repeatedly switch the geometry.

With multi-draw, [parked cars and trees](../render-performance.md#the-first-view-of-kitsilano)
share material batches across the map centre. The renderer still tests each car and tree
against each camera. Signals, sign posts and backs, and street lamps share a shadow
draw. The printed sign faces cast their own shadows through the outlines of the signs.
On both rendering paths, a shadow camera can skip an entire block of distant scenery
when it sees only the gaps between buildings.

`__jev.view.setDetailScale(2)` doubles every transition distance on either rendering
path, but Low's cheaper shapes stay beyond 40 m at any scale. Pass `1` to restore the defaults. After the next frame, `__jev.view.lodReport()`
lists the controller count (`chunks`) and logical instances per level (`levels`). The
four slots hold full detail, flat spokes, simplified shells and silhouettes. A tree
uses the first, the second and the last. Each object counts once before camera culling.
Cars that have pulled out count nowhere in this report.

Where the browser offers `WEBGL_multi_draw` (Chromium does), trees, parked cars, moving traffic,
road layers and building walls draw through multi-draw batches: one draw per material for a wide
area instead of one per chunk, with each object culled and given its detail level on its own. Other
browsers keep the instanced chunks. The wet-road mirror skips the ground layers (they face away
from it), props narrower than a texel and objects hidden by the street fog. The
skyline uses its own haze and stays visible across the street fog boundary. Shadow casters
outside the mirror stay in the lights' views. In rain, raindrop rings ripple the reflections
in standing water near the camera.

Bicycles' rigid parts, every car's paint (whatever its colour) and the driven car's wipers draw
through the same moving-traffic batches, with paint in the instance colour; every braking car's glow
is one instanced draw; and past 150 m a bicycle leaves out its spokes, cranks and mudguards. Street
lights batch per material, every regulatory sign's posts, backs and printed faces (from one atlas)
are a mesh each, turn-restriction signs draw from atlas pages, and a road closure's props merge by
material. Ultra's depth prepass leaves out what lies deeper than the occlusion's 160 m fade and
props smaller than half a prepass texel. See [rendering performance](../render-performance.md#bicycles-road-furniture-and-pass-culling-2026-11-29).

### The route and the driver's paths

The route, the candidate paths and the destination ring (`overlays.js`) share one shader family and the
interface's own colours. Each is a flat ribbon whose texture coordinates are metres along and across it; the
shader draws a soft line inside, with a darker border that holds it apart from pale concrete and snow. The line
never gets thinner than about a pixel: far off it dims instead of breaking up.

- The route starts just past the car's bumper, fades out by 130 m (farther from a high camera) and gives way
  to chevrons 4.6 m apart from 15 m before a turn to 8 m past it. It turns amber when the car has left it.
- The chosen path is pale blue with small chevrons, an eligible one green, a flagged one amber and dotted, a
  rejected one red and dashed, so they differ by more than colour.
- It dims to half after dark (`guideLevel`), takes a deeper blue on snow, and has a wider line and a solid
  border with the high-contrast setting or the system's own (`highContrast`).
- Nothing here writes depth and everything tests it, so cars, people and buildings cover the line. A new kind
  of path is new uniforms for `PATH_BODY`, not another program.

## Surfaces and buildings

Ground and building surfaces carry procedural normal and roughness maps, generated at startup
in `static/js/render/textures.js` from height fields that tile exactly like the colour maps they
sit on (no image assets). The pictures that need neither a map nor a canvas (the road, sidewalk and roof surfaces, the
walls' fine finish, masks and relief, the lawn's blades, the conifers and the yards' atlas) are worked out in `static/js/paint/`, which a worker runs while the
map downloads ([pictures painted ahead](../render-performance.md#pictures-painted-ahead-2026-12-21)); keep those
modules free of Three.js, the document and random numbers, and give a picture the page waits for to
`paintedLater`, as the lawn's blades and the ground's broad drift are. Asphalt shows its coarse aggregate in a neutral grey, 4 m to a
tile; [what the years have done to the street](#road-surface-and-markings) is drawn over it. Sidewalk slabs
have recessed tooled joints and a broom finish, with [wear and stains](#lawns-and-sidewalks) from slab to
slab, and curbs have a control joint every 3 m. Shingle courses step down the roof and flat roofs show their
membrane laps. Lane lines turn solid for the last 30 m before a signal's stop line. Storm-drain grates sit
in the gutters before the corners and manhole lids in the lanes.

Each city builds its houses in a look of its own (`render/house-looks.js`, chosen by `look` in `city-identity.js`):
craftsman houses and Vancouver specials in Vancouver, painted heritage houses in Victoria, brick bay-and-gables in
Toronto, brick and greystone plexes with outside stairs in Montréal, stone houses under steep metal roofs in Québec
City, clapboard in Halifax, and bungalows under low hipped roofs on the prairies. A look is a table of shares: the
walls, the roof's shape, pitch and cover, the porch's roof and posts, dormers, bays, chimneys, and the language of
the shop signs. Everything a house gets comes from its key, so it is the same house in every drive. The looks are
stylised cues, not surveyed houses. A map with no look keeps the plain one.

In Montréal the [outside stair](../validation/montreal-stairs-2026-12-27/README.md) turns from a paved
approach up to a balcony. An upper door takes the place of a window in the wall behind it. A flight
needs a clear walk, room to turn and a landing at a door. Where it cannot fit, the balcony keeps
its end rail. The steps, railings and inferred doors have no effect on the drive.

`render/house-fronts.js` draws what stands at the front: a porch (a shed, hipped or gabled roof with a beam under it,
posts, railings and steps), a stoop with a hood over the door where the map has no porch and the yard has room
(`stoopBoxes`), a special's balcony, a plex's stair and balconies, a bay over the porch, dormers and chimneys. Rules
to keep when adding to it:

- **Stay off the street.** Anything past the walls must be off the road and the sidewalk (`offStreet`) below 2.1 m, and take
  its ground in the shape's `boxes`, which the yard plan keeps clear. `scripts/test_house_looks.mjs` checks every corner.
  Collision, sight and shade never see any of it.
- **Fine parts go in the near trim** (`near-trim.js`). Balusters, brackets, treads, shop doors and glazing bars are built
  square by square as the car comes near, a few houses a frame, and dropped behind it. The parts seen from down the block
  stay in the merged meshes.
- **Give a new roof or ledge its snow** (`kit.snow`, drawn by `roof-snow.js`).
- **Three kinds of wall a city at most.** The house atlas holds only the styles its city uses, 4 MB each.

A house may stand on a brick or stone ground floor, or wear shingles over boards, with a belt board between
(`wallBand`). Walls weather unevenly: broad patches of tone, streaks below the eaves and the shade under them
(`facadeWeather`); Low keeps the shade alone.

Each building wears one of its kind's facade styles: houses in lap siding, cedar shakes, stucco, brick or stone;
apartment and shop blocks in painted render, brick with stone lintels, or a glass curtain wall. Blocks of one style
differ in their cladding: panels between the windows, piers, a darker base and a set-back top floor on a tall one, and
mixed panes on a curtain wall (`BLOCK_CLADDING`). The styles share one texture atlas per kind, so they add no draw calls. A block
shows the tile's shop fronts on its ground storey only; every storey above repeats the tile's upper
floors ([tower shop windows](../validation/street-follow-ups-2026-12-14/tower-shopfronts/README.md)). A fine
1.2 m detail map adds the boards, shakes, brick coursing and mortar in the normals and colour,
and the facade's own normal map sets glass back in its opening behind raised trim and sills.

Within about 15 to 35 m of the camera (while a pixel covers less than 3.5 to 7.5 cm of wall), the facade
shader on High and Ultra also traces the relief the texture only paints, with no extra geometry (Low
draws the facade as its textures paint it, with a smaller program: `FACADE_TRACE`, set from the preset
before the start compiles the shaders): the glass stands back
11 to 20 cm in its opening, so the jambs, head and stool show their sides as you pass; the sill (and a
wood house's head board, a brick wall's lintel) stands out of the wall; and a wood house has a corner
board at each corner of its outline (a turn of more than 25 degrees between two walls of 2 m or more). In sunshine each of them casts its shadow, sunlight reaches into an
opening only past its head, and on lap siding and shakes the butt of every course shades the course
below it, at any distance. The traced detail fades out as a pixel grows, and the parts finer than a
pixel (a door's grooves, glazing bars and knob, the shadow line round its casing) go first; further off
the door and the corner boards are drawn as their share of each pixel, so they do not shimmer as the
camera moves (`scripts/test_500_render-surface_world.mjs` runs that coverage, the door's reach and the
recesses from the shader's own GLSL). A house wall lays its window bays between the two ends of its run.
A run ends wherever the outline turns by 3 degrees or more, at a corner, a jog or a bend: as many whole 3 m
bays as fit are centred on it, and a window whose glass would come within 30 cm of an end is left out, so no
window is cut in two. A run one bay long takes a bay of the tile that has a window on each of the three
lowest storeys (`ONE_BAYS`). Where the outline runs straight on (it turns by less than 3 degrees, as where a
neighbour's footprint added a point), the walls either side are one run: its bays are laid from the run's
ends and its rooms seeded by the run's plane, so no window is cut or changes its room at the point. A gable
end lays its bays as the run under it does. Over walls that bend or jog, or over no wall, it sets a bay
under its ridge (`gableWall`), and if the tile has no window there, the next bay that has one (`gableLay`). A block's walls run the tile on in world space
([porch doors and short walls](../validation/porch-doors-2026-12-30/README.md)). Every building
stands on a concrete foundation band at grade. Each house takes one of four trim colours from its city
(`trims` in `city-identity.js`, stylised cues rather than surveyed colours) for its casings, sills,
head boards, corner boards, soffit and fascia, and its own wear: more dirt under the sills and splash-back
at the foot, and slightly faded paint. Both come from a hash of the building's id
([house detail](../validation/house-detail-2026-12-21/README.md)).

A house's front door is drawn by the same facade shader: a casing
in the trim colour with a head cap and a stone threshold that stand out of the wall, the leaf set 6 cm
back in its opening, and one of three doors (four raised panels, a glass lite over two panels, or three
small lites over two tall panels) in one of four door paints from its city (`doors` in
`city-identity.js`), with a brass knob. Near the camera the panels' bevels, the jambs and the cap's
shadow are traced like a window's; the door never glows, and after dark the porch light of a lit lamp
beside it (`home-lights.js`) lights the door with the wall around it. A door that stands in front of its
wall, as at one house in twelve, has an entry in the house's own wall material built out to it, up to 3 m deep,
as wide as the casing and the lamp and as high as the porch ceiling (`doorEntry` in `buildings.js`, `entry` in
`house-fronts.js`). Every wall that runs into it keeps its ground windows clear (`entryCrossings`). The shader draws the door in the entry's face, so it has the same styles, paint and trim
as a door on the wall and adds no draw call. No window of the ground storey comes within reach of a door, its casing or its lamp, or of a
Montréal paired entrance: the wall leaves out that bay (`aDoor`; `scripts/test_k2_render-world_doors.mjs`
counts them on all 12 maps), and paired entrances take the bays the house's wall lays from its corners,
one of which may stand across a point where the wall runs straight on
([doors](../validation/house-detail-2026-12-21/README.md#doors)).

Behind each window the shader traces a ray into a room one bay wide and one storey deep
(interior mapping), so windows show walls, floor, ceiling and sometimes drawn curtains with
parallax at no geometry cost. After dark, rooms light up one by one as night deepens. The pattern
is seeded in world space by each wall and bay, so neighbours never share it. A few windows flicker with a
television, and shop windows stay lit. Some rooms have blinds, part drawn, and pictures or furniture. Behind a shop's glass there
are shelves of goods, ceiling lamps and a display on a stand; the ground floor of a block with no shop on that wall is an
entrance hall or an office instead (`NO_SHOPS`). Each shop keeps its own brightness, and about one in nine is
already shut for the evening.

A shop on a block has a painted front (`shopFront` in `storefronts.js`): pilasters, a fascia with its name and a cornice,
lamps on some, an emblem hung out over the door, a glazed door, and an awning on two in three. The names are invented, in
English or French with the city.

The [commercial street views](../validation/storefronts-2026-12-13/README.md) show how
shops fit the local street. Kitsilano has low shop rows beyond the surveyed buildings.
In Toronto, several windows can share a canopy and a projecting sign. In Calgary,
market stalls keep open sites visible from the road. The names and window displays
are fictional. These details affect the view only.

Flat roofs sit inside a parapet and carry a stair penthouse, air handlers and vent stacks; a building over 24 m has a
louvred plant storey set back from its edges instead, where its outline leaves room. Blocks
have a cornice, or a slim coping on a curtain wall. Elsewhere, street-facing shops get
an awning over each ground-floor window. Pitched roofs have a ridge cap and, at their gable ends,
rake boards under the overhang. Soffits and fascias finish their eaves, with a gutter in white,
aluminium, bronze or black; its downspout comes down at the front corner of a long side, by the front
door where there is one, bends back to the wall and ends in a kick-out at the foot. Rake boards, ridge
caps, gutters and downspouts are near detail that Low leaves out of the far chunks. A gable end keeps only the windows that fit whole
under its slope; the rest of that row is plain wall ([gable windows](../validation/street-follow-ups-2026-12-14/gable-windows/README.md)). Sign faces are retroreflective and shine back in
their own colours at night; Montréal and Québec City stop signs read ARRÊT. Skyline silhouettes
outside the map merge into one mesh per material and light their windows at night. Behind
Kitsilano, a paler second range stands behind the North Shore mountains. The lit streets of the
North Shore climb their lower slopes after dark, and the high ground catches the low sun.

Road layers share a stable ground depth. Wet reflections no longer sample their own render
target, and reflection and main passes share the same shadow maps and scenery detail within
each frame. These changes address road flicker, inconsistent shadows and wet-rendering errors.

Street-name and speed-limit signs use correctly proportioned printed rectangles, bolder street
lettering, padded atlas cells and up to 8× anisotropic filtering. Text reads correctly from
both sides. The signs keep their shared 2048² atlas and batched meshes. Driving instruments,
the drive coach, incident panel and windshield trim are opaque, and persistent HUD panels
avoid backdrop blur, so green scenery cannot bleed through the opaque surfaces.

HUD text and statistics refresh at most 10 times per second and skip unchanged DOM writes.
The decision card rebuilds only when a decision or autopilot state changes. These changes
reduce DOM work while physics and pilot decisions keep their existing cadence.

| Preset | Rendering |
|---|---|
| Low | Direct rendering at 1× pixel ratio, three 1024² shadow cascades, half the rain and snow, no post-processing or wet reflections, [cheaper shapes in the distance](../render-performance.md#a-lighter-distance-on-low-2026-12-19) |
| High | 1× pixel ratio, 4× MSAA, three 2048² shadow cascades, bloom, SMAA and quarter-size wet reflections |
| Ultra | Up to 2× pixel ratio, 4× MSAA, three 2048² shadow cascades, more rain and snow, ambient occlusion from a half-size depth prepass and half-size wet reflections |

High is the default on a computer and Low on a phone or tablet. The browser remembers the setting
you pick. URL options also work, for example
[Victoria in rain at night](http://localhost:8322/?map=victoria&weather=rain&time=night&quality=high).
Time accepts presets or a clock value such as `?time=17:45`.

To see whether a device meets its frame-rate goal, open
[the device check](../render-performance.md#device-check) (`?check=1`) and tap **Start**.
For a performance report on a drive of your own, add `?stats=1` and open **Settings → Graphics → Drive timing**.
Expand [Startup](../validation/startup-2026-12-13/README.md) to compare loading the streets,
building the scene and submitting the first frame. Save the report before leaving the page.

Measured GPU work fell in the recorded rendering comparisons, but the high preset also uses
fewer pixels and effects than the earlier version. Those measurements do not establish a
frame-rate guarantee or an equal-quality speedup. See [rendering measurements, tradeoffs and
profiling instructions](../render-performance.md).

### Street trees

`static/js/render/tree-shapes.js` holds one entry per species in `SPECIES`: maple, elm, ash, cherry, birch, spruce
and pine. Each has its own silhouette (clumps of leaves on limbs), leaf picture, bark and share of turned leaves.
`speciesOf` picks one by a hash of the tree's key, so a tree is the same on every load. The simulation reads only the
mapped position and trunk, and nothing here changes them.

- **Leaves** are cards in tiers, lit by where they hang in the crown and brighter with the sun behind them. The pictures come from
  `paint/tree-atlas.js`, painted in the startup worker. The wind sways them in the vertex shader, and the shadow with them.
- **Distance.** A tree has three levels, with switches at 46–52 m and 180–200 m. Before a switch the vertex shader
  shrinks the cards the next level leaves out and grows the ones it keeps to their next size, so nothing pops.
  `scripts/test_winter_scenery.mjs` checks that each level ends as the next one begins.
- **Winter.** `treeLevels(…, winter)` (`tree-geometry.js`) gives the same tree with bare twigs and snow along them. Conifers keep their needles
  under snow. Without multi-draw, each species has one shape instead of two, a 180 m chunk changes level together, and far
  broadleaf trees share one shape.

### Winter

Snow weather changes shapes as well as colours:

- **`snowable(material, surface)`** (`weather.js`) whitens what faces up, over the surface's own tint. A material's
  `SNOW_CLING` says how much clings to its sides, as the tufts among a clipped hedge's leaves do.
- **An object's `userData.onWeather(name)`** runs before the materials change. The trees swap leaves for bare twigs there and the
  roofs grow their snow (`roof-snow.js`: lips along the eaves and rakes, slabs on porch roofs and chimneys). Each season's
  shapes are made the first time it comes (the roofs' snow in slices once the drive is open), then kept. `userData.snowOnly` and `userData.noSnow` only show and hide.
- **Yard pieces carry both seasons in one shape.** The `soft` attribute says which vertices are summer's flowers (`SUMMER`),
  a cap of snow (`SNOW`) or a dry stem that shows above it (`STEMS`); 0 to 1 is how far the snow presses a plant down.

A change of weather must look like a fresh load in that weather, both ways: `scripts/test_winter_scenery.mjs`
compares the two, with and without multi-draw. The banks at the curb stay after a drive's snow stops, because the
simulation keeps them.

## Parks, water, street furniture and the street's wear

The parks layer beside each map pack (`map.parks`) is drawn in 3D (`static/js/render/parks.js`),
not only on the minimap. Parks and mapped grass are mown lawns over the base grass: mowing stripes
4.5 m wide run along each park's long side, lighter seen along the lay of the grass and darker
against it, so they swap as the camera goes round; a rougher, unmown fringe runs inside each park's
edge. Gardens are planted beds of mulch, foliage and flowers, coloured in the shader with no picture. Parks over 5,000 m² have gravel
footpaths along the diagonals of their bounding rectangle, kept inside the park and clear of trees,
buildings and water, with the grass trodden pale either side, benches facing the path, litter bins
and lanterns that glow after dark. Ponds, lakes and rivers are water inside a band of wet shore;
a river the download cut off at its edges, which comes as its two unclosed banks, is joined into
one outline the short way across (`joinBanks` in `water.js`), so Saskatoon's South Saskatchewan
runs through the map, and the filler city outside the map keeps out of it. All open water, the sea
around Vancouver included, shares one material (`waterMaterial`): two copies of a ripple normal map
scroll across each other in world space and fade with distance, rain roughens it, and it is lighter
over the shallows near a shore (English Bay's beaches among them). Larger parks have a playground (swings and a slide on wood chips) and picnic tables where there is room clear of trees,
paths, buildings and water (`parkGrounds`). Ponds have patches of reeds and cattails along their banks
(`reedBeds`) and ducks paddling on them, and by day gulls wheel over the coastal cities (`birds.js`).
Everything here is render-only.

### Lawns and sidewalks

The base ground, traffic islands and park lawns share one grass (`static/js/render/lawn.js`), worked out
from the place on the map rather than from a tiled picture. Fresh, deep, blue-green and yellowed grass come
and go in patches at several scales, and a dry patch browns blade by blade. Each house's lot is kept its own
way, so neighbouring lawns differ in care, seed and mowing. The grass is a deeper green along curbs, walls and
hedges, thin under the eaves, and worn to soil in stretches beside the sidewalk and along a parking lot's paving. Near the car the blades tilt
the light, so a low sun picks them out; the tilt fades out by 40 m, so the far lawn stays calm. Rain darkens
the bare soil and gives it a little shine. Snow, fog and the night lights work as before. The mulch ring under
a street tree has a clear edge, so the lawn around it shows through instead of a ring of the old flat grass.

A small field, baked once per map, tells the shader how far each point is from the nearest curb, the nearest
sidewalk, driveway, lot entrance or parking lot, and the nearest building or hedge, and which lot it is in. It covers the map
and follows the streets out to 150 m past its edge, then fades to plain lawn over its last 30 m, so no line shows
where it stops. It targets 490,000 texels plus a one-texel border, one every 2.1 to 2.7 m on the 12 maps, and takes about 2.5 MiB with
its mip chain. While the streets are built, the page turns the map's curbs, walks, walls and lots into plain
shapes in typed arrays (`lawnPlanSteps`), and a worker draws them into the field
(`lawnFieldLater`, `render/lawn-worker.js` running `map/lawn-field.js`) while the rest of the
street is built. The street does not wait for it: the lawns show plain grass until it comes, and a field that
comes once the street is on screen fades in over a second (`lawnShow`). With no worker, or one that fails before
the street is on screen, the page bakes the field itself in 4 ms slices while the street is built, so the first frame
has it as before. A worker that fails later, or has sent nothing 5 s after the street is on screen
(`LAWN_WORKER_WAIT_MS`), is replaced by the same bake between frames. The blades are one 512-pixel tile 2.3 m
across (1.3 MiB). Low reads three textures for each pixel of lawn, as before: the field, the noise and the blades. High and Ultra add a second blade sample, turned and
scaled so that no repeat shows, a larger noise and the blades' tilt.

The fourth channel holds a shade for each [mapped parcel](../maps.md#vancouver-parcel-outlines).
Outside those outlines, grass takes the shade of the nearest building within reach. A building
whose centre falls in exactly one parcel uses that parcel's shade, so a lawn can continue to the
sidewalk. Elsewhere buildings keep their individual shades. These choices leave all three distance
channels and the texture size unchanged.

Sidewalk slabs differ a shade in tint as well as tone. Soil washes onto their edges in stretches, the middle
where people walk is a little cleaner, and some slabs have a hairline crack. The joints, curb ramps, tactile
plates and painted crossings are as they were. The sidewalk reads no extra texture: its one sample of the
noise now carries three fields.

Where a lowered curb has no grass behind it, the walk itself dips to the road (`walkLetdown` in `roads.js`): a
panel scored along the curb, two fifths of the walk deep (`LETDOWN_DEEP`), between two smooth flares, with a joint round
it. Lot entrances and mapped driveways both have one, unless a corner is too near for its flares. The dip is
only in its shading and its joints, as the ground is flat. It is part of the sidewalk's mesh, so it adds no draw. [Before and after](../validation/natural-lawns-2026-12-21/README.md).

**Agent rules.**

- The lawns are render-only. The field comes from map geometry and hashes of building indices, never from a
  simulation random stream, and it changes colour and light only: nothing grows, so nothing can hide a road
  user, a signal or a sign.
- Make a lawn with `naturalLawn(material)`. It adds the snow itself, and the material keeps no `map`.
- Keep Low at three texture reads a pixel of lawn: put new detail inside `#ifdef LAWN_DETAIL`.
- Each channel of the field holds one kind of edge, so filtering rebuilds distances exactly along straight
  edges. A sidewalk narrower than two texels reads up to about 0.4 m long beside it (`scripts/test_lawn.mjs`
  measures it), so keep effects at a walk's edge soft and broken into stretches.
- The bake (`map/lawn-field.js`) imports nothing and takes only typed arrays, so the worker loads no Three.js,
  no map and no document (`scripts/import_graph.mjs` holds `render/lawn-worker.js` to that). Give a new kind of
  edge to the plan in `lawnPlanSteps` as shapes, not as map objects.
- `buildRoads` and `roadSteps` bake and show the field themselves; the page passes `lawnLater` and hands the plan
  to `lawnFieldLater`. `window.__jev.advance` calls its `finish()`, which bakes on the page if the worker has not
  answered and ends any fade, so headless pictures and checks always see the whole field.
- Whatever crosses the grass between the curb and the sidewalk is walk in the field: `roadSteps` hands the
  yards' lot `entrances` to `lawnPlanSteps` with the crossings and driveways. Pass any new kind of apron the
  same way, or the worn edge stops at it.
- A lot's paving is walk in the field too (`paving` beside its street's `entrances`), from `PAVED_FROM_M` (5 m)
  behind the sidewalk. Nearer than about two texels, the walk's edge and the lot's run together in the field and
  the grass between them turns to soil from side to side.
- Past 150 m beyond the map's extent the field has faded out, and the lawn there is plain grass in drifts.
- The lot value is filtered, so derive a lot's looks from it with smooth functions (no `fract` of it), or the
  line between two lots shows bands of other lawns.

### Yards and parking lots

Between the sidewalk and the buildings, `static/js/render/yards.js` draws planted beds, clipped
hedges, fences, low walls, gravel and paved yards, vegetable beds, planted strips along the curb and
parking lots. `yard-plan.js` decides what goes where, `yard-kit.js` makes the shapes and
`yard-styles.js` says what suits each city. For example, Halifax has coloured pickets, Calgary has
gravel and boulders, and Montréal has iron rails and red and white flowers. A map a player built gets
a plain mix. Compare [each neighbourhood before and after](../validation/livelier-streets-2026-12-19/README.md).

**Surveyed or made up.** Building outlines, streets, sidewalks, driveways and parks come from the
map pack. The renderer chooses what grows or stands between them. In Kitsilano and Mount Pleasant,
[parcel outlines](../maps.md#vancouver-parcel-outlines) divide the lawns. `lot-lines.js` checks
whether a house fits one parcel facing this street. It projects the four corners along and across
the street, checks that they agree with the house and its neighbours, and interpolates between
them so a fence follows even a slightly angled boundary. The soil, planting and fence all start
at the property, leaving any strip between the sidewalk and the lot open. One side fence reaches
the deeper of two adjoining yards. A gap seen from a cross street can reach behind those
houses. Before planting a bed in the gap, the planner checks the whole stone rim against
the matched boundaries. It leaves 40 cm on either side for a cedar hedge and another
20 cm for grass, even when the hedge arrives after the first frame.
In every neighbourhood, a bed more than six
metres behind the sidewalk can also be in the path of a fence or a patio. The planner
reserves each of these beds on the ground grid as soon as its shrubs are in place.
[Compare both streets](../validation/lot-lines-2026-12-27/README.md).
A garage can limit the space for a bed or swing without moving the back fence forward.
On bends, at disputed boundaries or without parcel data, the lines still run roughly
halfway between houses. All fences keep the same clearance
and visibility checks. The gate leaves the porch path open to the sidewalk.

A parking lot needs open ground beside a shop or a larger building. It gets
an entrance that opens onto the sidewalk, painted stalls, wheel stops, a hedge or a rail and some parked cars, on worn asphalt with sealed cracks like the older streets'.
Where the map has no driveway at that entrance, the curb drops to a letdown with an apron across the
grass, as at a driveway (`roads.js` takes the plan's `entrances`). With no grass there, the
[walk dips](#lawns-and-sidewalks) instead.

The entrance is at one end of the lot. If a car in a curb parking space would stand across it, it moves along the lot
to the nearest place the fewest spaces reach (`baysOver`). The spaces come from the map (`curbBays`), not from one drive's cars, so a lot is
the same in every drive. Most curbs with parking have a space at every step, so an entrance there can often do no better than one
car. On the inside of a bend the lot's front stays straight, and its entrance runs on to the curved sidewalk (`toWalk`).
[Before and after](../validation/lot-entrances-2026-12-30/README.md).

**Beds.** Most street trees stand in plain grass (`VERGE_SHARE` in `yard-plan.js`: two in five of the beds a city's style asks for
are laid). A house has a group or two of shrubs and flowers at its foundation, in a few colours, with lawn between them.

**Side and back yards.** Beside and behind each house, the lot lines get a board fence, chain-link
or a cedar hedge, with a gate or a lower fence a little behind the front of the house. The back of
the lot gets a fence, the side of the house a pair of bins, and the yard a shed, a patio with a
table, vegetable beds or a swing set and a climber. Each city mixes these its own way
(`backs` in `yard-styles.js`): Kitsilano and Québec City have cedar hedges, the prairies chain-link
and sheds, Toronto and Calgary board fences. A back fence is 1.5 to 1.8 m and a shed 2.25 m. Compare
[them and the curb cuts before and after](../validation/back-yards-2026-12-21/README.md).

**Agent rules**

- The simulation never sees any of this. It is drawn from the map pack and the buildings' outlines,
  and placed by hashes of the positions, so a street is the same on every load and no simulation
  stream is touched.
- Nothing stands on a road, sidewalk, crossing, curb ramp, driveway, garden walk, building, trunk or
  post, over water, or on a bridge or within 14 m of its ends. Only tubs and benches stand on the paving before a shop.
  `apronSites` has a driveway from the back of the sidewalk only. Where it crosses the grass at the curb is in `streetOpenings`.
- Nothing is over 1 m tall, except in the side and back yards (`BACK_KINDS`, at most `BACK_TOP_M`, 2.3 m). Plants
  between the curb and the sidewalk stay under 0.45 m and stand in a painted bed, which is not laid where most of
  them would not fit. Near corners, crossings, driveways and signs, a fence gives way to something under 0.52 m.
- Anything over 1 m keeps behind the front line of every street it is beside, 0.6 m behind the fronts of the
  houses (`frontLines`), so a corner lot's side yard is a front yard. A gap between two houses takes the deeper
  of their fronts, open ground the street's usual setback, and each metre of street the deepest line within 2 m.
  Past the end of a dead end the line runs on round it, as deep as that side's setback (`frontEnds`), and a
  street under 8 m, too short to measure, takes the least setback (6 m). Where a tall fence may not stand, a low
  one takes its place (`LOW_BACK`).
- From a driver's eye (1.2 m) nothing may cover the chest of a child (0.7 m) on a sidewalk the simulation treats
  as visible. The planner looks along a sample of those lines and keeps tall pieces and lot cars off them. A new kind of
  piece over 0.52 m must go through the same test (`fit` and `line`).
- The cars in a lot are scenery. They are parked inside it, clear of its entrance and its edges, and
  never move.
- Nothing is drawn without the paving or the bed it stands on. After changing a distance, run
  `scripts/test_yards.mjs`: it looks from points along the road, in three sizes of window, on Low and High.
- `scripts/test_yard_plan.mjs` and `scripts/test_yard_plan_east.mjs` measure all of this again without the
  planner's own grid, on the 12 bundled maps between them: the front lines from the buildings' outlines, the
  heights, the sight lines, where each lot's curb cut is, that no grass shows between an entrance and the sidewalk,
  and how many entrances two parked cars could block. Run both after changing sidewalks, driveways, signs,
  furniture, buildings, bridges or water.
- The side and back yards are planned after the street is ready (`laterSteps`). Their shapes are in the batch
  from the start, so every kind they use must be in `LATER_KINDS`. The yard plan checks hold every map to that,
  and `scripts/test_yards.mjs` checks that their ground is drawn and that lot entrances lower only the curb.
- They are drawn in 4 ms slices between frames, so no step of theirs may be long: a loop over thousands of
  pieces or quads yields every few hundred or few thousand (`SWEEP_STEP`, `GROUND_STEP`). With multi-draw,
  `groundSteps` uses `BatchBuilder.buildSteps()` to pause between preparing hundreds of tiles, copying the
  geometry and computing the bounds. Only the finished batch joins the scene. Packing the front yards
  releases the original pieces. Only the path without multi-draw keeps ground sheets to rebuild squares
  the back yards share. Nothing may keep the planner once both parts are drawn.
  `scripts/test_back_yard_slices.mjs` checks those lifetimes after forced collections and fails a step
  over 8 ms in Node on Kitsilano and Ottawa, with and without multi-draw.
- The materials edit Three's shader text and the weather and reflection patches through `shaderEdits`, which
  warns when the text has changed. `scripts/test_yards.mjs` fails on that warning.

**Cost.** With `WEBGL_multi_draw`, a map's yards start with two batches, one for the ground and one for
everything on it, plus a draw for the nearest shadow map. Pieces get plainer at 25 and 72 m and stop at 200 m.
On Low they stop at 80 m, the painted ground at 110 m and the cars in lots at 85 m
([the table](../render-performance.md#a-lighter-distance-on-low-2026-12-19)); nearer the car every setting draws
the same. These distances are for a window 900 px high and shrink in a smaller one. Ground is drawn in squares of 60 m, measured from their nearest edge
where everything else is measured from its middle, so nothing stands on bare lawn. The second batch holds only the pieces that near the car, in places
they give back behind it, so a map's 40,000 to 90,000 pieces take less than 1 MiB and a change of setting
only moves the edge. The distant city is now batched too, which saves more draws than
the yards add. Without the extension, squares of 60 m are merged as the car comes near and dropped
behind it, and the lots have no cars. The yards are planned in a worker while the street loads, in slices on the page
without one ([the yard worker](../render-performance.md#from-the-click-to-the-first-picture-2026-12-21)), and the
pictures their shapes share (`atlasSteps`, in `paint/yard-atlas.js`) are painted in a worker while the map pack downloads
([pictures painted ahead](../render-performance.md#pictures-painted-ahead-2026-12-21)). The side and back yards
follow in 4 ms slices once the first frame is shown, with their ground as one more batch (two more squares'
worth without multi-draw), so the street is ready no later than it was before them.

### Harbour edges

The coast layer (`map.coast`, `jev/osm/coast.py`) adds the sea outside Vancouver and dresses the
waterfront where a street runs along a harbour (`static/js/render/harbour.js`). The sea is the water
to the right of OSM's coastline, clipped 1.5 km past the map, so Halifax looks across the harbour to
Dartmouth's shore and Victoria's Inner Harbour lies under the Johnson Street Bridge. A `quay` is
coastline within 120 m of a pack street and 150 m of a pier, quay or breakwater, at least 3 m from
the asphalt and out of buildings. It gets a granite coping 0.28 m above the water, a timber
boardwalk behind it as wide as the ground allows (up to 6 m, clear of the footway and buildings), an
iron railing that opens every 30 m at a berth with a bollard, and lamp standards every 24 m that glow
after dark. Mapped piers become timber decks with bollards along the edges that face open water.
Small sailboats, work boats and the occasional two-masted schooner lie alongside berths where the
water beside them is open. Beyond the surveyed map, where the filler city would lay lawn between
a street a quay lines and the harbour, the waterfront is a paved apron of granite setts with a stone
edge to the water: land within 150 m of a quay or wharf, where the distances to that street and to the
shore add up to at most 160 m, and 5 m clear of every street's asphalt. Inside the map the parks,
buildings and ground stay as mapped. All of this is stylised, placed from hashes of the positions and the
same in every harbour town. A park or beach shore with no harbour works, coastline under a bridge
and a causeway's kerb are left as they were. Vancouver keeps its hand-drawn English Bay. The filler
city keeps off the sea, the quays, their aprons and the wharves. The harbour costs at most four draws (water,
decks, iron and boats, lanterns) and one shadow caster. Like parks, it is render-only. The layer
is outside the map's fingerprint (`simulatedPack` in `brain/recording.js`), so recordings,
benchmarks and replays are unchanged.

Street furniture (`furniture.js`) stands in the boulevard, or at the curb edge of the sidewalk on
streets without one, off the walking line and clear of the trees, posts, porches, driveways and
crosswalks the simulation knows about: fire hydrants near most corners; wooden utility poles every
40 m or so along one side of the side streets, some with a transformer, carrying three power
conductors and a telephone cable that sag between them (one set of lines for the map); and on the
arterials mailboxes, litter bins, bike racks, planters, newspaper boxes and, along parking lanes,
pay stations. Each signalled junction has its steel controller cabinet at a corner, about one
residential block in ten a little free library, and small parties of crows sit on some of the wires.

One spacing rule (`fixture-spacing.js`) keeps the roadside fixtures apart. Street lamps, wire poles
and park lanterns each claim 2.5 m of curb on either side, so two of them stand at least 5 m apart.
The street lamps come from `map/scenery.js`. The simulation reads them as obstacles and for the
high-beam check, so they never move. A wire pole or lantern whose claim overlaps another shifts along
the curb by up to 6 m, or is left out. A manhole lid keeps clear of lane lines, gutters and other
carriageways' raised curbs. On divided roads, it tries the other lanes before it is left out. The
[fixture-spacing notes](../validation/street-follow-ups-2026-12-13/fixture-spacing/README.md) count
the changes on every map.
Bridges and overpasses from the bridges layer (`bridges.js`) get concrete parapets
with steel railings along the outer edges of their sidewalks (left out where a road passes under the
deck, since the world is flat) and expansion joints across both ends of the deck: worn steel plates with a rubber seal between, too dull to mirror the sky.

### Road surface and markings

`road-surface.js` holds the asphalt, curb and sidewalk materials. The geometry gives each point its place in the
street (`ROAD_ATTRIBUTES`: lanes, distance to the curbs, age, metres along the street, where the traffic stops,
and the street's own seed), and the shader works the rest out from that: polished wheel paths, seams between
passes of the paver, sealed and open cracks, patches and service trenches with tarred edges, oil and rubber
where cars wait, grit along the gutters, and the 0.3 m concrete pan with its joints. Every street draws its own,
so nothing repeats, and none of it needs geometry or a texture of its own. Main streets are newer (`streetAge`),
and `CITY_ROADS` says how each city wears: more cracks and patches in Montréal and Winnipeg, sand along the
curbs on the Prairies, whole and damp streets on the coast. In rain, water stands along the curbs and in the
ruts; in snow, traffic wears ragged tracks down to wet asphalt with slush beside them, the plough scrapes thin
streaks between them, and snow banks up in the gutters (a surface sets `SNOW_TRACK`, which `snowable` in
`weather.js` applies to its drifts, and `PUDDLE_BIAS`, which `wetReflective` in `reflection.js` adds to its
puddles). On High and Ultra the near road shows sharper reflections in patches of standing water
along the wheel paths and clumps of slush along the edges of the tracks. Both details fade from
12 to 32 m. Sidewalks are poured in slabs about as wide as they are long, two or three abreast on a broad walk,
each a shade of its own; some are cracked, poured again or filled with asphalt. They hold puddles in rain and
show a trodden line down the middle in snow.

`road-marks.js` paints the markings. A marking's quad is a little larger than its paint and carries `aMark`, the
metres from the marking's middle, so the shader draws the edge: gritty and chipped up close, and far off the share
of each pixel it covers, which keeps thin lines steady. Lane lines are repainted at different times (`paintAge`),
some beside the ghost of the old line; stop lines and crossings stay fresh except in the wheel paths. At signals
with two lanes or more, arrows say where each lane goes (`laneTurns` in `roads.js`), as the traffic and the router
drive it. Bus lanes, contraflow lanes, scrambles and pedestrian crossovers use the same paint.

Signal and mid-block
crossings have tactile plates and flush curb ramps at both ends. In snow a band
of exposed asphalt follows each crossing from one gutter to the other. It draws
above junction fills and coloured asphalt, below the paint. The shader adds
snow after the cracks and surface wear so they show through only where the
snow is thin. Where two bands meet, the darker one shows through. The tactile plates keep less snow than the paint around them.
The driven car leaves narrow tracks through the snow. On a straight the tyres
follow the same pair of lines. The front tracks separate on a turn or slide
according to the motion of the two axles. A replay seek clears the trail.
Driveway letdowns follow the same curb profile. Rails have polished heads over rusty
sides on stone ballast and weathered ties.

**Agent rules.**

- Nothing here is anything the simulation looks at. Keep stains and patches paler and flatter than potholes,
  puddles and black ice, which have their own meshes, the size the simulation gives them.
- Draw anything thinner than a pixel with `band`, which returns the share of the pixel it covers.
- Low leaves out the open cracks, trenches, oil spots, broken slabs and paint grit (`setRoadDetail`), so its
  road costs what it did before them: put new detail inside `#ifdef ROAD_DETAIL`.
- Round `vRoad.w` before hashing it (`roadKey`): a hash of an interpolated number is noise.
- An arrow must agree with the rules: `laneTurns` leaves out approaches with any turn restriction, junctions
  that go on past a short link and bus lanes. `scripts/test_road_looks.mjs` checks them.
- A map new to `jev/maps.py` needs a line in `CITY_ROADS`.

### Entrances, roofs and leaves

[Street entrances](../validation/graphics-2026-12-12/README.md#doors-windows-and-planting)
fit the window bays of the mapped buildings. Montréal has paired doors where
the eaves leave room and a wide walk reaches the sidewalk. Winnipeg has
projecting sills and stone reveals around brick windows. Porch paths avoid
hedges, other houses, driveways and solid street scenery. The clipped hedges
taper towards the top. Street trees lean slightly above the mapped root and
stand in rings of bark mulch. These details are generated for the view.

Buildings gained balconies on the street walls of most apartment blocks (steel railings, or frosted
glass on curtain walls) in columns over the facade's bays, a fascia sign above each shop awning
that lights up after dark, a lit lobby entrance under a canopy on blocks without shops, porch lamps
beside house doors (on at about two houses in three), chimney caps and flue pots, an old TV
antenna on about one house ridge in eight, solar panels on sunny gable slopes and red
aircraft-warning lamps that flash at night on roofs of 45 m and more. North-facing roof slopes
grow moss. Facades weather: dirt streaks below the sills, splash-back along the foot of the wall,
and in rain the wall a shade darker and glossier. Lit windows vary between warm incandescent,
halogen and cool LED light. After 23:00 rooms go dark one by one until about one in five is lit in
the small hours, coming back on from 05:00, and shop windows dim to a night light from 21:00 to
07:00 (`lateness` in `atmosphere.js`). Some lower flat roofs have skylights, some lit after dark; some
mid-rise roofs fly a maple leaf flag (`flags.js`); and while it snows, smoke rises from the chimneys of
houses with a fire lit (`chimney-smoke.js`). Bulk carriers wait at anchor in English Bay beyond the
Vancouver maps, with their deck lights on after dark (`anchoredShips` in `surroundings.js`). The trees past the map stand on trunks
made of the crown's own triangles (`rootedCrown`), and out there each lit room has a lamp, a brightness and sometimes a blind of its own. About a fifth of the broadleaf trees have begun to turn for autumn and
drop leaves beneath them. Leaves glow when the sun is behind them, and rain soaks the trunks dark.

`scripts/render_looks.py` takes `--map`, `--at X,Y,HEADING` (to frame a park, a bridge or a river)
and `--jpeg QUALITY` for compact documentation shots, and counts a shader that fails to compile as
an error.

## Camera options

The camera control steps through seven views (chase, driver, hood, 360°, top, far, cinematic); `view.toggleCamera(-1)` steps back. Two more views are reached by name: `view.setCamera("rear")` looks back from the top of the rear window, and `view.setCamera("wheel")` sits low beside the front wheel on the driver's side. `scripts/render_looks.py --camera rear` shoots them.

Rules every view follows (`static/js/render/camera-lens.js`):

- **Portrait windows.** Most cameras widen the vertical lens until the view across reaches 50 degrees or the lens reaches 85 degrees. The hood camera is close to the crossing. It widens gradually from a square view to 70 degrees across at 3:4 and narrower, capped at 115 degrees vertically. This keeps both sides of the street between the pillars on a 390 × 844 phone. Landscape windows and the lens chosen in photo mode stay unchanged.
- **Clip planes.** The overhead view's near plane is 20 m and the far view's 1 m; the others keep 0.3 m. From 130 m up this makes the depth buffer over 60 times finer at the road. Beside a tower the overhead camera climbs to 25 m above its roof, and while it is still climbing the near plane moves in so the roof is not cut open.
- **A car with no finite pose** keeps the last good view, and a car placed somewhere else (a replay seek, a restart) is cut to instead of flown to.

`?quality=` starts the page in a graphics preset (`low`, `high`, `ultra`), whatever the capitals: `?quality=Ultra` works too.

**Settings → Graphics → Lower the resolution when frames run slow** draws the street with fewer pixels while a device misses its frame rate. It is on unless you turn it off, and `?adaptive=0` turns it off for one link ([how it decides](../render-performance.md#resolution-that-follows-the-device)).

Options, set on the view (`window.__jev.view` in the console):

| Option | What it does |
|---|---|
| `view.chaseDistance = 1.4` | The chase camera sits further back and higher (0.6 to 1.8; 1 is usual). |
| `view.topHeadingUp = true` | The overhead view turns with the car instead of keeping north up. |
| `view.orbit.lookFrom("front-quarter")` | The 360° view looks from a named place: `rear`, `front`, `left`, `right`, `front-quarter`, `rear-quarter`, `above`. |
| `view.orbit.nudge(0.1, 0)` | Turns the 360° view by angles in radians, for keys or a stick. |
| `view.orbit.state()`, `view.orbit.restore(state)` | Save a 360° framing and put it back. |
| `view.orbit.setTurntable(false)` | Stops the slow turn round a standing car. |
| `view.cinematic.setShots(["aerial", "hero"])` | Keeps the cinematic director to chosen shots; `setShots()` restores all of them. |
| `view.cinematic.setPace(2)` | Holds each cinematic shot twice as long (0.25 to 4). |
| `view.nextShot()` | Cuts the cinematic view to its next shot now. |
| `view.setDetailScale(2)` | Keeps scenery detailed out to twice its usual distance (0.25 to 4). |
| `view.setViewport(1280, 720)` | Draws at a fixed size; `setViewport()` follows the window again. |

With camera motion reduced, the cinematic shots still cut but none moves on its own: the helicopter holds its place, the profile shot holds the middle of its dolly, and the camera steps with the car.

`view.cameraState()` returns the camera as plain data in sim coordinates (position, look point, heading, pitch, lens, view across and clip planes). `view.worldToScreen(x, y, z)`, `view.screenToGround(px, py)` and `view.groundFootprint(reach)` convert between the screen and the ground (`static/js/render/screen-space.js`). `view.report()` gathers the camera, the preset, the light, the shadows, the scenery detail, the scene's census and memory and the [scene inspection](../render-performance.md#scene-inspection) in one record.

## Viewer check

[`/viewer-check`](http://localhost:8322/viewer-check) (`viewer-check.html` in the
[browser demo](../browser-demo.md)) runs the [motion clip worksheet](../validation/graphics-2026-12-12/recognition/README.md)
in the browser, so a new viewer needs no downloads or written sheet. The viewer confirms their
device, browser and screen, which the page fills in from the browser. They watch clips A to H in
order, once each at normal speed with no controls. After each clip they say who moved or waited,
where the risk was and any light change with its time, and can mark each answer unclear. Next they
match the two clips of each moment. Opening replays locks those answers and matches, even on reload.
They can then play each pair again with controls. For each pair they
say which version, if either, made the event easier to recognise and the first visual detail that helped.

- **Nothing leaves the browser.** Progress is saved in `localStorage` when the browser allows it,
  and the page still works without it. After submitting, the viewer downloads
  `viewer-check-<time>.json` or copies the same JSON. The page requests only its own files.
- **The key stays hidden until the answers are in.** The page fetches `key.json` and loads
  `static/js/ui/viewer-check-score.js` only after submission locks the preferences and notes. The viewer can then
  show the recorded events and how many pairs they matched.
- **The clips stay in one place.** The local server serves the eight clips and the key from the
  documentation folder at `assets/viewer-check/` (`VIEWER_CHECK_FILES` in `jev/config.py`). The demo
  build copies the same files there, about 5.3 MB. The page holds each clip in memory before it
  plays, so the single viewing never stops to download. If playback fails, the page prepares
  a fresh copy for one retry. A browser refusing to start the video leaves the retry available.
  Hiding the tab during a clip interrupts the viewing. An incomplete play counts as
  an interruption even across a reload. A blocked tap keeps the downloaded copy
  ready to play. Continuing without a retry or failing twice records the playback
  error. A successful play stays locked. With storage available, an older tab checks
  for the latest answers before playing or saving.
- **The file** has `format: "jev-viewer-check/1"`, a random response ID, the start, submit and export
  times, the answers in clip order with any fields marked unclear, the four pairs with the preferred
  clip (or `neither` or `unclear`), the notes, and the environment. The environment keeps what the
  viewer typed beside what the browser reported (`detected`: viewport, pixel ratio, reduced motion,
  H.264 support). `static/js/ui/viewer-check-data.js` builds and validates it.
- **Phones and keyboards.** The page fits a 390 × 844 portrait screen, plays clips inline, moves focus
  to each step's heading and labels every field. It plays a clip only when the viewer presses
  Play. With reduced motion it says so, and it never scrolls smoothly.

Send new viewers the page alone. Keep the comparison video, the key and other viewers'
answers out of sight until submission. Keep the original exports for review. The scores
omit the viewer's wording about road users and risk. The second command also saves the
scores and a worksheet for the person reviewing ambiguous light timings.

```sh
node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json
node --experimental-default-type=module scripts/viewer_check_tally.mjs answers/*.json --json tally.json --review timing.md
```

The tally reports matching and preference for each recorded moment. A clip that failed to play
contributes no answers. The other clip of that moment still counts for individual observations,
but the pair drops out of matching and preference. Clips completed after an interruption count,
and the tally reports how many were restarted.
An export can be complete with no playable clips. Check the exclusions and denominators.
Invalid or incomplete files are listed and left out. A response downloaded twice counts once.
Only responses begun under the current viewing rules (`protocol: 2`) count. An earlier
version of the page allowed edits after replay. You can still finish and download older
responses. The tally lists them separately and leaves them out of the counts.

Start with **Playback and uncertain answers** (`evidence` under each recorded moment
in the JSON). A dash means there are no observations for that fraction.

- **Pairs.** “Both played” counts responses where both clips finished, out of all valid
  responses. Each match fraction counts correct matches within one playback group.
  A restart of either or both clips puts the pair in the restarted group. Otherwise,
  a missing or non-boolean interruption flag leaves the restart status unknown.
  Only a correct match contributes to the denominator for an unclear replay preference.
- **Clips.** “Played” uses all valid responses. Each remaining fraction uses completed
  plays of that version, even when the viewer mismatched the pair. A field marked
  unclear counts with or without text. “No answers” counts clips where all three fields
  were blank and none was marked unclear.

Check which moments still need an uninterrupted first viewing. For mismatches and
unclear answers, read the first-pass observations by clip letter before comparing
versions or replay preferences. Look for who moved or waited, where the risk was
and which vehicle's lights changed. A blank field leaves the observation unknown.
Matching the pair alone cannot establish that a viewer recognised the event.

The cue counts rely on keyword matches, so read the answers before drawing conclusions.
Timing needs a single explicit brake-light or brake-lamp onset in the crossing's lights answer.
The optional `--review` file lists only the crossing descriptions left for manual
review (`brake_time.to_review` in the JSON). It numbers the responses and shows the
viewer's wording, clip letter and any uncertainty or interruption. It omits
which version each letter represents to keep the review blind. Record
your judgement alongside each answer. The worksheet leaves the automatic totals
alone. Check the free text for identifying details before sharing it.
The half-second test uses the recorded frame time of 11/12 s before rounding. The tally gives
absolute errors to hundredths of a second and uses the lower of the two middle errors for an
even number of answers. `scripts/test_viewer_check.mjs` checks
the answers, export and scoring. `scripts/browser_viewer_check.py` runs the page on desktop and phone.
