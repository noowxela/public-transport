#!/usr/bin/env node
// Repo guardrails run by CI (.github/workflows/ci.yml) and locally with `npm run check:repo`.
// 1. No env files except .env.example are tracked, and no tracked text file contains a Cesium ion token
//    (a JWT) or another credential. Values are never printed; only the file and the rule that matched.
// 2. Generated test coverage (coverage/) is not committed.
// 3. public/data/lines/*/line.json records the sha256 of the GTFS zip it was built from, and that zip is committed unchanged.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const errors = [];

// --- 1. secrets ---
for (const f of tracked) {
  const base = path.basename(f);
  if (/^\.env(\..+)?$/.test(base) && base !== '.env.example') errors.push(`${f}: env files must not be committed (only .env.example)`);
}
const patterns = [
  ['Cesium ion token (JWT)', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['private key block', /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['GitHub token', /gh[pousr]_[0-9A-Za-z]{36}/],
];
const textExt = /\.(m?[jt]sx?|cjs|json|md|html|css|ya?ml|txt|example|svg)$|(^|\/)\.env\.example$/;
for (const f of tracked) {
  if (!textExt.test(f) || f === 'package-lock.json') continue;
  let text;
  try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
  for (const [label, re] of patterns) if (re.test(text)) errors.push(`${f}: looks like it contains a ${label}; keep tokens in .env.local or repository secrets`);
}
for (const f of tracked.filter(f => /(^|\/)\.env\.example$/.test(f))) {
  const m = fs.readFileSync(path.join(root, f), 'utf8').match(/^VITE_CESIUM_ION_TOKEN=(.*)$/m);
  if (m && m[1].trim()) errors.push(`${f}: VITE_CESIUM_ION_TOKEN must stay empty in the example file`);
}

// --- 2. generated coverage ---
const cov = tracked.filter(f => f.startsWith('coverage/'));
if (cov.length) errors.push(`coverage/: ${cov.length} generated coverage files are tracked; coverage output is local only (run with --coverage when needed) and must not be committed`);

// --- 3. line data matches its GTFS source ---
const linesDir = path.join(root, 'public/data/lines');
for (const id of fs.readdirSync(linesDir)) {
  const lj = path.join(linesDir, id, 'line.json');
  if (!fs.existsSync(lj)) continue;
  const line = JSON.parse(fs.readFileSync(lj, 'utf8'));
  const src = line.sources && line.sources.gtfs;
  if (!src || !src.sha256 || !src.file) { errors.push(`public/data/lines/${id}/line.json: missing sources.gtfs.sha256/file`); continue; }
  const zip = path.join(root, 'data/lines', id, src.file);
  if (!fs.existsSync(zip)) { errors.push(`data/lines/${id}/${src.file}: GTFS zip recorded in line.json is missing`); continue; }
  const sha = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
  if (sha !== src.sha256) errors.push(`public/data/lines/${id}/line.json: sources.gtfs.sha256 does not match data/lines/${id}/${src.file}; rebuild with npm run data`);
  const ids = line.stations.map(s => s.id);
  if (new Set(ids).size !== ids.length) errors.push(`public/data/lines/${id}/line.json: duplicate station ids`);
}

if (errors.length) {
  console.error('check-repo failed:\n' + errors.map(e => '  - ' + e).join('\n'));
  process.exit(1);
}
console.log(`check-repo ok: ${tracked.length} tracked files`);
