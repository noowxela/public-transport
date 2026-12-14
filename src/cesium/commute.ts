import * as Cesium from 'cesium';
import type { LineData } from '../lib/types';
import { findCommuteTrip, kindAt, progressAt, type CommuteTrip } from '../lib/schedule';
import type { TrainManager } from './trains';

export interface CommuteStatus {
  state: 'idle' | 'playing' | 'arrived';
  trip?: CommuteTrip;
  elapsedS?: number;
  totalS?: number;
  speedKmh?: number;
  heightM?: number;
  kind?: string;
  nextStopName?: string;
}

/** Chase camera that rides one scheduled train from the commute origin to the destination. */
export class CommuteReplay {
  private trip: CommuteTrip | null = null;
  private heading = 0;
  private removeListener: Cesium.Event.RemoveCallback | null = null;
  status: CommuteStatus = { state: 'idle' };
  onEnd: (() => void) | null = null;

  constructor(private viewer: Cesium.Viewer, private line: LineData, private trains: TrainManager) {}

  /** Start on the next commute train leaving at/after fromMs. */
  start(fromMs: number, multiplier = 1): CommuteTrip | null {
    this.stop();
    const trip = findCommuteTrip(this.line, fromMs);
    if (!trip) return null;
    this.trip = trip;
    const clock = this.viewer.clock;
    clock.currentTime = Cesium.JulianDate.fromDate(new Date(trip.departMs - 12_000));
    clock.multiplier = multiplier;
    clock.shouldAnimate = true;
    this.trains.update(trip.departMs - 12_000, true);
    this.trains.highlight(trip.trip);
    this.heading = NaN;
    this.status = { state: 'playing', trip };
    this.removeListener = this.viewer.scene.preRender.addEventListener(() => this.frame());
    return trip;
  }

  stop(resetCamera = true) {
    this.removeListener?.();
    this.removeListener = null;
    if (resetCamera) this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    if (this.trip) this.trains.highlight(null);
    this.trip = null;
    this.status = { state: 'idle' };
  }

  private frame() {
    const trip = this.trip;
    if (!trip) return;
    const clock = this.viewer.clock;
    const now = clock.currentTime;
    const ms = Cesium.JulianDate.toDate(now).getTime();
    const dir = this.line.directions[trip.trip.directionId];
    const p = progressAt(dir, (ms - trip.trip.startMs) / 1000);
    const kind = kindAt(dir, p.index);
    const next = dir.stops[Math.min(p.nextStop, trip.toStop)];
    this.status = {
      state: ms > trip.arriveMs + 6000 ? 'arrived' : 'playing',
      trip,
      elapsedS: Math.max(0, (ms - trip.departMs) / 1000),
      totalS: (trip.arriveMs - trip.departMs) / 1000,
      speedKmh: p.speedKmh,
      heightM: p.height,
      kind,
      nextStopName: this.line.stations.find((s) => s.id === next.stopId)?.name,
    };
    if (this.status.state === 'arrived') {
      clock.shouldAnimate = false;
      this.removeListener?.();
      this.removeListener = null;
      this.onEnd?.();
      return;
    }
    const entity = this.trains.entityFor(trip.trip.id);
    const pos = entity?.position?.getValue(now);
    const q = entity?.orientation?.getValue(now) as Cesium.Quaternion | undefined;
    if (!pos || !q) return;
    // Travel heading in the local east-north-up frame.
    const axis = Cesium.Matrix3.getColumn(Cesium.Matrix3.fromQuaternion(q), 0, new Cesium.Cartesian3());
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pos);
    const local = Cesium.Matrix4.multiplyByPointAsVector(Cesium.Matrix4.inverseTransformation(enu, new Cesium.Matrix4()), axis, new Cesium.Cartesian3());
    const target = Math.atan2(local.x, local.y);
    if (Number.isNaN(this.heading)) this.heading = target;
    let delta = target - this.heading;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    this.heading += delta * 0.06;
    const underground = p.height < -2;
    const pitch = Cesium.Math.toRadians(underground ? -16 : -24);
    const range = underground ? 150 : 240;
    this.viewer.camera.lookAt(pos, new Cesium.HeadingPitchRange(this.heading, pitch, range));
  }
}
