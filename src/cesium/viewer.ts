import * as Cesium from 'cesium';
import { CityLook } from './city';
import { Environment, QUALITIES, type Quality } from './environment';

export interface ViewerSetup {
  viewer: Cesium.Viewer;
  hasIon: boolean;
  buildings: Cesium.Cesium3DTileset | null;
  city: CityLook | null;
  env: Environment;
  warnings: string[];
  /** called when rendering hit an error that the facade-shader fallback could not absorb */
  onRenderError?: (message: string) => void;
}

const QUALITY_KEY = 'pt.quality';
export function initialQuality(param: string | null): Quality {
  const q = (param ?? localStorage.getItem(QUALITY_KEY) ?? 'balanced') as Quality;
  return QUALITIES.includes(q) ? q : 'balanced';
}
export function saveQuality(q: Quality) { try { localStorage.setItem(QUALITY_KEY, q); } catch { /* private mode */ } }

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
        buildings = await Cesium.createOsmBuildingsAsync();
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
  const env = new Environment(viewer, imagery, city);
  const setup: ViewerSetup = { viewer, hasIon, buildings, city, env, warnings };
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
  // In see-through mode the camera may go under the street; keep it from sinking out of sight.
  scene.preRender.addEventListener(() => {
    if (!scene.globe.translucency.enabled || !Cesium.Matrix4.equals(viewer.camera.transform, Cesium.Matrix4.IDENTITY)) return;
    const c = viewer.camera.positionCartographic;
    if (c.height < -120) viewer.camera.position = Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, -120);
  });
  return setup;
}

/** Make the ground (and buildings) see-through so tunnels and underground stations are visible. */
export function setUnderground(setup: ViewerSetup, on: boolean) {
  const { scene } = setup.viewer;
  const t = scene.globe.translucency;
  t.enabled = on;
  t.frontFaceAlphaByDistance = new Cesium.NearFarScalar(300, 0.25, 20000, 0.85);
  t.backFaceAlpha = 0.3;
  scene.screenSpaceCameraController.enableCollisionDetection = !on;
  if (setup.city) setup.city.apply({ underground: on });
  else if (setup.buildings) setup.buildings.style = new Cesium.Cesium3DTileStyle({ color: on ? "color('white', 0.35)" : "color('white', 1.0)" });
}

export const OVERVIEW = {
  destination: Cesium.Cartesian3.fromDegrees(101.712, 2.80, 31000),
  orientation: { heading: Cesium.Math.toRadians(-8), pitch: Cesium.Math.toRadians(-42), roll: 0 },
};

export const UNDERGROUND_VIEW = {
  destination: Cesium.Cartesian3.fromDegrees(101.6925, 3.1318, 230),
  orientation: { heading: Cesium.Math.toRadians(-20), pitch: Cesium.Math.toRadians(-12), roll: 0 },
};
