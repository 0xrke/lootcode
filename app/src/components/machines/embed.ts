/**
 * Thin typed bridge to the vendored vanilla three.js machines (src/vendor/claw, src/vendor/gacha).
 * Both modules touch window/document, so they are only ever loaded with a dynamic import() on the client.
 */
import type { MachineKind, MachineStyle, PrizeVisual } from "./types";
import { MACHINE_SIZE } from "./styleUtils";
// three-free tier table of the shared photo pipeline (vendor/photo/quality.js): one rule for both machines
import { pickQuality as photoPickQuality } from "@/vendor/photo/quality.js";
// look v2: shared look-switch vocabulary (three-free)
import { normalizeLook } from "@/vendor/photo/look.js";
// look v3: tonal themes (?theme= / ?mono=), three-free
import { parseStyleParams, styleOverride, styleTone, type StyleOverride, type StyleParams, type StyleTone } from "@/lib/style/themes";
// look v4: every machine's look derives from 1–3 colours (body, trim, LEDs, balls, backdrop tone), three-free
import { machineLook } from "@/lib/style/derive";

/** Style shape both embeds take (`MachineStyle` without `version`). */
export interface EmbedStyle {
  body: string;
  accent: string;
  led: string;
  trim: number;
  size: number;
  palette: string[];
  globe: number;
}

export type EmbedEventHandler = (name: string, payload: Record<string, unknown> | undefined) => void;

/**
 * look v2: scene look switches (vendor/photo/look.js; both EMBED.md files). Every field is optional; unknown values
 * fall back to the embed's default.
 * - bg: "hall" night arcade bokeh hall (default) · "hall-dim" darker, more blurred hall · "glow" dark studio sweep with
 *   pink / blue haze · "off" transparent canvas (the stage shows through) with contact shadow + soft floor reflection ·
 *   "void" "off" without any floor
 * - pedestal (gacha): "plinth" (default) · "none"
 * - frame: "current" · "close" (the machine fills the stage; the gacha's default on a live machine page) · "hero"
 * - bgColor: CSS colour painted behind a transparent canvas (null: the host shows through)
 */
export type LookBg = "hall" | "hall-dim" | "glow" | "off" | "void";
export interface EmbedLook {
  bg?: LookBg;
  pedestal?: "plinth" | "none";
  frame?: "current" | "close" | "hero";
  bgColor?: string | null;
  /** look v3 (gacha only, mount time): 2 = composition variant (fewer, bigger capsules, lit globe; vendor/gacha/EMBED.md). */
  gv?: 1 | 2;
  /** look v3 (both machines, also via setLook): ball / capsule surface finish; "current" = the shipped look. */
  finish?: LookFinish;
  /** look v3: how the embed treats and lights a tonal palette (lib/style/themes.ts). look v4: every machine has one
   *  (derived from its colours, lib/style/derive.ts); `setLook({ tone })` recolours the backdrop lights at runtime. */
  tone?: StyleTone;
}
/** look v3: the finishes of vendor/photo/finish.js BALL_FINISHES (kept here three-free). */
export const LOOK_FINISHES = ["current", "satin", "pastel", "jelly"] as const;
export type LookFinish = (typeof LOOK_FINISHES)[number];

export interface EmbedOptions {
  style: EmbedStyle;
  title: string;
  prizes: PrizeVisual[];
  interactive?: boolean;
  muted?: boolean;
  roundSeconds?: number;
  /** Render tier. Hosts pass the result of `pickTier()`; the embeds' own "auto" is cheaper for passive previews. */
  quality?: "auto" | Tier;
  onEvent?: EmbedEventHandler;
  signal?: AbortSignal;
  debug?: boolean;
  /** CLAW: scales the idle (whole-machine) framing; 1 = edge to edge (vendored default). */
  idleMargin?: number;
  /** GACHA: passive-preview orbit (amplitude in degrees, period in seconds). Peak speed = deg·2π/period °/s. */
  orbit?: { deg: number; period: number };
  /** look v2: background / pedestal / framing switches (see `EmbedLook`). */
  look?: EmbedLook;
}

