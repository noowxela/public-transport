// Side view ("section") of the line for the strip under the map: real distances and heights, no Cesium, no DOM.
import type { Direction, LineData } from './types';

/** Distance along direction 0 (m) -> x (px). */
export type Scale = (d: number) => number;

/**
 * Blend of true distance and equal station spacing. City-centre stations are 700 m apart and suburban ones 3 km, so a
 * pure distance scale would pile the names on top of each other. Extrapolates past both ends.
 */
export function sectionScale(ds: number[], x0: number, x1: number, trueShare: number): Scale {
  const n = ds.length - 1;
  if (n < 1) return () => x0;
  const span = ds[n] - ds[0];
  const xs = ds.map((d, k) => x0 + (x1 - x0) * ((trueShare * (d - ds[0])) / span + ((1 - trueShare) * k) / n));
  return (d) => {
    let k = 0;
    while (k < n - 1 && d > ds[k + 1]) k++;
    return xs[k] + ((xs[k + 1] - xs[k]) * (d - ds[k])) / (ds[k + 1] - ds[k]);
  };
}

/** Track height above (+) or below (-) the street at a distance along a direction. */
export function heightAt(dir: Direction, d: number): number {
  const p = dir.path;
  if (d <= p[0][3]) return p[0][2];
  if (d >= p[p.length - 1][3]) return p[p.length - 1][2];
  let lo = 0; let hi = p.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (p[mid][3] <= d) lo = mid; else hi = mid; }
  return p[lo][2] + ((p[hi][2] - p[lo][2]) * (d - p[lo][3])) / (p[hi][3] - p[lo][3]);
}

/** Both directions use the same alignment; express a position on either one as a distance along direction 0. */
export function onDirection0(line: LineData, directionId: string, d: number): number {
  return directionId === '0' ? d : line.directions[directionId].lengthM - d;
}

/** Station distances along direction 0, in line order. */
export function stationDistances(line: LineData): { id: string; d: number }[] {
  return line.directions['0'].stops.map((s) => ({ id: s.stopId, d: s.d }));
}

export interface SectionOptions {
  /** station ids, in line order */
  ids: string[];
  width: number;
  height: number;
  /** y of the street */
  street: number;
  x0: number;
  x1: number;
  trueShare: number;
  /** px per metre above and below the street */
  up: number;
  down: number;
  /** draw the track on to both edges instead of stopping at the first and last station */
  bleed?: boolean;
  /** px between the piers under the viaduct */
  pier: number;
}

export interface SectionStation { id: string; name: string; d: number; x: number; y: number; under: boolean }

export interface Section {
  x: Scale;
  y: (d: number) => number;
  from: number;
  to: number;
  track: string;
  /** underground runs, for the tube cut into the ground */
  tubes: string[];
  piers: string;
  stations: SectionStation[];
}

const f = (v: number) => String(Math.round(v * 10) / 10);
const toPath = (pts: [number, number][]) => pts.length ? 'M' + pts.map(([x, y]) => f(x) + ' ' + f(y)).join('L') : '';

/** Drop points that lie (almost) on the straight line through their neighbours. */
export function thin(pts: [number, number][], tolerance = 0.15): [number, number][] {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1]; const b = pts[i]; const c = pts[i + 1];
    const dx = c[0] - a[0];
    const y = dx ? a[1] + ((c[1] - a[1]) * (b[0] - a[0])) / dx : a[1];
    if (Math.abs(y - b[1]) > tolerance) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Points of the track between two distances, including both ends. */
function samples(dir: Direction, a: number, b: number): number[] {
  return [a, ...dir.path.map((p) => p[3]).filter((d) => d > a && d < b), b];
}

export function buildSection(line: LineData, o: SectionOptions): Section {
  const dir = line.directions['0'];
  const at = new Map(stationDistances(line).map((s) => [s.id, s.d]));
  const ds = o.ids.map((id) => at.get(id)!);
  const x = sectionScale(ds, o.x0, o.x1, o.trueShare);
  const y = (d: number) => { const h = heightAt(dir, d); return o.street - h * (h >= 0 ? o.up : o.down); };
  let from = ds[0]; let to = ds[ds.length - 1];
  if (o.bleed) {
    const first = (x(ds[1]) - x(ds[0])) / (ds[1] - ds[0]);
    const last = (x(ds[ds.length - 1]) - x(ds[ds.length - 2])) / (ds[ds.length - 1] - ds[ds.length - 2]);
    from = Math.max(dir.path[0][3], ds[0] - x(ds[0]) / first);
    to = Math.min(dir.lengthM, ds[ds.length - 1] + (o.width - x(ds[ds.length - 1])) / last);
  }
  const all = samples(dir, from, to);
  const pts = all.map((d) => [x(d), y(d)] as [number, number]);

  const tubes: string[] = [];
  let run: [number, number][] = [];
  for (const p of pts) {
    if (p[1] > o.street + 1) run.push(p);
    else if (run.length) { tubes.push(toPath(thin(run))); run = []; }
  }
  if (run.length) tubes.push(toPath(thin(run)));

  let piers = '';
  let k = 0;
  for (let px = pts[0][0] + o.pier / 2; px < pts[pts.length - 1][0]; px += o.pier) {
    while (k < pts.length - 2 && pts[k + 1][0] < px) k++;
    const [xa, ya] = pts[k]; const [xb, yb] = pts[k + 1];
    const py = xb > xa ? ya + ((yb - ya) * (px - xa)) / (xb - xa) : ya;
    if (py < o.street - 5) piers += 'M' + f(px) + ' ' + f(py) + 'V' + f(o.street);
  }
  const stations = o.ids.map((id, i) => {
    const s = line.stations.find((q) => q.id === id)!;
    return { id, name: s.name, d: ds[i], x: x(ds[i]), y: y(ds[i]), under: s.kind === 'underground' };
  });
  return { x, y, from, to, track: toPath(thin(pts)), tubes, piers, stations };
}

/** The track between two distances (any order) as a path in a section's coordinates. */
export function partPath(line: LineData, s: Pick<Section, 'x' | 'y'>, a: number, b: number): string {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return toPath(thin(samples(line.directions['0'], lo, hi).map((d) => [s.x(d), s.y(d)] as [number, number])));
}

/** Move `px` along the drawn track from a distance (negative = back); steep ramps use up their length faster. */
export function travel(s: Pick<Section, 'x' | 'y' | 'from' | 'to'>, d: number, px: number): number {
  const step = (Math.sign(px) * 100) / (s.x(d + 50) - s.x(d - 50)); // metres for about one px across
  let left = Math.abs(px);
  for (let at = d; ;) {
    const next = Math.min(s.to, Math.max(s.from, at + step));
    const length = Math.hypot(s.x(next) - s.x(at), s.y(next) - s.y(at));
    if (next === at || length >= left) return at + (length ? (next - at) * (left / length) : 0);
    left -= length; at = next;
  }
}
