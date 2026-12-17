# MRT Kajang Line in 3D: Cesium Certified Developer submission

Live: https://noowxela.github.io/public-transport/ · Code: https://github.com/noowxela/public-transport (MIT)

## Goal

Transit maps flatten a line that is not flat. The MRT Kajang Line in Kuala Lumpur runs about 51 km and 29 stations, with about 9 km underground through the city centre and most of the rest on a viaduct. This project shows the line at its approximate height in the real city, with trains moving to the published timetable, and lets you ride between any two stations.

The ride from Pasar Seni to Semantan is the reason for using 3D: in eight minutes the train leaves a deep station, climbs a portal ramp and comes out on a viaduct with the skyline behind it. The panel under the map shows the same line from the side, so the height is readable at a glance.

## Result

![The city in the morning with the chosen ride in yellow and the line from the side underneath](screenshots/overview-day.jpg)
![Riding on the viaduct with the skyline behind the train](screenshots/ride-viaduct.jpg)
![The same ride at night](screenshots/ride-night.jpg)
![The tunnel stations seen through the ground](screenshots/underground.jpg)
![On a phone: choosing a ride, riding by day and at night](screenshots/phone.jpg)

- The whole alignment is placed on Cesium World Terrain: tunnels, cut-and-cover, portal ramps and viaduct.
- Trains follow the GTFS timetable for any date and time, up to 300× speed.
- The panel shows the next three trains between two stations. The camera follows the chosen train while the user keeps zoom and orbit control.
- A side view of the line shows tunnels, viaducts and every running train, and works as the station picker.
- The page and the map turn from day to night with the map's clock.
- It works on desktop and phones, and falls back to a flat OpenStreetMap map without an ion token.

## Cesium features used

| Requirement | Where it is |
| --- | --- |
| Time-dynamic data and animation | GTFS frequencies become trips. Each trip is a `SampledProperty` of distance over time, driven by the Cesium clock (`src/cesium/trains.ts`) |
| Advanced camera control | Chase camera in a frame that travels with the train and turns towards the skyline (`src/cesium/follow.ts`); views framed for any window size (`src/lib/fit.ts`); underground navigation with globe translucency (`src/cesium/viewer.ts`) |
| API integration | GTFS from data.gov.my, track levels from OpenStreetMap Overpass, terrain, imagery and buildings from Cesium ion |
| Metadata styling | Building type and estimated height from OSM Buildings drive a `CustomShader` that draws facades and lit windows (`src/cesium/city.ts`) |
| Custom materials | A polyline shader draws the route with casing, tunnel dashes and the chosen ride (`src/cesium/route.ts`) |
| Intuitive UI | Ride panel, side view of the line, station flags that never overlap, day curve as time slider, graphics presets |

## How it was built

1. **Data pipeline (Node).** Joins the GTFS shape and stops with OSM `tunnel`, `bridge` and `layer` tags, turns the tags into approximate heights, smooths the ramps and writes one static `line.json`.
2. **Geometry.** Terrain heights are sampled along the line. The viaduct is swept custom geometry, and rails and sleepers stream in near the camera.
3. **Trains.** Four glTF cars are placed by distance along the track and oriented between their bogies, so the set bends on curves.
4. **Interface.** React draws one panel under the map. The side view, the camera framing and the placement of station names are plain functions with unit tests.
5. **Performance.** Rendering on request, level of detail for trains and track, three graphics presets and an automatic choice.

The architecture diagram and source layout are in the [README](../README.md#architecture).

## Problems solved

- **The line sat below the ground.** Heights were sampled before the terrain provider was ready. The viewer now waits for terrain first.
- **Window patterns swam as the camera moved.** The facade grid is computed in a local frame from a matrix built in double precision on the CPU.
- **The follow camera took control away.** The camera keeps the user's own offset from the train each frame, so zoom and orbit still work. Dragging the map lets go.
- **At night the city was flat.** Windows smaller than a pixel averaged into beige blocks. Distant lights now sit on a lattice that coarsens with distance, so far towers are dark with points of light.
- **Buildings blocked the train.** Dissolving a cone between the camera and the train left houses cut in half. Now each building counts as a post with the position and height from the tile's metadata. If the post stands on a line of sight to the train, the whole building fades out, and it comes back once the train has passed.
- **Tunnels looked washed out.** The see-through ground blended over them. The tunnel line is now drawn after the rest of the picture.

## Quality

- Unit tests cover the pipeline, timetable, ride search for every ordered pair of stations, sun position, geometry, the side view, lines of sight, the placement of names, and the camera framing of all 406 rides at three window sizes. CI runs tests and a production build on each pull request.
- Errors are handled for missing tokens, failed ion assets, shader failures and a stopped render loop.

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
