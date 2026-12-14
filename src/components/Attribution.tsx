import { useState } from 'react';
import type { LineData } from '../lib/types';

export function Attribution({ line, hasIon }: { line: LineData | null; hasIon: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={'panel attribution' + (open ? ' open' : '')}>
      <button className="link" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Data & credits'}</button>
      {open && (
        <div className="attr-body">
          <p><strong>Timetable & alignment:</strong> GTFS Static, Prasarana Malaysia Berhad via <a href="https://data.gov.my/data-catalogue/gtfs_static_prasarana" target="_blank" rel="noreferrer">data.gov.my</a>, licensed <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>{line ? ' (feed valid until ' + line.service.feedEnd + ')' : ''}. Modified: frequencies expanded into trips, timings smoothed.</p>
          <p><strong>Track levels (tunnel/viaduct):</strong> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, <a href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noreferrer">ODbL</a>, relations 5690837 / 8000325.</p>
          <p><strong>Map:</strong> {hasIon ? 'Cesium World Terrain, Cesium OSM Buildings (© OpenStreetMap contributors) and imagery via Cesium ion.' : 'OpenStreetMap standard tiles, © OpenStreetMap contributors.'}</p>
          <p><strong>Rendering:</strong> <a href="https://cesium.com/platform/cesiumjs/" target="_blank" rel="noreferrer">CesiumJS</a> (Apache 2.0).</p>
          <p className="muted">Depths and heights are approximations from OSM layer tags. Train positions are simulated from the timetable, not live. Not affiliated with Prasarana or Rapid KL.</p>
        </div>
      )}
    </div>
  );
}
