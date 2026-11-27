# `components/machines` — machine visuals adapter

The app only uses the exports below (from `@/components/machines`), never the internal files.
The 3D scenes are the vendored vanilla three.js machines in `src/vendor/claw` and `src/vendor/gacha`
(contracts: `src/vendor/*/EMBED.md`). They are mounted on demand with a dynamic `import()` on the client
(`embed.ts`), so three.js + Rapier (WASM inlined, ~4 MB) only load where a 3D stage is shown.

## Public API (`index.ts`)

```ts
import type { MachineStyle } from "@lootcade/sdk";          // docs/INTERFACE.md §5 (re-exported here)

export type MachineKind = 0 | 1;                           // 0 = GACHA, 1 = CLAW (2+ reserved)
export interface PrizeVisual { index: number; label: string; rarity: 0|1|2|3; image?: string; color?: string }
export interface PlayOutcome { results: { prizeIndex: number | null }[] }   // null = lose / miss / empty
export type MachinePhase = "idle" | "busy" | "ready" | "playing";
export interface StageResult { prizeIndex: number | null; aborted?: boolean; multiIndex?: number }

export interface MachineStageHandle {
  resolve(r: { prizeIndex: number | null }): Promise<StageResult>;  // chain decided the running turn/drop; settles when presented
  abort(): void;                                                      // pull failed: calm down, no prize
  playMany(results): Promise<{ aborted: boolean; count: number }>;    // GACHA ≤ 10 known results back to back
  turn(): Promise<boolean>;                                           // GACHA: crank turn for the player → onTurnStart
  drop(): boolean;                                                    // CLAW: drop now → onDrop
  play(outcome: PlayOutcome): Promise<void>;                          // legacy one-shot (gacha → playMany, claw → drop + resolve)
  reset(): void;                                                      // attract mode, refilled
  snapshot(size?): Promise<Blob | null>;                              // PNG still (null without 3D)
}

export function MachineStage(props: {
  kind; style; prizes; phase;
  title?: string;               // marquee / sign text (machine name), live via setTitle
  interactive?: boolean;        // default true; false = display-only (slow orbit, 30 fps, no input/overlays): hero, create preview
  muted?: boolean;              // omitted → viewer preference + a sound toggle on the stage
  onDrop?(info: { auto: boolean }): void;   // CLAW: DROP / Space / timer ran out → fire the pull now
  onTurnStart?(): void;                     // GACHA: crank turn started (drag in `ready` or turn()) → fire the pull now
  onResult?(prizeIndex: number | null, info: StageResult): void;  // the machine finished presenting (also per playMany capsule)
  onGrab?(): void;              // deprecated alias of onDrop / onTurnStart
  showReveals?: boolean;        // default true: small result pills over the canvas
  onReveal?(i, prize): void;    // deprecated, use onResult
  roundSeconds?: number;        // claw steering time (default 30, read at mount)
  className?: string; ref?: Ref<MachineStageHandle>;
}): JSX.Element;

export function MachineCard2D(props: { kind; style; className? }): JSX.Element;   // inline SVG, no WebGL (grids/cards)
export function MachinePlayground(): JSX.Element;          // dev page content, mounted at /dev/machines
export function mountMachine(kind, container, opts): Promise<MachineEmbed>;     // raw embed (e.g. off-screen thumbnails + snapshot())
export function preloadMachine(kind): void;                // warm the 3D bundle (tile hover)
export function hasWebGL(): boolean; export function toEmbedStyle(style): EmbedStyle;
export const MACHINE_RENDERERS; export function getRenderer(kind);   // registry: name, interactive, Card2D
export const RARITY_COLORS, RARITY_NAMES, PREVIEW_STYLE; export function normalizeStyle(s);
```

