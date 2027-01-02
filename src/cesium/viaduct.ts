import * as Cesium from 'cesium';
import type { LineData } from '../lib/types';
import type { Geometry } from './lineLayer';
import {
  box, circleProfile, emptyMesh, frameAt, frameFrom, makeFrames, sliceFrames, stations, sweep, toTyped, vertexCount,
  wgs84Up, type Frame, type Mesh, type Profile, type Vec3,
} from '../lib/sweep';

// Cross-sections in (u = left, v = up) metres relative to rail top on the centreline / track centre.
// All counter-clockwise so normals point outwards.

/** Segmental box girder: trapezoidal box, cantilever wings and 1.1 m parapets; walkway floor 0.55 m below rail top. */
export const DECK_PROFILE: Profile = [
  [-2.6, -2.4], [2.6, -2.4], [3.3, -0.95], [4.9, -0.8], [4.9, 0.55], [4.62, 0.55], [4.62, -0.55],
  [-4.62, -0.55], [-4.62, 0.55], [-4.9, 0.55], [-4.9, -0.8], [-3.3, -0.95],
];
export const DECK_BOTTOM = -2.4;
/** Pier head (across the deck), swept along the track for its thickness. */
export const CAP_PROFILE: Profile = [[-1.4, -4.0], [1.4, -4.0], [3.0, DECK_BOTTOM], [-3.0, DECK_BOTTOM]];
export const PIER_SPACING = 34;

/** Rail cross-section (flat-bottom, simplified), centred on the rail, top at v = 0. */
export const RAIL_PROFILE: Profile = [
  [-0.07, -0.172], [0.07, -0.172], [0.07, -0.16], [0.012, -0.145], [0.012, -0.04], [0.035, -0.033], [0.035, 0],
  [-0.035, 0], [-0.035, -0.033], [-0.012, -0.04], [-0.012, -0.145], [-0.07, -0.16],
];
/** Rail centres: 1435 mm gauge between the running edges of 70 mm heads. */
export const RAIL_U = 0.7175 + 0.035;
export const SLEEPER_SPACING = 0.65;
export const THIRD_RAIL_U = 1.55;
export const CHUNK_LENGTH = 200;
/** Track detail is drawn when the camera is within this distance of a chunk centre (polylines take over beyond). */
export const DETAIL_SHOW_M = 780;


const toVec = (c: Cesium.Cartesian3): Vec3 => [c.x, c.y, c.z];

function boundingSphereFromFloat64(pos: Float64Array): Cesium.BoundingSphere {
  const n = pos.length;
  if (n < 3) return new Cesium.BoundingSphere();
  let minX = pos[0], maxX = pos[0];
  let minY = pos[1], maxY = pos[1];
  let minZ = pos[2], maxZ = pos[2];
  for (let i = 3; i < n; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minX) minX = x; else if (x > maxX) maxX = x;
    if (y < minY) minY = y; else if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; else if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  let maxR2 = 0;
  for (let i = 0; i < n; i += 3) {
    const dx = pos[i] - cx, dy = pos[i + 1] - cy, dz = pos[i + 2] - cz;
    const r2 = dx * dx + dy * dy + dz * dz;
    if (r2 > maxR2) maxR2 = r2;
  }
  return new Cesium.BoundingSphere(new Cesium.Cartesian3(cx, cy, cz), Math.sqrt(maxR2));
}

export function toCesiumGeometry(m: Mesh, withSt: boolean) {
  const t = toTyped(m);
  const attributes = new Cesium.GeometryAttributes();
  attributes.position = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: t.positions });
  attributes.normal = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: t.normals });
  if (withSt) attributes.st = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 2, values: t.st });
  return new Cesium.Geometry({
    attributes,
    indices: t.indices,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: boundingSphereFromFloat64(t.positions),
  });
}

