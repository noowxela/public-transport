// What stands between the camera and a train. Everything is in one local frame in metres: x and y across the ground,
// z up. No Cesium.
import type { V3 } from './fit';
import { BUILDING_TYPES } from './buildingStyle';

/** A building reduced to a post: its centre, the street and roof levels, and about half its width. */
export interface Post { x: number; y: number; base: number; top: number; r: number }
/** The eye, and both ends of what it should see, at rail level. */
export interface Sight { eye: V3; a: V3; b: V3 }

/** Height of a train above the rails. */
const TRAIN_M = 4;

/** About half the width of a building; the tiles give its height and use, but not its footprint. */
export function halfWidth(heightM: number, type: number): number {
  return type === BUILDING_TYPES.house ? 9 : Math.min(28, 12 + heightM * 0.2);
}

/**
 * Gap in metres between a building and the lines of sight from the eye to the train. Below zero it hides part of the
 * train. It is the largest of the gaps on each side: next to the lines of sight, beyond the train, behind the eye,
 * under the lines of sight, and over them (they go underground before they reach a train in a tunnel, so a building
 * that stands above that train is not in the way).
 */
export function clearance(post: Post, { eye, a, b }: Sight): number {
  const px = post.x - eye[0]; const py = post.y - eye[1];
  const ax = a[0] - eye[0]; const ay = a[1] - eye[1];
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  // the spot on the train behind the building, or the end of the train nearest to it
  const cross = px * dy - py * dx;
  const k = Math.min(1, Math.max(0, cross === 0 ? 0.5 : (ax * py - ay * px) / cross));
  const qx = ax + k * dx; const qy = ay + k * dy;
  const d = Math.max(1, Math.hypot(qx, qy));
  const along = (px * qx + py * qy) / d;
  const rail = a[2] + k * (b[2] - a[2]);
  // height of the line of sight at the front and at the back of the building, which may stand corner first
  const deep = post.r * Math.SQRT2;
  const level = (m: number, z: number) => eye[2] + (z - eye[2]) * Math.min(1, Math.max(0, m / d));
  return Math.max(
    Math.abs(px * qy - py * qx) / d - post.r,
    along - d,
    -along - post.r,
    Math.min(level(along - deep, rail), level(along + deep, rail)) - post.top,
    post.base - Math.max(level(along - deep, rail + TRAIN_M), level(along + deep, rail + TRAIN_M)),
  );
}
