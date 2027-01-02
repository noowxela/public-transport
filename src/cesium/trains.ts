import * as Cesium from 'cesium';
import type { LineData } from '../lib/types';
import { tripsInWindow, type Trip } from '../lib/schedule';
import { heightAt } from '../lib/section';
import { BOGIE_HALF_SPACING, CAR_COUNT, CAR_GAP, CAR_PITCH, carCentres, locate } from '../lib/track';

function offsetUpLocal(p: Cesium.Cartesian3, m: number) {
  const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(p, new Cesium.Cartesian3());
  return Cesium.Cartesian3.add(p, Cesium.Cartesian3.multiplyByScalar(up, m, up), p);
}
import type { Geometry } from './lineLayer';

const WINDOW_AHEAD_MS = 12 * 60 * 1000;
/** Beyond this camera distance a train is a single point; between nearM and here it is one line along the track. */
const LINE_MAX_DISTANCE = 12000;

/** Near/far switch with hysteresis so a train at the boundary doesn't flicker between models and its line. */
export function nextNear(wasNear: boolean, distanceM: number, nearM: number): boolean {
  return wasNear ? distanceM < nearM * 1.1 : distanceM < nearM;
}

export interface TrainPose { position: Cesium.Cartesian3; forward: Cesium.Cartesian3 }

interface TrainRecord {
  trip: Trip;
  /** time -> distance of the train centre along its direction's path (GTFS timing, eased, with dwell) */
  distance: Cesium.SampledProperty;
  cache: { time: Cesium.JulianDate; d: number };
  /** camera is close enough for the 4 glTF cars (updated once per rendered frame) */
  near: boolean;
}

/** Skylight on the shaded side of a train, and warm light behind its windows at night. */
const TRAIN_GLSL = /* glsl */ `
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  float glass = 1.0 - step(0.15, material.roughness);
  material.emissive += material.diffuse * mix(0.4, 0.14, u_night) + vec3(1.0, 0.82, 0.55) * glass * u_night * 0.85;
}
`;

const scratchA = new Cesium.Cartesian3();
const scratchB = new Cesium.Cartesian3();
const scratchM = new Cesium.Matrix3();

/**
 * Schedule-driven 4-car trains. Each trip gets a SampledProperty (time -> distance along the track) built
 * from the shared per-direction template, shifted by the trip's start time; every car is placed by distance
 * (centre ± car pitch) and oriented along the chord between its two bogies, so the set articulates on curves
 * and pitches on the portal ramps. Only trips within a sliding window around the clock get entities.
 */
export class TrainManager {
  readonly ds = new Cesium.CustomDataSource('trains');
  private window: [number, number] = [0, -1];
  private trains = new Map<string, TrainRecord>();
  private cum: Record<string, number[]> = {};
  highlightId: string | null = null;
  private removeTick: Cesium.Event.RemoveCallback;
  private models: { cab: string; rear: string; mid: string };
  /** trains closer than this get the 4-car models (set from the graphics preset) */
  nearM = 2000;
  private removeLod: () => void;
  private look = new Cesium.CustomShader({ uniforms: { u_night: { type: Cesium.UniformType.FLOAT, value: 0 } }, fragmentShaderText: TRAIN_GLSL });

  constructor(private viewer: Cesium.Viewer, private line: LineData, private geo: Geometry, modelBase: string) {
    viewer.dataSources.add(this.ds);
    for (const d of Object.values(line.directions)) this.cum[d.directionId] = d.path.map((p) => p[3]);
    this.models = { cab: modelBase + 'kgl-cab.glb', rear: modelBase + 'kgl-cab-rear.glb', mid: modelBase + 'kgl-mid.glb' };
    this.removeTick = viewer.clock.onTick.addEventListener((clock) => this.update(Cesium.JulianDate.toDate(clock.currentTime).getTime()));
    // Decide near/far once per rendered frame. Far trains skip the 4 model entities entirely (the model
    // visualizer does not even evaluate their positions while model.show is false).
    this.removeLod = viewer.scene.preRender.addEventListener((_s, time) => this.updateLod(time));
  }

  /** 0 by day, 1 at night: switches the cabin lights on. */
  setNight(night: number) { this.look.setUniform('u_night', night); }

  get nearCount() { let n = 0; for (const r of this.trains.values()) if (r.near) n++; return n; }

