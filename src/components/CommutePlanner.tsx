import { useMemo } from 'react';
import type { LineData } from '../lib/types';
import type { CommutePair } from '../lib/commutePref';
import { formatMyt, mytDate, nextCommuteTrips } from '../lib/schedule';

/** Pick two stations, see the next trains at the map clock's time, and ride one. */
export function CommutePlanner({ line, pair, clockMs, onChange, onRide, onNow }: {
  line: LineData; pair: CommutePair; clockMs: number; onChange: (patch: Partial<CommutePair>) => void; onRide: (fromMs: number) => void; onNow: () => void;
}) {
  const minute = Math.floor(clockMs / 60000) * 60000;
  // a train that left earlier within this minute is filtered below; the list itself only needs a per-minute refresh
  const list = useMemo(() => nextCommuteTrips(line, pair.from, pair.to, minute, 4), [line, pair, minute]);
  const trips = list.filter((t) => t.departMs >= clockMs).slice(0, 3);
  const drift = Math.abs(clockMs - Date.now()) > 2 * 60000;
  const options = line.stations.map((s) => <option key={s.id} value={s.id}>{s.id} · {s.name}</option>);
  const next = trips[0];
  return (
    <section className="planner" aria-label="Plan a ride">
      <div className="stops">
        <label><span>From</span><select value={pair.from} onChange={(e) => onChange({ from: e.target.value })}>{options}</select></label>
        <label><span>To</span><select value={pair.to} onChange={(e) => onChange({ to: e.target.value })}>{options}</select></label>
        <button className="swap" aria-label="Swap start and destination" title="Swap" onClick={() => onChange({ from: pair.to, to: pair.from })}>⇅</button>
      </div>
      {trips.length > 0 ? (
        <ul className="trips">
          {trips.map((t) => {
            const mins = Math.floor((t.departMs - clockMs) / 60000);
            const otherDay = mytDate(t.departMs) !== mytDate(clockMs);
            return (
              <li key={t.trip.id}>
                <button onClick={() => onRide(t.departMs)} title="Ride this train">
                  <b>{formatMyt(t.departMs)} → {formatMyt(t.arriveMs)}</b>
                  <span>{otherDay ? mytDate(t.departMs) : mins < 1 ? 'leaving' : mins < 60 ? 'in ' + mins + ' min' : 'in ' + Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="muted small">No trains found for this ride in the next three days.</p>}
      <p className="muted small">
        {next ? Math.round((next.arriveMs - next.departMs) / 60000) + ' min ride · timetable, not live' : ''}
        {drift && <> · times follow the map clock. <button className="link" onClick={onNow}>Use now</button></>}
      </p>
      <button className="primary" disabled={!next} onClick={() => next && onRide(next.departMs)}>▶ Ride the next train</button>
    </section>
  );
}
