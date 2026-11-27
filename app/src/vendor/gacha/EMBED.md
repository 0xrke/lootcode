# Gacha machine embed (`src/embed.js`) — v1.2.0

```js
import { createGachaMachine } from './vendor/gacha/embed.js';
const m = await createGachaMachine(el, {
  style: { body: '#d81e2c', accent: '#c9ccd2', led: '#ff3d9a', trim: 0, size: 1, palette: [], globe: 0 },
  title: 'CHERRY POP',
  prizes: [{ index: 0, label: 'Fox', rarity: 2, image: '/nft/fox.webp', color: '#ff7a00' }],
  assetBase: '/machines/gacha/',   // trailing slash; arcade needs assets/textures/arcade_bokeh.webp, studio assets/env/studio_small_03_768.hdr (both fall back to procedural)
  quality: 'auto',                 // 'high' | 'low' | 'auto'
  environment: 'arcade',           // 'arcade' (default: shared night arcade hall) | 'studio' | 'room'
  orbit: { deg: 24, period: 16 },        // photoreal WP4: non-interactive slow orbit (amplitude °, period s); peak speed = deg·2π/period °/s
  photoTexBase: '/machines/shared/tex/', // arcade: imperfection maps of the shared photo pipeline (default <assetBase>/../shared/tex/; missing maps only drop the micro-detail)
  bodyStyle: 'classic',            // 'classic' (default: lathed cast body + name badge) | 'box'
  interactive: true, muted: false,
  onEvent: (name, data) => {},
  signal,                          // optional AbortSignal: abort a mount still loading (StrictMode)
  framing: { x: 0.18, y: 0 },      // optional: shift the machine inside the frame (fractions of width/height; +x → right)
  look: { bg: 'glow', pedestal: 'none', frame: 'close', bgColor: null }, // look v2: see "Look switches" (defaults: productLook('gacha', interactive) — frame 'close' when interactive, else 'hero')
});
```

## Flow
1. `m.setPhase('ready')`, then the player drags the crank (or the host calls `m.turn()`). Emits `turnStart`.
2. The host performs the pull and calls `m.resolve({ prizeIndex })`, or `m.resolve({ prizeIndex: null })` for a lose, or `m.abort()` on failure. The scene holds the capsule until it is resolved.
3. Reveal (≤ ~3 s): a win shows the GLB (matched by image basename) or an image card in rarity colours; a lose shows an empty puff. Then `result {prizeIndex}`, and the phase returns to `ready`.

`playMany([{prizeIndex|null}, …] ≤ 10)` → `Promise<{aborted, count}>`: all outcomes are known up front, and `null` means a lose. It runs fast back-to-back turns, emitting `turnStart {multi, index}` per turn and `result {prizeIndex, multiIndex}` per capsule. `skip()` fast-forwards and `abort()` stops the run.

