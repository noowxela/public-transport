# Line strip and station card

The strip under the map shows the whole line from the side, Kwasa Damansara to Kajang, with tunnel and viaduct sections and moving trains. Picking a station opens its card.

## Sub-features

- `strip-show` renders all 29 stations as buttons with names.
- `strip-pick` opens the station card for a picked station.
- `strip-use` sets the station as start (`Start here`) or destination (`Go here`).
- `strip-show-it` flies the map to the station (`Show it`).
- `strip-close` closes the card.

## How to get to it (user POV)

- Open the app; the strip is the lower band.
- Click or tap a station name or dot in the strip.

## Driving it with verify-web

Preconditions:

- The instance is healthy and the map has loaded.

- **Show.** Run `$V browser aria 'svg[role=group]'`. It lists `button "<name>, <id>"` for the stations.
- **Pick.** Run `$V browser click 'g.stop[aria-label="Semantan, KG14"]'`. A card `section.panel.card[aria-label="Semantan"]` appears with `Start here`, `Go here`, `Show it`. Run `$V browser screenshot line-strip-station-card`.
- **Use.** Run `$V browser click 'section.panel.card button.outline'` (first outline button is `Start here`; confirm with `$V browser text 'section.panel.card'`). The `Your ride` From select becomes KG14.
- **Close.** Run `$V browser click 'section.panel.card button[aria-label=Close]'`. The card disappears.

## Gotchas

- Station labels are SVG `<g role=button>`; a real mouse click at the centre works, but overlapping labels on small screens can be hard to hit. Use a desktop viewport (1400×1000).
- `Show it` moves the camera; on the flat stand-in map the surroundings are plain tiles.
