// Pure schedule logic (no Cesium): GTFS frequencies -> concrete trips in Malaysia time (UTC+8).
import type { Direction, LineData } from './types';

export const MYT_OFFSET_MS = 8 * 3600 * 1000;
const DAY_MS = 86400 * 1000;

/** "YYYY-MM-DD" of the Malaysia-time calendar day containing a UTC instant. */
export function mytDate(ms: number): string {
  return new Date(ms + MYT_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC ms of 00:00 Malaysia time on a service day. */
export function serviceDayStart(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) - MYT_OFFSET_MS;
}

export function addDays(dateIso: string, n: number): string {
  return new Date(serviceDayStart(dateIso) + MYT_OFFSET_MS + n * DAY_MS).toISOString().slice(0, 10);
}

/** Monday = 0 ... Sunday = 6 */
export function weekdayIndex(dateIso: string): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** "HH:MM" (or "HH:MM:SS") Malaysia time for a UTC instant. */
export function formatMyt(ms: number, seconds = false): string {
  return new Date(ms + MYT_OFFSET_MS).toISOString().slice(11, seconds ? 19 : 16);
}

export interface ServiceDay { serviceIds: string[]; expired: boolean }

/** Services running on a date. Past the feed's end date we reuse the weekday pattern and flag it. */
export function servicesOn(line: LineData, dateIso: string): ServiceDay {
  const wd = weekdayIndex(dateIso);
  const cal = line.service.calendar;
  const inRange = cal.filter((c) => c.days[wd] && c.start <= dateIso && dateIso <= c.end);
  if (inRange.length) return { serviceIds: inRange.map((c) => c.serviceId), expired: false };
  const expired = dateIso > line.service.feedEnd;
  return { serviceIds: expired ? cal.filter((c) => c.days[wd]).map((c) => c.serviceId) : [], expired };
}

/** Trip start times (seconds after service-day midnight) for one direction on one date. */
export function tripStartsOn(line: LineData, dateIso: string, directionId: string): number[] {
  const { serviceIds } = servicesOn(line, dateIso);
  const out: number[] = [];
  for (const f of line.service.frequencies) {
    if (f.directionId !== directionId || !serviceIds.includes(f.serviceId)) continue;
    for (let s = f.start; s < f.end; s += f.headway) out.push(s);
  }
  return out.sort((a, b) => a - b);
}

export interface Trip { id: string; directionId: string; date: string; startSec: number; startMs: number; endMs: number }

/** Every trip that is on the line at some point within [fromMs, toMs]. */
export function tripsInWindow(line: LineData, fromMs: number, toMs: number): Trip[] {
  const trips: Trip[] = [];
  const maxDur = Math.max(...Object.values(line.directions).map((d) => d.durationS)) * 1000;
  for (let date = mytDate(fromMs - maxDur - DAY_MS / 4); date <= mytDate(toMs); date = addDays(date, 1)) {
    const day0 = serviceDayStart(date);
    for (const dir of Object.values(line.directions)) {
      for (const s of tripStartsOn(line, date, dir.directionId)) {
        const startMs = day0 + s * 1000;
        const endMs = startMs + dir.durationS * 1000;
        if (startMs <= toMs && endMs >= fromMs) {
          trips.push({ id: dir.directionId + '-' + date + '-' + s, directionId: dir.directionId, date, startSec: s, startMs, endMs });
        }
      }
    }
  }
  return trips.sort((a, b) => a.startMs - b.startMs);
}

export interface Progress {
  /** fractional path index */
  index: number;
  d: number;
  height: number;
  speedKmh: number;
  /** index into direction.stops of the stop the train is at, or -1 */
  atStop: number;
  /** index into direction.stops of the next stop */
  nextStop: number;
}

/** Where a trip is, t seconds after its start (clamped to the trip). */
export function progressAt(dir: Direction, t: number): Progress {
  const s = dir.samples;
  const tt = Math.max(s[0][0], Math.min(s[s.length - 1][0], t));
  let lo = 0; let hi = s.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid][0] <= tt) lo = mid; else hi = mid; }
  const a = s[lo]; const b = s[hi];
  const u = b[0] === a[0] ? 0 : (tt - a[0]) / (b[0] - a[0]);
  const pa = dir.path[a[1]]; const pb = dir.path[b[1]];
  const dt = b[0] - a[0];
  const speed = dt > 0 ? Math.abs(pb[3] - pa[3]) / dt : 0;
  const d = pa[3] + (pb[3] - pa[3]) * u;
  let atStop = -1; let nextStop = dir.stops.length - 1;
  for (let k = 0; k < dir.stops.length; k++) {
    const st = dir.stops[k];
    if (tt >= st.arr && tt <= st.dep) atStop = k;
    if (st.arr > tt) { nextStop = k; break; }
  }
  return { index: a[1] + (b[1] - a[1]) * u, d, height: pa[2] + (pb[2] - pa[2]) * u, speedKmh: speed * 3.6, atStop, nextStop };
}

/** Kind of track at a path index. */
export function kindAt(dir: Direction, index: number) {
  const i = Math.round(index);
  return dir.kinds.find((r) => i >= r[1] && i <= r[2])?.[0] ?? 'elevated';
}

export interface Departure { directionId: string; headsign: string; ms: number }

/** Next departures from a station in each direction after nowMs. */
export function nextDepartures(line: LineData, stationId: string, nowMs: number, perDirection = 3): Departure[] {
  const out: Departure[] = [];
  const trips = tripsInWindow(line, nowMs, nowMs + 4 * 3600 * 1000);
  for (const dir of Object.values(line.directions)) {
    const st = dir.stops.find((s) => s.stopId === stationId);
    if (!st || st === dir.stops[dir.stops.length - 1]) continue;
    const times = trips
      .filter((t) => t.directionId === dir.directionId)
      .map((t) => t.startMs + st.dep * 1000)
      .filter((ms) => ms >= nowMs)
      .sort((a, b) => a - b)
      .slice(0, perDirection);
    for (const ms of times) out.push({ directionId: dir.directionId, headsign: dir.headsign, ms });
  }
  return out;
}

export interface CommuteTrip { trip: Trip; departMs: number; arriveMs: number; fromStop: number; toStop: number }

/** First trip in the commute direction that leaves the commute origin at or after fromMs. */
export function findCommuteTrip(line: LineData, fromMs: number): CommuteTrip | null {
  const c = line.commute;
  const dir = line.directions[c.directionId];
  const fromStop = dir.stops.findIndex((s) => s.stopId === c.from);
  const toStop = dir.stops.findIndex((s) => s.stopId === c.to);
  if (fromStop < 0 || toStop <= fromStop) return null;
  const from = dir.stops[fromStop]; const to = dir.stops[toStop];
  for (let day = 0; day < 3; day++) {
    const windowStart = fromMs + day * DAY_MS;
    const trips = tripsInWindow(line, windowStart, windowStart + DAY_MS).filter((t) => t.directionId === c.directionId);
    const hit = trips.find((t) => t.startMs + from.dep * 1000 >= fromMs);
    if (hit) return { trip: hit, departMs: hit.startMs + from.dep * 1000, arriveMs: hit.startMs + to.arr * 1000, fromStop, toStop };
  }
  return null;
}
