import * as Cesium from 'cesium';
import { nightFactor, smoothstep, solarPosition, sunEnu } from '../lib/sun';
import type { CityLook } from './city';

export type Quality = 'low' | 'balanced' | 'high';
export const QUALITIES: Quality[] = ['low', 'balanced', 'high'];

export interface QualitySettings { shadows: boolean; shadowSize: number; softShadows: boolean; shadowDistance: number; ao: boolean; facadeShader: boolean }

export function qualitySettings(q: Quality): QualitySettings {
  switch (q) {
    case 'low': return { shadows: false, shadowSize: 1024, softShadows: false, shadowDistance: 1000, ao: false, facadeShader: false };
    case 'high': return { shadows: true, shadowSize: 4096, softShadows: true, shadowDistance: 3500, ao: true, facadeShader: true };
    default: return { shadows: true, shadowSize: 2048, softShadows: false, shadowDistance: 1800, ao: false, facadeShader: true };
  }
}

const LAT = 3.12; const LON = 101.69;
const MOON_ENU = Cesium.Cartesian3.normalize(new Cesium.Cartesian3(0.45, 0.35, -0.82), new Cesium.Cartesian3());
const DAY = new Cesium.Color(1.0, 0.98, 0.95);
const LOW_SUN = new Cesium.Color(1.0, 0.8, 0.6);
const MOON = new Cesium.Color(0.55, 0.65, 0.95);

/**
 * Sun/moon lighting driven by the Cesium clock (a light direction clamped above the horizon so streets never go
 * black), night factor for lit windows and imagery dimming, plus the shadow / AO / facade-shader quality presets.
 */
export class Environment {
  readonly light: Cesium.DirectionalLight;
  quality: Quality = 'balanced';
  night = 0;
  sunElevation = 90;
  private enu: Cesium.Matrix4;
  private remove: () => void;
  private lastMs = Number.NaN;

  constructor(private viewer: Cesium.Viewer, private imagery: Cesium.ImageryLayer | undefined, private city: CityLook | null) {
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
    sm.darkness = 0.45;
    sm.fadingEnabled = true;
    this.remove = scene.preRender.addEventListener(() => this.tick());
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
      ao.uniforms.intensity = 1.4;
      ao.uniforms.bias = 0.25;
      ao.uniforms.lengthCap = 0.3;
      ao.uniforms.stepSize = 1.6;
      ao.uniforms.frustumLength = 1200;
      ao.uniforms.blurStepSize = 1.2;
      ao.uniforms.ambientOcclusionOnly = false;
    }
    this.city?.apply({ shader: s.facadeShader });
    this.lastMs = Number.NaN;
    this.tick();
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
    if (this.imagery) { this.imagery.brightness = 1 - 0.72 * night; this.imagery.saturation = 1 - 0.5 * night; }
    const q = qualitySettings(this.quality);
    this.viewer.shadows = q.shadows && night < 0.5;
    if (this.city) this.city.night = night;
  }

  destroy() { this.remove(); }
}
