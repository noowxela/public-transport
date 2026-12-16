import * as Cesium from 'cesium';

export interface PerfSnapshot {
  /** frames Cesium actually rendered per second (requestRenderMode: low when idle is good) */
  fps: number;
  /** main-thread time inside scene.render per frame (ms; GPU time is not included) */
  cpuMs: number;
  /** draw commands in the last frame */
  commands: number;
  buildingTiles: number;
  buildingTriangles: number;
  buildingMB: number;
  globeTiles: number;
  heapMB: number | null;
}

/** Counts rendered frames and per-frame cost; read by the ?fps=1 overlay and the Auto quality step. */
export class PerfMonitor {
  private renders = 0;
  private cpu = 0;
  private start = performance.now();
  private t = 0;
  private lastCommands = 0;
  private removers: (() => void)[] = [];

  constructor(private viewer: Cesium.Viewer, private buildings: Cesium.Cesium3DTileset | null) {
    const s = viewer.scene;
    this.removers.push(s.preRender.addEventListener(() => { this.t = performance.now(); }));
    this.removers.push(s.postRender.addEventListener(() => {
      this.renders++;
      this.cpu += performance.now() - this.t;
      // frameState is not public API; only used for this diagnostic number.
      this.lastCommands = (s as unknown as { _frameState?: { commandList?: unknown[] } })._frameState?.commandList?.length ?? 0;
    }));
  }

  /** Stats since the previous call (or construction). */
  sample(): PerfSnapshot {
    const now = performance.now();
    const secs = Math.max(0.001, (now - this.start) / 1000);
    const st = (this.buildings as unknown as { _statistics?: { selected?: number; numberOfTrianglesSelected?: number } } | null)?._statistics;
    const surface = (this.viewer.scene.globe as unknown as { _surface?: { _tilesToRender?: unknown[] } })._surface;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const snap: PerfSnapshot = {
      fps: this.renders / secs,
      cpuMs: this.renders ? this.cpu / this.renders : 0,
      commands: this.lastCommands,
      buildingTiles: st?.selected ?? 0,
      buildingTriangles: st?.numberOfTrianglesSelected ?? 0,
      buildingMB: this.buildings ? this.buildings.totalMemoryUsageInBytes / 1048576 : 0,
      globeTiles: surface?._tilesToRender?.length ?? 0,
      heapMB: mem ? mem.usedJSHeapSize / 1048576 : null,
    };
    this.renders = 0; this.cpu = 0; this.start = now;
    return snap;
  }

  destroy() { for (const r of this.removers) r(); }
}
