import * as Cesium from 'cesium';
import type { LineData } from '../lib/types';
import { offsetUp, type Geometry } from './lineLayer';

/**
 * The route as one thick line between the two tracks, for every distance at which the modelled viaduct is too small
 * to read. A custom polyline shader draws core + casing in one go, dashes tunnels, drops out close to the camera
 * (where viaduct.ts draws real rails) and pulls the line a few metres towards the camera so the deck does not cut it.
 *
 * Draw order inside the opaque pass replaces depth fighting: viaduct deck, then this line without writing depth, then
 * the trains. Parts behind buildings are drawn once more, faintly; tunnels go over the finished picture.
 */
const SOURCE = /* glsl */ `
uniform vec4 core;
uniform vec4 casing;
uniform vec4 shape; // core width (px), full width (px), dash length (px, 0 = solid), distance below which it ends (m)
uniform float opacity;
uniform float reach; // fades out towards this distance (m)
in float v_width;
in float v_polylineAngle;
float pt_inside(float fromCentre, float width) {
  float soft = 0.6 / czm_pixelRatio;
  return 1.0 - smoothstep(width * 0.5 - soft, width * 0.5 + soft, fromCentre);
}
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  float fromCentre = abs(materialInput.st.t - 0.5) * v_width;
  float inCore = pt_inside(fromCentre, shape.x);
  if (shape.z > 0.0) {
    float along = dot(vec2(cos(v_polylineAngle), -sin(v_polylineAngle)), gl_FragCoord.xy) / (shape.z * czm_pixelRatio);
    inCore *= step(fract(along), 0.62);
  }
  vec4 color = mix(casing, core, inCore);
  float away = 1.0 / gl_FragCoord.w;
  color.a *= pt_inside(fromCentre, shape.y) * smoothstep(shape.w * 0.92, shape.w, away) * (1.0 - smoothstep(reach * 0.75, reach, away)) * opacity;
  if (color.a < 0.01) discard;
  material.diffuse = color.rgb;
  material.alpha = color.a;
  return material;
}
`;
const FRAGMENT = /* glsl */ `
in vec2 v_st;
void main() {
  czm_materialInput materialInput;
  vec2 st = v_st;
  st.t = czm_readNonPerspective(st.t, gl_FragCoord.w);
  materialInput.s = st.s;
  materialInput.st = st;
  materialInput.str = vec3(st, 0.0);
  czm_material material = czm_getMaterial(materialInput);
  out_FragColor = vec4(material.diffuse, material.alpha);
#ifdef LOG_DEPTH
  czm_writeLogDepth(max(1.0, v_depthFromNearPlusOne - 7.0 - 0.004 / gl_FragCoord.w));
#endif
}
`;

interface Style { core: string; casing: string; casingAlpha: number; width: number; total: number; dash: number }
/** Colours of the plain line and of the chosen ride, by day and by night. */
const STYLES: Record<'day' | 'night', Record<'line' | 'ride' | 'lineTunnel' | 'rideTunnel', Style>> = {
  day: {
    line: { core: '#00a04f', casing: '#ffffff', casingAlpha: 0.95, width: 5, total: 8, dash: 0 },
    lineTunnel: { core: '#00a04f', casing: '#ffffff', casingAlpha: 0.95, width: 5, total: 8, dash: 16 },
    ride: { core: '#007a3d', casing: '#ffc400', casingAlpha: 1, width: 5, total: 13, dash: 0 },
    rideTunnel: { core: '#007a3d', casing: '#ffc400', casingAlpha: 1, width: 5, total: 13, dash: 15 },
  },
  night: {
    line: { core: '#35e08e', casing: '#0c1d2b', casingAlpha: 0.85, width: 4.5, total: 8.5, dash: 0 },
    lineTunnel: { core: '#35e08e', casing: '#0c1d2b', casingAlpha: 0.85, width: 4.5, total: 8.5, dash: 16 },
    ride: { core: '#ffc400', casing: '#0c1d2b', casingAlpha: 0.9, width: 6.5, total: 11, dash: 0 },
    rideTunnel: { core: '#ffc400', casing: '#0c1d2b', casingAlpha: 0.9, width: 6.5, total: 11, dash: 17 },
  },
};
/** Geometry width: the widest style; narrower ones leave the rest of the ribbon empty. */
const RIBBON = 13;
const FAR = 1e7;
/** How much of the line shows where a building stands in front of it. */
const BEHIND = 0.42;

type Part = 'line' | 'ride' | 'lineTunnel' | 'rideTunnel';

/** Cesium's last pass, drawn over the finished picture. Not in the typings. */
const OVERLAY = (Cesium as unknown as { Pass?: { OVERLAY: number } }).Pass?.OVERLAY;

/**
 * Draws a primitive in the overlay pass. Tunnels ignore depth anyway, and in the translucent pass the see-through
 * ground and buildings above them would blend over the line and wash it out.
 */
class OnTop {
  constructor(private inner: Cesium.Primitive) {}
  update(frameState: { commandList: { pass: number }[] }) {
    const first = frameState.commandList.length;
    (this.inner as unknown as { update(f: unknown): void }).update(frameState);
    if (OVERLAY !== undefined) for (let i = first; i < frameState.commandList.length; i++) frameState.commandList[i].pass = OVERLAY;
  }
  isDestroyed() { return this.inner.isDestroyed(); }
  destroy() { this.inner.destroy(); }
}

