// Low-precision solar position (about 0.1°, fine for lighting) and day/night helpers. No Cesium.

const rad = Math.PI / 180;

/** Sun elevation and azimuth (degrees, azimuth clockwise from north) for a UTC time in ms at lat/lon. */
export function solarPosition(ms: number, latDeg: number, lonDeg: number): { elevation: number; azimuth: number } {
  const d = ms / 86400000 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = 18.697374558 + 24.06570982441908 * d;
  const ha = ((gmst * 15 + lonDeg) * rad) - ra;
  const lat = latDeg * rad;
  const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(ha));
  return { elevation: el / rad, azimuth: ((az / rad) + 360) % 360 };
}

export function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 0 in daylight, 1 at night; windows switch on through civil twilight. */
export function nightFactor(elevationDeg: number) {
  return 1 - smoothstep(-5, 3, elevationDeg);
}

export interface ImageryLook { brightness: number; gamma: number; saturation: number; contrast: number }

/**
 * Satellite imagery for a night factor. By day it is lifted (the tiles around the city are dark and dull); at
 * night it loses its colour and a navy veil (see NIGHT_VEIL in environment.ts) goes over it, so that the lit windows
 * and the line are the bright things on the map.
 */
export function imageryLook(night: number): ImageryLook {
  const mix = (day: number, dark: number) => day + (dark - day) * night;
  return { brightness: mix(1.25, 0.75), gamma: mix(1.2, 1.25), saturation: mix(1.1, 0), contrast: mix(1.08, 1.15) };
}

/** Unit vector towards the sun in local east-north-up coordinates. */
export function sunEnu(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const el = elevationDeg * rad; const az = azimuthDeg * rad;
  return [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
}
