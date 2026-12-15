import * as Cesium from 'cesium';

/** Frame-rate cap for a camera height: trains are dots from far away, so render less often there. */
export function paceFps(baseFps: number, cameraHeightM: number): number {
  if (cameraHeightM > 15000) return Math.min(baseFps, 10);
  if (cameraHeightM > 4000) return Math.min(baseFps, 20);
  return baseFps;
}

/**
 * requestRenderMode driver. Cesium only renders when something asks (camera moves, tiles arrive, requestRender);
 * the animated trains are callback properties Cesium can't see, so while the clock runs this asks for a frame at
 * most fps times a second, and also once whenever the clock time jumps (slider, date) while paused. Paused with a
 * still camera nothing renders at all.
 */
export class RenderPacer {
  fps = 30;
  /** Force a frame every animation frame (used by the Auto quality measurement). */
  continuous = false;
  private raf = 0;
  private last = 0;
  private lastTime = new Cesium.JulianDate(-1, 0);

  constructor(viewer: Cesium.Viewer) {
    const { scene } = viewer;
    scene.requestRenderMode = true;
    scene.maximumRenderTimeChange = Number.POSITIVE_INFINITY;
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      if (viewer.isDestroyed()) return;
      const clock = viewer.clock;
      const timeMoved = !Cesium.JulianDate.equals(clock.currentTime, this.lastTime);
      if (this.continuous) { scene.requestRender(); return; }
      if (!timeMoved) return;
      const fps = clock.shouldAnimate ? paceFps(this.fps, viewer.camera.positionCartographic.height) : 60;
      if (now - this.last >= 1000 / fps - 1.5) {
        this.last = now;
        Cesium.JulianDate.clone(clock.currentTime, this.lastTime);
        scene.requestRender();
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() { cancelAnimationFrame(this.raf); }
}
