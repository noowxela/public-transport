import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { LineData } from '../src/lib/types';
import { addDays, findCommuteTrip, formatMyt, mytDate, nextDepartures, progressAt, serviceDayStart, servicesOn, tripStartsOn, tripsInWindow, weekdayIndex } from '../src/lib/schedule';

const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8')) as LineData;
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
    expect(servicesOn(line, '2026-12-15').serviceIds).toContain('MonFri');
    expect(servicesOn(line, '2026-12-19').serviceIds).toContain('Sat');
  });
  it('falls back to the weekday pattern after the feed expires and flags it', () => {
    const s = servicesOn(line, '2027-01-04');
    expect(s.expired).toBe(true);
    expect(s.serviceIds).toContain('MonFri');
  });
  it('expands weekday frequencies: 6-min peak, 10-min off-peak, last start 23:50', () => {
    const starts = tripStartsOn(line, '2026-12-15', '0');
    expect(starts[0]).toBe(6 * 3600);
    expect(starts[1] - starts[0]).toBe(360);
    expect(starts.filter((s) => s >= 9 * 3600 && s < 17 * 3600).every((s, i, a) => i === 0 || s - a[i - 1] === 600)).toBe(true);
    expect(starts[starts.length - 1]).toBe(23 * 3600 + 50 * 60);
    expect(starts.length).toBe(30 + 48 + 20 + 30);
  });
});

describe('trips and positions', () => {
  it('finds a realistic number of trains on the line at morning peak', () => {
    const t = myt('2026-12-15T08:20:00');
    const active = tripsInWindow(line, t, t).length;
    expect(active).toBeGreaterThan(20);
    expect(active).toBeLessThan(40);
  });
  it('has no trains in the small hours', () => {
    const t = myt('2026-12-15T03:00:00');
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
    const c = findCommuteTrip(line, myt('2026-12-15T08:17:00'))!;
    expect(c).not.toBeNull();
    expect(c.departMs).toBeGreaterThanOrEqual(myt('2026-12-15T08:17:00'));
    expect((c.arriveMs - c.departMs) / 1000).toBe(240);
    const deps = nextDepartures(line, 'KG15', myt('2026-12-15T08:17:00'), 2);
    expect(deps).toHaveLength(4);
    expect(new Set(deps.map((d) => d.directionId))).toEqual(new Set(['0', '1']));
  });
});
