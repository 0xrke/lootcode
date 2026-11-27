import type { MachineStyle } from "./types";

/** common, rare, epic, legendary */
export const RARITY_COLORS: [string, string, string, string] = ["#a3aab5", "#3b9bff", "#b45cff", "#ffb321"];
export const RARITY_NAMES = ["Common", "Rare", "Epic", "Legendary"] as const;

export const DEFAULT_PALETTE = ["#ff5c8a", "#ffd23f", "#3ec9ff", "#7ee081", "#b38cff", "#ff9f43"];

/**
 * The one machine size every machine renders at (SDK `style.size` 1 = "Medium"). The size choice is gone from the
 * UI: scaling a machine never changed the capsules / balls relative to it. `style.size` stays in the on-chain data
 * model, but hosts force it to this before styling a machine (MachineStage, card stills, 2D cards).
 */
export const MACHINE_SIZE = 1 as const;

/** A pleasant default look for previews / unknown styles. */
export const PREVIEW_STYLE: MachineStyle = {
  version: 1,
  body: "#ff6b9a",
  accent: "#ffd166",
  trim: 0,
  size: 1,
  led: "#7cf7ff",
  palette: DEFAULT_PALETTE,
  globe: 1,
};

export interface MetalSpec {
  color: string;
  metalness: number;
  roughness: number;
}

export const TRIM_METALS: MetalSpec[] = [
  { color: "#dfe4ea", metalness: 0.9, roughness: 0.22 }, // chrome
  { color: "#c9a45c", metalness: 0.85, roughness: 0.35 }, // brass
  { color: "#ffcc4d", metalness: 0.95, roughness: 0.2 }, // gold
  { color: "#f4eee6", metalness: 0.25, roughness: 0.3 }, // pearl
];

const HEX = /^#?[0-9a-fA-F]{6}$/;

export function safeColor(c: string | undefined, fallback: string): string {
  if (!c || !HEX.test(c)) return fallback;
  return c.startsWith("#") ? c : `#${c}`;
}

export function trimMetal(style: MachineStyle): MetalSpec {
  return TRIM_METALS[style.trim] ?? TRIM_METALS[0];
}

/** Normalized style: every color valid, palette non-empty. */
export function normalizeStyle(s: MachineStyle | null | undefined): MachineStyle {
  const st = s ?? PREVIEW_STYLE;
  const palette = (st.palette ?? []).filter((c) => HEX.test(c)).map((c) => safeColor(c, "#ffffff"));
  return {
    version: 1,
    body: safeColor(st.body, PREVIEW_STYLE.body),
    accent: safeColor(st.accent, PREVIEW_STYLE.accent),
    led: safeColor(st.led, PREVIEW_STYLE.led),
    trim: ([0, 1, 2, 3].includes(st.trim) ? st.trim : 0) as MachineStyle["trim"],
    size: MACHINE_SIZE,
    globe: ([0, 1, 2].includes(st.globe) ? st.globe : 1) as MachineStyle["globe"],
    palette: palette.length ? palette.slice(0, 6) : DEFAULT_PALETTE,
  };
}

/** Height multiplier for the size variant (mini, standard, large, jumbo). */
export function sizeFactor(size: number): number {
  return [0.86, 1, 1.12, 1.24][size] ?? 1;
}

export interface GlassSpec {
  color: string;
  opacity: number;
  roughness: number;
}

/** Glass finish for the gacha globe / claw box: 0 clear, 1 tinted (accent), 2 frosted (sdk GLOBE_NAMES). */
export function glassSpec(style: MachineStyle): GlassSpec {
  if (style.globe === 1) return { color: shade(style.accent, 0.35), opacity: 0.26, roughness: 0.08 };
  if (style.globe === 2) return { color: "#ffffff", opacity: 0.42, roughness: 0.65 };
  return { color: "#e8f6ff", opacity: 0.14, roughness: 0.05 };
}

export function shade(hex: string, amount: number): string {
  const c = safeColor(hex, "#888888").slice(1);
  const n = parseInt(c, 16);
  const f = (v: number) => {
    const out = amount >= 0 ? v + (255 - v) * amount : v * (1 + amount);
    return Math.max(0, Math.min(255, Math.round(out)));
  };
  const r = f((n >> 16) & 255),
    g = f((n >> 8) & 255),
    b = f(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** Deterministic PRNG (mulberry32) so layouts are stable across renders. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
