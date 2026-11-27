/**
 * Machine style codec (INTERFACE.md §5): 64 bytes stored on-chain in `Machine.style`.
 * [0] version=1 · [1..4] body rgb · [4..7] accent rgb · [7] trim · [8] size · [9..12] led rgb ·
 * [12] palette count n (≤6) · [13..31] palette rgb×6 · [31] globe · rest 0.
 */
export const STYLE_LEN = 64;
export const STYLE_VERSION = 1;
export const MAX_PALETTE = 6;
export const TRIM_NAMES = ["Chrome", "Brass", "Gold", "Pearl"] as const;
export const SIZE_NAMES = ["Small", "Medium", "Large", "Huge"] as const;
export const GLOBE_NAMES = ["Clear", "Tinted", "Frosted"] as const;

export interface MachineStyle {
  version: 1;
  body: string; // #rrggbb
  accent: string;
  trim: 0 | 1 | 2 | 3; // chrome, brass, gold, pearl
  size: 0 | 1 | 2 | 3;
  led: string;
  palette: string[]; // ≤ 6 capsule / ball colors
  globe: 0 | 1 | 2;
}

export const DEFAULT_STYLE: MachineStyle = Object.freeze({
  version: 1,
  body: "#e23b5a",
  accent: "#ffd23f",
  trim: 0,
  size: 1,
  led: "#4df3ff",
  palette: ["#ff5c8a", "#ffd23f", "#4df3ff", "#7cff6b", "#b388ff", "#ff9f43"],
  globe: 0,
}) as MachineStyle;

function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.exec(hex.trim());
  if (!m) throw new Error(`invalid color: ${hex}`);
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function toHex(b: ArrayLike<number>, at: number): string {
  let s = "#";
  for (let i = 0; i < 3; i++) s += (b[at + i] & 0xff).toString(16).padStart(2, "0");
  return s;
}

const clampEnum = (v: number, max: number): number => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0);

export function encodeStyle(s: MachineStyle): number[] {
  const out = new Array<number>(STYLE_LEN).fill(0);
  out[0] = STYLE_VERSION;
  out.splice(1, 3, ...parseHex(s.body));
  out.splice(4, 3, ...parseHex(s.accent));
  out[7] = clampEnum(s.trim, 3);
  out[8] = clampEnum(s.size, 3);
  out.splice(9, 3, ...parseHex(s.led));
  const pal = (s.palette ?? []).slice(0, MAX_PALETTE);
  out[12] = pal.length;
  pal.forEach((c, i) => out.splice(13 + i * 3, 3, ...parseHex(c)));
  out[31] = clampEnum(s.globe, 2);
  return out;
}

/** Decodes 64 style bytes. Unknown versions / garbage fall back to DEFAULT_STYLE (never throws). */
export function decodeStyle(b: number[] | Uint8Array): MachineStyle {
  if (!b || b.length < 32 || b[0] !== STYLE_VERSION) return { ...DEFAULT_STYLE, palette: [...DEFAULT_STYLE.palette] };
  const n = Math.min(b[12], MAX_PALETTE);
  const palette: string[] = [];
  for (let i = 0; i < n; i++) palette.push(toHex(b, 13 + i * 3));
  return {
    version: 1,
    body: toHex(b, 1),
    accent: toHex(b, 4),
    trim: clampEnum(b[7], 3) as MachineStyle["trim"],
    size: clampEnum(b[8], 3) as MachineStyle["size"],
    led: toHex(b, 9),
    palette,
    globe: clampEnum(b[31], 2) as MachineStyle["globe"],
  };
}
