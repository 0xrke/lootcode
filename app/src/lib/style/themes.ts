/**
 * look v3: tonal machine styles (dev experiment, switched by URL params in components/machines/embed.ts).
 *
 *   ?theme=bubblegum|grape|mint|ocean|sunset  a whole one-hue machine: body, accent, LED, trim, globe and a ball palette
 *                                             of 6 shades of that hue (pearl tint → deep tone), per machine kind
 *   ?mono=<hex>                               keeps the machine's own body; only the balls become 6 shades of that hue
 *
 * Both combine (`?theme=grape&mono=ff5fa2`: the grape machine with pink balls). Without either param nothing changes.
 * Pure and three-free (no DOM): the ladders are built in OKLCH, so every step has an even perceived lightness gap.
 */

export const THEME_NAMES = ["bubblegum", "grape", "mint", "ocean", "sunset"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];

/** The style fields a theme sets (the embed style shape of components/machines/embed.ts, without size). */
export interface ThemeMachine {
  body: string;
  accent: string;
  led: string;
  /** 0 chrome, 1 brass, 2 gold, 3 pearl */
  trim: 0 | 1 | 2 | 3;
  /** 0 clear, 1 tinted (accent), 2 frosted */
  globe: 0 | 1 | 2;
}

export interface Theme {
  name: ThemeName;
  label: string;
  /** 6 shades of one hue, pale → deep: a pearl tint, light, candy, vivid, deep, deepest. */
  palette: string[];
  /** GACHA: body = cast body paint, accent = lid / door flap / crank handle (+ globe tint), led = pedestal neon. */
  gacha: ThemeMachine;
  /** CLAW: body = cabinet lacquer + marquee, accent = roof band / ledge / sign / joystick ball, led = bulbs + strips. */
  claw: ThemeMachine;
}

/**
 * The five tonal themes. Each palette is one hue family laddered in OKLCH (L ≈ .95 → .4–.6, chroma peaking in the vivid
 * step; warm hues end higher, L ≥ .5, so pinks end in raspberry, not wine, and oranges in vermilion, not brown).
 * The machine colours sit inside the same family: a body a step deeper than the candy shades so the balls pop against
 * it, the LED as the most saturated tone. GACHA accent = a light shade (tinted-metal lid, door flap, crank), pearl trim
 * on the candy themes (a cream coin mech, the classic gumball look; chrome reads as a black mirror in the hall).
 * CLAW accent = the vivid shade (roof fascia, ledge, joystick ball, sign): a pale one read beige on the fascia.
 */
export const THEMES: Record<ThemeName, Theme> = {
  bubblegum: {
    name: "bubblegum",
    label: "Bubblegum",
    // pearl pink, blush, baby pink, bubblegum, hot pink, raspberry
    palette: ["#ffe4ee", "#ffbfd7", "#ff8fbd", "#ff5ca3", "#e8327f", "#b8185e"],
    gacha: { body: "#ff5ea2", accent: "#ffb3d0", led: "#ff4fb0", trim: 3, globe: 0 },
    claw: { body: "#ff7ab6", accent: "#ff5ca3", led: "#ff58b4", trim: 0, globe: 0 },
  },
  grape: {
    name: "grape",
    label: "Grape",
    // pearl lilac, lilac, lavender, grape, violet, deep violet
    palette: ["#f1eaff", "#d9c6ff", "#b897ff", "#9466fb", "#7442e0", "#5226b0"],
    gacha: { body: "#7a40ee", accent: "#d9c6ff", led: "#a06bff", trim: 0, globe: 0 },
    claw: { body: "#4c22a8", accent: "#9466fb", led: "#a874ff", trim: 0, globe: 0 },
  },
  mint: {
    name: "mint",
    label: "Mint",
    // pearl mint, mint cream, mint, jade, emerald, deep jade
    palette: ["#e2fbf0", "#b2f2d8", "#75e3bc", "#38c99c", "#17a382", "#0d7a64"],
    gacha: { body: "#2cc795", accent: "#b2f2d8", led: "#3dffc4", trim: 3, globe: 0 },
    claw: { body: "#2fc79b", accent: "#38c99c", led: "#4dffcf", trim: 0, globe: 0 },
  },
  ocean: {
    name: "ocean",
    label: "Ocean",
    // pearl sky, baby blue, sky, azure, cobalt, deep cobalt
    palette: ["#e5f2ff", "#b3daff", "#72baff", "#3a92ff", "#2466e0", "#1a3f9e"],
    gacha: { body: "#2470e8", accent: "#b3daff", led: "#40c4ff", trim: 0, globe: 0 },
    claw: { body: "#1b46b8", accent: "#3a92ff", led: "#44c6ff", trim: 0, globe: 0 },
  },
  sunset: {
    name: "sunset",
    label: "Sunset",
    // pearl peach, apricot, mango, tangerine, orange-red, vermilion (no dark oranges: those read as brown)
    palette: ["#fff0e2", "#ffd29c", "#ffb35c", "#ff8c33", "#ff6324", "#d9401a"],
    gacha: { body: "#ff7432", accent: "#ffd29c", led: "#ff9440", trim: 2, globe: 0 },
    claw: { body: "#ff7530", accent: "#ff8c33", led: "#ffa04c", trim: 2, globe: 0 },
  },
};

