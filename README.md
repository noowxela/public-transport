# public-transport

3D visualizations of Malaysian public transport with [CesiumJS](https://cesium.com/platform/cesiumjs/).
The first line is the **MRT Kajang Line** (KGL, Kwasa Damansara – Kajang, 29 stations, ~51 km): the alignment in 3D (about 9 km in tunnel under central KL, the rest on viaduct), stations at their approximate platform levels, and trains moving to the published GTFS timetable.

**Live preview:** https://noowxela.github.io/public-transport/

> Trains are **simulated from the GTFS schedule**, not live positions (Prasarana publishes no realtime feed for the MRT). Tunnel depths and viaduct heights are **approximations** derived from OpenStreetMap `layer` / `tunnel` / `bridge` tags.

![Kuala Lumpur with the chosen ride in yellow and a side view of the whole line underneath](docs/screenshots/overview-day.jpg)

| Riding by day | Riding at night |
| --- | --- |
| ![The train on the viaduct with the skyline behind it](docs/screenshots/ride-viaduct.jpg) | ![The same spot at night with lit windows](docs/screenshots/ride-night.jpg) |

![On a phone: choosing a ride, riding by day and at night](docs/screenshots/phone.jpg)

Certification write-up: [docs/certification.md](docs/certification.md) · [demo script](docs/demo-script.md)

## Features

| Feature | What it does | Cesium certification criteria |
| --- | --- | --- |
| 3D alignment | Placed on sampled Cesium World Terrain. Track split into tunnel / cut-and-cover / viaduct runs: twin tunnel bores ~22–28 m below street (a dashed line shows them through the ground). The viaduct is custom swept geometry (`src/lib/sweep.ts`) with metric UVs and a generated concrete texture: segmental box girder with cantilever wings and 1.1 m parapets, tapered pier heads and round piers, batched into two `Primitive`s that cast shadows. Within ~1 km of the camera, 200 m chunks of track detail stream in: concrete plinth, sleepers every 0.65 m, 1435 mm gauge rails and the bottom-contact third rail with its cover board (the Kajang Line runs on 750 V DC third rail, so there is no overhead catenary). | 3D data visualization, Primitive API, LOD |
| Route line | From further away one thick line carries the route, drawn by a custom polyline shader (`src/cesium/route.ts`): core and casing in one pass, dashes in tunnels, a faint copy where a building stands in front, and the chosen ride in yellow. Draw order instead of depth keeps it above the viaduct deck and below the trains. | Custom materials, Primitive API |
| Procedural city | Cesium OSM Buildings get a `CustomShader`: the tile style encodes each building's OSM `building` type, `cesium#estimatedHeight` and an id hash into its colour (`colorBlendMode` REPLACE), and the shader turns that into window grids and floor lines, curtain walls on tall commercial towers, ribbed cladding on industrial sheds, varied facade and roof colours (terracotta/grey roofs on houses), glass reflections, and lit windows at night. Distant lights sit on a lattice that coarsens with distance, so a far tower is a dark shape with points of light and nothing shimmers. While you follow a train, every building that hides it fades out whole and comes back once the train has passed (`src/cesium/clearView.ts`). Canopies, which have no walls in the data, are left out. The window grid is computed in a local ENU frame from an eye→local matrix built in double precision each frame, so it does not swim. Patterns fade into averaged colours with distance (anti-aliasing). If the shader fails to render, it is switched off and a plain colour style is used. | Custom shaders, 3D Tiles styling |
| Lighting & quality | The light follows the Cesium clock: solar position for KL (clamped above 14° so streets never go black), warm low sun, moonlight at night, dynamic sky. At night the imagery loses its colour under a navy veil so that the line and the windows stand out. **Graphics** presets (Map options, or `?quality=low|balanced|high`): Medium has the full skyline without shadows; High adds soft 4096 shadows and screen-space ambient occlusion; Low thins out the horizon. Auto measures the device once and remembers the result. | Scene control, performance |
| Views | **Your ride**, **Whole line** and **Tunnels** frame their stations at any window size: `src/lib/fit.ts` solves for the closest camera that keeps every station inside the part of the map the panels leave free. Rides are seen across the track with the skyline behind, and narrow maps get a longer lens so that the skyline stays large on a phone. | Advanced camera control |
| Underground view | Globe translucency (`globe.translucency`, distance-based alpha) + camera collision off, so you can fly below the street; OSM Buildings fade when it is on. During a ride it switches itself on when the train goes under and off when it comes out. | Advanced camera control, scene control |
| Stations | 29 oriented station boxes at platform level, shafts to street level for underground stations. Names are HTML flags that cover neither one another nor the panels, keep off the track where they can, and whose lines never cross (`src/lib/labels.ts`). Click one for its level, step-free access and the next departures in both directions. | Intuitive UI, picking |
| Featured station: Semantan | Semantan (KG14) is drawn in full (`src/lib/stationModel.ts`): side platforms with tactile edge strips and glazed screens, roof columns and name boards, an arched roof of tilted panels, the concourse slung under the deck with 30° escalators, stairs and lifts up to each platform, and a stair tower down to the street. Within 1.5 km of it Cesium OSM Buildings load with well under half the preset's screen-space error (easing back by 3.5 km), so the streets around it are sharper. The **Semantan** button (or `?view=semantan`) flies to a close view at the real street height. Another station can be featured in `FEATURED`. | Primitive API, LOD, advanced camera control |
| Schedule-driven trains | GTFS `frequencies.txt` expanded into concrete trips (6 min peak, 10 min off-peak on weekdays). Each trip is a `SampledProperty` (time → distance along its track) with smoothed acceleration/braking and station dwell; its 4 cars are glTF models placed by distance with `CallbackPositionProperty` and oriented along the chord between their bogies, so the set articulates on curves and pitches on portal ramps. Each direction runs on its own track. Further out a train is a short line, then a point. Only trips in a sliding window around the clock get entities. | **Time-dynamic data**, Cesium clock, 3D models |
| Train model | Low-poly 4-car EMU in the style of the Kajang Line's Siemens Inspiro sets (22 m cars, white body, green/lime stripe, doors, windows, roof units, bogies, head/tail lamps), generated by `scripts/build-train-model.mjs` with three.js into three ~80 KB glb files (CC0). A small `CustomShader` lifts the shaded side and lights the windows at night. | 3D models |
| Line strip | The panel under the map shows the line from the side (`src/lib/section.ts`): real heights, the tunnel under the city, the chosen ride and every train now. Each station is a button (arrow keys work). During a ride it zooms in on that ride, with times, the part already travelled and the train. | Intuitive UI, data visualization |
| Time controls | Pause, 1×/10×/60×/300×, date picker, **Go to now**, and a day curve of running trains that doubles as the time slider. Service day is chosen from the GTFS calendar in Malaysia time (UTC+8); past the feed's end date the weekday/weekend pattern is reused and a notice is shown. The page turns light or dark with the map's clock. | Intuitive UI, time-dynamic data |
| **Ride planner** | Pick any two of the 29 stations, see the next three trains with arrival times at the map clock's time, and ride one. The panel then shows the next stop, countdown, speed and height. The chase camera travels in a frame attached to the train (`camera.lookAtTransform`) that turns towards the city skyline, and keeps your offset, so scroll/pinch zoom and right/Ctrl-drag orbit work while following. Dragging the map hands the camera back and **Follow the train** re-attaches it. Any train can be followed from its card. | **Advanced camera control**, time-dynamic data |
| Data pipeline | Node scripts turn the GTFS zip + an OSM Overpass snapshot into one static `line.json` (alignment with heights, stations, schedule template). Unit-tested. | API integration (GTFS, Overpass, Cesium ion) |
| Graceful fallback | With a Cesium ion token: Cesium World Terrain, Bing imagery and Cesium OSM Buildings. Without: flat ellipsoid + OpenStreetMap tiles and a notice; the rest works the same. | Robustness |

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    G["GTFS Static zip<br/>Prasarana via data.gov.my<br/>(CC BY 4.0)"]
    O["OSM Overpass<br/>route relations 5690837 / 8000325<br/>(ODbL)"]
  end
  subgraph "Data pipeline (Node, build time)"
    F["scripts/fetch-osm.mjs<br/>→ data/lines/kajang/osm/tracks.json"]
    B["scripts/build-data.mjs<br/>gtfs · geo · profile · timing · line"]
  end
  G -->|committed snapshot| B
  O --> F --> B
  B --> J["public/data/lines/kajang/line.json<br/>alignment + heights · stations · stop pattern · frequencies"]
  subgraph "Browser (Vite + React + CesiumJS)"
    S["lib/schedule.ts<br/>frequencies → trips (MYT)"]
    V["cesium/viewer.ts<br/>terrain · imagery · OSM Buildings"]
    L["cesium/lineLayer · viaduct · route<br/>stations · tunnels · viaduct · route line"]
    T["cesium/trains.ts<br/>SampledProperty per trip"]
    C["cesium/commute · follow<br/>chase camera"]
    P["lib/section · views · labels<br/>side view · framing · name flags"]
    U["App.tsx + components/<br/>ride panel · line strip · time"]
  end
  J --> S & L
  S --> T & C & P
  P --> U
  I["Cesium ion<br/>(optional token)"] --> V
  V --> L --> T --> C
  U <--> V & T & C
```

```
data/lines/<line-id>/           source data per line (add more lines here later)
  line.config.json              route id, shapes, OSM relations, height rules, commute
  gtfs/prasarana-rapid-rail-kl.zip   snapshot of the feed (calendar ends 2026-12-31)
  osm/tracks.json               Overpass snapshot of the route relations' ways
scripts/                        data pipeline (fetch-osm, build-data, lib/*)
public/data/lines/<line-id>/line.json   generated, committed, served statically
src/lib/                        pure TS: schedule, side view, camera framing, lines of sight, name placement (tested)
src/cesium/                     viewer, route and viaduct, city shader, trains, cameras, station flags
src/components/                 React: ride panel, line strip, time box, map options, credits
test/                           vitest: pipeline, schedule, ride replay, geometry, views, storage
```

## Run it

```bash
npm install
cp .env.example .env.local      # optional: add your Cesium ion token
npm run dev                     # http://localhost:5173/public-transport/
npm test                        # unit tests
npm run build                   # type-check + production build into dist/
```

### Tests

`npm test` runs vitest in Node (no browser, no GPU). Every test reads the committed `line.json`, and dates are taken from the feed itself, so a refreshed timetable does not break them.

| File | Covers |
| --- | --- |
| `pipeline.test.mjs`, `refresh.test.mjs` | GTFS parsing, OSM heights, timing, the monthly refresh |
| `schedule.test.ts` | Service days in MYT, trips, departures, ride planner, remembered ride |
| `commute.test.ts` | Riding a train: clock, highlight, camera follow, arrival hand-back (Cesium viewer faked) |
| `section.test.ts`, `view.test.ts` | Line strip, camera framing, name flag placement |
| `sweep.test.ts`, `track.test.ts`, `geometry.test.ts` | Viaduct and track meshes, offsets and orientations along the track, picked train ids |
| `sight.test.ts`, `sun.test.ts`, `buildingStyle.test.ts` | Lines of sight, sun position, building style encoding |
| `perf.test.ts`, `storage.test.ts` | Graphics presets and Auto, render pacing, saved choices with and without `localStorage` |

Code that needs WebGL (`src/cesium/viewer.ts`'s `createViewer`, the layers and shaders) is checked by running the app; see [docs/demo-script.md](docs/demo-script.md).

Rebuild the data (only needed when the GTFS or OSM snapshot changes):

```bash
npm run data:refresh            # download the current GTFS feed; rebuild line.json if the timetable changed
npm run data:osm                # refresh the OSM snapshot (tries several Overpass mirrors)
npm run data                    # GTFS zip + OSM snapshot → public/data/lines/kajang/line.json
npm run models                  # regenerate the train glb models
```

The `Refresh timetable` workflow runs `data:refresh` on the 1st of each month and opens a pull request when something changed (it needs Settings → Actions → General → *Allow GitHub Actions to create and approve pull requests*).

Pull requests from this repo get a preview at `https://noowxela.github.io/public-transport/preview/pr-<number>/` (built with the ion token secret).

**Camera:** drag to move the map, scroll/pinch to zoom, right-drag or Ctrl+drag (two-finger drag on touch) to tilt and rotate. While following a train, zoom and orbit keep following; dragging the map stops following.

Handy URL parameters: `?t=2026-12-15T08:20` (start time in MYT), `?speed=60`, `?view=line`, `?view=underground` or `?view=semantan`, `?from=KG35&to=KG16` (choose the ride), `?commute=1` (start riding), `?quality=low|balanced|high`, `?fps=1` (performance overlay).

### Cesium ion token

Create a free token at https://ion.cesium.com/tokens with the default scopes (`assets:read`), and restrict **Allowed URLs** to `https://noowxela.github.io/public-transport/` (plus `http://localhost:5173` for dev). Never commit it.

- Local: put `VITE_CESIUM_ION_TOKEN=...` in `.env.local`.
- GitHub Pages: add it as the repository secret `CESIUM_ION_TOKEN` (Settings → Secrets and variables → Actions). The `deploy-pages` workflow injects it at build time. The token ends up in the public JS bundle, which is why the URL restriction matters.

## Data sources & licenses

Generated assets (all CC0 1.0): train models (`npm run models`), concrete texture (`npm run textures`), viaduct/track geometry and the facade shader (source code).


- **Timetable, stations, alignment shapes:** GTFS Static, Rapid Rail KL — Prasarana Malaysia Berhad, via [data.gov.my](https://data.gov.my/data-catalogue/gtfs_static_prasarana) ([API](https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl)), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Modified: frequencies expanded into trips, stop-to-stop timing smoothed. Snapshot downloaded 2026-12-14 (SHA-256 is recorded in `line.json`).
- **Track levels (tunnel / viaduct / layer):** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/). Snapshot of relations 5690837 and 8000325 (OSM base 2026-12-14).
- **Basemap without a token:** OpenStreetMap standard tiles, © OpenStreetMap contributors, used under the OSMF tile usage policy (light use, attributed).
- **With a token:** Cesium World Terrain, Cesium OSM Buildings and imagery via Cesium ion, under the Cesium ion terms.
- **Train model** (`public/models/*.glb`): generated by `scripts/build-train-model.mjs` in this repo, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Styled after, not copied from, the Siemens Inspiro sets.
- **Typeface:** [Sofia Sans](https://github.com/lettersoup/Sofia-Sans), © 2019 The Sofia Sans Project Authors, [SIL Open Font License 1.1](public/licenses/sofia-sans-OFL.txt), self-hosted through Fontsource.
- **CesiumJS** is Apache 2.0. The code in this repo is MIT.

Not affiliated with Prasarana, Rapid KL or MRT Corp.

## 中文简介

用 CesiumJS 做的 **MRT 加影线（Kajang Line）3D 可视化**，是 Cesium Certified Developer 认证的交件项目。

- 线路 3D 走向：市中心约 9 km 在地下（深度按 OSM 层级估算，约 22–28 m），其余是约 14 m 高的高架，有桥墩和桥面。
- 29 个车站放在月台的大概高度，点一下能看高度、无障碍信息和接下来的班次。
- 列车按 GTFS 时刻表模拟运行，不是实时位置（MRT 没有公开的实时数据）。可以拖动一天的曲线改时间、调倍速，或者点「Go to now」回到现在。
- 地图下面是整条线的侧面图：哪里是隧道、哪里是高架、现在每班车在哪里。点站名就飞过去。
- 亮点是跟车：任选起点和终点，看接下来三班车和到达时间，再坐上去。镜头一路对着市中心，挡住列车的楼会整栋淡出，进隧道时地面会自动变透明。
- 画面跟着时间变：白天是真实卫星图，晚上是亮灯的城市。
- 数据：Prasarana 的 GTFS（data.gov.my，CC BY 4.0）和 OpenStreetMap（ODbL），由 `scripts/` 里的 Node 脚本预处理成静态 JSON。
- 没有 Cesium ion token 时会退回平面 OSM 底图；加上 token（只允许本站网址使用）后会有地形和 OSM 3D 建筑。
