import * as Cesium from 'cesium';
import { CityLook } from './city';
import { Environment, QUALITY_CHOICES, QUALITIES, type Quality, type QualityChoice } from './environment';
import { RenderPacer } from './renderPacer';
import { PerfMonitor } from './perfMonitor';
import { lens } from '../lib/fit';

export interface ViewerSetup {
  viewer: Cesium.Viewer;
  hasIon: boolean;
  buildings: Cesium.Cesium3DTileset | null;
  city: CityLook | null;
  env: Environment;
  pacer: RenderPacer;
  perf: PerfMonitor;
  warnings: string[];
  /** called when rendering hit an error that the facade-shader fallback could not absorb */
  onRenderError?: (message: string) => void;
}

const QUALITY_KEY = 'pt.quality2';
/** New name whenever the presets change, so that Auto measures again. */
const AUTO_KEY = 'pt.autoQuality2';
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
/** The user's choice (default Auto). ?quality= overrides for this visit. */
export function initialQuality(param: string | null): QualityChoice {
  const q = (param ?? store.get(QUALITY_KEY) ?? 'auto') as QualityChoice;
  return QUALITY_CHOICES.includes(q) ? q : 'auto';
}
export function saveQuality(q: QualityChoice) { store.set(QUALITY_KEY, q); }
/** Preset Auto settled on earlier on this device, if any. */
export function savedAutoQuality(): Quality | null {
  const q = store.get(AUTO_KEY) as Quality | null;
  return q && QUALITIES.includes(q) ? q : null;
}
export function saveAutoQuality(q: Quality) { store.set(AUTO_KEY, q); }

const OSM_CREDIT = new Cesium.Credit(
  'Map tiles © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>',
  true,
);

