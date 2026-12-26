# Ride planner and riding

A visitor picks a start and destination station, sees the next trains between them at the map's time, rides one, watches the train on the map and in the side strip, and ends the ride.

## Sub-features

- `ride-choose` changes From / To and updates the next trains.
- `ride-swap` swaps start and destination.
- `ride-pick-train` selects one of the next trains (radio list).
- `ride-start` starts the ride with "Ride the HH:MM"; the panel switches to the ride status and the app gets `data-riding`.
- `ride-follow` toggles "Following the train" / "Follow the train".
- `ride-end` ends the ride with `End ride` (or `Done` after arrival) and returns to the chooser with the same pair.
- `ride-remember` saves the chosen pair in `localStorage` (`pt.commute.kajang`) and restores it on reload.

## How to get to it (user POV)

- Open the app. The `Your ride` panel is on the left (bottom sheet on phones).
- Pick a station on the line strip, then choose `Start here` or `Go here`.

## Driving it with verify-web

Preconditions:

- The instance is healthy (`doctor` ok). `$V browser goto` has finished loading the map.

- **Before.** Run `$V browser screenshot ride-01-before` and `$V browser aria 'section[aria-label="Your ride"]'`.
- **Choose.** Run `$V browser select 'select[aria-label=From]' KG09` and `$V browser select 'select[aria-label=To]' KG18A`. The selects show Bandar Utama and Bukit Bintang; the `Next trains` list shows departures → arrivals with minutes to wait; `button.go` reads `Ride the HH:MM`. Run `$V browser screenshot ride-02-chosen`.
- **Swap.** Run `$V browser click 'button[aria-label="Swap start and destination"]'`. From and To exchange.
- **Ride.** Run `$V browser click 'section[aria-label="Your ride"] button.go'`, wait about 4 s. The panel shows the ride status (e.g. "Stopped at …", "Leaves HH:MM, in …"), `End ride`, and `$V browser eval "document.querySelector('.app').dataset.riding"` is `"true"`. Run `$V browser screenshot ride-03-riding`.
- **Saved pair.** Run `$V browser eval "localStorage.getItem('pt.commute.kajang')"`. It contains the chosen from/to ids.
- **End.** Run `$V browser click 'section[aria-label="Your ride"] button.solid'`. The chooser returns with the same From / To. Run `$V browser screenshot ride-04-ended`.

## Gotchas

- Departure times depend on the current MYT time and the timetable. Assert the label shape, not a fixed time. Late at night there may be no more trains; the ride button is then disabled.
- Picking the station that is already the other end swaps the two.
- Station ids skip some numbers (no KG11, KG19, …); use ids from the `From` options (`$V browser eval "[...document.querySelector('select[aria-label=From]').options].map(o=>o.value)"`).
- The ride clock runs in real time at 1×; status text changes while you take screenshots.