/** Methods shared by both embeds (see vendor/claw/EMBED.md, vendor/gacha/EMBED.md). */
export interface MachineEmbed {
  readonly canvas: HTMLCanvasElement;
  setStyle(s: Partial<EmbedStyle>): void;
  setTitle(t: string): void;
  setPrizes(list: PrizeVisual[]): void;
  setPhase(p: "idle" | "ready" | "busy" | "playing"): void;
  resolve(r: { prizeIndex: number | null }): unknown;
  abort(): unknown;
  reset(): void;
  setMuted(b: boolean): void;
  resize(): void;
  snapshot(o?: { width?: number; height?: number; type?: string; quality?: "ultra" | "fast" | number; encoderQuality?: number; zoomOut?: number }): Promise<Blob | null>;
  /** Resolves once the photo look is final (queued env / probe re-captures done). */
  whenLookReady?(): Promise<void>;
  /** look v2: switch the look at runtime (partial); returns the full look now in effect. */
  setLook?(look: EmbedLook): Required<EmbedLook>;
  dispose(): void;
  // claw only
  steer?(x: number, z: number): void;
  drop?(): boolean;
  state?(): { phase: string; locked: boolean; roundActive: boolean };
  // gacha only
  turn?(): Promise<boolean>;
  playMany?(results: { prizeIndex: number | null }[]): Promise<{ aborted: boolean; count: number }>;
  skip?(): void;
}

type Factory = (container: HTMLElement, opts: EmbedOptions & { assetBase: string; environment: Environment }) => Promise<MachineEmbed>;

/** Scene environment per kind: the shared night-arcade hall (claw arcadeKit). Gacha switches once its build adopts arcadeKit. */
type Environment = "arcade" | "studio";
const ENVIRONMENT: Record<0 | 1, Environment> = { 0: "arcade", 1: "arcade" };

const ASSET_BASE: Record<MachineKind, string> = { 0: "/machines/gacha/", 1: "/machines/claw/" };

const factories: Partial<Record<MachineKind, Promise<Factory>>> = {};

function loadFactory(kind: MachineKind): Promise<Factory> {
  const cached = factories[kind];
  if (cached) return cached;
  const p: Promise<Factory> =
    kind === 1
      ? import("@/vendor/claw/embed.js").then((m) => m.createClawMachine as unknown as Factory)
      : import("@/vendor/gacha/embed.js").then((m) => m.createGachaMachine as unknown as Factory);
  // a failed chunk load must be retryable (e.g. dev server restart)
  factories[kind] = p.catch((e) => {
    delete factories[kind];
    throw e;
  });
  return factories[kind]!;
}

/** Starts fetching the 3D bundle for a kind (e.g. on hover) without mounting anything. */
export function preloadMachine(kind: MachineKind): void {
  void loadFactory(kind).catch(() => undefined);
}

// ---- quality tiers (photo pipeline: vendor/photo/quality.js) ----

export type Tier = "high" | "medium" | "low";
const TIER_CAP_KEY = "lootcade:gpu-tier-cap";

function readTierCap(): Tier | null {
  try {
    const v = localStorage.getItem(TIER_CAP_KEY);
    return v === "medium" || v === "low" ? v : null;
  } catch {
    return null;
  }
}

/**
 * Tier for a live stage: desktop with a fine pointer → high, coarse pointer / mobile / small GPU → low, otherwise
 * medium (the photo pipeline's rule). A demotion recorded by the frame-rate governor (`demoteTier`) caps it on
 * this device. Client only.
 */
export function pickTier(): Tier {
  const t = photoPickQuality(null, "auto") as Tier;
  const cap = readTierCap();
  if (cap === "low" || (cap === "medium" && t === "high")) return cap;
  return t;
}

/** One step down from `from`, remembered on this device for later mounts. */
export function demoteTier(from: Tier): Tier {
  const next: Tier = from === "high" ? "medium" : "low";
  try {
    localStorage.setItem(TIER_CAP_KEY, next);
  } catch {
    /* private mode: this mount only */
  }
  return next;
}

/** The governor is off under automation (screenshots / e2e must be deterministic) and when there is no window. */
const governorEnabled = () => typeof window !== "undefined" && !(typeof navigator !== "undefined" && navigator.webdriver);

/**
 * Frame-rate governor for a mounted stage. It samples requestAnimationFrame intervals while the canvas is on
 * screen and the tab is visible, skipping the first seconds (shader compiles, env capture). When the median
 * interval stays above `slowMs` for two windows in a row, it calls `onSlow` once and stops.
 * Returns a stop function.
 */