/** Deck, pier heads and piers along every elevated run of direction 0, in metric concrete-textured meshes. */
export function viaductMeshes(line: LineData, geo: Geometry) {
  const dir = line.directions['0'];
  const deck = emptyMesh();
  const piers = emptyMesh();
  for (const [kind, from, to] of dir.kinds) {
    if (kind !== 'elevated') continue;
    const idx: number[] = [];
    for (let i = Math.max(0, from - 1); i <= Math.min(dir.path.length - 1, to + 1); i++) idx.push(i);
    const frames = makeFrames(idx.map((i) => toVec(geo.centre[i])), wgs84Up, dir.path[idx[0]][3]);
    sweep(deck, frames, DECK_PROFILE, { closed: true, texSize: 6 });
    for (const s of stations(frames[0].s + 10, frames[frames.length - 1].s - 10, PIER_SPACING)) {
      const f = frameAt(frames, s);
      // height of rail top above the ground under this pier
      const k = idx.findIndex((i) => dir.path[i][3] >= s);
      const i = idx[Math.max(0, k)];
      const h = dir.path[i][2];
      if (h < 7) continue;
      sweep(piers, [{ ...f, o: addT(f, -1.3), s: s - 1.3 }, { ...f, o: addT(f, 1.3), s: s + 1.3 }], CAP_PROFILE, { closed: true, caps: true, texSize: 6 });
      // vertical pier from 2 m below the ground up to the pier head
      const top = 4.0 - 0.1;
      const up = f.z;
      const length = h - top + 2;
      const bottom: Vec3 = [f.o[0] - up[0] * (h + 2), f.o[1] - up[1] * (h + 2), f.o[2] - up[2] * (h + 2)];
      const pierTop: Vec3 = [f.o[0] - up[0] * top, f.o[1] - up[1] * top, f.o[2] - up[2] * top];
      const a = frameFrom(bottom, up, f.t, 0);
      const b = frameFrom(pierTop, up, f.t, length);
      sweep(piers, [a, b], circleProfile(1.15, 18), { closed: true, smooth: true, texSize: 6 });
    }
  }
  return { deck, piers };
}

function addT(f: Frame, m: number): Vec3 { return [f.o[0] + f.t[0] * m, f.o[1] + f.t[1] * m, f.o[2] + f.t[2] * m]; }

/** One chunk of track furniture: concrete plinth + sleepers, rails, third rail with its cover board. */
export function trackChunkMeshes(frames: Frame[], s0: number, s1: number) {
  const concrete = emptyMesh();
  const steel = emptyMesh();
  const head = emptyMesh();
  const cover = emptyMesh();
  const run = sliceFrames(frames, s0, s1);
  sweep(concrete, run, [[-1.45, -0.55], [1.45, -0.55], [1.45, -0.36], [-1.45, -0.36]], { closed: true });
  for (const s of stations(s0, s1 - 1e-6, SLEEPER_SPACING)) box(concrete, frameAt(frames, s), [0.26, 2.5, 0.16], [0, 0, -0.28]);
  for (const side of [-1, 1]) {
    sweep(steel, run, RAIL_PROFILE.map(([u, v]) => [u + side * RAIL_U, v] as [number, number]), { closed: true });
    sweep(head, run, [[side * RAIL_U + 0.033, 0.002], [side * RAIL_U - 0.033, 0.002]]);
  }
  // Bottom-contact third rail on the outer side (750 V DC), under a cover board on brackets.
  sweep(steel, run, [[THIRD_RAIL_U - 0.04, -0.24], [THIRD_RAIL_U + 0.04, -0.24], [THIRD_RAIL_U + 0.04, -0.14], [THIRD_RAIL_U - 0.04, -0.14]], { closed: true });
  sweep(cover, run, [[THIRD_RAIL_U - 0.17, -0.1], [THIRD_RAIL_U + 0.17, -0.1], [THIRD_RAIL_U + 0.17, -0.07], [THIRD_RAIL_U - 0.17, -0.07]], { closed: true });
  for (const s of stations(s0, s1 - 1e-6, 5)) box(cover, frameAt(frames, s), [0.08, 0.06, 0.3], [0, THIRD_RAIL_U + 0.15, -0.22]);
  return { concrete, steel, head, cover };
}

const COLORS = {
  concrete: Cesium.Color.fromCssColorString('#b4b1a9'),
  steel: Cesium.Color.fromCssColorString('#6f645c'),
  head: Cesium.Color.fromCssColorString('#d3d6d8'),
  cover: Cesium.Color.fromCssColorString('#d8d0a4'),
};

