# photo — shared photoreal pipeline (night arcade)

One module both embeds (claw `MIDNIGHT GRAB`, gacha `CHERRY POP`) use for the hall, the reflection
environment, the glossy floor, post settings, neon-as-light, shader patches and quality tiers. It replaces
the two identical `arcadeKit.js` copies in the arcade environment. Spec: `shots/photoreal/PLAN.md` §3 WP1
and §4.

Plain ES modules, `three` + `three/addons` only, no TypeScript, no app imports — so upstream can vendor it.
Shared textures: `/machines/shared/tex/*.webp` (6 grayscale maps, 564 KB, CC0 ambientCG, pre-baked).

Acceptance page: `/dev/lab/photo?kind=claw|gacha[&q=high|medium|low][&pipe=0][&neon=lines|rect4|rect10|off][&mat=0]`
mounts the unmodified factory with `debug: true` and applies everything below at runtime
(`app/src/app/dev/lab/photo/applyPhoto.js` — read it as the reference integration). Driver:
`node shots/photoreal/impl/wp1/_src/run.mjs <claw|gacha> <photo,base,med,low,lines,rect4,…> <poses>`
(env `DSF=2`, `PERF=1`).

## API (index.js)

```js
export const PHOTO_POST;        // { toneMapping: ACESFilmic, exposure: 1.35, bloom: {strength:.3, radius:0, threshold:1.8}, vignette:.3, grain:0 }
export const PHOTO_POST_GACHA;  // same, bloom off (threshold 12) — use PHOTO_POST.bloom once the pedestal neon exists
export const DITHER_GLSL;       // defines vec3 photoDither(vec3 rgb, float seed): triangular ±1 LSB, replaces grain
export function addSMAA(composer, renderer)            // → SMAAPass | null (after OutputPass)

export const CARD_PRESETS;      // { claw: {cy:1.2, top:2.15, cards}, gacha: {cy:.35, top:.66, cards} }
export function captureCardEnv({ renderer, scene, center, hide, preset, size, scale, origin }) // → PMREM Texture
export function captureInteriorProbe({ renderer, scene, root, center, hide, size=256, near=.02 }) // claw → Texture
export function assignEnv(root, env, { intensity=1, filter(material, mesh) })  // explicit material.envMap
export function disposeEnv(texture)

export function pickQuality(renderer, requested)       // 'auto' | tier → 'high' | 'medium' | 'low'
export const PHOTO_QUALITY;                            // the tier table (prCap, reflector, areaLights, env, probe, keyShadow, …)

export async function createPhotoHall({ renderer, scene, camera, quality, assetBase, floorY=0, footprint:{w,d}, colors:{led,accent} })
  // → { group, lights:{key,rim,hemi,all}, envTexture, floor, floorY, setEnvironment(env), setLed(c), setScale(k),
  //     setQuality(q), update(dt), resize(w,h), dispose() }
export function createPhotoFloor(o)                    // used by the hall; exported for tests / custom halls
export const FLOOR_DEFAULTS, BlurredReflectorShader;

export async function loadImperfectionMaps(base='/machines/shared/tex/') // → { paint, fingerprints, smear, scratches, ball, desk, dispose() }
export function layerPatch(material, { ds, dsc, imp, scale, r:[a,b], c:[a,b], imp2, scale2, o }) // → uniforms
export function emissiveFalloff(material, { rim, core, pow, vertexColor })                     // → uniforms
export function removePatches(material)
export function chainPatch(material, id, key, fn)      // the chain-safe onBeforeCompile helper the patches use

export function createNeonAreaLights(parent, segments, { width=.012 })  // segments [{a,b,color,sides}] → { lights, group, setGain(k), setVisible, dispose }
export function createFloorLineLights(floorMaterial, segments, { max=8, scale=.06 })  // world-space segments → { setGain(k), setSegments, dispose }
export function initAreaLights()                       // RectAreaLightUniformsLib.init(), once

// look v2: background / pedestal / framing switches of both embeds
export const LOOK_BG, LOOK_PEDESTALS, LOOK_FRAMES;     // ['hall','hall-dim','glow','off','void'], ['plinth','none'], ['current','close','hero']
export function normalizeLook(next, base)              // → { bg, pedestal, frame, bgColor } (look.js, three-free)
export const PRODUCT_LOOK; export function productLook(machine, interactive) // look v2 r2: the production default look per machine
export function isTransparentBg(bg)                    // 'off' | 'void'
export const ALPHA_OUT_GLSL;    // vec4 photoAlphaOut(vec4 c, float on): opaque (a = 1) or premultiplied a = max(a, max rgb)
export function createGlowSweep({ scale, yaw, spreadDeg, widthK, quality, camera, colors }) // the 'glow' sweep (glow.js) → { group, setView, setGain(k, mirrorK), dispose } (r2: + widthK, bloom width; look v3 polish: + colors { pink, blue } of the two blooms, also via createPhotoHall view.glowColors)
export const GLOW;              // its tunables (radius, height, gain, mirrorGain, colours)
// createPhotoHall({ …, background='hall', view:{ yaw, scale, spreadDeg, gain, mirror } }) and hall.setBackground(name, view)
//   → { name, transparent }; getters hall.background / hall.transparent / hall.glow. floor.setReflection({ visible, strength, far })
```

