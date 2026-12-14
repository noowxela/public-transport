// Assemble a line model (alignment + profile + stations + schedule template) from GTFS + OSM.
import { parseGtfsTime, gtfsDateToIso } from './gtfs.mjs';
import { cumulative, densify, distance, projectOnLine } from './geo.mjs';
import { matchToWays, fillGaps, smoothHeights, kindRuns } from './profile.mjs';
import { buildSamples } from './timing.mjs';

export const titleCase = (s) => s.trim().toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bDr\b/g, 'Dr');
const r6 = (x) => Math.round(x * 1e6) / 1e6;

/** Insert each stop's projection into the shape as a vertex, then densify. Returns [{p, stopId?}]. */
export function buildPath(shape, stopPoints, maxSpacing = 40) {
  const cum = cumulative(shape);
  const proj = [];
  let from = 0;
  for (const s of stopPoints) {
    const r = projectOnLine(s.p, shape, cum, from);
    if (r.index < 0 || r.dist > 250) throw new Error('Stop ' + s.id + ' is ' + Math.round(r.dist) + ' m from the shape');
    proj.push({ ...r, id: s.id });
    from = r.index;
  }
  const aug = [];
  for (let i = 0; i < shape.length; i++) {
    aug.push({ p: shape[i] });
    for (const r of proj) if (r.index === i) aug.push({ p: r.point, stopId: r.id, t: r.t });
  }
  // keep stops inserted on the same segment ordered by t
  const merged = [];
  for (const v of aug) {
    const last = merged[merged.length - 1];
    if (last && distance(last.p, v.p) < 0.5) { if (v.stopId) last.stopId = v.stopId; continue; }
    merged.push(v);
  }
  const out = [merged[0]];
  for (let i = 1; i < merged.length; i++) {
    const seg = densify([merged[i - 1].p, merged[i].p], maxSpacing);
    for (let k = 1; k < seg.length - 1; k++) out.push({ p: seg[k] });
    out.push(merged[i]);
  }
  return out;
}

