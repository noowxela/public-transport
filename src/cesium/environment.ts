import * as Cesium from 'cesium';
import { imageryLook, nightFactor, smoothstep, solarPosition, sunEnu } from '../lib/sun';
import type { CityLook } from './city';

export type Quality = 'low' | 'balanced' | 'high';
export const QUALITIES: Quality[] = ['low', 'balanced', 'high'];
/** What the user picks: a fixed preset or Auto (measure fps once, step down, remember). */
export type QualityChoice = Quality | 'auto';
export const QUALITY_CHOICES: QualityChoice[] = ['auto', 'low', 'balanced', 'high'];

export interface QualitySettings {
  shadows: boolean; shadowSize: number; softShadows: boolean; shadowDistance: number; ao: boolean;
  facadeShader: boolean;
  /** facade window-grid detail: 1 = full, smaller = the grid fades into flat colours closer to the camera */
  facadeDetail: number;
  msaa: number;
  /** how many pixels to draw at most; sharp screens get more than one per CSS pixel where this allows it */
  maxPixels: number;
  buildingSSE: number;
  /** coarser buildings towards the horizon: cheaper, but the skyline thins out */
  thinHorizon: boolean;
  globeSSE: number;
  /** render rate cap while the clock animates trains and nothing else asks for frames */
  animFps: number;
  /** trains closer than this get the 4-car models; further away a single line / point */
  trainNearM: number;
  /** track detail (rails, sleepers) shown / built within these camera distances of a chunk centre */
  detailShowM: number;
  detailLoadM: number;
}

export function qualitySettings(q: Quality): QualitySettings {
  switch (q) {
    case 'low': return {
      shadows: false, shadowSize: 1024, softShadows: false, shadowDistance: 1000, ao: false, facadeShader: true, facadeDetail: 0.45,
      msaa: 1, maxPixels: 0.4e6, buildingSSE: 20, thinHorizon: true, globeSSE: 4, animFps: 20, trainNearM: 1200, detailShowM: 330, detailLoadM: 480,
    };
    case 'high': return {
      shadows: true, shadowSize: 4096, softShadows: true, shadowDistance: 3500, ao: true, facadeShader: true, facadeDetail: 1,
      msaa: 4, maxPixels: 2.6e6, buildingSSE: 7, thinHorizon: false, globeSSE: 1.6, animFps: 60, trainNearM: 3500, detailShowM: 780, detailLoadM: 1050,
    };
    default: return {
      shadows: false, shadowSize: 2048, softShadows: false, shadowDistance: 1800, ao: false, facadeShader: true, facadeDetail: 0.8,
      msaa: 2, maxPixels: 1.6e6, buildingSSE: 11, thinHorizon: false, globeSSE: 2.5, animFps: 30, trainNearM: 2000, detailShowM: 450, detailLoadM: 650,
    };
  }
}

/**
 * Canvas pixels per CSS pixel. A small map on a sharp screen (a phone) can afford 2, a large one less; never more than
 * the screen has, and not below 0.85, where lines start to break up.
 */
export function resolutionScale(maxPixels: number, width: number, height: number, dpr: number): number {
  const most = Math.min(2, Math.max(1, dpr));
  return Math.round(Math.min(most, Math.max(0.85, Math.sqrt(maxPixels / Math.max(1, width * height)))) * 100) / 100;
}

/** Auto: one step down/up from a measured frame rate (renders per second while forced to render continuously). */
export function autoStep(current: Quality, fps: number): Quality | null {
  if (current === 'high' && fps < 35) return 'balanced';
  if (current === 'balanced' && fps < 24) return 'low';
  if (current === 'balanced' && fps > 55) return 'high';
  return null;
}

const LAT = 3.12; const LON = 101.69;
const MOON_ENU = Cesium.Cartesian3.normalize(new Cesium.Cartesian3(0.45, 0.35, -0.82), new Cesium.Cartesian3());
const DAY = new Cesium.Color(1.0, 0.98, 0.95);
const LOW_SUN = new Cesium.Color(1.0, 0.8, 0.6);
const MOON = new Cesium.Color(0.55, 0.65, 0.95);
/** Night: navy sky and a navy veil over the imagery, the same navy as the panels. */
const NIGHT_SKY = Cesium.Color.fromCssColorString('#0c1d2b');
const NIGHT_VEIL = Cesium.Color.fromCssColorString('#0d2430');
const VEIL_ALPHA = 0.55;
const AO_INTENSITY = 1.4;
/** What lies behind a see-through ground by day (it would be black space with stars). */
const EARTH = Cesium.Color.fromCssColorString('#46524c');

