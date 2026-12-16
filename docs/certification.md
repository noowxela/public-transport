# MRT Kajang Line in 3D: Cesium Certified Developer submission

Live: https://noowxela.github.io/public-transport/ · Code: https://github.com/noowxela/public-transport (MIT)

## Goal

Transit maps flatten a line that is not flat. The MRT Kajang Line in Kuala Lumpur runs about 51 km and 29 stations, with about 9 km underground through the city centre and most of the rest on a viaduct. This project shows the line at its approximate height in the real city, with trains moving to the published timetable, and lets you ride between any two stations.

The default ride, Muzium Negara to Semantan, is the reason for using 3D: in four minutes the train leaves a deep station, climbs a portal ramp and comes out on a viaduct.

## Result

![Night overview](screenshots/overview-night.jpg)
![Riding on the viaduct](screenshots/ride-viaduct.jpg)
![Underground section](screenshots/underground.jpg)
![Phone layout](screenshots/phone.jpg)

- The whole alignment is placed on Cesium World Terrain: tunnels, cut-and-cover, portal ramps and viaduct.
- Trains follow the GTFS timetable for any date and time, up to 300× speed.
- A ride planner shows the next three trains between two stations. The camera follows the chosen train while the user keeps zoom and orbit control.
- It works on desktop and phones, and falls back to a flat OpenStreetMap map without an ion token.

## Cesium features used

| Requirement | Where it is |
| --- | --- |
| Time-dynamic data and animation | GTFS frequencies become trips. Each trip is a `SampledProperty` of distance over time, driven by the Cesium clock (`src/cesium/trains.ts`) |
| Advanced camera control | Chase camera in a frame attached to the train with `lookAtTransform`, underground navigation with globe translucency (`src/cesium/follow.ts`, `src/cesium/viewer.ts`) |
| API integration | GTFS from data.gov.my, track levels from OpenStreetMap Overpass, terrain, imagery and buildings from Cesium ion |
| Metadata styling | Building type and estimated height from OSM Buildings drive a `CustomShader` that draws facades and lit windows (`src/cesium/city.ts`) |
| Intuitive UI | Ride planner, station and train cards, time bar, graphics presets |

## How it was built

1. **Data pipeline (Node).** Joins the GTFS shape and stops with OSM `tunnel`, `bridge` and `layer` tags, turns the tags into approximate heights, smooths the ramps and writes one static `line.json`.
2. **Geometry.** Terrain heights are sampled along the line. The viaduct is swept custom geometry, and rails and sleepers stream in near the camera.
3. **Trains.** Four glTF cars are placed by distance along the track and oriented between their bogies, so the set bends on curves.
4. **Performance.** Rendering on request, level of detail for trains and track, three graphics presets and an automatic choice.

The architecture diagram and source layout are in the [README](../README.md#architecture).

## Problems solved

- **The line sat below the ground.** Heights were sampled before the terrain provider was ready. The viewer now waits for terrain first.
- **Window patterns swam as the camera moved.** The facade grid is computed in a local frame from a matrix built in double precision on the CPU.
- **The follow camera took control away.** The camera keeps the user's own offset from the train each frame, so zoom and orbit still work. Dragging the map lets go.
- **The night map was nearly black.** Imagery dimming now depends on camera height, and the sky darkens with the sun.

## Quality

- Unit tests cover the pipeline, timetable, ride search for every ordered pair of stations, sun position and geometry. CI runs tests and a production build on each pull request.
- Errors are handled for missing tokens, failed ion assets, shader failures and a stopped render loop.
- Time per frame at 1280×800 on an Apple M4 Pro, riding near Semantan at night: Low 5.9 ms, Balanced 6.6 ms, High 14.3 ms. Measured on 16 December 2026 as the average of 40 forced renders with a GPU read-back, in one browser on one machine.

## Limits

- Trains are simulated from the timetable. They are not live positions.
- Tunnel depths and viaduct heights are approximations from OSM tags, not survey data.
- The feed gives each direction one travel-time pattern, so running times do not vary by time of day.
- Facades and the train model are illustrative.

## Next steps

- Add the Putrajaya Line and a line switcher. The pipeline already takes a config per line; the web app still loads one line.
- Show transfers between lines.

## Data

GTFS: Prasarana Malaysia Berhad via data.gov.my (CC BY 4.0). Track levels: OpenStreetMap contributors (ODbL). Terrain, buildings and imagery: Cesium ion. Not affiliated with Prasarana, Rapid KL or MRT Corp.
