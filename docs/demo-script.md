# Demo script (about 2 minutes)

Before recording: use a 1920×1080 browser window, set Graphics to High, and open each link once so the tiles are cached. Keep the browser in front, because background windows are slowed down.

| Time | Open or click | Say |
| --- | --- | --- |
| 0:00 | [Morning overview](https://noowxela.github.io/public-transport/?t=2026-12-17T08:20&speed=60) | "This is the MRT Kajang Line in Kuala Lumpur: 29 stations and about 51 kilometres. The trains move to the published timetable, not live positions." |
| 0:15 | Press 300×, then 1× | "Everything runs on the Cesium clock, so I can move through the day and see the morning peak." |
| 0:30 | Underground section | "About nine kilometres are in tunnel. I make the globe translucent so you can see the tunnels under the streets." |
| 0:45 | From Muzium Negara, To Semantan, then Ride the next train | "The planner lists the next three trains between any two stations. I'll ride this one." |
| 1:00 | Zoom and orbit while the train climbs | "The camera is attached to the train, but I can still zoom and orbit. Here we climb from the tunnel to the viaduct." |
| 1:25 | [Evening ride](https://noowxela.github.io/public-transport/?t=2026-12-17T20:30&from=KG14&to=KG10&commute=1) | "At night the sky and map darken, and a custom shader lights the building windows using OpenStreetMap building types." |
| 1:45 | The README architecture diagram | "A Node pipeline joins GTFS and OpenStreetMap into one static file, so the site needs no server. Depths and heights are approximate." |
| 1:55 | End on the overview | "The code is open source, and the next step is adding more lines." |

## Questions to prepare for

- Why `SampledProperty` of distance instead of positions? The cars bend along the track and stay on it between samples.
- How is the timetable turned into trips? Frequencies are expanded by headway, then shifted from one template per direction.
- Why does the shader compute in a local frame? Single-precision Earth coordinates make the pattern shake.
- What happens if ion fails? The app shows a notice and uses a flat OpenStreetMap map.
- What would you change in a Sandcastle example? Cesium asks for familiarity with Sandcastle, so have one small example ready.
