import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { LineData } from '../src/lib/types';
import { DECK_UNDERSIDE, elevatedStation, FEATURED, PLATFORM_TOP, roofHeight, type Part } from '../src/lib/stationModel';
import { focusSSE, FOCUS_FAR, FOCUS_NEAR, qualitySettings } from '../src/cesium/environment';
import { featuredView, stationView } from '../src/lib/views';
import { groundDistance } from '../src/lib/fit';

const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8')) as LineData;
const named = (parts: Part[], name: string) => parts.find((p) => p.name === name)!;
const RAD = Math.PI / 180;

describe('featured station', () => {
  it('is an elevated Kajang Line station: Semantan', () => {
    const s = line.stations.find((x) => x.id === FEATURED.kajang)!;
    expect(s.name).toBe('Semantan');
    expect(s.kind).toBe('elevated');
  });
});

describe('detailed elevated station', () => {
  const H = 14;
  const parts = elevatedStation(H);

  it('has unique part names and positive sizes', () => {
    expect(new Set(parts.map((p) => p.name)).size).toBe(parts.length);
    for (const p of parts) for (const d of p.size) expect(d).toBeGreaterThan(0);
  });

  it('is mirror symmetric across the track, apart from the street-side stair tower', () => {
    const mirror = (n: string) => n.replace(/(-?1)(?=:|$)/, (m) => String(-Number(m)));
    // roof panels are numbered across the arch; their symmetry is checked with the arch below
    for (const p of parts.filter((x) => /-?1(:|$)/.test(x.name) && !/^roof\d$/.test(x.name))) {
      const q = named(parts, mirror(p.name));
      expect(q, p.name).toBeDefined();
      expect(q.at[1]).toBeCloseTo(-p.at[1]);
      expect(q.at[2]).toBeCloseTo(p.at[2]);
    }
  });

  it('keeps everything above the street and within the station length', () => {
    for (const p of parts) {
      expect(p.at[2] - p.size[2] / 2, p.name).toBeGreaterThanOrEqual(-H - 1e-9);
      expect(Math.abs(p.at[0]) + (p.pitch ? Math.cos(p.pitch * RAD) * p.size[0] / 2 : p.size[0] / 2), p.name).toBeLessThanOrEqual(70.001);
    }
  });

  it('stands its columns on the platform and under the arched roof', () => {
    for (const c of parts.filter((p) => p.name.startsWith('column'))) {
      expect(c.at[2] - c.size[2] / 2).toBeCloseTo(PLATFORM_TOP);
      expect(c.at[2] + c.size[2] / 2).toBeCloseTo(roofHeight(c.at[1]));
    }
    expect(roofHeight(0)).toBeGreaterThan(roofHeight(9));
  });

  it('builds the roof from panels that meet edge to edge along the arch', () => {
    const roof = parts.filter((p) => /^roof\d$/.test(p.name)).sort((a, b) => a.at[1] - b.at[1]);
    expect(roof.length).toBeGreaterThan(3);
    const ends = roof.map((p) => {
      const half = (p.size[1] - 0.05) / 2; const a = p.roll! * RAD;
      return [[p.at[1] - half * Math.cos(a), p.at[2] - half * Math.sin(a)], [p.at[1] + half * Math.cos(a), p.at[2] + half * Math.sin(a)]];
    });
    for (let k = 1; k < ends.length; k++) {
      expect(ends[k][0][0]).toBeCloseTo(ends[k - 1][1][0], 6);
      expect(ends[k][0][1]).toBeCloseTo(ends[k - 1][1][1], 6);
    }
    for (const [[y, z]] of ends) expect(z).toBeCloseTo(roofHeight(y), 6);
  });

  it('hangs the concourse under the deck with room for the road below', () => {
    const c = named(parts, 'concourse');
    expect(c.at[2] + c.size[2] / 2).toBeCloseTo(DECK_UNDERSIDE);
    expect(c.at[2] - c.size[2] / 2 + H).toBeGreaterThanOrEqual(5.5 - 1e-9);
  });

  it('runs escalators at 30 degrees from the concourse floor to the platform', () => {
    const floor = named(parts, 'concourse').at[2] - named(parts, 'concourse').size[2] / 2;
    for (const e of parts.filter((p) => /^(escalator|stair)/.test(p.name))) {
      expect(e.pitch).toBeCloseTo(30);
      const dz = (Math.sin(e.pitch! * RAD) * e.size[0]) / 2;
      expect(e.at[2] - dz).toBeCloseTo(floor);
      expect(e.at[2] + dz).toBeCloseTo(PLATFORM_TOP);
    }
  });

  it('brings the stair tower down to the street', () => {
    const t = named(parts, 'tower');
    expect(t.at[2] - t.size[2] / 2).toBeCloseTo(-H);
    expect(t.at[2] + t.size[2] / 2).toBeGreaterThan(named(parts, 'concourse-floor').at[2]);
  });

  it('leaves out the concourse when the track is too low for one', () => {
    const low = elevatedStation(8);
    expect(low.find((p) => p.name === 'concourse')).toBeUndefined();
    expect(low.find((p) => p.name === 'tower')).toBeUndefined();
    expect(low.find((p) => p.name === 'platform1')).toBeDefined();
  });
});

describe('finer buildings around the featured station', () => {
  const base = qualitySettings('balanced').buildingSSE;
  it('loads well under the preset error close by and the preset far away', () => {
    expect(focusSSE(base, 0)).toBeCloseTo(Math.max(3, base * 0.4));
    expect(focusSSE(base, FOCUS_NEAR)).toBeCloseTo(focusSSE(base, 0));
    expect(focusSSE(base, FOCUS_FAR)).toBeCloseTo(base);
    expect(focusSSE(base, 50_000)).toBeCloseTo(base);
  });
  it('eases out with distance and never drops below 3', () => {
    let last = 0;
    for (let d = 0; d <= FOCUS_FAR + 500; d += 250) { const v = focusSSE(base, d); expect(v).toBeGreaterThanOrEqual(last); last = v; }
    expect(focusSSE(4, 0)).toBe(3);
  });
});

describe('featured station view', () => {
  it('comes closer and looks flatter than the ordinary station view, centred on the station', () => {
    const id = FEATURED.kajang;
    const s = line.stations.find((x) => x.id === id)!;
    const near = featuredView(line, id); const normal = stationView(line, id);
    const spread = (v: typeof near) => groundDistance(v.points[0].lon, v.points[0].lat, v.points[2].lon, v.points[2].lat);
    expect(spread(near)).toBeLessThan(spread(normal) / 2);
    expect(near.pitchDeg).toBeGreaterThan(normal.pitchDeg);
    expect(near.headingDeg).toBeCloseTo(normal.headingDeg);
    expect(near.points[1].lon).toBeCloseTo(s.lon, 9);
    expect(near.points[1].lat).toBeCloseTo(s.lat, 9);
  });
});
