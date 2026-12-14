import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { carCentres, locate, TRAIN_LENGTH, CAR_PITCH } from '../src/lib/track';

describe('locate', () => {
  const cum = [0, 10, 30, 60];
  it('finds the segment and fraction', () => {
    expect(locate(cum, 0)).toEqual({ i: 0, u: 0 });
    expect(locate(cum, 20)).toEqual({ i: 1, u: 0.5 });
    expect(locate(cum, 45)).toEqual({ i: 2, u: 0.5 });
  });
  it('extrapolates past both ends', () => {
    expect(locate(cum, -5)).toEqual({ i: 0, u: -0.5 });
    expect(locate(cum, 75)).toEqual({ i: 2, u: 1.5 });
  });
});

describe('carCentres', () => {
  it('spaces 4 cars symmetrically around the train centre, front first', () => {
    const c = carCentres(1000);
    expect(c).toHaveLength(4);
    expect(c[0]).toBeCloseTo(1000 + 1.5 * CAR_PITCH);
    expect(c[3]).toBeCloseTo(1000 - 1.5 * CAR_PITCH);
    expect(c[0] - c[1]).toBeCloseTo(CAR_PITCH);
    expect(TRAIN_LENGTH).toBeCloseTo(90.4);
  });
});

describe('train models', () => {
  it('ships small binary glTF models for cab, rear cab and middle cars', () => {
    for (const f of ['kgl-cab.glb', 'kgl-cab-rear.glb', 'kgl-mid.glb']) {
      const buf = readFileSync('public/models/' + f);
      expect(buf.subarray(0, 4).toString('ascii')).toBe('glTF');
      expect(buf.readUInt32LE(4)).toBe(2);
      expect(statSync('public/models/' + f).size).toBeLessThan(200 * 1024);
    }
  });
});
