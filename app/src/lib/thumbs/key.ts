import type { MachineStyle } from "@lootcade/sdk";
import { MACHINE_SIZE } from "@/components/machines/styleUtils";
import { machineLook } from "@/lib/style/derive";

/**
 * Bump when the look of the stills changes (embed update, camera framing, snapshot size / format):
 * every key changes, so static files and IndexedDB entries from older renders are ignored.
 */
export const THUMB_VERSION = 8; // 8: look v4 (every machine in its derived colour look: one-hue balls, tinted glow backdrop, gacha gv 2); 7: look v2 production look (gacha glow sweep, no pedestal; claw hall; both 'hero' frame filling the card, juicy capsules); 6: photoreal r3 (capsule AO/jitter, pedestal LED spill, claw r3 look); 5: photoreal look, 2x SSAA stills

/** Still size (3:4, card shot). */
export const THUMB_W = 600;
export const THUMB_H = 800;

export type ThumbKind = 0 | 1; // 0 gacha, 1 claw

/** What a still depends on. */
export interface ThumbSpec {
  kind: ThumbKind;
  style: MachineStyle;
  title: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const col = (c: unknown, fb: string) => (typeof c === "string" && HEX.test(c) ? c.toLowerCase() : fb);
const en = <T extends number>(v: unknown, max: number, fb: T): T => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max ? (v as T) : fb);

/** Sanitised, field-ordered style (safe for the embeds and stable for hashing). */
export function thumbStyle(s: Partial<MachineStyle> | null | undefined): MachineStyle {
  return {
    version: 1,
    body: col(s?.body, "#e23b5a"),
    accent: col(s?.accent, "#ffd23f"),
    trim: en(s?.trim, 3, 0),
    // every machine renders at the one fixed size (MachineStage does the same), so the key holds the constant:
    // a still keyed with another size is never served again
    size: MACHINE_SIZE,
    led: col(s?.led, "#4df3ff"),
    palette: (Array.isArray(s?.palette) ? s.palette : []).filter((c) => typeof c === "string" && HEX.test(c)).slice(0, 6).map((c) => c.toLowerCase()),
    globe: en(s?.globe, 2, 0),
  };
}

export const thumbTitle = (t: string | null | undefined) => String(t ?? "").trim().slice(0, 64);

/** look v4: the spec holds the DERIVED style the still renders (lib/style/derive.ts), so the key follows the derivation. */
export function thumbSpec(kind: number, style: Partial<MachineStyle> | null | undefined, title: string | null | undefined): ThumbSpec {
  const k = kind === 1 ? 1 : 0;
  const stored = thumbStyle(style);
  return { kind: k, style: thumbStyle({ ...stored, ...machineLook(k, stored).style }), title: thumbTitle(title) };
}

/** 32-bit FNV-1a. */
function fnv(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** `gacha-<hash>` / `claw-<hash>`; the hash covers THUMB_VERSION, kind, every style field and the title. */
export function thumbKey(spec: ThumbSpec): string {
  const s = spec.style;
  const canon = [THUMB_VERSION, spec.kind, s.body, s.accent, s.led, s.trim, s.size, s.globe, s.palette.join(","), spec.title].join("|");
  const h = fnv(canon).toString(36).padStart(7, "0") + fnv(canon, 0x9747b28c).toString(36).padStart(7, "0");
  return `${spec.kind === 1 ? "claw" : "gacha"}-${h}`;
}