// ---- OKLab / OKLCH (Björn Ottosson) ----

type RGB = [number, number, number];
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function rgbToHex([r, g, b]: RGB): string {
  const h = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** sRGB hex → OKLCH [L 0..1, C, h degrees]. */
export function hexToOklch(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as RGB;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

/** OKLCH → linear sRGB (may be out of gamut). */
function oklchToLinear(L: number, C: number, h: number): RGB {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (c: RGB) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH → sRGB hex, chroma reduced (hue and lightness kept) until the colour fits sRGB. */
export function oklchToHex(L: number, C: number, h: number): string {
  let c = oklchToLinear(L, C, h);
  if (!inGamut(c)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(L, mid, h))) lo = mid;
      else hi = mid;
    }
    c = oklchToLinear(L, lo, h);
  }
  return rgbToHex(c.map(toGamma) as RGB);
}

// ---- mono ladder ----

/** OK lightness of the 6 steps, pale → deep (pearl tint, light, candy, vivid, deep, deepest). */
const LADDER_L = [0.955, 0.87, 0.78, 0.69, 0.585, 0.455];
/** Chroma of each step × the hue's peak chroma: a near-white pearl tint, juicy middle, rich (not muddy) deep end. */
const LADDER_C = [0.16, 0.46, 0.78, 1, 0.98, 0.82];
/** Hue drift in degrees: pale steps lean towards warm yellow (95°), deep steps towards cool blue-violet (285°). */
const LADDER_SHIFT = [7, 5, 2, 0, -3, -6];
const WARM_H = 95;
const COOL_H = 285;

/** Signed shortest-arc distance from `from` to `to` (degrees, -180..180). */
const arc = (from: number, to: number) => ((to - from + 540) % 360) - 180;

/**
 * 6 shades of one hue from a hex (pale → deep), for `?mono=`: a lightness ladder in OKLCH with a slight hue drift and
 * a juicy chroma (a dull pick is lifted to candy chroma; a true grey stays a grey ladder). The picked colour itself
 * replaces the step closest to its lightness, so the exact hex is always in the pile.
 */
export function monoPalette(hex: string): string[] {
  const src = normalizeHex(hex);
  if (!src) return [];
  const [L0, C0, h0] = hexToOklch(src);
  const grey = C0 < 0.025;
  const peak = grey ? C0 : Math.min(0.32, Math.max(0.13, C0 * 1.05));
  // the picked colour takes the step nearest its lightness; the other steps are re-spaced evenly above / below it,
  // so no two shades end up a hair apart (e.g. a vivid red at L .64 next to the .585 step)
  let k = 0;
  LADDER_L.forEach((L, i) => {
    if (Math.abs(L - L0) < Math.abs(LADDER_L[k] - L0)) k = i;
  });
  const n = LADDER_L.length;
  const La = Math.min(0.96, Math.max(0.35, L0));
  const top = Math.max(LADDER_L[0], La);
  const bottom = Math.min(LADDER_L[n - 1], La - 0.08);
  const lightness = LADDER_L.map((_, i) => (i < k ? top + ((La - top) * i) / k : i > k ? La + ((bottom - La) * (i - k)) / (n - 1 - k) : La));
  return lightness.map((L, i) => {
    if (i === k) return src;
    const s = LADDER_SHIFT[i];
    const d = arc(h0, s >= 0 ? WARM_H : COOL_H);
    // drift towards the target hue, never past it
    const h = grey ? h0 : (h0 + Math.sign(d) * Math.min(Math.abs(s), Math.abs(d)) + 360) % 360;
    return oklchToHex(L, peak * LADDER_C[i], h);
  });
}

