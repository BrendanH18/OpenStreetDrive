# Accessibility

OpenStreetDrive should be usable by as many people as possible: to drive the routes, to watch and
compare drivers, and to build on the benchmark. Accessibility fixes are welcome contributions, and
a barrier that stops someone using the app is treated as a bug.

## What the app offers

**Settings → Controls → Accessibility** keeps each choice in the browser and changes only the
display or input, never the simulation:

- text size from 100% to 150%, high contrast and wider text spacing;
- a colour-blind-safe palette (Okabe–Ito), with notices marked by shape as well as colour;
- interface motion that follows the system's reduced-motion setting, or is set to reduced or full;
- **Sound captions**, which name the alerts and signals on screen (the horn, indicators, sirens
  and whether they are coming or going, warning bells, the reversing beeper and parking sensor,
  chimes and impacts), shown with the sound off too, and **Mono sound**, which plays every cue in
  both ears;
- **Spoken guidance** for screen readers: turns, speed limit changes, the autopilot, pausing,
  indicators and arrival are announced through live regions;
- a sticky accelerator and smooth keyboard steering.

With or without spoken guidance, `K` reads the driving status to a screen reader (speed, limit,
street, heading, route guidance and conditions), and pressing it again within 3 seconds reads the
drive's incidents.

The car can be driven with a keyboard, a gamepad, a steering wheel with pedals, touch controls or
by tilting a phone or tablet, and every input can be checked with **Test controls**. The autopilot
can drive any route, so a drive can be watched instead of steered. The benchmark and arena pages
have skip links to their controls and results, and every benchmark, challenge and road test also
runs from the command line under Node, without the 3D view
([development](docs/reference/development.md)).

[Drive experience](docs/drive-experience.md#accessibility-options) describes each option.

## Supported environments

- Desktop browsers with WebGL. CI tests the app in Chromium, including an input and accessibility
  suite; Safari (WebKit) is checked on macOS.
- Phones and tablets with touch, through the [browser demo](https://brendanh18.github.io/OpenStreetDrive/).
- Gamepads and wheels that the browser's Gamepad API recognises.

## Known limitations

- Driving yourself depends on seeing the 3D scene. Spoken guidance and captions support a driver
  but don't describe the road well enough to drive by them alone; the autopilot and the
  command-line tools are the way to use the simulator without the view.
- The 3D scene is drawn on a canvas, which screen readers can't read. The HUD, menus, results and
  reports are HTML.
- Emergency vehicles, lane closures and level crossings have flashing lights, and a streetcar's
  trolley pole sparks now and then after dark. Reduced motion stops interface animations and
  softens the red flash after a collision, but doesn't change the lights in the scene.
- Sound captions cover alerts and signals, not the engine, road, wind and rain ambience.
- The interface text is in English. Numbers in spoken status, spoken guidance and sound captions
  follow the browser's language; most other numbers use English formatting.
- The app needs WebGL, and a slow device may run it at a low frame rate; setting **graphics** to
  **Low** in **Settings → World** helps.

## Report a barrier

Open an
[accessibility issue](https://github.com/BrendanH18/OpenStreetDrive/issues/new?template=accessibility-barrier.md)
that says what you were trying to do, what got in the way, and the browser, device and any
assistive technology you use (a screen reader, magnifier, switch or voice control, with versions
if you know them). If you'd rather not describe it in public, use a
[private report](https://github.com/BrendanH18/OpenStreetDrive/security/advisories/new) instead and
say in its title that it concerns accessibility.
