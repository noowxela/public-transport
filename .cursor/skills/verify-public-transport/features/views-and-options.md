# Views and map options

The `Go to` buttons move the camera to preset views (`Your ride`, `Whole line`, `Tunnels`, `Semantan`). `Map options` holds graphics quality, "See through the ground", and the same views on small screens. `Data and credits` opens the sources panel.

## Sub-features

- `view-switch` changes the camera and marks the chosen view `aria-pressed=true`.
- `options-open` opens the Map options popover.
- `options-quality` picks a graphics preset.
- `options-seethrough` toggles seeing the tunnels through the ground.
- `credits-open` opens and closes Data and credits.

## How to get to it (user POV)

- Use the `Go to` buttons at the bottom of the map.
- Choose `Map options` at the bottom right.
- Choose `Data and credits` at the bottom left.

## Driving it with verify-web

Preconditions:

- The instance is healthy and the map has loaded. Desktop viewport.

- **Switch view.** Run `$V browser screenshot views-01-before`, then `$V browser eval "[...document.querySelectorAll('[aria-label=\"Go to\"] button')].find(b=>b.textContent==='Whole line').click()"` (or click it by selector). `Whole line` becomes `aria-pressed=true`. Run `$V browser screenshot views-02-whole-line`.
- **Map options.** Run `$V browser click 'button[aria-label="Map options"]'`. `#map-options` appears with graphics buttons and the `See through the ground` checkbox.
- **Credits.** Run `$V browser click 'button[aria-label="Data and credits"]'`. `section[aria-label="Data and credits"]` shows GTFS and OSM sources.

## Gotchas

- `Go to` buttons are disabled while the map is loading.
- On phones the view buttons move into Map options.
- Without an ion token, view differences are mostly camera position; judge by `aria-pressed` plus the screenshot.
