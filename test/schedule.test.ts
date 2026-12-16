import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { LineData } from '../src/lib/types';
import { addDays, commuteRoute, findCommuteTrip, nextCommuteTrips, ridesUnderground, formatMyt, mytDate, nextDepartures, progressAt, serviceDayStart, servicesOn, tripStartsOn, tripsInWindow, weekdayIndex } from '../src/lib/schedule';

import { changeCommute, resolveCommute } from '../src/lib/commutePref';

const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8')) as LineData;
// Dates are taken from the committed feed, so a refreshed timetable does not break the tests.
const weekdayBefore = (end: string, wd: number) => { let d = end; while (weekdayIndex(d) !== wd) d = addDays(d, -1); return d; };
const TUE = weekdayBefore(line.service.feedEnd, 1);
const SAT = weekdayBefore(line.service.feedEnd, 5);
let afterEnd = addDays(line.service.feedEnd, 1);
while (weekdayIndex(afterEnd) !== 0) afterEnd = addDays(afterEnd, 1);
const myt = (s: string) => Date.parse(s + '+08:00');

describe('Malaysia time helpers', () => {
  it('converts between UTC instants and MYT service days', () => {
    expect(mytDate(Date.parse('2026-12-14T16:30:00Z'))).toBe('2026-12-15');
    expect(serviceDayStart('2026-12-15')).toBe(Date.parse('2026-12-14T16:00:00Z'));
    expect(formatMyt(myt('2026-12-15T08:05:09'), true)).toBe('08:05:09');
    expect(weekdayIndex('2026-12-14')).toBe(0); // Monday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('services and frequencies', () => {
  it('picks weekday/weekend services', () => {
    expect(servicesOn(line, TUE).serviceIds).toContain('MonFri');
    expect(servicesOn(line, SAT).serviceIds).toContain('Sat');
  });
  it('falls back to the weekday pattern after the feed expires and flags it', () => {
    const s = servicesOn(line, afterEnd);
    expect(s.expired).toBe(true);
    expect(s.serviceIds).toContain('MonFri');
  });
  it('expands weekday frequencies: 6-min peak, 10-min off-peak, last start 23:50', () => {
    const starts = tripStartsOn(line, TUE, '0');
    expect(starts[0]).toBe(6 * 3600);
    expect(starts[1] - starts[0]).toBe(360);
    expect(starts.filter((s) => s >= 9 * 3600 && s < 17 * 3600).every((s, i, a) => i === 0 || s - a[i - 1] === 600)).toBe(true);
    expect(starts[starts.length - 1]).toBe(23 * 3600 + 50 * 60);
    expect(starts.length).toBe(30 + 48 + 20 + 30);
  });
});

describe('trips and positions', () => {
  it('finds a realistic number of trains on the line at morning peak', () => {
    const t = myt(TUE + 'T08:20:00');
    const active = tripsInWindow(line, t, t).length;
    expect(active).toBeGreaterThan(20);
    expect(active).toBeLessThan(40);
  });
  it('has no trains in the small hours', () => {
    const t = myt(TUE + 'T03:00:00');
    expect(tripsInWindow(line, t, t)).toHaveLength(0);
  });
  it('reports dwell at a station and motion between stations', () => {
    const dir = line.directions['0'];
    const s = dir.stops[1];
    expect(progressAt(dir, s.arr + 5).atStop).toBe(1);
    const mid = progressAt(dir, (s.dep + dir.stops[2].arr) / 2);
    expect(mid.atStop).toBe(-1);
    expect(mid.speedKmh).toBeGreaterThan(40);
    expect(mid.speedKmh).toBeLessThan(130);
  });
  it('finds the next commute train and lists departures', () => {
    const c = findCommuteTrip(line, myt(TUE + 'T08:17:00'))!;
    expect(c).not.toBeNull();
    expect(c.departMs).toBeGreaterThanOrEqual(myt(TUE + 'T08:17:00'));
    expect((c.arriveMs - c.departMs) / 1000).toBe(240);
    const deps = nextDepartures(line, 'KG15', myt(TUE + 'T08:17:00'), 2);
    expect(deps).toHaveLength(4);
    expect(new Set(deps.map((d) => d.directionId))).toEqual(new Set(['0', '1']));
  });
});

describe('rides between any two stations', () => {
  const at = myt(TUE + 'T08:17:00');
  it('finds a train for every ordered pair of stations', () => {
    for (const a of line.stations) for (const b of line.stations) {
      const r = commuteRoute(line, a.id, b.id);
      if (a === b) { expect(r).toBeNull(); continue; }
      expect(r!.dir.stops[r!.fromStop].stopId).toBe(a.id);
      expect(r!.dir.stops[r!.toStop].stopId).toBe(b.id);
      expect(r!.dir.stops[r!.toStop].arr).toBeGreaterThan(r!.dir.stops[r!.fromStop].dep);
    }
  });
  it('lists the next trains in order without repeats', () => {
    const t = nextCommuteTrips(line, 'KG35', 'KG16', at, 5);
    expect(t).toHaveLength(5);
    expect(t[0].departMs).toBeGreaterThanOrEqual(at);
    for (let i = 1; i < t.length; i++) expect(t[i].departMs).toBeGreaterThan(t[i - 1].departMs);
    expect(t.every((x) => x.arriveMs > x.departMs)).toBe(true);
  });
  it('rolls over to the next morning after the last train', () => {
    const late = myt(addDays(TUE, 1) + 'T02:30:00');
    const t = nextCommuteTrips(line, 'KG04', 'KG05', late, 1)[0];
    expect(mytDate(t.departMs)).toBe(addDays(TUE, 1));
    expect(formatMyt(t.departMs) >= '05:00').toBe(true);
  });
  it('returns nothing for the same or an unknown station', () => {
    expect(nextCommuteTrips(line, 'KG15', 'KG15', at)).toEqual([]);
    expect(nextCommuteTrips(line, 'KG15', 'XX', at)).toEqual([]);
  });
  it('knows which rides go underground', () => {
    const ug = (a: string, b: string) => { const r = commuteRoute(line, a, b)!; return ridesUnderground(r.dir, r.fromStop, r.toStop); };
    expect(ug('KG15', 'KG14')).toBe(true);
    expect(ug('KG04', 'KG35')).toBe(true);
    expect(ug('KG35', 'KG30')).toBe(false);
    expect(ug('KG09', 'KG12')).toBe(false);
  });
});

describe('remembered commute', () => {
  const q = (s: string) => new URLSearchParams(s);
  it('prefers the URL, then storage, then the default', () => {
    const saved = JSON.stringify({ from: 'KG35', to: 'KG16' });
    expect(resolveCommute(line, q('from=kg20&to=kg09'), saved)).toEqual({ from: 'KG20', to: 'KG09' });
    expect(resolveCommute(line, q(''), saved)).toEqual({ from: 'KG35', to: 'KG16' });
    expect(resolveCommute(line, q('from=KG20&to=KG20'), 'not json')).toEqual({ from: 'KG15', to: 'KG14' });
  });
  it('swaps when the same station is picked twice', () => {
    expect(changeCommute({ from: 'KG15', to: 'KG14' }, { from: 'KG14' })).toEqual({ from: 'KG14', to: 'KG15' });
  });
});
