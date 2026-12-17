import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { LineData } from '../src/lib/types';
import { buildSection, heightAt, onDirection0, partPath, sectionScale, stationDistances, thin, travel } from '../src/lib/section';
import { serviceDate, shortDate, tripsInWindow, trainsThroughDay, waitLabel } from '../src/lib/schedule';

const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8')) as LineData;
const ids = line.stations.map((s) => s.id);
const opts = { ids, width: 1072, height: 218, street: 148, x0: 30, x1: 978, trueShare: 0.45, up: 1.4, down: 1.3, pier: 15 };

describe('section scale', () => {
  it('hits both ends, grows everywhere and extrapolates', () => {
    const x = sectionScale([0, 100, 1000], 10, 110, 0.5);
    expect(x(0)).toBeCloseTo(10); expect(x(1000)).toBeCloseTo(110);
    expect(x(-50)).toBeLessThan(10); expect(x(1100)).toBeGreaterThan(110);
    for (let d = -50; d < 1100; d += 10) expect(x(d + 10)).toBeGreaterThan(x(d));
  });
  it('leaves room for slanted names between the closest stations', () => {
    for (const width of [1072, 800]) {
      const s = buildSection(line, { ...opts, width, x1: width - 94 });
      const gaps = s.stations.slice(1).map((q, i) => q.x - s.stations[i].x);
      expect(Math.min(...gaps)).toBeGreaterThan(width > 1000 ? 23 : 16.5);
    }
  });
});

describe('section drawing', () => {
  const s = buildSection(line, opts);
  it('puts underground stations below the street and the rest above', () => {
    for (const q of s.stations) expect(q.y > opts.street).toBe(q.under);
    expect(s.stations.filter((q) => q.under)).toHaveLength(7);
    expect(s.tubes).toHaveLength(1);
  });
  it('knows heights', () => {
    const dir = line.directions['0'];
    const at = (id: string) => stationDistances(line).find((q) => q.id === id)!.d;
    expect(heightAt(dir, at('KG14'))).toBeGreaterThan(5);
    expect(heightAt(dir, at('KG18A'))).toBeLessThan(-20);
  });
  it('maps both directions onto the same drawing', () => {
    for (const st of ['KG05', 'KG16', 'KG30']) {
      const [a, b] = ['0', '1'].map((d) => onDirection0(line, d, line.directions[d].stops.find((q) => q.stopId === st)!.d));
      expect(Math.abs(a - b)).toBeLessThan(60);
    }
  });
  it('draws a part of the track in either order and can run to the edges', () => {
    expect(partPath(line, s, 21000, 26000)).toBe(partPath(line, s, 26000, 21000));
    const b = buildSection(line, { ...opts, ids: ['KG14', 'KG15', 'KG16'], x0: 70, x1: 1000, trueShare: 1, bleed: true });
    expect(b.x(b.from)).toBeCloseTo(0, 0);
    expect(b.x(b.to)).toBeCloseTo(opts.width, 0);
    const end = buildSection(line, { ...opts, ids: ['KG34', 'KG35'], x0: 70, x1: 1000, trueShare: 1, bleed: true });
    expect(end.to).toBeLessThanOrEqual(line.directions['0'].lengthM);
  });
  it('moves along the drawn track by its length, also on the ramps', () => {
    const z = buildSection(line, { ...opts, ids: ['KG14', 'KG15', 'KG16'], street: 104, x0: 70, x1: 1000, trueShare: 0.7, up: 2.3, down: 2.4, bleed: true });
    for (let d = z.from + 400; d < z.to - 400; d += 50) {
      const a = travel(z, d, 24); const b = travel(z, d, -24);
      expect(a).toBeGreaterThan(d); expect(b).toBeLessThan(d);
      const chord = Math.hypot(z.x(a) - z.x(d), z.y(a) - z.y(d));
      expect(chord).toBeLessThan(24.1); expect(chord).toBeGreaterThan(21);
    }
    expect(travel(z, z.to, 24)).toBe(z.to);
  });
  it('thins straight runs only', () => {
    expect(thin([[0, 0], [1, 0], [2, 0], [3, 5], [4, 5]])).toEqual([[0, 0], [2, 0], [3, 5], [4, 5]]);
  });
});

describe('time helpers', () => {
  it('counts the trains through the day like the map does', () => {
    const day = '2026-12-17';
    const curve = trainsThroughDay(line, day);
    const ms = Date.parse(day + 'T08:10:00+08:00');
    const now = tripsInWindow(line, ms, ms).filter((t) => t.startMs <= ms && t.endMs >= ms).length;
    expect(curve.find(([m]) => m === 490)![1]).toBe(now);
    expect(Math.max(...curve.map((c) => c[1]))).toBeGreaterThan(curve.find(([m]) => m === 840)![1]);
  });
  it('keeps the first hours after midnight on the previous service day', () => {
    expect(serviceDate(Date.parse('2026-12-17T00:40:00+08:00'))).toBe('2026-12-16');
    expect(serviceDate(Date.parse('2026-12-17T06:00:00+08:00'))).toBe('2026-12-17');
  });
  it('words waits and dates', () => {
    expect(waitLabel(0, 59_000)).toBe('leaving');
    expect(waitLabel(0, 276_000)).toBe('4 min');
    expect(waitLabel(0, 62 * 60_000)).toBe('1 h 2 min');
    expect(shortDate('2026-12-17')).toMatch(/^Thu 17 Dec/);
  });
});
