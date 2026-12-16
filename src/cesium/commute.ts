import * as Cesium from 'cesium';
import type { LineData } from '../lib/types';
import { findCommuteTrip, kindAt, progressAt, type CommuteTrip } from '../lib/schedule';
import type { TrainManager } from './trains';
import type { CameraFollow } from './follow';

export interface CommuteStatus {
  state: 'idle' | 'playing' | 'arrived';
  trip?: CommuteTrip;
  following?: boolean;
  elapsedS?: number;
  totalS?: number;
  speedKmh?: number;
  heightM?: number;
  kind?: string;
  nextStopName?: string;
}

/** Rides one scheduled train from the commute origin to the destination; the camera follow is optional. */
export class CommuteReplay {
  private trip: CommuteTrip | null = null;
  private removeListener: Cesium.Event.RemoveCallback | null = null;
  status: CommuteStatus = { state: 'idle' };
  onEnd: (() => void) | null = null;

  constructor(private viewer: Cesium.Viewer, readonly line: LineData, private trains: TrainManager, private follow: CameraFollow) {}

  /** Start on the next train between two stations leaving at/after fromMs. */
  start(fromMs: number, from: string, to: string, multiplier = 1): CommuteTrip | null {
    this.stop();
    const trip = findCommuteTrip(this.line, fromMs, from, to);
    if (!trip) return null;
    this.trip = trip;
    const clock = this.viewer.clock;
    clock.currentTime = Cesium.JulianDate.fromDate(new Date(trip.departMs - 12_000));
    clock.multiplier = multiplier;
    clock.shouldAnimate = true;
    this.trains.update(trip.departMs - 12_000, true);
    this.trains.highlight(trip.trip);
    this.follow.follow(trip.trip.id, { pitchDeg: -16, range: 150 });
    this.status = { state: 'playing', trip, following: true };
    this.removeListener = this.viewer.scene.preRender.addEventListener(() => this.frame());
    return trip;
  }

  /** Re-attach the camera to the commute train after the user took over. */
  refollow() {
    if (this.trip && this.status.state === 'playing') this.follow.follow(this.trip.trip.id, { pitchDeg: -16, range: 150 });
  }

  stop() {
    this.removeListener?.();
    this.removeListener = null;
    if (this.trip && this.follow.tripId === this.trip.trip.id) this.follow.release();
    if (this.trip) this.trains.highlight(null);
    this.trip = null;
    this.status = { state: 'idle' };
  }

  private frame() {
    const trip = this.trip;
    if (!trip) return;
    const clock = this.viewer.clock;
    const ms = Cesium.JulianDate.toDate(clock.currentTime).getTime();
    const dir = this.line.directions[trip.trip.directionId];
    const p = progressAt(dir, (ms - trip.trip.startMs) / 1000);
    const next = dir.stops[Math.min(p.nextStop, trip.toStop)];
    const arrived = ms > trip.arriveMs + 6000;
    this.status = {
      state: arrived ? 'arrived' : 'playing',
      trip,
      following: this.follow.tripId === trip.trip.id,
      elapsedS: Math.max(0, (ms - trip.departMs) / 1000),
      totalS: (trip.arriveMs - trip.departMs) / 1000,
      speedKmh: p.speedKmh,
      heightM: p.height,
      kind: kindAt(dir, p.index),
      nextStopName: this.line.stations.find((s) => s.id === next.stopId)?.name,
    };
    if (arrived) {
      clock.shouldAnimate = false;
      // Hand the camera back (the old version left it locked to the train's frame after arrival).
      if (this.follow.tripId === trip.trip.id) this.follow.release();
      this.status.following = false;
      this.removeListener?.();
      this.removeListener = null;
      this.onEnd?.();
    }
  }
}
