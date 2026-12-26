---
name: verify-public-transport
description: Launch the MRT Kajang Line 3D app (noowxela/public-transport, Vite + React + CesiumJS) on an isolated port and drive it like a user in headless Chrome (software WebGL) to prove a change works. Use after editing src/, public/data/ or index.html, before claiming a public-transport change is done, or when asked to verify the ride planner, riding a train, the line strip, views, time controls or map options.
---

# Verify public-transport

A static Vite + React app that renders the MRT Kajang Line in 3D with CesiumJS, served under the base path `/public-transport/`. The screen has the 3D map on top, the "line from the side" strip underneath, a `Your ride` panel (From / To selects, next trains, ride button), a `Time` box (date, time slider, play, speeds) and `Go to` view buttons (`Your ride`, `Whole line`, `Tunnels`, `Semantan`). Trains follow the committed GTFS timetable; nothing is live.

**Cesium ion token:** terrain and 3D buildings need `VITE_CESIUM_ION_TOKEN`. Without it the app shows the notice "No Cesium ion token, so this is a flat map without terrain or 3D buildings." and still runs. Verification uses that flat-map stand-in: do not create `.env.local`, and never print, copy or commit an ion token.

All commands run from the repo root. The driver is `.cursor/skills/verify-public-transport/scripts/verify-web.cjs` (Node 22+, only the repo's own `npm ci`; browser commands need Chrome, override with `CHROME=/path/to/chrome`). Run it with no arguments to list commands. Settings are in `.cursor/skills/verify-public-transport/verify.config.json`.

```bash
V=.cursor/skills/verify-public-transport/scripts/verify-web.cjs
```

Read `features/README.md` first, then the feature file for the behaviour you are proving.

## Launch

```bash
$V launch --port 4612 --evidence /tmp/verify-public-transport-evidence
```

- Runs `npm run build` (`tsc --noEmit && vite build`), then `vite preview` on `127.0.0.1:<port>` detached. Ready means `GET /public-transport/` returns 200.
- Chrome starts with SwiftShader software WebGL (`--use-gl=angle --use-angle=swiftshader`), so Cesium renders without a GPU. Rendering is slower than on a real GPU; Auto quality may settle on `low`.
- Options: `--port` (default 4612), `--evidence` (default `/tmp/verify-public-transport-evidence`), `--no-build`.
- State goes to `${VERIFY_STATE:-/tmp/verify-public-transport-state.json}`. For a parallel run give each run its own `VERIFY_STATE`, port and evidence dir.
- `launch` refuses a port that already answers HTTP and a second launch while the state file's instance is alive.

## Doctor

```bash
$V doctor
```

Read-only. Prints JSON, exits non-zero when the instance is not worth driving: server pid alive, `GET /public-transport/` is 200, the port is owned by our server (`ss`), HEAD at launch vs now (preview serves the build made at launch; relaunch after code changes).

## Drive

```bash
$V browser goto                                   # opens /public-transport/ and waits for .app plus ~8 s for the map
$V browser goto '?fps=1'                          # query strings are appended to the base path
$V browser select 'select[aria-label=From]' KG09  # choose a station by id
$V browser click 'section[aria-label="Your ride"] button.go'
$V browser click '[role=group][aria-label="Go to"] button:nth-of-type(2)'
$V browser click 'g.stop[aria-label="Semantan, KG14"]'
$V browser click-at 700 300                       # click the canvas at viewport coordinates
$V browser text [SELECTOR]
$V browser aria [SELECTOR]                        # roles + accessible names, pressed/checked/value
$V browser eval "JSON.stringify(Object.entries(localStorage))"
$V browser screenshot NAME                        # -> <evidence>/NAME.png
$V browser viewport 390 844                       # phone layout
$V browser console
```

Stable handles: ride panel `section[aria-label="Your ride"]`; `select[aria-label=From]`, `select[aria-label=To]` (values are station ids `KG04`…`KG35`); swap `button[aria-label="Swap start and destination"]`; next trains `[role=radiogroup][aria-label="Next trains"] [role=radio]`; ride button `button.go` ("Ride the HH:MM"); while riding, `button.solid` is `End ride` / `Done` and `.app[data-riding]` is set; line strip `g.stop[role=button][aria-label="<name>, <id>"]`; views `[aria-label="Go to"] button` with `aria-pressed`; `button[aria-label="Map options"]`; time `input[aria-label="Date"]`, `input[aria-label="Time of day"]`, `button[aria-label=Play|Pause]`, `[aria-label="Playback speed"] button`; notices `.notices [role=status]`.

## Evidence

```bash
$V evidence ride-panel-after.txt "$($V browser text 'section[aria-label="Your ride"]')"
```

- Evidence goes to the `--evidence` directory (default `/tmp/verify-public-transport-evidence`), outside the run dir, so cleanup keeps it. `cleanup` copies recorded console errors there as `console-errors.jsonl`.
- Proof standard: use the real controls (choose stations in the selects, press the ride button), capture before + after screenshots and the panel text, and check side effects such as the saved ride in `localStorage` key `pt.commute.kajang`.
- Departure times depend on the clock and the timetable, so assert the shape ("Ride the HH:MM", status text changes to the ride), not fixed times.
- **Stand-in:** without an ion token the map is flat (no terrain, no OSM 3D buildings). UI behaviour, trains, the strip and the ride all work; terrain, buildings and ion imagery stay unverified until a run with a token. Say so when reporting. Software WebGL can differ slightly from GPU rendering.

## Cleanup

```bash
$V cleanup
```

Stops only the Chrome and preview processes recorded by this run's `launch` (plus children), deletes the run dir under `/tmp`, removes the state file, and reports leftovers. It never deletes the evidence directory and lists what remains. Never kill processes by name.

## Helpers

- `.cursor/skills/verify-public-transport/scripts/verify-web.cjs` — executable Node script, the only helper. Commands: `launch`, `doctor`, `browser <goto|eval|click|click-at|fill|select|press|text|aria|screenshot|upload|downloads|console|viewport>`, `http`, `evidence`, `cleanup`, `status`.
- `.cursor/skills/verify-public-transport/verify.config.json` — port, build/serve commands, base path, ready selector, SwiftShader flags.