export function watchFrameRate(el: HTMLElement, onSlow: (medianMs: number) => void, { warmupMs = 4000, windowMs = 3000, slowMs = 26 } = {}): () => void {
  if (!governorEnabled()) return () => {};
  let raf = 0;
  let stopped = false;
  let onScreen = true;
  let last = 0;
  let windowStart = 0;
  let strikes = 0;
  const samples: number[] = [];
  const t0 = performance.now();
  const io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((e) => (onScreen = e.some((x) => x.isIntersecting))) : null;
  io?.observe(el);
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(raf);
    io?.disconnect();
  };
  const tick = (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(tick);
    const dt = now - last;
    last = now;
    // paused, hidden or just resumed (a gap of a second or more): start a fresh window
    if (!onScreen || document.hidden || dt > 1000 || now - t0 < warmupMs) {
      samples.length = 0;
      windowStart = now;
      return;
    }
    samples.push(dt);
    if (now - windowStart < windowMs) return;
    const med = samples.sort((a, b) => a - b)[samples.length >> 1] ?? 0;
    samples.length = 0;
    windowStart = now;
    strikes = med > slowMs ? strikes + 1 : 0;
    if ((globalThis as { __lcGovLog?: boolean }).__lcGovLog) console.info(`[MachineStage] governor window median ${med.toFixed(1)} ms, strikes ${strikes}`);
    if (strikes >= 2) {
      stop();
      onSlow(med);
    }
  };
  raf = requestAnimationFrame((now) => {
    last = windowStart = now;
    tick(now);
  });
  return stop;
}

let webglOk: boolean | null = null;
/** Cheap one-time WebGL probe; the context is released right away. */
export function hasWebGL(): boolean {
  if (webglOk !== null) return webglOk;
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") ?? c.getContext("webgl")) as WebGLRenderingContext | null;
    webglOk = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    webglOk = false;
  }
  return webglOk;
}

/**
 * Mounts a 3D machine into `container` (one `<canvas>` is appended). Client only.
 * Rejects with an `AbortError` when `opts.signal` aborts during the mount; the caller must `dispose()` the result.
 * Also usable for off-screen thumbnails: `const m = await mountMachine(kind, el, {...}); const png = await m.snapshot(...)`.
 */
export async function mountMachine(kind: MachineKind, container: HTMLElement, opts: EmbedOptions): Promise<MachineEmbed> {
  const create = await loadFactory(kind);
  if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const k = kind === 1 ? 1 : 0;
  // look v4: the production look (glow backdrop, whole machine, mirror-gloss balls, gacha gv 2) under the host's look;
  // look v2: dev URL overrides (?bg=&pedestal=&frame=&bgColor=&gv=&finish=) win over both; dev builds only
  const look: EmbedLook = { ...productionLook(k), ...opts.look, ...lookParams() };
  // look v4: the stored style is rendered as its derived colour look (dev ?raw=1: the stored style as is, no tone)
  const raw = rawStyleParam();
  const derived = raw ? null : machineLook(k, opts.style);
  const base: EmbedStyle = derived ? toEmbedStyle({ ...opts.style, ...derived.style, version: 1 } as MachineStyle) : opts.style;
  // look v3: dev URL tonal themes (?theme= / ?mono=) restyle this mount on top
  const sp = styleParams();
  const over = styleOverride(k, sp);
  const style = over ? withStyleOverride(base, over) : base;
  const devTone = styleTone(k, sp); // look v3 polish: tonal palette + hall tint (null without the params)
  const tone = devTone ?? derived?.tone ?? null;
  if (tone) look.tone = tone;
  const m = await create(container, { ...opts, style, look, assetBase: ASSET_BASE[kind], environment: ENVIRONMENT[kind] });
  trackForLookLab(m);
  trackForStyleLab(m, kind, base, over); // look v3
  if (!raw) deriveOnSetStyle(m, k, opts.style, devTone ? null : tone); // look v4
  return m;
}

// ---- look v4: production look + derived colours ----

/**
 * The backdrop every machine renders on: the 'glow' studio sweep, tinted by the machine's colours (look.tone). The
 * claw was compared on both (shots/look4/bg-*): the tinted glow keeps the whole cabinet readable and in its own hue,
 * where the night hall's fixed pink / cyan bokeh fights a one-hue machine.
 */
export const PRODUCTION_BG: Record<0 | 1, LookBg> = { 0: "glow", 1: "glow" };

/**
 * look v4 production defaults (owner picks, shots/look3/TOP-variants.jpg): the whole machine in frame ('hero') on every
 * stage, live pages included (a round still pushes in: claw → play camera, gacha → crank + chute shot, then back),
 * today's mirror-gloss ball mix (`finish: 'current'`) and the gacha's bigger capsules (`gv: 2`).
 */
