import * as Cesium from 'cesium';
import type { V3 } from '../lib/fit';
import { decodeBuilding, encodeGone, GONE } from '../lib/buildingStyle';
import { clearance, halfWidth, type Post, type Sight } from '../lib/sight';

/** What should stay visible while following a train; world positions. */
export interface Shot {
  /** where the camera is, or where its flight to the train ends */
  eye: Cesium.Cartesian3;
  /** both ends of the train, at rail level */
  ends: [Cesium.Cartesian3, Cesium.Cartesian3];
  /** the same with some track on either side: buildings in front of all this go */
  stage: [Cesium.Cartesian3, Cesium.Cartesian3];
  /** street level at the train (metres above the ellipsoid), for places where the terrain is not loaded */
  street: number;
  /** speeds the change up when the clock runs fast */
  pace: number;
}

/** Seconds for a building to go or come back. */
const FADE_S = 0.35;
/** A building that is out of the way by this much comes back; the gap keeps it from flickering at the limit. */
const BACK_M = 5;
/** Terrain under a building is read again after this long, in case finer tiles have loaded. */
const GROUND_S = 2;
/** New tiles to take stock of per frame, so that a ride starts without a hitch. */
const TILES_PER_FRAME = 3;

/** The buildings of one loaded tile as posts in the local frame. */
interface Site {
  count: number;
  x: Float32Array;
  y: Float32Array;
  /** the ellipsoid at the building, in the local frame (it curves away with distance) */
  z: Float32Array;
  height: Float32Array;
  /** about half the width; 0 until first needed, far below 0 for what the style hides */
  half: Float32Array;
  lonLat: Float64Array;
  ground: Float32Array;
  groundAt: Float64Array;
  /** buildings on their way out or back, and how far gone they are (0..GONE) */
  gone: Map<number, number>;
}

/**
 * Takes away buildings that stand between the camera and the train it follows, each one whole, and brings them back
 * when the train has passed. The tiles give a position and a height for every building; the facade shader dissolves a
 * building by the level written into its colour (see lib/buildingStyle.ts).
 */
export class ClearView {
  private sites = new WeakMap<object, Site>();
  private sight: Sight | null = null;
  private centre = { x: 0, y: 0, reach: 0 };
  private street = 0;
  private pace = 1;
  private last = 0;
  private step = 0;
  private now = 0;
  private budget = 0;
  private remove: () => void;

  constructor(private viewer: Cesium.Viewer, tileset: Cesium.Cesium3DTileset, private localFromWorld: Cesium.Matrix4, private shaded: () => boolean) {
    // Raised every frame for every tile in view, after Cesium has applied the style to it.
    this.remove = tileset.tileVisible.addEventListener((tile: Cesium.Cesium3DTile) => this.visit(tile, tile.content));
  }

