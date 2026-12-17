import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { LineData } from '../src/lib/types';
import { bearing, cameraAxes, fieldOfView, fitView, groundDistance, lens, offAxis, project, turn, type V3 } from '../src/lib/fit';
import { overlaps, placeLabels, type Track } from '../src/lib/labels';
import { freeFrames, rideSpan, rideView, stationView, tunnelView, wholeLineView, type Panels, type View } from '../src/lib/views';
import { namesFit } from '../src/components/RideStrip';

describe('camera framing', () => {
  const pts: V3[] = [[-11000, 9000, 60], [0, 0, 40], [4000, -2000, 30], [10500, -16000, 50], [-3000, 1500, 60]];
  const frame = { left: -0.9, right: 0.6, bottom: -0.8, top: 0.7 };
  it('keeps every point inside the frame and touches it', () => {
    for (const [w, h] of [[1440, 670], [390, 400], [800, 500]]) {
      for (const [hd, pt] of [[0, -90], [-8, -42], [63, -20]]) {
        const [fx, fy] = fieldOfView(lens(w, h), w, h);
        const cam = fitView(pts, hd, pt, fx, fy, frame);
        const p = pts.map((q) => project(q, cam, hd, pt, fx, fy)!);
        for (const [x, y] of p) {
          expect(x).toBeGreaterThan(frame.left - 1e-6); expect(x).toBeLessThan(frame.right + 1e-6);
          expect(y).toBeGreaterThan(frame.bottom - 1e-6); expect(y).toBeLessThan(frame.top + 1e-6);
        }
        const spanX = Math.max(...p.map((q) => q[0])) - Math.min(...p.map((q) => q[0]));
        const spanY = Math.max(...p.map((q) => q[1])) - Math.min(...p.map((q) => q[1]));
        expect(Math.max(spanX / 1.5, spanY / 1.5)).toBeGreaterThan(0.99);
      }
    }
  });
  it('has the right axes and angles', () => {
    expect(cameraAxes(90, 0).forward[0]).toBeCloseTo(1);
    expect(cameraAxes(0, -90).forward[2]).toBeCloseTo(-1);
    expect(cameraAxes(0, -90).up[1]).toBeCloseTo(1);
    expect(bearing(101.6, 3.1, 101.7, 3.1)).toBeCloseTo(90);
    expect(groundDistance(101.6, 3.1, 101.6, 3.2)).toBeCloseTo(11132, -1);
    expect(turn(350, 10)).toBeCloseTo(20); expect(turn(10, 350)).toBeCloseTo(-20);
  });
  it('uses a longer lens on narrow maps', () => {
    const deg = (w: number, h: number) => fieldOfView(lens(w, h), w, h).map((a) => (a * 180) / Math.PI);
    expect(deg(1440, 670)[0]).toBeCloseTo(60); // a wide map: 60 degrees across
    expect(deg(800, 474)[0]).toBeCloseTo(60);
    for (const [w, h] of [[390, 446], [844, 830], [500, 390]]) {
      const [across, up] = deg(w, h);
      expect(up).toBeCloseTo(42); expect(across).toBeLessThan(60);
    }
  });
});

