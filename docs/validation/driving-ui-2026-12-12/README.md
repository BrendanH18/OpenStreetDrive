# Starting a drive and reading the next turn

[Drive Lab](../../../README.md#what-you-can-drive) · [Controls](../../drive-experience.md#hud-and-controls) · [Timing a drive on your device](../../render-performance.md#timing-on-the-device)

## Choosing a drive

![Drive Lab with the three ways to start on the left and the West 8th crossing on the right](welcome.jpg)

Choose **Take a scenic drive** for a manual route or **Watch the AI drive** to let Rules take the wheel. **Back to street** leaves the current drive in place. Choose **Explore cities** to browse other neighbourhoods. Closing the city browser returns to the street and restores the previous pause state.

The three choices and both West 8th links fit on a [320 × 568 phone in the light theme](light-small.jpg). On a keyboard, focus the two weather links to preview the same moment in daylight and rain.

**Can you beat the AI?** opens the [drive library](library.jpg). The library remembers the active tab and filters for the browser session. Switch tabs with the arrow keys or use `/` outside a field to jump to challenge search. Try a filter, switch to **Road tests** and return. The search text, driver and results should stay in place. **Practice** holds the progress meter, goals and backups. On a [phone](phone-library.jpg), **Filters** shows how many filters are active behind the button.

## Driving on West 8th Avenue

![The trip card shows a right turn onto Balsam Street, with instruments and Rewind below the road](route.jpg)

The [previous view](route-before.jpg) and this one use the same 1440 × 900 viewport, Kitsilano, seed 1, Low graphics and the Rules driver. The route setup in [the HUD capture script](../../../scripts/hud_shots.py) selects an intersection about 420 m away. The street route measures 530 m. Both frames show the upcoming right onto Balsam Street.

At this turn the share of the screen clear of HUD panels rose from **81.2% to 82.8%**. With no route it went from 83.8% to 84.0%. The [browser check](../../../scripts/test_browser_pages.py) samples the union of the visible panels on a 4 px grid. It counts the entire panel rectangle, including translucent areas. Both versions clear the 75% target.

The [phone view](phone.jpg) puts the next movement first. **Menu** shows the full instruction and the turn after it. **Map** opens the destination picker. **Rewind** replaces the pedals with playback controls.

## Checking the interface

The captures use Chromium and software WebGL in Boat. The [driving view checks](../../../scripts/browser_driving_view.py) exercise the welcome choices at 320, 390 and 1440 px, switching from Drive Lab to the city browser, keyboard navigation, focus after closing Insights and the map, and Settings with enlarged text. The timing check uses controlled timestamps to test completion, cancellation, interruption and the exported file.

At six seconds in the school bus challenge, a warning used to slide across the roof of the bus on a 320 × 568 phone at 150% text. The warning now fades in place. The test projects the body of the bus onto the screen and checks for overlapping panels at the first frame of the notice and when it settles. It covers 13 combinations of screen size, control size and text scale, including portrait tablets and left-handed controls.

A separate check of the same moment at 34 touch viewport sizes and 100%, 115%, 130% and 150% text found no overlap. On four tablet sizes, menu and map controls worked and returning from Rewind restored the pedals at both 100% and 150% text.

The [driving UI](ui-matrix.json) and [input and accessibility](accessibility-matrix.json) checks passed all 12 combinations of Low, High and Ultra with dry weather, rain, fog and snow. Each UI case used two pages. Each accessibility case ran 106 assertions across three pages, including forced colours and longer labels that simulate translation. Neither series reported page errors, WebGL errors or a lost graphics context.

The [scene comparison](../../../scripts/render_parity.mjs) matched the previous version (`7ab7b212`) across 66 scenes and 4,158 sampled frames. It checks the 3D scene. The screenshots and browser checks cover the interface drawn over it.

## Reviewing the GitHub README

The [two West 8th images in the project introduction](../../../README.md) use High graphics and solid panels at 1280 × 720. Both show frame 126 of the [West 8th drive](../../../scripts/graphics_drive.py), 10.5 seconds in. The daylight view follows the car. The night view looks through the wet windshield. The [1200 × 630 link preview](../../readme/social.jpg) uses the daylight scene. For comparisons that hold the camera fixed, see the [matched recordings](../graphics-2026-12-12/README.md#the-crossing).

The GitHub article measured 838 px on desktop and 324 and 254 px on narrow screens. A local Markdown preview at those widths kept the three opening links on one line. Both expandable sections opened, with the school bus image inside the first and all five generated tables inside the second. The tables scroll horizontally when necessary. GitHub controls the final rendering.

All 17 unique demo links in the README opened in a 390 × 844 touch viewport on the [packaged site](../../../scripts/build_demo.py). There were no page errors, failed responses or requests outside the demo. The *Blind left* comparison opened at 10.5 seconds with Jev stopped and Claude Haiku 5.5 moving at 16 km/h. Pressing **Play replay** showed the collision. All seven recordings played in the [gallery check](../../../scripts/test_browser_pages.py).

Arena, Results and Benchmark fit at 320, 390, 768 and 1280 px. On narrow screens, wide tables scroll within their own regions.

## Remaining checks

Device timing and [independent recognition of the road users](../graphics-2026-12-12/recognition/README.md) remain open. Use WebKit on the Mac and a physical phone to check cold startup, a warm minute and ten minutes of sustained driving. The software renderer cannot establish a hardware frame rate.
