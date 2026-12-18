import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import type { LineData } from './lib/types';
import { formatMyt, fullDate, mytDate, serviceDayStart, servicesOn, tripsInWindow, MYT_OFFSET_MS } from './lib/schedule';
import { nightFactor, solarPosition } from './lib/sun';
import { featuredView, rideView, stationView, tunnelView, wholeLineView, SKYLINE, type Panels, type View } from './lib/views';
import { changeCommute, loadCommute, resolveCommute, saveCommute, type CommutePair } from './lib/commutePref';
import { createViewer, setSeeThrough, initialQuality, saveQuality, savedAutoQuality, saveAutoQuality, type ViewerSetup } from './cesium/viewer';
import { cameraFor } from './cesium/views';
import { autoStep, type Quality, type QualityChoice } from './cesium/environment';
import { buildGeometry, drawLine, offsetUp } from './cesium/lineLayer';
import { RouteLayer } from './cesium/route';
import { ViaductLayer } from './cesium/viaduct';
import { TrainManager, tripIdFromEntityId } from './cesium/trains';
import { CameraFollow } from './cesium/follow';
import { CommuteReplay, type CommuteStatus } from './cesium/commute';
import { MapFlags } from './cesium/flags';
import { PerfMonitor, type PerfSnapshot } from './cesium/perfMonitor';
import { useMedia, useSize } from './components/useSize';
import { TimeBox } from './components/TimeBox';
import { MapOptions, ViewButtons, type ViewName } from './components/MapControls';
import { Credits } from './components/Credits';
import { LineStrip } from './components/LineStrip';
import { RideStrip } from './components/RideStrip';
import { RideChooser, RideStatus, StationCard, TrainCard } from './components/RidePanel';
import { CloseIcon } from './components/icons';
import { FEATURED } from './lib/stationModel';

type Selection = { type: 'station'; id: string } | { type: 'train'; tripId: string } | null;

/** Small maps get a folded clock and one options button. Must match the media queries in styles.css. */
const PHONE = '(max-width: 759px), (max-height: 520px)';
const params = new URLSearchParams(location.search);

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
    return { ms: serviceDayStart(mytDate(now)) + 8 * 3600 * 1000, note: 'No trains run between 00:30 and 06:00, so the map starts at 08:00.' };
  }
  return { ms: now };
}

