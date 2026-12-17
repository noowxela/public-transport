import { useState, type Ref } from 'react';
import type { LineData } from '../lib/types';
import { fullDate } from '../lib/schedule';
import { CloseIcon } from './icons';

const Out = ({ href, children }: { href: string; children: string }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

/** Cesium's own credits (logo and "Data attribution") plus the sources and licences of everything else. */
export function Credits({ line, hasIon, cesium }: { line: LineData | null; hasIon: boolean; cesium: Ref<HTMLDivElement> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="credits" data-block>
        <div ref={cesium} className="cesium-credits" />
        <button className="text" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Data and credits"><span className="wide-only">Data and credits</span><span className="phone-only">Credits</span></button>
      </div>
      {open && (
        <section className="sources" aria-label="Data and credits" data-block onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
          <header><h2>Data and credits</h2><button className="icon" aria-label="Close" autoFocus onClick={() => setOpen(false)}><CloseIcon /></button></header>
          <p>Train positions come from the timetable, not from live data. Depths and heights are approximate. This site is not connected to Prasarana, MRT Corp or Rapid KL.</p>
          <dl>
            <dt>Timetable and route</dt>
            <dd>GTFS Static, Prasarana Malaysia Berhad via <Out href="https://data.gov.my/data-catalogue/gtfs_static_prasarana">data.gov.my</Out>, <Out href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</Out>{line ? ', valid until ' + fullDate(line.service.feedEnd) : ''}. Changed: frequencies expanded into trips, timings smoothed.</dd>
            <dt>Tunnel and viaduct sections</dt>
            <dd>© <Out href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</Out>, <Out href="https://opendatacommons.org/licenses/odbl/">ODbL</Out>, relations 5690837 and 8000325.</dd>
            <dt>Map</dt>
            <dd>{hasIon ? 'Cesium World Terrain, Cesium OSM Buildings (© OpenStreetMap contributors) and satellite imagery via Cesium ion.' : 'OpenStreetMap standard tiles, © OpenStreetMap contributors.'} Drawn with <Out href="https://cesium.com/platform/cesiumjs/">CesiumJS</Out> (Apache 2.0).</dd>
            <dt>Train, viaduct and building fronts</dt>
            <dd>Made in code for this project (<code>build-train-model.mjs</code>, <code>viaduct.ts</code>, <code>city.ts</code>, <code>build-textures.mjs</code>), <Out href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</Out>. The four-car train follows the style of the line's Siemens Inspiro sets and is not an official design. Windows and wall colours are illustrative: they follow each building's type and height, not its real look.</dd>
            <dt>Typeface</dt>
            <dd>Sofia Sans, © 2019 The Sofia Sans Project Authors, <Out href={import.meta.env.BASE_URL + 'licenses/sofia-sans-OFL.txt'}>SIL Open Font License 1.1</Out>.</dd>
          </dl>
        </section>
      )}
    </>
  );
}
