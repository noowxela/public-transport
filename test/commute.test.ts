import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as Cesium from 'cesium';
import type { LineData } from '../src/lib/types';
import { addDays, findCommuteTrip, weekdayIndex, type Trip } from '../src/lib/schedule';
import { CommuteReplay } from '../src/cesium/commute';
import type { TrainManager } from '../src/cesium/trains';
import type { CameraFollow } from '../src/cesium/follow';

const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8')) as LineData;
let TUE = line.service.feedEnd;
while (weekdayIndex(TUE) !== 1) TUE = addDays(TUE, -1);
const MORNING = Date.parse(`${TUE}T08:00:00+08:00`);

/** Just enough of a Cesium viewer: a clock and a preRender event we can fire by hand. */
function fakeViewer() {
  const clock = { currentTime: Cesium.JulianDate.now(), multiplier: 1, shouldAnimate: false };
  const preRender = new Cesium.Event();
  return { viewer: { clock, scene: { preRender } } as unknown as Cesium.Viewer, clock, preRender };
}

function fakeTrains() {
  const calls = { update: [] as number[], highlight: [] as (string | null)[] };
  const trains = {
    update: (ms: number) => { calls.update.push(ms); },
    highlight: (t: Trip | null) => { calls.highlight.push(t?.id ?? null); },
  };
  return { trains: trains as unknown as TrainManager, calls };
}

function fakeFollow() {
  const f = { tripId: null as string | null, follow(id: string) { f.tripId = id; }, release() { f.tripId = null; } };
  return f;
}

describe('commute replay', () => {
  let v: ReturnType<typeof fakeViewer>;
  let t: ReturnType<typeof fakeTrains>;
  let follow: ReturnType<typeof fakeFollow>;
  let replay: CommuteReplay;
  const setTime = (ms: number) => { v.clock.currentTime = Cesium.JulianDate.fromDate(new Date(ms)); v.preRender.raiseEvent(); };

  beforeEach(() => {
    v = fakeViewer(); t = fakeTrains(); follow = fakeFollow();
    replay = new CommuteReplay(v.viewer, line, t.trains, follow as unknown as CameraFollow);
  });

  it('starts on the same train the planner finds, just before it leaves', () => {
    const { from, to } = line.commute;
    const expected = findCommuteTrip(line, MORNING, from, to)!;
    const trip = replay.start(MORNING, from, to, 10)!;
    expect(trip.trip.id).toBe(expected.trip.id);
    expect(Cesium.JulianDate.toDate(v.clock.currentTime).getTime()).toBe(trip.departMs - 12_000);
    expect(v.clock.multiplier).toBe(10);
    expect(v.clock.shouldAnimate).toBe(true);
    expect(t.calls.highlight).toEqual([trip.trip.id]);
    expect(follow.tripId).toBe(trip.trip.id);
    expect(replay.status).toMatchObject({ state: 'playing', following: true });
  });

  it('reports progress, speed and the next stop while riding', () => {
    const trip = replay.start(MORNING, line.commute.from, line.commute.to)!;
    setTime((trip.departMs + trip.arriveMs) / 2);
    const s = replay.status;
    expect(s.state).toBe('playing');
    expect(s.elapsedS).toBeCloseTo((trip.arriveMs - trip.departMs) / 2000, 0);
    expect(s.totalS).toBeCloseTo((trip.arriveMs - trip.departMs) / 1000);
    expect(s.speedKmh).toBeGreaterThanOrEqual(0);
    expect(s.speedKmh).toBeLessThan(110);
    expect(line.stations.map((x) => x.name)).toContain(s.nextStopName);
    expect(['tunnel', 'cutting', 'elevated', 'at-grade']).toContain(s.kind);
  });

  it('never shows elapsed time before departure as negative', () => {
    const trip = replay.start(MORNING, line.commute.from, line.commute.to)!;
    setTime(trip.departMs - 5000);
    expect(replay.status.elapsedS).toBe(0);
  });

  it('stops the clock and hands the camera back on arrival, once', () => {
    let ended = 0;
    replay.onEnd = () => ended++;
    const trip = replay.start(MORNING, line.commute.from, line.commute.to)!;
    setTime(trip.arriveMs + 7000);
    expect(replay.status.state).toBe('arrived');
    expect(replay.status.following).toBe(false);
    expect(v.clock.shouldAnimate).toBe(false);
    expect(follow.tripId).toBeNull();
    setTime(trip.arriveMs + 9000); // listener is gone: no second onEnd
    expect(ended).toBe(1);
  });

  it('re-follows only its own train while playing', () => {
    const trip = replay.start(MORNING, line.commute.from, line.commute.to)!;
    follow.release();
    setTime(trip.departMs + 1000);
    expect(replay.status.following).toBe(false);
    replay.refollow();
    expect(follow.tripId).toBe(trip.trip.id);
  });

  it('stop releases the camera and clears the highlight, but leaves another followed train alone', () => {
    replay.start(MORNING, line.commute.from, line.commute.to);
    follow.tripId = 'someone-else';
    replay.stop();
    expect(follow.tripId).toBe('someone-else');
    expect(t.calls.highlight.at(-1)).toBeNull();
    expect(replay.status).toEqual({ state: 'idle' });
    expect(v.preRender.numberOfListeners).toBe(0);
  });

  it('returns null and stays idle when there is no route between the stations', () => {
    expect(replay.start(MORNING, line.commute.from, line.commute.from)).toBeNull();
    expect(replay.status.state).toBe('idle');
    expect(v.preRender.numberOfListeners).toBe(0);
  });
});
