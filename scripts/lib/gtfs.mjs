// Minimal GTFS helpers: unzip a feed and parse its CSV tables.
import { unzipSync, strFromU8 } from 'fflate';

/** Parse RFC 4180-ish CSV (quoted fields, embedded commas/quotes/newlines, BOM). */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** Read every *.txt table from a GTFS zip (ignores __MACOSX resource forks). */
export function readGtfsZip(buffer) {
  const files = unzipSync(new Uint8Array(buffer));
  const tables = {};
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith('__MACOSX/') || !name.endsWith('.txt')) continue;
    tables[name.split('/').pop().replace(/\.txt$/, '')] = parseCsv(strFromU8(data));
  }
  return tables;
}

/** "6:02:18" / "24:00:00" -> seconds since service-day midnight. */
export function parseGtfsTime(value) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) throw new Error('Bad GTFS time: ' + value);
  return +m[1] * 3600 + +m[2] * 60 + +m[3];
}

/** "20261231" -> "2026-12-31" */
export function gtfsDateToIso(value) {
  return value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6, 8);
}
