# Residential streets at night, 21 December 2026

Street lamps now light the house fronts across the street, porch lamps light their porches and the front
walk, lit rooms spill a little light on the ground below their windows, and low cloud sends the city's
glow back down on wet, foggy and snowy nights. [How it works](../../reference/graphics.md#night-lighting-and-weather) ·
[What it costs](../../render-performance.md#residential-streets-at-night-2026-12-21)

## Before and after

Each picture shows the two recorded views of a map from the same cameras at 22:30 in dry weather on High,
with the version before this work on the left.

**Kitsilano.** The house fronts on West 13th Avenue and the trunks of the street trees take the lamps.

![West 13th Avenue and West Broadway at night, before and after](kitsilano.jpg)

**Mount Pleasant.** The porch of the red-doored house on West 14th Avenue, and the siding beside it.

![West 14th Avenue and West 7th Avenue at night, before and after](mount_pleasant.jpg)

**Victoria.** The house fronts and porch behind the picket fence on Green Street.

![Green Street and the Johnson Street bridge at night, before and after](victoria.jpg)

**Toronto.** Warm pools on the porches of Lippincott Street, and the brick fronts across the street.

![Lippincott Street and Spadina Avenue at night, before and after](toronto.jpg)

**Montréal.** Both sides of Avenue Henri-Julien were black apart from the driven car's own headlights.

![Avenue Henri-Julien and Boulevard Saint-Laurent at night, before and after](montreal.jpg)

**Calgary.** The house and shop fronts on 5A Street SW.

![5A Street SW and 11 Avenue SW at night, before and after](calgary.jpg)

**Ottawa.** The siding and porches on both sides of Bay Street.

![Bay Street and Slater Street at night, before and after](ottawa.jpg)

**Québec City.** The fronts on the left of Rue de la Tourelle, which were black.

![Rue de la Tourelle and Boulevard Charest Est at night, before and after](quebec_city.jpg)

**Halifax.** The near fronts of Maynard Street, its fence and the yellow house on the right.

![Maynard Street and Lower Water Street at night, before and after](halifax.jpg)

**Winnipeg.** The brick fronts and porches behind the trees on Harriet Street.

![Harriet Street and Main Street at night, before and after](winnipeg.jpg)

**Edmonton.** The porch lamps and fronts of 79 Avenue NW, and the brick house on Tommy Banks Way.

![79 Avenue NW and Tommy Banks Way NW at night, before and after](edmonton.jpg)

**Saskatoon.** The tree trunks and the fronts behind the hedges on 11th Street East. The busy bridge views barely change.

![11th Street East and the Broadway Bridge at night, before and after](saskatoon.jpg)

### Rain, fog and snow at night

Under low cloud the sky glows a warm grey over the city, so roofs and trees stand dark against it.
Kitsilano, Toronto and Montréal in rain:

![Three streets on a wet night, before and after](rain.jpg)

Toronto in fog and Kitsilano in snow:

![Toronto in fog and Kitsilano in snow at night, before and after](fog-snow.jpg)

### Dusk and dawn

Toronto at 19:12 and Halifax at 07:06. The porch lamps are on, and the rest barely changes.

![Toronto at dusk and Halifax at dawn, before and after](dusk-dawn.jpg)

### By day

Nothing changes. All 24 recorded views at 15:30 are the same picture, byte for byte, before and after,
on High and on Low, with the same draws and triangles.

### The crossing on West 8th

The chase and hood cameras at 10.5 seconds on a wet night (`scripts/graphics_drive.py --quick`). The
house fronts and the hedge beside the walk now read, and the walker, the crossing and its sign stay clear.
The drive is the same: at the still the car's position, speed, braking and choice, the walker and the
collisions match before and after, and the chase camera's position differs only in its 16th digit.

![The West 8th crossing from both cameras on a wet night, before and after](west8.jpg)

### Low, a phone and the hood camera

Low lights the house fronts with 4 lamps instead of High's 8, keeps the porch lamps and leaves out the
window spill. Kitsilano, Toronto, Montréal and Halifax on Low:

![Four streets on Low at night, before and after](low.jpg)

Toronto and Kitsilano at 390 × 844 on Low. A phone starts on Low.

![Two streets on Low in a phone-sized window, before and after](phone-low.jpg)

Toronto and Montréal from the hood camera:

![Two streets from the hood camera at night, before and after](hood.jpg)

## What it costs

**The first frame at the Kitsilano start** (the first of `scripts/render_profile.py`'s 8 frames, its busiest), and
the pedestrian view beside it:

| Case | Draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: |
| High, dry, 15:30 | 250 → 250 | 2,297,555 → 2,297,555 | 420 → 421 MB |
| Low, dry, 15:30 | 234 → 234 | 1,072,389 → 1,072,389 | 240 → 242 MB |
| High, dry, 22:30 | 258 → 260 | 2,280,203 → 2,307,763 (+1.2%) | 419 → 420 MB |
| Low, dry, 22:30 | 242 → 243 | 1,094,221 → 1,110,531 (+1.5%) | 240 → 241 MB |
| High, rain, 22:30 | 307 → 309 | 2,609,548 → 2,637,108 (+1.1%) | 419 → 420 MB |
| Low, rain, 22:30 | 194 → 195 | 941,162 → 957,472 (+1.7%) | 240 → 241 MB |
| High, dry, 22:30, pedestrian | 208 → 210 | 1,333,125 → 1,360,685 (+2.1%) | 419 → 420 MB |
| Low, dry, 22:30, pedestrian | 192 → 193 | 722,498 → 738,808 (+2.3%) | 240 → 242 MB |

By day nothing new is drawn, and over 8 frames the mean draws and triangles are equal to the last decimal. At
night Low's first frame draws 48% of High's triangles, as it did. The wet night was over 300 draws before
this change, because the road's mirror draws 97 of them; the mirror draws none of the new parts.

**The 24 recorded views at 22:30, dry, on High.** Each view adds two draws and 7,850 to 28,574 triangles.
GPU memory is the street view's.

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 190 → 192 | +2.1% | 155 → 157 | +5.3% | 345 → 346 MiB (+0.3%) |
| Mount Pleasant | 213 → 215 | +1.1% | 231 → 233 | +1.4% | 325 → 326 MiB (+0.2%) |
| Victoria | 303 → 305 | +0.6% | 177 → 179 | +1.0% | 320 → 321 MiB (+0.1%) |
| Toronto | 330 → 332 | +1.0% | 191 → 193 | +2.2% | 318 → 319 MiB (+0.2%) |
| Montréal | 388 → 390 | +0.8% | 256 → 258 | +1.3% | 333 → 333 MiB (+0.2%) |
| Calgary | 372 → 374 | +0.6% | 219 → 221 | +1.0% | 336 → 336 MiB (+0.1%) |
| Ottawa | 276 → 278 | +1.8% | 383 → 385 | +1.1% | 411 → 412 MiB (+0.2%) |
| Québec City | 258 → 260 | +0.4% | 253 → 255 | +0.5% | 328 → 328 MiB (+0.1%) |
| Halifax | 201 → 203 | +0.7% | 332 → 334 | +0.4% | 327 → 327 MiB (+0.1%) |
| Winnipeg | 224 → 226 | +0.7% | 199 → 201 | +0.7% | 325 → 326 MiB (+0.1%) |
| Edmonton | 452 → 454 | +0.7% | 194 → 196 | +4.0% | 319 → 320 MiB (+0.2%) |
| Saskatoon | 186 → 188 | +1.1% | 342 → 344 | +0.9% | 337 → 338 MiB (+0.2%) |

**The same views on Low.** Each adds one draw and 2,534 to 16,310 triangles. Low's views draw 45 to 81% of
High's triangles, 60% in the middle, before and after.

| Map | Street: draws | Triangles | Second view: draws | Triangles | GPU memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Kitsilano | 174 → 175 | +2.1% | 136 → 137 | +5.2% | 237 → 239 MiB (+0.5%) |
| Mount Pleasant | 197 → 198 | +0.8% | 214 → 215 | +1.0% | 218 → 219 MiB (+0.2%) |
| Victoria | 287 → 288 | +0.4% | 160 → 161 | +0.5% | 213 → 213 MiB (+0.1%) |
| Toronto | 314 → 315 | +0.9% | 174 → 175 | +1.7% | 210 → 211 MiB (+0.3%) |
| Montréal | 371 → 372 | +0.5% | 240 → 241 | +0.7% | 225 → 226 MiB (+0.2%) |
| Calgary | 356 → 357 | +0.4% | 203 → 204 | +0.7% | 229 → 229 MiB (+0.2%) |
| Ottawa | 260 → 261 | +1.2% | 366 → 367 | +0.8% | 306 → 307 MiB (+0.3%) |
| Québec City | 241 → 242 | +0.2% | 237 → 238 | +0.3% | 220 → 220 MiB (+0.1%) |
| Halifax | 184 → 185 | +0.3% | 315 → 316 | +0.2% | 219 → 220 MiB (+0.1%) |
| Winnipeg | 208 → 209 | +0.5% | 178 → 179 | +0.5% | 218 → 218 MiB (+0.1%) |
| Edmonton | 436 → 437 | +0.8% | 178 → 179 | +3.2% | 212 → 213 MiB (+0.4%) |
| Saskatoon | 170 → 171 | +1.2% | 324 → 325 | +1.0% | 229 → 230 MiB (+0.3%) |

**Rain at night, on High,** adds the same two draws and 0.4 to 4.4% of the triangles; the wet-road mirror
draws none of it. **A 390 × 844 window on Low** adds one draw: Kitsilano 167 → 168 and 136 → 137 (+2.4% and
+6.0% of the triangles), Toronto 237 → 238 and 175 → 176 (+1.2% and +2.0%).

By day the same 24 views draw the same calls and triangles on High and Low. The porch and spill buffers
wait in memory for the night: 0.2 to 1.2 MiB a view, 1.2 MB at the Kitsilano start. The start compiles
three more programs (133 → 136 on High, 123 → 126 on Low).

Measured in headless Chrome under SwiftShader on a Boat sandbox, with `scripts/street_views.py` for the
views and `scripts/render_profile.py` for the Kitsilano start (means of 8 frames).

## What stays the same

The simulation never sees any of this. The porch light and the window spill are additive decals on the
ground, the porches and the door walls. They write no depth, so they hide nothing, and they cast no
shadow and stay out of the wet-road mirror. Signals, signs, lamps and road users draw as they did. The
facade lamps are the street lamps the ground already took, in the same colours. The shader cache and
the startup precompile hold the new programs: `scripts/test_shader_precompile_browser.py` passes all five
cases, and the first two frames link nothing new.