/**
 * Sun/moon lighting driven by the Cesium clock (a light direction clamped above the horizon so streets never go
 * black), night factor for lit windows and imagery dimming, plus the shadow / AO / facade-shader quality presets.
 */
/** Within this distance of the focus point (m) buildings load at their finest; by FOCUS_FAR they are back to the preset. */
export const FOCUS_NEAR = 1500;
export const FOCUS_FAR = 3500;

/**
 * Building screen-space error for a camera this far from the featured station: less than half the preset's error up
 * close (more, smaller tiles: sharper footprints and roofs), easing back to the preset further out. Never below 3,
 * where the tileset only gets heavier without looking better.
 */
export function focusSSE(base: number, distanceM: number): number {
  const t = smoothstep(FOCUS_NEAR, FOCUS_FAR, distanceM);
  return Math.max(3, base * (0.4 + 0.6 * t));
}

export class Environment {
  readonly light: Cesium.DirectionalLight;
  quality: Quality = 'balanced';
  night = 0;
  sunElevation = 90;
  private enu: Cesium.Matrix4;
  private remove: () => void;
  private lastMs = Number.NaN;
  private veil: Cesium.Material;
  private throughGround = false;
  private focus: Cesium.Cartesian3 | null = null;
  /** called with the new settings whenever the preset changes (trains, track detail, render pacing) */
  readonly listeners: ((s: QualitySettings) => void)[] = [];

