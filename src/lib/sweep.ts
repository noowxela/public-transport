// Pure mesh helpers (no Cesium): sweep a 2D profile along a path of frames, boxes placed along a path,
// with metric texture coordinates. Positions are absolute (ECEF metres) doubles.

export type Vec3 = [number, number, number];
export type Profile = [number, number][];

/** A local frame on a path: o = origin, t = along, y = left, z = up, s = distance along the path (m). */
export interface Frame { o: Vec3; t: Vec3; y: Vec3; z: Vec3; s: number }

export interface Mesh { positions: number[]; normals: number[]; st: number[]; indices: number[] }

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp3 = (a: Vec3, b: Vec3, u: number): Vec3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];

/** WGS84 geodetic surface normal at an ECEF point. */
export function wgs84Up(p: Vec3): Vec3 {
  const a2 = 6378137 ** 2; const b2 = 6356752.314245179 ** 2;
  return normalize([p[0] / a2, p[1] / a2, p[2] / b2]);
}

export const emptyMesh = (): Mesh => ({ positions: [], normals: [], st: [], indices: [] });
export const vertexCount = (m: Mesh) => m.positions.length / 3;

/** Orthonormal frame from an origin, a travel direction and an approximate up vector. */
export function frameFrom(o: Vec3, dir: Vec3, upHint: Vec3, s = 0): Frame {
  const t = normalize(dir);
  const z = normalize(sub(upHint, scale(t, dot(upHint, t))));
  return { o, t, y: cross(z, t), z, s };
}

/** Frames along a polyline; tangents average the neighbouring segments so sweeps mitre at corners. */
export function makeFrames(points: Vec3[], upAt: (p: Vec3) => Vec3 = wgs84Up, s0 = 0): Frame[] {
  const out: Frame[] = [];
  let s = s0;
  for (let i = 0; i < points.length; i++) {
    if (i > 0) s += len(sub(points[i], points[i - 1]));
    const a = points[Math.max(0, i - 1)]; const b = points[Math.min(points.length - 1, i + 1)];
    let d = sub(b, a);
    if (len(d) < 1e-9) d = out.length ? out[out.length - 1].t : [1, 0, 0];
    out.push(frameFrom(points[i], d, upAt(points[i]), s));
  }
  return out;
}

/** Index of the last frame with s <= d (clamped to [0, n-2]). */
function segmentAt(frames: Frame[], d: number) {
  let lo = 0; let hi = frames.length - 1;
  if (d <= frames[0].s) return 0;
  if (d >= frames[hi].s) return Math.max(0, hi - 1);
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].s <= d) lo = mid; else hi = mid; }
  return lo;
}

/** Interpolated frame at distance d (clamped to the path). */
export function frameAt(frames: Frame[], d: number): Frame {
  if (frames.length === 1) return frames[0];
  const i = segmentAt(frames, d);
  const a = frames[i]; const b = frames[i + 1];
  const u = Math.min(1, Math.max(0, (d - a.s) / (b.s - a.s || 1)));
  const f = frameFrom(lerp3(a.o, b.o, u), lerp3(a.t, b.t, u), lerp3(a.z, b.z, u), a.s + (b.s - a.s) * u);
  return f;
}

/** Frames between s0 and s1: interpolated ends plus every original frame in between. */
export function sliceFrames(frames: Frame[], s0: number, s1: number): Frame[] {
  const out = [frameAt(frames, s0)];
  for (const f of frames) if (f.s > s0 + 1e-6 && f.s < s1 - 1e-6) out.push(f);
  out.push(frameAt(frames, s1));
  return out;
}

export interface SweepOptions {
  /** connect the last profile point back to the first */
  closed?: boolean;
  /** shared vertices with averaged normals (round shapes) instead of flat faces */
  smooth?: boolean;
  /** metres per texture repeat */
  texSize?: number;
  /** fan-triangulated end caps (profile must be convex) */
  caps?: boolean;
}

/**
 * Sweep a profile along frames into mesh. Profile points are (u, v) = (left, up) offsets in each frame and
 * must be counter-clockwise in (u, v) so (dv, -du) points outwards. Texture s runs along the path, t around
 * the profile, both in units of texSize metres.
 */