look v2 notes: `'off'` / `'void'` clear to (0,0,0,0) with `scene.background = fog = null`; the floor mesh is hidden and the
reflector draws additively (colour One/One, alpha Zero/One) so it never makes the plane opaque; `'off'` adds a
ShadowMaterial catcher (opacity .32) for the key-light shadow. Contact-shadow decals must set `blendSrcAlpha` /
`blendDstAlpha` to show in the alpha channel. The glow sweep is opaque and depth-writing (the 30 m floor plane must not
draw over its foot), `frustumCulled = false` (the reflector's oblique projection culled it), and gets an extra gain only
in the mirror pass (`GLOW.mirrorGain` × the host's `mirror`), kept low enough that the floor right under the horizon
stays darker than the wall (no step); the plate's foot darkens towards the floor line for the same reason on low (no
reflector).

### Tiers (quality.js)

| | high | medium | low |
|---|---|---|---|
| pixel-ratio cap | 2 | 1.5 | 1.25 |
| floor reflector | ½ drawing buffer | ¼ | none (floor roughness .45, env only) |
| neon as light | floor line lights (see below) | off — claw `neon-spill` points back at 0.9 | off — same |
| card env / probe | 512 / 256 | 256 / 128 | 128 / 64 |
| key shadow | 2048 | 1024 | none |
| SMAA | when pr < 1.75 and pr ≥ devicePixelRatio | same | same |

`pickQuality(renderer, 'auto')`: fine pointer → high; coarse pointer / mobile UA / weak GPU → low; else medium.
The gacha's own `high/medium/low` stage tiers map 1:1 (same names); its resolution governor may lower pr
inside a tier but never changes the tier. A tier switch at runtime: `hall.setQuality(q)` (shadow, reflector,
silhouettes) and re-capture the env at the new size.

## Integration — claw (`claw/embed.js`, arcade branch; WP2)

1. `const hall = await createPhotoHall({ renderer, scene, camera, quality, assetBase, floorY: 0, footprint: { w: .92, d: .86 }, colors: { led, accent } })`
   instead of `createArcade(...)`; call `hall.update(dt)` once per frame **before** rendering (it allows one
   floor-reflection render per frame), `hall.resize`, `hall.dispose`.
2. Post: `PHOTO_POST` instead of `ARCADE_POST` (renderer.toneMapping / exposure, bloom pass values, finish
   vignette). Finish shader: delete the grain, paste `DITHER_GLSL` before `main()` and end with
   `c.rgb = photoDither(c.rgb, uTime);`. Then `addSMAA(composer, renderer)`.
3. After `createCabinet`:
   ```js
   const env = captureCardEnv({ renderer, scene, hide: [machineRoot], preset: CARD_PRESETS.claw, size: PHOTO_QUALITY[q].env });
   hall.setEnvironment(env);
   assignEnv(machineRoot, env, { filter: (m, mesh) => !(inRig(mesh) || isBall(mesh) || mesh.name === 'backdrop-print') });
   const probe = captureInteriorProbe({ renderer, scene, root: machineRoot, size: PHOTO_QUALITY[q].probe });
   assignEnv(machineRoot, probe, { filter: (m, mesh) => inRig(mesh) || isBall(mesh) || mesh.name === 'backdrop-print' });
   ```
   In `calmMachine`, delete the env-multiplier lines: with an explicit `envMap` they start to work and dim
   everything. Re-capture on `setStyle` led/accent changes; the probe at most every 2 s after a drop settles.
4. Lights: interior coloured fills → 0; `neon-spill` → `PHOTO_QUALITY[q].neonSpill` (0 on high, 0.9 else);
   hide `underglow-spill`, keep `glass-streaks` hidden.
5. Neon as light on high: `createFloorLineLights(hall.floor.material, postSegmentsInWorldSpace, { max: 4 })`
   for the 4 corner posts (x ±0.454/z 0.435, x ±0.464/z −0.420, y 0.08–1.86, NEON_A / NEON_B), then every
   frame `lines.setGain(NEON_GAIN · chaseK · 2)`. If the machine moves or scales, `lines.setSegments(...)`.
   `createNeonAreaLights` is still available (it also grazes the cabinet faces) but 4 rects cost
   +1.48…1.65 ms at pr 2 — over the +1.5 ms budget.
6. Materials (layerPatch / emissiveFalloff) per PLAN WP2 step 3–4; `applyPhoto.js` §5 has working values.

## Integration — gacha (`render/arcadeSet.js`, `render/stage.js`, `embed.js`; WP3)

1. `createPhotoHall({ …, floorY: -0.8, footprint: { w: .46, d: .42 }, assetBase: '/machines/gacha/assets/' })`
   instead of `createArcade`; `hall.update(dt)` in `stage.render` before the composer.
2. Remove the weak DirectionalLight (the hall key spot casts the shadow). GTAO off.
   `PHOTO_POST_GACHA` (bloom off) until the pedestal neon lands, then `PHOTO_POST.bloom`. `addSMAA` on the
   stage composer (its finish pass already dithers; set grain 0, vignette .3).
3. `const env = captureCardEnv({ renderer, scene, hide: [gachaRig], preset: CARD_PRESETS.gacha, size })`,
   `hall.setEnvironment(env)`, `assignEnv(gachaRig, env)`, `machine.setEnvironment(env)` (globe reflection
   layers near/far 1.0 with this env). Remove the `style.js` env multipliers (paint 0.6, globe ×0.55).
4. Glass tint `#0c110e` / `#020403` (absorb only). Materials per PLAN WP3 step 3.

## Gotchas

- **Explicit envMap (three r187).** `WebGLRenderer` (≈ line 2747) replaces `material.envMapIntensity` by
  `scene.environmentIntensity` whenever `material.envMap === null` and the material falls back to
  `scene.environment`. Per-material env intensity therefore only works with an explicit `material.envMap` —
  always go through `assignEnv`. The hall still sets `scene.environment` (blurred hall PMREM, intensity .55)
  only as a fallback until the card env is captured.
- **Chain-safe `onBeforeCompile`.** Never assign `material.onBeforeCompile = …` on a material that may
  already be patched (the machines patch some, e.g. the claw back print). Use `chainPatch` / `layerPatch` /
  `emissiveFalloff`: they call the previous `onBeforeCompile` first and fold the previous
  `customProgramCacheKey` (or, when there was none, the source of the previous `onBeforeCompile`) into the new
  key — otherwise two differently patched materials can share one program. Re-applying the same patch id
  replaces it instead of stacking. All numeric parameters are uniforms (no recompile); only toggling a map
  changes the program.
- **Capture order.** Capture the card env after the machine and the hall exist and are positioned; it hides
  the objects in `hide` and the fog during the capture. The cards exist only during the capture. A capture
  costs one cube render + PMREM (≈ 10–25 ms at 512) — never per frame.
- **Floor reflection renders once per frame, for the main camera only** (pass `camera`). Extra renders in the
  same frame (Bokeh, GTAO, cube captures) reuse it; `hall.update()` (or `floor.tick()`) arms the next one.
  Flat hall decals and fog are hidden during the mirror pass.
- **Horizon.** The far-floor fix is three coupled settings (floor env distance fade, reflection `far` 0.8,
  backdrop foot ramp 0.12 over 1.6 m). Changing one alone brings the line back. Name lookups: the embeds'
  old `arcade-hall` uses the same object names (`hall-floor`, `hall-key`, …); search inside `hall.group`.
- **Chrome direct specular.** At roughness .07 even `ds 0.1` of the rim spot (22.4) is a saturated pinpoint
  that bloom turns into an orb (claw front-right post). The lab uses `ds 0` for chrome; the card env gives the
  broad highlights.
- **R8 maps.** `loadImperfectionMaps` uploads RedFormat; shaders must read `.r` only.
- **Area lights** need `initAreaLights()` once (done inside `createNeonAreaLights`).

## Measured (M4 Max, 1440×900, `PERF=1`, ms/frame incl. reflection and composer; `/dev/lab/photo`)

| | high (pr 2, DSF 2) | medium (pr 1.5) | low (pr 1.25) | production base, high |
|---|---|---|---|---|
| claw | 5.8 | 3.35 (−42%) | 0.9 | 4.9–5.2 |
| gacha | 4.9 | 3.9 (−21%) | 1.6 | 5.6–6.3 |

Gacha medium misses −40% because ~2.7–3.3 ms of its frame is the machine itself and barely scales with
resolution (hall alone: 2.2 → 1.8 ms); that is WP3's side.
