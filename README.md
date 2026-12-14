# public-transport

3D visualizations of Malaysian public transport with [CesiumJS](https://cesium.com/platform/cesiumjs/).
The first line is the **MRT Kajang Line** (KGL, Kwasa Damansara – Kajang, 29 stations, ~51 km): the alignment in 3D (about 9 km in tunnel under central KL, the rest on viaduct), stations at their approximate platform levels, and trains moving to the published GTFS timetable.

**Live preview:** https://noowxela.github.io/public-transport/

> Trains are **simulated from the GTFS schedule**, not live positions (Prasarana publishes no realtime feed for the MRT). Tunnel depths and viaduct heights are **approximations** derived from OpenStreetMap `layer` / `tunnel` / `bridge` tags.

## Features

| Feature | What it does | Cesium certification criteria |
| --- | --- | --- |
| 3D alignment | Track split into tunnel / cut-and-cover / viaduct runs. Tunnels drawn ~22–28 m below street as a translucent tube; viaduct as a deck wall + piers batched into two `Primitive`s. Depth-fail dashed material keeps the hidden track readable. | 3D data visualization, Primitive API |
| Underground view | Globe translucency (`globe.translucency`, distance-based alpha) + camera collision off, so you can fly below the street; OSM Buildings fade when it is on. | Advanced camera control, scene control |
| Stations | 29 oriented station boxes at platform level, shafts to street level for underground stations, labels with distance-based scaling. Click for level, step-free access and the next timetable departures in both directions. | Intuitive UI, picking |
| Schedule-driven trains | GTFS `frequencies.txt` expanded into concrete trips (6 min peak, 10 min off-peak on weekdays). Each trip is a `SampledPositionProperty` with smoothed acceleration/braking and station dwell, oriented along the track, with `availability` limited to the trip. Only trips in a sliding window around the clock get entities. | **Time-dynamic data**, Cesium clock |
| Time controls | Play/pause, 1×/10×/60×/300×, time-of-day slider, date picker and **Now (MYT)**. Service day is chosen from the GTFS calendar in Malaysia time (UTC+8); past the feed's end date the weekday/weekend pattern is reused and a notice is shown. | Intuitive UI, time-dynamic data |
| **My commute** replay | Rides the next train from Muzium Negara (underground) to Semantan (viaduct): a chase camera (`camera.lookAt` with smoothed heading) follows it through the tunnel, up the portal ramp and onto the viaduct in about 4 minutes, with a HUD for depth/height, speed and next stop. | **Advanced camera control**, time-dynamic data |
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
    L["cesium/lineLayer.ts<br/>track · tunnel tube · viaduct · stations"]
    T["cesium/trains.ts<br/>SampledPositionProperty per trip"]
    C["cesium/commute.ts<br/>chase camera"]
    U["App.tsx<br/>panels · time bar · HUD"]
  end
  J --> S & L
  S --> T & C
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
src/lib/                        pure TS: types + schedule (tested)
src/cesium/                     viewer, line layer, trains, commute camera
test/                           vitest: pipeline + schedule
```

## Run it

```bash
npm install
cp .env.example .env.local      # optional: add your Cesium ion token
npm run dev                     # http://localhost:5173/public-transport/
npm test                        # pipeline + schedule unit tests
npm run build                   # type-check + production build into dist/
```

Rebuild the data (only needed when the GTFS or OSM snapshot changes):

```bash
npm run data:osm                # refresh the OSM snapshot (tries several Overpass mirrors)
npm run data                    # GTFS zip + OSM snapshot → public/data/lines/kajang/line.json
```

Handy URL parameters: `?t=2026-12-15T08:20` (start time in MYT), `?speed=60`, `?view=underground`, `?commute=1` (start the commute replay).

### Cesium ion token

Create a free token at https://ion.cesium.com/tokens with the default scopes (`assets:read`), and restrict **Allowed URLs** to `https://noowxela.github.io/public-transport/` (plus `http://localhost:5173` for dev). Never commit it.

- Local: put `VITE_CESIUM_ION_TOKEN=...` in `.env.local`.
- GitHub Pages: add it as the repository secret `CESIUM_ION_TOKEN` (Settings → Secrets and variables → Actions). The `deploy-pages` workflow injects it at build time. The token ends up in the public JS bundle, which is why the URL restriction matters.

## Data sources & licenses

- **Timetable, stations, alignment shapes:** GTFS Static, Rapid Rail KL — Prasarana Malaysia Berhad, via [data.gov.my](https://data.gov.my/data-catalogue/gtfs_static_prasarana) ([API](https://api.data.gov.my/gtfs-static/prasarana?category=rapid-rail-kl)), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Modified: frequencies expanded into trips, stop-to-stop timing smoothed. Snapshot downloaded 2026-12-14 (SHA-256 is recorded in `line.json`).
- **Track levels (tunnel / viaduct / layer):** © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/). Snapshot of relations 5690837 and 8000325 (OSM base 2026-12-14).
- **Basemap without a token:** OpenStreetMap standard tiles, © OpenStreetMap contributors, used under the OSMF tile usage policy (light use, attributed).
- **With a token:** Cesium World Terrain, Cesium OSM Buildings and imagery via Cesium ion, under the Cesium ion terms.
- **CesiumJS** is Apache 2.0. The code in this repo is MIT.

Not affiliated with Prasarana, Rapid KL or MRT Corp.

## 中文简介

用 CesiumJS 做的 **MRT 加影线（Kajang Line）3D 可视化**，是 Cesium Certified Developer 认证的交件项目。

- 线路 3D 走向：市中心约 9 km 在地下（深度按 OSM 层级估算，约 22–28 m），其余是约 14 m 高的高架，有桥墩和桥面。
- 29 个车站放在月台的大概高度，点一下能看层级、无障碍信息和接下来的班次。
- 列车按 GTFS 时刻表模拟运行，不是实时位置（MRT 没有公开的实时数据）。可以调时间、倍速，或者点「Now (MYT)」看现在。
- 亮点是「My commute」：从地下的 Muzium Negara 跟车，穿过隧道爬上高架，到 Semantan 大约 4 分钟。
- 数据：Prasarana 的 GTFS（data.gov.my，CC BY 4.0）和 OpenStreetMap（ODbL），由 `scripts/` 里的 Node 脚本预处理成静态 JSON。
- 没有 Cesium ion token 时会退回平面 OSM 底图；加上 token（只允许本站网址使用）后会有地形和 OSM 3D 建筑。