export class RouteLayer {
  readonly root = new Cesium.PrimitiveCollection();
  private materials: { part: Part; behind: boolean; material: Cesium.Material }[] = [];
  private night = false;
  private near = 450;

  constructor(private line: LineData, private geo: Geometry) { this.setRide(null, null); }

  /** Highlight the track between two stations; the plain line covers the rest (or everything without a ride). */
  setRide(from: string | null, to: string | null) {
    this.root.removeAll();
    this.materials = [];
    const dir = this.line.directions['0'];
    const last = dir.path.length - 1;
    const ends = [from, to].map((id) => dir.stops.find((s) => s.stopId === id)?.i);
    const [a, b] = ends[0] === undefined || ends[1] === undefined ? [0, 0] : [Math.min(ends[0], ends[1]), Math.max(ends[0], ends[1])];
    if (a === b) { this.build(0, last, 'line'); return; }
    this.build(0, a, 'line');
    this.build(b, last, 'line');
    this.build(a, b, 'ride');
  }

  setNight(night: boolean) {
    if (night === this.night) return;
    this.night = night;
    this.materials.forEach((m) => this.paint(m));
  }

  /** Distance under which the line gives way to the modelled rails. */
  setNear(metres: number) {
    this.near = metres;
    this.materials.forEach((m) => this.paint(m));
  }

  /**
   * From street height only the nearest tunnels show: further off they would hang over the hills as dashes in the sky.
   * Called every frame with the camera's height above the ellipsoid.
   */
  setCameraHeight(metres: number) {
    const reach = Math.max(1500, (metres - 60) * 12);
    for (const m of this.materials) if (m.part.endsWith('Tunnel')) m.material.uniforms.reach = reach;
  }

  private paint({ part, behind, material }: { part: Part; behind: boolean; material: Cesium.Material }) {
    const s = STYLES[this.night ? 'night' : 'day'][part];
    Object.assign(material.uniforms, {
      core: Cesium.Color.fromCssColorString(s.core),
      casing: Cesium.Color.fromCssColorString(s.casing).withAlpha(s.casingAlpha),
      shape: new Cesium.Cartesian4(s.width, s.total, s.dash, this.near),
      opacity: behind ? BEHIND : 1,
    });
  }

  private material(part: Part, behind: boolean) {
    const material = new Cesium.Material({
      translucent: behind || part.endsWith('Tunnel'),
      fabric: { uniforms: { core: Cesium.Color.WHITE, casing: Cesium.Color.WHITE, shape: new Cesium.Cartesian4(), opacity: 1, reach: FAR }, source: SOURCE },
    });
    const entry = { part, behind, material };
    this.materials.push(entry);
    this.paint(entry);
    return material;
  }

  /** Primitives for the path vertices i0..i1, split into open-air and tunnel runs. */
  private build(i0: number, i1: number, part: 'line' | 'ride') {
    const open: Cesium.GeometryInstance[] = [];
    const under: Cesium.GeometryInstance[] = [];
    for (const [kind, from, to] of this.line.directions['0'].kinds) {
      const a = Math.max(i0, from - 1); const b = Math.min(i1, to + 1);
      if (b <= a) continue;
      const positions = this.geo.centre.slice(Math.max(0, a), b + 1).map((p) => offsetUp(p, 0.8));
      const geometry = new Cesium.PolylineGeometry({ positions, width: RIBBON, arcType: Cesium.ArcType.NONE, vertexFormat: Cesium.PolylineMaterialAppearance.VERTEX_FORMAT });
      (kind === 'tunnel' || kind === 'cutting' ? under : open).push(new Cesium.GeometryInstance({ geometry }));
    }
    const add = (geometryInstances: Cesium.GeometryInstance[], material: Cesium.Material, mode: 'front' | 'behind' | 'through') => {
      if (!geometryInstances.length) return;
      const appearance = new Cesium.PolylineMaterialAppearance({
        material,
        translucent: mode !== 'front',
        fragmentShaderSource: FRAGMENT,
        renderState: { depthTest: mode === 'through' ? { enabled: false } : { enabled: true, func: mode === 'behind' ? Cesium.DepthFunction.GREATER : Cesium.DepthFunction.LESS_OR_EQUAL } },
      });
      if (mode === 'front') {
        // Appearance forces depth writes for opaque materials; this line must not hide the trains drawn after it.
        const base = appearance.getRenderState.bind(appearance);
        appearance.getRenderState = () => ({ ...base(), depthMask: false, blending: Cesium.BlendingState.ALPHA_BLEND });
      }
      const primitive = new Cesium.Primitive({ geometryInstances, appearance, asynchronous: false, allowPicking: false, shadows: Cesium.ShadowMode.DISABLED });
      this.root.add(mode === 'through' ? new OnTop(primitive) : primitive);
    };
    const tunnel: Part = part === 'ride' ? 'rideTunnel' : 'lineTunnel';
    add(under, this.material(tunnel, false), 'through');
    add(open, this.material(part, false), 'front');
    add(open, this.material(part, true), 'behind');
  }

  destroy() { if (!this.root.isDestroyed()) this.root.removeAll(); }
}
