# MARÉE — Seaside Hotel Booking Experience

A real-time 3D hotel booking experience: search → fly in from the open sea →
pick a floor on the lit facade → walk the corridor → step inside the room.

Built with plain ES modules + three.js (no build step).

## Run

```bash
npx serve .
```

Then open the printed URL. A static file server is required (ES module imports
do not work from `file://`).

## Structure

| File | Purpose |
| --- | --- |
| `index.html` | Page shell, import map, UI overlay markup |
| `styles.css` | All UI styling |
| `src/main.js` | Stage machine, render loop, camera direction |
| `src/config.js` | Brand, geometry constants, palette, location |
| `src/time.js` | KST clock + NOAA solar position for Gangneung |
| `src/sky.js` | Sky dome, sun/moonless night, stars, clouds, snow, env map |
| `src/ocean.js` | Gerstner-wave sea, shore foam, horizon |
| `src/shore.js` | Beach, dunes, pine grove, headlands |
| `src/hotel.js` | 13-floor facade, window lights, floor picking + highlight |
| `src/corridor.js` | Corridor, 20 doors, door-open sequence |
| `src/room.js` | Guest room interior |
| `src/skyview.js` | The sky/sea seen through an interior window |
| `src/textures.js` | Procedural canvas textures |
| `src/rng.js` | Seeded PRNG shared by textures and inventory |
| `src/inventory.js` | Deterministic room inventory, pricing, availability |
| `src/ui.js` | Search panel, calendar, floor price card, HUD |
| `src/anim.js` | Easing, tweens, damped springs |
| `tools/build-artifact.mjs` | Emits `dist/` for publishing as a Claude Artifact |

## Notes

- Sky, sun angle and sea colour are driven by the **real current time in KST**
  and the real solar position at Gangmun Beach, Gangneung (37.80°N, 128.91°E).
  The coast faces east, so the sun rises out of the sea and sets behind the
  hotel.
- Append `?t=19.5` to the URL to preview a specific KST hour, and
  `?d=2026-07-15` to preview a date (useful for checking snow in winter).
  Without them the page uses the real current time.
- `BRAND` in `src/config.js` renames the hotel everywhere, including the
  lettering on the roof parapet.
- three.js is pinned to 0.169.0 and loaded from a CDN through the import map
  in `index.html`; there is no build step.