/** Create the viewer. With an ion token: World Terrain + Bing imagery + OSM Buildings; without: ellipsoid + OSM tiles. */
export async function createViewer(container: HTMLElement, creditContainer: HTMLElement, token: string | undefined): Promise<ViewerSetup> {
  const warnings: string[] = [];
  const hasIon = !!token;
  if (token) Cesium.Ion.defaultAccessToken = token;

  const viewer = new Cesium.Viewer(container, {
    animation: false,
    timeline: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    scene3DOnly: true,
    navigationHelpButton: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: true,
    shouldAnimate: true,
    creditContainer,
    baseLayer: false,
    msaaSamples: 4,
    showRenderLoopErrors: false,
    shadows: false,
    terrainShadows: Cesium.ShadowMode.RECEIVE_ONLY,
  });
  const { scene } = viewer;
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.baseColor = Cesium.Color.fromCssColorString('#1d2321');
  if (scene.skyAtmosphere) scene.skyAtmosphere.show = true;
  scene.fog.enabled = true;
  // Stop the default double-click "track entity" behaviour; we handle selection ourselves.
  viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

  // No-token fallback: OpenStreetMap standard tiles (light, attributed use per the OSMF tile usage policy), muted.
  const addOsmTiles = () => {
    const layer = viewer.imageryLayers.addImageryProvider(new Cesium.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/', maximumLevel: 19, credit: OSM_CREDIT }));
    layer.saturation = 0.35;
    layer.brightness = 0.92;
    return layer;
  };

  let buildings: Cesium.Cesium3DTileset | null = null;
  let imagery: Cesium.ImageryLayer | undefined;
  if (hasIon) {
    try {
      imagery = Cesium.ImageryLayer.fromWorldImagery({});
      viewer.imageryLayers.add(imagery);
      // Await the terrain provider before anything samples heights. (scene.setTerrain() resolves later, so
      // the first version sampled the ellipsoid and the whole line ended up ~30-90 m under the KL terrain.)
      scene.terrainProvider = await Cesium.createWorldTerrainAsync();
    } catch (err) {
      console.warn('Cesium ion assets failed to load', err);
      warnings.push('Cesium ion assets could not be loaded (check the token and its allowed URLs). Falling back to a flat map.');
      viewer.imageryLayers.removeAll();
      imagery = addOsmTiles();
      scene.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    }
    if (scene.terrainProvider instanceof Cesium.CesiumTerrainProvider) {
      try {
        // Without the black edge lines the blocks read as buildings, and tiles load with less work.
        buildings = await Cesium.createOsmBuildingsAsync({ showOutline: false });
        // How much detail is loaded, and whether it thins out towards the horizon, is set per graphics preset.
        Object.assign(buildings, {
          maximumScreenSpaceError: 11,
          dynamicScreenSpaceErrorDensity: 2.0e-4,
          dynamicScreenSpaceErrorFactor: 24,
          foveatedConeSize: 0.2,
          cullRequestsWhileMoving: true,
          cullRequestsWhileMovingMultiplier: 60,
          cacheBytes: 256 * 1024 * 1024,
          maximumCacheOverflowBytes: 128 * 1024 * 1024,
          preloadWhenHidden: false,
        } satisfies Partial<Cesium.Cesium3DTileset>);
        scene.primitives.add(buildings);
      } catch (err) {
        console.warn('OSM Buildings failed to load', err);
        warnings.push('Cesium OSM Buildings could not be loaded; showing terrain and imagery only.');
      }
    }
  } else {
    imagery = addOsmTiles();
  }
  let city: CityLook | null = null;
  if (buildings) {
    try {
      city = new CityLook(viewer, buildings);
    } catch (err) {
      console.warn('Facade shader unavailable', err);
      warnings.push('Procedural building facades are not supported here; using plain colours.');
    }
  }
  const env = new Environment(viewer, imagery, city, buildings);
  const pacer = new RenderPacer(viewer);
  const perf = new PerfMonitor(viewer, buildings);
  env.listeners.push((s) => { pacer.fps = s.animFps; });
  const setup: ViewerSetup = { viewer, hasIon, buildings, city, env, pacer, perf, warnings };
  // If the facade shader breaks rendering on some GPU, drop it, keep the plain-colour style and restart.
  scene.renderError.addEventListener((_s: Cesium.Scene, err: unknown) => {
    console.warn('Render error', err);
    if (city && city.usingShader) {
      city.disableShader();
      setup.onRenderError?.('Procedural building facades failed on this GPU and were switched off.');
      viewer.useDefaultRenderLoop = true;
    } else {
      setup.onRenderError?.('Rendering stopped: ' + (err instanceof Error ? err.message : String(err)).slice(0, 160));
    }
  });
  // With showRenderLoopErrors off, an exception outside scene.render (e.g. in an entity callback) stops the loop
  // silently. Report it and restart a few times instead of freezing.
  let restarts = 0;
  const watchdog = window.setInterval(() => {
    if (viewer.isDestroyed()) { window.clearInterval(watchdog); return; }
    if (viewer.useDefaultRenderLoop) return;
    console.error('Cesium render loop stopped');
    if (restarts++ < 3) { viewer.useDefaultRenderLoop = true; return; }
    window.clearInterval(watchdog);
    setup.onRenderError?.('Rendering stopped after repeated errors. Reload the page or pick a lower Graphics preset.');
  }, 1000);
  // The lens follows the shape of the map, see lens().
  scene.preRender.addEventListener(() => {
    const fov = lens(scene.canvas.clientWidth || 1, scene.canvas.clientHeight || 1);
    const frustum = viewer.camera.frustum as Cesium.PerspectiveFrustum;
    if (Math.abs((frustum.fov ?? 0) - fov) > 1e-4) frustum.fov = fov;
  });
  // From far away terrain tiles are coarser than the viaduct is high and swallow parts of the line and its stations,
  // so only depth-test against terrain when the camera is low enough for hills to matter.
  scene.preRender.addEventListener(() => { scene.globe.depthTestAgainstTerrain = viewer.camera.positionCartographic.height < 15000; });
  // In see-through mode the camera may go under the street; keep it from sinking out of sight.
  scene.preRender.addEventListener(() => {
    if (!scene.globe.translucency.enabled || !Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)) return;
    const c = viewer.camera.positionCartographic;
    if (c.height < -120) viewer.camera.position = Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, -120);
  });
  return setup;
}

/**
 * Make the ground see-through so tunnels and underground stations are visible. Buildings can go translucent with it
 * (looking down on the whole tunnel) or stay solid (riding along: city.setClearView keeps them out of the way).
 */
export function setSeeThrough(setup: ViewerSetup, ground: boolean, buildings = ground) {
  const { scene } = setup.viewer;
  const t = scene.globe.translucency;
  t.enabled = ground;
  t.frontFaceAlphaByDistance = new Cesium.NearFarScalar(300, 0.25, 20000, 0.6);
  t.backFaceAlpha = 0.3;
  scene.screenSpaceCameraController.enableCollisionDetection = !ground;
  setup.env.seeThrough = ground;
  if (setup.city) setup.city.apply({ underground: buildings });
  else if (setup.buildings) setup.buildings.style = new Cesium.Cesium3DTileStyle({ color: buildings ? "color('white', 0.2)" : "color('white', 1.0)" });
  scene.requestRender();
}
