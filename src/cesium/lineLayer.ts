import * as Cesium from 'cesium';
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

function orientedBox(center: Cesium.Cartesian3, q: Cesium.Quaternion, dims: Cesium.Cartesian3) {
  return new Cesium.GeometryInstance({
    geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: dims, vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat }),
    modelMatrix: Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromQuaternion(q), center),
  });
}

/** Draw the alignment (rails, twin tunnel bores, viaduct deck + piers) and the stations. */
export function drawLine(viewer: Cesium.Viewer, line: LineData, geo: Geometry) {
  const color = Cesium.Color.fromCssColorString(line.color);
  const dir: Direction = line.directions['0'];
  const ground = geo.ground['0'];
  const ds = new Cesium.CustomDataSource('line-' + line.id);
  viewer.dataSources.add(ds);
  const railColor = Cesium.Color.fromCssColorString('#2c8a5a');

  // Rails: one thin line per track, depth-tested like everything else. Only tunnels get a faint dashed
  // "seen through the ground" style, so the underground route stays legible without floating on the map.
  for (const d of Object.values(line.directions)) {
    const pos = geo.positions[d.directionId];
    for (const [kind, from, to] of d.kinds) {
      const slice = pos.slice(Math.max(0, from - 1), to + 2).map((p) => offsetUp(p, 0.1));
      const under = kind === 'tunnel' || kind === 'cutting';
      ds.entities.add({
        id: 'track:' + d.directionId + ':' + kind + ':' + from,
        polyline: {
          positions: slice,
          width: under ? 2 : 2.5,
          arcType: Cesium.ArcType.NONE,
          material: under ? new Cesium.PolylineDashMaterialProperty({ color: railColor.withAlpha(0.8), dashLength: 14 }) : railColor,
          depthFailMaterial: under ? new Cesium.PolylineDashMaterialProperty({ color: railColor.brighten(0.3, new Cesium.Color()).withAlpha(0.4), dashLength: 14 }) : undefined,
        },
      });
      if (under) {
        ds.entities.add({
          id: 'tube:' + d.directionId + ':' + from,
          polylineVolume: {
            positions: slice.map((p) => offsetUp(p, 2.2)),
            shape: circle(2.75, 16),
            cornerType: Cesium.CornerType.ROUNDED,
            material: Cesium.Color.fromCssColorString('#a9bdb6').withAlpha(0.22),
          },
        });
      }
    }
  }

  // Viaduct: a U-shaped box-girder deck (with parapets) swept along the centreline, plus piers with
  // pier caps, each batched into a single Primitive.
  const deck: Cesium.GeometryInstance[] = [];
  const piers: Cesium.GeometryInstance[] = [];
  const caps: Cesium.GeometryInstance[] = [];
  const deckShape = [[-4.9, -2.3], [4.9, -2.3], [4.9, 0.55], [4.65, 0.55], [4.65, -0.2], [-4.65, -0.2], [-4.65, 0.55], [-4.9, 0.55]]
    .map(([x, y]) => new Cesium.Cartesian2(x, y));
  const DECK_MID = (-2.3 + 0.55) / 2;
  for (const [kind, from, to] of dir.kinds) {
    if (kind !== 'elevated') continue;
    const idx: number[] = [];
    for (let i = Math.max(0, from - 1); i <= Math.min(dir.path.length - 1, to + 1); i++) idx.push(i);
    deck.push(new Cesium.GeometryInstance({
      geometry: new Cesium.PolylineVolumeGeometry({
        // PolylineVolumeGeometry centres the shape's bounding box on the line, so shift the line instead.
        polylinePositions: idx.map((i) => offsetUp(geo.centre[i], DECK_MID)),
        shapePositions: deckShape,
        cornerType: Cesium.CornerType.MITERED,
        vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
      }),
    }));
    let last = -Infinity;
    for (const i of idx) {
      const h = dir.path[i][2];
      if (dir.path[i][3] - last < 34 || h < 6) continue;
      last = dir.path[i][3];
      const len = h - 3.6;
      piers.push(new Cesium.GeometryInstance({
        geometry: new Cesium.CylinderGeometry({ length: len, topRadius: 1.15, bottomRadius: 1.35, slices: 14, vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat }),
        modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(dir.path[i][0], dir.path[i][1], ground[i] + len / 2)),
      }));
      caps.push(orientedBox(offsetUp(geo.centre[i], -2.95), geo.orientations['0'][i], new Cesium.Cartesian3(2.4, 7.2, 1.3)));
    }
  }
  const concrete = new Cesium.MaterialAppearance({ material: Cesium.Material.fromType('Color', { color: CONCRETE }), faceForward: true, translucent: false });
  if (deck.length) viewer.scene.primitives.add(new Cesium.Primitive({ geometryInstances: deck, appearance: concrete, asynchronous: true }));
  if (piers.length) viewer.scene.primitives.add(new Cesium.Primitive({ geometryInstances: [...piers, ...caps], appearance: concrete, asynchronous: true }));

  for (const s of line.stations) addStation(ds, line, dir, geo, s, color);
  return ds;
}

function addStation(ds: Cesium.CustomDataSource, line: LineData, dir: Direction, geo: Geometry, s: Station, color: Cesium.Color) {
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
  const labelPos = under ? Cesium.Cartesian3.fromDegrees(s.lon, s.lat, g + 18) : offsetUp(rail, 16);
  ds.entities.add({
    id: 'label:' + s.id,
    position: labelPos,
    point: { pixelSize: 7, color: Cesium.Color.WHITE, outlineColor: color, outlineWidth: 2.5, disableDepthTestDistance: 4000 },
    label: {
      text: s.name + '  ' + s.id,
      font: '600 13px "Inter", system-ui, sans-serif',
      fillColor: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.fromCssColorString('#0b1210'),
      outlineWidth: 4,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(9, -2),
      horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
      // Readable up close even behind buildings; depth-tested (hidden by hills) from further away.
      disableDepthTestDistance: 4000,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, s.id === line.commute.from || s.id === line.commute.to || s.order === 0 || s.order === line.stations.length - 1 ? 80000 : 16000),
      scaleByDistance: new Cesium.NearFarScalar(800, 1, 30000, 0.7),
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