## API
`phase`, `canvas`, `setStyle(partial)`, `setTitle(s)`, `setPrizes(list)`, `setPhase(idle|ready|busy|playing)`, `turn()`, `resolve({prizeIndex})`, `playMany(results)`, `skip()`, `abort()`, `reset()`, `setMuted(b)`, `resize()`, `whenLookReady() → Promise<void>` (photoreal WP4: runs a queued env re-capture now; await it before `snapshot()` when the host's loop is paused, e.g. off-screen), `snapshot({width,height,quality:'fast'|'ultra',type,encoderQuality}) → Promise<Blob>` ('ultra' = 2× supersampled, max shadow/reflection/AO, ~0.1–1 s), `dispose()`.

look v2: `setLook(partial) → look` switches `{ bg, pedestal, frame, bgColor }` at runtime; the getter `look` reads it.

`playing` is set internally while a pull runs. A crank drag while the phase is `busy` or `idle` only wiggles the crank and emits `crankLocked`.

## Look switches (look v2)
`look` (mount option) and `setLook(partial)` share one vocabulary with the claw (`../photo/look.js`, `normalizeLook`); unknown values keep the previous one.
- **Production defaults** (look v2 r2, `productLook('gacha', interactive)` in `../photo/look.js`): `bg 'glow'`, `pedestal 'none'`, `frame 'close'` on a live (interactive) mount, `'hero'` on passive previews and card stills. A host's `look` overrides them per key.
- `bg`: `'hall'` (the night arcade hall) · `'hall-dim'` (darker, more blurred hall, the haze plane ×0.45) · `'glow'` (the default: dark studio sweep, pink haze left / blue haze right, mirrored on the floor; `../photo/glow.js`; centred on the frame's lens and its blooms placed at the frame edges per frame in `render/arcadeSet.js` `GLOW_FRAME`) · `'off'` (transparent canvas: contact shadow, soft key-light shadow, subtle floor reflection) · `'void'` (`'off'` without a floor: just the contact shadow).
- `pedestal`: `'plinth'` (the glossy neon plinth) · `'none'` (the default: the machine stands on the floor; the floor contact shadow moves to the machine foot). The size-3 floor column still replaces both.
- `frame` (`render/lookFrame.js`): `'close'` (default when interactive: the GLOBE close-up — lid on top, name badge at the bottom, globe ≈ 75–80 % of a square stage, azimuth 14°, elevation 12° so the top of the pile shows; capsules ≈ 130–150 px at DSF 2) · `'hero'` (default for passive previews and stills: 3/4 view, azimuth 30°, the whole machine with its plinth ≈ 90 % of the height, also on a 3:4 card) · `'current'` (the previous camera presets). The frame sets the lens direction once on change; drag-rotate still works and the fit follows resizes.
- Round camera (look v2 r2): with `frame 'close'` on an interactive mount the camera dollies (≈ 1 s, ease in-out) from the globe to the dispense shot `'play'` (crank, chute / door and the lower globe, azimuth 10°, elevation 6°) as soon as a pull is paid or running (`setPhase('ready' | 'busy')`, a turn, `playMany`) and back to the globe once the machine is idle again. Turn, drop and reveal play in the dispense shot. `'hero'` / `'current'` keep one camera. The reveal (`embed/revealFx.js`, `REVEAL_FRAC`) is capped to ≈ 34 % of the frame's short side for a single pull and ≈ 24 % per card for `playMany` (slots spread by card widths), so the close lens keeps the prize and all three slots inside the stage; far cameras reveal as before.
- Passive orbit + `'glow'` (look v2 r2): the sweep turns with the orbit (a turntable shot), so the pink / blue blooms stay at the frame edges as on the stills instead of sweeping across the preview.
- `bgColor`: CSS colour painted behind a transparent canvas (`'off'` / `'void'`), or `null`.
- The canvas is created with `alpha: true`; opaque looks write alpha 1 in the post pass, `'off'` / `'void'` write premultiplied colour with alpha = max(alpha, max rgb) and no vignette. On `quality: 'low'` (no post) the renderer clears to transparent and the hall / sweep cover the frame.
- Dev only: `?bg=&pedestal=&frame=&bgColor=` on live machine pages and `/dev/lab/photo`, `window.__lcLook(look)` (host `components/machines/embed.ts`); production ignores them unless `NEXT_PUBLIC_LOOK_PARAMS=1`. `window.__lcGachaDebug = true` before mount exposes `window.__gachaEmbed` (+ `_debug`) on pages whose host does not pass `debug` (e2e / screenshots of the live page).

## Composition variant (look v3, experiment)
`look.gv` is read at mount time only (`setLook` ignores it). Dev URL: `?gv=2`. Without it, or with `gv: 1`, the machine is production as before.
- `gv: 2` (`render/composition.js`, `config.js` `CAPSULE_V2`; why: `shots/look3/gacha/DIAGNOSIS.md`) changes four things. Fewer, bigger capsules: 128 × r 0.025, the mechanism's design size. With the firmer pocket feeding in `physics.js` `PHYS_TUNE_GV2` it drops exactly one capsule per turn. A brighter cap light, so the pile is lit from above. Calmer glass: reflection layers ×0.5 / ×0.35 and a lighter grazing tint on the clear globe. A soft violet halo behind the globe, tinted with the LED colour and hidden on `'off'` / `'void'`.
- `CAPSULE` is module state that every mount sets, so gv is page-wide. One page must not mix gv 1 and gv 2 instances. Debug: `_debug.gv`, `_debug.comp` (`params` + `apply()` for live tuning).

## Tone (look v3 polish, experiment)
`look.tone` (mount time; the host passes it only with the dev `?theme=` / `?mono=` params, `lib/style/themes.ts` `styleTone`): `{ tonal: true, key: '#rrggbb', rim: '#rrggbb' }`. `tonal`: the palette is a shade ladder of one hue — capsule colours are kept as they are (`capsule/capsuleMesh.js` `tonalColor`, no `juicy()` candy compression), cream halves take the blush step, deep halves the step three darker (`embed/style.js` `paletteColorsFor`), soft-look dark accents the deepest step's black-cherry shade. `key` / `rim`: the hall's coloured lights in the theme's hue instead of pink / blue (`render/arcadeSet.js` rim spots, the glow sweep's blooms, the magenta / cyan cards of every card env: `render/photoProfile.js` `tonedCards`). Without it nothing changes.

look v4: the host passes a tone for every machine (`lib/style/derive.ts`, derived from its 1–3 colours), and `setLook({ tone })` recolours the rim spots, the glow blooms (`../photo/glow.js` `setColors`) and re-captures the toned card envs at runtime (no remount; the `tonal` capsule treatment stays as mounted). A palette of 2–3 hue ladders keeps each capsule in one hue family: the deep half and the two-tone partner come from the same ladder (`embed/style.js` `familyOf`). The live-page dolly to the `'play'` shot (crank + chute) now also runs from the `'hero'` frame (the live page's idle frame since look v4).

## Ball finish (look v3, experiment)
`look.finish`: `'current'` (default, the shipped capsules, unchanged) | `'satin'` | `'pastel'` | `'jelly'`, at mount and via `setLook({ finish })` (rebuilds the capsules in place; `look` reports it). Dev URL: `?finish=satin` (combines with `?bg= ?gv= ?theme= ?mono=`). Soft finishes (`../photo/finish.js`, `capsule/capsuleMesh.js` `softFinishMaterials`): no mirror / metal / pearl / glitter (they become one soft colour, `game/capsuleView.js` `SOFT_REMAP`, draw-call neutral), the seam stays, the clear half is a soft tinted translucent shell. satin: candy plastic, broad soft highlight, weak blurred reflections. pastel: chalky velvet, almost no reflections. jelly: gummy with a soft inner glow (fake subsurface, dimmed by the pile's occlusion).

## Events
`ready {version}`, `phase {phase}`, `turnStart`, `turnComplete`, `result {prizeIndex[, multiIndex]}`, `crankLocked {phase}`, `aborted`.

## Notes
- Exactly one `<canvas>` is added to the container; pointer listeners are on the container (capture phase). No globals unless `debug: true` (then `window.__gachaEmbed`).
- `dispose()` frees GPU resources (including `forceContextLoss`), Rapier, rAF and observers, so it is safe for StrictMode double-mount and multiple instances.
- `localStorage['gacha-embed:sfx']` stores the volume preference. Audio unlocks on the first pointerdown, `turn()` or `playMany()`.
- PCSS is off in the embed (no global ShaderChunk patch); it uses PCF soft shadows.
- Demo and test page: `dev/embed.html` (`?env=room`, `?interactive=0`, `?quality=low`, `?phase=busy`, `?muted=1`).

## Studio look (v1.1)
- The studio environment is `src/render/studioKit.js` (shared with claw-machine). It provides the haze backdrop, the wet reflective floor, the neon podium, pink key / cyan rim lights, and the HDRI-based reflection env (`assets/env/studio_small_03_768.hdr`, 0.9 MB, CC0).
- The camera uses a 3/4 product view (azimuth 20°, fov 27). Tone mapping is ACES, with bloom on neon only, plus vignette and grain.
- `quality:'low'` skips the reflection pass and post-processing.

## v1.2 — arcade + classic body
- Default environment `arcade`: `src/render/arcadeKit.js` (vendored unchanged from claw-machine) wrapped by `src/render/arcadeSet.js`. The adapter adds a display stand (`src/machine/stand.js`, machine on top at y = 0, floor at −0.80) and a dim shadow-casting key. Materials are calmed (clearcoat ×0.55, env 0.6, glass env ×0.55, satin-ish small chrome). Bloom is effectively off (threshold 12).
- Classic body (`src/machine/classicBody.js`): visual only; the mechanism and colliders are unchanged. The title is on the curved name badge. size 0 = mini (0.86×), 1 = standard, 2 = large (1.1×), 3 = pedestal model (column; replaces the stand / podium and stands on the floor).
- Capsules use the 'candy' look (`setCapsuleLook('candy')`, saturated, less transmissive). The default palette is saturated candy colours.
