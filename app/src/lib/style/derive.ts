/**
 * look v4: a machine's whole look from 1–3 accent colours (create wizard + renderer path). Pure and three-free.
 *
 *   deriveStyle(kind, ["#ff5ca3"])             one hue: body, trim, LED, a 6-shade ball ladder, glow tone on both sides
 *   deriveStyle(kind, ["#2f6bff", "#ffd23f"])  main + accent: ⅔ of the balls in the main ladder, ⅓ in the accent's,
 *                                              accent LED / lid / sign, accent light on the right of the backdrop
 *   deriveStyle(kind, [a, b, c])               the main ladder keeps ⅔ of the balls, each accent one rare ball step (≈ 1/6)
 *
 * The result is the on-chain style fields (unchanged layout: body, accent, led, trim, globe, palette ≤ 6) plus the
 * look tone the embeds light the backdrop with (`look.tone`). The picked colours are the first entries of the palette,
 * so `lookColors` recovers them exactly from a stored style (and maps any older, hand-made style to 1–2 colours).
 */
import { hexToOklch, oklchToHex, type StyleTone } from "./themes";

export type LookKind = 0 | 1; // 0 gacha, 1 claw
export const MAX_LOOK_COLORS = 3;
/** On-chain palette max (sdk MAX_PALETTE). Ratios are expressed by how many palette slots each colour gets. */
const PALETTE_SLOTS = 6;

export interface DerivedStyle {
  body: string;
  accent: string;
  led: string;
  /** 0 chrome, 2 gold (1 brass and 3 pearl are not used by derived looks) */
  trim: 0 | 1 | 2 | 3;
  globe: 0 | 1 | 2;
  palette: string[];
}

export interface DerivedLook {
  /** the picked colours, normalised (`#rrggbb`, deduplicated, ≤ 3) */
  colors: string[];
  style: DerivedStyle;
  tone: StyleTone;
}

// ---- colour classes ----

const HEX6 = /^#?[0-9a-fA-F]{6}$/;
export function normHex(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  return HEX6.test(t) ? `#${t.replace("#", "").toLowerCase()}` : null;
}

type Family = "red" | "orange" | "yellow" | "green" | "cyan" | "blue" | "violet" | "pink";
interface Col {
  hex: string;
  L: number;
  C: number;
  h: number;
  /** chroma: a hue; black / white / grey: a neutral (no hue to build a ladder on) */
  cls: "chroma" | "black" | "white" | "grey";
  fam: Family;
  /** the ladder's peak chroma (a dull pick is lifted to candy chroma) */
  peak: number;
}

/** OKLCH hue → family. Bands are where the hand-tuned exceptions below switch. */
function familyOf(h: number): Family {
  if (h >= 345 || h < 22) return "pink"; // magenta-pink … rose
  if (h < 42) return "red";
  if (h < 72) return "orange";
  if (h < 115) return "yellow"; // amber, gold, lemon
  if (h < 170) return "green"; // lime … emerald
  if (h < 230) return "cyan"; // teal, aqua, sky
  if (h < 275) return "blue";
  return "violet"; // 275 … 345: violet, purple, magenta
}

function col(hex: string): Col {
  const [L, C, h] = hexToOklch(hex);
  // near-neutral: no usable hue (a grey ladder), split by lightness into black / white / grey picks
  // (pale tints carry little chroma by nature: a blush pink at C .02 is still pink, a grey at L .6 / C .02 is grey)
  const neutral = C < (L > 0.85 ? 0.015 : 0.03) || (L < 0.2 && C < 0.05);
  const cls = !neutral ? "chroma" : L < 0.42 ? "black" : L > 0.86 ? "white" : "grey";
  return { hex, L, C, h, cls, fam: familyOf(h), peak: Math.min(0.32, Math.max(0.13, C * 1.05)) };
}

