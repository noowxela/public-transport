import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCsv, parseGtfsTime, readGtfsZip, gtfsDateToIso } from '../scripts/lib/gtfs.mjs';
import { distance, densify, cumulative, projectOnLine } from '../scripts/lib/geo.mjs';
import { wayHeight, smoothHeights, fillGaps, kindRuns } from '../scripts/lib/profile.mjs';
import { ease, invertEase, buildSamples } from '../scripts/lib/timing.mjs';
import { buildLine, titleCase } from '../scripts/lib/line.mjs';

const config = JSON.parse(readFileSync('data/lines/kajang/line.config.json', 'utf8'));
const profile = config.profile;

describe('gtfs helpers', () => {
  it('parses CSV with BOM, quotes, embedded commas and CRLF', () => {
    const rows = parseCsv('\uFEFFa,b,c\r\n1,"x, y","say ""hi"""\r\n2,,z\r\n');
    expect(rows).toEqual([{ a: '1', b: 'x, y', c: 'say "hi"' }, { a: '2', b: '', c: 'z' }]);
  });
  it('parses GTFS times past midnight and dates', () => {
    expect(parseGtfsTime('6:02:18')).toBe(6 * 3600 + 138);
    expect(parseGtfsTime('24:00:00')).toBe(86400);
    expect(() => parseGtfsTime('6:2')).toThrow();
    expect(gtfsDateToIso('20261231')).toBe('2026-12-31');
  });
  it('reads the committed Rapid Rail KL feed and ignores __MACOSX entries', () => {
    const t = readGtfsZip(readFileSync('data/lines/kajang/gtfs/prasarana-rapid-rail-kl.zip'));
    expect(Object.keys(t)).toEqual(expect.arrayContaining(['routes', 'trips', 'stops', 'stop_times', 'shapes', 'frequencies', 'calendar']));
    expect(t.routes.find((r) => r.route_id === 'KGL')?.route_long_name).toBe('Kajang Line');
  });
});

describe('geo helpers', () => {
  it('measures ~111 km per degree of latitude', () => {
    expect(distance([101.7, 3], [101.7, 4]) / 1000).toBeCloseTo(111.2, 0);
  });
  it('densifies without exceeding the spacing and keeps endpoints', () => {
    const line = [[101.6, 3.1], [101.61, 3.1]];
    const d = densify(line, 40);
    expect(d[0]).toEqual(line[0]);
    expect(d[d.length - 1]).toEqual(line[1]);
    const c = cumulative(d);
    for (let i = 1; i < c.length; i++) expect(c[i] - c[i - 1]).toBeLessThanOrEqual(40.01);
  });
  it('projects a point onto the nearest segment', () => {
    const pts = [[101.6, 3.1], [101.61, 3.1], [101.61, 3.11]];
    const r = projectOnLine([101.605, 3.1003], pts, cumulative(pts));
    expect(r.index).toBe(0);
    expect(r.dist).toBeCloseTo(33.4, 0);
    expect(r.along).toBeCloseTo(cumulative(pts)[1] / 2, -1);
  });
});

describe('vertical profile', () => {
  it('maps OSM tags to approximate heights', () => {
    expect(wayHeight({ tunnel: 'yes', layer: '-2' }, profile)).toEqual({ kind: 'tunnel', height: -22 });
    expect(wayHeight({ bridge: 'viaduct', layer: '3' }, profile)).toEqual({ kind: 'elevated', height: 14 });
    expect(wayHeight({ layer: '-1' }, profile)).toEqual({ kind: 'cutting', height: -8 });
    expect(wayHeight({}, profile)).toEqual({ kind: 'at-grade', height: 0 });
  });
  it('smooths a step into a ramp without overshoot', () => {
    const cum = Array.from({ length: 101 }, (_, i) => i * 20);
    const h = cum.map((d) => (d < 1000 ? -22 : 14));
    const s = smoothHeights(h, cum, 500);
    expect(s[0]).toBe(-22);
    expect(s[100]).toBe(14);
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1]);
    expect(Math.max(...s)).toBeLessThanOrEqual(14);
  });
  it('fills gaps from the nearest match and collapses runs', () => {
    const f = fillGaps([null, { kind: 'tunnel', height: -22 }, null, null, { kind: 'elevated', height: 14 }], { kind: 'elevated', height: 14 });
    expect(f.map((x) => x.kind)).toEqual(['tunnel', 'tunnel', 'tunnel', 'elevated', 'elevated']);
    expect(kindRuns(f.map((x) => x.kind))).toEqual([['tunnel', 0, 2], ['elevated', 3, 4]]);
  });
});

