# public-transport verification map

This directory is the maintained source for verifying the user-facing behaviour of the MRT Kajang Line 3D app. Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch an isolated instance with `.cursor/skills/verify-public-transport/scripts/verify-web.cjs launch` (production build via `vite preview`, default port 4612, URL `http://127.0.0.1:4612/public-transport/`).
- Run `verify-web.cjs doctor` and require `"ok": true`.
- No `.env.local`: no Cesium ion token, so the map is flat and a notice says so. This is the stand-in for ion terrain/buildings.
- Line data: `public/data/lines/kajang/line.json` (29 stations, KG04 Kwasa Damansara … KG35 Kajang).
- Never drive an instance that this verification run did not start.

## Driving conventions

- Start every recipe with `$V browser goto` unless its preconditions say otherwise. The map needs several seconds after load.
- Prefer aria-labels and the handles listed in each file.
- `V` means `.cursor/skills/verify-public-transport/scripts/verify-web.cjs`.
- Do not remove proof artifacts during cleanup.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes a screenshot with the "Kajang Line" sign visible, plus panel text (`browser text`).
- Record the feature ID and entry point used with every artifact.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behaviour. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-web`, `Gotchas`.

## Features

- [Ride planner and riding](./ride-planner.md) covers choosing From/To, the next trains, riding one, following it, and ending the ride.
- [Line strip and station card](./line-strip.md) covers the side view of the line, picking a station, and "Start here" / "Go here".
- [Views and map options](./views-and-options.md) covers the Go to buttons, Map options (graphics quality, see through the ground) and credits.
- [Time controls](./time-controls.md) covers the date, the time-of-day slider, play/pause and playback speeds.
