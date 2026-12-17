# Quicker start and calmer menus, 17 December 2026

[How it works](../../render-performance.md#opening-the-app-and-its-menus-2026-12-17) ·
[Joined modules](../../reference/development.md#joined-modules) ·
[Drive Lab](../../drive-lab.md)

## Opening the app

Drive Lab used to open once the street behind it was built. It now opens as soon as the app's code
runs, and you can pick a drive while the street is being prepared.

| Kitsilano, first visit, median of five | | Before | After |
| --- | --- | ---: | ---: |
| No added delay | Menu ready | 3.2 s | 0.27 s |
| | Street ready | 3.2 s | 2.9 s |
| 40 ms round trip | Menu ready | 6.5 s | 0.39 s |
| | Street ready | 6.5 s | 3.2 s |
| 100 ms round trip | Menu ready | 11.4 s | 0.57 s |
| | Street ready | 11.4 s | 3.2 s |

| No added delay | Before | After |
| --- | ---: | ---: |
| Longest the page stopped responding | 2.87 s | 0.17 s |
| Time blocked before the street was ready | 2.82 s | 0.71 s |
| Requests | 450 | 19 |
| Received, first visit | 8.1 MiB | 1.9 MiB |
| Received, repeat visit | 432 KiB | 23 KiB |

A repeat visit took about as long as the first, before and after. Its menu was ready in 0.26 s, or
0.46 s at a 100 ms round trip. [Every run](startup.json) is in the JSON file.

**How it was measured.** The previous version (`385ed4f7`) and this one ran side by side on one Boat
sandbox with 8 vCPUs, and the visits alternated between them. Chromium drew with software WebGL at
1440 × 900. Street ready is when the loading page goes away. The old menu opened at that moment, so
its row repeats that time. With software rendering the old menu then took about 9 s more to appear,
behind the first frame of the street, which a graphics card draws far sooner. The table leaves that
wait out, and the JSON file includes it in `menu`. Blocked time adds up the part of each task beyond 50 ms.

**The street is the same.** The scenery of the 12 bundled maps (156 pieces: geometry, instances,
matrices and materials) and 47 generated textures hash the same as in the previous version. In Node,
building the roads of all 12 took 4.9 s instead of 5.9 s, and their buildings 7.3 s instead of 10.1 s
(medians of five runs each, alternating, textures included).

## Menus

The drive library fits four challenges and the top of two more where it fitted two, with the filters
folded away behind **Filters**:

![The drive library before, with two cards under eight filters, and after, with four compact cards and the top of two more](library.jpg)

Settings groups related controls, lines them up in two columns and uses switches for on and off.
**Start new world** stays on the **World** tab, where it applies, so the instruments stay in view:

![The Controls tab of Settings before and after](settings.jpg)

On a phone, **Menu** puts Insights away instead of opening underneath it:

![Drive Lab, the open menu and Settings on a 390 × 844 phone](phone.jpg)

One blue accent replaces the green and blue pair, and menu headings no longer use capitals. The
garage, Explore cities, the drive report, the drive history and the keyboard help follow the same
design. No setting was removed.

## Still open

- **Safari, a phone and a real graphics card.** Every figure here uses software rendering in Chromium.
  Take a cold start on the Mac and on a phone with [Drive timing](../../render-performance.md#timing-on-the-device).
- **Preparing the street** is now most of the wait: about 2.6 s here, whatever the link.