export function buildLine({ config, tables, osm }) {
  const { routeId } = config.gtfs;
  const route = tables.routes.find((r) => r.route_id === routeId);
  if (!route) throw new Error('route ' + routeId + ' not in feed');
  const trips = tables.trips.filter((t) => t.route_id === routeId);
  const stopsById = new Map(tables.stops.map((s) => [s.stop_id, s]));
  const ways = osm.elements.filter((e) => e.type === 'way');

  const directions = {};
  for (const [dir, shapeId] of Object.entries(config.gtfs.directions)) {
    const dirTrips = trips.filter((t) => t.direction_id === dir && t.shape_id === shapeId);
    if (!dirTrips.length) throw new Error('no trips for direction ' + dir);
    const template = dirTrips[0];
    const st = tables.stop_times
      .filter((x) => x.trip_id === template.trip_id)
      .sort((a, b) => +a.stop_sequence - +b.stop_sequence);
    // Make sure every service uses the same stopping pattern.
    for (const t of dirTrips.slice(1)) {
      const ids = tables.stop_times.filter((x) => x.trip_id === t.trip_id).sort((a, b) => +a.stop_sequence - +b.stop_sequence).map((x) => x.stop_id);
      if (ids.length && ids.join() !== st.map((x) => x.stop_id).join()) throw new Error('Trip ' + t.trip_id + ' has a different stop pattern');
    }
    const shape = tables.shapes
      .filter((s) => s.shape_id === shapeId)
      .sort((a, b) => +a.shape_pt_sequence - +b.shape_pt_sequence)
      .map((s) => [+s.shape_pt_lon, +s.shape_pt_lat]);
    const stopPoints = st.map((x) => {
      const s = stopsById.get(x.stop_id);
      return { id: x.stop_id, p: [+s.stop_lon, +s.stop_lat] };
    });
    const path = buildPath(shape, stopPoints);
    const pts = path.map((v) => v.p);
    const cum = cumulative(pts);
    const matched = fillGaps(matchToWays(pts, ways, config.profile), { kind: 'elevated', height: config.profile.defaultHeight });
    const heights = smoothHeights(matched.map((m) => m.height), cum, config.profile.smoothingWindowMeters);
    const kinds = matched.map((m) => m.kind);
    const t0 = parseGtfsTime(st[0].arrival_time);
    const stops = st.map((x) => {
      const idx = path.findIndex((v) => v.stopId === x.stop_id);
      return { stopId: x.stop_id, i: idx, d: Math.round(cum[idx] * 10) / 10, arr: parseGtfsTime(x.arrival_time) - t0, dep: parseGtfsTime(x.departure_time) - t0 };
    });
    const samples = buildSamples(stops, cum);
    directions[dir] = {
      directionId: dir,
      headsign: template.trip_headsign,
      shapeId,
      lengthM: Math.round(cum[cum.length - 1]),
      durationS: stops[stops.length - 1].arr,
      // [lon, lat, heightRelativeToGround, distanceAlong]
      path: pts.map((p, i) => [r6(p[0]), r6(p[1]), heights[i], Math.round(cum[i] * 10) / 10]),
      kinds: kindRuns(kinds),
      stops,
      samples,
    };
  }

  const d0 = directions[Object.keys(directions)[0]];
  const kindAt = (i) => d0.kinds.find((r) => i >= r[1] && i <= r[2])?.[0] ?? 'elevated';
  const stations = d0.stops.map((s, order) => {
    const raw = stopsById.get(s.stopId);
    const p = d0.path[s.i];
    const kind = kindAt(s.i);
    return {
      id: s.stopId,
      name: titleCase(raw.stop_name),
      order,
      lon: p[0], lat: p[1], height: p[2],
      kind: kind === 'tunnel' || kind === 'cutting' ? 'underground' : kind,
      d: s.d,
      gtfs: { lon: +raw.stop_lon, lat: +raw.stop_lat, accessible: raw.isOKU === 'true' },
    };
  });

  const serviceIds = new Set(trips.map((t) => t.service_id));
  const calendar = tables.calendar.filter((c) => serviceIds.has(c.service_id)).map((c) => ({
    serviceId: c.service_id,
    days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => c[d] === '1'),
    start: gtfsDateToIso(c.start_date),
    end: gtfsDateToIso(c.end_date),
  }));
  const tripById = new Map(trips.map((t) => [t.trip_id, t]));
  const frequencies = tables.frequencies.filter((f) => tripById.has(f.trip_id)).map((f) => ({
    tripId: f.trip_id,
    serviceId: tripById.get(f.trip_id).service_id,
    directionId: tripById.get(f.trip_id).direction_id,
    start: parseGtfsTime(f.start_time),
    end: parseGtfsTime(f.end_time),
    headway: +f.headway_secs,
  }));

  const runLen = (k) => d0.kinds.filter((r) => r[0] === k).reduce((s, r) => s + d0.path[r[2]][3] - d0.path[r[1]][3], 0);
  return {
    id: config.id,
    name: config.name,
    nameZh: config.nameZh,
    code: config.code,
    color: '#' + (route.route_color || config.color.replace('#', '')),
    longName: route.route_long_name,
    stats: {
      lengthKm: Math.round(d0.lengthM / 100) / 10,
      undergroundKm: Math.round((runLen('tunnel') + runLen('cutting')) / 100) / 10,
      elevatedKm: Math.round(runLen('elevated') / 100) / 10,
      stations: stations.length,
    },
    profileNote: config.profile.note,
    commute: config.commute,
    stations,
    directions,
    service: { timezone: 'Asia/Kuala_Lumpur', calendar, frequencies, feedEnd: calendar.reduce((m, c) => (c.end > m ? c.end : m), '') },
  };
}
