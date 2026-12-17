// Camera framing maths in a local east-north-up frame (metres). No Cesium.

export type V3 = [number, number, number];

/** Part of the picture that may hold the points, in -1..1 coordinates (left/bottom = -1). Leaves room for panels. */
export interface Frame { left: number; right: number; bottom: number; top: number }

const RAD = Math.PI / 180;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Camera axes for a heading (clockwise from north) and pitch (negative looks down). */
export function cameraAxes(headingDeg: number, pitchDeg: number): { right: V3; up: V3; forward: V3 } {
  const h = headingDeg * RAD; const p = pitchDeg * RAD;
  return {
    right: [Math.cos(h), -Math.sin(h), 0],
    up: [-Math.sin(h) * Math.sin(p), -Math.cos(h) * Math.sin(p), Math.cos(p)],
    forward: [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), Math.sin(p)],
  };
}

/**
 * Closest camera position that keeps every point inside the frame while looking along a fixed heading and pitch.
 * Closed form: each axis needs a distance t with max(a_i - hi*z_i) - min(a_i - lo*z_i) <= (hi - lo) * t.
 */
export function fitView(points: V3[], headingDeg: number, pitchDeg: number, fovX: number, fovY: number, frame: Frame): V3 {
  const { right, up, forward } = cameraAxes(headingDeg, pitchDeg);
  const axis = (dir: V3, lo: number, hi: number) => {
    let a = -Infinity; let b = Infinity;
    for (const p of points) {
      const z = dot(p, forward); const v = dot(p, dir);
      a = Math.max(a, v - hi * z);
      b = Math.min(b, v - lo * z);
    }
    return { t: (a - b) / (hi - lo), centre: (t: number) => (a - hi * t + b - lo * t) / 2 };
  };
  const tx = Math.tan(fovX / 2); const ty = Math.tan(fovY / 2);
  const ax = axis(right, frame.left * tx, frame.right * tx);
  const ay = axis(up, frame.bottom * ty, frame.top * ty);
  const t = Math.max(ax.t, ay.t);
  const cx = ax.centre(t); const cy = ay.centre(t);
  return [0, 1, 2].map((k) => right[k] * cx + up[k] * cy - forward[k] * t) as V3;
}

/** Where a point lands in the picture (-1..1), or null when it is behind the camera. */
export function project(point: V3, camera: V3, headingDeg: number, pitchDeg: number, fovX: number, fovY: number): [number, number] | null {
  const { right, up, forward } = cameraAxes(headingDeg, pitchDeg);
  const d: V3 = [point[0] - camera[0], point[1] - camera[1], point[2] - camera[2]];
  const z = dot(d, forward);
  if (z <= 0) return null;
  return [dot(d, right) / z / Math.tan(fovX / 2), dot(d, up) / z / Math.tan(fovY / 2)];
}

/**
 * Field of view for a map of this shape (it applies to the longer side, as in Cesium): 60 degrees across, but no more
 * than 42 up and down. On the near-square map of a phone a wider lens shrinks the skyline and fills half the picture
 * with the ground in front of the camera.
 */
export function lens(width: number, height: number): number {
  const across = Math.min(Math.tan(30 * RAD), (Math.tan(21 * RAD) * width) / height);
  return 2 * Math.atan(width >= height ? across : (across * height) / width);
}

/** Horizontal and vertical field of view of a Cesium perspective frustum, whose fov applies to the longer side. */
export function fieldOfView(fov: number, width: number, height: number): [number, number] {
  const other = (ratio: number) => 2 * Math.atan(Math.tan(fov / 2) * ratio);
  return width >= height ? [fov, other(height / width)] : [other(width / height), fov];
}

/** Compass bearing (degrees) from one lon/lat to another; flat-earth, fine over a city. */
export function bearing(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const e = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * RAD);
  return (Math.atan2(e, lat2 - lat1) / RAD + 360) % 360;
}

/** Flat-earth distance in metres between two lon/lat points. */
export function groundDistance(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const m = 111320;
  return Math.hypot((lon2 - lon1) * m * Math.cos(((lat1 + lat2) / 2) * RAD), (lat2 - lat1) * m);
}

/** Signed smallest turn from angle a to b in degrees (-180..180). */
export function turn(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/**
 * Keep a view from looking straight along a track: if it is within `min` degrees of the track's axis, turn it out to
 * `min` on the side it is on. `side` (-1 or 1) is the side used last; it only flips once the view is clearly across.
 */
export function offAxis(headingDeg: number, axisDeg: number, min: number, side: number): { headingDeg: number; side: number } {
  const d = ((((headingDeg - axisDeg + 90) % 180) + 180) % 180) - 90; // angle to the axis, -90..90
  const now = Math.abs(d) < min / 2 && side ? side : d < 0 ? -1 : 1;
  return Math.abs(d) >= min && Math.sign(d) === now ? { headingDeg, side: now } : { headingDeg: headingDeg - d + now * min, side: now };
}
