# Time controls

The `Time` box shows the map clock in Malaysia time, lets the visitor pick a date and a time of day, play or pause the clock, change speed (1×, 10×, 60×, 300×) and jump back to now. Trains and the next-train list follow this clock.

## Sub-features

- `time-date` changes the service day.
- `time-slider` moves the time of day.
- `time-play` pauses and resumes the clock.
- `time-speed` changes playback speed.
- `time-now` returns to the live clock (`Go to now`).

## How to get to it (user POV)

- The `Time` box is at the top right (on phones, tap the time chip).

## Driving it with verify-web

Preconditions:

- The instance is healthy and the map has loaded.

- **Pause.** Run `$V browser click 'button[aria-label=Pause]'`. The button becomes `Play` and the clock stops.
- **Speed.** Run `$V browser click '[aria-label="Playback speed"] button:nth-of-type(3)'` (10×). It becomes `aria-pressed=true`.
- **Slider.** Run `$V browser fill 'input[aria-label="Time of day"]' ...` is not reliable for range inputs; instead set it with `$V browser eval` only to read, and drag is not supported by the driver. Use keyboard: focus the slider and press arrow keys, then read `aria-valuetext`.
- **Proof.** Run `$V browser aria 'section[aria-label=Time]'` and `$V browser screenshot time-controls`.

## Gotchas

- The clock starts at the current MYT time and runs; read values immediately after the action.
- Changing the date to a day outside the feed validity shows the feed's own service pattern.
- Range inputs do not respond to `fill`; use arrow keys after focusing.
