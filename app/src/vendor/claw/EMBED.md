# Embedding the claw machine (`src/embed.js`)

This mounts the 3D scene only (one `<canvas>` inside your container) for a host app that decides every outcome itself, for example with an on-chain VRF. The scene never rolls its own win or loss. It has no HUD, adds no DOM outside the container, and draws no Russian text. The standalone game (`index.html` / `src/main.js`) is unchanged.

Demo and manual test page: `npm run dev`, then open `/dev/embed.html`. Automated tests: `npm test -- embedLogic embed`.

## Files to vendor

Keep the relative layout, because `embed.js` imports from `./` and `./scene/`:

```
src/embed.js  src/config.js  src/textures.js  src/rng.js  src/audio.js
src/physics.js  src/claw.js  src/game.js
src/scene/environment.js  src/scene/cabinet.js  src/scene/balls-visual.js
src/scene/arcadeKit.js    src/render/studioKit.js
```

`src/scene/arcadeKit.js` (the night arcade hall) is self-contained: it imports only `three`, so other machines can share it. See *Shared hall* below.

That is about 340 KB of source in total. The vendored modules import only `three` (0.187), `three/addons/*` and `@dimforge/rapier3d-compat` (0.21). Rapier is loaded with a dynamic `import()` on the first mount and initialised once per page. Its compat build inlines the WASM, about 4.3 MB unminified.

Do not vendor `main.js`, `ui.js`, `ui.css`, `input.js` or `camera.js`; they belong to the standalone game.

Public assets go under `assetBase`:

| File | Size | Needed for |
|---|---|---|
| `textures/side_art.webp` | 417 KB | always (vinyl wrap on the cabinet sides) |
| `textures/backdrop.webp` | 72 KB | always (print on the back wall inside the glass) |
| `textures/arcade_bokeh.webp` | 181 KB | `environment: 'arcade'` (default) and `'room'` |
| `textures/carpet.webp` | 370 KB | `environment: 'room'` only (the arcade carpet is procedural) |
| `assets/env/studio_small_03_768.hdr` | 908 KB | `environment: 'studio'` only |

`marquee.webp` is not used, because the marquee is drawn from `title`. A missing file falls back to a procedural texture and logs a warning. The scene does not fail.

The module touches `window` and `document`, so load it on the client only. In Next.js, for example, call `await import(...)` inside `useEffect`.

## API

```js
const m = await createClawMachine(container, {
  style: { body, accent, led, trim: 0|1|2|3, size: 0|1|2|3, palette: [], globe: 0|1|2 },
  title: 'CHERRY POP',
  prizes: [{ index, label, rarity: 0|1|2|3, image?, color? }],
  assetBase: '/machines/claw/',            // the textures/ folder lives under this
  quality: 'auto',                          // 'high' | 'medium' | 'low' | 'auto' (photoreal WP2: + 'medium')
  environment: 'arcade',                    // 'arcade' (default: the photo hall, ../photo) | 'studio' | 'room'
                                            // | 'arcade-classic' (DEPRECATED: the old arcadeKit hall, side-by-sides only)
  photoTexBase: undefined,                  // photoreal WP2: folder of the shared imperfection maps
                                            // (default: assetBase + '../shared/tex/')
  interactive: true,                        // false: passive preview, see below
  roundSeconds: 30,
  muted: false,
  onEvent(name, payload) {},
  signal,                                   // optional AbortSignal: cancels a mount still in progress (rejects with AbortError)
  seed,                                     // optional: fixed ball layout
  idleMargin: 1,                            // >1 frames the idle (whole-machine) shot looser, e.g. 1.14
  look: { bg: 'hall', frame: 'close', bgColor: null }, // look v2: background / framing switches, see "Look switches" (defaults: productLook('claw', interactive))
  debug: false,                             // true: window.__clawEmbed + m.debug internals (look v2: also when window.__lcClawDebug is set before mount, for e2e on host pages)
});
```

### Methods

