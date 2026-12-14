import * as Cesium from 'cesium';
import type { TrainManager } from './trains';

export interface FollowOptions { pitchDeg?: number; range?: number }

/**
 * Chase camera that keeps the user in control.
 *
 * While following, the camera sits in a frame attached to the train (origin at the train, +Y along its
 * heading), and each frame we carry over the camera's current offset in that frame. Cesium's normal
 * controls keep working on top of it: wheel / pinch zoom, right-drag zoom, middle-drag or Ctrl+drag tilt and
 * orbit all adjust the offset and the camera keeps riding along. A left-drag (or one-finger drag) means
 * "I want to move the map", so it ends follow mode and pans freely; "Follow train" re-engages.
 */
export class CameraFollow {
  tripId: string | null = null;
  private heading = NaN;
  private initial: FollowOptions | null = null;
  private removeFrame: Cesium.Event.RemoveCallback | null = null;
  private handler: Cesium.ScreenSpaceEventHandler;
  private downAt: Cesium.Cartesian2 | null = null;
  onChange: ((following: boolean) => void) | null = null;

  constructor(private viewer: Cesium.Viewer, private trains: TrainManager) {
    this.handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    this.handler.setInputAction((e: Cesium.ScreenSpaceEventHandler.PositionedEvent) => { this.downAt = Cesium.Cartesian2.clone(e.position); }, Cesium.ScreenSpaceEventType.LEFT_DOWN);
    this.handler.setInputAction(() => { this.downAt = null; }, Cesium.ScreenSpaceEventType.LEFT_UP);
    this.handler.setInputAction((e: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      if (!this.downAt || !this.active) return;
      if (Cesium.Cartesian2.distance(this.downAt, e.endPosition) > 6) this.release();
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
  }

  get active() { return this.tripId !== null; }

  follow(tripId: string, opts: FollowOptions = {}) {
    this.tripId = tripId;
    this.initial = opts;
    this.heading = NaN;
    if (!this.removeFrame) this.removeFrame = this.viewer.scene.preRender.addEventListener(() => this.frame());
    this.onChange?.(true);
  }

  /** Stop following and leave the camera where it is, in the normal world frame. */
  release() {
    if (!this.active) return;
    this.tripId = null;
    this.removeFrame?.();
    this.removeFrame = null;
    this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    this.onChange?.(false);
  }

  destroy() {
    this.release();
    this.handler.destroy();
  }

  private frame() {
    if (!this.tripId) return;
    if (!this.trains.has(this.tripId)) { this.release(); return; }
    const camera = this.viewer.camera;
    const pose = this.trains.poseAt(this.tripId, this.viewer.clock.currentTime);
    if (!pose) return;
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(pose.position);
    const local = Cesium.Matrix4.multiplyByPointAsVector(Cesium.Matrix4.inverseTransformation(enu, new Cesium.Matrix4()), pose.forward, new Cesium.Cartesian3());
    const target = Math.atan2(local.x, local.y);
    if (Number.isNaN(this.heading)) this.heading = target;
    let delta = target - this.heading;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    this.heading += delta * 0.08;
    // Frame attached to the train: ENU rotated so that +Y points along the (smoothed) heading.
    const frame = Cesium.Matrix4.multiply(enu, Cesium.Matrix4.fromRotation(Cesium.Matrix3.fromRotationZ(-this.heading)), new Cesium.Matrix4());
    if (this.initial) {
      const o = this.initial;
      this.initial = null;
      camera.lookAtTransform(frame, new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(o.pitchDeg ?? -18), o.range ?? 160));
    } else {
      // camera.position is expressed in the previous frame; keep the same offset in the new one.
      camera.lookAtTransform(frame, Cesium.Cartesian3.clone(camera.position));
    }
  }
}
