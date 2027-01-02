#!/usr/bin/env node
// Repeatable headless Chromium benchmark for public-transport (CesiumJS).
// Zero external dependencies (Node 22+ fetch / WebSocket over CDP).
//
// Usage:
//   npm run bench                           # build if needed, run 5 iterations
//   npm run bench -- --runs 3 --no-build    # 3 iterations against existing dist/
//   npm run bench -- --profile --no-build   # 1 profiled run (V8 CPU profiler top hotspots)
//   npm run bench -- --json /tmp/base.json  # save full results to JSON

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_PATH = '/public-transport/';
// Deterministic Monday morning rush hour (MYT) with fixed Medium quality (disables Auto-quality drift).
const QUERY = '?debug=1&t=2027-01-04T08:15&quality=medium';
const VIEWPORT = { width: 1280, height: 720 };

function parseArgs(argv) {
  const opts = { runs: 5, build: true, profile: false, json: null, port: 0, compare: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--runs') opts.runs = Math.max(1, Number(argv[++i]) || 5);
    else if (a === '--no-build') opts.build = false;
    else if (a === '--profile') { opts.profile = true; opts.runs = 1; }
    else if (a === '--json') opts.json = argv[++i];
    else if (a === '--port') opts.port = Number(argv[++i]) || 0;
    else if (a === '--compare') opts.compare = [path.resolve(argv[++i]), path.resolve(argv[++i])];
  }
  return opts;
}

function findChrome() {
  const candidates = [
    process.env.CHROME,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const pwDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(pwDir)) {
    for (const d of fs.readdirSync(pwDir).sort().reverse()) {
      if (d.startsWith('chromium-')) candidates.push(path.join(pwDir, d, 'chrome-linux', 'chrome'));
      if (d.startsWith('chromium_headless_shell-')) candidates.push(path.join(pwDir, d, 'chrome-linux', 'headless_shell'));
    }
  }
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) {
    console.error('bench: Chrome/Chromium not found (set CHROME=/path/to/chrome)');
    process.exit(2);
  }
  return found;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.txt': 'text/plain' };

