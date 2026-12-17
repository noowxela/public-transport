import { useMemo, useState } from 'react';
import type { LineData, Station } from '../lib/types';
import type { CommutePair } from '../lib/commutePref';
import type { CommuteStatus } from '../cesium/commute';
import { formatMyt, kindAt, mytDate, nextCommuteTrips, nextDepartures, progressAt, shortDate, waitLabel, type CommuteTrip, type Trip } from '../lib/schedule';
import { CloseIcon, SwapIcon } from './icons';

/** "14 m above the street", from a rail height. */
export function levelText(h: number): string {
  return Math.abs(h) < 2 ? 'at street level' : Math.round(Math.abs(h)) + ' m ' + (h < 0 ? 'below' : 'above') + ' the street';
}
/** "in 40 s", "in 3 min": time left until a moment on the map clock. */
export function untilText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? 'in ' + s + ' s' : 'in ' + waitLabel(0, ms);
}

/** Station name that opens the device's own list. */
function StationSelect({ line, label, value, onChange }: { line: LineData; label: string; value: string; onChange: (id: string) => void }) {
  return (
    <label className="pick"><span>{line.stations.find((s) => s.id === value)?.name}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {line.stations.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.id})</option>)}
      </select>
    </label>
  );
}

/** Choose two stations, see the next trains at the map's time, ride one. */
export function RideChooser({ line, pair, clockMs, disabled, onChange, onRide }: {
  line: LineData; pair: CommutePair; clockMs: number; disabled: boolean; onChange: (patch: Partial<CommutePair>) => void; onRide: (fromMs: number) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const minute = Math.floor(clockMs / 60000) * 60000;
  // the list needs a refresh once a minute; trains that left within this minute are dropped here
  const list = useMemo(() => nextCommuteTrips(line, pair.from, pair.to, minute, 4), [line, pair, minute]);
  const trips = list.filter((t) => t.departMs >= clockMs).slice(0, 3);
  const choice = trips.find((t) => t.trip.id === picked) ?? trips[0];
  const names = [pair.from, pair.to].map((id) => line.stations.find((s) => s.id === id)?.name ?? '');
  return (
    <section className="panel" aria-label="Your ride">
      <div className={'pair' + (names.join('').length > 21 ? ' long' : '')}>
        <StationSelect line={line} label="From" value={pair.from} onChange={(from) => onChange({ from })} />
        <button className="icon swap" aria-label="Swap start and destination" onClick={() => onChange({ from: pair.to, to: pair.from })}><SwapIcon /></button>
        <StationSelect line={line} label="To" value={pair.to} onChange={(to) => onChange({ to })} />
      </div>
      {choice ? (
        <div className="trips" role="radiogroup" aria-label="Next trains" onKeyDown={(e) => {
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
          const to = trips.indexOf(choice) + step;
          if (!step || !trips[to]) return;
          e.preventDefault(); setPicked(trips[to].trip.id); (e.currentTarget.children[to] as HTMLElement).focus();
        }}>
          {trips.map((t) => (
            <button key={t.trip.id} role="radio" aria-checked={t === choice} tabIndex={t === choice ? 0 : -1} onClick={() => setPicked(t.trip.id)}>
              <span>{formatMyt(t.departMs)}</span><span aria-hidden="true">→</span><span>{formatMyt(t.arriveMs)}</span>
              <span>{t.departMs - clockMs > 12 * 3600000 ? shortDate(mytDate(t.departMs)) : waitLabel(clockMs, t.departMs)}</span>
            </button>
          ))}
        </div>
      ) : <p className="trips none">No trains for this ride in the next three days.</p>}
      <button className="go" disabled={disabled || !choice} onClick={() => choice && onRide(choice.departMs)}>{choice ? 'Ride the ' + formatMyt(choice.departMs) : 'Ride'}</button>
    </section>
  );
}

/** Where the train of the current ride is, and what comes next. */
export function RideStatus({ line, ride, status, clockMs, onEnd, onNext }: {
  line: LineData; ride: CommuteTrip; status: CommuteStatus; clockMs: number; onEnd: () => void; onNext: (fromMs: number) => void;
}) {
  const dir = line.directions[ride.trip.directionId];
  const t = (clockMs - ride.trip.startMs) / 1000;
  const p = progressAt(dir, t);
  const name = (k: number) => line.stations.find((s) => s.id === dir.stops[k].stopId)?.name ?? '';
  const clock = (s: number) => formatMyt(ride.trip.startMs + s * 1000);
  const arrived = status.state === 'arrived' || clockMs >= ride.arriveMs;
  const waiting = !arrived && p.atStop >= ride.fromStop && p.atStop < ride.toStop;
  const next = Math.min(p.nextStop, ride.toStop);
  const minute = Math.floor(clockMs / 60000) * 60000;
  const { from, to } = { from: dir.stops[ride.fromStop].stopId, to: dir.stops[ride.toStop].stopId };
  const following = useMemo(() => nextCommuteTrips(line, from, to, minute, 3), [line, from, to, minute]).find((q) => q.departMs >= clockMs && q.trip.id !== ride.trip.id);
  const view = arrived
    ? { label: 'You are at', name: name(ride.toStop), big: 'Arrived', when: 'Arrived ' + formatMyt(ride.arriveMs) + ' after ' + Math.round((ride.arriveMs - ride.departMs) / 60000) + ' min', how: '' }
    : waiting
      ? { label: 'Stopped at', name: name(p.atStop), big: untilText((dir.stops[p.atStop].dep - t) * 1000), when: 'Leaves ' + clock(dir.stops[p.atStop].dep) + ', ' + untilText((dir.stops[p.atStop].dep - t) * 1000), how: levelText(p.height) }
      : { label: 'Next stop', name: name(next), big: untilText((dir.stops[next].arr - t) * 1000), when: clock(dir.stops[next].arr) + ', ' + untilText((dir.stops[next].arr - t) * 1000), how: Math.round(p.speedKmh) + ' km/h, ' + levelText(p.height) };
  return (
    <section className="panel status" aria-label="Your ride">
      <div className="head">
        <div role="status"><p>{view.label}</p><h2 className={view.name.length > 17 ? 'small' : undefined}>{view.name}</h2></div>
        <p className="big" aria-hidden="true">{view.big.replace(/^in /, '')}</p>
        <p className="when">{view.when}</p>
        <p className="how">{view.how}</p>
      </div>
      <div className="row">
        <button className="solid" onClick={onEnd}>{arrived ? 'Done' : 'End ride'}</button>
        {following && <button className="outline" onClick={() => onNext(following.departMs)}>Ride the {formatMyt(following.departMs)}</button>}
      </div>
    </section>
  );
}

export function StationCard({ line, station, clockMs, disabled, onClose, onUse, onFly }: {
  line: LineData; station: Station; clockMs: number; disabled: boolean; onClose: () => void; onUse: (patch: Partial<CommutePair>) => void; onFly: () => void;
}) {
  const minute = Math.floor(clockMs / 60000) * 60000;
  const list = useMemo(() => nextDepartures(line, station.id, minute, 4), [line, station.id, minute]);
  const rows = Object.values(line.directions).map((d) => ({ d, to: line.stations.find((s) => s.id === d.stops[d.stops.length - 1].stopId)?.name, times: list.filter((x) => x.directionId === d.directionId && x.ms >= clockMs).slice(0, 3) })).filter((r) => r.times.length);
  return (
    <section className="panel card" aria-label={station.name}>
      <header><h2 className={station.name.length > 18 ? 'small' : undefined}>{station.name}</h2><button className="icon" aria-label="Close" onClick={onClose}><CloseIcon /></button></header>
      <p>{station.id}, about {levelText(station.height)}{station.gtfs.accessible ? ', step-free' : ''}</p>
      {rows.length ? (
        <table><tbody>{rows.map(({ d, to, times }) => <tr key={d.directionId}><th scope="row">To {to}</th>{times.map((t) => <td key={t.ms}>{formatMyt(t.ms)}</td>)}</tr>)}</tbody></table>
      ) : <p>No more trains today.</p>}
      <div className="row">
        <button className="outline" onClick={() => onUse({ from: station.id })}>Start here</button>
        <button className="outline" onClick={() => onUse({ to: station.id })}>Go here</button>
        <button className="outline" disabled={disabled} onClick={onFly}>Show it</button>
      </div>
    </section>
  );
}

export function TrainCard({ line, trip, clockMs, following, onClose, onFollow }: {
  line: LineData; trip: Trip; clockMs: number; following: boolean; onClose: () => void; onFollow: () => void;
}) {
  const dir = line.directions[trip.directionId];
  const t = (clockMs - trip.startMs) / 1000;
  const p = progressAt(dir, t);
  const name = (k: number) => line.stations.find((s) => s.id === dir.stops[k]?.stopId)?.name ?? '';
  const under = kindAt(dir, p.index) === 'tunnel' || kindAt(dir, p.index) === 'cutting';
  return (
    <section className="panel card" aria-label="Train">
      <header><h2 className="small">Train to {name(dir.stops.length - 1)}</h2><button className="icon" aria-label="Close" onClick={onClose}><CloseIcon /></button></header>
      <p>Left {name(0)} at {formatMyt(trip.startMs)}</p>
      <p>{p.atStop >= 0 ? 'Stopped at ' + name(p.atStop) : 'Next stop ' + name(p.nextStop) + ', ' + formatMyt(trip.startMs + dir.stops[p.nextStop].arr * 1000)}</p>
      <p>{p.atStop >= 0 ? '' : Math.round(p.speedKmh) + ' km/h, '}{under ? 'in tunnel' : 'on the viaduct'}, {(p.d / 1000).toFixed(0)} of {(dir.lengthM / 1000).toFixed(0)} km</p>
      <div className="row"><button className={following ? 'outline' : 'solid'} onClick={onFollow}>{following ? 'Stop following' : 'Follow this train'}</button></div>
    </section>
  );
}