export default function App() {
  const stage = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const flagHost = useRef<HTMLDivElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const setupRef = useRef<ViewerSetup | null>(null);
  const trainsRef = useRef<TrainManager | null>(null);
  const replayRef = useRef<CommuteReplay | null>(null);
  const followRef = useRef<CameraFollow | null>(null);
  const routeRef = useRef<RouteLayer | null>(null);
  const flagsRef = useRef<MapFlags | null>(null);
  const lineRef = useRef<LineData | null>(null);
  const pairRef = useRef<CommutePair | null>(null);
  const viewRef = useRef<ViewName | null>('ride');
  /** Street height (m above the ellipsoid) at each station, once the terrain has been sampled. */
  const groundRef = useRef<Record<string, number>>({});

  const [line, setLine] = useState<LineData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  /** the viewer exists and tiles are coming in; the line still needs its terrain heights */
  const [mapUp, setMapUp] = useState(false);
  const [error, setError] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [hasIon, setHasIon] = useState(false);
  const [clockMs, setClockMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(Number(params.get('speed')) || 1);
  const [view, setViewState] = useState<ViewName | null>('ride');
  /** "See through the ground" switched on by the user or by the tunnel view */
  const [seeThrough, setSeeThroughState] = useState(false);
  /** the followed train is under the street, which needs a see-through ground of its own */
  const [trainUnder, setTrainUnder] = useState(false);
  const [followTrip, setFollowTrip] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [commute, setCommute] = useState<CommuteStatus>({ state: 'idle' });
  const [pair, setPair] = useState<CommutePair | null>(null);
  const [quality, setQuality] = useState<QualityChoice>(() => initialQuality(params.get('quality')));
  const qualityRef = useRef(quality);
  /** the preset actually in use (Auto resolves to one of these) */
  const [effective, setEffective] = useState<Quality | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [perfStats, setPerfStats] = useState<PerfSnapshot | null>(null);
  const [timeOpen, setTimeOpen] = useState(false);
  const phone = useMedia(PHONE);
  const stageSize = useSize(stage);

  const ready = status === 'ready';
  const riding = commute.state !== 'idle' && !!commute.trip;
  const addNotice = useCallback((n: string) => setNotices((xs) => (xs.includes(n) ? xs : [...xs, n])), []);
  const setView = (v: ViewName | null) => { viewRef.current = v; setViewState(v); };

  /** Size of the map and of the boxes over it. The clock counts at full height: during a ride it is folded. */
  const panels = (): Panels => {
    const el = stage.current!; const area = el.getBoundingClientRect();
    const box = (selector: string) => { const r = el.querySelector(selector)?.getBoundingClientRect(); return r?.width ? { x: r.left - area.left, y: r.top - area.top, w: r.width, h: r.height } : null; };
    const clock = box('.chip') ?? box('.timebox');
    if (clock && clock.w > 200) clock.h = Math.max(clock.h, 202);
    const h = Math.max(1, el.clientHeight);
    const foot = h - (box(box('.chip') ? '.credits' : '.controls')?.y ?? h - 60);
    return { w: Math.max(1, el.clientWidth), h, sign: box('.sign'), clock, foot };
  };
  const portrait = () => { const { w, h } = panels(); return w / h < 1.15; };
  const viewFor = (v: ViewName): View | null => {
    const l = lineRef.current; const p = pairRef.current;
    if (!l || !p) return null;
    if (v === 'featured') { const id = FEATURED[l.id]; return id ? featuredView(l, id, portrait(), groundRef.current[id]) : null; }
    return v === 'ride' ? rideView(l, p.from, p.to, portrait()) : v === 'line' ? wholeLineView(l) : tunnelView(l);
  };

  // Boot: viewer, data, geometry, trains.
  useEffect(() => {
    let cancelled = false;
    let destroy = () => {};
    (async () => {
      try {
        const token = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim() || undefined;
        const res = await fetch(import.meta.env.BASE_URL + 'data/lines/kajang/line.json');
        if (!res.ok) throw new Error('the line data did not load (HTTP ' + res.status + ')');
        const data = (await res.json()) as LineData;
        if (cancelled || !container.current || !credits.current) return;
        // The panel works from the timetable alone, so show it while the map is still loading.
        const start = initialTime();
        if (start.note) addNotice(start.note);
        const p0 = resolveCommute(data, params, loadCommute(data.id));
        lineRef.current = data; pairRef.current = p0;
        setClockMs(start.ms); setPair(p0); setLine(data);

        const setup = await createViewer(container.current, credits.current, token);
        if (cancelled) { setup.viewer.destroy(); return; }
        setupRef.current = setup;
        const { viewer } = setup;
        let viaduct: ViaductLayer | null = null;
        destroy = () => {
          flagsRef.current?.destroy(); followRef.current?.destroy(); trainsRef.current?.destroy(); routeRef.current?.destroy(); viaduct?.destroy(); setup.env.destroy(); setup.city?.destroy();
          if (!viewer.isDestroyed()) viewer.destroy();
        };
        setup.onRenderError = addNotice;
        const q0 = qualityRef.current;
        const start0: Quality = q0 === 'auto' ? savedAutoQuality() ?? 'balanced' : q0;
        setup.env.setQuality(start0);
        setEffective(start0);
        setHasIon(setup.hasIon);
        setup.warnings.forEach(addNotice);
        if (!setup.hasIon) addNotice('No Cesium ion token, so this is a flat map without terrain or 3D buildings. Set VITE_CESIUM_ION_TOKEN to get them.');
        viewer.clock.clockStep = Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER;
        viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(start.ms));
        viewer.clock.multiplier = speed;
        const featured = data.stations.find((x) => x.id === FEATURED[data.id]);
        if (featured) setup.env.setFocus(featured.lon, featured.lat);
        const asked = params.get('view')?.toLowerCase();
        const first: ViewName = asked === 'underground' ? 'tunnels' : asked === 'line' ? 'line'
          : featured && (asked === featured.id.toLowerCase() || asked === featured.name.toLowerCase()) ? 'featured' : 'ride';
        setView(first);
        viewer.camera.setView(cameraFor(viewFor(first)!, panels()));
        if (first === 'tunnels') setSeeThroughState(true);
        setMapUp(true);

        const geo = await buildGeometry(viewer, data);
        if (cancelled) return;
        groundRef.current = geo.stationGround;
        // the close view was aimed at a guessed street height; aim it again at the real one
        if (viewRef.current === 'featured') viewer.camera.setView(cameraFor(viewFor('featured')!, panels()));
        // Drawn in this order within the opaque pass: viaduct, route line, trains (see route.ts).
        const base = viewer.scene.primitives.add(new Cesium.PrimitiveCollection(), 0) as Cesium.PrimitiveCollection;
        drawLine(viewer, data, geo);
        viaduct = new ViaductLayer(viewer, data, geo, import.meta.env.BASE_URL + 'textures/concrete.png', base);
        const route = new RouteLayer(data, geo);
        base.add(route.root);
        route.setRide(p0.from, p0.to);
        routeRef.current = route;
        const trains = new TrainManager(viewer, data, geo, import.meta.env.BASE_URL + 'models/');
        trains.update(start.ms, true);
        trainsRef.current = trains;
        const applyPreset = (st: typeof setup.env.settings) => {
          trains.nearM = st.trainNearM;
          if (viaduct) { viaduct.showM = st.detailShowM; viaduct.loadM = st.detailLoadM; }
          route.setNear(st.detailShowM * 0.9);
          viewer.scene.requestRender();
        };
        setup.env.listeners.push(applyPreset);
        applyPreset(setup.env.settings);
        viewer.scene.preRender.addEventListener(() => {
          route.setNight(setup.env.night > 0.5);
          route.setCameraHeight(viewer.camera.positionCartographic.height);
          trains.setNight(setup.env.night);
        });

        const stops = data.directions['0'].stops;
        const flags = new MapFlags(viewer, flagHost.current!, data.stations.map((s) => ({ id: s.id, name: s.name, position: geo.centre[stops.find((q) => q.stopId === s.id)!.i] })));
        flagsRef.current = flags;
        flags.path = (a, b) => { const i = stops.find((q) => q.stopId === a)?.i ?? 0; const j = stops.find((q) => q.stopId === b)?.i ?? 0; return geo.centre.slice(Math.min(i, j), Math.max(i, j) + 1); };
        const follow = new CameraFollow(viewer, trains);
        follow.onChange = () => setFollowTrip(follow.tripId);
        follow.onUnder = setTrainUnder;
        follow.onTrain = (at, shot) => {
          setup.city?.setClearView(shot);
          flags.trainPosition = at && offsetUp(at, 4);
        };
        followRef.current = follow;
        const replay = new CommuteReplay(viewer, data, trains, follow);
        replay.onEnd = () => setPlaying(false);
        replayRef.current = replay;

        const { canvas } = viewer.scene;
        viewer.screenSpaceEventHandler.setInputAction((e: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
          const flag = flags.hit(e.position.x, e.position.y);
          if (flag) { setSelection({ type: 'station', id: flag }); return; }
          const picked = viewer.scene.pick(e.position);
          const id: string | undefined = picked?.id instanceof Cesium.Entity ? picked.id.id : undefined;
          const tripId = id ? tripIdFromEntityId(id) : null;
          if (id && /^(station|roof|platform-?1|fascia-?1|entrance|shaft|part\d+):/.test(id)) setSelection({ type: 'station', id: id.split(':').pop()! });
          else if (tripId) setSelection({ type: 'train', tripId });
          else setSelection(null);
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
        // Moving the map by hand leaves the chosen view; hovering a flag shows that it can be clicked.
        let down: { x: number; y: number } | null = null;
        canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
        canvas.addEventListener('pointermove', (e) => {
          if (e.buttons && down) { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) setView(null); return; }
          const r = canvas.getBoundingClientRect();
          canvas.style.cursor = flags.hit(e.clientX - r.left, e.clientY - r.top) ? 'pointer' : '';
        });
        canvas.addEventListener('wheel', () => setView(null), { passive: true });

        if (params.get('debug') === '1') Object.assign(window, { __pt: { viewer, trains, replay, follow, route, flags, data, Cesium, env: setup.env, city: setup.city, viaduct, pacer: setup.pacer, perf: setup.perf } });
        setStatus('ready');
        if (params.get('commute') === '1') startRideRef.current?.();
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
      if (!v || v.isDestroyed() || !trainsRef.current) return;
      setClockMs(Cesium.JulianDate.toDate(v.clock.currentTime).getTime());
      setPlaying(v.clock.shouldAnimate);
      if (replayRef.current) setCommute((c) => (c.state === 'idle' && replayRef.current!.status.state === 'idle' ? c : { ...replayRef.current!.status }));
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => { if (ready && setupRef.current) setSeeThrough(setupRef.current, seeThrough || trainUnder, seeThrough); }, [ready, seeThrough, trainUnder]);

  // A chosen view keeps its framing when the window changes size or the phone turns.
  useEffect(() => {
    const v = setupRef.current?.viewer; const shown = viewRef.current;
    if (!v || v.isDestroyed() || !shown || followRef.current?.active || !stageSize.w) return;
    const target = viewFor(shown);
    v.resize();
    if (target) { v.camera.cancelFlight(); v.camera.setView(cameraFor(target, panels())); v.scene.requestRender(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageSize.w, stageSize.h]);

  const setTime = (ms: number) => {
    const v = setupRef.current?.viewer; if (!v) return;
    v.clock.currentTime = Cesium.JulianDate.fromDate(new Date(ms));
    trainsRef.current?.update(ms);
    setClockMs(ms);
  };
  const jumpTo = (ms: number) => { leaveRide(); setTime(ms); };
  const togglePlay = () => { const v = setupRef.current?.viewer; if (v) { v.clock.shouldAnimate = !v.clock.shouldAnimate; setPlaying(v.clock.shouldAnimate); } };
  const changeSpeed = (s: number) => { setSpeed(s); const v = setupRef.current?.viewer; if (v) v.clock.multiplier = s; };
  const goNow = () => { jumpTo(Date.now()); changeSpeed(1); const v = setupRef.current?.viewer; if (v) v.clock.shouldAnimate = true; };

  const flyTo = (v: View) => {
    const s = setupRef.current; if (!s) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pose = cameraFor(v, panels());
    if (still) s.viewer.camera.setView(pose); else s.viewer.camera.flyTo({ ...pose, duration: 1.8 });
  };
  /** Stop riding or following and go to one of the fixed views. */
  const goTo = (name: ViewName) => {
    leaveRide();
    setSeeThroughState(name === 'tunnels');
    setView(name);
    const v = viewFor(name); if (v) flyTo(v);
  };

  const changePair = (patch: Partial<CommutePair>) => {
    const l = lineRef.current; if (!pairRef.current || !l) return;
    const next = changeCommute(pairRef.current, patch);
    pairRef.current = next; setPair(next); saveCommute(l.id, next);
    setSelection(null);
    routeRef.current?.setRide(next.from, next.to);
    goTo('ride');
  };
  /** Ride the first train of the chosen pair leaving at/after fromMs (default: the map clock). */
  const startRide = (fromMs?: number) => {
    const s = setupRef.current; const r = replayRef.current; const p = pairRef.current; if (!s || !r || !p) return;
    setSelection(null); setSeeThroughState(false); setView(null);
    const trip = r.start(fromMs ?? Cesium.JulianDate.toDate(s.viewer.clock.currentTime).getTime(), p.from, p.to, 1);
    if (!trip) { addNotice('No train for this ride in the next three days of the timetable.'); return; }
    setCommute({ ...r.status });
    setSpeed(1); setPlaying(true);
  };
  const startRideRef = useRef(startRide);
  startRideRef.current = startRide;
  function leaveRide() {
    if (replayRef.current?.status.state !== 'idle') replayRef.current?.stop();
    followRef.current?.release();
    setCommute({ state: 'idle' });
  }
  const endRide = () => { const v = setupRef.current?.viewer; if (v) { v.clock.shouldAnimate = true; setPlaying(true); } goTo('ride'); };
  const follow = (tripId: string) => {
    if (riding && commute.trip!.trip.id !== tripId) leaveRide();
    setView(null); setSeeThroughState(false);
    followRef.current?.follow(tripId);
  };
  const openStation = useCallback((id: string) => {
    setSelection({ type: 'station', id });
    showStationRef.current(id);
  }, []);
  const showStation = (id: string) => {
    const l = lineRef.current; if (!l || !trainsRef.current) return;
    if (replayRef.current?.status.state !== 'idle') return; // looking something up must not end the ride
    followRef.current?.release();
    setView(null);
    flyTo(stationView(l, id, portrait()));
  };
  const showStationRef = useRef(showStation);
  showStationRef.current = showStation;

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
    if (params.get('fps') !== '1' || !ready) return;
    const s = setupRef.current; if (!s) return;
    const mon = new PerfMonitor(s.viewer, s.buildings);
    const id = window.setInterval(() => setPerfStats(mon.sample()), 1000);
    return () => { window.clearInterval(id); mon.destroy(); };
  }, [ready]);

  const expired = useMemo(() => !!line && clockMs > 0 && servicesOn(line, mytDate(clockMs)).expired, [line, clockMs]);
  useEffect(() => {
    if (line && expired) addNotice('This timetable ended on ' + fullDate(line.service.feedEnd) + '. Later dates show the usual weekday and weekend pattern.');
  }, [line, expired, addNotice]);

  const minute = Math.floor(clockMs / 60000) * 60000;
  const around = useMemo(() => (line && minute ? tripsInWindow(line, minute, minute + 60000) : []), [line, minute]);
  const trips = around.filter((t) => t.startMs <= clockMs && t.endMs >= clockMs);
  const theme = nightFactor(solarPosition(clockMs || Date.now(), SKYLINE.lat, SKYLINE.lon).elevation) > 0.5 ? 'night' : 'day';

  // What the flags on the map say.
  const station = selection?.type === 'station' ? selection.id : null;
  const followed = followTrip && line ? followTrip.split('-')[0] : null;
  const trainText = !followTrip || !line ? null
    : riding && commute.trip ? (phone ? 'Your train' : 'Your train, ' + formatMyt(commute.trip.departMs) + ' to ' + line.stations.find((s) => s.id === pair?.to)?.name)
      : 'Train to ' + line.stations.find((s) => s.id === line.directions[followed!]?.stops.at(-1)?.stopId)?.name;
  useEffect(() => { if (ready && pair) flagsRef.current?.set({ from: pair.from, to: pair.to, selected: station, train: trainText }); }, [ready, pair, station, trainText]);

  const train = selection?.type === 'train' ? around.find((t) => t.id === selection.tripId) ?? trainsRef.current?.activeTrips.find((t) => t.id === selection.tripId) : undefined;
  const stationData = station && line ? line.stations.find((s) => s.id === station) : undefined;
  const featuredName = line ? line.stations.find((x) => x.id === FEATURED[line.id])?.name : undefined;
  const options = <MapOptions featured={featuredName} quality={quality} effective={effective} measuring={autoBusy} seeThrough={seeThrough} view={view} disabled={!ready} onQuality={changeQuality} onSeeThrough={setSeeThroughState} onView={goTo} />;

  return (
    <div className="app" data-theme={theme} data-riding={commute.state === 'playing' || undefined}>
      <div className="stage" ref={stage}>
        <div ref={container} className="globe" />
        <div ref={flagHost} className="flags" />

        <header className="sign" data-block>
          <span className="code" aria-hidden="true">KG</span>
          <div><h1>Kajang Line <span lang="zh-Hans">加影线</span></h1>{line && <p>{line.stats.stations} stations, {Math.round(line.stats.undergroundKm)} km in tunnel</p>}</div>
        </header>

        {line && clockMs > 0 && (
          <div className="clock">
            {phone && <button className="box chip" aria-expanded={timeOpen} aria-label={'Time, ' + formatMyt(clockMs)} onClick={() => setTimeOpen(!timeOpen)} data-block>{formatMyt(clockMs)}</button>}
            {(!phone || timeOpen) && <TimeBox line={line} clockMs={clockMs} playing={playing} speed={speed} compact={riding && !phone} disabled={!ready} onPlay={togglePlay} onSpeed={changeSpeed} onTime={jumpTo} onNow={goNow} />}
          </div>
        )}

        {notices.length > 0 && (
          <div className="notices" data-block>
            {notices.map((n) => (
              <div key={n} role="status"><p>{n}</p><button className="icon" aria-label="Close message" onClick={() => setNotices((xs) => xs.filter((q) => q !== n))}><CloseIcon /></button></div>
            ))}
          </div>
        )}

        <div className="controls" data-block>
          {followTrip ? <button className="box following" aria-pressed="true" onClick={() => followRef.current?.release()}>Following the train</button>
            : commute.state === 'playing' ? <button className="box" aria-pressed="false" onClick={() => replayRef.current?.refollow()}>Follow the train</button>
              : !riding && !phone && <ViewButtons view={view} disabled={!ready} featured={featuredName} onView={goTo} />}
          {options}
        </div>
        <Credits line={line} hasIon={hasIon} cesium={credits} />

        {status !== 'ready' && (
          <div className={'loading' + (status === 'loading' && mapUp ? ' small' : '')} role="status">{status === 'loading' ? (mapUp ? 'Placing the line on the map' : 'Loading the map') : 'The map could not start: ' + error.replace(/\.+$/, '') + '. Reload the page, or try another browser.'}</div>
        )}
        {perfStats && (
          <div className="fpsbox" aria-live="off">
            <b>{perfStats.fps.toFixed(1)}</b> fps, {perfStats.cpuMs.toFixed(1)} ms CPU per frame, {effective}<br />
            {perfStats.commands} draw commands, globe {perfStats.globeTiles} tiles<br />
            buildings {perfStats.buildingTiles} tiles, {(perfStats.buildingTriangles / 1000).toFixed(0)}k triangles, {perfStats.buildingMB.toFixed(0)} MB{perfStats.heapMB ? ', heap ' + perfStats.heapMB.toFixed(0) + ' MB' : ''}
          </div>
        )}
      </div>

      <div className="band">
        {line && pair && clockMs > 0 && (
          <>
            {stationData ? <StationCard line={line} station={stationData} clockMs={clockMs} disabled={!ready || riding} onClose={() => setSelection(null)} onUse={changePair} onFly={() => showStation(stationData.id)} />
              : train ? <TrainCard line={line} trip={train} clockMs={clockMs} following={followTrip === train.id} onClose={() => setSelection(null)} onFollow={() => (followTrip === train.id ? followRef.current?.release() : follow(train.id))} />
                : riding ? <RideStatus line={line} ride={commute.trip!} status={commute} clockMs={clockMs} onEnd={endRide} onNext={startRide} />
                  : <RideChooser line={line} pair={pair} clockMs={clockMs} disabled={!ready} onChange={changePair} onRide={startRide} />}
            {riding ? <RideStrip line={line} ride={commute.trip!} clockMs={clockMs} /> : <LineStrip line={line} pair={pair} clockMs={clockMs} trips={trips} selected={station} onStation={openStation} />}
          </>
        )}
      </div>
    </div>
  );
}
