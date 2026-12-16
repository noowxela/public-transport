import { describe, it, expect } from 'vitest';
import { bearing, cameraAxes, fieldOfView, fitView, groundDistance, project, turn, type V3 } from '../src/lib/fit';
import { overlaps, placeLabels } from '../src/lib/labels';

describe('camera framing', () => {
  const pts: V3[] = [[-11000, 9000, 60], [0, 0, 40], [4000, -2000, 30], [10500, -16000, 50], [-3000, 1500, 60]];
  const frame = { left: -0.9, right: 0.6, bottom: -0.8, top: 0.7 };
  it('keeps every point inside the frame and touches it', () => {
    for (const [w, h] of [[1440, 670], [390, 400], [800, 500]]) {
      for (const [hd, pt] of [[0, -90], [-8, -42], [63, -20]]) {
        const [fx, fy] = fieldOfView(Math.PI / 3, w, h);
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
  it('keeps a label where it was while that still fits', () => {
    expect(placeLabels([item('a', 300, 200)], area, [], 5)[0].slot).toBe(0);
    expect(placeLabels([item('a', 300, 200)], area, [], 5, new Map([['a', 4]]))[0].slot).toBe(4);
    expect(placeLabels([item('a', 60, 200)], area, [], 5, new Map([['a', 4]]))[0].slot).not.toBe(4);
  });
});
