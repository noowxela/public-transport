import * as Cesium from 'cesium';
import type { LineData } from '../lib/types';
import { progressAt, tripsInWindow, type Trip } from '../lib/schedule';
import type { Geometry } from './lineLayer';
import { offsetUp } from './lineLayer';

const WINDOW_AHEAD_MS = 45 * 60 * 1000;
const TRAIN_LENGTH = 92; // 4-car Kajang Line set ≈ 92 m
const LIFT = 2.1; // box centre above rail level

/**
 * Schedule-driven trains. Only trips on the line within the current window get entities; each has a
 * SampledPositionProperty + sampled orientation built from the shared per-direction template, shifted
 * by the trip's start time. The window slides as the Cesium clock moves.
 */
export class TrainManager {
  readonly ds = new Cesium.CustomDataSource('trains');
  private window: [number, number] = [0, -1];
  private trips = new Map<string, Trip>();
  private lifted: Record<string, Cesium.Cartesian3[]> = {};
  highlightId: string | null = null;
  private removeTick: Cesium.Event.RemoveCallback;

  constructor(private viewer: Cesium.Viewer, private line: LineData, private geo: Geometry) {
    viewer.dataSources.add(this.ds);
    for (const id of Object.keys(geo.positions)) this.lifted[id] = geo.positions[id].map((p) => offsetUp(p, LIFT));
    this.removeTick = viewer.clock.onTick.addEventListener((clock) => this.update(Cesium.JulianDate.toDate(clock.currentTime).getTime()));
  }

  destroy() {
    this.removeTick();
    this.viewer.dataSources.remove(this.ds, true);
  }

  get activeTrips(): Trip[] {
    return [...this.trips.values()];
  }

  /** Ensure the window covers ms (rebuilds entities when the clock leaves it). */
  update(ms: number, force = false) {
    if (!force && ms >= this.window[0] && ms <= this.window[1]) return;
    this.window = [ms - 60 * 1000, ms + WINDOW_AHEAD_MS];
    const wanted = tripsInWindow(this.line, this.window[0], this.window[1]);
    const keep = new Set(wanted.map((t) => t.id));
    for (const id of [...this.trips.keys()]) {
      if (!keep.has(id)) { this.ds.entities.removeById('train:' + id); this.trips.delete(id); }
    }
    for (const t of wanted) if (!this.trips.has(t.id)) this.add(t);
  }

  private add(trip: Trip) {
    const dir = this.line.directions[trip.directionId];
    const pos = this.lifted[trip.directionId];
    const ori = this.geo.orientations[trip.directionId];
    const position = new Cesium.SampledPositionProperty();
    const times: Cesium.JulianDate[] = [];
    const ps: Cesium.Cartesian3[] = [];
    for (const [t, i] of dir.samples) {
      times.push(Cesium.JulianDate.fromDate(new Date(trip.startMs + t * 1000)));
      ps.push(pos[i]);
    }
    position.addSamples(times, ps);
    // Orientation follows the track tangent at the train's (fractional) path index. A sampled quaternion
    // property can't be used here: identical samples during station dwell produce a NaN axis.
    const orientation = new Cesium.CallbackProperty((time, result) => {
      const ms = Cesium.JulianDate.toDate(time!).getTime();
      const p = progressAt(dir, (ms - trip.startMs) / 1000);
      const i0 = Math.floor(p.index);
      const i1 = Math.min(ori.length - 1, i0 + 1);
      return Cesium.Quaternion.slerp(ori[i0], ori[i1], p.index - i0, (result as Cesium.Quaternion | undefined) ?? new Cesium.Quaternion());
    }, false);
    const hi = this.highlightId === trip.id;
    const color = Cesium.Color.fromCssColorString(hi ? '#ffd23f' : '#e8f3ee');
    this.ds.entities.add({
      id: 'train:' + trip.id,
      name: dir.headsign,
      availability: new Cesium.TimeIntervalCollection([new Cesium.TimeInterval({ start: times[0], stop: times[times.length - 1] })]),
      position,
      orientation,
      box: {
        dimensions: new Cesium.Cartesian3(TRAIN_LENGTH, 3.1, 3.9),
        material: color,
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString(this.line.color),
        // NB: no distanceDisplayCondition here: on a dynamic (time-varying) box it hides the box entirely.
      },
      point: {
        pixelSize: hi ? 12 : 8,
        color: color,
        outlineColor: Cesium.Color.fromCssColorString(this.line.color),
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(2500, Number.POSITIVE_INFINITY),
      },
    });
    this.trips.set(trip.id, trip);
  }

  /** Make sure a trip exists and paint it as the highlighted one. */
  highlight(trip: Trip | null) {
    const prev = this.highlightId;
    this.highlightId = trip?.id ?? null;
    for (const id of [prev, this.highlightId]) {
      if (!id) continue;
      const t = this.trips.get(id) ?? (trip && trip.id === id ? trip : undefined);
      this.ds.entities.removeById('train:' + id);
      this.trips.delete(id);
      if (t) this.add(t);
    }
  }

  entityFor(tripId: string) {
    return this.ds.entities.getById('train:' + tripId);
  }
}
