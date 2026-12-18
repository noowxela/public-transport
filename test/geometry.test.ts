import { describe, it, expect } from 'vitest';
import * as Cesium from 'cesium';
import { lateral, offsetUp, orientationsAlong } from '../src/cesium/lineLayer';
import { tripIdFromEntityId } from '../src/cesium/trains';

const C3 = Cesium.Cartesian3;
// A short straight run heading due east from Merdeka, KL, at street level.
const pts = [0, 1, 2, 3].map((k) => C3.fromDegrees(101.7 + k * 0.001, 3.14, 40));
const enu = (p: Cesium.Cartesian3) => Cesium.Transforms.eastNorthUpToFixedFrame(p);
/** Express a world vector in the local east/north/up frame at p. */
function local(p: Cesium.Cartesian3, v: Cesium.Cartesian3) {
  const m = Cesium.Matrix4.getMatrix3(enu(p), new Cesium.Matrix3());
  return Cesium.Matrix3.multiplyByVector(Cesium.Matrix3.transpose(m, m), v, new C3());
}

describe('orientations along the track', () => {
  it('point the x axis along travel and keep z up', () => {
    const qs = orientationsAlong(pts);
    expect(qs).toHaveLength(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const m = Cesium.Matrix3.fromQuaternion(qs[i]);
      const x = local(pts[i], Cesium.Matrix3.getColumn(m, 0, new C3()));
      const z = local(pts[i], Cesium.Matrix3.getColumn(m, 2, new C3()));
      expect(x.x).toBeCloseTo(1, 3); // east
      expect(z.z).toBeCloseTo(1, 3); // up
      // unit length: an unnormalised tangent used to scale station boxes
      expect(Math.abs(Cesium.Matrix3.determinant(m))).toBeCloseTo(1, 6);
    }
  });
  it('fall back to identity where two points coincide', () => {
    const qs = orientationsAlong([pts[0], pts[0]]);
    expect(Cesium.Quaternion.equals(qs[0], Cesium.Quaternion.IDENTITY)).toBe(true);
  });
});

describe('offsets', () => {
  it('moves a point to the left of travel by the given metres', () => {
    const [q] = orientationsAlong(pts);
    const left = lateral(pts[0], q, 2.2);
    expect(C3.distance(left, pts[0])).toBeCloseTo(2.2, 6);
    expect(local(pts[0], C3.subtract(left, pts[0], new C3())).y).toBeCloseTo(2.2, 3); // north = left when heading east
    expect(local(pts[0], C3.subtract(lateral(pts[0], q, -2.2), pts[0], new C3())).y).toBeCloseTo(-2.2, 3);
  });
  it('lifts a point straight up', () => {
    const up = Cesium.Cartographic.fromCartesian(offsetUp(pts[0], 14));
    expect(up.height).toBeCloseTo(54, 3);
    expect(Cesium.Math.toDegrees(up.longitude)).toBeCloseTo(101.7, 9);
  });
});

describe('picked train ids', () => {
  it('finds the trip behind every kind of train entity', () => {
    expect(tripIdFromEntityId('train:T1')).toBe('T1');
    expect(tripIdFromEntityId('trainline:T1')).toBe('T1');
    expect(tripIdFromEntityId('car:T1:3')).toBe('T1');
    expect(tripIdFromEntityId('car:2026-12-15:0:KG04:2')).toBe('2026-12-15:0:KG04');
    expect(tripIdFromEntityId('station:KG04')).toBeNull();
  });
});
