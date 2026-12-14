// Pure helpers for placing train cars along a path by distance (no Cesium).

/** Kajang Line set: 4 cars of ~22 m with 0.8 m gangways (matches scripts/build-train-model.mjs). */
export const CAR_COUNT = 4;
export const CAR_LENGTH = 22;
export const CAR_GAP = 0.8;
export const CAR_PITCH = CAR_LENGTH + CAR_GAP;
export const TRAIN_LENGTH = CAR_COUNT * CAR_LENGTH + (CAR_COUNT - 1) * CAR_GAP;
/** Half the distance between a car's two bogie centres. */
export const BOGIE_HALF_SPACING = CAR_LENGTH / 2 - 3.6;

/** Segment index i and fraction u (may be <0 or >1 beyond the ends) for distance d along cumulative distances. */
export function locate(cum: ArrayLike<number>, d: number): { i: number; u: number } {
  const n = cum.length;
  if (n < 2) return { i: 0, u: 0 };
  if (d <= cum[0]) return { i: 0, u: (d - cum[0]) / (cum[1] - cum[0] || 1) };
  if (d >= cum[n - 1]) return { i: n - 2, u: 1 + (d - cum[n - 1]) / (cum[n - 1] - cum[n - 2] || 1) };
  let lo = 0; let hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
  const len = cum[lo + 1] - cum[lo];
  return { i: lo, u: len > 0 ? (d - cum[lo]) / len : 0 };
}

/** Distances of each car's centre, front car first, for a train whose centre is at centreD. */
export function carCentres(centreD: number, count = CAR_COUNT, pitch = CAR_PITCH): number[] {
  return Array.from({ length: count }, (_, k) => centreD + ((count - 1) / 2 - k) * pitch);
}
