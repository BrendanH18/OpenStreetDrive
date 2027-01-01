# Drive coach, HUD and controls

## Drive coach and reports

A live card scores each drive out of 100 and offers coaching as you go. Manual driving, Rules
and Jev use the same deterministic scoring model; scoring makes no model calls.

| Category | Weight | What it measures |
|---|---:|---|
| Safety | 40% | collisions, time to collision and following gaps |
| Road rules | 30% | red lights, missed stops, failed yields and speeding |
| Smoothness | 20% | harsh braking, hard cornering and high jerk |
| Control | 10% | time off-road, wrong-way driving and lane resets |

Arrival opens a report automatically. **Finish & review** ends a drive manually; **History**
shows the last 20 reports stored in this browser, and **Export JSON** saves a report with its
event timeline and scoring-model version. Starting a replacement route or changing cities
saves a non-empty drive without claiming arrival.

The report opens with one verdict and one number, then the moment that mattered most: its recorded event drawn
from above, with **Watch it again** to replay it. One blue button is what to do next: the same drive again, or the next
one after a clean arrival. Your licence follows. The events, the scores, the AI comparison and the notes
are folded away below, each with the line worth knowing beside its name.

| Part | Where | Notes |
|---|---|---|
| Verdict, number and news | `lab/report-verdict.js` | Restates `challengeFailures`, `examine` and the coaching score. It never judges a drive itself. It also says when storage is full or blocked |
| The moment | `lab/key-moment.js`, drawn by `ui/moment-picture.js` | Reads the finished report and the recorder's checkpoints (the last two minutes). Without them the report shows the challenge's own picture |
| Report layout | `ui/drive-report.js`, `ui/report-parts.js` | `fold` makes a folded part, `nextStep` the one main action |
| Your drives | `ui/drive-history.js` | The saved reports; filters, files and clearing are behind **Filters and files** |

### Your licence

Clean manual drives of the challenges fill seven skills: junctions, people, traffic, the road ahead, weather,
night and parking. Passing one road test turns the learner's plate into a novice's; every skill and both road
tests make a full licence. `lab/licence.js` counts it all from the practice and road-test records the browser
already keeps, so progress from before the licence counts and nothing new is saved. Nothing expires. A new
kind of hazard needs a line in its `HAZARD_SKILLS`, which `scripts/test_licence.mjs` checks.

A challenge's stars restate its best clean score: one for a clean arrival, two from 80 points, three from 90. A run of
clean drives counts drives in the saved reports, never days.

### Road tests

A road test you drive yourself waits, paused, on a start card until you press **Start the test** or pull away. The
examiner's directions come up once each as subtitles and, with voice guidance on, are spoken in place of the usual
turn cues. The report opens with the examiner's sheet as a stamped result slip (`ui/road-test.js`).

Grades require at least **100 m and 10 seconds**. Short sessions remain practice drives. A
collision caps the total at 59; a red light or failed yield caps it at 69. Waiting at lights,
pausing and driving slowly carry no penalty. Emergency braking can reduce smoothness even when
it is the safer choice. Scores use the full simulated world, including hazards the driver
could not see; use the seeded benchmark for controlled driver comparisons.

See [the scoring formula, thresholds and report behaviour](../drive-experience.md).

## Driving HUD

The default HUD keeps the road in view: guidance and the drive controls at the top left, the map at
the top right and the instruments at the bottom. At 1440 × 900 the visible panels cover less than a
quarter of the viewport, which the browser pages check measures (`HUD_ROAD_SHARE` in
`scripts/test_browser_pages.py`).