`MachineStage` fills its parent: give the parent an explicit height. It mounts in `useEffect` with an
`AbortController` (StrictMode-safe), disposes the embed on unmount (renderer + WebGL context, Rapier, rAF,
observers, audio), and remounts only when `kind` or `interactive` change: `style` / `title` / `prizes` /
`muted` / `phase` are pushed live (`setStyle` etc.), so the create wizard can update on every colour click.
While loading it shows a studio gradient with the 2D silhouette and a spinner; without WebGL (or when the
embed fails to load) it stays on the 2D card and the handle emulates the flow (turn/drop call the callbacks,
`resolve` presents after 250 ms), so the on-chain flow still works.

Overlays (interactive only): sound toggle; CLAW joystick (touch/mouse → `steer(x, z)`), DROP button and the
round timer (from the embed's `timer` events) while steering — the keyboard (arrows/WASD, Space) is handled
by the embed; GACHA "Turn the crank" hint in `ready`, "Buy a pull to turn the crank" when a locked crank is
dragged, and a Skip pill during `playMany`. The GACHA stage is focusable: Space / Enter turns the crank in `ready`
(the player launches every turn; paying only buys credits).

Every machine renders at one fixed size (`MACHINE_SIZE` in styleUtils): `toEmbedStyle` and the card stills force
`style.size` to it; the on-chain value is kept but ignored.

## Phases (driven by the app)

| phase | gacha | claw |
|---|---|---|
| `idle` | attract; crank locked (drag → `crankLocked`) | attract (a running round finishes first) |
| `busy` | crank locked (buy / delegation in flight) | steering + DROP locked, timer paused |
| `ready` | crank usable (prepaid credits): drag → `onTurnStart` | starts a round: steer, DROP → `onDrop` |
| `playing` | informational | informational |

## Flows (see `hooks/usePlay.ts`)

**Gacha ×1**: `phase="ready"` → player drags the crank (or the app calls `turn()`) → `onTurnStart` → ER pull →
`await stage.resolve({ prizeIndex })` (settles when the capsule is presented) → record + reveal. Failure → `abort()`.
**Gacha ×N**: buy + pull N → `await stage.playMany(results)` → record + reveal.
**Claw**: `phase="ready"` → player steers → `onDrop` → ER pull → `await stage.resolve({ prizeIndex })` (the claw
holds its squeeze until then; settles when the ball lands in the pocket or the claw is home empty) → record +
reveal → `phase="idle"`. Failure → `abort()` (claw goes home empty).

## Style mapping (`MachineStyle` → embed `style`)

`body`, `accent`, `led`, `trim` (0 chrome · 1 brass · 2 gold · 3 pearl), `size` (gacha only; the claw has one
size), `palette` (≤ 6, `[]` = the machine's own default mix), `globe` (0 clear · 1 tinted · 2 frosted). Prize
`image` basenames match the gacha GLB manifest (`/critters/<id>.webp` → 3D figure pops out of the capsule).
Assets: claw textures in `public/machines/claw/textures/`, gacha prize GLBs in `public/machines/gacha/assets/prizes/`,
shared photo-look maps in `public/machines/shared/tex/`; the environment is always `arcade` (the photo hall).

## Look (look v2)

(look v4 supersedes the defaults in this section, see below.) Both embeds start from the production look (`productLook()` in `vendor/photo/look.js`, picked by the taste panel of
2026-11-27): the **gacha** on the `glow` studio sweep without a pedestal, framed as a globe close-up on the live page
(`frame: 'close'`; it dollies down to the crank and chute while a pull is paid / running and back up after), the
**claw** in the night arcade `hall`, framed `close` on the live page (glass box + prizes; the round flies to the play
camera). Display-only previews (home hero, create preview) and card stills use `frame: 'hero'` (the whole machine
≈ 90 % of the frame). `MachineStage` passes no look, so the embeds' defaults apply; dev builds take
`?bg=&pedestal=&frame=&bgColor=` overrides and `window.__lcLook(look)` (`embed.ts`) to compare looks live.

look v3 (dev experiment, `lib/style/themes.ts`): `?theme=bubblegum|grape|mint|ocean|sunset` restyles a mounted machine
in one hue (body, accent, LED, trim, globe and 6 ball shades from a pearl tint to a deep tone, per kind) and
`?mono=<hex>` keeps the machine's own body and swaps only the balls for 6 OKLCH shades of that hue; both combine with
each other and with the look params. `mountMachine` applies them on top of the host style and keeps them on later
`setStyle` calls; `window.__lcTheme({ theme, mono })` switches every mounted machine at runtime (`{}` = host style).
Without the params nothing changes; production ignores them (same gate as the look params). Card stills / thumbnails
never see them (they mount through `lib/thumbs`). look v3 polish: with either param `mountMachine` also passes
`look.tone` (`styleTone`, mount time; `__lcTheme` does not update it): `{ tonal, key, rim, back? }` — the gacha keeps the
shade ladder as is (no candy compression), gives cream halves the blush step and its soft-look dark accents the deepest
step's black-cherry tone, and keys the glow-sweep blooms, rim spots and env strips in `key` / `rim`; the claw tints its
back panel a little towards `back` (`?theme` only).

## look v4: colours → look (production)

A machine's look is derived from 1–3 colours (`lib/style/derive.ts`, unit tests in `derive.test.ts`, run with
`cd scripts && node_modules/.bin/tsx --test ../app/src/lib/style/derive.test.ts`):

- `deriveStyle(kind, colors)` → the on-chain style fields (body, accent, led, trim, globe, palette ≤ 6) + `look.tone`.
  The picks lead the palette, so `lookColors(kind, stored)` reads them back exactly; any older hand-made style maps to
  its body hue + a clearly different coloured accent / LED (`machineLook(kind, stored)`).
- `mountMachine` renders every stored style as its derived look and keeps doing so on later `setStyle` calls (a changed
  tone goes out with `setLook({ tone })`, no remount; the create wizard's preview updates live). `MachineCard2D` and the
  card stills (`lib/thumbs`, THUMB_VERSION 8) use the same derivation.
- `productionLook(kind)` (embed.ts): `bg: 'glow'` for both kinds (`PRODUCTION_BG`), `frame: 'hero'` everywhere (a round
  still pushes in: the claw to its play camera, the gacha to the crank + chute shot, and back), `finish: 'current'`,
  gacha `gv: 2`, no pedestal. Host looks and the dev URL params override it per key.
- Dev `?raw=1` renders the stored style as is (no derived colours / tone) for comparison; `?theme=` / `?mono=` still
  restyle on top of the derived look.

## Quality tiers

`MachineStage` picks the tier once per mount with `pickTier()` (`embed.ts`, the photo pipeline's rule from
`vendor/photo/quality.js`): desktop with a fine pointer → `high`, coarse pointer / mobile / small GPU → `low`,
otherwise `medium`. Passive previews (hero, create wizard) use the same tier. A frame-rate governor
(`watchFrameRate`) samples rAF intervals once the stage is on screen; when the median stays above 26 ms for two 3 s
windows it lowers the tier one step, remembers it on this device (`localStorage["lootcade:gpu-tier-cap"]`) and
remounts the machine as soon as the host phase is `idle`. It is off under automation (`navigator.webdriver`).
Dev builds log the chosen tier (`[MachineStage] … quality tier: …`); set `globalThis.__lcGovLog = true` to log
every governor window.

Card stills (`lib/thumbs`) always render on `high` with `snapshot({ quality: 'ultra' })` (2x SSAA) after
`whenLookReady()`, so they match the live stage.

## Files
- `index.ts` public exports · `types.ts` contract types · `registry.ts` kind registry (name, Card2D)
- `embed.ts` typed loader/mount for the vendored embeds, WebGL probe, style sanitiser
- `MachineStage.tsx` public wrapper (mount/dispose, live updates, handle, overlays, loading/fallback)
- `MachineCard2D.tsx` + `cards.tsx` SVG silhouettes · `styleUtils.ts` colours/normalisation · `hooks.ts` `useLatestRef`
- `MachinePlayground.tsx` dev playground (`/dev/machines`)
