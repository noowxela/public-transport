import * as Cesium from 'cesium';
import { bearing, fieldOfView, lens, offAxis, turn } from '../lib/fit';
import { TRAIN_LENGTH } from '../lib/track';
import { SKYLINE } from '../lib/views';
import type { Shot } from './clearView';
import type { TrainManager } from './trains';

/** Where the camera sits relative to the train, on the viaduct and in a tunnel (looking down through the ground). */
const SHOT = {
  open: { pitch: -8, range: 175, lift: 9 },
  under: { pitch: -28, range: 200, lift: 2 },
};
/** Half the width of the picture at the train is at least this many metres, so that a narrow map steps back. */
const HALF_WIDTH_M = 75;
/** Seconds for the flight from the current view to the train. */
const FLIGHT_S = 1.9;
/** The view turns towards the skyline at most this fast (degrees per second at 1x). */
const TURN_RATE = 14;
/** Smallest angle between the view and the track, so that the train shows its side and not just its nose. */
const SIDE_ON = 32;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);

/**
 * Chase camera that keeps the user in control.
 *
 * The camera sits in a frame that travels with the train and is turned so that the city skyline stands behind it. Each
 * frame carries over the camera's own offset, so Cesium's normal controls keep working on top: wheel / pinch zoom,
 * right-drag zoom, middle-drag or Ctrl+drag tilt and orbit. A left-drag (or one-finger drag) means "I want to move the
 * map", so it ends follow mode and pans freely.
 */
export class CameraFollow {
  tripId: string | null = null;
  /** the train being followed is under the street */
  under = false;
  onChange: (() => void) | null = null;
  onUnder: ((under: boolean) => void) | null = null;
  /** called every frame with the train's position and what to keep in sight, and with null when following ends */
  onTrain: ((position: Cesium.Cartesian3 | null, shot: Shot | null) => void) | null = null;

  private heading = NaN;
  private side = 0;
  private shot = { ...SHOT.open };
  private fresh = false;
  private flight: { start: number; position: Cesium.Cartesian3; direction: Cesium.Cartesian3; up: Cesium.Cartesian3; offset: Cesium.Cartesian3 } | null = null;
  private last = 0;
  private removeFrame: Cesium.Event.RemoveCallback | null = null;
  private handler: Cesium.ScreenSpaceEventHandler;
  private downAt: Cesium.Cartesian2 | null = null;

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

  follow(tripId: string) {
    const { camera } = this.viewer;
    if (this.active) camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    this.tripId = tripId;
    this.heading = NaN;
    this.side = 0;
    this.fresh = true;
    this.last = performance.now();
    camera.cancelFlight();
    this.flight = reducedMotion() ? null : {
      start: this.last, offset: new Cesium.Cartesian3(),
      position: Cesium.Cartesian3.clone(camera.positionWC), direction: Cesium.Cartesian3.clone(camera.directionWC), up: Cesium.Cartesian3.clone(camera.upWC),
    };
    if (!this.removeFrame) this.removeFrame = this.viewer.scene.preRender.addEventListener(() => this.frame());
    this.viewer.scene.requestRender();
    this.onChange?.();
  }

  /** Stop following and leave the camera where it is, in the normal world frame. */
  release() {
    if (!this.active) return;
    this.tripId = null;
    this.flight = null;
    this.removeFrame?.();
    this.removeFrame = null;
    this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    this.onTrain?.(null, null);
    this.setUnder(false);
    this.onChange?.();
  }

  destroy() {
    this.release();
    this.handler.destroy();
  }

  private setUnder(under: boolean) {
    if (under === this.under) return;
    this.under = under;
    this.onUnder?.(under);
  }

