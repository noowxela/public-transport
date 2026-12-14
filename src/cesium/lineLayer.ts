import * as Cesium from 'cesium';
import type { Direction, LineData, Station } from '../lib/types';

export interface Geometry {
  /** ground height (m, ellipsoidal) per path vertex, per direction */
  ground: Record<string, number[]>;
  /** absolute rail-level positions per path vertex, per direction */
  positions: Record<string, Cesium.Cartesian3[]>;
  /** orientation (x axis along travel) per path vertex, per direction */
  orientations: Record<string, Cesium.Quaternion[]>;
  stationGround: Record<string, number>;
}

/** Sample terrain under every vertex (ellipsoid => 0) and build absolute positions + orientations. */
export async function buildGeometry(viewer: Cesium.Viewer, line: LineData): Promise<Geometry> {
  const tp = viewer.terrainProvider;
  const flat = tp instanceof Cesium.EllipsoidTerrainProvider;
  const dirs = Object.values(line.directions);
  const carto = dirs.flatMap((d) => d.path.map((p) => Cesium.Cartographic.fromDegrees(p[0], p[1])));
  carto.push(...line.stations.map((s) => Cesium.Cartographic.fromDegrees(s.lon, s.lat)));
  if (!flat) {
    try {
      await Cesium.sampleTerrainMostDetailed(tp, carto);
    } catch (err) {
      console.warn('Terrain sampling failed, assuming 0 m ground', err);
      carto.forEach((c) => (c.height = 0));
    }
  }
  const ground: Geometry['ground'] = {};
  const positions: Geometry['positions'] = {};
  const orientations: Geometry['orientations'] = {};
  let k = 0;
  for (const d of dirs) {
    ground[d.directionId] = d.path.map(() => (flat ? 0 : carto[k++].height || 0));
    positions[d.directionId] = d.path.map((p, i) => Cesium.Cartesian3.fromDegrees(p[0], p[1], ground[d.directionId][i] + p[2]));
    orientations[d.directionId] = orientationsAlong(positions[d.directionId]);
  }
  const stationGround: Record<string, number> = {};
  line.stations.forEach((s) => (stationGround[s.id] = flat ? 0 : carto[k++].height || 0));
  return { ground, positions, orientations, stationGround };
}

export function orientationsAlong(pos: Cesium.Cartesian3[]): Cesium.Quaternion[] {
  const tangent = new Cesium.Cartesian3();
  const m = new Cesium.Matrix3();
  return pos.map((p, i) => {
    const a = pos[Math.max(0, i - 1)];
    const b = pos[Math.min(pos.length - 1, i + 1)];
    Cesium.Cartesian3.subtract(b, a, tangent);
    if (Cesium.Cartesian3.magnitude(tangent) < 1e-6) return Cesium.Quaternion.clone(Cesium.Quaternion.IDENTITY);
    // rotationMatrixFromPositionVelocity does not normalise the velocity; an unnormalised one scales the box.
    Cesium.Cartesian3.normalize(tangent, tangent);
    Cesium.Transforms.rotationMatrixFromPositionVelocity(p, tangent, Cesium.Ellipsoid.WGS84, m);
    return Cesium.Quaternion.fromRotationMatrix(m);
  });
}

const KIND_LABEL: Record<string, string> = { tunnel: 'tunnel', cutting: 'cut & cover', elevated: 'viaduct', 'at-grade': 'at grade' };
export { KIND_LABEL };