export function productionLook(kind: 0 | 1): EmbedLook {
  return { bg: PRODUCTION_BG[kind], frame: "hero", finish: "current", ...(kind === 0 ? { gv: 2 as const, pedestal: "none" as const } : {}) };
}

/** `?raw=1`: render the stored style as is (no derived colours, no tone), for comparison; dev builds only. */
export function rawStyleParam(search?: string): boolean {
  if (!lookParamsEnabled() || (search === undefined && typeof window === "undefined")) return false;
  return new URLSearchParams(search ?? window.location.search).get("raw") === "1";
}

const toneKey = (t: StyleTone | null | undefined) => (t ? `${t.key}|${t.rim}|${t.back ?? ""}` : "");

/**
 * Later host `setStyle` calls (MachineStage pushes every change, e.g. the create wizard's colour picks) go through the
 * same derivation; a changed tone is pushed with `setLook({ tone })` (no remount). `tone` null = keep the mount's tone
 * (a dev ?theme= / ?mono= tone).
 */
function deriveOnSetStyle(m: MachineEmbed, kind: 0 | 1, host: EmbedStyle, tone: StyleTone | null) {
  const set = m.setStyle.bind(m);
  let cur = { ...host };
  let curTone = toneKey(tone);
  m.setStyle = (s: Partial<EmbedStyle>) => {
    cur = { ...cur, ...s };
    const d = machineLook(kind, cur);
    set(toEmbedStyle({ ...cur, ...d.style, version: 1 } as MachineStyle));
    if (tone && m.setLook && toneKey(d.tone) !== curTone) {
      curTone = toneKey(d.tone);
      m.setLook({ tone: d.tone });
    }
  };
}

// ---- look v2: dev-only look experiments ----

/** URL look params are read in dev builds, or in production when NEXT_PUBLIC_LOOK_PARAMS=1. */
export const lookParamsEnabled = () => process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_LOOK_PARAMS === "1";

/**
 * `?bg=&pedestal=&frame=&bgColor=` of the current page as an `EmbedLook` (only the valid, present keys; `{}` when
 * disabled). E.g. `/m/<address>?bg=glow&frame=close`, `/dev/lab/photo?kind=gacha&bg=off&pedestal=none`.
 */
export function lookParams(search?: string): EmbedLook {
  if (!lookParamsEnabled() || (search === undefined && typeof window === "undefined")) return {};
  const q = new URLSearchParams(search ?? window.location.search);
  const raw: Record<string, string> = {};
  for (const k of ["bg", "pedestal", "frame", "bgColor"]) {
    const v = q.get(k);
    if (v) raw[k] = v;
  }
  // look v3: ?gv=2 — the gacha composition variant (mount time; the claw ignores it)
  const gv: EmbedLook = q.get("gv") === "2" ? { gv: 2 } : {};
  // look v3: ?finish=current|satin|pastel|jelly — ball / capsule surface finish, both machines (vendor/photo/finish.js)
  const fin = q.get("finish");
  if (fin && (LOOK_FINISHES as readonly string[]).includes(fin)) gv.finish = fin as LookFinish;
  if (!Object.keys(raw).length) return gv;
  const all = normalizeLook(raw) as Required<EmbedLook>;
  const out: EmbedLook = { ...gv };
  if (raw.bg && all.bg === raw.bg) out.bg = all.bg;
  if (raw.pedestal && all.pedestal === raw.pedestal) out.pedestal = all.pedestal;
  if (raw.frame && all.frame === raw.frame) out.frame = all.frame;
  if (raw.bgColor && all.bgColor) out.bgColor = all.bgColor;
  return out;
}

const lookLab = new Set<MachineEmbed>();
/**
 * Dev builds: `window.__lcLook({ bg: "glow" })` switches every mounted machine at runtime (no remount) and returns
 * their looks; `window.__lcLook()` only reports them.
 */
function trackForLookLab(m: MachineEmbed) {
  if (!lookParamsEnabled() || typeof window === "undefined" || !m.setLook) return;
  lookLab.add(m);
  const dispose = m.dispose.bind(m);
  m.dispose = () => {
    lookLab.delete(m);
    dispose();
  };
  (window as unknown as { __lcLook?: (l?: EmbedLook) => unknown[] }).__lcLook = (l?: EmbedLook) =>
    [...lookLab].map((x) => (l ? x.setLook?.(l) : (x as unknown as { look?: EmbedLook }).look));
}

