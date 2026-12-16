import { useMemo } from 'react';
import type { LineData } from '../lib/types';
import { formatMyt, serviceDate, serviceDayStart, shortDate, trainsThroughDay } from '../lib/schedule';
import { PauseIcon, PlayIcon } from './icons';

const SPEEDS = [1, 10, 60, 300];
const FROM = 330; // 05:30
const TO = 1530; // 01:30 the next morning
const W = 268;
const H = 46;

/** Clock, date, playback and the day curve: how many trains run through the day, dragged to change the time. */
export function TimeBox({ line, clockMs, playing, speed, compact, disabled, onPlay, onSpeed, onTime, onNow }: {
  line: LineData; clockMs: number; playing: boolean; speed: number; compact: boolean; disabled: boolean;
  onPlay: () => void; onSpeed: (s: number) => void; onTime: (ms: number) => void; onNow: () => void;
}) {
  const day = serviceDate(clockMs);
  const start = serviceDayStart(day);
  const minute = Math.min(TO, Math.max(FROM, Math.round((clockMs - start) / 60000)));
  const curve = useMemo(() => {
    const points = trainsThroughDay(line, day, FROM, TO);
    const top = Math.max(20, ...points.map((p) => p[1]));
    const y = (n: number) => H - 2 - ((H - 8) * n) / top;
    const path = 'M' + points.map(([m, n]) => x(m).toFixed(1) + ' ' + y(n).toFixed(1)).join('L');
    return { path, at: (m: number) => y(points.reduce((a, b) => (b[0] <= m ? b : a))[1]) };
  }, [line, day]);
  const live = Math.abs(clockMs - Date.now()) < 2 * 60000;
  return (
    <section className="timebox" aria-label="Time" data-block>
      <div className="now">
        <strong>{formatMyt(clockMs)}</strong>
        <div>
          <label className="date">{shortDate(day)}
            <input type="date" value={day} disabled={disabled} aria-label="Date" onClick={(e) => e.currentTarget.showPicker?.()}
              onChange={(e) => { if (e.target.value) onTime(serviceDayStart(e.target.value) + (clockMs - start)); }} />
          </label>
          {!live && <button className="text" onClick={onNow} disabled={disabled}>Go to now</button>}
        </div>
      </div>
      {!compact && (
        <div className="day">
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <path className="fill" d={curve.path + `V${H}H0Z`} /><path className="edge" d={curve.path} />
            <path className="mark" d={`M${x(minute).toFixed(1)} 0V${H}`} /><circle cx={x(minute)} cy={curve.at(minute)} r="6" />
          </svg>
          <input type="range" min={FROM} max={TO} step={1} value={minute} disabled={disabled} aria-label="Time of day" aria-valuetext={formatMyt(clockMs)}
            onChange={(e) => onTime(start + Number(e.target.value) * 60000)} />
          <div className="hours" aria-hidden="true">{[6, 12, 18, 24].map((h) => <span key={h} style={{ left: (x(h * 60) / W) * 100 + '%' }}>{h}</span>)}</div>
        </div>
      )}
      <div className="playback" role="group" aria-label="Playback speed">
        <button onClick={onPlay} disabled={disabled} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <PauseIcon /> : <PlayIcon />}</button>
        {SPEEDS.map((s) => <button key={s} aria-pressed={s === speed} onClick={() => onSpeed(s)} disabled={disabled}>{s}×</button>)}
      </div>
    </section>
  );
}
const x = (minute: number) => (W * (minute - FROM)) / (TO - FROM);
