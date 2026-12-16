// Placement of the station flags on the map: a label box near each dot, joined by a short line. No DOM.

export interface Rect { x: number; y: number; w: number; h: number }
export interface LabelItem { id: string; /** dot position */ x: number; y: number; /** label box size */ w: number; h: number; /** higher wins */ priority: number }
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

/**
 * Greedy placement in priority order. A label keeps its previous slot while that still fits, so labels do not jump
 * around during camera moves; one that fits nowhere is left out (its dot stays). Points in `avoid` (the chosen ride)
 * are kept clear where there is a choice.
 */
export function placeLabels(items: LabelItem[], area: Rect, blocked: Rect[], max: number, previous: Map<string, number> = new Map(), avoid: { x: number; y: number }[] = []): PlacedLabel[] {
  const dots = items.map((i) => ({ id: i.id, r: { x: i.x - 8, y: i.y - 8, w: 16, h: 16 } }));
  const taken: Rect[] = [];
  const out: PlacedLabel[] = [];
  for (const item of [...items].sort((a, b) => b.priority - a.priority)) {
    if (out.length >= max) break;
    const before = previous.get(item.id);
    const order = SLOTS.map((_, k) => k);
    if (before !== undefined) order.unshift(...order.splice(before, 1));
    let best: { box: Rect; slot: number; covers: number } | null = null;
    for (const slot of order) {
      const box = boxAt(item, slot);
      const inside = box.x >= area.x + 4 && box.y >= area.y + 4 && box.x + box.w <= area.x + area.w - 4 && box.y + box.h <= area.y + area.h - 4;
      if (!inside || blocked.some((b) => overlaps(box, b, 6)) || taken.some((b) => overlaps(box, b, 6))) continue;
      if (dots.some((d) => d.id !== item.id && overlaps(box, d.r, 1))) continue;
      const covers = avoid.reduce((n, p) => n + (overlaps(box, { x: p.x, y: p.y, w: 0, h: 0 }, 4) ? 1 : 0), 0);
      if (!best || covers < best.covers) best = { box, slot, covers };
      if (!covers) break;
    }
    if (!best) continue;
    const { box, slot } = best;
    taken.push(box);
    const beside = box.y <= item.y && box.y + box.h >= item.y;
    out.push({
      id: item.id, left: box.x, top: box.y, slot,
      ax: beside ? (box.x > item.x ? box.x : box.x + box.w) : Math.min(box.x + box.w, Math.max(box.x, item.x)),
      ay: beside ? box.y + box.h / 2 : box.y > item.y ? box.y : box.y + box.h,
    });
  }
  return out;
}