  private updateLod(time: Cesium.JulianDate) {
    const cam = this.viewer.camera.positionWC;
    let changed = false;
    for (const [id, rec] of this.trains) {
      const pose = this.poseAt(id, time);
      const near = !!pose && (this.highlightId === id || nextNear(rec.near, Cesium.Cartesian3.distance(cam, pose.position), this.nearM));
      if (near !== rec.near) { rec.near = near; changed = true; }
    }
    // models switched on need one more frame to appear
    if (changed) this.viewer.scene.requestRender();
  }

  destroy() {
    this.removeTick();
    this.removeLod();
    this.viewer.dataSources.remove(this.ds, true);
  }

  get activeTrips(): Trip[] {
    return [...this.trains.values()].map((t) => t.trip);
  }

  /** Ensure the window covers ms (rebuilds entities when the clock leaves it). */
  update(ms: number, force = false) {
    if (!force && ms >= this.window[0] && ms <= this.window[1]) return;
    this.window = [ms - 60 * 1000, ms + WINDOW_AHEAD_MS];
    const wanted = tripsInWindow(this.line, this.window[0], this.window[1]);
    const keep = new Set(wanted.map((t) => t.id));
    for (const id of [...this.trains.keys()]) if (!keep.has(id)) this.remove(id);
    for (const t of wanted) if (!this.trains.has(t.id)) this.add(t);
  }

  /** Distance of a train's centre along its path at a time (cached per frame). */
  private distanceAt(rec: TrainRecord, time: Cesium.JulianDate): number {
    if (!Cesium.JulianDate.equals(rec.cache.time, time)) {
      rec.cache.d = rec.distance.getValue(time) as number;
      Cesium.JulianDate.clone(time, rec.cache.time);
    }
    return rec.cache.d;
  }

  /** Rail-level position at distance d along a direction's track (extrapolated past the ends). */
  pointAt(directionId: string, d: number, result = new Cesium.Cartesian3()): Cesium.Cartesian3 {
    const pos = this.geo.positions[directionId];
    const { i, u } = locate(this.cum[directionId], d);
    return Cesium.Cartesian3.lerp(pos[i], pos[i + 1], u, result);
  }

  /** Rail height above (+) or below (-) the street at a train's centre; undefined outside the trip's time span. */
  heightOf(tripId: string, time: Cesium.JulianDate): number | undefined {
    const rec = this.trains.get(tripId);
    if (!rec) return undefined;
    const d = this.distanceAt(rec, time);
    return Number.isFinite(d) ? heightAt(this.line.directions[rec.trip.directionId], d) : undefined;
  }

  /** Position and travel direction of a car (or the whole train with offset 0) at a time. */
  poseAt(tripId: string, time: Cesium.JulianDate, offset = 0): TrainPose | undefined {
    const rec = this.trains.get(tripId);
    if (!rec || !rec.trip) return undefined;
    const dirId = rec.trip.directionId;
    const d = this.distanceAt(rec, time) + offset;
    if (!Number.isFinite(d)) return undefined; // outside the trip's time span
    const front = this.pointAt(dirId, d + BOGIE_HALF_SPACING, scratchA);
    const back = this.pointAt(dirId, d - BOGIE_HALF_SPACING, scratchB);
    const position = Cesium.Cartesian3.midpoint(front, back, new Cesium.Cartesian3());
    const forward = Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(front, back, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    return { position, forward };
  }

  private add(trip: Trip) {
    const dir = this.line.directions[trip.directionId];
    const distance = new Cesium.SampledProperty(Number);
    const times: Cesium.JulianDate[] = [];
    const values: number[] = [];
    for (const [t, i] of dir.samples) {
      times.push(Cesium.JulianDate.fromDate(new Date(trip.startMs + t * 1000)));
      values.push(dir.path[i][3]);
    }
    distance.addSamples(times, values);
    const rec: TrainRecord = { trip, distance, cache: { time: new Cesium.JulianDate(-1, 0), d: 0 }, near: this.highlightId === trip.id };
    this.trains.set(trip.id, rec);
    const availability = new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({ start: times[0], stop: times[times.length - 1] })]);
    const hi = this.highlightId === trip.id;
    const green = Cesium.Color.fromCssColorString(this.line.color);

