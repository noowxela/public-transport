import * as Cesium from 'cesium';
import { overlaps, placeLabels, type LabelItem, type PlacedLabel, type Rect, type Track } from '../lib/labels';

export interface FlagStation { id: string; name: string; position: Cesium.Cartesian3 }
export interface FlagState { from: string | null; to: string | null; selected: string | null; train: string | null }

const SVG = 'http://www.w3.org/2000/svg';
/** Time between two layouts while the camera moves; in between the labels ride along with their dots. */
const LAYOUT_MS = 140;

interface Flag {
  station: FlagStation; order: number; dot: SVGCircleElement; line: SVGPathElement; label: HTMLDivElement;
  w: number; h: number; x: number; y: number; dist: number; seen: boolean; placed: PlacedLabel | null; px: number; py: number;
  strong: boolean;
  // Last painted DOM/SVG state to avoid redundant attribute & style writes on unchanged or hidden flags
  pSeen: boolean; pOn: boolean; pR: string; pCx: string; pCy: string; pTf: string; pD: string;
}

/**
 * Station dots and name flags drawn as HTML over the map: always sharp, in the colours of the panels, and never on top
 * of one another or under a panel (anything in the map area marked data-block). They ignore the pointer so that they
 * never get in the way of dragging or zooming; the map's click handler asks hit() instead.
 */
export class MapFlags {
  private flags: Flag[];
  private svg: SVGSVGElement;
  private train: { label: HTMLDivElement; line: SVGPathElement; w: number; h: number; pOn: boolean; pTf: string; pD: string };
  private state: FlagState = { from: null, to: null, selected: null, train: null };
  private lastLayout = 0;
  private timer = 0;
  private trainAt: { x: number; y: number } | null = null;
  private remove: Cesium.Event.RemoveCallback;
  private dirty = true;
  private blockedCache: Rect[] = [];
  private blockedDirty = true;
  private lastW = 0;
  private lastH = 0;
  /** world position of the followed train's roof, set by the app every frame */
  trainPosition: Cesium.Cartesian3 | null = null;
  /** track between two stations; names keep off it where they can, and off the chosen ride most of all */
  path: (from: string, to: string) => Cesium.Cartesian3[] = () => [];
  private track: { points: Cesium.Cartesian3[]; cost: number }[] = [];

  constructor(private viewer: Cesium.Viewer, private host: HTMLElement, stations: FlagStation[]) {
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.setAttribute('aria-hidden', 'true');
    host.replaceChildren(this.svg);
    const path = () => {
      const el = this.svg.appendChild(document.createElementNS(SVG, 'path'));
      el.style.display = 'none';
      return el;
    };
    const label = (text: string) => {
      const el = document.createElement('div');
      el.className = 'flag';
      el.textContent = text;
      el.style.visibility = 'hidden';
      host.append(el);
      return el;
    };
    this.train = { line: path(), label: label(''), w: 0, h: 0, pOn: false, pTf: '', pD: '' };
    this.train.label.classList.add('train');
    const lines = stations.map(path);
    this.flags = stations.map((station, order) => {
      const dot = this.svg.appendChild(document.createElementNS(SVG, 'circle'));
      dot.style.display = 'none';
      return {
        station, order, line: lines[order], dot, label: label(station.name),
        w: 0, h: 0, x: 0, y: 0, dist: 0, seen: false, placed: null, px: 0, py: 0,
        strong: false,
        pSeen: false, pOn: false, pR: '', pCx: '', pCy: '', pTf: '', pD: '',
      };
    });
    this.measure();
    void document.fonts?.ready.then(() => this.measure());
    this.remove = viewer.scene.postRender.addEventListener(() => this.update());
  }

  set(state: FlagState) {
    const text = state.train !== this.state.train;
    this.state = state;
    const thinned = (from: string, to: string, max: number) => {
      const all = this.path(from, to); const step = Math.max(1, Math.ceil(all.length / max));
      return all.filter((_, k) => k % step === 0 || k === all.length - 1);
    };
    this.track = [{ points: thinned(this.flags[0].station.id, this.flags[this.flags.length - 1].station.id, 400), cost: 1 }];
    if (state.from && state.to) this.track.push({ points: thinned(state.from, state.to, 120), cost: 3 });
    for (const f of this.flags) {
      const on = f.station.id === state.from || f.station.id === state.to;
      const sel = f.station.id === state.selected;
      f.strong = on || sel;
      f.label.classList.toggle('on', on);
      f.label.classList.toggle('selected', sel);
      f.dot.setAttribute('class', on ? 'on' : sel ? 'selected' : '');
    }
    if (text) this.train.label.textContent = state.train ?? '';
    this.blockedDirty = true;
    this.measure();
  }