interface Chunk { dir: string; s0: number; s1: number; centre: Cesium.Cartesian3; prim?: Cesium.Primitive }

/** Builds the viaduct once and streams near-camera track detail in and out by distance. */
export class ViaductLayer {
  private prims: Cesium.Primitive[] = [];
  private chunks: Chunk[] = [];
  private frames: Record<string, Frame[]> = {};
  private last = 0;
  private remove: () => void;
  private appearance = new Cesium.PerInstanceColorAppearance({ flat: false, translucent: false, closed: false });
  /** chunk show / build distances (set from the graphics preset) */
  showM = DETAIL_SHOW_M;
  loadM = 1050;
  /** loaded chunk count (for tests / debug) */
  get loaded() { return this.chunks.filter((c) => c.prim).length; }

  /** The deck and piers go into `base`, which is drawn before the route line and the trains. */
  constructor(private viewer: Cesium.Viewer, line: LineData, geo: Geometry, textureUrl: string, private base: Cesium.PrimitiveCollection) {
    const { deck, piers } = viaductMeshes(line, geo);
    const concrete = new Cesium.MaterialAppearance({
      material: Cesium.Material.fromType('Image', { image: textureUrl, color: Cesium.Color.fromCssColorString('#f2f0ea') }),
      faceForward: true,
      translucent: false,
      closed: false,
    });
    for (const m of [deck, piers]) {
      if (!vertexCount(m)) continue;
      this.prims.push(base.add(new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({ geometry: toCesiumGeometry(m, true) }),
        appearance: concrete,
        asynchronous: false,
        compressVertices: false,
        shadows: Cesium.ShadowMode.ENABLED,
      })));
    }
    for (const d of Object.values(line.directions)) {
      const frames = makeFrames(geo.positions[d.directionId].map(toVec));
      this.frames[d.directionId] = frames;
      const total = frames[frames.length - 1].s;
      for (let s = 0; s < total; s += CHUNK_LENGTH) {
        const s1 = Math.min(total, s + CHUNK_LENGTH);
        const f = frameAt(frames, (s + s1) / 2);
        this.chunks.push({ dir: d.directionId, s0: s, s1, centre: new Cesium.Cartesian3(...f.o) });
      }
    }
    this.remove = viewer.scene.preRender.addEventListener(() => this.update());
  }

  private update(force = false) {
    const now = performance.now();
    if (!force && now - this.last < 250) return;
    this.last = now;
    const cam = this.viewer.camera.positionWC;
    let built = 0;
    let changed = false;
    for (const c of this.chunks) {
      const d = Cesium.Cartesian3.distance(cam, c.centre);
      if (!c.prim && d < this.loadM && built < 3) { c.prim = this.build(c); built++; }
      if (c.prim) {
        if (d > this.loadM * 1.4) { this.viewer.scene.primitives.remove(c.prim); c.prim = undefined; continue; }
        const show = d < this.showM;
        if (show !== c.prim.show) { c.prim.show = show; changed = true; }
      }
    }
    // update() runs inside a render; new or newly shown chunks need one more frame (requestRenderMode)
    if (built || changed) this.viewer.scene.requestRender();
  }

  private build(c: Chunk) {
    const m = trackChunkMeshes(this.frames[c.dir], c.s0, c.s1);
    const inst = (mesh: Mesh, color: Cesium.Color) => new Cesium.GeometryInstance({
      geometry: toCesiumGeometry(mesh, false),
      attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
    });
    return this.viewer.scene.primitives.add(new Cesium.Primitive({
      geometryInstances: [inst(m.concrete, COLORS.concrete), inst(m.steel, COLORS.steel), inst(m.head, COLORS.head), inst(m.cover, COLORS.cover)],
      appearance: this.appearance,
      asynchronous: false,
      compressVertices: false,
      shadows: Cesium.ShadowMode.RECEIVE_ONLY,
      show: false,
    })) as Cesium.Primitive;
  }

  destroy() {
    this.remove();
    for (const p of this.prims) this.base.remove(p);
    for (const c of this.chunks) if (c.prim) this.viewer.scene.primitives.remove(c.prim);
  }
}