/** Draw the alignment (track, tunnel tube, viaduct deck + piers) and the stations. */
export function drawLine(viewer: Cesium.Viewer, line: LineData, geo: Geometry) {
  const color = Cesium.Color.fromCssColorString(line.color);
  const dir: Direction = line.directions['0'];
  const pos = geo.positions['0'];
  const ground = geo.ground['0'];
  const ds = new Cesium.CustomDataSource('line-' + line.id);
  viewer.dataSources.add(ds);

  for (const [kind, from, to] of dir.kinds) {
    const slice = pos.slice(Math.max(0, from - 1), to + 2);
    ds.entities.add({
      id: 'track:' + kind + ':' + from,
      polyline: {
        positions: slice,
        width: 5,
        arcType: Cesium.ArcType.NONE,
        material: new Cesium.PolylineOutlineMaterialProperty({ color, outlineColor: Cesium.Color.WHITE.withAlpha(0.9), outlineWidth: 1.2 }),
        // Seen through the ground or buildings: a dashed line, so the tunnel is always readable.
        depthFailMaterial: new Cesium.PolylineDashMaterialProperty({ color: color.brighten(0.35, new Cesium.Color()), dashLength: 18 }),
      },
    });
    if (kind === 'tunnel' || kind === 'cutting') {
      ds.entities.add({
        id: 'tube:' + from,
        polylineVolume: {
          positions: slice.map((p) => offsetUp(p, 2.6)),
          shape: circle(3.4, 14),
          cornerType: Cesium.CornerType.ROUNDED,
          material: Cesium.Color.fromCssColorString('#9fb3ad').withAlpha(0.28),
        },
      });
    }
  }

  // Viaduct: one batched primitive for deck walls + piers (thousands of instances, one draw call each).
  const deck: Cesium.GeometryInstance[] = [];
  const piers: Cesium.GeometryInstance[] = [];
  for (const [kind, from, to] of dir.kinds) {
    if (kind !== 'elevated') continue;
    const idx: number[] = [];
    for (let i = from; i <= to; i++) idx.push(i);
    const deckPos = idx.map((i) => Cesium.Cartesian3.fromDegrees(dir.path[i][0], dir.path[i][1], 0));
    deck.push(new Cesium.GeometryInstance({
      geometry: new Cesium.WallGeometry({
        positions: deckPos,
        maximumHeights: idx.map((i) => ground[i] + dir.path[i][2] - 0.3),
        minimumHeights: idx.map((i) => ground[i] + dir.path[i][2] - 2.8),
      }),
    }));
    let last = -Infinity;
    for (const i of idx) {
      const h = dir.path[i][2];
      if (dir.path[i][3] - last < 36 || h < 4) continue;
      last = dir.path[i][3];
      const len = h - 2.8;
      piers.push(new Cesium.GeometryInstance({
        geometry: new Cesium.CylinderGeometry({ length: len, topRadius: 1.1, bottomRadius: 1.3, slices: 10 }),
        modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(dir.path[i][0], dir.path[i][1], ground[i] + len / 2)),
      }));
    }
  }
  const concrete = (alpha: number) => new Cesium.MaterialAppearance({
    material: Cesium.Material.fromType('Color', { color: Cesium.Color.fromCssColorString('#cfd5d2').withAlpha(alpha) }),
    faceForward: true,
    translucent: alpha < 1,
  });
  if (deck.length) viewer.scene.primitives.add(new Cesium.Primitive({ geometryInstances: deck, appearance: concrete(0.95), asynchronous: true }));
  if (piers.length) viewer.scene.primitives.add(new Cesium.Primitive({ geometryInstances: piers, appearance: concrete(1), asynchronous: true }));

  for (const s of line.stations) addStation(ds, line, dir, geo, s, color);
  return ds;
}

function addStation(ds: Cesium.CustomDataSource, line: LineData, dir: Direction, geo: Geometry, s: Station, color: Cesium.Color) {
  const g = geo.stationGround[s.id] ?? 0;
  const i = dir.stops.find((x) => x.stopId === s.id)?.i ?? 0;
  const q = geo.orientations['0'][i];
  const under = s.kind === 'underground';
  // Box spans from just under the rail to a roof above it.
  const bottom = g + s.height - (under ? 5 : 3);
  const top = g + s.height + (under ? 7 : 9);
  const center = Cesium.Cartesian3.fromDegrees(s.lon, s.lat, (bottom + top) / 2);
  ds.entities.add({
    id: 'station:' + s.id,
    name: s.name,
    position: center,
    orientation: q,
    box: {
      dimensions: new Cesium.Cartesian3(under ? 160 : 140, 24, top - bottom),
      material: (under ? Cesium.Color.fromCssColorString('#f3efe6').withAlpha(0.55) : Cesium.Color.fromCssColorString('#f3efe6').withAlpha(0.6)),
      outline: true,
      outlineColor: color,
    },
  });
  const labelHeight = under ? g + 22 : top + 14;
  if (under) {
    // Shaft marker from street level down to the platform.
    ds.entities.add({
      id: 'shaft:' + s.id,
      polyline: {
        positions: [Cesium.Cartesian3.fromDegrees(s.lon, s.lat, g + 20), Cesium.Cartesian3.fromDegrees(s.lon, s.lat, top)],
        width: 2,
        material: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.9), dashLength: 8 }),
        depthFailMaterial: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.6), dashLength: 8 }),
      },
    });
  }
  ds.entities.add({
    id: 'label:' + s.id,
    position: Cesium.Cartesian3.fromDegrees(s.lon, s.lat, labelHeight),
    point: {
      pixelSize: 9,
      color: Cesium.Color.WHITE,
      outlineColor: color,
      outlineWidth: 3,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    label: {
      text: s.name + '  ' + s.id,
      font: '600 13px "Inter", system-ui, sans-serif',
      fillColor: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.fromCssColorString('#0b1210'),
      outlineWidth: 4,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(10, -2),
      horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, s.id === line.commute.from || s.id === line.commute.to || s.order === 0 || s.order === line.stations.length - 1 ? 80000 : 16000),
      scaleByDistance: new Cesium.NearFarScalar(1500, 1, 30000, 0.75),
    },
  });
}

function circle(r: number, n: number) {
  const out: Cesium.Cartesian2[] = [];
  for (let k = 0; k < n; k++) out.push(new Cesium.Cartesian2(Math.cos((k / n) * 2 * Math.PI) * r, Math.sin((k / n) * 2 * Math.PI) * r));
  return out;
}

export function offsetUp(p: Cesium.Cartesian3, m: number) {
  const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(p, new Cesium.Cartesian3());
  return Cesium.Cartesian3.add(p, Cesium.Cartesian3.multiplyByScalar(up, m, up), new Cesium.Cartesian3());
}