- **Live updates, no reload:**
  - `setStyle(partial)` is cheap and safe to call on every colour-picker input. Changing `palette` rebuilds only the ball visuals.
  - `setTitle(t)` redraws the marquee. Long names shrink to fit or wrap onto two lines.
  - `setPrizes(list)` replaces the prize list.
  - `setLook(partial)` (look v2) switches `{ bg, frame, bgColor }` at runtime and returns the full look; `m.look` reads it. See "Look switches".
- **`setPhase(p)`:**
  - `'idle'` returns to attract mode. If a round is mid-animation, it finishes first and then goes idle.
  - `'ready'` starts a round and the player steers. If the previous round is still delivering or going home, the new round starts as soon as that finishes.
  - `'busy'` locks steering and DROP and pauses the timer; the claw stays where it is. Call `'ready'` again to unlock.
  - `'playing'` is informational only.
- **Input:**
  - `steer(x, z)` takes `x, z` in −1..1, where `z = +1` means towards the viewer.
  - `drop()` returns `false` when a drop is not allowed.
  - The keyboard (arrows, WASD, Space = drop) works only while a round is ready and not busy. Key events whose target is an input, textarea, select or contenteditable element are ignored. (look v2) Outside that, Space does nothing visible: while at least half of the stage is in view, a Space on the page itself is swallowed (no page scroll under a running machine, also not from key repeat). A focused control (a button the player tabbed to) keeps its own Space outside the steering phase; the Space that dropped never also clicks a focused button.
- **Round control:**
  - `resolve({ prizeIndex })` can arrive before or after the claw closes. If the claw closes first, it holds its squeeze until the result arrives.
  - `abort()` releases gently, the claw goes home empty, and you get `result { prizeIndex: null, aborted: true }`.
- **Housekeeping:**
  - `reset()` returns to attract and reshuffles the balls.
  - `setMuted(b)`, `resize()` (there is also an internal ResizeObserver), `state()`.
  - `whenLookReady()` (photoreal WP2) resolves once the look is final. The env captures and material maps finish before the factory resolves, so it is already settled; hosts may await it before `snapshot()`. photoreal WP4: it also runs an interior-probe re-capture that `setStyle` queued (LED / body / accent / palette), so an off-screen host (paused loop) never snapshots the previous style's probe.
  - `snapshot({ width, height, quality, zoomOut = 1, type, encoderQuality })` resolves to an image `Blob` (PNG by default).
    - `quality: 'ultra'` renders at 2× through the high pipeline with 4096² interior shadows, then downsamples. It takes about 50–100 ms.
    - The shot uses the pose for the current phase, with no orbit or sway.
    - Set `zoomOut` above 1 to leave space around the machine.
  - `dispose()` frees the renderer and WebGL context, the Rapier world, the rAF loop, the observers, the listeners and the audio context. Several instances can coexist.

### Look switches (look v2)

`look` (mount option) and `setLook(partial)` share one vocabulary with the gacha (`../photo/look.js`, `normalizeLook`). Unknown values keep the previous one, so a typo never breaks a mount. Production defaults (look v2 r2, `productLook('claw', interactive)`): `bg 'hall'`, `frame 'close'` on a live mount, `'hero'` on passive previews and card stills; a host's `look` overrides them per key.

