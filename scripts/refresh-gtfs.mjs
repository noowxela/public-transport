#!/usr/bin/env node
// Download the current GTFS feed of one line and rebuild its line.json when the timetable changed.
// Usage: node scripts/refresh-gtfs.mjs [lineId] [--file path/to/feed.zip]
// Writes status=unchanged|updated and valid_until to $GITHUB_OUTPUT when run in GitHub Actions.
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readGtfsZip } from './lib/gtfs.mjs';
import { buildLine } from './lib/line.mjs';

/** What matters to the site: stations, tracks and timetable. Zip bytes can differ without any change here. */
export const fingerprint = ({ stations, directions, service }) => JSON.stringify({ stations, directions, service });

/** Refuse a feed that would break the site instead of publishing it. */
export function checkLine(next, current) {
  const problems = [];
  if (next.stations.length < current.stations.length) problems.push('only ' + next.stations.length + ' stations (was ' + current.stations.length + ')');
  for (const d of Object.keys(current.directions)) {
    if (!next.service.frequencies.some((f) => f.directionId === d)) problems.push('no frequencies for direction ' + d);
  }
  for (let wd = 0; wd < 7; wd++) if (!next.service.calendar.some((c) => c.days[wd])) problems.push('no service on weekday ' + wd);
  if (next.service.feedEnd < current.service.feedEnd) problems.push('ends earlier (' + next.service.feedEnd + ') than the current feed (' + current.service.feedEnd + ')');
  return problems;
}

async function main() {
  const args = process.argv.slice(2);
  const fileAt = args.indexOf('--file');
  const file = fileAt >= 0 ? args.splice(fileAt, 2)[1] : null;
  const lineId = args[0] || 'kajang';
  const dir = path.resolve('data/lines', lineId);
  const config = JSON.parse(await readFile(path.join(dir, 'line.config.json'), 'utf8'));
  const current = JSON.parse(await readFile(path.resolve('public/data/lines', lineId, 'line.json'), 'utf8'));
  let zip;
  if (file) zip = await readFile(file);
  else {
    const res = await fetch(config.gtfs.source, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error('Feed download failed: HTTP ' + res.status);
    zip = Buffer.from(await res.arrayBuffer());
  }
  const osm = JSON.parse(await readFile(path.join(dir, config.osm.snapshot), 'utf8'));
  const next = buildLine({ config, tables: readGtfsZip(zip), osm });
  const changed = fingerprint(next) !== fingerprint(current);
  if (changed) {
    const problems = checkLine(next, current);
    if (problems.length) throw new Error('New feed rejected: ' + problems.join('; '));
    await writeFile(path.join(dir, config.gtfs.feed), zip);
    execFileSync(process.execPath, ['scripts/build-data.mjs', lineId], { stdio: 'inherit' });
    const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const readme = await readFile('README.md', 'utf8');
    await writeFile('README.md', readme.replace(/Snapshot downloaded \d{4}-\d{2}-\d{2}/, 'Snapshot downloaded ' + today));
  }
  const status = changed ? 'updated' : 'unchanged';
  console.log(status + ', valid until ' + next.service.feedEnd + ' (was ' + current.service.feedEnd + ')');
  const daysLeft = Math.floor((Date.parse(next.service.feedEnd) - Date.now()) / 86400000);
  if (daysLeft < 31) console.log('::warning::The published timetable ends on ' + next.service.feedEnd + ' and there is no longer one yet.');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'status=' + status + '\nvalid_until=' + next.service.feedEnd + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
