#!/usr/bin/env node
// Build static data for one line: data/lines/<id>/ (GTFS zip + OSM snapshot) -> public/data/lines/<id>/line.json
// Usage: node scripts/build-data.mjs [lineId]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readGtfsZip } from './lib/gtfs.mjs';
import { buildLine } from './lib/line.mjs';

const lineId = process.argv[2] || 'kajang';
const dir = path.resolve('data/lines', lineId);
const config = JSON.parse(await readFile(path.join(dir, 'line.config.json'), 'utf8'));
const zip = await readFile(path.join(dir, config.gtfs.feed));
const osm = JSON.parse(await readFile(path.join(dir, config.osm.snapshot), 'utf8'));
const line = buildLine({ config, tables: readGtfsZip(zip), osm });

line.sources = {
  gtfs: {
    file: config.gtfs.feed,
    sha256: createHash('sha256').update(zip).digest('hex'),
    url: config.gtfs.source,
    datasetPage: config.gtfs.datasetPage,
    license: config.gtfs.license,
    attribution: config.gtfs.attribution,
  },
  osm: {
    relations: config.osm.relations,
    snapshotFrom: osm.source,
    osmBase: osm.osmBase,
    license: config.osm.license,
    attribution: config.osm.attribution,
  },
};

const outDir = path.resolve('public/data/lines', lineId);
await mkdir(outDir, { recursive: true });
await writeFile(path.join(outDir, 'line.json'), JSON.stringify(line));
await writeFile(path.resolve('public/data/lines/index.json'), JSON.stringify({ lines: [{ id: line.id, name: line.name, nameZh: line.nameZh, color: line.color, href: 'data/lines/' + line.id + '/line.json' }] }, null, 2) + '\n');
const dirs = Object.values(line.directions);
console.log(line.name + ': ' + line.stats.lengthKm + ' km (' + line.stats.undergroundKm + ' km underground, ' + line.stats.elevatedKm + ' km elevated), ' + line.stations.length + ' stations');
for (const d of dirs) console.log('  dir ' + d.directionId + ' ' + d.headsign + ': ' + d.path.length + ' vertices, ' + d.samples.length + ' samples, ' + Math.round(d.durationS / 60) + ' min');
console.log('  stations by kind: ' + JSON.stringify(line.stations.reduce((m, s) => ((m[s.kind] = (m[s.kind] || 0) + 1), m), {})));
console.log('  feed valid until ' + line.service.feedEnd);
