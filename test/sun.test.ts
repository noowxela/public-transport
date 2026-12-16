import { describe, expect, it } from 'vitest';
import { imageryLook, nightFactor, solarPosition, sunEnu } from '../src/lib/sun';

const myt = (iso: string) => Date.parse(iso + '+08:00');

describe('sun', () => {
  it('puts the December sun high in the southern sky at KL solar noon (~13:08 MYT)', () => {
    const { elevation, azimuth } = solarPosition(myt('2026-12-15T13:08:00'), 3.12, 101.69);
    expect(elevation).toBeGreaterThan(62);
    expect(elevation).toBeLessThan(65);
    expect(azimuth).toBeGreaterThan(170);
    expect(azimuth).toBeLessThan(190);
  });

  it('rises around 07:10 MYT in the east-south-east and is down by 21:00', () => {
    const am = solarPosition(myt('2026-12-15T07:10:00'), 3.12, 101.69);
    expect(Math.abs(am.elevation)).toBeLessThan(3);
    expect(am.azimuth).toBeGreaterThan(105);
    expect(am.azimuth).toBeLessThan(120);
    expect(solarPosition(myt('2026-12-15T21:00:00'), 3.12, 101.69).elevation).toBeLessThan(-25);
  });

  it('keeps the night map readable from above and darker near the street', () => {
    expect(imageryLook(0, 500)).toEqual({ brightness: 1, gamma: 1, saturation: 1 });
    expect(imageryLook(1, 31000).brightness).toBeCloseTo(0.64);
    expect(imageryLook(1, 500).brightness).toBeCloseTo(0.48);
  });

  it('maps elevation to a night factor and an ENU unit vector', () => {
    expect(nightFactor(30)).toBe(0);
    expect(nightFactor(-20)).toBe(1);
    expect(nightFactor(-1)).toBeGreaterThan(0.2);
    expect(nightFactor(-1)).toBeLessThan(0.8);
    const v = sunEnu(90, 0);
    expect(v[2]).toBeCloseTo(1);
    expect(Math.hypot(...sunEnu(20, 135))).toBeCloseTo(1);
  });
});
