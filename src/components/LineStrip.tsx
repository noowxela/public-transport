import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { LineData } from '../lib/types';
import type { CommutePair } from '../lib/commutePref';
import { buildSection, onDirection0, partPath, stationDistances } from '../lib/section';
import { progressAt, type Trip } from '../lib/schedule';
import { sideways, useSize } from './useSize';

const f = (v: number) => v.toFixed(1);

/**
 * The whole line from the side: real heights, the tunnel under the city, the chosen ride and where every train is now.
 * Each station is a button. On narrow screens the strip scrolls and opens on the ride.
 */
export function LineStrip({ line, pair, clockMs, trips, selected, onStation }: {
  line: LineData; pair: CommutePair; clockMs: number; trips: Trip[]; selected: string | null; onStation: (id: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(scroller);
  const phone = w > 0 && w < 600;
  const width = Math.max(w, phone ? 1230 : 880);
  const height = Math.max(120, h);
  // names need a fixed height; what is left goes to the viaduct and the tunnel
  const namesY = Math.min(108, height - 62);
  const street = namesY + Math.round((height - namesY) * 0.31);
  const scale = (height - street) / 76;
  const section = useMemo(() => buildSection(line, {
    ids: line.stations.map((s) => s.id), width, height, street, x0: 30, x1: width - 78, trueShare: phone ? 0.3 : 0.45, up: 1.4 * scale, down: 1.3 * scale, pier: 15,
  }), [line, width, height, street, scale, phone]);
  const ride = useMemo(() => {
    const at = new Map(stationDistances(line).map((s) => [s.id, s.d]));
    return partPath(line, section, at.get(pair.from)!, at.get(pair.to)!);
  }, [line, section, pair]);

  // open on the ride, and follow it when it changes
  const opened = useRef(false);
  useEffect(() => {
    const el = scroller.current; if (!el || width <= el.clientWidth) return;
    const xs = section.stations.filter((s) => s.id === pair.from || s.id === pair.to).map((s) => s.x);
    const left = (xs[0] + xs[xs.length - 1]) / 2 - el.clientWidth / 2;
    el.scrollTo({ left, behavior: opened.current ? 'smooth' : 'instant' });
    opened.current = true;
  }, [section, pair, width]);

  const [cursor, setCursor] = useState(0);
  const onKey = (e: KeyboardEvent<SVGGElement>, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? section.stations.length - 1 : -1;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onStation(section.stations[i].id); return; }
    const next = e.currentTarget.parentElement?.children[to] as SVGGElement | undefined;
    if (to < 0 || !next) return;
    e.preventDefault(); setCursor(to); next.focus();
  };
  const deepest = Math.round(Math.max(...line.stations.map((s) => -s.height)));
  const tunnel = section.stations.filter((s) => s.under);
  const stations = useMemo(() => section.stations.map((s, i) => {
    const end = s.id === pair.from || s.id === pair.to;
    const left = i ? (section.stations[i - 1].x + s.x) / 2 : s.x - 16; const right = i < section.stations.length - 1 ? (section.stations[i + 1].x + s.x) / 2 : s.x + 16;
    return (
      <g key={s.id} role="button" tabIndex={i === cursor ? 0 : -1} aria-label={s.name + ', ' + s.id} className={'stop' + (end ? ' end' : '') + (s.id === selected ? ' selected' : '')}
        onClick={() => { setCursor(i); onStation(s.id); }} onKeyDown={(e) => onKey(e, i)}>
        <rect x={f(left)} y={namesY - 8} width={f(right - left)} height={height - namesY + 8} />
        <path d={`M${f(s.x)} ${f(s.y - (end ? 9 : 7))}V${namesY + 3}`} />
        <circle cx={f(s.x)} cy={f(s.y)} r={end ? 7.5 : 4.6} />
        {/* long names of the ride's own stations shrink to the height there is */}
        <text x={f(s.x + 3)} y={namesY} transform={`rotate(-45 ${f(s.x + 3)} ${namesY})`} style={end ? { fontSize: Math.min(phone ? 16.5 : 15.5, (namesY - 4) / (s.name.length * 0.325)) } : undefined}>{s.name}</text>
      </g>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [section, pair, selected, cursor, height, namesY, phone, onStation]);

  return (
    <div className="strip">
      <div className="scroller" ref={scroller} onWheel={sideways}>
        {w > 0 && (
          <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`The line from the side, from Kwasa Damansara to Kajang. ${tunnel.length} stations in the city centre are in tunnel, the rest are on a viaduct.`}>
            <rect className="ground" y={street} width={width} height={height - street} />
            {section.tubes.map((d) => <path key={d} className="tube" d={d} />)}
            <path className="street" d={`M0 ${street}H${width}`} />
            <path className="piers" d={section.piers} />
            <path className="halo" d={ride} />
            <path className="track" d={section.track} />
            <g className="trains" aria-hidden="true">
              {trips.map((t) => {
                const dir = line.directions[t.directionId];
                const d = onDirection0(line, t.directionId, progressAt(dir, (clockMs - t.startMs) / 1000).d);
                const s = t.directionId === '0' ? 1 : -1;
                const x = section.x(d); const y = section.y(d) + 9.5 * s;
                return <path key={t.id} d={`M${f(x - 4.5 * s)} ${f(y - 4)}L${f(x + 5 * s)} ${f(y)}L${f(x - 4.5 * s)} ${f(y + 4)}Z`} />;
              })}
            </g>
            {!phone && <text className="note" x="8" y={street + 17}>Street level</text>}
            <text className="note" x={f((tunnel[0].x + tunnel[tunnel.length - 1].x) / 2)} y={height - 7} textAnchor="middle">Tunnel, down to {deepest} m</text>
            <g>{stations}</g>
          </svg>
        )}
      </div>
      <p className="note">{trips.length ? trips.length + (trips.length === 1 ? ' train now. ' : ' trains now. ') : 'No trains now. '}Timetable times, not live.</p>
    </div>
  );
}