const isWarm = (c: Col) => c.cls === "chroma" && (c.fam === "red" || c.fam === "orange" || c.fam === "yellow");
/** Signed shortest-arc distance from `from` to `to` (degrees, -180..180). */
const arc = (from: number, to: number) => ((to - from + 540) % 360) - 180;
const hueDist = (a: number, b: number) => Math.abs(arc(a, b));
const towards = (h: number, target: number, deg: number) => {
  const d = arc(h, target);
  return (h + Math.sign(d) * Math.min(Math.abs(deg), Math.abs(d)) + 360) % 360;
};

// ---- ladders ----

/** OK lightness of the 6 steps (pearl tint, light, candy, vivid, deep, deepest) and chroma × peak per step. */
const L6 = [0.955, 0.87, 0.78, 0.69, 0.585, 0.455];
const C6 = [0.16, 0.58, 0.86, 1, 0.98, 0.82]; // the light / candy steps juicier than ?mono= (they read white in the claw)

/**
 * Hand-tuned per-family exceptions:
 *   floor   lightness of the deepest step (the ladder is rescaled into [floor, .955]): yellows stop at amber, not
 *           mustard; oranges at vermilion, not brown; reds / pinks at raspberry, not wine; greens at emerald, not olive
 *   pale    [target hue, max degrees] the pale steps drift to (default: warm yellow 95°, a sunlit tint)
 *   deep    [target hue, max degrees] the deep steps drift to (default: cool blue-violet 285°)
 *   deepC   chroma factor of the two deep steps
 */
const FAMILY: Record<Family, { floor: number; pale: [number, number]; deep: [number, number]; deepC: number }> = {
  pink: { floor: 0.5, pale: [95, 7], deep: [0, 6], deepC: 1 },
  red: { floor: 0.5, pale: [60, 6], deep: [20, 6], deepC: 1 },
  orange: { floor: 0.56, pale: [80, 16], deep: [38, 10], deepC: 1 }, // pale steps: apricot / mango (more chroma in gamut)
  // no olive: the deep steps lean to amber and stay light; the pale steps keep the hue (no lemon-white haze)
  yellow: { floor: 0.72, pale: [100, 2], deep: [72, 14], deepC: 1.05 },
  // no yellowing of the pale steps (sickly lime), the deep steps lean to emerald and keep their chroma
  green: { floor: 0.52, pale: [125, 3], deep: [160, 10], deepC: 1 },
  cyan: { floor: 0.48, pale: [180, 3], deep: [245, 8], deepC: 1 },
  blue: { floor: 0.42, pale: [230, 4], deep: [275, 6], deepC: 0.95 },
  violet: { floor: 0.42, pale: [330, 5], deep: [285, 6], deepC: 0.95 },
};

/** Lightness of each step for a family (rescaled to its floor). */
const stepsL = (floor: number) => L6.map((l) => floor + ((l - 0.455) * (0.955 - floor)) / (0.955 - 0.455));

/** A neutral ladder (white pearl → graphite) with a faint cool tint; for black / white / grey picks. */
const NEUTRAL_L = [0.97, 0.89, 0.79, 0.66, 0.5, 0.33];

/**
 * 6 shades of a pick, pale → deep. The pick itself takes the step nearest its lightness (`k`), the other steps are
 * re-spaced evenly above / below it (so no two shades end up a hair apart).
 */
function ladder(c: Col): { shades: string[]; k: number } {
  const neutral = c.cls !== "chroma";
  const fam = FAMILY[c.fam];
  const Ls = neutral ? NEUTRAL_L : stepsL(fam.floor);
  const n = Ls.length;
  let k = 0;
  Ls.forEach((L, i) => {
    if (Math.abs(L - c.L) < Math.abs(Ls[k] - c.L)) k = i;
  });
  const La = Math.min(0.97, Math.max(0.25, c.L));
  const top = Math.max(Ls[0], La);
  const bottom = Math.min(Ls[n - 1], La - 0.08);
  const lightness = Ls.map((_, i) => (i < k ? top + ((La - top) * i) / k : i > k ? La + ((bottom - La) * (i - k)) / (n - 1 - k) : La));
  const shades = lightness.map((L, i) => {
    if (i === k) return c.hex;
    if (neutral) return oklchToHex(L, 0.012, 285);
    const pale = i < 3;
    const [target, max] = pale ? fam.pale : fam.deep;
    const share = pale ? (3 - i) / 3 : (i - 2) / 3; // 1 at the ends, 0 at the vivid step
    const h = towards(c.h, target, max * share);
    return oklchToHex(L, c.peak * C6[i] * (i >= 4 ? fam.deepC : 1), h);
  });
  return { shades, k };
}

