import * as Cesium from 'cesium';
import { elevatedStation, FEATURED, type PartRole } from '../lib/stationModel';
import type { Direction, LineData, Station } from '../lib/types';

/** Each direction runs on its own track, offset this far to the left of the GTFS centreline. */
export const TRACK_OFFSET = 2.2;

export interface Geometry {
  /** centreline (between the two tracks) at rail level, per path vertex of direction 0 */
  centre: Cesium.Cartesian3[];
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
  const centre: Cesium.Cartesian3[] = [];
  let k = 0;
  for (const d of dirs) {
    ground[d.directionId] = d.path.map(() => (flat ? 0 : carto[k++].height || 0));
    const centreLine = d.path.map((p, i) => Cesium.Cartesian3.fromDegrees(p[0], p[1], ground[d.directionId][i] + p[2]));
    if (d.directionId === dirs[0].directionId) centre.push(...centreLine);
    orientations[d.directionId] = orientationsAlong(centreLine);
    positions[d.directionId] = centreLine.map((p, i) => lateral(p, orientations[d.directionId][i], TRACK_OFFSET));
  }
  const stationGround: Record<string, number> = {};
  line.stations.forEach((s) => (stationGround[s.id] = flat ? 0 : carto[k++].height || 0));
  return { centre, ground, positions, orientations, stationGround };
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

/** Move a point sideways (positive = left of the travel direction) using an orientation whose x axis is the travel direction. */
export function lateral(p: Cesium.Cartesian3, q: Cesium.Quaternion, metres: number): Cesium.Cartesian3 {
  const y = Cesium.Matrix3.getColumn(Cesium.Matrix3.fromQuaternion(q, scratchM3), 1, new Cesium.Cartesian3());
  return Cesium.Cartesian3.add(p, Cesium.Cartesian3.multiplyByScalar(y, metres, y), new Cesium.Cartesian3());
}
const scratchM3 = new Cesium.Matrix3();

const CONCRETE = Cesium.Color.fromCssColorString('#c9ceca');

/** Twin tunnel bores and the stations. The route itself is drawn by route.ts (far) and viaduct.ts (near). */
export function drawLine(viewer: Cesium.Viewer, line: LineData, geo: Geometry) {
  const color = Cesium.Color.fromCssColorString(line.color);
  const dir: Direction = line.directions['0'];
  const ds = new Cesium.CustomDataSource('line-' + line.id);
  viewer.dataSources.add(ds);
  for (const d of Object.values(line.directions)) {
    for (const [kind, from, to] of d.kinds) {
      if (kind !== 'tunnel' && kind !== 'cutting') continue;
      ds.entities.add({
        id: 'tube:' + d.directionId + ':' + from,
        polylineVolume: {
          positions: geo.positions[d.directionId].slice(Math.max(0, from - 1), to + 2).map((p) => offsetUp(p, 2.2)),
          shape: circle(2.75, 16),
          cornerType: Cesium.CornerType.ROUNDED,
          material: Cesium.Color.fromCssColorString('#a9bdb6').withAlpha(0.22),
        },
      });
    }
  }
  const featured = FEATURED[line.id];
  for (const s of line.stations) {
    if (s.id === featured && s.kind !== 'underground') addDetailedStation(ds, dir, geo, s, color);
    else addStation(ds, dir, geo, s, color);
  }
  return ds;
}

function addStation(ds: Cesium.CustomDataSource, dir: Direction, geo: Geometry, s: Station, color: Cesium.Color) {
  const g = geo.stationGround[s.id] ?? 0;
  const i = dir.stops.find((x) => x.stopId === s.id)?.i ?? 0;
  const q = geo.orientations['0'][i];
  const rail = geo.centre[i];
  const under = s.kind === 'underground';
  const add = (id: string, center: Cesium.Cartesian3, dims: Cesium.Cartesian3, material: Cesium.Color, orientation = q) =>
    ds.entities.add({ id: id + ':' + s.id, name: s.name, position: center, orientation, box: { dimensions: dims, material } });
  if (under) {
    // Platform cavern (visible in see-through mode) + a street-level entrance kiosk.
    add('station', offsetUp(rail, 2.5), new Cesium.Cartesian3(150, 18, 9), Cesium.Color.fromCssColorString('#f3efe6').withAlpha(0.35));
    add('entrance', Cesium.Cartesian3.fromDegrees(s.gtfs.lon, s.gtfs.lat, g + 2.2), new Cesium.Cartesian3(9, 6, 4.4), color,
      Cesium.Transforms.headingPitchRollQuaternion(Cesium.Cartesian3.fromDegrees(s.gtfs.lon, s.gtfs.lat, g), new Cesium.HeadingPitchRoll(0, 0, 0)));
    ds.entities.add({
      id: 'shaft:' + s.id,
      polyline: {
        positions: [Cesium.Cartesian3.fromDegrees(s.lon, s.lat, g), offsetUp(rail, 7)],
        width: 1.5,
        material: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.7), dashLength: 8 }),
        depthFailMaterial: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.35), dashLength: 8 }),
      },
    });
  } else {
    // Elevated station: wider deck, two side platforms, a light roof with a green fascia.
    add('station', offsetUp(rail, -1.2), new Cesium.Cartesian3(140, 17, 2.2), CONCRETE);
    for (const side of [-1, 1]) add('platform' + side, offsetUp(lateral(rail, q, side * 5.6), 0.55), new Cesium.Cartesian3(132, 3.4, 1.1), Cesium.Color.fromCssColorString('#dfe3e0'));
    add('roof', offsetUp(rail, 7.6), new Cesium.Cartesian3(140, 17.5, 0.5), Cesium.Color.fromCssColorString('#f4f6f5').withAlpha(0.93));
    for (const side of [-1, 1]) add('fascia' + side, offsetUp(lateral(rail, q, side * 8.8), 7.3), new Cesium.Cartesian3(140, 0.15, 1.0), color);
  }
}

