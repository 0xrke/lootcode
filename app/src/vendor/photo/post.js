// Photo pipeline: post settings shared by both machines.
//
//   renderer.toneMapping = PHOTO_POST.toneMapping; renderer.toneMappingExposure = PHOTO_POST.exposure;
//   bloom pass ← PHOTO_POST.bloom (radius 0: never raise it, the wide mips are what veiled close-ups)
//   finish pass: vignette PHOTO_POST.vignette, grain 0, plus DITHER_GLSL (1-LSB triangular dither)
//   addSMAA(composer, renderer) → SMAA after OutputPass, enabled only while pr < 1.75 and pr ≥ devicePixelRatio
//
// Plain ES module: three + three/addons only.
import * as THREE from 'three';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

/**
 * ACES Filmic at 1.35 (exposure checked against measured subject stats, see PLAN §6), bloom only on real
 * emitters (threshold 1.8, radius 0), a light vignette and no film grain (it read as dirt on dark lacquer).
 * The gacha has no emitters of its own: it runs with bloom off (`PHOTO_POST_GACHA`).
 */
export const PHOTO_POST = Object.freeze({
  toneMapping: THREE.ACESFilmicToneMapping,
  exposure: 1.35,
  bloom: Object.freeze({ strength: 0.3, radius: 0, threshold: 1.8 }),
  vignette: 0.3,
  grain: 0,
});

/** Gacha variant: bloom off (threshold 12) unless a pedestal neon is added (then use PHOTO_POST.bloom). */
export const PHOTO_POST_GACHA = Object.freeze({ ...PHOTO_POST, bloom: Object.freeze({ strength: 0, radius: 0, threshold: 12 }) });

/**
 * GLSL chunk for a finish (display-space) shader: defines `vec3 photoDither(vec3 rgb, float seed)`, a
 * triangular ±1 LSB dither for an 8-bit display (kills banding in the dark gradients without the crawling
 * speckle of film grain). Use: `#include`-style string concat before main(), then
 * `c.rgb = photoDither(c.rgb, uTime);` as the last colour operation.
 */
export const DITHER_GLSL = /* glsl */ `
float photoHash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
vec3 photoDither(vec3 rgb, float seed) {
  vec2 q = gl_FragCoord.xy + fract(seed * 7.31) * 61.0;
  float n = photoHash(q) + photoHash(q + 17.0) - 1.0;
  return rgb + n / 255.0;
}
`;

/**
 * look v2: GLSL chunk for a finish (display-space, last) pass: defines `vec4 photoAlphaOut(vec4 c, float on)`.
 * on = 0 → opaque output (alpha 1: the canvas may be created with alpha: true, and some decals lower the alpha of the
 * render target). on = 1 → transparent canvas (look bg 'off' / 'void'): the composer's colour over a (0,0,0,0) clear
 * is premultiplied; alpha = max(alpha, max(rgb)) keeps additive light (bloom, the floor reflection, neon halos) visible
 * over the page as valid premultiplied data (rgb ≤ alpha), so every browser composites it the same way.
 */
export const ALPHA_OUT_GLSL = /* glsl */ `
vec4 photoAlphaOut(vec4 c, float on) {
  if (on < 0.5) return vec4(c.rgb, 1.0);
  float a = clamp(max(c.a, max(max(c.r, c.g), c.b)), 0.0, 1.0);
  return vec4(clamp(c.rgb, 0.0, a), a);
}
`;

/**
 * Insert an SMAA pass right after the composer's OutputPass (SMAA wants display-referred input) and
 * before any finish / vignette pass. The composer resizes it with the other passes. It only runs while
 * renderer pixel ratio < 1.75 (at pr ≥ 1.75 MSAA alone is clean and SMAA would just soften) and the canvas is
 * not rendered below the display density (see gate); the check is re-done on every resize, so a resolution
 * governor can toggle it.
 * @param {import('three/addons/postprocessing/EffectComposer.js').EffectComposer} composer
 * @param {THREE.WebGLRenderer} renderer
 * @returns {SMAAPass | null} null when the composer has no OutputPass
 */
export function addSMAA(composer, renderer) {
  if (!composer) return null;
  const passes = composer.passes;
  const existing = passes.find((p) => p.isPhotoSMAA);
  if (existing) return existing;
  const outIdx = passes.findIndex((p) => p.isOutputPass || p.constructor?.name === 'OutputPass');
  if (outIdx < 0) return null;
  const smaa = new SMAAPass();
  smaa.isPhotoSMAA = true;
  // on when pr < 1.75 (PLAN) AND the canvas renders at the display's native density. A render scaled below
  // devicePixelRatio for speed (medium on Retina: pr 1.5 on a DSF 2 screen) is already softened by the upscale,
  // and there SMAA cost 0.6–0.8 ms of a 4.2 ms frame (impl/wp1 perf) — the medium tier's 40% saving needs it off.
  const dpr = () => (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const gate = () => { const pr = renderer.getPixelRatio(); smaa.enabled = pr < 1.75 && pr >= dpr() - 0.01; };
  const setSize = smaa.setSize.bind(smaa);
  smaa.setSize = (w, h) => { setSize(w, h); gate(); };
  composer.insertPass(smaa, outIdx + 1); // insertPass sizes it from the composer (pixel-ratio aware)
  gate();
  return smaa;
}