/** Which ladder steps a colour contributes for a number of palette slots (the pick's own step is always one). */
const SLOT_STEPS: Record<number, number[]> = {
  6: [0, 1, 2, 3, 4, 5],
  5: [0, 1, 3, 4, 5],
  4: [0, 2, 3, 5], // a pearl tint, candy, vivid, deep
  3: [1, 3, 5],
  2: [2, 4],
  1: [3],
};
function shadesFor(c: Col, slots: number): string[] {
  if (slots <= 0) return [];
  const { shades, k } = ladder(c);
  let steps = (SLOT_STEPS[slots] ?? SLOT_STEPS[6]).slice();
  if (c.cls === "black" && slots === 2) steps = [k, 3]; // black + a steel-grey ball (black mirror, graphite chrome)
  if (c.cls === "white" && slots === 2) steps = [k, 2]; // white + a silver ball
  if (!steps.includes(k)) {
    let j = 0;
    steps.forEach((s, i) => {
      if (Math.abs(s - k) < Math.abs(steps[j] - k)) j = i;
    });
    steps[j] = k;
  }
  // the pick itself first (lookColors reads it back from the palette head), then the other steps pale → deep
  return [c.hex, ...steps.filter((s) => s !== k).sort((a, b) => a - b).map((s) => shades[s])];
}

/** Ball-slot split per pick. A neutral main colour (black, white, grey) hands its large share to a coloured accent. */
function slotSplit(p: Col[]): number[] {
  if (p.length === 1) return [6];
  const flip = p[0].cls !== "chroma" && p[1].cls === "chroma";
  if (p.length === 2) return flip ? [2, 4] : [4, 2];
  // three colours: the main ladder keeps ⅔ and each accent gets one step (≈ 17 %): 3 / 2 / 1 read as rainbow confetti
  return flip ? [1, 4, 1] : [4, 1, 1];
}

// ---- single machine colours ----

/** The pick's vivid step: neon / sign / backdrop light (yellows stay light, so they read yellow, not ochre). */
function vivid(c: Col): string {
  const L = { yellow: 0.84, orange: 0.73, green: 0.79, cyan: 0.78, red: 0.64, pink: 0.68, blue: 0.62, violet: 0.6 }[c.fam];
  return oklchToHex(L, Math.max(0.15, c.peak), c.h);
}
/** A light, still saturated tint: LED tubes and bulbs. */
const ledTint = (c: Col) => oklchToHex(c.fam === "yellow" ? 0.9 : 0.85, Math.max(0.12, c.peak * 0.8), c.h);
/** A light shade: the gacha lid / door / crank in the main hue. */
const lightShade = (c: Col) => oklchToHex(0.87, c.peak * 0.46, towards(c.h, FAMILY[c.fam].pale[0], FAMILY[c.fam].pale[1] * 0.6));

const NEUTRAL_LED = { black: "#eef0ff", white: "#f6f2ff", grey: "#eef0ff" } as const;
const NEUTRAL_ACCENT = { black: "#c9ccd6", white: "#e4e1ea", grey: "#d8dae2" } as const;
/** backdrop tone of an all-neutral machine: a cool, quiet lilac-steel */
const NEUTRAL_TONE = { key: "#9a93b8", rim: "#c3cbe2" };

