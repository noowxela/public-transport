import * as Cesium from 'cesium';
import { encodedStyleJson, fallbackStyleJson, GONE, TYPE_BASE, TYPE_STEP } from '../lib/buildingStyle';
import { ClearView, type Shot } from './clearView';

/**
 * Procedural facades for Cesium OSM Buildings. The tileset style encodes each building's estimated height, type
 * and an id hash into its colour (colorBlendMode REPLACE), and this fragment shader turns that into window grids,
 * floor lines, curtain walls, roof colours and lit windows at night. Positions are taken into a local ENU frame
 * via an eye->local matrix computed in double precision on the CPU every frame, so the grid does not swim.
 */
export const FACADE_GLSL = /* glsl */ `
float pt_hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float pt_band(float x, float lo, float hi, float w) {
  return clamp(smoothstep(lo - w, lo + w, x) - smoothstep(hi - w, hi + w, x), 0.0, 1.0);
}
// One level of the lit-window lattice: cells of 2^level window bays, a share of them switched on.
float pt_lamps(vec2 bays, float level, float share, vec2 footprint, float seed) {
  float size = exp2(level);
  vec2 cell = bays / size;
  vec2 f = fract(cell);
  vec2 w = footprint / size;
  float on = step(1.0 - share, pt_hash(floor(cell) * 1.37 + vec2(seed * 17.0, level * 3.1)));
  return on * pt_band(f.x, 0.2, 0.8, w.x) * pt_band(f.y, 0.28, 0.82, w.y);
}
vec3 pt_pick4(float r, vec3 a, vec3 b, vec3 c, vec3 d) {
  return r < 0.25 ? a : (r < 0.5 ? b : (r < 0.75 ? c : d));
}
// Buildings in front of the train being followed go as a whole: clearView.ts raises their level of "gone" and they
// dissolve. It only knows where the middle of a building is, so for a wide one there is also a slot as large as the
// train on the line of sight. The camera comes in as our own uniform so that the shadow pass, which has the sun as its
// camera, drops the same parts.
float pt_hides(vec3 p) {
  vec3 up = normalize(u_eye);
  vec3 a = u_trainA - up * dot(u_trainA, up);
  vec3 d = u_trainB - up * dot(u_trainB, up) - a;
  vec3 q = p - up * dot(p, up);
  // where along the train (0..1) the line of sight through this point arrives, and how far the train is behind it
  float k = dot(cross(a, q), up) / dot(cross(q, d), up);
  vec3 goal = a + d * clamp(k, 0.0, 1.0);
  float t = dot(q, goal) / dot(goal, goal);
  if (!(t > 0.01 && t < 0.97)) return 0.0;
  float above = dot(p, up) / t - dot(mix(u_trainA, u_trainB, clamp(k, 0.0, 1.0)), up);
  return 1.0 - smoothstep(0.0, 1.5, max(max(-k, k - 1.0) * length(d), max(-2.0 - above, above - 6.5)));
}
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  vec3 enc = floor(material.baseColor.rgb * 255.0 + 0.5);
  bool styled = enc.g < 249.5;
  float btype = floor((enc.g - ${TYPE_BASE}.0) / ${TYPE_STEP}.0);
  float gone = styled ? (enc.g - ${TYPE_BASE}.0 - btype * ${TYPE_STEP}.0) / ${GONE}.0 : 0.0;
  if (u_clear > 0.5) gone = max(gone, pt_hides(czm_inverseViewRotation * fsInput.attributes.positionEC + (czm_viewerPositionWC - u_eye)));
  vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
  if (1.0 - gone <= fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715))))) discard;
  if (u_enabled < 0.5 || !styled) return;
  float hgt = max(enc.r, 1.0);
  float rnd = enc.b / 251.0;
  float rnd2 = fract(rnd * 37.17 + 0.31);
  float rnd3 = fract(rnd * 91.73 + 0.57);

  vec3 posEC = fsInput.attributes.positionEC;
  vec3 pL = (u_eyeToLocal * vec4(posEC, 1.0)).xyz;
  vec3 nL = normalize((u_eyeToLocal * vec4(fsInput.attributes.normalEC, 0.0)).xyz);
  float px = max(length(posEC) * u_pixelSize, 0.001);

  bool house = btype == 1.0 || (btype == 0.0 && hgt <= 9.0);
  bool shed = btype == 4.0 || btype == 6.0;
  bool glassy = (btype == 3.0 && hgt > 22.0) || (hgt > 38.0 && rnd2 < 0.55);

  vec3 wall;
  if (house) wall = pt_pick4(rnd, vec3(0.93, 0.89, 0.80), vec3(0.95, 0.85, 0.72), vec3(0.89, 0.89, 0.86), vec3(0.95, 0.92, 0.76));
  else if (shed) wall = pt_pick4(rnd, vec3(0.80, 0.83, 0.85), vec3(0.70, 0.75, 0.79), vec3(0.86, 0.85, 0.82), vec3(0.60, 0.67, 0.72));
  else if (btype == 5.0) wall = pt_pick4(rnd, vec3(0.94, 0.91, 0.84), vec3(0.90, 0.83, 0.70), vec3(0.95, 0.95, 0.93), vec3(0.84, 0.76, 0.64));
  else wall = pt_pick4(rnd, vec3(0.92, 0.91, 0.88), vec3(0.85, 0.83, 0.79), vec3(0.78, 0.78, 0.77), vec3(0.93, 0.87, 0.79));
  vec3 glass = pt_pick4(rnd3, vec3(0.27, 0.37, 0.43), vec3(0.35, 0.41, 0.46), vec3(0.22, 0.32, 0.35), vec3(0.45, 0.51, 0.55));

  vec3 roof;
  if (house) roof = rnd2 < 0.3 ? vec3(0.62, 0.38, 0.30) : (rnd2 < 0.48 ? vec3(0.52, 0.36, 0.30) : (rnd2 < 0.72 ? vec3(0.52, 0.52, 0.53) : (rnd2 < 0.88 ? vec3(0.66, 0.67, 0.68) : vec3(0.50, 0.54, 0.58))));
  else if (shed) roof = pt_pick4(rnd2, vec3(0.74, 0.76, 0.77), vec3(0.62, 0.66, 0.68), vec3(0.36, 0.49, 0.62), vec3(0.68, 0.54, 0.44));
  else roof = pt_pick4(rnd2, vec3(0.62, 0.61, 0.58), vec3(0.54, 0.54, 0.52), vec3(0.68, 0.66, 0.62), vec3(0.47, 0.49, 0.49));
  float roofDetail = 1.0 - smoothstep(0.4, 1.2, px);
  roof *= mix(1.0, 0.88 + 0.12 * pt_hash(floor(pL.xy / 3.5) + rnd * 13.0), roofDetail);

  // Facade grid: u runs along the wall, z up; one cell = one window bay x one storey.
  vec2 nh = normalize(nL.xy + vec2(1e-5, 0.0));
  float u = dot(pL.xy, vec2(-nh.y, nh.x));
  float floorH = house ? 3.0 : (shed ? 5.0 : (btype == 3.0 || glassy ? 3.8 : 3.1));
  float colW = glassy ? 1.5 : (house ? 3.2 : (shed ? 6.0 : 2.6 + rnd3 * 1.2));
  float coverage = glassy ? 0.6 : (shed ? 0.07 : (house ? 0.16 : 0.36));
  float litFrac = shed ? 0.12 : (btype == 3.0 ? 0.55 : (house ? 0.42 : 0.5));
  // Early-out: once a window bay is under ~1 px the grid is replaced by its average colour (cheap and alias-free).
  float detail = 1.0 - smoothstep(0.3, 0.75, px / (min(colW, floorH) * u_detail));
  float win = coverage;
  float slab = 0.0;
  float wv = rnd3;
  vec2 bays = vec2(u / colW, (pL.z + rnd * floorH) / floorH);
  if (detail > 0.0) {
    vec2 f = fract(bays);
    vec2 aa = vec2(px / colW, px / floorH) * 0.75 + 0.002;
    float w;
    if (glassy) w = pt_band(f.x, 0.04, 0.96, aa.x) * pt_band(f.y, 0.24, 0.985, aa.y);
    else if (shed) w = pt_band(f.y, 0.62, 0.8, aa.y) * pt_band(f.x, 0.1, 0.9, aa.x) * step(0.5, pt_hash(vec2(floor(bays.x), 3.0) + rnd));
    else if (house) w = pt_band(f.x, 0.3, 0.7, aa.x) * pt_band(f.y, 0.35, 0.8, aa.y);
    else w = pt_band(f.x, 0.18, 0.82, aa.x) * pt_band(f.y, 0.3, 0.82, aa.y);
    win = mix(coverage, w, detail);
    slab = glassy ? 0.0 : (1.0 - pt_band(f.y, 0.05, 1.0, aa.y)) * detail;
    wv = pt_hash(floor(bays) + rnd * 71.0);
  }
  float rib = shed ? (0.5 + 0.5 * sin(u * 12.566)) * (1.0 - smoothstep(0.08, 0.25, px)) : 0.0;
  vec3 facade = wall * (1.0 - 0.13 * slab - 0.06 * rib);

  vec3 V = normalize(-posEC);
  float fres = pow(1.0 - clamp(abs(dot(normalize(fsInput.attributes.normalEC), V)), 0.0, 1.0), 3.0);
  vec3 sky = mix(vec3(0.58, 0.67, 0.77), vec3(0.05, 0.07, 0.12), u_night);
  vec3 glassCol = mix(glass, sky, 0.3 + 0.5 * fres);
  if (!glassy) glassCol = mix(glassCol, vec3(0.58, 0.53, 0.46), step(0.78, wv) * 0.55 * detail);
  glassCol *= 1.0 - 0.65 * u_night;
  vec3 wallAlbedo = mix(facade, glassCol, win);

  // Lit windows. Up close every bay has its own lamp. With distance the lattice coarsens, cross-fading between levels,
  // so a far tower stays a dark shape with points of light: no even glow, and nothing shimmers.
  float lamps = 0.0;
  if (u_night > 0.0 && abs(nL.z) < 0.6) {
    float facing = max(0.25, abs(dot(normalize(fsInput.attributes.normalEC), V)));
    vec2 footprint = vec2(px / (colW * facing), px / floorH);
    float level = clamp(log2(max(footprint.x, footprint.y) * 2.8), 0.0, 5.0);
    float low = floor(level);
    float seed = rnd + floor(dot(nh, vec2(3.1, 7.7))) * 0.13;
    lamps = mix(pt_lamps(bays, low, litFrac * pow(0.86, low), footprint * 0.75, seed), pt_lamps(bays, low + 1.0, litFrac * pow(0.86, low + 1.0), footprint * 0.75, seed), smoothstep(0.55, 1.0, level - low));
  }
  vec3 lamp = mix(vec3(1.0, 0.76, 0.45), vec3(0.86, 0.92, 1.0), step(0.72, fract(rnd * 53.3) + 0.2 * (wv - 0.5)));
  vec3 emissive = lamp * lamps * u_night * 1.7;

  float isRoof = smoothstep(0.55, 0.75, abs(nL.z));
  vec3 albedo = mix(wallAlbedo, roof, isRoof);
  material.diffuse = czm_srgbToLinear(albedo);
  material.roughness = mix(mix(0.88, glassy ? 0.12 : 0.3, win), 0.92, isRoof);
  material.specular = vec3(mix(0.04, glassy ? 0.3 : 0.1, win * (1.0 - isRoof)));
  // Sky reflection on glass and a soft skylight fill: independent of the sun direction, so shaded facades
  // still read as glass/plaster instead of going black. Both fade out at night.
  float day = 1.0 - u_night;
  vec3 reflection = sky * (0.12 + 0.4 * fres) * win * (glassy ? 1.0 : 0.45) * day;
  vec3 fill = material.diffuse * u_fill * day;
  vec3 dusk = vec3(0.006, 0.015, 0.027) * u_night; // walls and roofs fade to the navy of the night map, not to black
  material.emissive = (emissive + reflection) * (1.0 - isRoof) + fill + dusk;
}
`;