export function sweep(mesh: Mesh, frames: Frame[], profile: Profile, opts: SweepOptions = {}): Mesh {
  const { closed = false, smooth = false, texSize = 4, caps = false } = opts;
  const n = profile.length;
  const edges: [number, number][] = [];
  for (let j = 0; j < n - 1; j++) edges.push([j, j + 1]);
  if (closed) edges.push([n - 1, 0]);
  const edgeNormal = edges.map(([a, b]) => {
    const du = profile[b][0] - profile[a][0]; const dv = profile[b][1] - profile[a][1];
    const l = Math.hypot(du, dv) || 1;
    return [dv / l, -du / l] as [number, number];
  });
  // Columns: one (u, v, nu, nv, perimeter) entry per vertex column across the profile.
  const cols: { u: number; v: number; nu: number; nv: number; p: number }[] = [];
  const quads: [number, number][] = [];
  if (smooth) {
    let p = 0;
    for (let j = 0; j < n; j++) {
      if (j > 0) p += Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]);
      const adj = edges.map((e, k) => (e[0] === j || e[1] === j ? edgeNormal[k] : null)).filter((x): x is [number, number] => !!x);
      const nu = adj.reduce((s, x) => s + x[0], 0); const nv = adj.reduce((s, x) => s + x[1], 0);
      const l = Math.hypot(nu, nv) || 1;
      cols.push({ u: profile[j][0], v: profile[j][1], nu: nu / l, nv: nv / l, p });
    }
    if (closed) {
      // duplicate the seam column so the texture wraps cleanly
      const last = Math.hypot(profile[0][0] - profile[n - 1][0], profile[0][1] - profile[n - 1][1]);
      cols.push({ ...cols[0], p: cols[n - 1].p + last });
    }
    for (let j = 0; j < cols.length - 1; j++) quads.push([j, j + 1]);
  } else {
    let p = 0;
    edges.forEach(([a, b], k) => {
      const l = Math.hypot(profile[b][0] - profile[a][0], profile[b][1] - profile[a][1]);
      const [nu, nv] = edgeNormal[k];
      cols.push({ u: profile[a][0], v: profile[a][1], nu, nv, p });
      cols.push({ u: profile[b][0], v: profile[b][1], nu, nv, p: p + l });
      quads.push([cols.length - 2, cols.length - 1]);
      p += l;
    });
  }
  const base = vertexCount(mesh);
  const nc = cols.length;
  for (const f of frames) {
    for (const c of cols) {
      const P = add(f.o, add(scale(f.y, c.u), scale(f.z, c.v)));
      const N = normalize(add(scale(f.y, c.nu), scale(f.z, c.nv)));
      mesh.positions.push(P[0], P[1], P[2]);
      mesh.normals.push(N[0], N[1], N[2]);
      mesh.st.push(f.s / texSize, c.p / texSize);
    }
  }
  for (let i = 0; i < frames.length - 1; i++) {
    for (const [a, b] of quads) {
      const a0 = base + i * nc + a; const b0 = base + i * nc + b;
      const a1 = a0 + nc; const b1 = b0 + nc;
      mesh.indices.push(a0, b0, b1, a0, b1, a1);
    }
  }
  if (caps && frames.length > 1) {
    for (const [f, sign] of [[frames[0], -1], [frames[frames.length - 1], 1]] as const) {
      const cb = vertexCount(mesh);
      const N = scale(f.t, sign);
      for (const [u, v] of profile) {
        const P = add(f.o, add(scale(f.y, u), scale(f.z, v)));
        mesh.positions.push(P[0], P[1], P[2]);
        mesh.normals.push(N[0], N[1], N[2]);
        mesh.st.push(u / texSize, v / texSize);
      }
      for (let j = 1; j < n - 1; j++) mesh.indices.push(cb, cb + j, cb + j + 1);
    }
  }
  return mesh;
}

/** A box of size [along, across, height] centred at (along, u, v) offsets in frame f. */
export function box(mesh: Mesh, f: Frame, size: Vec3, offset: Vec3 = [0, 0, 0], texSize = 4): Mesh {
  const [L, W, H] = size;
  const c = add(f.o, add(scale(f.t, offset[0]), add(scale(f.y, offset[1]), scale(f.z, offset[2]))));
  const a: Frame = { ...f, o: add(c, scale(f.t, -L / 2)), s: f.s - L / 2 };
  const b: Frame = { ...f, o: add(c, scale(f.t, L / 2)), s: f.s + L / 2 };
  const rect: Profile = [[-W / 2, -H / 2], [W / 2, -H / 2], [W / 2, H / 2], [-W / 2, H / 2]];
  return sweep(mesh, [a, b], rect, { closed: true, caps: true, texSize });
}

/** Distances from s0 to s1 (inclusive of s0) every step metres, aligned to multiples of step. */
export function stations(s0: number, s1: number, step: number): number[] {
  const out: number[] = [];
  for (let s = Math.ceil(s0 / step) * step; s <= s1 + 1e-9; s += step) out.push(s);
  return out;
}

export function circleProfile(r: number, n: number): Profile {
  return Array.from({ length: n }, (_, k) => [Math.cos((k / n) * 2 * Math.PI) * r, Math.sin((k / n) * 2 * Math.PI) * r] as [number, number]);
}

/** Signed area in (u, v); positive = counter-clockwise. */
export function profileArea(p: Profile): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i]; const [x1, y1] = p[(i + 1) % p.length]; a += x0 * y1 - x1 * y0; }
  return a / 2;
}

export function toTyped(m: Mesh) {
  return {
    positions: new Float64Array(m.positions),
    normals: new Float32Array(m.normals),
    st: new Float32Array(m.st),
    indices: vertexCount(m) > 65535 ? new Uint32Array(m.indices) : new Uint16Array(m.indices),
  };
}
