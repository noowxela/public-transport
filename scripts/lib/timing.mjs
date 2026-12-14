// Turn a GTFS stop pattern into dense (time, distance) samples with smooth accel/brake.

/** Smoothstep easing: 0 -> 1 with zero speed at both ends (peak speed 1.5x average). */
export const ease = (u) => u * u * (3 - 2 * u);

/** Invert a monotonic easing on [0,1] with bisection. */
export function invertEase(y, fn = ease) {
  let lo = 0; let hi = 1;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (fn(mid) < y) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

/**
 * stops: [{ d, arr, dep }] in path order (d = metres along path, times = seconds from trip start)
 * pathD: cumulative distance of every path vertex (stops must coincide with vertices)
 * Returns samples [[t, vertexIndex]] — dwell = two samples at the same vertex.
 */
export function buildSamples(stops, pathD) {
  const idxOf = (d) => {
    let best = 0;
    for (let i = 1; i < pathD.length; i++) if (Math.abs(pathD[i] - d) < Math.abs(pathD[best] - d)) best = i;
    return best;
  };
  const samples = [];
  for (let s = 0; s < stops.length; s++) {
    const st = stops[s];
    const i0 = idxOf(st.d);
    samples.push([st.arr, i0]);
    if (st.dep > st.arr) samples.push([st.dep, i0]);
    const next = stops[s + 1];
    if (!next) break;
    const i1 = idxOf(next.d);
    const d0 = pathD[i0]; const d1 = pathD[i1];
    for (let i = i0 + 1; i < i1; i++) {
      const tau = invertEase((pathD[i] - d0) / (d1 - d0));
      samples.push([Math.round((st.dep + tau * (next.arr - st.dep)) * 100) / 100, i]);
    }
  }
  return samples;
}
