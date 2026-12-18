// Which way to look at a ride: the line runs left to right like the strip under the map, with the skyline behind it
// whenever the direction allows. Pure maths; src/cesium/views.ts turns it into a camera.
import type { LineData } from './types';
import { bearing, groundDistance, turn, type Frame } from './fit';
import type { Rect } from './labels';

export interface Spot { lon: number; lat: number; /** metres above the ellipsoid */ h: number }
export interface View { points: Spot[]; headingDeg: number; pitchDeg: number; /** share of the map's height kept for the skyline */ sky: number }
/** Boxes over the map in px: the sign top left, the clock top right, the buttons at the bottom. */
export interface Panels { w: number; h: number; sign: Rect | null; clock: Rect | null; foot: number }

/** Between the Petronas Towers, KL Tower and Merdeka 118. */
export const SKYLINE = { lon: 101.712, lat: 3.15 };
/** Ground near the line is 20 to 70 m above the ellipsoid; good enough to aim the first view before terrain loads. */
const GROUND = 40;
/** Short rides get their neighbours in the picture too. */
const MIN_STATIONS = 6;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Free parts of the map to put a view in: beside the clock, or below it. Whichever lets the camera come closer wins. */
export function freeFrames({ w, h, sign, clock, foot }: Panels, sky: number): Frame[] {
  const side = Math.max(34, w * 0.1); // room for the names at both ends
  const bottom = h - foot - 24;
  const signEnd = sign ? sign.y + sign.h : 0;
  const px = (left: number, right: number, top: number): Frame => {
    const y = Math.min(Math.max(top, h * sky), bottom - 60);
    return { left: (2 * left) / w - 1, right: (2 * right) / w - 1, top: 1 - (2 * y) / h, bottom: 1 - (2 * bottom) / h };
  };
  const out = [px(side, w - side, Math.max(signEnd, clock ? clock.y + clock.h : 0) + 40)];
  if (clock && clock.x - side > 200) out.push(px(side, clock.x - 24, signEnd + 30));
  return out;
}

/** Stations to show for a ride, in line order: the ride itself plus neighbours, city side first. */
export function rideSpan(count: number, i: number, j: number, min = MIN_STATIONS): [number, number] {
  let lo = Math.min(i, j); let hi = Math.max(i, j);
  for (let k = 0; hi - lo + 1 < Math.min(min, count); k++) {
    if ((k % 2 === 0 && hi < count - 1) || lo === 0) hi++; else lo--;
  }
  return [lo, hi];
}

/** Look across the track from a to b, turned towards the skyline by at most `swing` degrees. */
export function lookAlong(a: { lon: number; lat: number }, b: { lon: number; lat: number }, portrait = false, swing = 65): { headingDeg: number; pitchDeg: number } {
  const across = bearing(a.lon, a.lat, b.lon, b.lat) - 90;
  const mid = { lon: (a.lon + b.lon) / 2, lat: (a.lat + b.lat) / 2 };
  const near = groundDistance(mid.lon, mid.lat, SKYLINE.lon, SKYLINE.lat) < 1200;
  const t = near ? Math.min(45, swing) : clamp(turn(across, bearing(mid.lon, mid.lat, SKYLINE.lon, SKYLINE.lat)), -swing, swing);
  // low over a short city ride, higher for a long one so that hills and haze do not swallow the far end
  const km = groundDistance(a.lon, a.lat, b.lon, b.lat) / 1000;
  const long = clamp(Math.log(Math.max(km, 1) / 5.5) / Math.log(46 / 5.5), 0, 1);
  return { headingDeg: (across + t + 360) % 360, pitchDeg: -(13.2 + 27 * long + (portrait ? 3.3 : 0)) };
}

const spot = (s: LineData['stations'][number]): Spot => ({ lon: s.lon, lat: s.lat, h: GROUND + s.height });

/** The chosen ride in its part of the city. */
export function rideView(line: LineData, from: string, to: string, portrait = false): View {
  const at = (id: string) => Math.max(0, line.stations.findIndex((s) => s.id === id));
  const [lo, hi] = rideSpan(line.stations.length, at(from), at(to));
  const look = lookAlong(line.stations[lo], line.stations[hi], portrait);
  return { points: line.stations.slice(lo, hi + 1).map(spot), ...look, sky: 0.32 };
}

/** One station from close by, seen across the tracks; `span` is how much track either side stays in the picture. */
export function stationView(line: LineData, id: string, portrait = false, span = 260, pitchDeg = -22, ground = GROUND): View {
  const i = Math.max(0, line.stations.findIndex((s) => s.id === id));
  const s = line.stations[i];
  const a = line.stations[Math.max(0, i - 1)]; const b = line.stations[Math.min(line.stations.length - 1, i + 1)];
  const { headingDeg } = lookAlong(a, b, portrait, 35);
  const along = (bearing(a.lon, a.lat, b.lon, b.lat) * Math.PI) / 180;
  const at = (m: number): Spot => ({ lon: s.lon + (Math.sin(along) * m) / (111320 * Math.cos((s.lat * Math.PI) / 180)), lat: s.lat + (Math.cos(along) * m) / 110570, h: ground + s.height });
  return { points: [at(-span), at(0), at(span)], headingDeg, pitchDeg, sky: 0.45 };
}

/**
 * The featured station close up: the whole station and its street fill the picture, looking only a little down.
 * Close up, a guessed ground height shows, so pass the real one once the terrain is known.
 */
export function featuredView(line: LineData, id: string, portrait = false, ground = GROUND): View {
  return stationView(line, id, portrait, 110, -16, ground);
}

/** Every station, with the line running left to right like the strip. */
export function wholeLineView(line: LineData): View {
  const a = line.stations[0]; const b = line.stations[line.stations.length - 1];
  return { points: line.stations.map(spot), headingDeg: (bearing(a.lon, a.lat, b.lon, b.lat) - 90 + 360) % 360, pitchDeg: -48, sky: 0.16 };
}

/** The seven tunnel stations seen through the ground. */
export function tunnelView(line: LineData): View {
  const under = line.stations.filter((s) => s.kind === 'underground');
  const a = under[0]; const b = under[under.length - 1];
  return { points: under.map(spot), headingDeg: (bearing(a.lon, a.lat, b.lon, b.lat) - 90 - 20 + 360) % 360, pitchDeg: -40, sky: 0.2 };
}
