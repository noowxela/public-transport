// A detailed elevated station, built from boxes in the station's own frame. No Cesium: lineLayer.ts places the parts.
//
// Frame: origin at the top of rail on the line's centre, x along the direction of travel, y to the left, z up (metres).
// Modelled on the Kajang Line's viaduct stations: two side platforms under an arched roof, a concourse slung under
// the track deck, escalators and lifts between the two, and a stair tower down to the street on one side.

/** Stations drawn in detail, per line. */
export const FEATURED: Record<string, string> = { kajang: 'KG14' };

export type PartRole = 'concrete' | 'platform' | 'tactile' | 'glass' | 'steel' | 'roof' | 'line' | 'sign' | 'concourse';

export interface Part {
  name: string;
  /** box centre in the station frame */
  at: [number, number, number];
  /** box size along x, y, z before it is tilted */
  size: [number, number, number];
  /** tilt about the y axis (degrees, positive raises the +x end) */
  pitch?: number;
  /** tilt about the x axis (degrees, positive raises the +y side) */
  roll?: number;
  role: PartRole;
}

const LENGTH = 140;
const PLATFORM_LENGTH = 132;
const PLATFORM_Y = 5.6;
const PLATFORM_W = 3.4;
export const PLATFORM_TOP = 1.1;
const ROOF_EAVE = 7.6;
const ROOF_RISE = 1.6;
const ROOF_HALF = 9.2;
/** Clear height kept under the concourse for the road below. */
const ROAD_CLEARANCE = 5.5;
/** Underside of the track deck. */
export const DECK_UNDERSIDE = -2.4;

/** Height of the arched roof's top surface above the rail at a distance y across. */
export const roofHeight = (y: number) => ROOF_EAVE + ROOF_RISE * (1 - (y / ROOF_HALF) ** 2);

/**
 * Every part of a detailed elevated station whose rails are `railHeight` metres above the street. Below about 10 m
 * there is no room for a concourse, so the station keeps its platforms and roof only.
 */
export function elevatedStation(railHeight: number): Part[] {
  const parts: Part[] = [];
  const add = (p: Part) => parts.push(p);
  add({ name: 'deck', at: [0, 0, -1.2], size: [LENGTH, 17, 2.2], role: 'concrete' });

  for (const side of [-1, 1]) {
    const y = side * PLATFORM_Y;
    const edge = y - side * (PLATFORM_W / 2); // the platform edge next to the track
    const back = y + side * (PLATFORM_W / 2);
    add({ name: `platform${side}`, at: [0, y, PLATFORM_TOP / 2], size: [PLATFORM_LENGTH, PLATFORM_W, PLATFORM_TOP], role: 'platform' });
    add({ name: `tactile${side}`, at: [0, edge + side * 0.45, PLATFORM_TOP + 0.01], size: [PLATFORM_LENGTH, 0.6, 0.02], role: 'tactile' });
    // glazed screen along the back of the platform
    add({ name: `screen${side}`, at: [0, back - side * 0.05, PLATFORM_TOP + 0.75], size: [PLATFORM_LENGTH, 0.08, 1.5], role: 'glass' });
    // roof columns every 12 m, standing on the back of the platform
    for (let x = -60; x <= 60; x += 12) {
      const top = roofHeight(back - side * 0.3);
      add({ name: `column${side}:${x}`, at: [x, back - side * 0.3, (PLATFORM_TOP + top) / 2], size: [0.45, 0.45, top - PLATFORM_TOP], role: 'steel' });
    }
    // station name boards hung from the roof, a third of the way along both ends
    for (const x of [-PLATFORM_LENGTH / 3, PLATFORM_LENGTH / 3]) {
      add({ name: `sign${side}:${x}`, at: [x, y, PLATFORM_TOP + 2.9], size: [3.6, 0.12, 0.7], role: 'sign' });
    }
    add({ name: `fascia${side}`, at: [0, side * (ROOF_HALF + 0.1), ROOF_EAVE - 0.4], size: [LENGTH, 0.15, 1.0], role: 'line' });
  }

  // Arched roof as a row of tilted panels that follow roofHeight across the station.
  const panels = 6;
  const w = (2 * ROOF_HALF) / panels;
  for (let k = 0; k < panels; k++) {
    const y0 = -ROOF_HALF + k * w; const y1 = y0 + w;
    const z0 = roofHeight(y0); const z1 = roofHeight(y1);
    const slope = Math.atan2(z1 - z0, w);
    add({ name: `roof${k}`, at: [0, (y0 + y1) / 2, (z0 + z1) / 2], size: [LENGTH, Math.hypot(w, z1 - z0) + 0.05, 0.3], roll: (slope * 180) / Math.PI, role: 'roof' });
  }

  const floor = -railHeight + ROAD_CLEARANCE;
  if (DECK_UNDERSIDE - floor < 3.5) return parts;

  // Concourse under the deck: a floor slab, glass walls and the space inside.
  const hall = DECK_UNDERSIDE - floor;
  add({ name: 'concourse', at: [0, 0, floor + hall / 2], size: [64, 20, hall], role: 'concourse' });
  add({ name: 'concourse-floor', at: [0, 0, floor - 0.3], size: [66, 22, 0.6], role: 'concrete' });

  // An escalator and a stair from the concourse up to each platform, and a lift beside them.
  const rise = PLATFORM_TOP - floor;
  const run = rise / Math.tan((30 * Math.PI) / 180);
  for (const side of [-1, 1]) {
    const y = side * PLATFORM_Y;
    const x0 = -run / 2 - 6; // lands on the platform at x0 + run
    for (const [name, dy, width] of [['escalator', -0.7, 1.2], ['stair', 0.8, 1.6]] as const) {
      add({
        name: `${name}${side}`,
        at: [x0 + run / 2, y + side * dy, floor + rise / 2],
        size: [Math.hypot(run, rise), width, 0.5],
        pitch: (Math.atan2(rise, run) * 180) / Math.PI,
        role: name === 'escalator' ? 'steel' : 'concrete',
      });
    }
    add({ name: `lift${side}`, at: [16, y, floor + (rise + 3) / 2], size: [2.2, 2.2, rise + 3], role: 'glass' });
  }

  // Stair tower from the street up to the concourse, on the right of the line, and a canopy over its door.
  add({ name: 'tower', at: [24, -13.5, -railHeight + (floor + railHeight + 1) / 2], size: [8, 7, floor + railHeight + 1], role: 'concourse' });
  add({ name: 'canopy', at: [24, -18, -railHeight + 3.2], size: [8, 3, 0.25], role: 'roof' });
  return parts;
}