/** Body: the pick, or (very light picks) its vivid tone so the machine still reads as that colour. */
function bodyOf(c: Col): string {
  // a bright yellow body is lifted to L .89: painted yellow reads olive / mustard in its shadowed half under ACES
  // (a gold / ochre pick, L < .82, stays as picked: that is a deliberate gold body)
  if (c.cls === "chroma" && c.fam === "yellow" && c.L >= 0.82) return c.L >= 0.89 && c.L <= 0.93 ? c.hex : oklchToHex(0.89, Math.max(0.14, c.peak), c.h);
  if (c.cls === "chroma" && c.L > 0.86) return oklchToHex(0.74, Math.max(0.14, c.peak), c.h);
  return c.hex;
}

// ---- public ----

/** The picks of a colour list: valid hex, deduplicated, at most 3; empty → one default (bubblegum). */
export function normalizeColors(colors: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const c of colors) {
    const h = normHex(c);
    if (h && !out.includes(h)) out.push(h);
    if (out.length === MAX_LOOK_COLORS) break;
  }
  return out.length ? out : [DEFAULT_LOOK_COLOR];
}
export const DEFAULT_LOOK_COLOR = "#ff5ca3";

/** The whole look of a machine kind from 1–3 picked colours. */
export function deriveStyle(kind: LookKind, colors: readonly string[]): DerivedLook {
  const picks = normalizeColors(colors).map(col);
  const [a, b] = picks;
  // the hue driver: the main colour, or the first coloured accent when the main colour is neutral (black + gold)
  const lead = a.cls === "chroma" ? a : b?.cls === "chroma" ? b : null;

  const split = slotSplit(picks);
  const parts = picks.map((p, i) => shadesFor(p, split[i]));
  // picks first (in order), then every colour's other shades; exactly PALETTE_SLOTS entries
  const palette = [...picks.map((p) => p.hex), ...parts.flatMap((s) => s.slice(1))].slice(0, PALETTE_SLOTS);

  const body = bodyOf(a);
  const second = b ?? null;
  let accent: string;
  if (kind === 0) {
    // GACHA accent = lid / door flap / crank handle: the second colour, else a light shade of the main hue
    accent = second ? (second.cls !== "chroma" || second.L >= 0.6 ? second.hex : vivid(second)) : a.cls === "chroma" ? lightShade(a) : NEUTRAL_ACCENT[a.cls];
  } else {
    // CLAW accent = roof band / ledge / sign / joystick ball: the second colour, else the main hue's vivid step
    accent = second ? (second.cls === "chroma" && second.L < 0.5 ? vivid(second) : second.hex) : a.cls === "chroma" ? vivid(a) : NEUTRAL_ACCENT[a.cls];
  }
  const ledSrc = second ?? a;
  const led = ledSrc.cls === "chroma" ? ledTint(ledSrc) : NEUTRAL_LED[ledSrc.cls];
  const trim: DerivedStyle["trim"] = lead && isWarm(lead) ? 2 : 0;

  // backdrop / hall lights: left (key) in the lead hue, right (rim) in the accent hue, or the lead hue again, lighter
  let key = NEUTRAL_TONE.key;
  let rim = NEUTRAL_TONE.rim;
  if (lead) {
    key = vivid(lead);
    const other = lead === a && b?.cls === "chroma" ? b : null;
    rim = other ? vivid(other) : oklchToHex(Math.min(0.88, hexToOklch(key)[0] + 0.1), Math.max(0.12, lead.peak * 0.85), towards(lead.h, FAMILY[lead.fam].pale[0], 4));
  }
  const tone: StyleTone = { tonal: true, key, rim };
  if (kind === 1 && lead) tone.back = lead === a ? body : lead.hex;

  return { colors: picks.map((p) => p.hex), style: { body, accent, led, trim, globe: 0, palette }, tone };
}

// ---- renderer path: stored style → colours ----

export interface StoredStyle {
  body?: string;
  accent?: string;
  led?: string;
  trim?: number;
  globe?: number;
  palette?: readonly string[];
}

function sameStyle(s: StoredStyle, d: DerivedStyle): boolean {
  const lc = (x: string | undefined) => (x ?? "").toLowerCase();
  const pal = (s.palette ?? []).map(lc);
  return (
    lc(s.body) === d.body &&
    lc(s.accent) === d.accent &&
    lc(s.led) === d.led &&
    s.trim === d.trim &&
    s.globe === d.globe &&
    pal.length === d.palette.length &&
    pal.every((c, i) => c === d.palette[i])
  );
}