| key | values | |
|---|---|---|
| `bg` | `'hall'` (default) | the night arcade bokeh hall |
| | `'hall-dim'` | the hall much darker and more blurred (backdrop ×0.36 on a blurred plate, signs / silhouettes / floor pools dimmed) |
| | `'glow'` | dark seamless studio sweep, pink haze screen-left, blue haze screen-right, mirrored on the wet floor (`../photo/glow.js`) |
| | `'off'` | no backdrop: the canvas is transparent (premultiplied alpha), the host page shows through. Keeps the contact shadows, a soft key-light shadow (shadow catcher) and a subtle floor reflection |
| | `'void'` | `'off'` without a floor: just the contact shadows |
| `frame` | `'current'` | the framing as before (3/4 product shot, idle sway) |
| | `'close'` (default when interactive) | the glass box and prizes fill the stage, the control deck at the bottom (fov 30, a touch of 3/4). look v2 r2: the frame top runs just under the marquee's bulb row (the marquee is out, no longer sliced through the title) |
| | `'hero'` (default for passive previews and stills) | 3/4 view, the machine about 90 % of the stage height |
| `bgColor` | CSS colour or `null` | painted behind a transparent canvas (`'off'` / `'void'`), e.g. `'#0c0914'` |
| `pedestal` | | gacha only; the claw ignores it |
| `finish` | `'current'` (default) | look v3: the shipped balls, unchanged |
| | `'satin'` / `'pastel'` / `'jelly'` | look v3 experiment (`../photo/finish.js`, `scene/balls-visual.js` `softBall`): soft candy-satin / chalky pastel / gummy jelly balls, no mirror / chrome / glitter (look v3 polish: with a palette the old metal share is the deepest step / its black-cherry tone, the old glitter share the deepest step with sugar crystals); `setLook({ finish })` rebuilds the balls; dev URL `?finish=` |
| `tone` | `{ tonal, key, rim, back? }` or absent | look v3 polish (host dev `?theme=`, `lib/style/themes.ts` `styleTone`): `back` tints the quilted back panel 22 % towards the theme's body colour at the same brightness (`scene/photoLook.js` `BACK_TINT`). look v4: the host passes a tone for every machine (`lib/style/derive.ts`, derived from its colours); `key` / `rim` colour the `'glow'` sweep's left / right blooms (`../photo/hall.js` `view.glowColors`), and `setLook({ tone })` switches all three at runtime (glow plate re-painted, `photo.setBackTint`, card env re-captured) |

- The canvas is always created with `alpha: true`. Opaque looks write alpha 1 in the finish pass; `'off'` / `'void'` write premultiplied colour with alpha = max(alpha, max rgb), so additive light (neon, bloom, reflections) stays visible over the page. The vignette is off while transparent.
- The round camera (`setPhase('ready')` and the round) is the same for every frame; `frame` changes the attract / idle shot only.
- A background change re-captures the reflection env of the card (`whenLookReady()` before `snapshot()` as usual).
- Dev only: the host (`components/machines/embed.ts`) reads `?bg=&pedestal=&frame=&bgColor=` on live machine pages and `/dev/lab/photo`, and `window.__lcLook(look)` applies a look to every mounted embed. Production ignores both unless `NEXT_PUBLIC_LOOK_PARAMS=1`.

### Events (`onEvent(name, payload)`)

| name | payload | when |
|---|---|---|
| `loaded` | `{ quality }` | the mount is ready (also signalled by the resolved promise) |
| `phase` | `{ phase }` | internal phase changes: `attract`, `ready`, `moving`, `dropping`, `grabbing`, `lifting`, `returning`, `releasing`, `result` |
| `timer` | `{ secondsLeft }` | once per second while steering |
| `drop` | `{ auto }` | right away on DROP, or when the timer runs out (`auto: true`). Fire the on-chain pull now. |
| `grab` | `{ outcome: 'win' \| 'lose' \| 'miss' }` | the claw has closed on your outcome |
| `result` | `{ prizeIndex }` or `{ prizeIndex: null, aborted: true }` | a win reports when its ball lands in the prize pocket; a loss reports when the claw is back home |

## Behaviour notes and deviations from the requested spec

- **A win always catches a ball.** (look v2) The claw drops where the player put it whenever a top-of-pile ball lies within reach of the opening fingers (8.5 cm of the axis); the closing fingers then gather the nearest one (decide() searches 1.6 x the capture radius for a host-decided outcome). Only over an empty spot (the chute, a wall, a hole in the pile) does it first make the smallest move that brings the nearest top ball inside that reach. It used to re-centre on a ball on every drop: a slide of up to ~20 cm right after DROP / Space. If the closed claw still has nothing under it, a wider search takes the nearest reachable ball.
  - (look v2) The won ball keeps its look. It used to be swapped for a copy tinted with the prize rarity colour the moment the claw closed (a visible colour change in the claw). The ball palette is decoration and encodes no tier; the host's reveal shows the prize.
  - The `result` event reports your `prizeIndex` even if the physics misbehaves, because the chain decides.