  set(shot: Shot | null) {
    if (!shot) { this.sight = null; this.pace = 1; return; }
    const local = (p: Cesium.Cartesian3): V3 => { const q = Cesium.Matrix4.multiplyByPoint(this.localFromWorld, p, scratch); return [q.x, q.y, q.z]; };
    const s = { eye: local(shot.eye), a: local(shot.stage[0]), b: local(shot.stage[1]) };
    this.sight = s;
    this.street = shot.street;
    this.pace = shot.pace;
    const mx = (s.a[0] + s.b[0]) / 2; const my = (s.a[1] + s.b[1]) / 2;
    this.centre = { x: (s.eye[0] + mx) / 2, y: (s.eye[1] + my) / 2, reach: Math.hypot(s.eye[0] - mx, s.eye[1] - my) / 2 + Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1]) / 2 + 30 };
  }

  /** Call once per frame, before the tiles are drawn. */
  tick() {
    const now = performance.now();
    this.step = (GONE * Math.min(0.1, (now - this.last) / 1000) * this.pace) / FADE_S;
    this.last = now;
    this.now = now / 1000;
    this.budget = TILES_PER_FRAME;
  }

  destroy() { this.remove(); }

  private visit(tile: Cesium.Cesium3DTile, content: Cesium.Cesium3DTileContent) {
    if (content.innerContents) { for (const c of content.innerContents) this.visit(tile, c); return; }
    let site = this.sites.get(content);
    if (!this.sight && !site?.gone.size) return;
    if (!site) {
      if (!content.featuresLength || !this.near(tile)) return;
      if (this.budget-- <= 0) { this.viewer.scene.requestRender(); return; }
      site = this.survey(content);
      this.sites.set(content, site);
    }
    const { x, y, gone } = site;
    if (this.sight) {
      const { centre } = this; const r2 = centre.reach * centre.reach;
      for (let i = 0; i < site.count; i++) {
        const dx = x[i] - centre.x; const dy = y[i] - centre.y;
        if (dx * dx + dy * dy < r2 && !gone.has(i) && this.gap(content, site, i) < 0) gone.set(i, 0);
      }
    }
    let moving = false;
    for (const [i, level] of gone) {
      const out = !!this.sight && this.gap(content, site, i) < BACK_M;
      const next = Math.min(GONE, Math.max(0, level + (out ? this.step : -this.step)));
      const feature = content.getFeature(i);
      if (this.shaded()) feature.color = withLevel(feature.color, Math.round(next));
      else feature.show = next < GONE / 2;
      if (next === 0 && !out) gone.delete(i);
      else { gone.set(i, next); if (next !== (out ? GONE : 0)) moving = true; }
    }
    if (moving) this.viewer.scene.requestRender();
  }

  private near(tile: Cesium.Cesium3DTile) {
    const { centre } = this;
    const p = Cesium.Matrix4.multiplyByPoint(this.localFromWorld, tile.boundingSphere.center, scratch);
    return Math.hypot(p.x - centre.x, p.y - centre.y) < tile.boundingSphere.radius + centre.reach;
  }

  /** Clearance of one building, see lib/sight.ts. */
  private gap(content: Cesium.Cesium3DTileContent, site: Site, i: number) {
    const { x, y, z, height, half, lonLat, ground, groundAt } = site;
    const sight = this.sight!;
    half[i] ||= halfWidth(height[i], decodeBuilding(bytes(content.getFeature(i).color))?.type ?? 0);
    const post: Post = { x: x[i], y: y[i], base: -Infinity, top: Infinity, r: half[i] };
    const aside = clearance(post, sight);
    if (aside >= BACK_M) return aside;
    if (this.now - groundAt[i] > GROUND_S) {
      ground[i] = this.viewer.scene.globe.getHeight(Cesium.Cartographic.fromRadians(lonLat[2 * i], lonLat[2 * i + 1], 0, scratchCarto)) ?? this.street;
      groundAt[i] = this.now;
    }
    post.base = z[i] + ground[i];
    post.top = post.base + height[i];
    return clearance(post, sight);
  }

  private survey(content: Cesium.Cesium3DTileContent): Site {
    const n = content.featuresLength;
    const s: Site = {
      count: n, x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), height: new Float32Array(n), half: new Float32Array(n),
      lonLat: new Float64Array(2 * n), ground: new Float32Array(n), groundAt: new Float64Array(n).fill(-Infinity), gone: new Map(),
    };
    for (let i = 0; i < n; i++) {
      const f = content.getFeature(i);
      const lon = Number(f.getProperty('cesium#longitude')); const lat = Number(f.getProperty('cesium#latitude'));
      const p = Cesium.Matrix4.multiplyByPoint(this.localFromWorld, Cesium.Cartesian3.fromDegrees(lon || 0, lat || 0, 0, Cesium.Ellipsoid.WGS84, scratch), scratch);
      s.x[i] = p.x; s.y[i] = p.y; s.z[i] = p.z;
      s.height[i] = Number(f.getProperty('cesium#estimatedHeight')) || 6;
      s.lonLat[2 * i] = Cesium.Math.toRadians(lon); s.lonLat[2 * i + 1] = Cesium.Math.toRadians(lat);
      if (!f.show) s.half[i] = -1e6;
    }
    return s;
  }
}

const scratch = new Cesium.Cartesian3();
const scratchCarto = new Cesium.Cartographic();
const scratchColor = new Cesium.Color();
const bytes = (c: Cesium.Color): [number, number, number] => [Math.round(c.red * 255), Math.round(c.green * 255), Math.round(c.blue * 255)];

/** The same building colour with another level of "gone" in it; an unstyled building stays as it is. */
function withLevel(color: Cesium.Color, level: number): Cesium.Color {
  const out = Cesium.Color.clone(color, scratchColor);
  out.green = encodeGone(Math.round(color.green * 255), level) / 255;
  return out;
}