| Area | What it shows |
|---|---|
| Guidance (top left) | The turn, how far away it is and the street, then the turn after it, the current street and what is left of the trip. The arrow turns blue close to the turn. A challenge puts its lesson under this card |
| Drive controls (under guidance) | **You** and **Autopilot** share one switch; the driver at the wheel is filled in. Under it, choose the pilot: **Rules**, **Decision** or **LLM**. The toolbar has icons for pause, camera, sound, photo, insights, settings, **Drive Lab**, keyboard shortcuts and **More**; point at one or tab to it for its name and shortcut. **More** reveals world conditions, 360° view, focus mode, the drive library, AI eyes and telemetry. The card remembers this choice |
| Instruments (bottom) | The speed limit, the speed inside a dial from 0 to 100 km/h, and who is driving. The dial marks the limit in white and the pilot's set speed in blue; the part over the limit turns amber, then red. A warning appears above the driver, the set speed or **Braking** below. Every part keeps its size, so a new figure moves nothing. A hairline shows route progress. From the driver's seat [the car's own cluster](#in-the-drivers-seat) shows the figures |
| Rewind (beside the instruments) | Its red dot means the drive is being recorded. Its [timeline](#replay-timeline) opens above the instruments |
| Map (top right) | The heading-up street map under the city's name, which opens **Explore cities**. Its buttons appear when you point at the card or tab into it, and always on touch screens. **Full map** or **Choose destination** opens the north-up destination picker with the map key and road counts |
| Insights (under the map) | One line with incidents and score, and **Finish** during a drive. Opened, a drawer with six tabs. **Pilot** says what the pilot is doing and why, then lists its options and its numbers: latency, tokens, cost and fallbacks. The others cover **Incidents**, **Coach**, **AI eyes**, **Log** and **Trip** |

`T` and **More → Telemetry** open the drawer on the Pilot tab. Turning AI eyes on (`V`)
opens it on the AI eyes tab. The drawer and its tab are remembered for the next visit.

The HUD's regions dock by state rather than by measuring each other: one small store
(`static/js/ui/hud-layout.js`) records which regions are open and writes them on `#hud` as
`data-settings`, `data-insights`, `data-replay`, `data-touch`, `data-map`, `data-trip`,
`data-tools` and `data-seat`; `hud.js` adds `data-driver` (`you` or `autopilot`). The layout rules live in `app.css` and
`hud.css`, and the touch controls and sheets in `touch.css`. Colours, radii, shadows and stacking come from one token layer at the top of `app.css`,
which `lab.css` uses too (`scripts/test_500_hud_tokens.mjs` checks it).

### In the driver's seat

The car's own cluster shows the speed, the limit, the gear and the indicators, so in this view the instruments
panel leaves them out. It keeps the pilot, the set speed, the warnings and route progress, and stands to the right with
**Rewind**, clear of the steering wheel and the mirrors. The limit sign comes back in a school or playground zone and
for a few seconds after a change of limit. Screen readers find every figure as before. The panel stays whole where
the cluster is not enough (`clusterInCar` in `hud-layout.js`): with high contrast or forced colours, under the full
replay controls, which cover the cluster, and with resized text in the compact layout.

Beside the wheel, the centre display shows the next manoeuvre above the clock. The distance
uses the same metres, kilometres, feet or miles as the trip card. At a roundabout the number in
the arrow is the exit. After the last turn, a straight arrow points the way to the destination.
The clock fills the display again when guidance ends.

### Guidance and cues

The trip card gives turn-by-turn guidance during both manual and autopilot driving. Speed and
limit highlights use the same 5 km/h speeding grace as the drive coach. While the car slows
with the brake lamps lit, **Braking** replaces the pilot's set speed. The pilot also shows
**Pedestrian ahead** when its current observations include someone crossing its path ahead.
These cues work independently. The pilot can see someone while coasting or braking for another
reason. Manual driving gets the brake cue alone.

Choose **Rewind** to see the recorded cues. The display changes to **Replay** and
shows the selected checkpoint's speed, braking and pedestrian observation. Moving the
slider or stepping by half a second updates all three at once. An ordinary pause
hides both cues.

The **candidates** checkbox in the decision inspector (`I`) controls the offered paths
on the road. The live drive starts with the route alone. Rewind also shows the
alternatives, including dashed rejected paths and dotted flagged paths. Each view
remembers its own choice. Enabling AI eyes shows the alternatives in either view
and leaves both saved choices alone.

The reason on the **Pilot** tab comes from the decision itself: the check that ruled out most of the
faster choices (`static/js/ui/decision-why.js`). The tab displays candidate speeds in km/h and up to five probability rows,
keeping the executed candidate visible when it has a probability. Rules probabilities describe
a deterministic choice, not model confidence. Jev responses have a green label; Rules fallbacks
have an amber label and no model probabilities. Locally resolved choices may also have no
probabilities. Turning autopilot off clears the latest latency and token fields; cost and the median
remain session statistics.

The compact layout applies up to 760 px wide, up to 1100 px wide on a window at most 800 px high, and
wherever the primary input is touch.
The trip card keeps the turn cue, the distance and **Map**, **Pause** and **Menu**. Tap the challenge action
to read the full lesson. **Map** opens the destination picker, and **Menu** the drive controls,
**Finish & review** during a drive and **Insights**. It leaves the desktop **More** preference alone.
**Rewind** (under the touch controls' **More**) replaces the pedals with playback controls. On an upright
phone the limit and the speed stand between the thumbs' buttons. On its side they sit opposite the turn cue,
so the road between them stays clear.

The menu, the map, Insights, Settings, the keyboard help and the drive report are sheets on a small screen
(`static/js/ui/sheet.js`): they rise from the bottom edge, keep their header in view and close with a drag
down on it, a tap outside, their button or `Escape`. A drive by hand waits while one covers the pedals
(`holdUnderSheets` in `hud-layout.js`). On a phone's side the menu, the map and Insights take the right of
the screen and leave the road beside them. There is one at a time: the menu and the map put each other away
(only Insights lies over the menu it opens from).
On a landscape window taller than 500 px without touch the full map opens below the instruments, and on a desktop above them, so
**Rewind** and **Finish** stay in reach. Controls that Settings, the full map or Insights lies over can't take the
focus until it closes (`static/js/ui/covered.js`).
Compact notices fade in place. On phones up to 540 × 720 the standard notice sits just below the trip card.
Choose **Top of the screen** or **Above the instruments** to keep one placement
as the phone turns.

Touch controls appear on coarse-pointer screens or with `?touch=1`; `?touch=0` hides them.
Photo mode hides both HUD and pedals. HUD animations respect reduced motion.

The minimap draws at the screen's pixel ratio. While it has focus, `+` and `−` (or the mouse
wheel) step its heading-up view between about 90, 175 and 350 metres across; a scale bar shows
the distance and the choice is remembered. Some mapped roads continue past the area where a
player can pick a destination. The map shows the active route, the car and its destination
in this darker margin. Open **Full map** to choose a new destination inside the original
rectangle. The view stays fixed while you pick, even if the car reroutes.

## Explore cities

Explore (`static/js/ui/explorer.js`) fills the window as the title screen does. One neighbourhood's map is
the screen, drawn from its own streets by `static/js/render/street-map.js`: parks, water, buildings and railways,
then the streets, bus stops and, once they fit, street names. On the left are what the place is known
for and what makes driving there hard (`neighbourhoods.js`), the ways to start, and three suggested drives.
The twelve neighbourhoods run along the bottom, west to east, each with a sketch of its own streets; the
arrow keys move along them, and the search and filters are there too. Escape, a gamepad's `B` and the browser's back
button return to where you came from. On a page that opened on the title screen, the forward button then
returns to Explore. All three drives show without scrolling in a window of 1024 × 768 or larger.

**Plan a route** (`explorer-route-plan.js`) takes a start and an end, by clicking the map or by typing a street
or a corner. The route is drawn before you commit to it, with its distance, its turns, lights and stop
signs, and how hard it is: easy, medium or hard, with the two things that weigh most
(`route-brief.js`). A trip that starts anywhere but at the car begins a new drive there, on the street already open, and keeps the route
you picked (`trip-link.js`), on a reload too unless the hour has changed. Where the same two streets meet more than once, each corner says which it is: "(north)",
"(middle)" or "(2nd from the west)". `scripts/test_explore_map.mjs` checks the maps, the notes and the difficulty.

## The first drive

A newcomer who starts from the title screen gets four hints, one at a time, each beside the control it
is about: set off and steer, slow down, hand over to the autopilot, rewind
(`static/js/ui/first-drive.js`). Doing the thing finishes its hint, before or after it is shown. **Skip** passes over
one and **Skip all** the rest. What is done is remembered in this browser, and a player with saved
drives sees none. The help (`?`, `help-view.js`) shows them again, and draws the keyboard with what each key
does now, custom keys included.

## Replay timeline

The timeline (`static/js/ui/replay-timeline.js`) draws the speed over the recorded drive, a rule under it that
is blue where the autopilot drove, and a mark for each moment worth seeing: incidents, hard braking, long
stops and changes of driver (`replay-moments.js`). Drag anywhere on it to scrub; the street follows
between checkpoints. **Previous moment** and **Next moment** start a few seconds before each, and
the line above names the one on screen. **More ways through this drive** holds the rest. A new kind of moment
goes in `momentsOf`, with a case in `scripts/test_replay_moments.mjs`.

**Make clip** opens [Replay Studio](graphics.md#replay-studio) at the playhead. Drag a blue end, a gold cut
or the playhead. For fine adjustment hold Shift, or slide a finger up from the trace while dragging.
With a timeline control focused, the arrow keys move by 0.1 seconds, Shift and an arrow by a second,
Page Up and Page Down by five seconds. Home and End move to the limits. Space plays or pauses.
Comma and full stop step back and forward on the 24 fps video grid. At half speed each step covers
1/48 second of driving. The WebP animation uses every other frame. The bracket keys jump to the
previous or next marker without the lead-in. Turning off single-character shortcuts leaves the buttons
available. Use Ctrl+Z or ⌘Z to undo an edit and add Shift to redo. Caption fields keep their usual text shortcuts.
Escape first cancels an export, leaves the finished clip or shrinks the preview, then returns to Rewind.

## Interface components

The tokens and shared parts at the top of `static/css/app.css` are one set for every screen. Use a part
before drawing a new one, and take colours, sizes, radii and timing from the tokens:
`scripts/test_hud_components.mjs` and `scripts/test_500_hud_tokens.mjs` check both.

| Part | Markup | Use |
|---|---|---|
| Button | `.button` | An ordinary action |
| | `.button.primary` | The one most important action on a screen, in the accent colour |
| | `.button.quiet` | An action beside a stronger one |
| | `.icon-button` | An icon alone: give it a name and `data-tip` |
| Segmented control | `.segmented` around `role="radio"` buttons | One of two to five choices |
| Switch | `.switch` on a checkbox, or `role="switch"` | On or off, at once |
| Slider | `.slider` on `input[type="range"]` | A value people judge by its effect |
| Field | `.field` around a label and its input | Text, numbers and lists |
| Card | `.card` | A group that needs an edge; prefer spacing |
| Sheet | `.sheet` | A surface over the drive |
| Tab strip | `.tab-strip` around `role="tab"` buttons | Views of one thing |
| List row | `.list-row` | A full-width row that opens or does something |
| Key cap | `<kbd>` | A shortcut |
| Tooltip | `data-tip` on the control | Draws `.tooltip` with the control's name and `aria-keyshortcuts`; put text in `data-tip` to say something else |

`data-drive-icon` draws an icon from `static/js/ui/drive-icons.js`; two names are the two states of one
button. Use sentence case, keep colour for meaning, and move only opacity and transform, for `--quick`.

### Menu screens

Drive Lab is one full-window dialog. `static/js/ui/lab.js` keeps the way through its screens and mirrors it in the
browser's history, so Escape, the back button and a reload agree. The screens are `lab-title.js`, `lab-library.js` and
`lab-detail.js`. `drive-card.js` draws a drive's card, and `challenge-art.js` draws its picture as SVG from the
challenge's hazard, weather and time. A new challenge needs a scene there: `scripts/test_challenge_art.mjs` names the
missing one. A new city needs a stop in `PLACES` (`static/js/lab/practice.js`), which `scripts/test_title_screen.mjs`
compares with the map catalogue. Behind the title, `title-view.js` borrows the 360° camera and gives it back on closing.

## Controls and driving feel

The simulator accepts **keyboard**, **on-screen touch controls** (`static/js/ui/touch.js`) and
**gamepads** (`static/js/ui/gamepad.js`). All three feed the same manual-driving path
(`World.stepManual`, combined once per frame in `static/js/ui/input.js`), so the physics, sensing,
scoring and autopilot are identical; any driving input takes over from autopilot, and driving
inputs are ignored while a modal dialog is open. See [Gamepad and touch](../drive-experience.md#gamepad-and-touch)
for full control tables and validation notes.

| Key or control | Action |
|---|---|
| Open the minimap and pick a point | Set a destination and start autopilot |
| `W A S D` or arrows | Drive manually and take over from autopilot |
| `Space` | Brake hard |
| `J` | Toggle autopilot |
| `1` / `2` / `3` | Select the decision model / Rules / the LLM (also available as buttons; ▾ picks the model) |
| `Q` / `E` | Toggle left / right indicators |
| `H` | Horn when sound is enabled (with sound off, a note says how to turn it on) |
| `K` | Read out speed, limit, guidance and conditions for screen readers |
| `C` or **View** | Cycle chase, driver's seat, hood, 360°, overhead, high chase and cinematic cameras |
| `O` or **Photo mode** | Freeze the world, choose the lens, light, look and border, and save the picture ([photo mode](graphics.md#photo-mode)) |
| **Rewind → Make clip** | Edit and export a silent clip of the recorded drive ([Replay Studio](graphics.md#replay-studio)) |
| **360° view** or drag the driving view | Orbit freely around the car; follows it as you drive |
| Wheel / pinch / camera + − | Zoom the 360° view |
| Shift + arrow keys (view focused) | Rotate the 360° view without steering |
| `+` / `−` (view focused) | Zoom the 360° view |
| Double-click or double-tap the view | Recentre the 360° camera |
| **Recenter** | Return the 360° camera behind the car |
| `R` / `P` | Reset to the lane / pause or resume replay |
| `I` / `V` / `T` | Toggle the decision inspector, AI Eyes, or the insights drawer |
| `M` / `X` / `L` | Toggle sound, open Explorer, or open Drive Lab |
| `?` or `/` | Toggle keyboard shortcuts |
| `Escape` | Leave photo mode, or close keyboard shortcuts, the decision inspector, Settings, Insights, the destination map or the compact menu; with none open, return from a replay to the drive. In Explore's trip planner it steps back to the neighbourhood and keeps the trip |
| **Explore cities** / **Explore drives** | Pick a city or suggested route |
| **Finish & review** / **History** | Review the current drive / saved drives |
| **Inspect JSON** | Open the decision inspector, from the Pilot tab or **Settings → Agents** |
| **Settings** or `G` | A sheet beside the trip card (`G` puts the focus in it, and back as it closes) with its pages in a list: **World**, **Garage**, **City life**, **Graphics**, **Driving**, **Controls**, **Sound**, **Voice**, **Display**, **Notices**, **Accessibility**, **Agents** and **Backup and reset**. On a phone the list comes first and a page opens over it. **Find a setting** searches every page |
| **Sound** | Toggle procedural driving audio |

**Touch controls** (`?touch=1` to show on desktop, `?touch=0` to hide): a slide-to-steer pad under
the left thumb (full lock at 90 px, centring on release), and **Brake** (reverses when stopped) and
**Go** under the right one. Over them are the ◀ / ▶ indicators, **Auto** and **More**, which holds
**View**, **Horn**, **Rewind**, **Reset** and **Hard brake**. The pad and pedals dim while the autopilot
drives and hand over on touch. `scripts/phone_layout.py` photographs every screen at phone and tablet
sizes and fails on a control under 44 px, parts of the HUD over each other or a page that scrolls
sideways; `scripts/test_touch_sheets.mjs` checks the sheets.

Wide tables become cards up to 900 px (`static/js/ui/stacked-table.js` and `.stacked` in `pages.css`): each
row's figures stand under their columns' names, and the heads that sort turn into a strip of buttons.

**Gamepad** (Browser Gamepad API, standard Xbox/PlayStation layout; browsers expose a pad after its
first button press): left stick or D-pad ←→ steers (15% stick dead zone by default, adjustable in Settings), `RT` / D-pad ↑
accelerates, `LT` / D-pad ↓ brakes and reverses when stopped (pads without analog triggers use the
left stick vertically), `A` brakes hard, `B` sounds the horn, `X` cycles camera, `Y` toggles
autopilot, `LB` / `RB` toggle indicators, `View` resets to the lane, `Menu` pauses and the right
stick turns the 360° camera. In dialogs and photo mode the pad moves focus instead (`A` selects, `B`
goes back); in Settings `LB` / `RB` turn the pages. **Settings → Controls** remaps the driving keys and
sets the gamepad steering response, the touch steering slide and vibration, and **Settings → Sound** the
alert volume and the speeding chime; see
[Gamepad and touch](../drive-experience.md#gamepad-and-touch) and
[Remapping the driving keys](../drive-experience.md#remapping-the-driving-keys).

**Settings and free-drive switches** (`static/js/ui/settings-sheet.js`)

- **World and graphics:** weather (`Dry`, `Rain`, `Fog`, `Snow`), time of day (`Dawn` through `Night`),
  graphics quality (`Low`, `High`, `Ultra`), daylight clock (`Fixed time`, `Real time`,
  `1 min / second`), traffic car density (`0`, `16`, `40`, `80`), world seed and a **Random** seed button.
  The strip of sky over **Time of day** takes any time in between, and the street follows it.
- **Your garage:** the car on show stands on a turntable: drag it, or turn it with the arrow keys, `Page Up`
  and `Page Down`, `Home` and `End`, and switch on its lamps. Choosing a car only shows it, with its
  length, power, weight and driven wheels beside the other five's; **Drive this car** puts it on the street.
  The street's own renderer draws the turntable while the page is open
  (`static/js/render/garage-stage.js`); without 3D the cars are side views. There are six vehicles (City hatch, Touring sedan, Sport coupe, Estate wagon, Trail SUV,
  Utility pickup) and six paint colours. Both apply to the car you are driving without a reload:
  paint at once; a vehicle once the car stands still, in a free drive (a challenge or a watched
  benchmark keeps its car). A drive in progress is saved as "vehicle changed" first, since its
  score belongs to one car, and the replay recording restarts. The choice is kept in the URL.
- **Start new world** applies traffic density and the world seed while keeping cyclists and
  pedestrians active; it lights up and names the change once either differs from the running world. The
  new world opens on the street already there, without loading the page again
  ([how](../render-performance.md#another-drive-on-the-open-street-2026-12-22)).
- **Driving** has **Wipers** and **Camera motion**. **Reset HUD layout**, under **Backup and reset**, folds
  the trip card, closes the insights drawer and returns the Settings page, the inspector tab and the
  minimap zoom to their first views.
- **Driving agents:** **Active agent** picker, **Connect a model** (on the local server) and
  **Local agent module** loader for custom JavaScript drivers.
- **City life** holds the free-drive feature switches in groups, with a line on each and a filter. A preset
  (**Everything**, **Quiet streets**, **School run**, **Road works**, **Winter hazards**, **After dark**) sets
  them all at once. Changed switches are marked, and **Start new world** applies them. Free drives
  enable the switches by default through `static/js/sim/free-drive.js`. Each also accepts a URL query
  flag (for example `?buses=0`, `?roadside=0`, `?hazards=0`, `?park=0`, `?ice=0`, `?snowbanks=0`,
  `?puddles=0`, `?officers=0`, `?calming=0`, `?restrictions=0`; each feature's flag is listed on
  its page under [Features](README.md#features)).

Use `Tab` to reach controls. The Rules / Decision / LLM group has one tab stop; arrow keys,
`Home` and `End` select a driver. Decision remains visible when no decision model is usable;
arrow keys skip it, and clicking it opens **Connect a model** on TypeSafe. Focused controls retain their normal keyboard behaviour; click the road view
to use WASD, Space or arrows for driving. Driving shortcuts are ignored in form fields and
open dialogs, and shortcuts with Ctrl, Cmd or Alt keep their normal browser behaviour.

Keyboard steering ramps gently and limits cornering demand at speed while retaining full lock
for low-speed manoeuvres; analog stick, trigger and touch inputs scale the same steering and pedal
demands continuously from 0 to 1. Vehicles, cyclists, pedestrians and the camera interpolate between
physics steps for smoother motion. Physics, sensing and scoring still use fixed-step state.

Hood view adds windshield trim, rain beads and two sweeping wipers, with optional acceleration
and cornering motion. Procedural audio (`static/js/ui/drive-audio.js`) synthesizes the car, the
vehicles passing it, the weather, birds, bells and sirens, and the player's own tones with no
downloaded audio files. It starts only after enabling **Sound**. The **Volume** slider sets the
master level on a squared curve, and the car, the street, the weather and the alerts each have a
level of their own in **Settings → Sound**. A limiter stops overlapping sounds clipping. The world
falls silent whenever it is paused or the browser tab moves into the background, and the audio device
is suspended while there is nothing to hear
([Sound and spoken status](../drive-experience.md#sound-and-spoken-status)).
Manual indicators cancel after a completed turn or 12 seconds, and a speed warning highlights
speeding.