  private frame() {
    if (!this.tripId) return;
    if (!this.trains.has(this.tripId)) { this.release(); return; }
    const { camera, clock, scene } = this.viewer;
    const pose = this.trains.poseAt(this.tripId, clock.currentTime);
    if (!pose) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;

    // see through the ground from just before the roof goes under until the train is back in the open
    const h = this.trains.heightOf(this.tripId, clock.currentTime) ?? 0;
    this.setUnder(this.under ? h < 1 : h < -1);

    const c = Cesium.Cartographic.fromCartesian(pose.position);
    const enu = Cesium.Matrix4.inverseTransformation(Cesium.Transforms.eastNorthUpToFixedFrame(pose.position), new Cesium.Matrix4());
    const ahead = Cesium.Matrix4.multiplyByPointAsVector(enu, pose.forward, new Cesium.Cartesian3());
    const skyline = bearing(Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude), SKYLINE.lon, SKYLINE.lat);
    const { headingDeg: towards, side } = offAxis(skyline, Cesium.Math.toDegrees(Math.atan2(ahead.x, ahead.y)), SIDE_ON, this.side);
    this.side = side;
    const pace = Math.sqrt(Math.max(1, clock.multiplier));
    if (Number.isNaN(this.heading)) this.heading = towards;
    else if (!this.under) { // in a tunnel there is no skyline to turn to, and near the centre it would swing around
      const limit = TURN_RATE * pace * dt;
      this.heading += Cesium.Math.clamp(turn(this.heading, towards) * ease(dt, 1.5), -limit, limit);
    }
    const goal = { ...(this.under ? SHOT.under : SHOT.open) };
    const { clientWidth: w, clientHeight: hPx } = scene.canvas;
    const [across] = fieldOfView(lens(w, hPx), w, hPx);
    goal.range = Math.max(goal.range, HALF_WIDTH_M / Math.tan(across / 2));
    const before = { ...this.shot };
    const k = this.fresh ? 1 : ease(dt * pace, 1.1);
    this.shot = { pitch: before.pitch + (goal.pitch - before.pitch) * k, range: before.range + (goal.range - before.range) * k, lift: before.lift + (goal.lift - before.lift) * k };

    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(pose.position, new Cesium.Cartesian3());
    const target = Cesium.Cartesian3.add(pose.position, Cesium.Cartesian3.multiplyByScalar(up, this.shot.lift, new Cesium.Cartesian3()), new Cesium.Cartesian3());
    // ENU at the train, turned so that +Y is the viewing direction
    const frame = Cesium.Matrix4.multiply(Cesium.Transforms.eastNorthUpToFixedFrame(target), Cesium.Matrix4.fromRotation(Cesium.Matrix3.fromRotationZ(-Cesium.Math.toRadians(this.heading))), new Cesium.Matrix4());

    let offset: Cesium.Cartesian3;
    if (this.fresh) offset = fromAngles(0, -this.shot.pitch, this.shot.range);
    else {
      // the camera's own offset, as the user left it, plus the change between the viaduct and the tunnel shot
      const p = this.flight ? this.flight.offset : camera.position;
      const r = Cesium.Cartesian3.magnitude(p);
      const elevation = Cesium.Math.toDegrees(Math.asin(Cesium.Math.clamp(p.z / r, -1, 1)));
      offset = fromAngles(Math.atan2(p.x, -p.y), Cesium.Math.clamp(elevation - (this.shot.pitch - before.pitch), -20, 88), r * (this.shot.range / before.range));
    }
    this.fresh = false;

    const eye = Cesium.Matrix4.multiplyByPoint(frame, offset, new Cesium.Cartesian3());
    const s = this.flight ? (now - this.flight.start) / 1000 / FLIGHT_S : 1;
    if (this.flight && s < 1) {
      this.flight.offset = offset;
      this.fly(target, eye, up, s * s * s * (s * (s * 6 - 15) + 10));
      scene.requestRender();
    } else {
      this.flight = null;
      camera.lookAtTransform(frame, offset);
    }
    // keep the train in sight, and in a tunnel some of the tube around it
    const spot = (m: number) => this.trains.poseAt(this.tripId!, clock.currentTime, m)?.position ?? pose.position;
    const around = (m: number): Shot['ends'] => [spot(TRAIN_LENGTH / 2 + m), spot(-TRAIN_LENGTH / 2 - m)];
    this.onTrain?.(pose.position, { eye, ends: around(2), stage: around(this.under ? 30 : 10), street: c.height - h, pace });
  }

  /** One step of the flight in: close in on the train at a steady zoom rate while turning to face it. */
  private fly(target: Cesium.Cartesian3, end: Cesium.Cartesian3, up: Cesium.Cartesian3, s: number) {
    const { position, direction, up: up0 } = this.flight!;
    const C = Cesium.Cartesian3;
    const a = C.subtract(position, target, new C()); const b = C.subtract(end, target, new C());
    const ra = Math.max(1, C.magnitude(a)); const rb = C.magnitude(b);
    const way = C.normalize(C.lerp(C.divideByScalar(a, ra, a), C.divideByScalar(b, rb, b), s, new C()), new C());
    const at = C.add(target, C.multiplyByScalar(way, Math.exp(Math.log(ra) * (1 - s) + Math.log(rb) * s), new C()), new C());
    const w = Math.min(1, s * 1.7);
    const d = C.normalize(C.lerp(direction, C.normalize(C.subtract(target, at, new C()), new C()), w * w * (3 - 2 * w), new C()), new C());
    const u = C.lerp(up0, up, w, new C());
    const right = C.normalize(C.cross(d, u, new C()), new C());
    this.viewer.camera.setView({ destination: at, orientation: { direction: d, up: C.normalize(C.cross(right, d, new C()), new C()) } });
  }
}

/** Offset of a camera that looks along +Y: azimuth (rad) from straight behind, elevation (deg) above the target. */
function fromAngles(azimuth: number, elevationDeg: number, range: number) {
  const e = Cesium.Math.toRadians(elevationDeg);
  return new Cesium.Cartesian3(Math.sin(azimuth) * Math.cos(e) * range, -Math.cos(azimuth) * Math.cos(e) * range, Math.sin(e) * range);
}