export interface CityOptions { shader: boolean; underground: boolean; detail: number }

export class CityLook {
  readonly shader: Cesium.CustomShader;
  private localFromWorld: Cesium.Matrix4;
  private scratch = new Cesium.Matrix4();
  private remove: () => void;
  private opts: CityOptions = { shader: true, underground: false, detail: 1 };
  private styleKey = '';
  /** set when the shader failed to compile/run and was switched off */
  failed = false;
  night = 0;
  private lastNight = -1;
  /** skylight on shaded facades by day */
  fill = 0.5;
  private clearing = false;
  private clearView: ClearView;

  constructor(private viewer: Cesium.Viewer, private tileset: Cesium.Cesium3DTileset, centre = Cesium.Cartesian3.fromDegrees(101.69, 3.12)) {
    this.localFromWorld = Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(centre), new Cesium.Matrix4());
    this.shader = new Cesium.CustomShader({
      mode: Cesium.CustomShaderMode.MODIFY_MATERIAL,
      lightingModel: Cesium.LightingModel.PBR,
      uniforms: {
        u_eyeToLocal: { type: Cesium.UniformType.MAT4, value: new Cesium.Matrix4() },
        u_pixelSize: { type: Cesium.UniformType.FLOAT, value: 0.001 },
        u_night: { type: Cesium.UniformType.FLOAT, value: 0 },
        u_enabled: { type: Cesium.UniformType.FLOAT, value: 1 },
        u_detail: { type: Cesium.UniformType.FLOAT, value: 1 },
        u_fill: { type: Cesium.UniformType.FLOAT, value: 0.5 },
        u_clear: { type: Cesium.UniformType.FLOAT, value: 0 },
        u_eye: { type: Cesium.UniformType.VEC3, value: new Cesium.Cartesian3(1, 0, 0) },
        u_trainA: { type: Cesium.UniformType.VEC3, value: new Cesium.Cartesian3() },
        u_trainB: { type: Cesium.UniformType.VEC3, value: new Cesium.Cartesian3() },
      },
      fragmentShaderText: FACADE_GLSL,
    });
    this.clearView = new ClearView(viewer, tileset, this.localFromWorld, () => this.usingShader);
    this.remove = viewer.scene.preRender.addEventListener(() => this.tick());
    this.apply(this.opts);
  }

  apply(opts: Partial<CityOptions>) {
    this.opts = { ...this.opts, ...opts };
    const useShader = this.opts.shader && !this.failed;
    const alpha = this.opts.underground ? 0.2 : 1.0;
    // Re-styling re-evaluates every loaded feature on the CPU, so only do it when the style really changes.
    const key = useShader + ':' + alpha;
    if (key !== this.styleKey) {
      this.styleKey = key;
      this.tileset.customShader = useShader ? this.shader : undefined;
      this.tileset.colorBlendMode = useShader ? Cesium.Cesium3DTileColorBlendMode.REPLACE : Cesium.Cesium3DTileColorBlendMode.HIGHLIGHT;
      this.tileset.style = new Cesium.Cesium3DTileStyle(useShader ? encodedStyleJson(alpha) : fallbackStyleJson(alpha));
    }
    this.viewer.scene.requestRender();
  }

  get usingShader() { return this.opts.shader && !this.failed; }

  /** Keep buildings out of the way between the camera and the train it follows; null = leave them alone. */
  setClearView(shot: Shot | null) {
    if (!shot && !this.clearing) return;
    this.clearing = !!shot;
    this.clearView.set(shot);
    this.shader.setUniform('u_clear', shot ? 1 : 0);
    if (!shot) return;
    const eye = Cesium.Cartesian3.clone(this.viewer.camera.positionWC, new Cesium.Cartesian3());
    this.shader.setUniform('u_eye', eye);
    this.shader.setUniform('u_trainA', Cesium.Cartesian3.subtract(shot.ends[0], eye, new Cesium.Cartesian3()));
    this.shader.setUniform('u_trainB', Cesium.Cartesian3.subtract(shot.ends[1], eye, new Cesium.Cartesian3()));
  }

  /** Turn the shader off for good (e.g. after a render error) and keep the plain-colour style. */
  disableShader() { this.failed = true; this.apply({}); }

  private tick() {
    this.clearView.tick();
    const cam = this.viewer.camera;
    Cesium.Matrix4.multiply(this.localFromWorld, cam.inverseViewMatrix, this.scratch);
    this.shader.setUniform('u_eyeToLocal', Cesium.Matrix4.clone(this.scratch, new Cesium.Matrix4()));
    const fr = cam.frustum as Cesium.PerspectiveFrustum;
    const h = this.viewer.scene.canvas.height || 800;
    const fovy = fr.fovy ?? Cesium.Math.toRadians(60);
    this.shader.setUniform('u_pixelSize', (2 * Math.tan(fovy / 2)) / h);
    this.shader.setUniform('u_night', this.night);
    this.shader.setUniform('u_fill', this.fill);
    // lit windows carry the night skyline, so they stay separate twice as far out as the daytime grid does
    this.shader.setUniform('u_detail', this.opts.detail * (1 + this.night));
    // The default image-based lighting is a daytime sky; fade it out at night so walls do not glow.
    if (this.night !== this.lastNight) {
      this.lastNight = this.night;
      this.tileset.imageBasedLighting.imageBasedLightingFactor = new Cesium.Cartesian2(1 - 0.85 * this.night, 1 - 0.85 * this.night);
    }
  }

  destroy() { this.remove(); this.clearView.destroy(); }
}
