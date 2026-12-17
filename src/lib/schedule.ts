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

/** The direction that runs from one station to another, with the stop indices, or null (same or unknown station). */
export function commuteRoute(line: LineData, from: string, to: string): { dir: Direction; fromStop: number; toStop: number } | null {
  for (const dir of Object.values(line.directions)) {
    const fromStop = dir.stops.findIndex((s) => s.stopId === from);
    const toStop = dir.stops.findIndex((s) => s.stopId === to);
    if (fromStop >= 0 && toStop > fromStop) return { dir, fromStop, toStop };
  }
  return null;
}

/** The next `count` trains between two stations that leave at or after fromMs (looks up to three days ahead). */
export function nextCommuteTrips(line: LineData, from: string, to: string, fromMs: number, count = 3): CommuteTrip[] {
  const route = commuteRoute(line, from, to);
  if (!route) return [];
  const { dir, fromStop, toStop } = route;
  const out = new Map<string, CommuteTrip>();
  for (let day = 0; day < 3 && out.size < count; day++) {
    const windowStart = fromMs + day * DAY_MS;
    for (const trip of tripsInWindow(line, windowStart, windowStart + DAY_MS)) {
      const departMs = trip.startMs + dir.stops[fromStop].dep * 1000;
      if (trip.directionId !== dir.directionId || departMs < fromMs || out.has(trip.id)) continue;
      out.set(trip.id, { trip, departMs, arriveMs: trip.startMs + dir.stops[toStop].arr * 1000, fromStop, toStop });
      if (out.size >= count) break;
    }
  }
  return [...out.values()];
}

/** First train at or after fromMs; defaults to the line's configured commute. */
export function findCommuteTrip(line: LineData, fromMs: number, from = line.commute.from, to = line.commute.to): CommuteTrip | null {
  return nextCommuteTrips(line, from, to, fromMs, 1)[0] ?? null;
}

/** Does the ride between two stops touch a tunnel or cut-and-cover section? */
export function ridesUnderground(dir: Direction, fromStop: number, toStop: number): boolean {
  const a = dir.stops[fromStop].i; const b = dir.stops[toStop].i;
  return dir.kinds.some(([kind, i, j]) => (kind === 'tunnel' || kind === 'cutting') && i <= b && j >= a);
}

/** The service day a moment belongs to: trains after midnight still run on the previous day's timetable. */
export function serviceDate(ms: number): string { return mytDate(ms - 3 * 3600 * 1000); }

/** Number of trains on the line through a service day, as [minute of day, trains]. */
export function trainsThroughDay(line: LineData, dateIso: string, from = 330, to = 1530, step = 10): [number, number][] {
  const starts = Object.values(line.directions).flatMap((d) => tripStartsOn(line, dateIso, d.directionId).map((s) => [s, s + d.durationS]));
  const out: [number, number][] = [];
  for (let m = from; m <= to; m += step) out.push([m, starts.filter(([a, b]) => a <= m * 60 && b >= m * 60).length]);
  return out;
}

/** "in 4 min" style wait from now until a departure; "leaving" in the last minute. */
export function waitLabel(fromMs: number, untilMs: number): string {
  const min = Math.floor((untilMs - fromMs) / 60000);
  if (min < 1) return 'leaving';
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min';
}

/** "Thu 17 Dec" for an ISO date. */
export function shortDate(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekdayIndex(dateIso)];
  return day + ' ' + d + ' ' + MONTHS[m - 1] + (y === new Date().getFullYear() ? '' : ' ' + y);
}

/** "31 Dec 2026" for an ISO date. */
export function fullDate(dateIso: string): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  return d + ' ' + MONTHS[m - 1] + ' ' + y;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
