// Small planar-approximation geo helpers (fine at city scale, < 0.1% error over a few km).
const R = 6371008.8;
const rad = Math.PI / 180;

export function distance(a, b) {
  const [lon1, lat1] = a; const [lon2, lat2] = b;
  const x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad);
  const y = (lat2 - lat1) * rad;
  return Math.hypot(x, y) * R;
}

/** Local metric projection centred on a reference latitude. */
function toXY(p, lat0) {
  return [p[0] * rad * Math.cos(lat0 * rad) * R, p[1] * rad * R];
}

/** Cumulative distance along a polyline of [lon, lat] points. */
export function cumulative(points) {
  const d = [0];
  for (let i = 1; i < points.length; i++) d.push(d[i - 1] + distance(points[i - 1], points[i]));
  return d;
}

/** Closest point on segment ab to p. Returns { t (0..1), dist (m), point }. */
export function projectOnSegment(p, a, b) {
  const lat0 = p[1];
  const [px, py] = toXY(p, lat0); const [ax, ay] = toXY(a, lat0); const [bx, by] = toXY(b, lat0);
  const dx = bx - ax; const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { t, dist: Math.hypot(px - (ax + dx * t), py - (ay + dy * t)), point };
}

/** Project p onto a polyline; optionally only consider segments starting at/after fromIndex. */
export function projectOnLine(p, points, cum, fromIndex = 0) {
  let best = { dist: Infinity, index: -1, t: 0, along: 0, point: p };
  for (let i = Math.max(0, fromIndex); i < points.length - 1; i++) {
    const r = projectOnSegment(p, points[i], points[i + 1]);
    if (r.dist < best.dist) best = { dist: r.dist, index: i, t: r.t, along: cum[i] + (cum[i + 1] - cum[i]) * r.t, point: r.point };
  }
  return best;
}

/** Insert vertices so no segment is longer than maxSpacing metres. */
export function densify(points, maxSpacing) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]; const b = points[i];
    const n = Math.ceil(distance(a, b) / maxSpacing);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}
