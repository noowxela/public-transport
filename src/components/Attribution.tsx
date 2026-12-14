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
          <p><strong>Train model:</strong> low-poly 4-car EMU in the style of the Kajang Line's Siemens Inspiro sets, generated procedurally by <code>scripts/build-train-model.mjs</code> (three.js); released under <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noreferrer">CC0 1.0</a>. Not an official Siemens or MRT Corp design.</p>
          <p><strong>Viaduct, track & buildings look:</strong> concrete texture (<code>scripts/build-textures.mjs</code>), viaduct/rail/sleeper/third-rail geometry (<code>src/cesium/viaduct.ts</code>) and the procedural facade shader (<code>src/cesium/city.ts</code>) are generated in code for this project and released under <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noreferrer">CC0 1.0</a>. Facade windows and colours are illustrative, derived from OSM building type and estimated height, not the real buildings.</p>
          <p><strong>Rendering:</strong> <a href="https://cesium.com/platform/cesiumjs/" target="_blank" rel="noreferrer">CesiumJS</a> (Apache 2.0).</p>
          <p className="muted">Depths and heights are approximations from OSM layer tags. Train positions are simulated from the timetable, not live. Not affiliated with Prasarana or Rapid KL.</p>
        </div>
      )}
    </div>
  );
}