    // Anchor: picking target + far-zoom point at the train centre.
    this.ds.entities.add({
      id: 'train:' + trip.id,
      name: dir.headsign,
      availability,
      position: new Cesium.CallbackPositionProperty((time, result) => this.poseAt(trip.id, time!)?.position ?? result, false),
      point: {
        pixelSize: hi ? 11 : 7,
        color: hi ? Cesium.Color.fromCssColorString('#ffc400') : Cesium.Color.WHITE,
        outlineColor: green,
        outlineWidth: 2,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(LINE_MAX_DISTANCE * 0.8, Number.POSITIVE_INFINITY),
      },
    });
    // Mid distance: the whole set as one thick line between its ends, raised to roof height.
    const halfLen = (CAR_COUNT * CAR_PITCH - CAR_GAP) / 2;
    this.ds.entities.add({
      id: 'trainline:' + trip.id,
      name: dir.headsign,
      availability,
      polyline: {
        show: new Cesium.CallbackProperty(() => !rec.near, false),
        positions: new Cesium.CallbackProperty((time) => {
          const d = this.distanceAt(rec, time!);
          if (!Number.isFinite(d)) return [];
          return [
            offsetUpLocal(this.pointAt(trip.directionId, d + halfLen), 2.4),
            offsetUpLocal(this.pointAt(trip.directionId, d - halfLen), 2.4),
          ];
        }, false),
        width: hi ? 7 : 5,
        arcType: Cesium.ArcType.NONE,
        material: new Cesium.PolylineOutlineMaterialProperty({ color: hi ? Cesium.Color.fromCssColorString('#ffc400') : Cesium.Color.fromCssColorString('#f4f6f5'), outlineColor: green, outlineWidth: 1.5 }),
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, LINE_MAX_DISTANCE),
      },
    });

    const offsets = carCentres(0);
    for (let k = 0; k < CAR_COUNT; k++) {
      const uri = k === 0 ? this.models.cab : k === CAR_COUNT - 1 ? this.models.rear : this.models.mid;
      const offset = offsets[k];
      this.ds.entities.add({
        id: 'car:' + trip.id + ':' + k,
        name: dir.headsign,
        availability,
        position: new Cesium.CallbackPositionProperty((time, result) => this.poseAt(trip.id, time!, offset)?.position ?? result, false),
        orientation: new Cesium.CallbackProperty((time, result) => {
          const pose = this.poseAt(trip.id, time!, offset);
          if (!pose) return result;
          Cesium.Transforms.rotationMatrixFromPositionVelocity(pose.position, pose.forward, Cesium.Ellipsoid.WGS84, scratchM);
          return Cesium.Quaternion.fromRotationMatrix(scratchM, (result as Cesium.Quaternion | undefined) ?? new Cesium.Quaternion());
        }, false),
        model: {
          uri,
          show: new Cesium.CallbackProperty(() => rec.near, false),
          shadows: Cesium.ShadowMode.DISABLED,
          customShader: new Cesium.ConstantProperty(this.look),
          // Trains have their own skylight fill in TRAIN_GLSL; per-car dynamic cubemaps stall with gl.readPixels and recompile shaders every 1 km.
          environmentMapOptions: new Cesium.ConstantProperty({ enabled: false }),
        },
      });
    }
  }

  private remove(id: string) {
    this.ds.entities.removeById('train:' + id);
    this.ds.entities.removeById('trainline:' + id);
    for (let k = 0; k < CAR_COUNT; k++) this.ds.entities.removeById('car:' + id + ':' + k);
    this.trains.delete(id);
  }

  /** Make sure a trip exists and paint it as the highlighted one. */
  highlight(trip: Trip | null) {
    const prev = this.highlightId;
    this.highlightId = trip?.id ?? null;
    for (const id of [prev, this.highlightId]) {
      if (!id) continue;
      const t = this.trains.get(id)?.trip ?? (trip && trip.id === id ? trip : undefined);
      this.remove(id);
      if (t) this.add(t);
    }
  }

  has(tripId: string) {
    return this.trains.has(tripId);
  }
}

/** Trip id from a picked entity id ("train:<trip>" or "car:<trip>:<k>"). */
export function tripIdFromEntityId(id: string): string | null {
  if (id.startsWith('train:')) return id.slice(6);
  if (id.startsWith('trainline:')) return id.slice(10);
  if (id.startsWith('car:')) return id.slice(4, id.lastIndexOf(':'));
  return null;
}