function startStaticDistServer(distDir, port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let rel = urlPath.startsWith(BASE_PATH) ? urlPath.slice(BASE_PATH.length) : urlPath.replace(/^\//, '');
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      const filePath = path.join(distDir, decodeURIComponent(rel));
      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

async function startPreviewServer(port) {
  const child = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await httpGet(port, BASE_PATH);
      if (r.status === 200 && r.body.includes('root')) return child;
    } catch { /* wait */ }
    await sleep(150);
  }
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* ignore */ }
  throw new Error('Preview server did not start:\n' + logs.slice(-1500));
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval failed');
    }
    return res.result?.value;
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function launchChrome(chromeBin, cdpPort, userDataDir) {
  const flags = [
    '--headless=new',
    '--remote-debugging-port=' + cdpPort,
    '--user-data-dir=' + userDataDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=' + VIEWPORT.width + ',' + VIEWPORT.height,
    '--mute-audio',
    '--enable-precise-memory-info',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--no-sandbox',
    'about:blank',
  ];
  const proc = spawn(chromeBin, flags, { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + cdpPort + '/json/list');
      const pages = await r.json();
      const page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
        return { proc, cdp: new CDP(ws) };
      }
    } catch { /* wait */ }
    await sleep(150);
  }
  try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* ignore */ }
  throw new Error('Chrome did not start CDP');
}

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function stats(arr) {
  if (!arr.length) return { p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    p50: pct(s, 50),
    p95: pct(s, 95),
    p99: pct(s, 99),
    max: s[s.length - 1],
    mean: sum / s.length,
  };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const CAMERA_PATH_SCRIPT = `(async () => {
  const pt = window.__pt;
  const { viewer, trains, follow, viaduct, pacer, data, Cesium } = pt;
  const { scene, camera } = viewer;
  const dir0 = data.directions['0'];
  const pathPts = dir0.path;

  // Helper: position at distance d along direction 0
  function ptAtDist(d) {
    let lo = 0, hi = pathPts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pathPts[mid][3] <= d) lo = mid; else hi = mid;
    }
    const a = pathPts[lo], b = pathPts[lo + 1];
    const u = b[3] > a[3] ? Math.min(1, Math.max(0, (d - a[3]) / (b[3] - a[3]))) : 0;
    return {
      lon: a[0] + (b[0] - a[0]) * u,
      lat: a[1] + (b[1] - a[1]) * u,
      h: a[2] + (b[2] - a[2]) * u,
    };
  }

  // Deterministic 80-frame camera script across 4 phases:
  //   Phase 1 (0..14):  Overview orbit (31 flags + far trains)
  //   Phase 2 (15..44): Low-altitude elevated viaduct sweep (Phileo Damansara -> Muzium Negara, ~5 km, triggers chunk builds & LOD)
  //   Phase 3 (45..64): Close-up train follow at 5x clock speed (CameraFollow + 4-car model callbacks + train pill)
  //   Phase 4 (65..79): Fast pan along southern elevated viaduct (Cochrane -> Taman Mutiara, triggers another burst of chunks)
  const TOTAL_FRAMES = 80;
  const frameTimes = [];
  const cpuRenderTimes = [];
  const drawCalls = [];
  const chunkBuilds = [];
  let maxPrimitives = 0;
  let maxLoadedChunks = 0;
  let maxActiveTrains = 0;
  let maxNearTrains = 0;

  let renderStart = 0;
  let lastRenderCpu = 0;
  let lastCommands = 0;
  const rmPre = scene.preRender.addEventListener(() => { renderStart = performance.now(); });
  const rmPost = scene.postRender.addEventListener(() => {
    lastRenderCpu = performance.now() - renderStart;
    lastCommands = scene._frameState?.commandList?.length ?? 0;
  });

  // Ensure continuous rendering during the scripted path
  const prevContinuous = pacer.continuous;
  const prevMult = viewer.clock.multiplier;
  pacer.continuous = true;
  viewer.clock.shouldAnimate = true;

  // Wait 2 warmup frames after ready
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  await nextFrame();
  await nextFrame();

  let prevRaf = performance.now();
  let followStarted = false;
  const phaseCpu = { overview: [], viaductSweep: [], trainFollow: [], fastPan: [] };

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const prevLoaded = viaduct.loaded;
    if (f < 15) {
      // Phase 1: Overview
      const u = f / 15;
      camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(101.66 + u * 0.04, 3.04 + u * 0.02, 24000 - u * 4000),
        orientation: { heading: Cesium.Math.toRadians(10 + u * 15), pitch: Cesium.Math.toRadians(-52), roll: 0 },
      });
    } else if (f < 45) {
      // Phase 2: Elevated viaduct sweep (16.5 km to 22.0 km along dir 0: Phileo Damansara -> Semantan -> Muzium)
      const u = (f - 15) / 29;
      const d = 16500 + u * 5500;
      const p = ptAtDist(d);
      camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(p.lon - 0.0018, p.lat - 0.0012, p.h + 95),
        orientation: { heading: Cesium.Math.toRadians(55), pitch: Cesium.Math.toRadians(-24), roll: 0 },
      });
    } else if (f < 65) {
      // Phase 3: Train follow
      if (!followStarted) {
        followStarted = true;
        viewer.clock.multiplier = 5;
        const active = trains.activeTrips;
        if (active.length) follow.follow(active[Math.floor(active.length / 2)].id);
      }
    } else {
      // Phase 4: Fast pan along southern elevated viaduct (31.0 km to 37.5 km)
      if (followStarted) {
        followStarted = false;
        follow.release();
        viewer.clock.multiplier = 1;
      }
      const u = (f - 65) / 14;
      const d = 31000 + u * 6500;
      const p = ptAtDist(d);
      camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(p.lon - 0.0022, p.lat - 0.0016, p.h + 120),
        orientation: { heading: Cesium.Math.toRadians(125), pitch: Cesium.Math.toRadians(-26), roll: 0 },
      });
    }

    scene.requestRender();
    const now = await nextFrame();
    const dt = now - prevRaf;
    prevRaf = now;

    frameTimes.push(dt);
    cpuRenderTimes.push(lastRenderCpu);
    drawCalls.push(lastCommands);
    const loadedNow = viaduct.loaded;
    if (loadedNow > prevLoaded) chunkBuilds.push({ frame: f, delta: loadedNow - prevLoaded, cpuMs: lastRenderCpu });
    maxLoadedChunks = Math.max(maxLoadedChunks, loadedNow);
    maxPrimitives = Math.max(maxPrimitives, scene.primitives.length);
    maxActiveTrains = Math.max(maxActiveTrains, trains.activeTrips.length);
    maxNearTrains = Math.max(maxNearTrains, trains.nearCount);

    if (f < 15) phaseCpu.overview.push(lastRenderCpu);
    else if (f < 45) phaseCpu.viaductSweep.push(lastRenderCpu);
    else if (f < 65) phaseCpu.trainFollow.push(lastRenderCpu);
    else phaseCpu.fastPan.push(lastRenderCpu);
  }

  follow.release();
  pacer.continuous = prevContinuous;
  viewer.clock.multiplier = prevMult;
  rmPre();
  rmPost();

  const gl = scene.context._gl;
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const mem = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null;

  return {
    renderer,
    frameCount: frameTimes.length,
    frameTimes,
    cpuRenderTimes,
    drawCalls,
    chunkBuilds,
    phaseCpu,
    maxPrimitives,
    maxLoadedChunks,
    maxActiveTrains,
    maxNearTrains,
    jsHeapMB: mem,
  };
})()`;

async function runOnce(chromeBin, serverPort, profile) {
  const cdpPort = await freePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-bench-'));
  const { proc, cdp } = await launchChrome(chromeBin, cdpPort, tmpDir);
  const errors = [];
  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    if (profile) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    }
    cdp.on('Runtime.exceptionThrown', (p) => {
      errors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') errors.push((p.args || []).map((a) => a.value ?? a.description).join(' '));
    });

    const url = 'http://127.0.0.1:' + serverPort + BASE_PATH + QUERY;
    const t0 = performance.now();
    await cdp.send('Page.navigate', { url });

    // Wait for window.__pt (status === 'ready') and first postRender frame
    const readyMs = await cdp.eval(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 30000;
      const poll = () => {
        if (window.__pt && window.__pt.viewer) {
          const s = window.__pt.viewer.scene;
          const rm = s.postRender.addEventListener(() => {
            rm();
            resolve(performance.now());
          });
          s.requestRender();
          return;
        }
        if (Date.now() > deadline) return reject(new Error('Timed out waiting for __pt'));
        setTimeout(poll, 25);
      };
      poll();
    })`);
    const loadMs = performance.now() - t0;

    if (profile) await cdp.send('Profiler.start');
    const run = await cdp.eval(CAMERA_PATH_SCRIPT);
    let cpuProfile = null;
    if (profile) {
      const res = await cdp.send('Profiler.stop');
      cpuProfile = res.profile;
    }

    const ft = stats(run.frameTimes);
    const ct = stats(run.cpuRenderTimes);
    const dc = stats(run.drawCalls);
    const longFrames = run.frameTimes.filter((x) => x > 16.67).length;

    return {
      renderer: run.renderer,
      loadMs: Number(loadMs.toFixed(1)),
      pageReadyPerfNowMs: Number(readyMs.toFixed(1)),
      frameCount: run.frameCount,
      frameTimeMs: ft,
      cpuRenderMs: ct,
      phaseCpuMean: {
        overview: Number(stats(run.phaseCpu.overview).mean.toFixed(2)),
        viaductSweep: Number(stats(run.phaseCpu.viaductSweep).mean.toFixed(2)),
        trainFollow: Number(stats(run.phaseCpu.trainFollow).mean.toFixed(2)),
        fastPan: Number(stats(run.phaseCpu.fastPan).mean.toFixed(2)),
      },
      longFrames,
      longFramePct: Number(((longFrames / run.frameCount) * 100).toFixed(1)),
      drawCallsMean: Number(dc.mean.toFixed(1)),
      drawCallsMax: dc.max,
      maxPrimitives: run.maxPrimitives,
      maxLoadedChunks: run.maxLoadedChunks,
      chunkBuildCount: run.chunkBuilds.length,
      maxActiveTrains: run.maxActiveTrains,
      maxNearTrains: run.maxNearTrains,
      jsHeapMB: run.jsHeapMB ? Number(run.jsHeapMB.toFixed(1)) : null,
      errors,
      cpuProfile,
    };
  } finally {
    cdp.close();
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* ignore */ }
    await sleep(150);
    try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
  }
}

function summarizeProfile(profile) {
  const nodes = new Map();
  for (const n of profile.nodes) nodes.set(n.id, n);
  const selfUs = new Map();
  const samples = profile.samples || [];
  const deltas = profile.timeDeltas || [];
  let totalUs = 0;
  for (let i = 0; i < samples.length; i++) {
    const dt = deltas[i] || 0;
    totalUs += dt;
    const id = samples[i];
    selfUs.set(id, (selfUs.get(id) || 0) + dt);
  }
  const byFn = new Map();
  for (const [id, us] of selfUs) {
    const cf = nodes.get(id)?.callFrame;
    if (!cf) continue;
    const file = (cf.url || '').split('/').slice(-2).join('/') || '(native)';
    const key = `${cf.functionName || '(anon)'} @ ${file}:${cf.lineNumber + 1}`;
    byFn.set(key, (byFn.get(key) || 0) + us);
  }
  const top = [...byFn.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([fn, us]) => ({ fn, ms: Number((us / 1000).toFixed(1)), pct: Number(((us / Math.max(1, totalUs)) * 100).toFixed(1)) }));
  return { totalMs: Number((totalUs / 1000).toFixed(1)), top };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const chromeBin = findChrome();

  if (opts.compare) {
    const [dirA, dirB] = opts.compare;
    const portA = await freePort();
    const portB = await freePort();
    const srvA = await startStaticDistServer(dirA, portA);
    const srvB = await startStaticDistServer(dirB, portB);
    const runsA = [], runsB = [];
    try {
      for (let i = 0; i < opts.runs; i++) {
        // Alternate order each pair (A,B then B,A) to eliminate drift bias
        const aFirst = i % 2 === 0;
        const first = aFirst ? ['A', portA, runsA] : ['B', portB, runsB];
        const second = aFirst ? ['B', portB, runsB] : ['A', portA, runsA];
        for (const [label, p, arr] of [first, second]) {
          const r = await runOnce(chromeBin, p, false);
          arr.push(r);
          console.log(
            `[pair ${i + 1}/${opts.runs} ${label}] load=${r.loadMs}ms | frame p50=${r.frameTimeMs.p50.toFixed(1)} p95=${r.frameTimeMs.p95.toFixed(1)} | cpu p50=${r.cpuRenderMs.p50.toFixed(1)} p95=${r.cpuRenderMs.p95.toFixed(1)} max=${r.cpuRenderMs.max.toFixed(1)}ms | dc=${r.drawCallsMean} | heap=${r.jsHeapMB}MB | err=${r.errors.length}`
          );
        }
      }
    } finally {
      srvA.close(); srvB.close();
    }
    const aggOf = (arr, fn) => { const v = arr.map(fn); return { median: Number(median(v).toFixed(2)), min: Number(Math.min(...v).toFixed(2)), max: Number(Math.max(...v).toFixed(2)) }; };
    const cmp = (name, fn) => {
      const a = aggOf(runsA, fn), b = aggOf(runsB, fn);
      const pct = a.median ? (((b.median - a.median) / a.median) * 100).toFixed(1) : '0.0';
      const wins = runsA.filter((ra, idx) => fn(runsB[idx]) < fn(ra)).length;
      console.log(`  ${name.padEnd(20)} A=${String(a.median).padStart(7)} [${a.min}..${a.max}]  ->  B=${String(b.median).padStart(7)} [${b.min}..${b.max}]  (${pct}% | B faster ${wins}/${opts.runs})`);
      return { a, b, pct: Number(pct), bFasterPairs: wins };
    };
    console.log(`\n=== INTERLEAVED A/B SUMMARY (${opts.runs} pairs, LoadAvg: ${os.loadavg().map((x) => x.toFixed(2)).join(', ')}) ===`);
    const metrics = {
      loadMs: cmp('loadMs', (r) => r.loadMs),
      frameP50Ms: cmp('frameP50Ms', (r) => r.frameTimeMs.p50),
      frameP95Ms: cmp('frameP95Ms', (r) => r.frameTimeMs.p95),
      frameP99Ms: cmp('frameP99Ms', (r) => r.frameTimeMs.p99),
      cpuP50Ms: cmp('cpuP50Ms', (r) => r.cpuRenderMs.p50),
      cpuP95Ms: cmp('cpuP95Ms', (r) => r.cpuRenderMs.p95),
      cpuP99Ms: cmp('cpuP99Ms', (r) => r.cpuRenderMs.p99),
      cpuMaxMs: cmp('cpuMaxMs', (r) => r.cpuRenderMs.max),
      overviewCpu: cmp('phase.overview', (r) => r.phaseCpuMean.overview),
      viaductCpu: cmp('phase.viaductSweep', (r) => r.phaseCpuMean.viaductSweep),
      followCpu: cmp('phase.trainFollow', (r) => r.phaseCpuMean.trainFollow),
      fastPanCpu: cmp('phase.fastPan', (r) => r.phaseCpuMean.fastPan),
      drawCallsMean: cmp('drawCallsMean', (r) => r.drawCallsMean),
      drawCallsMax: cmp('drawCallsMax', (r) => r.drawCallsMax),
      jsHeapMB: cmp('jsHeapMB', (r) => r.jsHeapMB ?? 0),
    };
    const errA = runsA.reduce((s, r) => s + r.errors.length, 0);
    const errB = runsB.reduce((s, r) => s + r.errors.length, 0);
    console.log(`  errors               A=${errA}  B=${errB}`);
    if (opts.json) {
      fs.writeFileSync(opts.json, JSON.stringify({ meta: { pairs: opts.runs, loadavg: os.loadavg(), dirA, dirB }, metrics, errA, errB, runsA, runsB }, null, 2) + '\n');
    }
    return;
  }

  if (opts.build || !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    const b = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (b.status !== 0) process.exit(b.status || 1);
  }

  const port = opts.port || await freePort();
  const server = await startPreviewServer(port);
  const runs = [];
  try {
    for (let i = 0; i < opts.runs; i++) {
      const r = await runOnce(chromeBin, port, opts.profile);
      runs.push(r);
      console.log(
        `[run ${i + 1}/${opts.runs}] load=${r.loadMs}ms | frame p50=${r.frameTimeMs.p50.toFixed(1)} p95=${r.frameTimeMs.p95.toFixed(1)} p99=${r.frameTimeMs.p99.toFixed(1)}ms | cpu p50=${r.cpuRenderMs.p50.toFixed(1)} p95=${r.cpuRenderMs.p95.toFixed(1)} max=${r.cpuRenderMs.max.toFixed(1)}ms | >16.6ms=${r.longFrames}/${r.frameCount} | dc=${r.drawCallsMean} | heap=${r.jsHeapMB}MB | err=${r.errors.length}`
      );
    }
  } finally {
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* ignore */ }
  }

  const agg = (fn) => {
    const vals = runs.map(fn);
    return {
      median: Number(median(vals).toFixed(2)),
      min: Number(Math.min(...vals).toFixed(2)),
      max: Number(Math.max(...vals).toFixed(2)),
    };
  };

  const summary = {
    meta: {
      runs: runs.length,
      cpus: os.cpus().length,
      loadavg: os.loadavg().map((x) => Number(x.toFixed(2))),
      renderer: runs[0]?.renderer,
      viewport: VIEWPORT,
      note: 'Absolute frame times on headless SwiftShader are box-relative; focus on relative gains, CPU render time, load time, draw calls, and JS heap.',
    },
    loadMs: agg((r) => r.loadMs),
    frameP50Ms: agg((r) => r.frameTimeMs.p50),
    frameP95Ms: agg((r) => r.frameTimeMs.p95),
    frameP99Ms: agg((r) => r.frameTimeMs.p99),
    cpuP50Ms: agg((r) => r.cpuRenderMs.p50),
    cpuP95Ms: agg((r) => r.cpuRenderMs.p95),
    cpuP99Ms: agg((r) => r.cpuRenderMs.p99),
    cpuMaxMs: agg((r) => r.cpuRenderMs.max),
    phaseCpuMean: {
      overview: agg((r) => r.phaseCpuMean.overview),
      viaductSweep: agg((r) => r.phaseCpuMean.viaductSweep),
      trainFollow: agg((r) => r.phaseCpuMean.trainFollow),
      fastPan: agg((r) => r.phaseCpuMean.fastPan),
    },
    longFrames: agg((r) => r.longFrames),
    drawCallsMean: agg((r) => r.drawCallsMean),
    drawCallsMax: agg((r) => r.drawCallsMax),
    maxPrimitives: runs[0]?.maxPrimitives,
    maxLoadedChunks: runs[0]?.maxLoadedChunks,
    maxActiveTrains: runs[0]?.maxActiveTrains,
    maxNearTrains: runs[0]?.maxNearTrains,
    jsHeapMB: agg((r) => r.jsHeapMB ?? 0),
    totalErrors: runs.reduce((a, r) => a + r.errors.length, 0),
  };

  console.log('\n=== BENCH SUMMARY (median [min..max]) ===');
  console.log(`Renderer: ${summary.meta.renderer} | CPUs: ${summary.meta.cpus} | LoadAvg: ${summary.meta.loadavg.join(', ')}`);
  console.log(`Load to interactive: ${summary.loadMs.median} ms [${summary.loadMs.min}..${summary.loadMs.max}]`);
  console.log(`Frame time (rAF):    p50=${summary.frameP50Ms.median} ms [${summary.frameP50Ms.min}..${summary.frameP50Ms.max}] | p95=${summary.frameP95Ms.median} ms | p99=${summary.frameP99Ms.median} ms`);
  console.log(`CPU render time:     p50=${summary.cpuP50Ms.median} ms [${summary.cpuP50Ms.min}..${summary.cpuP50Ms.max}] | p95=${summary.cpuP95Ms.median} ms | p99=${summary.cpuP99Ms.median} ms | max=${summary.cpuMaxMs.median} ms`);
  console.log(`Phase CPU mean (ms): overview=${summary.phaseCpuMean.overview.median} | viaductSweep=${summary.phaseCpuMean.viaductSweep.median} | trainFollow=${summary.phaseCpuMean.trainFollow.median} | fastPan=${summary.phaseCpuMean.fastPan.median}`);
  console.log(`Long frames (>16.6): ${summary.longFrames.median}/${runs[0]?.frameCount} | Draw calls: mean=${summary.drawCallsMean.median} max=${summary.drawCallsMax.median}`);
  console.log(`Scene: primitives=${summary.maxPrimitives} chunks=${summary.maxLoadedChunks} trains=${summary.maxActiveTrains} (near=${summary.maxNearTrains}) | Heap: ${summary.jsHeapMB.median} MB | Errors: ${summary.totalErrors}`);

  if (opts.profile && runs[0]?.cpuProfile) {
    const prof = summarizeProfile(runs[0].cpuProfile);
    console.log(`\n=== V8 CPU PROFILE (self time, total ${prof.totalMs} ms) ===`);
    for (const row of prof.top) {
      console.log(`  ${String(row.pct).padStart(5)}%  ${String(row.ms).padStart(7)} ms  ${row.fn}`);
    }
  }

  if (opts.json) {
    const stripped = opts.profile ? runs : runs.map(({ cpuProfile, ...rest }) => rest);
    fs.writeFileSync(opts.json, JSON.stringify({ summary, runs: stripped }, null, 2) + '\n');
    console.log('Saved JSON to ' + opts.json);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
