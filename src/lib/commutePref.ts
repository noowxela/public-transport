// Remembered commute: ?from=KG15&to=KG14 wins, then the last choice on this device, then the line's default.
import type { LineData } from './types';

export interface CommutePair { from: string; to: string }
const KEY = 'pt.commute.';

export function resolveCommute(line: LineData, query: URLSearchParams, saved: string | null): CommutePair {
  const ids = new Set(line.stations.map((s) => s.id));
  const valid = (p: Partial<CommutePair> | null): p is CommutePair => !!p && ids.has(p.from ?? '') && ids.has(p.to ?? '') && p.from !== p.to;
  const fromUrl = { from: query.get('from')?.toUpperCase(), to: query.get('to')?.toUpperCase() };
  if (valid(fromUrl)) return fromUrl;
  try { const p = JSON.parse(saved ?? 'null'); if (valid(p)) return { from: p.from, to: p.to }; } catch { /* ignore bad storage */ }
  return { from: line.commute.from, to: line.commute.to };
}
export function loadCommute(lineId: string): string | null { try { return localStorage.getItem(KEY + lineId); } catch { return null; } }
export function saveCommute(lineId: string, p: CommutePair) { try { localStorage.setItem(KEY + lineId, JSON.stringify(p)); } catch { /* private mode */ } }

/** Change one end; picking the station that is already the other end swaps the two. */
export function changeCommute(p: CommutePair, patch: Partial<CommutePair>): CommutePair {
  const next = { ...p, ...patch };
  return next.from === next.to ? { from: p.to, to: p.from } : next;
}