  constructor(private viewer: Cesium.Viewer, private imagery: Cesium.ImageryLayer | undefined, private city: CityLook | null, private buildings: Cesium.Cesium3DTileset | null = null) {
    const { scene } = viewer;
    this.enu = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(LON, LAT));
    this.light = new Cesium.DirectionalLight({ direction: this.toWorld(MOON_ENU), intensity: 2.2, color: DAY });
    scene.light = this.light;
    // Imagery already has the sun baked in; terrain lambert shading only darkened it. Night dimming is done on
    // the imagery layer instead (see tick).
    scene.globe.enableLighting = false;
    scene.atmosphere.dynamicLighting = Cesium.DynamicAtmosphereLightingType.SUNLIGHT;
    if (scene.skyAtmosphere) scene.skyAtmosphere.perFragmentAtmosphere = true;
    scene.fog.enabled = true;
    scene.fog.minimumBrightness = 0.12;
    const sm = viewer.shadowMap;
    sm.fadingEnabled = true;
    this.veil = Cesium.Material.fromType('Color', { color: NIGHT_VEIL.withAlpha(VEIL_ALPHA) });
    this.remove = scene.preRender.addEventListener(() => { this.fitResolution(); this.tick(); this.fadeShadows(); this.sharpenFocus(); });
  }

  private toWorld(local: Cesium.Cartesian3) {
    return Cesium.Cartesian3.normalize(Cesium.Matrix4.multiplyByPointAsVector(this.enu, local, new Cesium.Cartesian3()), new Cesium.Cartesian3());
  }

  setQuality(q: Quality) {
    this.quality = q;
    const s = qualitySettings(q);
    const sm = this.viewer.shadowMap;
    sm.size = s.shadowSize;
    sm.softShadows = s.softShadows;
    sm.maximumDistance = s.shadowDistance;
    const ao = this.viewer.scene.postProcessStages.ambientOcclusion;
    const aoOk = s.ao && Cesium.PostProcessStageLibrary.isAmbientOcclusionSupported(this.viewer.scene);
    ao.enabled = aoOk;
    if (aoOk) {
      ao.uniforms.intensity = AO_INTENSITY;
      ao.uniforms.bias = 0.25;
      ao.uniforms.lengthCap = 0.3;
      ao.uniforms.stepSize = 1.6;
      ao.uniforms.frustumLength = 1200;
      ao.uniforms.blurStepSize = 1.2;
      ao.uniforms.ambientOcclusionOnly = false;
    }
    this.city?.apply({ shader: s.facadeShader, detail: s.facadeDetail });
    const { scene } = this.viewer;
    scene.msaaSamples = s.msaa;
    scene.postProcessStages.fxaa.enabled = false;
    this.fitResolution();
    scene.globe.maximumScreenSpaceError = s.globeSSE;
    if (this.buildings) {
      this.buildings.maximumScreenSpaceError = s.buildingSSE;
      this.buildings.dynamicScreenSpaceError = s.thinHorizon;
      this.buildings.foveatedScreenSpaceError = s.thinHorizon;
    }
    for (const l of this.listeners) l(s);
    this.lastMs = Number.NaN;
    this.tick();
    scene.requestRender();
  }

  /** Load buildings around this point in more detail (the featured station), or nothing for the preset everywhere. */
  setFocus(lon: number, lat: number) { this.focus = Cesium.Cartesian3.fromDegrees(lon, lat); }

  private sharpenFocus() {
    const b = this.buildings;
    if (!b || !this.focus) return;
    const s = this.settings;
    const d = Cesium.Cartesian3.distance(this.viewer.camera.positionWC, this.focus);
    const sse = focusSSE(s.buildingSSE, d);
    if (Math.abs(sse - b.maximumScreenSpaceError) > 0.25) b.maximumScreenSpaceError = sse;
    // the horizon tricks would throw the extra detail away again
    const thin = s.thinHorizon && d > FOCUS_FAR;
    if (b.dynamicScreenSpaceError !== thin) { b.dynamicScreenSpaceError = thin; b.foveatedScreenSpaceError = thin; }
  }

  /** The ground is see-through: give it something calmer than outer space to show. */
  set seeThrough(on: boolean) {
    this.throughGround = on;
    this.lastMs = Number.NaN;
    this.tick();
  }

  get settings() { return qualitySettings(this.quality); }

  private fitResolution() {
    const { clientWidth, clientHeight } = this.viewer.scene.canvas;
    const scale = resolutionScale(this.settings.maxPixels, clientWidth, clientHeight, window.devicePixelRatio);
    if (scale !== this.viewer.resolutionScale) this.viewer.resolutionScale = scale;
  }

  private tick() {
    const ms = Cesium.JulianDate.toDate(this.viewer.clock.currentTime).getTime();
    if (Math.abs(ms - this.lastMs) < 20000) return; // the sun moves ~0.08° in 20 s
    this.lastMs = ms;
    const { elevation, azimuth } = solarPosition(ms, LAT, LON);
    this.sunElevation = elevation;
    const night = nightFactor(elevation);
    this.night = night;
    // Sun direction with the elevation clamped to >= 14° (softer, never grazing), blended into moonlight at night.
    const s = sunEnu(Math.max(14, elevation), azimuth);
    const day = new Cesium.Cartesian3(-s[0], -s[1], -s[2]);
    const dirLocal = Cesium.Cartesian3.normalize(Cesium.Cartesian3.lerp(day, MOON_ENU, night, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    this.light.direction = this.toWorld(dirLocal);
    const warm = (1 - smoothstep(4, 28, elevation)) * (1 - night);
    const c = Cesium.Color.lerp(DAY, LOW_SUN, warm, new Cesium.Color());
    this.light.color = Cesium.Color.lerp(c, MOON, night, new Cesium.Color());
    this.light.intensity = 2.2 * (1 - night) + 0.32 * night;
    const { scene } = this.viewer;
    const dark = night > 0.75; // the dimmed daytime sky turns grey before it turns black
    const sky = scene.skyAtmosphere;
    if (sky) { sky.brightnessShift = -0.78 * night; sky.saturationShift = -0.2 * night; sky.show = !dark; }
    for (const body of [scene.skyBox, scene.sun, scene.moon]) if (body) body.show = !dark && !this.throughGround;
    scene.backgroundColor = dark ? NIGHT_SKY : this.throughGround ? EARTH : Cesium.Color.BLACK;
    this.veil.uniforms.color = NIGHT_VEIL.withAlpha(VEIL_ALPHA * night);
    const veil = night > 0 ? this.veil : undefined;
    if (scene.globe.material !== veil) scene.globe.material = veil;
    if (this.imagery) Object.assign(this.imagery, imageryLook(night));
    const q = qualitySettings(this.quality);
    this.viewer.shadows = q.shadows && night < 0.5;
    if (this.city) this.city.night = night;
  }

  /**
   * Shadows and ambient occlusion belong to the street. Over the rooftops they end in a visible ring and turn into
   * stripes, so they fade out as the camera climbs (only their strength: switching them off would recompile shaders).
   */
  private fadeShadows() {
    const { viewer } = this;
    if (!viewer.shadows) return;
    const high = smoothstep(220, 600, viewer.camera.positionCartographic.height);
    viewer.shadowMap.darkness = 0.5 + 0.5 * high;
    viewer.scene.postProcessStages.ambientOcclusion.uniforms.intensity = AO_INTENSITY * (1 - high);
  }

  destroy() { this.remove(); }
}
