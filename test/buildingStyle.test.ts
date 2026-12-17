import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BUILDING_TYPES, classifyBuilding, decodeBuilding, encodeBuilding, encodedStyleDefines, encodedStyleJson, encodeGone, fallbackStyleJson, GONE } from '../src/lib/buildingStyle';
import { qualitySettings } from '../src/cesium/environment';
import { FACADE_GLSL } from '../src/cesium/city';
import * as Cesium from 'cesium';

const feature = (props: Record<string, unknown>) =>
  ({ getProperty: (n: string) => props[n], getPropertyInherited: (n: string) => props[n], hasProperty: (n: string) => n in props }) as unknown as Cesium.Cesium3DTileFeature;

function evalColor(json: object, props: Record<string, unknown>) {
  const style = new Cesium.Cesium3DTileStyle(json);
  const c = (style.color as Cesium.StyleExpression).evaluateColor(feature(props), new Cesium.Color());
  return [c.red, c.green, c.blue, c.alpha].map((x, i) => (i < 3 ? Math.round(x * 255) : x));
}

describe('building style encoding', () => {
  it('classifies OSM building tags', () => {
    expect(classifyBuilding('terrace')).toBe(BUILDING_TYPES.house);
    expect(classifyBuilding('apartments')).toBe(BUILDING_TYPES.apartments);
    expect(classifyBuilding('office')).toBe(BUILDING_TYPES.commercial);
    expect(classifyBuilding('warehouse')).toBe(BUILDING_TYPES.industrial);
    expect(classifyBuilding('mosque')).toBe(BUILDING_TYPES.civic);
    expect(classifyBuilding('roof')).toBe(BUILDING_TYPES.light);
    expect(classifyBuilding('yes')).toBe(BUILDING_TYPES.other);
    expect(classifyBuilding(undefined)).toBe(BUILDING_TYPES.other);
  });

  it('round-trips height/type/hash and never produces the "unstyled" white', () => {
    for (const [h, t, id] of [[3, 1, 12584700], [180.6, 3, 99], [999, 6, 1], [undefined, 0, undefined]] as const) {
      const rgb = encodeBuilding(h, t, id);
      expect(rgb.every((x) => x >= 0 && x <= 255)).toBe(true);
      expect(rgb[1]).toBeLessThan(250);
      const d = decodeBuilding(rgb)!;
      expect(d.type).toBe(t);
      expect(d.height).toBe(Math.min(250, Math.max(1, Math.floor(h ?? 6))));
    }
    expect(decodeBuilding([255, 255, 255])).toBeNull();
  });

  it('carries how far a building has been taken away next to its type', () => {
    for (const type of Object.values(BUILDING_TYPES)) {
      const [r, g, b] = encodeBuilding(12, type, 5);
      for (const gone of [0, 1, GONE]) {
        const green = encodeGone(encodeGone(g, 7), gone);
        expect(green).toBeLessThan(250);
        expect(decodeBuilding([r, green, b])).toEqual({ height: 12, type, hash: 5, gone });
      }
    }
    expect(encodeGone(255, GONE)).toBe(255); // not styled yet
  });

  it('emits style JSON with the expected defines and alpha', () => {
    const s = encodedStyleJson(0.35);
    expect(Object.keys(encodedStyleDefines())).toEqual(['hgt', 'btype', 'bhash']);
    expect(s.color).toContain('0.35)');
    expect(s.color).not.toContain('${hgt}');
    expect(s.color).toContain("regExp('^(house|");
    expect(fallbackStyleJson(1).color.conditions.at(-1)?.[0]).toBe('true');
  });

  it('ships a shader that defines fragmentMain and uses only declared uniforms', () => {
    expect(FACADE_GLSL).toContain('void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material)');
    const used = new Set(FACADE_GLSL.match(/u_[A-Za-z]+/g));
    expect([...used].sort()).toEqual(['u_clear', 'u_detail', 'u_enabled', 'u_eye', 'u_eyeToLocal', 'u_fill', 'u_night', 'u_pixelSize', 'u_trainA', 'u_trainB']);
    // GLSL ES 1.00 safety: no integer modulo / bit ops / matrix-from-matrix constructors
    expect(FACADE_GLSL).not.toMatch(/mat3\(u_/);
    expect(FACADE_GLSL).not.toMatch(/[^&]&[^&]|<<|>>/);
    // Cesium's comment stripper throws on a doc comment without a line break, and then no building loads at all
    expect(FACADE_GLSL).not.toContain('/**');
  });

  it('evaluates the real Cesium style expression to the same bytes as encodeBuilding', () => {
    const cases: Record<string, unknown>[] = [
      { 'cesium#estimatedHeight': 3, building: 'terrace', elementId: 12584700 },
      { 'cesium#estimatedHeight': 142.7, building: 'office', elementId: 331 },
      { building: 'yes', elementId: 5 },
      { 'cesium#estimatedHeight': 12 },
    ];
    for (const p of cases) {
      const got = evalColor(encodedStyleJson(0.35), p);
      const want = encodeBuilding(p['cesium#estimatedHeight'] as number | undefined, classifyBuilding(p.building as string | undefined), (p.elementId as number | undefined) ?? 7);
      expect(got.slice(0, 3)).toEqual(want);
      expect(got[3]).toBeCloseTo(0.35);
    }
    const fb = evalColor(fallbackStyleJson(1), { building: 'house', elementId: 3 });
    expect(fb.slice(0, 3)).not.toEqual([255, 255, 255]);
  });

  it('leaves out canopies, which would hang in the air as plates', () => {
    for (const json of [encodedStyleJson(1), fallbackStyleJson(1)]) {
      const shown = (props: Record<string, unknown>) => (new Cesium.Cesium3DTileStyle(json).show as Cesium.StyleExpression).evaluate(feature(props));
      expect(shown({ building: 'roof' })).toBe(false);
      expect(shown({ building: 'yes' })).toBe(true);
      expect(shown({})).toBe(true);
    }
  });

  it('has sane quality presets', () => {
    expect(qualitySettings('low').shadows).toBe(false);
    expect(qualitySettings('balanced').shadows).toBe(false);
    expect(qualitySettings('balanced').facadeShader).toBe(true);
    expect(qualitySettings('high').ao).toBe(true);
  });

  it('ships a power-of-two concrete texture', () => {
    const png = readFileSync(new URL('../public/textures/concrete.png', import.meta.url));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(256);
    expect(png.readUInt32BE(20)).toBe(256);
    expect(png.length).toBeLessThan(100_000);
  });
});
