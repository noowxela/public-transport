import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import type { LineData } from './lib/types';
import { commuteRoute, formatMyt, mytDate, nextDepartures, ridesUnderground, progressAt, kindAt, serviceDayStart, servicesOn, MYT_OFFSET_MS } from './lib/schedule';
import { createViewer, setUnderground, overviewFor, UNDERGROUND_VIEW, initialQuality, saveQuality, savedAutoQuality, saveAutoQuality, type ViewerSetup } from './cesium/viewer';
import { ViaductLayer } from './cesium/viaduct';
import { QUALITY_CHOICES, autoStep, type Quality, type QualityChoice } from './cesium/environment';
import { buildGeometry, drawLine, setTrackHandoff, KIND_LABEL } from './cesium/lineLayer';
import { PerfMonitor, type PerfSnapshot } from './cesium/perfMonitor';
import { TrainManager, tripIdFromEntityId } from './cesium/trains';
import { CameraFollow } from './cesium/follow';
import { CommuteReplay, type CommuteStatus } from './cesium/commute';
import { Attribution } from './components/Attribution';
import { CommutePlanner } from './components/CommutePlanner';
import { changeCommute, loadCommute, resolveCommute, saveCommute, type CommutePair } from './lib/commutePref';

type Selection = { type: 'station'; id: string } | { type: 'train'; tripId: string } | null;

const SPEEDS = [1, 10, 60, 300];
const params = new URLSearchParams(location.search);
const isNarrow = () => window.matchMedia('(max-width: 900px)').matches;
const overview = () => overviewFor(window.innerWidth, window.innerHeight);

/** Parse ?t=YYYY-MM-DDTHH:MM as Malaysia time. */
function initialTime(): { ms: number; note?: string } {
  const t = params.get('t');
  if (t && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) {
    const ms = Date.parse(t.slice(0, 16) + ':00Z') - MYT_OFFSET_MS;
    if (!Number.isNaN(ms)) return { ms };
  }
  const now = Date.now();
  const hhmm = formatMyt(now);
  if (hhmm >= '00:30' && hhmm < '06:00') {
    return { ms: serviceDayStart(mytDate(now)) + 8 * 3600 * 1000, note: 'No trains run between 00:30 and 06:00, so the clock starts at 08:00 MYT.' };
  }
  return { ms: now };
}

