# Demo script (about 2 minutes)

Before recording: use a 1920×1080 browser window, set Map options > Graphics to High, and open each link once so the tiles are cached. Keep the browser in front, because background windows are slowed down.

| Time | Open or click | Say |
| --- | --- | --- |
| 0:00 | [Morning, from Pasar Seni to Semantan](https://noowxela.github.io/public-transport/?t=2026-12-17T08:12&from=KG16&to=KG14) | "This is the MRT Kajang Line in Kuala Lumpur: 29 stations, about nine kilometres in tunnel. The trains move to the published timetable, not live positions." |
| 0:12 | Point along the strip under the map | "Underneath is the same line from the side: the tunnel under the city, the viaducts, and where every train is now." |
| 0:25 | Press 300×, then drag the day curve to the evening and back | "Everything runs on the Cesium clock. The curve shows how many trains run through the day, and the map turns from day to night with it." |
| 0:45 | Tunnels, then Your ride | "I make the globe translucent so you can see the tunnel stations under the streets." |
| 0:55 | Ride the 08:16 (or whichever train the button names) | "The panel lists the next three trains between any two stations. I'll ride this one." |
| 1:05 | Zoom and orbit while the train climbs; press 10× if it takes long | "The camera travels with the train and keeps the skyline behind it, but I can still zoom and orbit. Here we climb from the tunnel to the viaduct." |
| 1:30 | [Evening ride](https://noowxela.github.io/public-transport/?t=2026-12-17T20:30&from=KG14&to=KG10&commute=1) | "At night a custom shader lights the windows, using OpenStreetMap building types and heights." |
| 1:45 | The README architecture diagram | "A Node pipeline joins GTFS and OpenStreetMap into one static file, so the site needs no server. Depths and heights are approximate." |
| 1:55 | End on Whole line | "The code is open source, and the next step is adding more lines." |

## Questions to prepare for

- Why `SampledProperty` of distance instead of positions? The cars bend along the track and stay on it between samples.
- How is the timetable turned into trips? Frequencies are expanded by headway, then shifted from one template per direction.
- Why does the shader compute in a local frame? Single-precision Earth coordinates make the pattern shake.
- How do the views fit any window? A closed-form solve finds the closest camera that keeps every station inside the free part of the map.
- What happens if ion fails? The app shows a notice and uses a flat OpenStreetMap map.
- What would you change in a Sandcastle example? Cesium asks for familiarity with Sandcastle, so have one small example ready.