- **A loss is physical, not scripted to look rigged.** The ball is squeezed out between the closing fingers, or it sits askew on two finger tips and rolls out as it leaves the pile, when the gantry jerks into motion, or while swinging during the carry. It can also be a plain miss.
  - Balls that the pile pushes into the chute never count and never produce a `result`.
- **Resolve timeout.** If neither `resolve()` nor `abort()` arrives within 30 s of the claw closing, the round aborts by itself and reports `aborted: true`.
- **`style.size` (0..3)** scales the whole machine visually by 0.75 / 1 / 1.15 / 1.3, together with its interior lights and podium. Physics runs 1:1 inside the scaled group, so outcomes are unaffected. The idle shot compensates only part of the scale, so a mini looks small on its card and a jumbo looks big.
- **Style fields:**
  - `body` is the lacquer paint and the marquee background.
  - `accent` is the roof band, the play-field ledge, the "WIN A PRIZE" sign, the title text and the joystick ball. It is also the tint colour for `globe: 1`.
  - `led` is the marquee bulbs, the interior LED strips, the underglow and the light-mode hues.
  - `trim` is the metal parts: 0 chrome, 1 brass, 2 gold, 3 pearl.
  - `globe` is the glass: 0 clear, 1 tinted with the accent, 2 frosted.
  - `palette` is up to 6 ball colours; `[]` means the default mix.
- **`interactive: false`:**
  - No input and no listeners.
  - The camera orbits the whole machine slowly.
  - Rendering is capped at 30 fps with a pixel-ratio cap of 1.25.
  - `quality: 'auto'` resolves to `'low'`.
  - Rendering pauses while the container is off-screen (IntersectionObserver).
- **Camera.** In idle it is a product shot: eye level, the front turned about 30° to the left, a long lens (27° vertical FOV), and the whole cabinet with space around it. During a round it frames the glass box from the front at 34°. The framing adapts to the container's aspect ratio.
- **Sound.** Only SFX are synthesised; the music loop is disabled. Browsers keep audio locked until a user gesture: the first `drop()` or a pointerdown on the container unlocks it.

## Shared hall (`src/scene/arcadeKit.js`)

```js
import { createArcade, ARCADE_POST } from './scene/arcadeKit.js';
const hall = await createArcade({ renderer, scene, camera, quality, assetBase, machineFootprint: { w, d }, colors: { led } });
// per frame: hall.update(dt, t); teardown: hall.dispose()   (also: resize(w, h), setScale(k), setLed(c), envTexture, group, lights)
renderer.toneMapping = ARCADE_POST.toneMapping; renderer.toneMappingExposure = ARCADE_POST.exposure;
```

It provides a night arcade hall:
- the bokeh photo on a far curved wall, with blurred silhouettes of other cabinets in between, so the background reads as out of focus;
- four distant, soft neon signs;
- a dark procedural carpet with a softly polished apron and a contact shadow under the machine;
- a dim warm key light, a cool fill and a violet rim;
- an env map that is a blurred PMREM of the hall itself: one soft ceiling panel and one side light, with no coloured strips.

`dispose()` restores the scene's previous background, fog and environment. Bloom should catch only real light sources: `ARCADE_POST.bloom` has threshold 1.8. With the hall, the embed also calms the cabinet: weaker and softer lacquer clearcoat, less env on glass and chrome, and no painted glass streaks.

## Photo hall (photoreal WP2)

`environment: 'arcade'` now runs the shared photo pipeline (`src/vendor/photo`, see its README): `createPhotoHall`
instead of `createArcade`, `PHOTO_POST` (ACES 1.35, bloom 0.3 / radius 0 / threshold 1.8, vignette 0.3, no grain) and SMAA.
`scene/photoLook.js` adds the claw's lookdev: card reflection env + interior probe assigned explicitly per material,
the per-class material recipe, glass marquee bulbs, the neon sheath falloff and floor-only neon line lights on high.
The cabinet is built with `look: 'photo'` (scalar material values, speaker + HOW TO PLAY card, no fake under-spill).
The interior coloured fill lights are hidden. Auto quality on desktop follows `photo/quality.js` `pickQuality`.