describe('station flags', () => {
  const area = { x: 0, y: 0, w: 800, h: 500 };
  const item = (id: string, x: number, y: number, priority = 1) => ({ id, x, y, w: 110, h: 26, priority });
  it('never overlaps labels, panels or other dots', () => {
    const items = Array.from({ length: 14 }, (_, k) => item('s' + k, 300 + (k % 5) * 34, 200 + Math.floor(k / 5) * 40, k));
    const panel = { x: 400, y: 0, w: 400, h: 160 };
    const out = placeLabels(items, area, [panel], 20);
    expect(out.length).toBeGreaterThan(5);
    const boxes = out.map((o) => ({ x: o.left, y: o.top, w: 110, h: 26 }));
    boxes.forEach((a, i) => {
      expect(overlaps(a, panel)).toBe(false);
      boxes.forEach((b, j) => { if (i < j) expect(overlaps(a, b)).toBe(false); });
      items.forEach((d) => { if (d.id !== out[i].id) expect(overlaps(a, { x: d.x - 6, y: d.y - 6, w: 12, h: 12 })).toBe(false); });
    });
  });
  it('places the most important first, up to the limit', () => {
    const out = placeLabels([item('a', 300, 200, 1), item('b', 305, 205, 9), item('c', 600, 300, 5)], area, [], 2);
    expect(out.map((o) => o.id)).toEqual(['b', 'c']);
  });
  it('keeps off the chosen ride where there is a choice', () => {
    const up: Track[] = Array.from({ length: 20 }, (_, k) => ({ line: [300, 200 - k * 8, 300, 192 - k * 8], cost: 3 })); // straight up from the dot
    expect(placeLabels([item('a', 300, 200)], area, [], 5, new Map(), up)[0].slot).not.toBe(0);
    expect(placeLabels([item('a', 300, 200)], area, [], 5)[0].slot).toBe(0);
    // a name on a level stretch moves off it, even when it was there before
    const level: Track[] = [{ line: [0, 200, 800, 200], cost: 3 }];
    const [a] = placeLabels([item('a', 300, 200)], area, [], 5, new Map([['a', 3]]), level);
    expect(a.top + 26 < 200 || a.top > 200).toBe(true);
  });
  it('does not lead a line past the dot of another station', () => {
    const [a] = placeLabels([item('a', 300, 200, 9), item('b', 304, 170, 1)], area, [], 1);
    expect(Math.abs(a.ax - 304) < 13 && a.ay < 170).toBe(false);
  });
  it('never lets one line cross another or run through a name', () => {
    // two ends of a short ride, close together, as on the whole-line view of a phone
    const ends = [{ ...item('to', 160, 243, 301), must: true }, { ...item('from', 193, 231, 302), must: true }];
    const [from, to] = placeLabels(ends, { x: 0, y: 0, w: 390, h: 400 }, [], 5);
    expect(Math.sign(from.ax - to.ax) * Math.sign(193 - 160)).toBeGreaterThanOrEqual(0);

    const cross = (a: number[], b: number[]) => {
      const side = (l: number[], x: number, y: number) => Math.sign((l[2] - l[0]) * (y - l[1]) - (l[3] - l[1]) * (x - l[0]));
      return side(a, b[0], b[1]) !== side(a, b[2], b[3]) && side(b, a[0], a[1]) !== side(b, a[2], a[3]);
    };
    for (let seed = 1; seed < 60; seed++) {
      const rnd = (k: number) => ((Math.sin(seed * 91.7 + k * 47.3) * 43758.5) % 1 + 1) % 1;
      const items = Array.from({ length: 12 }, (_, k) => item('s' + k, 120 + rnd(k) * 560, 90 + rnd(k + 50) * 330, k));
      const out = placeLabels(items, area, [], 12);
      const lines = out.map((o) => { const d = items.find((i) => i.id === o.id)!; return [d.x, d.y, o.ax, o.ay]; });
      lines.forEach((a, i) => lines.forEach((b, j) => {
        if (i < j) expect(cross(a, b)).toBe(false);
        if (i !== j) expect(overlaps({ x: a[0], y: a[1], w: 0, h: 0 }, { x: out[j].left, y: out[j].top, w: 110, h: 26 })).toBe(false);
      }));
    }
  });
  it('keeps a label where it was while that still fits', () => {
    expect(placeLabels([item('a', 300, 200)], area, [], 5)[0].slot).toBe(0);
    expect(placeLabels([item('a', 300, 200)], area, [], 5, new Map([['a', 4]]))[0].slot).toBe(4);
    expect(placeLabels([item('a', 60, 200)], area, [], 5, new Map([['a', 4]]))[0].slot).not.toBe(4);
  });
});