// ---- params ----

const HEX6 = /^#?[0-9a-fA-F]{6}$/;
function normalizeHex(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  return HEX6.test(t) ? `#${t.replace("#", "").toLowerCase()}` : null;
}

/** The tonal style switches of a URL (`?theme=`, `?mono=`); only valid, present values. */
export interface StyleParams {
  theme?: ThemeName;
  /** `#rrggbb` */
  mono?: string;
}

export function parseStyleParams(q: URLSearchParams): StyleParams {
  const out: StyleParams = {};
  const theme = q.get("theme")?.trim().toLowerCase();
  if (theme && (THEME_NAMES as readonly string[]).includes(theme)) out.theme = theme as ThemeName;
  const mono = normalizeHex(q.get("mono"));
  if (mono) out.mono = mono;
  return out;
}

/** The style fields the params force for a machine kind (0 gacha, 1 claw); null = nothing to override. */
export interface StyleOverride {
  body?: string;
  accent?: string;
  led?: string;
  trim?: number;
  globe?: number;
  palette?: string[];
}

export function styleOverride(kind: 0 | 1, p: StyleParams): StyleOverride | null {
  const out: StyleOverride = {};
  if (p.theme) {
    const t = THEMES[p.theme];
    Object.assign(out, kind === 1 ? t.claw : t.gacha, { palette: t.palette.slice() });
  }
  if (p.mono) {
    const pal = monoPalette(p.mono);
    if (pal.length) out.palette = pal;
  }
  return Object.keys(out).length ? out : null;
}

// ---- look v3 polish: tone (how the embeds treat a tonal palette and light it) ----

/**
 * What a tonal style tells the embeds beyond the style fields (passed as `look.tone`, mount time; null = nothing):
 *   tonal  the palette is a shade ladder: the gacha keeps every step as is (no candy compression of the pale steps,
 *          vendor/gacha/capsule/capsuleMesh.js), cream halves become the palest step
 *   key    GACHA: the hall's coloured key (the pink rim light / env strips / glow-sweep bloom screen-left)
 *   rim    GACHA: the second rim (the blue one screen-right): the key's hue, lighter and 35° cooler
 *   back   CLAW (?theme only): the body colour the quilted back panel / interior glow take a little of
 */
export interface StyleTone {
  tonal: true;
  key: string;
  rim: string;
  back?: string;
}

export function styleTone(kind: 0 | 1, p: StyleParams): StyleTone | null {
  if (!p.theme && !p.mono) return null;
  const t = p.theme ? THEMES[p.theme] : null;
  const pal = p.mono ? monoPalette(p.mono) : t ? t.palette : [];
  if (!pal.length) return null;
  const m = t ? (kind === 1 ? t.claw : t.gacha) : null;
  // mono: the vivid step keys the hall; a theme keys it with its LED (unless mono recolours the balls of that theme)
  const key = p.mono || !m ? pal[3] : m.led;
  // the second rim: the key's hue turned 35° cooler (bubblegum → orchid, grape → periwinkle), lighter — one family, but
  // the globe keeps a light / cool side (a pale step of the same hue read as a grey haze on the sweep)
  const [, kc, kh] = hexToOklch(key);
  const out: StyleTone = { tonal: true, key, rim: oklchToHex(0.72, Math.max(0.12, kc * 0.9), (kh + 325) % 360) };
  if (kind === 1 && m) out.back = m.body;
  return out;
}
