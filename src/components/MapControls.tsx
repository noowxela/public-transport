import { useEffect, useRef, useState } from 'react';
import type { Quality, QualityChoice } from '../cesium/environment';
import { OptionsIcon } from './icons';

export type ViewName = 'ride' | 'line' | 'tunnels' | 'featured';
const VIEWS: [ViewName, string][] = [['ride', 'Your ride'], ['line', 'Whole line'], ['tunnels', 'Tunnels']];
const GRAPHICS: [QualityChoice, string][] = [['auto', 'Auto'], ['low', 'Low'], ['balanced', 'Medium'], ['high', 'High']];
const NAMES: Record<Quality, string> = { low: 'low', balanced: 'medium', high: 'high' };

/** `featured` names the line's featured station, which then gets a button of its own. */
export function ViewButtons({ view, disabled, onView, featured }: { view: ViewName | null; disabled: boolean; onView: (v: ViewName) => void; featured?: string }) {
  const views: [ViewName, string][] = featured ? [...VIEWS, ['featured', featured]] : VIEWS;
  return (
    <div className="segments" role="group" aria-label="Go to">
      {views.map(([v, label]) => <button key={v} aria-pressed={view === v} disabled={disabled} onClick={() => onView(v)}>{label}</button>)}
    </div>
  );
}

export function MapOptions({ quality, effective, measuring, seeThrough, view, disabled, onQuality, onSeeThrough, onView, featured }: {
  quality: QualityChoice; effective: Quality | null; measuring: boolean; seeThrough: boolean; view: ViewName | null; disabled: boolean; featured?: string;
  onQuality: (q: QualityChoice) => void; onSeeThrough: (on: boolean) => void; onView: (v: ViewName) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="options" ref={root}>
      <button className="box" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="map-options" aria-label="Map options"><OptionsIcon /><span>Map options</span></button>
      {open && (
        <div className="popover" id="map-options" data-block>
          <div className="phone-only"><h2>Go to</h2><ViewButtons view={view} disabled={disabled} featured={featured} onView={(v) => { onView(v); setOpen(false); }} /></div>
          <h2 id="graphics-label">Graphics</h2>
          <div className="segments" role="group" aria-labelledby="graphics-label">
            {GRAPHICS.map(([q, label]) => <button key={q} aria-pressed={quality === q} disabled={disabled} onClick={() => onQuality(q)}>{label}</button>)}
          </div>
          {quality === 'auto' && effective && <p>{measuring ? 'Measuring how fast this device draws the map.' : 'Using ' + NAMES[effective] + ' on this device.'}</p>}
          {quality !== 'auto' && <p>{quality === 'low' ? 'Smoothest on slow devices.' : quality === 'high' ? 'Shadows and the fullest skyline. Uses the most power.' : 'Full skyline without shadows.'}</p>}
          <label className="check"><input type="checkbox" checked={seeThrough} disabled={disabled} onChange={(e) => onSeeThrough(e.target.checked)} /><span>See through the ground</span></label>
          <h2>Moving the map</h2>
          <p>Drag to move, scroll or pinch to zoom. Right-drag or Ctrl-drag to tilt and turn; on a phone, drag with two fingers.</p>
        </div>
      )}
    </div>
  );
}