export default function App() {
  const container = useRef<HTMLDivElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const setupRef = useRef<ViewerSetup | null>(null);
  const trainsRef = useRef<TrainManager | null>(null);
  const replayRef = useRef<CommuteReplay | null>(null);
  const followRef = useRef<CameraFollow | null>(null);
  const [followTrip, setFollowTrip] = useState<string | null>(null);
  const [line, setLine] = useState<LineData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [hasIon, setHasIon] = useState(false);
  const [clockMs, setClockMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(Number(params.get('speed')) || 10);
  const [underground, setUndergroundState] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [commute, setCommute] = useState<CommuteStatus>({ state: 'idle' });
  const [pair, setPair] = useState<CommutePair | null>(null);
  const pairRef = useRef<CommutePair | null>(null);
  /** phones start with the panel folded so the map is visible */
  const [panelOpen, setPanelOpen] = useState(() => !isNarrow());
  const [quality, setQuality] = useState<QualityChoice>(() => initialQuality(params.get('quality')));
  const qualityRef = useRef(quality);
  /** the preset actually in use (Auto resolves to one of these) */
  const [effective, setEffective] = useState<Quality | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [perfStats, setPerfStats] = useState<PerfSnapshot | null>(null);

  const addNotice = useCallback((n: string) => setNotices((xs) => (xs.includes(n) ? xs : [...xs, n])), []);

  // Boot: viewer, data, geometry, trains.
  useEffect(() => {
    let cancelled = false;
    let destroy = () => {};
    (async () => {
      try {
        const token = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim() || undefined;
        const res = await fetch(import.meta.env.BASE_URL + 'data/lines/kajang/line.json');
        if (!res.ok) throw new Error('Could not load line data (HTTP ' + res.status + ')');
        const data = (await res.json()) as LineData;
        if (cancelled || !container.current || !credits.current) return;
        const setup = await createViewer(container.current, credits.current, token);
        if (cancelled) { setup.viewer.destroy(); return; }
        setupRef.current = setup;
        let viaduct: ViaductLayer | null = null;
        destroy = () => { followRef.current?.destroy(); trainsRef.current?.destroy(); viaduct?.destroy(); setup.env.destroy(); setup.city?.destroy(); if (!setup.viewer.isDestroyed()) setup.viewer.destroy(); };
        setup.onRenderError = addNotice;
        const q0 = qualityRef.current;
        const start0: Quality = q0 === 'auto' ? savedAutoQuality() ?? 'balanced' : q0;
        setup.env.setQuality(start0);
        setEffective(start0);
        setHasIon(setup.hasIon);
        setup.warnings.forEach(addNotice);
        if (!setup.hasIon) addNotice('No Cesium ion token: showing a flat 2D map without terrain or 3D buildings. Set VITE_CESIUM_ION_TOKEN to enable Cesium World Terrain + OSM Buildings.');
        const { viewer } = setup;
        const start = initialTime();
        if (start.note) addNotice(start.note);
        viewer.clock.clockStep = Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER;
        viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(start.ms));
        viewer.clock.multiplier = speed;
        viewer.camera.setView(params.get('view') === 'underground' ? UNDERGROUND_VIEW : overview());
        const geo = await buildGeometry(viewer, data);
        if (cancelled) return;
        const lineDs = drawLine(viewer, data, geo);
        viaduct = new ViaductLayer(viewer, data, geo, import.meta.env.BASE_URL + 'textures/concrete.png');
        const trains = new TrainManager(viewer, data, geo, import.meta.env.BASE_URL + 'models/');
        trains.update(start.ms, true);
        const applyPreset = (st: typeof setup.env.settings) => {
          trains.nearM = st.trainNearM;
          if (viaduct) { viaduct.showM = st.detailShowM; viaduct.loadM = st.detailLoadM; }
          setTrackHandoff(lineDs, st.detailShowM * 0.9);
          viewer.scene.requestRender();
        };
        setup.env.listeners.push(applyPreset);
        applyPreset(setup.env.settings);
        trainsRef.current = trains;
        const follow = new CameraFollow(viewer, trains);
        follow.onChange = () => setFollowTrip(follow.tripId);
        followRef.current = follow;
        const replay = new CommuteReplay(viewer, data, trains, follow);
        replay.onEnd = () => setPlaying(false);
        replayRef.current = replay;
        viewer.screenSpaceEventHandler.setInputAction((e: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
          const picked = viewer.scene.pick(e.position);
          const id: string | undefined = picked?.id instanceof Cesium.Entity ? picked.id.id : undefined;
          const tripId = id ? tripIdFromEntityId(id) : null;
          if (id && /^(station|label|roof|platform-?1|fascia-?1|entrance|shaft):/.test(id)) setSelection({ type: 'station', id: id.split(':').pop()! });
          else if (tripId) setSelection({ type: 'train', tripId });
          else setSelection(null);
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
        if (params.get('debug') === '1') Object.assign(window, { __pt: { viewer, trains, replay, data, Cesium, env: setup.env, city: setup.city, viaduct, pacer: setup.pacer, perf: setup.perf } });
        const p0 = resolveCommute(data, params, loadCommute(data.id));
        pairRef.current = p0;
        setPair(p0);
        setLine(data);
        setStatus('ready');
        if (params.get('view') === 'underground') { setUnderground(setup, true); setUndergroundState(true); }
        if (params.get('commute') === '1') startCommuteRef.current?.();
        if (q0 === 'auto' && !savedAutoQuality()) void runAutoRef.current();
      } catch (err) {
        console.warn(err);
        if (!cancelled) { setError(err instanceof Error ? err.message : String(err)); setStatus('error'); }
      }
    })();
    return () => { cancelled = true; destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // UI clock (4 Hz) mirrors the Cesium clock.
  useEffect(() => {
    const id = window.setInterval(() => {
      const v = setupRef.current?.viewer;
      if (!v || v.isDestroyed()) return;
      setClockMs(Cesium.JulianDate.toDate(v.clock.currentTime).getTime());
      setPlaying(v.clock.shouldAnimate);
      if (replayRef.current) setCommute({ ...replayRef.current.status });
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  const viewer = () => setupRef.current?.viewer;

  const setTime = (ms: number) => {
    const v = viewer(); if (!v) return;
    v.clock.currentTime = Cesium.JulianDate.fromDate(new Date(ms));
    trainsRef.current?.update(ms);
    setClockMs(ms);
  };
  const togglePlay = () => { const v = viewer(); if (v) { v.clock.shouldAnimate = !v.clock.shouldAnimate; setPlaying(v.clock.shouldAnimate); } };
  const changeSpeed = (s: number) => { setSpeed(s); const v = viewer(); if (v) v.clock.multiplier = s; };
  const goNow = () => { stopCommute(); setTime(Date.now()); changeSpeed(1); const v = viewer(); if (v) v.clock.shouldAnimate = true; };
  /**
   * Auto: once tiles have settled, render continuously for 4 s, step one preset down (or up when there is lots of
   * headroom), re-measure once, then remember the result on this device.
   */
  const runAuto = async () => {
    const s = setupRef.current; if (!s) return;
    setAutoBusy(true);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    for (let k = 0; k < 20 && !(s.viewer.scene.globe.tilesLoaded && (s.buildings?.tilesLoaded ?? true)); k++) await wait(500);
    let current = s.env.quality;
    const tried = new Set<Quality>([current]);
    for (let step = 0; step < 3; step++) {
      s.pacer.continuous = true;
      s.perf.sample();
      await wait(4000);
      const fps = s.perf.sample().fps;
      s.pacer.continuous = false;
      const next = autoStep(current, fps);
      if (!next || (tried.has(next) && next === 'high')) break;
      current = next; tried.add(next);
      s.env.setQuality(next); setEffective(next);
      await wait(1500);
    }
    saveAutoQuality(current);
    setAutoBusy(false);
  };
  const runAutoRef = useRef(runAuto);
  runAutoRef.current = runAuto;
  const changeQuality = (q: QualityChoice) => {
    setQuality(q); qualityRef.current = q; saveQuality(q);
    const s = setupRef.current; if (!s) return;
    if (q === 'auto') { const saved = savedAutoQuality(); const p = saved ?? 'balanced'; s.env.setQuality(p); setEffective(p); if (!saved) void runAuto(); }
    else { s.env.setQuality(q); setEffective(q); }
  };
  // Optional FPS overlay (?fps=1): own monitor so it doesn't disturb Auto's measurement.
  useEffect(() => {
    if (params.get('fps') !== '1' || status !== 'ready') return;
    const s = setupRef.current; if (!s) return;
    const mon = new PerfMonitor(s.viewer, s.buildings);
    const id = window.setInterval(() => setPerfStats(mon.sample()), 1000);
    return () => { window.clearInterval(id); mon.destroy(); };
  }, [status]);
  const toggleUnderground = () => { const s = setupRef.current; if (!s) return; setUnderground(s, !underground); setUndergroundState(!underground); };
  const fly = (view: ReturnType<typeof overview>, ug: boolean) => {
    stopCommute();
    const s = setupRef.current; if (!s) return;
    setUnderground(s, ug); setUndergroundState(ug);
    s.viewer.camera.flyTo({ ...view, duration: 2 });
  };

  const changePair = (patch: Partial<CommutePair>) => {
    if (!pairRef.current || !line) return;
    const next = changeCommute(pairRef.current, patch);
    pairRef.current = next; setPair(next); saveCommute(line.id, next);
    if (replayRef.current?.status.state !== 'idle') stopCommute();
  };
  /** Ride the first train of the chosen pair leaving at/after fromMs (default: the map clock). */
  const startCommute = (fromMs?: number) => {
    const s = setupRef.current; const r = replayRef.current; const p = pairRef.current; if (!s || !r || !p) return;
    setSelection(null);
    const trip = r.start(fromMs ?? Cesium.JulianDate.toDate(s.viewer.clock.currentTime).getTime(), p.from, p.to, 1);
    if (!trip) { addNotice('No train found for this ride in the next few days of the timetable.'); return; }
    const route = commuteRoute(r.line, p.from, p.to);
    const ug = !!route && ridesUnderground(route.dir, trip.fromStop, trip.toStop);
    setUnderground(s, ug); setUndergroundState(ug);
    setSpeed(1); setPlaying(true);
    if (isNarrow()) setPanelOpen(false);
  };
  const startCommuteRef = useRef(startCommute);
  startCommuteRef.current = startCommute;
  function stopCommute() { if (replayRef.current?.status.state !== 'idle') replayRef.current?.stop(); followRef.current?.release(); setCommute({ state: 'idle' }); }
  const toggleCommuteFollow = () => { if (commute.following) followRef.current?.release(); else replayRef.current?.refollow(); };

  const service = useMemo(() => (line && clockMs ? servicesOn(line, mytDate(clockMs)) : null), [line, clockMs]);
  useEffect(() => {
    if (line && service?.expired) addNotice('The GTFS calendar ended on ' + line.service.feedEnd + '. Showing the usual weekday/weekend pattern; re-download the feed from data.gov.my.');
  }, [line, service?.expired, addNotice]);

  const activeCount = useMemo(() => trainsRef.current?.activeTrips.filter((t) => clockMs >= t.startMs && clockMs <= t.endMs).length ?? 0, [clockMs]);

  const dayStart = clockMs ? serviceDayStart(mytDate(clockMs)) : 0;
  const minuteOfDay = clockMs ? Math.round((clockMs - dayStart) / 60000) : 0;

  return (
    <div className={'app' + (commute.state !== 'idle' ? ' riding' : '')}>
      <div ref={container} className="globe" />

      {status === 'loading' && <div className="loading"><div className="spinner" /> Loading MRT Kajang Line…</div>}
      {status === 'error' && <div className="loading error">Something went wrong: {error}</div>}

      <header className={'panel brand' + (panelOpen ? '' : ' folded')}>
        <button className="fold" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} aria-controls="panel-body">{panelOpen ? 'Hide' : 'Plan & settings'}</button>
        <div className="eyebrow"><span className="dot" style={{ background: line?.color ?? '#047940' }} /> {line?.code ?? 'KGL'} · Klang Valley MRT</div>
        <h1>MRT Kajang Line <span className="zh">加影线</span></h1>
        <div id="panel-body" className="panel-body">
        {line && <p className="stats">{line.stats.lengthKm} km · {line.stats.stations} stations · {line.stats.undergroundKm} km underground</p>}
        <div className="badge" title="Positions are simulated from the published GTFS timetable (frequencies), not live train data.">Schedule-simulated from GTFS · not realtime</div>
        <div className="actions">
          {line && pair && clockMs > 0 && <CommutePlanner line={line} pair={pair} clockMs={clockMs} onChange={changePair} onRide={startCommute} onNow={goNow} />}
          <div className="row">
            <button onClick={() => { fly(overview(), false); if (isNarrow()) setPanelOpen(false); }} disabled={status !== 'ready'}>Overview</button>
            <button onClick={() => { fly(UNDERGROUND_VIEW, true); if (isNarrow()) setPanelOpen(false); }} disabled={status !== 'ready'}>Underground section</button>
          </div>
          <label className="toggle">
            <input type="checkbox" checked={underground} onChange={toggleUnderground} disabled={status !== 'ready'} />
            <span>See-through ground (underground view)</span>
          </label>
          <label className="quality">
            <span>Graphics</span>
            <select value={quality} onChange={(e) => changeQuality(e.target.value as QualityChoice)} disabled={status !== 'ready'} aria-label="Graphics quality">
              {QUALITY_CHOICES.map((q) => <option key={q} value={q}>{q === 'auto' ? 'Auto' + (effective ? ' · ' + effective + (autoBusy ? ' (measuring…)' : '') : '') : q === 'low' ? 'Low · fastest, 20 fps animation' : q === 'balanced' ? 'Balanced · no shadows, 30 fps' : 'High · shadows + AO, 60 fps'}</option>)}
            </select>
          </label>
        </div>
        <p className="hint">Drag to move the map · scroll or pinch to zoom · right-drag / Ctrl+drag (two fingers) to tilt and rotate</p>
        <ul className="legend">
          <li><i className="sw solid" style={{ background: line?.color }} /> Viaduct (~14 m)</li>
          <li><i className="sw dash" style={{ borderColor: line?.color }} /> Tunnel (~22–28 m deep, approx.)</li>
          <li><i className="sw station" /> Station</li>
          <li><i className="sw train" /> Train</li>
        </ul>
        </div>
      </header>

      {notices.length > 0 && (
        <div className="notices">
          {notices.map((n) => (
            <div key={n} className="notice" role="status">
              <span>{n}</span>
              <button aria-label="Dismiss" onClick={() => setNotices((xs) => xs.filter((x) => x !== n))}>×</button>
            </div>
          ))}
        </div>
      )}

      {commute.state !== 'idle' && commute.trip && line && (
        <CommuteHud line={line} status={commute} onExit={stopCommute} onReplay={() => startCommute()} onToggleFollow={toggleCommuteFollow} departLabel={formatMyt(commute.trip.departMs)} />
      )}

      {followTrip && commute.state === 'idle' && line && (
        <div className="panel followchip" role="status">
          <span className="dot live" /> Following train {line.directions[followTrip.split('-')[0]]?.headsign.replace('From ', '').replace(' to ', ' → ')}
          <span className="muted">· scroll to zoom, right/Ctrl-drag to orbit, drag to leave</span>
          <button onClick={() => followRef.current?.release()}>Stop following</button>
        </div>
      )}

      {selection && line && (
        <InfoPanel line={line} selection={selection} clockMs={clockMs} trains={trainsRef.current} onClose={() => setSelection(null)} onCommute={(patch) => { changePair(patch); setPanelOpen(true); if (isNarrow()) setSelection(null); }}
          following={followTrip} onFollow={(id) => { if (followTrip === id) followRef.current?.release(); else { if (replayRef.current?.status.state !== 'idle') { replayRef.current?.stop(); setCommute({ state: 'idle' }); } followRef.current?.follow(id, { pitchDeg: -20, range: 220 }); } }}
          onFly={(lon, lat, h) => { stopCommute(); viewer()?.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(lon, lat - 0.006, Math.max(500, h + 600)), orientation: { heading: 0, pitch: Cesium.Math.toRadians(-40), roll: 0 }, duration: 1.6 }); }} />
      )}

      <footer className="panel timebar">
        <button className="icon" onClick={togglePlay} disabled={status !== 'ready'} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
        <div className="clock">
          <strong>{clockMs ? formatMyt(clockMs, true) : '--:--:--'}</strong>
          <span>MYT · {clockMs ? mytDate(clockMs) : ''}</span>
        </div>
        <input className="slider" type="range" min={330} max={1530} step={1} value={Math.min(1530, Math.max(330, minuteOfDay))}
          onChange={(e) => { stopCommute(); setTime(dayStart + Number(e.target.value) * 60000); }} disabled={status !== 'ready'} aria-label="Time of day" />
        <input type="date" value={clockMs ? mytDate(clockMs) : ''} disabled={status !== 'ready'} aria-label="Service date"
          onChange={(e) => { if (!e.target.value) return; stopCommute(); setTime(serviceDayStart(e.target.value) + minuteOfDay * 60000); }} />
        <div className="speeds" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => <button key={s} className={s === speed ? 'on' : ''} onClick={() => changeSpeed(s)} disabled={status !== 'ready'}>{s}×</button>)}
        </div>
        <button onClick={goNow} disabled={status !== 'ready'}>Now (MYT)</button>
        <span className="count">{activeCount} trains on the line</span>
      </footer>

      {perfStats && (
        <div className="panel fpsbox" aria-live="off">
          <b>{perfStats.fps.toFixed(1)}</b> fps rendered · {perfStats.cpuMs.toFixed(1)} ms CPU/frame<br />
          {perfStats.commands} draw cmds · bldg {perfStats.buildingTiles} tiles / {(perfStats.buildingTriangles / 1000).toFixed(0)}k tris / {perfStats.buildingMB.toFixed(0)} MB<br />
          globe {perfStats.globeTiles} tiles{perfStats.heapMB ? ' · heap ' + perfStats.heapMB.toFixed(0) + ' MB' : ''} · {effective}
        </div>
      )}
      <Attribution line={line} hasIon={hasIon} />
      <div ref={credits} className="cesium-credits" />
    </div>
  );
}

function CommuteHud({ line, status, onExit, onReplay, onToggleFollow, departLabel }: { line: LineData; status: CommuteStatus; onExit: () => void; onReplay: () => void; onToggleFollow: () => void; departLabel: string }) {
  const stops = status.trip ? line.directions[status.trip.trip.directionId].stops : [];
  const nameOf = (k: number | undefined) => line.stations.find((s) => s.id === stops[k ?? -1]?.stopId)?.name ?? '';
  const from = nameOf(status.trip?.fromStop); const to = nameOf(status.trip?.toStop);
  const pct = status.totalS ? Math.min(100, ((status.elapsedS ?? 0) / status.totalS) * 100) : 0;
  const h = status.heightM ?? 0;
  const where = h < -2 ? 'In tunnel · ' + Math.round(-h) + ' m below street (approx.)' : h > 2 ? 'On viaduct · ' + Math.round(h) + ' m above street (approx.)' : 'Portal ramp · near street level';
  const mmss = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  return (
    <div className="panel hud">
      <div className="eyebrow">Ride · dep. {departLabel} · arr. {status.trip ? formatMyt(status.trip.arriveMs) : ''} MYT</div>
      <h2>{from} → {to}</h2>
      {status.state === 'arrived' ? (
        <p className="big">Arrived at {to}.</p>
      ) : (
        <>
          <p className="big">{where}</p>
          <p>{Math.round(status.speedKmh ?? 0)} km/h · next stop {status.nextStopName} · {KIND_LABEL[status.kind ?? 'elevated']}</p>
        </>
      )}
      <div className="progress"><div style={{ width: pct + '%' }} /></div>
      <div className="row between"><span>{mmss(status.elapsedS ?? 0)}</span><span>{mmss(status.totalS ?? 0)}</span></div>
      {status.state === 'playing' && (
        <div className="row follow">
          <button className={status.following ? 'on' : ''} onClick={onToggleFollow} aria-pressed={!!status.following}>{status.following ? '◉ Following train · stop' : '○ Follow train'}</button>
        </div>
      )}
      {status.state === 'playing' && <p className="muted small">{status.following ? 'Scroll/pinch to zoom, right-drag or Ctrl+drag to orbit. Drag the map to look around. Long ride? Pick 10× below.' : 'Free camera: the replay keeps running.'}</p>}
      <div className="row">
        <button onClick={onReplay}>↺ Replay (next train)</button>
        <button onClick={onExit}>Exit</button>
      </div>
    </div>
  );
}

function InfoPanel({ line, selection, clockMs, trains, onClose, onFly, following, onFollow, onCommute }: {
  line: LineData; selection: NonNullable<Selection>; clockMs: number; trains: TrainManager | null; onClose: () => void; onFly: (lon: number, lat: number, h: number) => void;
  following: string | null; onFollow: (tripId: string) => void; onCommute: (patch: Partial<CommutePair>) => void;
}) {
  if (selection.type === 'station') {
    const s = line.stations.find((x) => x.id === selection.id);
    if (!s) return null;
    const deps = nextDepartures(line, s.id, clockMs, 3);
    const byDir = Object.values(line.directions).map((d) => ({ d, times: deps.filter((x) => x.directionId === d.directionId) })).filter((x) => x.times.length);
    return (
      <aside className="panel info">
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        <div className="eyebrow">{s.id} · station {s.order + 1} of {line.stations.length}</div>
        <h2>{s.name}</h2>
        <p>{s.kind === 'underground' ? 'Underground' : 'Elevated'} · platform ≈ {Math.abs(Math.round(s.height))} m {s.height < 0 ? 'below' : 'above'} street (approx.){s.gtfs.accessible ? ' · step-free (OKU)' : ''}</p>
        <h3>Next departures (timetable)</h3>
        {byDir.length === 0 && <p className="muted">No more trains today.</p>}
        {byDir.map(({ d, times }) => (
          <div key={d.directionId} className="deps">
            <span className="muted">{d.headsign.replace('From ', '').replace(' to ', ' → ')}</span>
            <span>{times.map((t) => formatMyt(t.ms)).join(' · ')}</span>
          </div>
        ))}
        <div className="row">
          <button onClick={() => onCommute({ from: s.id })}>Start here</button>
          <button onClick={() => onCommute({ to: s.id })}>Go here</button>
        </div>
        <button onClick={() => onFly(s.lon, s.lat, s.height)}>Fly to station</button>
      </aside>
    );
  }
  const trip = trains?.activeTrips.find((t) => t.id === selection.tripId);
  if (!trip) return null;
  const dir = line.directions[trip.directionId];
  const p = progressAt(dir, (clockMs - trip.startMs) / 1000);
  const next = line.stations.find((s) => s.id === dir.stops[p.nextStop]?.stopId);
  const at = p.atStop >= 0 ? line.stations.find((s) => s.id === dir.stops[p.atStop].stopId) : null;
  return (
    <aside className="panel info">
      <button className="close" onClick={onClose} aria-label="Close">×</button>
      <div className="eyebrow">Scheduled train · started {formatMyt(trip.startMs)} MYT</div>
      <h2>{dir.headsign.replace('From ', '').replace(' to ', ' → ')}</h2>
      <p>{at ? 'Stopped at ' + at.name : 'Next stop ' + (next?.name ?? '—')} · {Math.round(p.speedKmh)} km/h</p>
      <p className="muted">{KIND_LABEL[kindAt(dir, p.index)]} · {(p.d / 1000).toFixed(1)} of {(dir.lengthM / 1000).toFixed(1)} km</p>
      <p className="muted">4-car Siemens Inspiro-style set · ~90 m</p>
      <button onClick={() => onFollow(trip.id)}>{following === trip.id ? 'Stop following' : 'Follow this train'}</button>
    </aside>
  );
}