  /** Station under a point of the map (its flag or its dot). */
  hit(x: number, y: number): string | null {
    const spot = { x, y, w: 0, h: 0 };
    for (const f of this.flags) if (f.seen && f.placed && overlaps(spot, this.boxOf(f), 2)) return f.station.id;
    for (const f of this.flags) if (f.seen && Math.hypot(f.x - x, f.y - y) < 14) return f.station.id;
    return null;
  }

  destroy() {
    this.remove();
    window.clearTimeout(this.timer);
    this.host.replaceChildren();
  }

  private measure() {
    for (const f of this.flags) { f.w = f.label.offsetWidth; f.h = f.label.offsetHeight; }
    this.train.w = this.train.label.offsetWidth; this.train.h = this.train.label.offsetHeight;
    this.dirty = true;
    this.blockedDirty = true;
    this.viewer.scene.requestRender();
  }

  private boxOf(f: Flag): Rect { return { x: f.placed!.left + f.x - f.px, y: f.placed!.top + f.y - f.py, w: f.w, h: f.h }; }

  private update() {
    if (this.viewer.isDestroyed()) return;
    const { scene, camera } = this.viewer;
    const w = scene.canvas.clientWidth; const h = scene.canvas.clientHeight;
    if (w !== this.lastW || h !== this.lastH) { this.lastW = w; this.lastH = h; this.blockedDirty = true; }
    // riding along: the next stations; over the city: this part of town; from high up: the whole line
    const up = camera.positionCartographic.height;
    const reach = Math.max(1800, Math.min(7000, up * 10), up * 2.6);
    const { from, to, train } = this.state;
    const camPos = camera.positionWC;
    let count = 0;
    for (const f of this.flags) {
      f.dist = Cesium.Cartesian3.distance(camPos, f.station.position);
      const always = !train && (f.station.id === from || f.station.id === to);
      const p = f.dist < reach || always ? Cesium.SceneTransforms.worldToWindowCoordinates(scene, f.station.position, scratch) : undefined;
      f.seen = !!p && p.x > -10 && p.y > -10 && p.x < w + 10 && p.y < h + 10;
      if (p && f.seen) { f.x = p.x; f.y = p.y; count++; }
    }
    const t = this.trainPosition && this.state.train ? Cesium.SceneTransforms.worldToWindowCoordinates(scene, this.trainPosition, scratch) : undefined;
    this.trainAt = t ? { x: t.x, y: t.y } : null;

    const now = performance.now();
    if (this.dirty || now - this.lastLayout > LAYOUT_MS) this.layout(w, h, now);
    else {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => { if (!this.viewer.isDestroyed()) { this.layout(w, h, performance.now()); this.paint(count); } }, LAYOUT_MS + 20);
    }
    this.paint(count);
  }

  private trainBox(): Rect | null {
    const t = this.trainAt;
    return t ? { x: t.x - this.train.w / 2, y: t.y - 44 - this.train.h, w: this.train.w, h: this.train.h } : null;
  }

  private readBlocked(): Rect[] {
    if (!this.blockedDirty) return this.blockedCache;
    this.blockedDirty = false;
    const area = this.host.getBoundingClientRect();
    const out: Rect[] = [];
    const nodes = this.host.parentElement?.querySelectorAll('[data-block]');
    if (nodes) {
      for (let i = 0; i < nodes.length; i++) {
        const r = nodes[i].getBoundingClientRect();
        if (r.width > 0) out.push({ x: r.left - area.left, y: r.top - area.top, w: r.width, h: r.height });
      }
    }
    this.blockedCache = out;
    return out;
  }

  private layout(w: number, h: number, now: number) {
    this.lastLayout = now;
    this.dirty = false;
    window.clearTimeout(this.timer);
    const baseBlocked = this.readBlocked();
    const train = this.trainBox();
    const blocked = train ? [...baseBlocked, train] : baseBlocked;
    const { from, to, selected } = this.state;
    const ends = this.flags.filter((f) => f.station.id === from || f.station.id === to).map((f) => f.order);
    const minEnd = ends.length === 2 ? Math.min(ends[0], ends[1]) : -1;
    const maxEnd = ends.length === 2 ? Math.max(ends[0], ends[1]) : -1;
    const items: LabelItem[] = [];
    const previous = new Map<string, number>();
    const lastIdx = this.flags.length - 1;
    for (const f of this.flags) {
      if (f.placed) previous.set(f.station.id, f.placed.slot);
      if (!f.seen) continue;
      const isEnd = ends.includes(f.order);
      const riding = ends.length === 2 && f.order > minEnd && f.order < maxEnd;
      items.push({
        id: f.station.id, x: f.x, y: f.y, w: f.w, h: f.h,
        priority: (f.station.id === selected ? 400 : isEnd ? 300 : riding ? 200 : f.order === 0 || f.order === lastIdx ? 120 : 100) - f.dist / 1000,
        must: f.station.id === selected || isEnd,
      });
    }
    const max = Math.max(5, Math.min(15, Math.round((w * h) / 68000)));
    const placed = new Map(placeLabels(items, { x: 0, y: 0, w, h }, blocked, max, previous, this.drawnTrack(w, h)).map((p) => [p.id, p]));
    for (const f of this.flags) { f.placed = placed.get(f.station.id) ?? null; f.px = f.x; f.py = f.y; }
  }

  /** The track as it lies in the picture now. */
  private drawnTrack(w: number, h: number): Track[] {
    const out: Track[] = [];
    const scene = this.viewer.scene;
    for (const { points, cost } of this.track) {
      let hasLast = false;
      let lx = 0; let ly = 0;
      for (let i = 0; i < points.length; i++) {
        const at = Cesium.SceneTransforms.worldToWindowCoordinates(scene, points[i], scratch);
        if (at) {
          if (hasLast && Math.max(at.x, lx) > 0 && Math.min(at.x, lx) < w && Math.max(at.y, ly) > 0 && Math.min(at.y, ly) < h) {
            out.push({ line: [lx, ly, at.x, at.y], cost });
          }
          lx = at.x; ly = at.y; hasLast = true;
        } else {
          hasLast = false;
        }
      }
    }
    return out;
  }

  private paint(count: number) {
    const small = count > 14;
    for (const f of this.flags) {
      if (f.seen !== f.pSeen) {
        f.pSeen = f.seen;
        f.dot.style.display = f.seen ? '' : 'none';
      }
      if (f.seen) {
        const cx = f.x.toFixed(1);
        const cy = f.y.toFixed(1);
        const r = f.strong ? '7.5' : small ? '4' : '5.5';
        if (cx !== f.pCx) { f.pCx = cx; f.dot.setAttribute('cx', cx); }
        if (cy !== f.pCy) { f.pCy = cy; f.dot.setAttribute('cy', cy); }
        if (r !== f.pR) { f.pR = r; f.dot.setAttribute('r', r); }
      }
      const on = f.seen && !!f.placed;
      if (on !== f.pOn) {
        f.pOn = on;
        f.label.style.visibility = on ? 'visible' : 'hidden';
        f.line.style.display = on ? '' : 'none';
      }
      if (!on) continue;
      const dx = f.x - f.px; const dy = f.y - f.py;
      const tf = `translate(${(f.placed!.left + dx).toFixed(1)}px, ${(f.placed!.top + dy).toFixed(1)}px)`;
      const d = `M${f.x.toFixed(1)} ${f.y.toFixed(1)}L${(f.placed!.ax + dx).toFixed(1)} ${(f.placed!.ay + dy).toFixed(1)}`;
      if (tf !== f.pTf) { f.pTf = tf; f.label.style.transform = tf; }
      if (d !== f.pD) { f.pD = d; f.line.setAttribute('d', d); }
    }
    const box = this.trainBox();
    const tOn = !!box;
    if (tOn !== this.train.pOn) {
      this.train.pOn = tOn;
      this.train.label.style.visibility = tOn ? 'visible' : 'hidden';
      this.train.line.style.display = tOn ? '' : 'none';
    }
    if (box) {
      const tf = `translate(${box.x.toFixed(1)}px, ${box.y.toFixed(1)}px)`;
      const d = `M${this.trainAt!.x.toFixed(1)} ${this.trainAt!.y.toFixed(1)}V${(box.y + box.h).toFixed(1)}`;
      if (tf !== this.train.pTf) { this.train.pTf = tf; this.train.label.style.transform = tf; }
      if (d !== this.train.pD) { this.train.pD = d; this.train.line.setAttribute('d', d); }
    }
  }
}
const scratch = new Cesium.Cartesian2();