/**
 * The 1–3 colours a stored style stands for. A style the wizard derived gives back its exact picks (the palette head);
 * any other (older, hand-made) style maps to its dominant body hue plus, when there is one, a clearly different
 * coloured accent / LED (black or near-black bodies keep their gold: black + gold).
 */
export function lookColors(kind: LookKind, s: StoredStyle | null | undefined): string[] {
  const pal = (s?.palette ?? []).map((c) => normHex(c)).filter((c): c is string => !!c);
  if (s) for (let k = 1; k <= MAX_LOOK_COLORS && k <= pal.length; k++) if (sameStyle(s, deriveStyle(kind, pal.slice(0, k)).style)) return pal.slice(0, k);

  const bodyHex = normHex(s?.body);
  if (!bodyHex) return [DEFAULT_LOOK_COLOR];
  const body = col(bodyHex);
  const cand = [s?.accent, s?.led]
    .map((c) => normHex(c))
    .filter((c): c is string => !!c)
    .map(col)
    .filter((c) => c.cls === "chroma" && c.C >= 0.09);
  let second: Col | undefined;
  if (body.cls !== "chroma") second = cand.sort((x, y) => y.C - x.C)[0];
  // the accent part counts from 15° away (navy body + violet trim), the LED only from 35° (a tinted-white tube is no colour)
  else second = cand.find((c, i) => hueDist(c.h, body.h) >= (i === 0 && normHex(s?.accent) === c.hex ? 15 : 35));
  // a neutral body with no coloured accent: the most colourful ball of its palette, if any, as the accent
  if (body.cls !== "chroma" && !second) second = pal.map(col).filter((c) => c.cls === "chroma" && c.C >= 0.09).sort((x, y) => y.C - x.C)[0];
  return second ? [body.hex, second.hex] : [body.hex];
}

/** The look a machine renders with (host side; the stored style itself is never rewritten). */
export function machineLook(kind: LookKind, s: StoredStyle | null | undefined): DerivedLook {
  return deriveStyle(kind, lookColors(kind, s));
}

// ---- wizard swatches ----

export interface LookSwatch {
  hex: string;
  name: string;
  /** a preset that sets the main colour and an accent at once (black + gold) */
  pair?: string;
}

/**
 * Curated picks that read well under the neon / glow lighting (vivid enough for the bloom, not so dark they vanish).
 * Black & gold is the premium preset: a black body with gold trim, gold-tinted balls and a gold backdrop light.
 */
export const LOOK_SWATCHES: readonly LookSwatch[] = [
  { hex: "#ff5ca3", name: "Bubblegum" },
  { hex: "#e83fd0", name: "Magenta" },
  { hex: "#8b5cf6", name: "Grape" },
  { hex: "#2f6bff", name: "Cobalt" },
  { hex: "#22d3ee", name: "Ice" },
  { hex: "#2fd6a4", name: "Mint" },
  { hex: "#8fdc3c", name: "Lime" },
  { hex: "#ffc933", name: "Sunshine" },
  { hex: "#ff7a1a", name: "Tangerine" },
  { hex: "#ec2b45", name: "Cherry" },
  { hex: "#d9a93a", name: "Gold" },
  { hex: "#121016", name: "Black & gold", pair: "#d9a93a" },
];

/** A readable name for a picked colour (curated name, else its hue family, e.g. "Custom violet"). */
export function swatchName(hex: string): string {
  const h = normHex(hex);
  if (!h) return "Colour";
  const s = LOOK_SWATCHES.find((x) => x.hex === h);
  if (s) return s.pair ? "Black" : s.name;
  const c = col(h);
  if (c.cls !== "chroma") return c.cls === "black" ? "Black" : c.cls === "white" ? "White" : "Grey";
  return { red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", cyan: "Aqua", blue: "Blue", violet: "Violet", pink: "Pink" }[c.fam];
}
