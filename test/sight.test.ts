import { describe, expect, it } from 'vitest';
import { clearance, halfWidth, type Post, type Sight } from '../src/lib/sight';
import { BUILDING_TYPES } from '../src/lib/buildingStyle';

// The camera looks north at a train 175 m away that runs east-west, 14 m over the street.
const viaduct: Sight = { eye: [0, 0, 47], a: [55, 175, 14], b: [-55, 175, 14] };
const house = (x: number, y: number): Post => ({ x, y, base: 0, top: 8, r: 9 });
const tower = (x: number, y: number): Post => ({ x, y, base: 0, top: 60, r: 18 });

describe('buildings between the camera and the train', () => {
  it('leaves houses that stay under the line of sight', () => {
    for (const y of [40, 90, 150]) expect(clearance(house(0, y), viaduct)).toBeGreaterThan(0);
  });

  it('takes away towers in front of the train, and only there', () => {
    expect(clearance(tower(0, 120), viaduct)).toBeLessThan(0);
    expect(clearance(tower(-30, 120), viaduct)).toBeLessThan(0);
    expect(clearance(tower(0, 215), viaduct)).toBeGreaterThan(0); // behind it
    expect(clearance(tower(80, 120), viaduct)).toBeGreaterThan(0); // next to it
    expect(clearance(tower(0, -40), viaduct)).toBeGreaterThan(0); // behind the camera
  });

  it('gives the gap to the side in metres', () => {
    // the line of sight to the end of the train passes 60 m out at x = 18.9
    expect(clearance(tower(48, 60), viaduct)).toBeCloseTo((48 * 175 - 60 * 55) / Math.hypot(55, 175) - 18, 5);
  });

  it('takes away houses when the train runs at street level', () => {
    const ramp: Sight = { eye: [0, 0, 33], a: [55, 175, 0], b: [-55, 175, 0] };
    expect(clearance(house(0, 150), ramp)).toBeLessThan(0);
    expect(clearance(house(0, 60), ramp)).toBeGreaterThan(0);
  });

  it('keeps buildings above a tunnel, where the line of sight is already underground', () => {
    const tunnel: Sight = { eye: [0, 0, 72], a: [75, 177, -22], b: [-75, 177, -22] };
    expect(clearance(tower(0, 170), tunnel)).toBeGreaterThan(0);
    expect(clearance(tower(0, 110), tunnel)).toBeLessThan(0);
    expect(clearance({ ...house(0, 60) }, tunnel)).toBeGreaterThan(0);
  });

  it('copes with a train seen from behind, along its own track', () => {
    const chase: Sight = { eye: [0, 0, 40], a: [0, 230, 14], b: [0, 120, 14] };
    expect(clearance(tower(0, 60), chase)).toBeLessThan(0);
    expect(clearance(tower(40, 60), chase)).toBeGreaterThan(0);
    expect(Number.isFinite(clearance(tower(0, 60), { ...chase, a: [0, 120, 14] }))).toBe(true);
  });

  it('guesses the width from the height and the use', () => {
    expect(halfWidth(6, BUILDING_TYPES.house)).toBeLessThan(halfWidth(6, BUILDING_TYPES.other));
    expect(halfWidth(400, BUILDING_TYPES.commercial)).toBe(28);
  });
});
