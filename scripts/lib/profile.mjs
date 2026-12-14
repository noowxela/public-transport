// Vertical profile: assign each alignment vertex an approximate height relative to ground
// from the nearest tagged OSM track (tunnel / bridge / layer), then smooth to get ramps.
import { projectOnSegment } from './geo.mjs';

/** Classify an OSM way and return { kind, height } using the config's per-layer heights. */
export function wayHeight(tags = {}, profile) {
  const layer = String(parseInt(tags.layer ?? '0', 10) || 0);
  const tunnel = tags.tunnel && tags.tunnel !== 'no';
  const bridge = tags.bridge && tags.bridge !== 'no';
  if (tunnel) return { kind: 'tunnel', height: profile.tunnelDepthByLayer[layer] ?? -22 };
  if (bridge) return { kind: 'elevated', height: profile.viaductHeightByLayer[layer] ?? profile.defaultHeight };
  if (+layer < 0) return { kind: 'cutting', height: profile.cuttingDepthByLayer[layer] ?? -8 };
  if (+layer > 0) return { kind: 'elevated', height: profile.viaductHeightByLayer[layer] ?? profile.defaultHeight };
  return { kind: 'at-grade', height: 0 };
}

/** Nearest OSM way (within tolerance) for each point. Returns per-point { kind, height, wayId } or null. */
export function matchToWays(points, ways, profile) {
  const segs = [];
  for (const w of ways) {
    const info = wayHeight(w.tags, profile);
    for (let i = 0; i < w.geometry.length - 1; i++) segs.push({ a: w.geometry[i], b: w.geometry[i + 1], info, wayId: w.id });
  }
  return points.map((p) => {
    let best = null; let bestDist = profile.matchToleranceMeters;
    for (const s of segs) {
      // cheap bbox reject (~0.002 deg ≈ 220 m)
      if (Math.min(s.a[0], s.b[0]) - 0.002 > p[0] || Math.max(s.a[0], s.b[0]) + 0.002 < p[0]) continue;
      if (Math.min(s.a[1], s.b[1]) - 0.002 > p[1] || Math.max(s.a[1], s.b[1]) + 0.002 < p[1]) continue;
      const { dist } = projectOnSegment(p, s.a, s.b);
      // Prefer tunnels/viaducts over short at-grade stubs when distances tie (parallel tracks).
      if (dist < bestDist - 0.5) { bestDist = dist; best = { ...s.info, wayId: s.wayId }; }
    }
    return best;
  });
}

/** Fill unmatched (null) entries by copying the nearest matched neighbour along the line. */
export function fillGaps(matches, fallback) {
  const out = matches.slice();
  const known = out.map((m, i) => (m ? i : -1)).filter((i) => i >= 0);
  if (!known.length) return out.map(() => ({ ...fallback }));
  for (let i = 0; i < out.length; i++) {
    if (out[i]) continue;
    let nearest = known[0];
    for (const k of known) if (Math.abs(k - i) < Math.abs(nearest - i)) nearest = k;
    out[i] = { ...out[nearest], filled: true };
  }
  return out;
}

/** Distance-weighted moving average of heights (window in metres) -> gentle portal ramps. */
export function smoothHeights(heights, cum, windowMeters) {
  const half = windowMeters / 2;
  const out = new Array(heights.length);
  let lo = 0; let hi = 0; let sum = 0; let n = 0;
  for (let i = 0; i < heights.length; i++) {
    while (hi < heights.length && cum[hi] <= cum[i] + half) { sum += heights[hi]; n++; hi++; }
    while (cum[lo] < cum[i] - half) { sum -= heights[lo]; n--; lo++; }
    out[i] = Math.round((sum / n) * 10) / 10;
  }
  return out;
}

/** Collapse per-point kinds into [kind, fromIndex, toIndex] runs. */
export function kindRuns(kinds) {
  const runs = [];
  for (let i = 0; i < kinds.length; i++) {
    const last = runs[runs.length - 1];
    if (last && last[0] === kinds[i]) last[2] = i; else runs.push([kinds[i], i, i]);
  }
  return runs;
}
