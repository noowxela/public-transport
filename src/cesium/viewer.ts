import * as Cesium from 'cesium';

export interface ViewerSetup {
  viewer: Cesium.Viewer;
  hasIon: boolean;
  buildings: Cesium.Cesium3DTileset | null;
  warnings: string[];
}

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
  if (hasIon) {
    try {
      viewer.imageryLayers.add(Cesium.ImageryLayer.fromWorldImagery({}));
      scene.setTerrain(Cesium.Terrain.fromWorldTerrain());
      buildings = await Cesium.createOsmBuildingsAsync();
      scene.primitives.add(buildings);
    } catch (err) {
      console.warn('Cesium ion assets failed to load', err);
      warnings.push('Cesium ion assets could not be loaded (check the token and its allowed URLs). Falling back to a flat map.');
      viewer.imageryLayers.removeAll();
      addOsmTiles();
      scene.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    }
  } else {
    addOsmTiles();
  }
  return { viewer, hasIon, buildings, warnings };
}

/** Make the ground (and buildings) see-through so tunnels and underground stations are visible. */
export function setUnderground(setup: ViewerSetup, on: boolean) {
  const { scene } = setup.viewer;
  const t = scene.globe.translucency;
  t.enabled = on;
  t.frontFaceAlphaByDistance = new Cesium.NearFarScalar(300, 0.25, 20000, 0.85);
  t.backFaceAlpha = 0.3;
  scene.screenSpaceCameraController.enableCollisionDetection = !on;
  if (setup.buildings) {
    setup.buildings.style = new Cesium.Cesium3DTileStyle({ color: on ? "color('white', 0.35)" : "color('white', 1.0)" });
  }
}

export const OVERVIEW = {
  destination: Cesium.Cartesian3.fromDegrees(101.712, 2.80, 31000),
  orientation: { heading: Cesium.Math.toRadians(-8), pitch: Cesium.Math.toRadians(-42), roll: 0 },
};

export const UNDERGROUND_VIEW = {
  destination: Cesium.Cartesian3.fromDegrees(101.6925, 3.1318, 230),
  orientation: { heading: Cesium.Math.toRadians(-20), pitch: Cesium.Math.toRadians(-12), roll: 0 },
};