describe('map views', () => {
  const line = JSON.parse(readFileSync('public/data/lines/kajang/line.json', 'utf8')) as LineData;
  /** Same maths as src/cesium/views.ts, on a flat earth. */
  const camera = (view: View, panels: Panels) => {
    const lon0 = view.points.reduce((s, p) => s + p.lon, 0) / view.points.length;
    const lat0 = view.points.reduce((s, p) => s + p.lat, 0) / view.points.length;
    const pts = view.points.map((p) => [(p.lon - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180), (p.lat - lat0) * 110574, p.h] as V3);
    const [fx, fy] = fieldOfView(lens(panels.w, panels.h), panels.w, panels.h);
    const all = freeFrames(panels, view.sky).map((f) => fitView(pts, view.headingDeg, view.pitchDeg, fx, fy, f));
    const at = all.reduce((a, b) => (Math.hypot(...b) < Math.hypot(...a) ? b : a));
    const px = pts.map((p) => { const q = project(p, at, view.headingDeg, view.pitchDeg, fx, fy)!; return [((q[0] + 1) / 2) * panels.w, ((1 - q[1]) / 2) * panels.h]; });
    return { at, px };
  };
  const desktop: Panels = { w: 1440, h: 670, sign: { x: 28, y: 28, w: 291, h: 67 }, clock: { x: 1112, y: 28, w: 300, h: 202 }, foot: 60 };
  const pane: Panels = { w: 800, h: 514, sign: { x: 16, y: 16, w: 291, h: 67 }, clock: { x: 484, y: 16, w: 300, h: 202 }, foot: 60 };
  const phone: Panels = { w: 390, h: 404, sign: { x: 12, y: 12, w: 163, h: 44 }, clock: { x: 294, y: 12, w: 84, h: 44 }, foot: 24 };
  const onPanel = (p: Panels, [x, y]: number[]) => [p.sign!, p.clock!].some((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h);

  it('shows a short ride with its neighbours', () => {
    expect(rideSpan(29, 9, 11)).toEqual([8, 13]);
    expect(rideSpan(29, 0, 1)).toEqual([0, 5]);
    expect(rideSpan(29, 28, 27)).toEqual([23, 28]);
    expect(rideSpan(29, 2, 20)).toEqual([2, 20]);
  });

  it('frames every ride on every screen without hiding its ends behind a panel', () => {
    for (const panels of [desktop, pane, phone]) {
      for (let i = 0; i < line.stations.length; i++) {
        for (let j = i + 1; j < line.stations.length; j++) {
          const { at, px } = camera(rideView(line, line.stations[i].id, line.stations[j].id, panels.w / panels.h < 1.15), panels);
          expect(at[2]).toBeGreaterThan(150);
          expect(at[2]).toBeLessThan(45000);
          for (const p of px) {
            expect(p[0]).toBeGreaterThan(0); expect(p[0]).toBeLessThan(panels.w);
            expect(p[1]).toBeGreaterThan(0); expect(p[1]).toBeLessThan(panels.h);
            expect(onPanel(panels, p)).toBe(false);
          }
          // the line runs left to right, like the strip under the map
          expect(px[0][0]).toBeLessThan(px[px.length - 1][0]);
        }
      }
    }
  });

  it('opens the default commute low over the city, facing the skyline', () => {
    const view = rideView(line, 'KG16', 'KG14');
    const { at } = camera(view, desktop);
    expect(view.headingDeg).toBeGreaterThan(45); expect(view.headingDeg).toBeLessThan(80);
    expect(at[2]).toBeLessThan(1400);
  });

  it('fits the whole line, the tunnel and a single station', () => {
    for (const panels of [desktop, pane, phone]) {
      for (const view of [wholeLineView(line), tunnelView(line), stationView(line, 'KG18A'), stationView(line, 'KG35')]) {
        const { px } = camera(view, panels);
        for (const p of px) { expect(p[0]).toBeGreaterThan(0); expect(p[0]).toBeLessThan(panels.w); expect(onPanel(panels, p)).toBe(false); }
        expect(px[0][0]).toBeLessThan(px[px.length - 1][0]);
      }
    }
  });
});

describe('riding camera', () => {
  it('keeps the view off the axis of the track', () => {
    expect(offAxis(90, 0, 30, 0)).toEqual({ headingDeg: 90, side: -1 });
    expect(offAxis(10, 0, 30, 0).headingDeg).toBeCloseTo(30);
    expect(offAxis(-10, 0, 30, 0).headingDeg).toBeCloseTo(-30);
    expect(offAxis(185, 0, 30, 0).headingDeg).toBeCloseTo(210); // looking back along the track
    for (let h = 0; h < 360; h += 7) for (let a = 0; a < 360; a += 11) {
      const r = offAxis(h, a, 30, 0);
      const d = Math.abs(((((r.headingDeg - a + 90) % 180) + 180) % 180) - 90);
      expect(d).toBeGreaterThan(29.9);
      expect(Math.abs(turn(h, r.headingDeg))).toBeLessThanOrEqual(30.1);
    }
  });
  it('changes side only once the view is clearly across', () => {
    expect(offAxis(-10, 0, 30, 1).headingDeg).toBeCloseTo(30);
    expect(offAxis(-20, 0, 30, 1).headingDeg).toBeCloseTo(-30);
  });
});

describe('names in the strip of a ride', () => {
  const st = (x: number, name: string, under = false) => ({ x, name, under });
  it('stand side by side only when there is room', () => {
    expect(namesFit([st(70, 'Semantan'), st(600, 'Muzium Negara', true), st(900, 'Pasar Seni', true)], 8.8, 1072)).toBe(true);
    expect(namesFit([st(42, 'Semantan'), st(217, 'Muzium Negara', true), st(305, 'Pasar Seni', true)], 8.2, 390)).toBe(false);
  });
});
