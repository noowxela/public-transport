export type TrackKind = 'tunnel' | 'cutting' | 'elevated' | 'at-grade';

export interface StopTime { stopId: string; i: number; d: number; arr: number; dep: number }

export interface Direction {
  directionId: string;
  headsign: string;
  shapeId: string;
  lengthM: number;
  durationS: number;
  /** [lon, lat, heightRelativeToGround (m), distanceAlong (m)] */
  path: [number, number, number, number][];
  /** [kind, fromIndex, toIndex] runs over path */
  kinds: [TrackKind, number, number][];
  stops: StopTime[];
  /** [secondsFromTripStart, pathIndex] */
  samples: [number, number][];
}

export interface Station {
  id: string;
  name: string;
  order: number;
  lon: number;
  lat: number;
  height: number;
  kind: 'underground' | 'elevated' | 'at-grade';
  d: number;
  gtfs: { lon: number; lat: number; accessible: boolean };
}

export interface CalendarRow { serviceId: string; days: boolean[]; start: string; end: string }
export interface FrequencyRow { tripId: string; serviceId: string; directionId: string; start: number; end: number; headway: number }

export interface LineData {
  id: string;
  name: string;
  nameZh: string;
  code: string;
  color: string;
  longName: string;
  stats: { lengthKm: number; undergroundKm: number; elevatedKm: number; stations: number };
  profileNote: string;
  commute: { from: string; to: string; directionId: string; label: string };
  stations: Station[];
  directions: Record<string, Direction>;
  service: { timezone: string; calendar: CalendarRow[]; frequencies: FrequencyRow[]; feedEnd: string };
  sources: {
    gtfs: { file: string; sha256: string; url: string; datasetPage: string; license: string; attribution: string };
    osm: { relations: number[]; snapshotFrom: string; osmBase: string; license: string; attribution: string };
  };
}
