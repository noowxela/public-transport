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

const A2 = 6378137 ** 2;
const B2 = 6356752.314245179 ** 2;

/** WGS84 geodetic surface normal at an ECEF point. */
export function wgs84Up(p: Vec3): Vec3 {
  const x = p[0] / A2; const y = p[1] / A2; const z = p[2] / B2;
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

export const emptyMesh = (): Mesh => ({ positions: [], normals: [], st: [], indices: [] });
export const vertexCount = (m: Mesh) => m.positions.length / 3;

/** Orthonormal frame from an origin, a travel direction and an approximate up vector. */
export function frameFrom(o: Vec3, dir: Vec3, upHint: Vec3, s = 0): Frame {
  const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const tx = dir[0] / dl; const ty = dir[1] / dl; const tz = dir[2] / dl;
  const d = upHint[0] * tx + upHint[1] * ty + upHint[2] * tz;
  const zx0 = upHint[0] - tx * d; const zy0 = upHint[1] - ty * d; const zz0 = upHint[2] - tz * d;
  const zl = Math.hypot(zx0, zy0, zz0) || 1;
  const zx = zx0 / zl; const zy = zy0 / zl; const zz = zz0 / zl;
  return {
    o,
    t: [tx, ty, tz],
    y: [zy * tz - zz * ty, zz * tx - zx * tz, zx * ty - zy * tx],
    z: [zx, zy, zz],
    s,
  };
}

/** Frames along a polyline; tangents average the neighbouring segments so sweeps mitre at corners. */
export function makeFrames(points: Vec3[], upAt: (p: Vec3) => Vec3 = wgs84Up, s0 = 0): Frame[] {
  const n = points.length;
  const out: Frame[] = new Array(n);
  let s = s0;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    if (i > 0) {
      const prev = points[i - 1];
      s += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    }
    const a = points[i > 0 ? i - 1 : 0];
    const b = points[i + 1 < n ? i + 1 : n - 1];
    let dx = b[0] - a[0]; let dy = b[1] - a[1]; let dz = b[2] - a[2];
    if (Math.hypot(dx, dy, dz) < 1e-9) {
      if (i > 0) { const pt = out[i - 1].t; dx = pt[0]; dy = pt[1]; dz = pt[2]; }
      else { dx = 1; dy = 0; dz = 0; }
    }
    out[i] = frameFrom(p, [dx, dy, dz], upAt(p), s);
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
  const ds = b.s - a.s;
  const u = ds > 0 ? Math.min(1, Math.max(0, (d - a.s) / ds)) : 0;
  const ox = a.o[0] + (b.o[0] - a.o[0]) * u;
  const oy = a.o[1] + (b.o[1] - a.o[1]) * u;
  const oz = a.o[2] + (b.o[2] - a.o[2]) * u;
  const tx = a.t[0] + (b.t[0] - a.t[0]) * u;
  const ty = a.t[1] + (b.t[1] - a.t[1]) * u;
  const tz = a.t[2] + (b.t[2] - a.t[2]) * u;
  const zx = a.z[0] + (b.z[0] - a.z[0]) * u;
  const zy = a.z[1] + (b.z[1] - a.z[1]) * u;
  const zz = a.z[2] + (b.z[2] - a.z[2]) * u;
  return frameFrom([ox, oy, oz], [tx, ty, tz], [zx, zy, zz], a.s + ds * u);
}

/** Frames between s0 and s1: interpolated ends plus every original frame in between. */
export function sliceFrames(frames: Frame[], s0: number, s1: number): Frame[] {
  const out = [frameAt(frames, s0)];
  let i = segmentAt(frames, s0);
  const n = frames.length;
  const lo = s0 + 1e-6;
  const hi = s1 - 1e-6;
  while (i < n && frames[i].s <= lo) i++;
  while (i < n && frames[i].s < hi) { out.push(frames[i]); i++; }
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
  const ne = closed ? n : n - 1;
  const invTex = 1 / texSize;

  // Flat edge normal arrays
  const eNu = new Float64Array(ne);
  const eNv = new Float64Array(ne);
  const eLen = new Float64Array(ne);
  for (let k = 0; k < ne; k++) {
    const a = k;
    const b = k + 1 < n ? k + 1 : 0;
    const du = profile[b][0] - profile[a][0];
    const dv = profile[b][1] - profile[a][1];
    const l = Math.hypot(du, dv) || 1;
    eLen[k] = l;
    eNu[k] = dv / l;
    eNv[k] = -du / l;
  }

  // Build flat column arrays (u, v, nu, nv, perimeter) and quad index pairs
  const nc = smooth ? (closed ? n + 1 : n) : ne * 2;
  const colU = new Float64Array(nc);
  const colV = new Float64Array(nc);
  const colNu = new Float64Array(nc);
  const colNv = new Float64Array(nc);
  const colP = new Float64Array(nc);
  const nq = smooth ? nc - 1 : ne;
  const quadA = new Int32Array(nq);
  const quadB = new Int32Array(nq);

  if (smooth) {
    let p = 0;
    for (let j = 0; j < n; j++) {
      if (j > 0) p += eLen[j - 1];
      let nu = 0; let nv = 0;
      if (j > 0) { nu += eNu[j - 1]; nv += eNv[j - 1]; }
      else if (closed) { nu += eNu[ne - 1]; nv += eNv[ne - 1]; }
      if (j < ne) { nu += eNu[j]; nv += eNv[j]; }
      const l = Math.hypot(nu, nv) || 1;
      colU[j] = profile[j][0]; colV[j] = profile[j][1];
      colNu[j] = nu / l; colNv[j] = nv / l;
      colP[j] = p * invTex;
    }
    if (closed) {
      colU[n] = colU[0]; colV[n] = colV[0];
      colNu[n] = colNu[0]; colNv[n] = colNv[0];
      colP[n] = (p + eLen[ne - 1]) * invTex;
    }
    for (let j = 0; j < nq; j++) { quadA[j] = j; quadB[j] = j + 1; }
  } else {
    let p = 0;
    for (let k = 0; k < ne; k++) {
      const a = k;
      const b = k + 1 < n ? k + 1 : 0;
      const c0 = k * 2;
      const c1 = c0 + 1;
      colU[c0] = profile[a][0]; colV[c0] = profile[a][1];
      colNu[c0] = eNu[k]; colNv[c0] = eNv[k]; colP[c0] = p * invTex;
      p += eLen[k];
      colU[c1] = profile[b][0]; colV[c1] = profile[b][1];
      colNu[c1] = eNu[k]; colNv[c1] = eNv[k]; colP[c1] = p * invTex;
      quadA[k] = c0; quadB[k] = c1;
    }
  }

  const pos = mesh.positions;
  const nor = mesh.normals;
  const st = mesh.st;
  const idx = mesh.indices;
  const base = pos.length / 3;
  const nf = frames.length;

  for (let i = 0; i < nf; i++) {
    const f = frames[i];
    const ox = f.o[0]; const oy = f.o[1]; const oz = f.o[2];
    const yx = f.y[0]; const yy = f.y[1]; const yz = f.y[2];
    const zx = f.z[0]; const zy = f.z[1]; const zz = f.z[2];
    const fs = f.s * invTex;
    for (let c = 0; c < nc; c++) {
      const u = colU[c]; const v = colV[c];
      pos.push(ox + yx * u + zx * v, oy + yy * u + zy * v, oz + yz * u + zz * v);
      const nu = colNu[c]; const nv = colNv[c];
      const nx = yx * nu + zx * nv;
      const ny = yy * nu + zy * nv;
      const nz = yz * nu + zz * nv;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nor.push(nx / nl, ny / nl, nz / nl);
      st.push(fs, colP[c]);
    }
  }
  for (let i = 0; i < nf - 1; i++) {
    const row = base + i * nc;
    for (let q = 0; q < nq; q++) {
      const a0 = row + quadA[q]; const b0 = row + quadB[q];
      const a1 = a0 + nc; const b1 = b0 + nc;
      idx.push(a0, b0, b1, a0, b1, a1);
    }
  }
  if (caps && nf > 1) {
    for (let end = 0; end < 2; end++) {
      const f = end === 0 ? frames[0] : frames[nf - 1];
      const sign = end === 0 ? -1 : 1;
      const cb = pos.length / 3;
      const ox = f.o[0]; const oy = f.o[1]; const oz = f.o[2];
      const yx = f.y[0]; const yy = f.y[1]; const yz = f.y[2];
      const zx = f.z[0]; const zy = f.z[1]; const zz = f.z[2];
      const nx = f.t[0] * sign; const ny = f.t[1] * sign; const nz = f.t[2] * sign;
      for (let j = 0; j < n; j++) {
        const u = profile[j][0]; const v = profile[j][1];
        pos.push(ox + yx * u + zx * v, oy + yy * u + zy * v, oz + yz * u + zz * v);
        nor.push(nx, ny, nz);
        st.push(u * invTex, v * invTex);
      }
      for (let j = 1; j < n - 1; j++) idx.push(cb, cb + j, cb + j + 1);
    }
  }
  return mesh;
}

/** A box of size [along, across, height] centred at (along, u, v) offsets in frame f. Zero-allocation fast path. */
export function box(mesh: Mesh, f: Frame, size: Vec3, offset: Vec3 = [0, 0, 0], texSize = 4): Mesh {
  const hL = size[0] * 0.5; const hW = size[1] * 0.5; const hH = size[2] * 0.5;
  const tx = f.t[0]; const ty = f.t[1]; const tz = f.t[2];
  const yx = f.y[0]; const yy = f.y[1]; const yz = f.y[2];
  const zx = f.z[0]; const zy = f.z[1]; const zz = f.z[2];

  const cx = f.o[0] + tx * offset[0] + yx * offset[1] + zx * offset[2];
  const cy = f.o[1] + ty * offset[0] + yy * offset[1] + zy * offset[2];
  const cz = f.o[2] + tz * offset[0] + yz * offset[1] + zz * offset[2];

  const aox = cx - tx * hL; const aoy = cy - ty * hL; const aoz = cz - tz * hL;
  const box_ = cx + tx * hL; const boy = cy + ty * hL; const boz = cz + tz * hL;

  const wyx = yx * hW; const wyy = yy * hW; const wyz = yz * hW;
  const hzx = zx * hH; const hzy = zy * hH; const hzz = zz * hH;

  // 4 corners at end A: (-hW,-hH), (+hW,-hH), (+hW,+hH), (-hW,+hH)
  const a0x = aox - wyx - hzx, a0y = aoy - wyy - hzy, a0z = aoz - wyz - hzz;
  const a1x = aox + wyx - hzx, a1y = aoy + wyy - hzy, a1z = aoz + wyz - hzz;
  const a2x = aox + wyx + hzx, a2y = aoy + wyy + hzy, a2z = aoz + wyz + hzz;
  const a3x = aox - wyx + hzx, a3y = aoy - wyy + hzy, a3z = aoz - wyz + hzz;
  // 4 corners at end B
  const b0x = box_ - wyx - hzx, b0y = boy - wyy - hzy, b0z = boz - wyz - hzz;
  const b1x = box_ + wyx - hzx, b1y = boy + wyy - hzy, b1z = boz + wyz - hzz;
  const b2x = box_ + wyx + hzx, b2y = boy + wyy + hzy, b2z = boz + wyz + hzz;
  const b3x = box_ - wyx + hzx, b3y = boy - wyy + hzy, b3z = boz - wyz + hzz;

  const invTex = 1 / texSize;
  const sA = (f.s - hL) * invTex;
  const sB = (f.s + hL) * invTex;
  const p0 = 0;
  const p1 = size[1] * invTex;
  const p2 = (size[1] + size[2]) * invTex;
  const p3 = (2 * size[1] + size[2]) * invTex;
  const p4 = 2 * (size[1] + size[2]) * invTex;
  const uW = hW * invTex;
  const vH = hH * invTex;

  const pos = mesh.positions;
  const nor = mesh.normals;
  const st = mesh.st;
  const idx = mesh.indices;
  const base = pos.length / 3;

  // 16 side vertices (8 at end A, 8 at end B) matching sweep(..., rect, { closed: true, caps: true })
  pos.push(
    a0x, a0y, a0z, a1x, a1y, a1z, a1x, a1y, a1z, a2x, a2y, a2z, a2x, a2y, a2z, a3x, a3y, a3z, a3x, a3y, a3z, a0x, a0y, a0z,
    b0x, b0y, b0z, b1x, b1y, b1z, b1x, b1y, b1z, b2x, b2y, b2z, b2x, b2y, b2z, b3x, b3y, b3z, b3x, b3y, b3z, b0x, b0y, b0z,
    // 8 cap vertices (4 at end A, 4 at end B)
    a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z, a3x, a3y, a3z,
    b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z, b3x, b3y, b3z,
  );
  nor.push(
    -zx, -zy, -zz, -zx, -zy, -zz, yx, yy, yz, yx, yy, yz, zx, zy, zz, zx, zy, zz, -yx, -yy, -yz, -yx, -yy, -yz,
    -zx, -zy, -zz, -zx, -zy, -zz, yx, yy, yz, yx, yy, yz, zx, zy, zz, zx, zy, zz, -yx, -yy, -yz, -yx, -yy, -yz,
    -tx, -ty, -tz, -tx, -ty, -tz, -tx, -ty, -tz, -tx, -ty, -tz,
    tx, ty, tz, tx, ty, tz, tx, ty, tz, tx, ty, tz,
  );
  st.push(
    sA, p0, sA, p1, sA, p1, sA, p2, sA, p2, sA, p3, sA, p3, sA, p4,
    sB, p0, sB, p1, sB, p1, sB, p2, sB, p2, sB, p3, sB, p3, sB, p4,
    -uW, -vH, uW, -vH, uW, vH, -uW, vH,
    -uW, -vH, uW, -vH, uW, vH, -uW, vH,
  );
  idx.push(
    base + 0, base + 1, base + 9, base + 0, base + 9, base + 8,
    base + 2, base + 3, base + 11, base + 2, base + 11, base + 10,
    base + 4, base + 5, base + 13, base + 4, base + 13, base + 12,
    base + 6, base + 7, base + 15, base + 6, base + 15, base + 14,
    base + 16, base + 17, base + 18, base + 16, base + 18, base + 19,
    base + 20, base + 21, base + 22, base + 20, base + 22, base + 23,
  );
  return mesh;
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
