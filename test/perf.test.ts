import { describe, expect, it } from 'vitest';
import { autoStep, qualitySettings, resolutionScale, QUALITIES } from '../src/cesium/environment';
import { paceFps } from '../src/cesium/renderPacer';
import { nextNear } from '../src/cesium/trains';
import { FACADE_GLSL } from '../src/cesium/city';

describe('performance presets', () => {
  it('get strictly cheaper from high to low', () => {
    const [low, bal, high] = QUALITIES.map(qualitySettings);
    expect(QUALITIES).toEqual(['low', 'balanced', 'high']);
    expect([low.shadows, bal.shadows, high.shadows]).toEqual([false, false, true]);
    expect([low.ao, bal.ao, high.ao]).toEqual([false, false, true]);
    expect(low.msaa).toBeLessThan(bal.msaa);
    expect(bal.msaa).toBeLessThan(high.msaa);
    expect(low.buildingSSE).toBeGreaterThan(high.buildingSSE);
    expect(low.globeSSE).toBeGreaterThan(high.globeSSE);
    expect(low.animFps).toBeLessThan(bal.animFps);
    expect(bal.animFps).toBeLessThan(high.animFps);
    expect(low.trainNearM).toBeLessThan(high.trainNearM);
    expect(low.maxPixels).toBeLessThan(bal.maxPixels);
    expect(bal.maxPixels).toBeLessThan(high.maxPixels);
    expect(low.detailLoadM).toBeLessThan(bal.detailLoadM);
    for (const s of [low, bal, high]) {
      expect(s.detailShowM).toBeLessThan(s.detailLoadM);
    }
  });

  it('draw sharper on sharp screens, within their pixel budget', () => {
    expect(resolutionScale(1.6e6, 1440, 670, 1)).toBe(1); // never more than the screen has
    const mac = resolutionScale(1.6e6, 1440, 670, 2);
    expect(mac).toBeGreaterThan(1.2);
    expect(mac * mac * 1440 * 670).toBeLessThan(1.62e6);
    expect(resolutionScale(1.6e6, 390, 404, 3)).toBe(2);
    expect(resolutionScale(0.4e6, 2560, 1200, 2)).toBe(0.85);
  });

  it('Auto steps one preset at a time from a measured fps', () => {
    expect(autoStep('balanced', 12)).toBe('low');
    expect(autoStep('balanced', 40)).toBeNull();
    expect(autoStep('balanced', 58)).toBe('high');
    expect(autoStep('high', 30)).toBe('balanced');
    expect(autoStep('high', 50)).toBeNull();
    expect(autoStep('low', 5)).toBeNull();
  });

  it('renders animated trains less often when the camera is high up', () => {
    expect(paceFps(30, 500)).toBe(30);
    expect(paceFps(60, 6000)).toBe(20);
    expect(paceFps(30, 31000)).toBe(10);
    expect(paceFps(20, 31000)).toBe(10);
  });

  it('switches trains between models and their far line with hysteresis', () => {
    expect(nextNear(false, 1900, 2000)).toBe(true);
    expect(nextNear(false, 2100, 2000)).toBe(false);
    expect(nextNear(true, 2100, 2000)).toBe(true);
    expect(nextNear(true, 2300, 2000)).toBe(false);
  });

  it('facade shader skips the window grid when it is sub-pixel', () => {
    expect(FACADE_GLSL).toMatch(/if \(detail > 0\.0\) \{/);
    expect(FACADE_GLSL).toContain('u_detail');
  });
});
