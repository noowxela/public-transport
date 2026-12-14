import { describe, expect, it } from 'vitest';
import { box, circleProfile, emptyMesh, frameAt, makeFrames, profileArea, sliceFrames, stations, sweep, vertexCount, type Vec3 } from '../src/lib/sweep';
import { CAP_PROFILE, DECK_PROFILE, RAIL_PROFILE, trackChunkMeshes } from '../src/cesium/viaduct';

const flatUp = (): Vec3 => [0, 0, 1];
const line: Vec3[] = [[0, 0, 0], [10, 0, 0], [20, 0, 0]];

describe('sweep geometry', () => {
  it('builds orthonormal frames with cumulative distance', () => {
    const f = makeFrames(line, flatUp);
    expect(f.map((x) => x.s)).toEqual([0, 10, 20]);
    expect(f[1].t).toEqual([1, 0, 0]);
    expect(f[1].y[1]).toBeCloseTo(1); // left of +x with z up is +y
    expect(f[1].z).toEqual([0, 0, 1]);
  });

  it('interpolates and slices frames by distance', () => {
    const f = makeFrames(line, flatUp);
    expect(frameAt(f, 15).o[0]).toBeCloseTo(15);
    expect(frameAt(f, 99).o[0]).toBeCloseTo(20);
    const s = sliceFrames(f, 5, 12);
    expect(s.map((x) => Math.round(x.s))).toEqual([5, 10, 12]);
  });

  it('sweeps a flat-shaded profile with outward normals and metric texture coords', () => {
    const f = makeFrames(line, flatUp);
    const m = sweep(emptyMesh(), f, [[-1, -1], [1, -1], [1, 1], [-1, 1]], { closed: true, texSize: 5 });
    expect(vertexCount(m)).toBe(3 * 8);
    expect(m.indices.length).toBe(2 * 4 * 6);
    // first edge is the bottom: normal points down
    expect(m.normals.slice(0, 3)).toEqual([0, 0, -1]);
    // s along the path in texture units: last frame at 20 m / 5 m
    expect(m.st[m.st.length - 2]).toBeCloseTo(4);
    expect(Math.max(...m.indices)).toBeLessThan(vertexCount(m));
  });

  it('places boxes and evenly spaced stations', () => {
    const f = makeFrames(line, flatUp);
    const m = emptyMesh();
    for (const s of stations(0, 20, 0.65)) box(m, frameAt(f, s), [0.26, 2.5, 0.16], [0, 0, -0.28]);
    expect(stations(0, 20, 0.65).length).toBe(31);
    expect(vertexCount(m)).toBe(31 * 24);
    const zs = m.positions.filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeCloseTo(-0.36);
    expect(Math.max(...zs)).toBeCloseTo(-0.2);
  });

  it('keeps every cross-section counter-clockwise so normals face out', () => {
    for (const p of [DECK_PROFILE, CAP_PROFILE, RAIL_PROFILE, circleProfile(1, 12)]) expect(profileArea(p)).toBeGreaterThan(0);
  });

  it('builds a track chunk whose rails sit at rail level on 1435 mm gauge', () => {
    const f = makeFrames([[0, 0, 0], [300, 0, 0]], flatUp);
    const m = trackChunkMeshes(f, 0, 250);
    const steelZ = m.steel.positions.filter((_, i) => i % 3 === 2);
    expect(Math.max(...steelZ)).toBeCloseTo(0);
    const headY = m.head.positions.filter((_, i) => i % 3 === 1);
    // running edges 1435 mm apart
    const inner = Math.min(...headY.filter((y) => y > 0)) - Math.max(...headY.filter((y) => y < 0));
    expect(inner).toBeCloseTo(1.435 + 0.004, 2);
    expect(vertexCount(m.concrete)).toBeGreaterThan(300 * 24);
    expect(vertexCount(m.concrete)).toBeLessThan(60000);
  });
});
