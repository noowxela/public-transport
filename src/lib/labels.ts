// Placement of the station flags on the map: a label box near each dot, joined by a short line. No DOM.

export interface Rect { x: number; y: number; w: number; h: number }
export interface LabelItem { id: string; /** dot position */ x: number; y: number; /** label box size */ w: number; h: number; /** higher wins */ priority: number; /** shown even when its line cannot avoid crossing another */ must?: boolean }
export interface PlacedLabel { id: string; left: number; top: number; /** where the line meets the box */ ax: number; ay: number; slot: number }

/** Box centre relative to the dot: [share of half the box width, extra px] and [share of half the height, extra px]. */
const SLOTS: [number, number, number, number][] = [
  [0, 0, -1, -34],
  [1, 16, -1, -26],
  [-1, -16, -1, -26],
  [1, 26, 0, -8],
  [-1, -26, 0, -8],
  [0, 0, -1, -66],
  [1, 34, -1, -56],
  [-1, -34, -1, -56],
  [1, 18, 1, 22],
  [-1, -18, 1, 22],
  [0, 0, 1, 30],
  [1, 18, 1, 42],
  [-1, -18, 1, 42],
  [0, 0, 1, 56],
  [0, 0, -1, -100],
];

export const overlaps = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

function boxAt(item: LabelItem, slot: number): Rect {
  const [sx, px, sy, py] = SLOTS[slot];
  const cx = item.x + sx * (item.w / 2) + px;
  const cy = item.y + sy * (item.h / 2) + py;
  return { x: cx - item.w / 2, y: cy - item.h / 2, w: item.w, h: item.h };
}

export type Line = [number, number, number, number];
/** A piece of the drawn track, and how bad it is to cover it with a name. */
export interface Track { line: Line; cost: number }

/** A line this close to another dot (px) reads as belonging to it. */
const NEAR_DOT = 13;
/** A label stays where it is unless another place is better by more than this. */
const STAY = 1.5;

const side = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => Math.sign((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1));
const crosses = ([a, b, c, d]: Line, [e, f, g, h]: Line) =>
  side(a, b, c, d, e, f) !== side(a, b, c, d, g, h) && side(e, f, g, h, a, b) !== side(e, f, g, h, c, d);
/** Does a line run through a box (an end just touching its edge does not count)? */
const through = (l: Line, { x, y, w, h }: Rect) => {
  const [l0, t, r, b] = [x + 1, y + 1, x + w - 1, y + h - 1];
  return (l[2] > l0 && l[2] < r && l[3] > t && l[3] < b) || crosses(l, [l0, t, r, b]) || crosses(l, [l0, b, r, t]);
};

/** Where the line from the dot meets the label box. */
function anchor(item: LabelItem, box: Rect): [number, number] {
  const beside = box.y <= item.y && box.y + box.h >= item.y;
  return beside
    ? [box.x > item.x ? box.x : box.x + box.w, box.y + box.h / 2]
    : [Math.min(box.x + box.w, Math.max(box.x, item.x)), box.y > item.y ? box.y : box.y + box.h];
}

/** Distance from a point to a line. */
function apart([a, b, c, d]: Line, x: number, y: number) {
  const len2 = (c - a) ** 2 + (d - b) ** 2;
  const t = len2 ? Math.min(1, Math.max(0, ((x - a) * (c - a) + (y - b) * (d - b)) / len2)) : 0;
  return Math.hypot(a + t * (c - a) - x, b + t * (d - b) - y);
}

/**
 * Greedy placement in priority order. One that fits nowhere is left out (its dot stays), and so is one whose line
 * would cross the line or the name of another. Names keep off the track and their lines off other dots where there is
 * a choice. A label tends to stay in its previous slot, so that labels do not jump around during camera moves.
 */
export function placeLabels(items: LabelItem[], area: Rect, blocked: Rect[], max: number, previous: Map<string, number> = new Map(), track: Track[] = []): PlacedLabel[] {
  const dots = items.map((i) => ({ id: i.id, r: { x: i.x - 8, y: i.y - 8, w: 16, h: 16 } }));
  const taken: { box: Rect; line: Line }[] = [];
  const out: PlacedLabel[] = [];
  for (const item of [...items].sort((a, b) => b.priority - a.priority)) {
    if (out.length >= max) break;
    const before = previous.get(item.id);
    const order = SLOTS.map((_, k) => k);
    if (before !== undefined) order.unshift(...order.splice(before, 1));
    let best: { box: Rect; line: Line; slot: number; cost: number } | null = null;
    for (const slot of order) {
      const box = boxAt(item, slot);
      const inside = box.x >= area.x + 4 && box.y >= area.y + 4 && box.x + box.w <= area.x + area.w - 4 && box.y + box.h <= area.y + area.h - 4;
      if (!inside || blocked.some((b) => overlaps(box, b, 6)) || taken.some((t) => overlaps(box, t.box, 6))) continue;
      if (dots.some((d) => d.id !== item.id && overlaps(box, d.r, 1))) continue;
      const line: Line = [item.x, item.y, ...anchor(item, box)];
      const tangled = taken.some((t) => crosses(line, t.line) || through(line, t.box) || through(t.line, box));
      if (tangled && !item.must) continue;
      // the part of the line outside the dot, where the track passes anyway
      const out9 = Math.min(1, 9 / Math.max(1, Math.hypot(line[2] - line[0], line[3] - line[1])));
      const stem: Line = [line[0] + out9 * (line[2] - line[0]), line[1] + out9 * (line[3] - line[1]), line[2], line[3]];
      const roomy = { x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 };
      let cost = (tangled ? 1000 : 0) - (slot === before ? STAY : 0);
      for (const t of track) if (through(t.line, roomy)) cost += t.cost; else if (crosses(stem, t.line)) cost += t.cost / 2;
      for (const d of dots) if (d.id !== item.id && apart(line, d.r.x + 8, d.r.y + 8) < NEAR_DOT) cost += 4;
      if (!best || cost < best.cost) best = { box, line, slot, cost };
      if (cost <= 0) break;
    }
    if (!best) continue;
    const { box, line, slot } = best;
    taken.push({ box, line });
    out.push({ id: item.id, left: box.x, top: box.y, slot, ax: line[2], ay: line[3] });
  }
  return out;
}