describe('timing', () => {
  it('inverts the easing', () => {
    for (const u of [0.1, 0.5, 0.9]) expect(ease(invertEase(u))).toBeCloseTo(u, 6);
  });
  it('builds monotonic samples with dwell at stops', () => {
    const pathD = [0, 100, 200, 300, 400];
    const s = buildSamples([{ d: 0, arr: 0, dep: 20 }, { d: 400, arr: 80, dep: 80 }], pathD);
    expect(s[0]).toEqual([0, 0]);
    expect(s[1]).toEqual([20, 0]);
    expect(s[s.length - 1]).toEqual([80, 4]);
    for (let i = 1; i < s.length; i++) expect(s[i][0]).toBeGreaterThanOrEqual(s[i - 1][0]);
    // slow start: first 100 m take longer than the middle 100 m
    expect(s[2][0] - s[1][0]).toBeGreaterThan(s[3][0] - s[2][0]);
  });
});

describe('Kajang line build (real data)', () => {
  const line = buildLine({
    config,
    tables: readGtfsZip(readFileSync('data/lines/kajang/gtfs/prasarana-rapid-rail-kl.zip')),
    osm: JSON.parse(readFileSync('data/lines/kajang/osm/tracks.json', 'utf8')),
  });
  const byId = Object.fromEntries(line.stations.map((s) => [s.id, s]));

  it('has 29 stations from Kwasa Damansara to Kajang', () => {
    expect(line.stations).toHaveLength(29);
    expect(line.stations[0].name).toBe('Kwasa Damansara');
    expect(line.stations[28].name).toBe('Kajang');
    expect(titleCase('TAMAN TUN DR ISMAIL')).toBe('Taman Tun Dr Ismail');
  });
  it('puts Muzium Negara underground and Semantan on the viaduct (OSM layer -2 / 3)', () => {
    expect(byId.KG15.kind).toBe('underground');
    expect(byId.KG15.height).toBeLessThan(-15);
    expect(byId.KG14.kind).toBe('elevated');
    expect(byId.KG14.height).toBeGreaterThan(10);
  });
  it('has roughly 9 km of underground alignment through the city centre', () => {
    expect(line.stats.lengthKm).toBeGreaterThan(45);
    expect(line.stats.undergroundKm).toBeGreaterThan(8);
    expect(line.stats.undergroundKm).toBeLessThan(11);
    const under = line.stations.filter((s) => s.kind === 'underground').map((s) => s.id);
    expect(under).toEqual(['KG15', 'KG16', 'KG17', 'KG18A', 'KG20', 'KG21', 'KG22']);
  });
  it('keeps stops in order along each direction and samples monotonic in time', () => {
    for (const dir of Object.values(line.directions)) {
      for (let i = 1; i < dir.stops.length; i++) expect(dir.stops[i].d).toBeGreaterThan(dir.stops[i - 1].d);
      for (let i = 1; i < dir.samples.length; i++) expect(dir.samples[i][0]).toBeGreaterThanOrEqual(dir.samples[i - 1][0]);
      expect(dir.durationS).toBeGreaterThan(80 * 60);
    }
  });
  it('times the commute Muzium Negara -> Semantan at about 4 minutes', () => {
    const dir = line.directions[config.commute.directionId];
    const a = dir.stops.find((s) => s.stopId === 'KG15');
    const b = dir.stops.find((s) => s.stopId === 'KG14');
    expect(b.arr - a.dep).toBeGreaterThanOrEqual(180);
    expect(b.arr - a.dep).toBeLessThanOrEqual(300);
  });
  it('exposes the frequency-based weekday timetable (6 min peak / 10 min off-peak)', () => {
    const f = line.service.frequencies.filter((x) => x.serviceId === 'MonFri' && x.directionId === '0');
    expect(f.map((x) => x.headway)).toEqual([360, 600, 360, 600]);
    expect(line.service.feedEnd >= '2026-12-31').toBe(true);
  });
});
