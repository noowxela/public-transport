import * as Cesium from 'cesium';
import { cameraAxes, fieldOfView, fitView, type V3 } from '../lib/fit';
import { freeFrames, type Panels, type View } from '../lib/views';

export interface CameraPose { destination: Cesium.Cartesian3; orientation: { direction: Cesium.Cartesian3; up: Cesium.Cartesian3 } }

/** Camera that shows a view's points in the part of the map that the panels leave free. */
export function cameraFor(viewer: Cesium.Viewer, view: View, panels: Panels): CameraPose {
  const world = view.points.map((p) => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.h));
  const centre = Cesium.BoundingSphere.fromPoints(world).center;
  const toWorld = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Ellipsoid.WGS84.scaleToGeodeticSurface(centre, new Cesium.Cartesian3()) ?? centre);
  const toLocal = Cesium.Matrix4.inverseTransformation(toWorld, new Cesium.Matrix4());
  const local = world.map((p) => { const q = Cesium.Matrix4.multiplyByPoint(toLocal, p, new Cesium.Cartesian3()); return [q.x, q.y, q.z] as V3; });
  const fov = (viewer.camera.frustum as Cesium.PerspectiveFrustum).fov ?? Math.PI / 3;
  const [fovX, fovY] = fieldOfView(fov, panels.w, panels.h);
  const at = freeFrames(panels, view.sky)
    .map((frame) => fitView(local, view.headingDeg, view.pitchDeg, fovX, fovY, frame))
    .reduce((a, b) => (Math.hypot(...b) < Math.hypot(...a) ? b : a));
  const { forward, up } = cameraAxes(view.headingDeg, view.pitchDeg);
  const vec = (v: V3) => Cesium.Matrix4.multiplyByPointAsVector(toWorld, new Cesium.Cartesian3(...v), new Cesium.Cartesian3());
  return {
    destination: Cesium.Matrix4.multiplyByPoint(toWorld, new Cesium.Cartesian3(...at), new Cesium.Cartesian3()),
    orientation: { direction: vec(forward), up: vec(up) },
  };
}