// ---- look v3: dev-only tonal themes (lib/style/themes.ts) ----

/**
 * `?theme=bubblegum|grape|mint|ocean|sunset&mono=<hex>` of the current page (only the valid, present keys; `{}` when
 * look params are disabled). `theme` restyles the whole machine in one hue, `mono` replaces only the ball palette.
 */
export function styleParams(search?: string): StyleParams {
  if (!lookParamsEnabled() || (search === undefined && typeof window === "undefined")) return {};
  return parseStyleParams(new URLSearchParams(search ?? window.location.search));
}

/** `s` with the override's fields; a partial `setStyle` only gets the fields it carries. */
function withStyleOverride<T extends Partial<EmbedStyle>>(s: T, over: StyleOverride, partial = false): T {
  const out: Partial<EmbedStyle> = { ...s };
  for (const k of Object.keys(over) as (keyof StyleOverride)[]) if (!partial || k in s) (out as Record<string, unknown>)[k] = over[k];
  return toEmbedStyleFields(out) as T;
}

/** Re-sanitises the fields present (hex colours, trim 0..3, globe 0..2, palette ≤ 6 hex). */
function toEmbedStyleFields(s: Partial<EmbedStyle>): Partial<EmbedStyle> {
  const full = toEmbedStyle(s as MachineStyle);
  const out: Partial<EmbedStyle> = {};
  for (const k of Object.keys(s) as (keyof EmbedStyle)[]) (out as Record<string, unknown>)[k] = k === "size" ? s.size : full[k];
  return out;
}

const styleLab = new Map<MachineEmbed, { kind: MachineKind; host: EmbedStyle; over: StyleOverride | null; set: (s: Partial<EmbedStyle>) => void }>();
/**
 * Dev builds: keeps the URL theme on later `setStyle` calls (MachineStage re-sends the host style once mounted), and
 * `window.__lcTheme({ theme: "mint", mono: "#ff5fa2" })` restyles every mounted machine at runtime (`{}` = the host
 * style again); `window.__lcTheme()` reports the styles in effect.
 */
function trackForStyleLab(m: MachineEmbed, kind: MachineKind, host: EmbedStyle, over: StyleOverride | null) {
  if (!lookParamsEnabled() || typeof window === "undefined") return;
  const e = { kind, host: { ...host }, over, set: m.setStyle.bind(m) };
  styleLab.set(m, e);
  m.setStyle = (s: Partial<EmbedStyle>) => {
    e.host = { ...e.host, ...s };
    e.set(e.over ? withStyleOverride(s, e.over, true) : s);
  };
  const dispose = m.dispose.bind(m);
  m.dispose = () => {
    styleLab.delete(m);
    dispose();
  };
  (window as unknown as { __lcTheme?: (p?: StyleParams) => unknown[] }).__lcTheme = (p?: StyleParams) =>
    [...styleLab.values()].map((x) => {
      if (p) {
        x.over = styleOverride(x.kind === 1 ? 1 : 0, parseStyleParams(new URLSearchParams(Object.entries(p).filter(([, v]) => typeof v === "string") as [string, string][])));
        x.set(x.over ? withStyleOverride(x.host, x.over) : x.host);
      }
      return x.over ? withStyleOverride(x.host, x.over) : x.host;
    });
}

const HEX = /^#?[0-9a-fA-F]{6}$/;
const hex = (c: string | undefined, fb: string) => (c && HEX.test(c) ? (c.startsWith("#") ? c : `#${c}`) : fb);
const inRange = (v: number, max: number, fb: number) => (Number.isInteger(v) && v >= 0 && v <= max ? v : fb);

/** Sanitised embed style; an empty palette stays empty so each machine uses its own default mix. */
export function toEmbedStyle(s: MachineStyle | null | undefined): EmbedStyle {
  return {
    body: hex(s?.body, "#ff6b9a"),
    accent: hex(s?.accent, "#ffd166"),
    led: hex(s?.led, "#7cf7ff"),
    trim: inRange(s?.trim ?? 0, 3, 0),
    // one fixed size for every machine (the on-chain style.size is ignored; the gacha's size 3 pedestal model is unused)
    size: MACHINE_SIZE,
    globe: inRange(s?.globe ?? 0, 2, 0),
    palette: (s?.palette ?? []).filter((c) => HEX.test(c)).map((c) => hex(c, "#ffffff")).slice(0, 6),
  };
}

export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";
}
