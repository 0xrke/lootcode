# lib/pt: path-traced card stills (photoreal plan WP5)

This is an offline and dev tool only. Production code never imports it. The cards keep their raster stills
(`lib/thumbs`) until the user picks PT after seeing `shots/photoreal/impl/pt/compare-*.png`.

## Pipeline (`renderPtStill`)

1. **Mount.** It mounts the production embed exactly like the card renderer (`arcade`, quality `high`, seed 7,
   `interactive: false`) with `debug: true`, in a visible 300×400 holder.
2. **Photo rig.** If the embed builds the shared photo hall itself (`photo-hall` in the scene, WP2/WP3), it is
   used as is. Otherwise the caller's `applyRig` is used: `/dev/thumb-pt` passes WP1's runtime integration
   (`/dev/lab/photo` `applyPhoto`). The result reports `rig: production | lab-runtime | legacy`.
3. **Raster + pose + flatten on the same frame.** It wraps the embed's render and `renderer.render` for the duration
   of `snapshot({quality:'ultra'})`. It reads the camera's world matrix at the main draw call and flattens the
   scene on that frame (`flatten.js`). The snapshot renders synchronously, and the window closes at the first
   microtask. A rAF frame of the live loop (a swaying camera) can sneak in before a timer, which shifts the
   background parallax.
4. **Flatten.**
   - Meshes are moved to world space and merged per material. Instanced meshes are expanded.
   - Raster-only parts are dropped: fake contact shadow, light pools, planar reflector, glass tint layers,
     halos, the neon-spill points.
   - Glass becomes transmissive `MeshPhysicalMaterial`.
   - Unlit emitters (neon, LEDs, marquee, hall backdrop, signs) become emissive. The `emissiveFalloff` rim
     dimming is folded in as its projected-area mean.
   - Lacquer gets sheen 0 and no orange-peel clearcoat normal.
5. **Same rig.**
   - The hall key and rim spots (radius 0.12) and any RectAreaLights carry over.
   - The hemi light becomes a gradient environment.
   - The photo cards (`vendor/photo` `CARD_PRESETS`) become RectAreaLights that camera rays do not see.
     They are pushed out from the capture centre by `cardDistance` and scaled by the same factor, which keeps
     their solid angle and cuts the parallax against the raster's env-at-infinity.
6. **Trace.**
   - `WebGPUPathTracer` (wavefront), maxBounces 10, filterGlossy 1, clampIndirect 10, fixed frame budget.
   - 64 spp at 1200×1600, then OIDN with albedo and normal aux. Weights are self-hosted in `/oidn/`.
   - The look is read from the live embed: exposure, bloom (on the linear HDR), ACES, sRGB, and the finish
     vignette (display-referred, same curve).
   - Output is downsampled to 600×800 webp.

`PT_CALIBRATION` (in `still.js`) sets `cardGain`, `cardDistance`, `exposureTrim` and `colorOverrides` per kind.
Re-check it with `--compare` whenever WP2 or WP3 change the look.

## Run

```
pnpm --filter app dev -p 3917                 # dev server (already running in this repo)
cd scripts && node gen-thumbs-pt.mjs --compare            # 4 machines → shots/photoreal/impl/pt/compare-*.png + stats.json
cd scripts && node gen-thumbs-pt.mjs [--limit N] [--force] # every devnet machine → shots/photoreal/impl/pt/thumbs/<key>.webp
# options: --spp 64  --ss 2  --exp 1  --only cherry,blue  --debug-flat (WebGL previews of the flat / live scene)
```

Dev page: `/dev/thumb-pt?kind=0&body=c8102e&…&title=Cherry%20Pop` (same params as `/dev/thumb`), plus
`window.__renderThumbPt(spec, opts)`.

It needs WebGPU: headless Chrome with `--enable-unsafe-webgpu` on macOS/Metal. With no WebGPU it throws, and
nothing falls back.

## Shipping (only if the user picks PT)

1. Point the gen script's `OUT` at `app/public/thumbs`.
2. Bump `THUMB_VERSION` in `lib/thumbs/key.ts`.

Live cards for machines that have no static file keep the raster renderer.
