// Building classification shared by the Cesium style (CPU) and the facade shader (GPU). No Cesium imports.

/** Building categories encoded into the style colour's green channel. */
export const BUILDING_TYPES = {
  other: 0,
  house: 1,
  apartments: 2,
  commercial: 3,
  industrial: 4,
  civic: 5,
  light: 6,
} as const;

export const TYPE_PATTERNS: [keyof typeof BUILDING_TYPES, string][] = [
  ['house', 'house|detached|terrace|semidetached_house|semi|bungalow|hut|cabin|farm'],
  ['apartments', 'apartments|residential|dormitory|condominium|flats|hostel'],
  ['commercial', 'commercial|retail|office|hotel|mall|supermarket|shop|bank|train_station|transportation'],
  ['industrial', 'industrial|warehouse|factory|manufacture|hangar|depot|service'],
  ['civic', 'school|university|college|hospital|clinic|government|public|civic|mosque|church|temple|place_of_worship|kindergarten|stadium|sports_hall|library|fire_station|police'],
  ['light', 'roof|carport|garage|garages|shed|canopy|parking|kiosk|toilets|construction|ruins|greenhouse'],
];

/** Classify an OSM building tag value (same rules as the style expression). */
export function classifyBuilding(tag: string | undefined | null): number {
  if (!tag) return BUILDING_TYPES.other;
  for (const [name, re] of TYPE_PATTERNS) if (new RegExp('^(' + re + ')$').test(tag)) return BUILDING_TYPES[name];
  return BUILDING_TYPES.other;
}

export const MAX_ENCODED_HEIGHT = 250;
export const HASH_MOD = 251;
/** Green channel: 10 + 32 x type + how far the building has been taken away (0 = all there, 15 = gone). */
export const TYPE_BASE = 10;
export const TYPE_STEP = 32;
export const GONE = 15;

/** Encode (height, type, hash) the way the style expression does: rgb bytes. */
export function encodeBuilding(height: number | undefined, type: number, elementId: number | undefined, gone = 0): [number, number, number] {
  const h = Math.min(MAX_ENCODED_HEIGHT, Math.max(1, Math.floor(height ?? 6)));
  return [h, TYPE_BASE + type * TYPE_STEP + gone, Math.abs(elementId ?? 7) % HASH_MOD];
}

/** Decode, mirroring the GLSL: returns null for an unstyled (white) feature. */
export function decodeBuilding(rgb: [number, number, number]): { height: number; type: number; hash: number; gone: number } | null {
  const [r, g, b] = rgb;
  if (g > 249) return null;
  const type = Math.floor((g - TYPE_BASE) / TYPE_STEP);
  return { height: Math.max(1, r), type, hash: b, gone: g - TYPE_BASE - type * TYPE_STEP };
}

/** The green byte of a building with another level of "gone"; an unstyled (white) one stays as it is. */
export function encodeGone(green: number, gone: number): number {
  return green > 249 ? green : green - ((green - TYPE_BASE) % TYPE_STEP) + gone;
}

const prop = (p: string) => "${feature['" + p + "']}";
const typeExpr = () => TYPE_PATTERNS.reduceRight(
  (acc, [name, re]) => "regExp('^(" + re + ")$').test(" + prop('building') + ') ? ' + BUILDING_TYPES[name] + '.0 : (' + acc + ')',
  '0.0',
);

/** Canopies (platform roofs, covered walkways, petrol stations) have no walls and no height: plates hanging in the air. */
const SHOW = prop('building') + " !== 'roof'";

/** Substitute ${name} defines ourselves (Cesium's own define substitution mis-parses these nested ternaries). */
export function expandDefines(expr: string, defines: Record<string, string>) {
  let out = expr;
  for (const [k, v] of Object.entries(defines)) out = out.split('${' + k + '}').join(v);
  return out;
}

/** Cesium 3D Tiles style producing the encoded colour (used with colorBlendMode REPLACE + the facade shader). */
export function encodedStyleDefines() {
  return {
      // substituted textually (see expandDefines), so each one is parenthesised
      hgt: '(Boolean(' + prop('cesium#estimatedHeight') + ') ? clamp(floor(' + prop('cesium#estimatedHeight') + '), 1.0, ' + MAX_ENCODED_HEIGHT + '.0) : 6.0)',
      btype: '(Boolean(' + prop('building') + ') ? (' + typeExpr() + ') : 0.0)',
      bhash: '(Boolean(' + prop('elementId') + ') ? (abs(' + prop('elementId') + ') % ' + HASH_MOD + '.0) : 7.0)',
  };
}

export function encodedStyleJson(alpha: number) {
  return { show: SHOW, color: expandDefines('rgba(${hgt}, ${btype} * ' + TYPE_STEP + '.0 + ' + TYPE_BASE + '.0, floor(${bhash}), ' + alpha + ')', encodedStyleDefines()) };
}

/** Plain-colour fallback (no custom shader): plausible facade colours by type and a per-building hash. */
export function fallbackStyleJson(alpha: number) {
  const a = alpha;
  const defines = {
      btype: '(Boolean(' + prop('building') + ') ? (' + typeExpr() + ') : 0.0)',
      bhash: '(Boolean(' + prop('elementId') + ') ? (abs(' + prop('elementId') + ') % 5.0) : 0.0)',
  };
  const rows: [string, string][] = [
        ['${btype} === 1.0 && ${bhash} < 2.0', "color('#d9a07e', " + a + ')'],
        ['${btype} === 1.0', "color('#efe3cc', " + a + ')'],
        ['${btype} === 4.0', "color('#c9d0d4', " + a + ')'],
        ['${btype} === 3.0 && ${bhash} < 2.0', "color('#a9bcc6', " + a + ')'],
        ['${bhash} < 1.0', "color('#e8e0d0', " + a + ')'],
        ['${bhash} < 2.0', "color('#d8d6d0', " + a + ')'],
        ['${bhash} < 3.0', "color('#f1ece2', " + a + ')'],
        ['true', "color('#e2dccf', " + a + ')'],
  ];
  return { show: SHOW, color: { conditions: rows.map(([c, v]) => [expandDefines(c, defines), v]) } };
}
