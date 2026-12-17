import { useEffect, useMemo, useRef } from 'react';
import type { LineData } from '../lib/types';
import { buildSection, heightAt, onDirection0, partPath, travel, type SectionStation } from '../lib/section';
import { formatMyt, progressAt, type CommuteTrip } from '../lib/schedule';
import { sideways, useSize } from './useSize';

const f = (v: number) => v.toFixed(1);

/** Do the names of neighbouring stations fit side by side? Names over the viaduct and over the tunnel sit in two rows. */
export function namesFit(stations: Pick<SectionStation, 'x' | 'name' | 'under'>[], charPx: number, width: number): boolean {
  const half = (s: Pick<SectionStation, 'name'>) => (s.name.length * charPx) / 2;
  return stations.every((s, i) => {
    const next = stations[i + 1];
    return s.name.length * charPx < width && (!next || next.under !== s.under || next.x - s.x > half(s) + half(next) + 12);
  });
}

/** One ride from the side, zoomed in: its stations with times, the part already travelled, and the train. */
export function RideStrip({ line, ride, clockMs }: { line: LineData; ride: CommuteTrip; clockMs: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(scroller);
  const phone = w > 0 && w < 600;
  const dir = line.directions[ride.trip.directionId];
  const ahead = ride.trip.directionId === '0' ? 1 : -1; // the strip runs from Kwasa Damansara (left) to Kajang (right)
  const stops = useMemo(() => { const s = dir.stops.slice(ride.fromStop, ride.toStop + 1); return ahead === 1 ? s : [...s].reverse(); }, [dir, ride, ahead]);
  const height = Math.max(120, h);
  const width = Math.max(w, stops.length * (phone ? 44 : 30));
  const { section, flat, street, namesY } = useMemo(() => {
    const ids = stops.map((s) => s.stopId);
    const opts = { ids, width, height, x0: phone ? 42 : 70, x1: width - (phone ? 42 : 72), trueShare: 0.7, bleed: true };
    const top = Math.round(height * (phone ? 0.43 : 0.477));
    const wide = buildSection(line, { ...opts, street: top, up: height * 0.0105, down: height * (phone ? 0.0107 : 0.011), pier: phone ? 24 : 30 });
    if (namesFit(wide.stations, phone ? 8.2 : 8.8, width)) return { section: wide, flat: true, street: top, namesY: 0 };
    // too many stations for that: slanted names, like the strip of the whole line
    const names = Math.min(122, height - 62); const low = names + Math.round((height - names) * 0.31); const k = (height - low) / 66;
    return { section: buildSection(line, { ...opts, street: low, x1: width - 84, up: 1.3 * k, down: 1.3 * k, pier: 18 }), flat: false, street: low, namesY: names };
  }, [line, stops, width, height, phone]);

  const p = progressAt(dir, (Math.min(clockMs, ride.arriveMs) - ride.trip.startMs) / 1000);
  const d = onDirection0(line, ride.trip.directionId, p.d);
  const start = onDirection0(line, ride.trip.directionId, dir.stops[ride.fromStop].d);
  const car = flat ? (phone ? 15 : 24) : 9;
  const x = section.x(d);
  // each car sits on its own piece of track, so the set bends over the ramps
  const joints = [-2, -1, 0, 1, 2].map((k) => (k ? travel(section, d, k * car) : d));
  const cars = [0, 1, 2, 3].map((k) => {
    const [xa, ya, xb, yb] = [section.x(joints[k]), section.y(joints[k]), section.x(joints[k + 1]), section.y(joints[k + 1])];
    return { x: (xa + xb) / 2, y: (ya + yb) / 2, angle: (Math.atan2(yb - ya, Math.max(0.1, xb - xa)) * 180) / Math.PI };
  });
  const tall = flat ? 13 : 7; const lift = flat ? 5 : 3;

  // keep the train in view when the strip is wider than the screen
  useEffect(() => {
    const el = scroller.current;
    if (el && width > el.clientWidth) el.scrollTo({ left: x - el.clientWidth / 2 });
  }, [x, width]);

  const done = partPath(line, section, start, d);
  const deep = flat && !phone ? widestTunnel(section.stations) : null;
  return (
    <div className="strip ride">
      <div className="scroller" ref={scroller} onWheel={sideways}>
        {w > 0 && (
          <svg className={flat ? 'flat' : 'slanted'} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={'Side view of this ride from ' + nameOf(line, dir.stops[ride.fromStop].stopId) + ' to ' + nameOf(line, dir.stops[ride.toStop].stopId)}>
            <rect className="ground" y={street} width={width} height={height - street} />
            {section.tubes.map((t) => <path key={t} className="tube" d={t} />)}
            <path className="street" d={`M0 ${street}H${width}`} />
            <path className="piers" d={section.piers} />
            <path className="track" d={section.track} />
            <path className="done" d={done} />
            {section.stations.map((s) => {
              const stop = dir.stops.findIndex((q) => q.stopId === s.id);
              const time = formatMyt(ride.trip.startMs + (stop === ride.fromStop ? dir.stops[stop].dep : dir.stops[stop].arr) * 1000);
              if (!flat) {
                return (
                  <g key={s.id} className="stop">
                    <path d={`M${f(s.x)} ${f(s.y - 8)}V${namesY + 3}`} /><circle cx={f(s.x)} cy={f(s.y)} r="5.5" />
                    <text x={f(s.x + 3)} y={namesY} transform={`rotate(-45 ${f(s.x + 3)} ${namesY})`}>{s.name}<tspan dx="6">{time}</tspan></text>
                  </g>
                );
              }
              const below = s.under && phone;
              const y = below ? s.y + 32 : s.under ? street - 34 : s.y - 44;
              // names at the edges lean inwards instead of running off the strip
              const reach = (s.name.length * (phone ? 8.2 : 8.8)) / 2;
              const tx = Math.min(width - reach - 6, Math.max(reach + 6, s.x));
              return (
                <g key={s.id} className="stop">
                  {s.under && !below && <path d={`M${f(s.x)} ${f(street - 10)}V${f(s.y - 12)}`} />}
                  <circle cx={f(s.x)} cy={f(s.y)} r={phone ? 9 : 10} />
                  <text x={f(tx)} y={f(y)} textAnchor="middle">{s.name}</text><text className="time" x={f(tx)} y={f(y + 19)} textAnchor="middle">{time}</text>
                </g>
              );
            })}
            {deep !== null && <text className="note" x={f(section.x(deep))} y={f(section.y(deep) + 38)} textAnchor="middle">{Math.round(-heightAt(line.directions['0'], deep))} m below the street</text>}
            <g className="train">
              {cars.map((c, k) => {
                const [l, r] = [-car / 2 + 1, car / 2 - 1]; const nose = car * 0.28; const t = -lift - tall; const b = -lift; const m = t + tall * 0.6;
                const shape = k === 3 && ahead === 1 ? `M${f(l)} ${t}H${f(r - nose)}L${f(r)} ${f(m)}V${b}H${f(l)}Z`
                  : k === 0 && ahead === -1 ? `M${f(r)} ${t}H${f(l + nose)}L${f(l)} ${f(m)}V${b}H${f(r)}Z`
                    : `M${f(l)} ${t}H${f(r)}V${b}H${f(l)}Z`;
                return <path key={k} d={shape} style={{ transform: `translate(${f(c.x)}px, ${f(c.y)}px) rotate(${f(c.angle)}deg)` }} />;
              })}
            </g>
          </svg>
        )}
      </div>
    </div>
  );
}

const nameOf = (line: LineData, id: string) => line.stations.find((s) => s.id === id)?.name ?? id;

/** Middle of the longest stretch between two tunnel stations (distance along the line), where the depth note fits. */
function widestTunnel(stations: SectionStation[]): number | null {
  let best: number | null = null; let gap = 170;
  for (let i = 1; i < stations.length; i++) {
    const a = stations[i - 1]; const b = stations[i];
    if (a.under && b.under && b.x - a.x > gap) { gap = b.x - a.x; best = (a.d + b.d) / 2; }
  }
  return best;
}