const ROLE_COLOURS: Record<Exclude<PartRole, 'line'>, Cesium.Color> = {
  concrete: CONCRETE,
  platform: Cesium.Color.fromCssColorString('#dfe3e0'),
  tactile: Cesium.Color.fromCssColorString('#e8c22c'),
  glass: Cesium.Color.fromCssColorString('#a8c6c9').withAlpha(0.45),
  steel: Cesium.Color.fromCssColorString('#8d9496'),
  roof: Cesium.Color.fromCssColorString('#f4f6f5').withAlpha(0.93),
  sign: Cesium.Color.fromCssColorString('#20302b'),
  concourse: Cesium.Color.fromCssColorString('#e9ecea').withAlpha(0.8),
};
const X_AXIS = new Cesium.Cartesian3(1, 0, 0);
const Y_AXIS = new Cesium.Cartesian3(0, 1, 0);

/** The featured station in full: platforms, arched roof, concourse, escalators, lifts and a stair tower (src/lib/stationModel.ts). */
function addDetailedStation(ds: Cesium.CustomDataSource, dir: Direction, geo: Geometry, s: Station, color: Cesium.Color) {
  const i = dir.stops.find((x) => x.stopId === s.id)?.i ?? 0;
  const q = geo.orientations['0'][i];
  const rail = geo.centre[i];
  const ground = geo.stationGround[s.id] ?? 0;
  const railHeight = Math.max(4, Cesium.Cartographic.fromCartesian(rail).height - ground);
  const m = Cesium.Matrix3.fromQuaternion(q);
  elevatedStation(railHeight).forEach((p, k) => {
    let orientation = q;
    if (p.pitch) orientation = Cesium.Quaternion.multiply(orientation, Cesium.Quaternion.fromAxisAngle(Y_AXIS, -Cesium.Math.toRadians(p.pitch)), new Cesium.Quaternion());
    if (p.roll) orientation = Cesium.Quaternion.multiply(orientation, Cesium.Quaternion.fromAxisAngle(X_AXIS, Cesium.Math.toRadians(p.roll)), new Cesium.Quaternion());
    const offset = Cesium.Matrix3.multiplyByVector(m, new Cesium.Cartesian3(...p.at), new Cesium.Cartesian3());
    ds.entities.add({
      id: 'part' + k + ':' + s.id,
      name: s.name,
      position: Cesium.Cartesian3.add(rail, offset, new Cesium.Cartesian3()),
      orientation,
      box: { dimensions: new Cesium.Cartesian3(...p.size), material: p.role === 'line' ? color : ROLE_COLOURS[p.role] },
    });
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
