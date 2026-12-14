#!/usr/bin/env node
// Fetch the OSM track geometry (with tunnel/bridge/layer tags) for a line's route relations
// and store it as a static snapshot in data/lines/<id>/osm/tracks.json.
// Usage:
//   node scripts/fetch-osm.mjs [lineId]                         # query Overpass (tries several mirrors)
//   node scripts/fetch-osm.mjs [lineId] --from raw.json [--source "<desc>"]  # normalise a saved Overpass JSON
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const lineId = args[0] && !args[0].startsWith('--') ? args[0] : 'kajang';
const dir = path.resolve('data/lines', lineId);
const config = JSON.parse(await readFile(path.join(dir, 'line.config.json'), 'utf8'));
const ids = config.osm.relations.join(',');
const query = '[out:json][timeout:120];rel(id:' + ids + ')->.r;.r out tags;way(r.r)->.w;.w out tags geom;';

function normalise(json, source) {
  const ways = json.elements.filter((e) => e.type === 'way' && Array.isArray(e.geometry));
  if (!ways.length) throw new Error(source + ': no ways with geometry');
  return {
    source,
    query,
    savedAt: new Date().toISOString(),
    osmBase: json.osm3s?.timestamp_osm_base,
    license: 'ODbL 1.0, © OpenStreetMap contributors',
    elements: json.elements
      .filter((e) => e.type === 'way' ? Array.isArray(e.geometry) : e.type === 'relation')
      .map((e) => e.type === 'way'
        ? { type: 'way', id: e.id, tags: e.tags, geometry: e.geometry.map((g) => [+g.lon.toFixed(7), +g.lat.toFixed(7)]) }
        : { type: e.type, id: e.id, tags: e.tags }),
  };
}

async function save(out) {
  await mkdir(path.join(dir, 'osm'), { recursive: true });
  await writeFile(path.join(dir, config.osm.snapshot), JSON.stringify(out) + '\n');
  console.log('Saved ' + out.elements.filter((e) => e.type === 'way').length + ' ways (' + out.source + ')');
}

const from = flag('--from');
if (from) {
  await save(normalise(JSON.parse(await readFile(from, 'utf8')), flag('--source') || 'Overpass export ' + path.basename(from)));
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let round = 0; round < 3; round++) {
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'noowxela/public-transport data pipeline' },
        body: 'data=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(120_000),
      });
      const text = await res.text();
      if (!res.ok || !text.trimStart().startsWith('{')) throw new Error('HTTP ' + res.status + ' (not JSON: busy or rate-limited)');
      await save(normalise(JSON.parse(text), url));
      process.exit(0);
    } catch (err) {
      console.warn('[' + url + '] ' + err.message);
    }
  }
  await sleep(5000 * 2 ** round);
}
console.error('All Overpass mirrors failed. Retry later, or save a JSON export and use --from.');
process.exit(1);
