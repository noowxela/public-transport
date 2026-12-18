import { describe, it, expect, afterEach, vi } from 'vitest';
import { loadCommute, saveCommute } from '../src/lib/commutePref';
import { initialQuality, saveQuality, savedAutoQuality, saveAutoQuality } from '../src/cesium/viewer';

/** In-memory localStorage stand-in. */
function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
}
/** localStorage in a private window / blocked by policy: every access throws. */
const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };

afterEach(() => vi.unstubAllGlobals());

describe('remembered commute in localStorage', () => {
  it('saves and loads per line', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(loadCommute('kajang')).toBeNull();
    saveCommute('kajang', { from: 'KG15', to: 'KG20' });
    expect(JSON.parse(loadCommute('kajang')!)).toEqual({ from: 'KG15', to: 'KG20' });
    expect(loadCommute('putrajaya')).toBeNull();
  });
  it('does not throw when storage is unavailable', () => {
    vi.stubGlobal('localStorage', throwing);
    expect(() => saveCommute('kajang', { from: 'KG15', to: 'KG20' })).not.toThrow();
    expect(loadCommute('kajang')).toBeNull();
  });
});

describe('graphics quality choice', () => {
  it('defaults to Auto, then the saved choice, and a URL parameter wins', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(initialQuality(null)).toBe('auto');
    saveQuality('high');
    expect(initialQuality(null)).toBe('high');
    expect(initialQuality('low')).toBe('low');
  });
  it('ignores unknown values from the URL or storage', () => {
    const s = memoryStorage();
    vi.stubGlobal('localStorage', s);
    expect(initialQuality('ultra')).toBe('auto');
    s.setItem('pt.quality2', 'medium');
    expect(initialQuality(null)).toBe('auto');
  });
  it('remembers what Auto measured, accepting only real presets', () => {
    const s = memoryStorage();
    vi.stubGlobal('localStorage', s);
    expect(savedAutoQuality()).toBeNull();
    saveAutoQuality('balanced');
    expect(savedAutoQuality()).toBe('balanced');
    s.setItem('pt.autoQuality2', 'auto');
    expect(savedAutoQuality()).toBeNull();
  });
  it('falls back to Auto when storage is unavailable', () => {
    vi.stubGlobal('localStorage', throwing);
    expect(() => saveQuality('high')).not.toThrow();
    expect(initialQuality(null)).toBe('auto');
    expect(savedAutoQuality()).toBeNull();
  });
});
