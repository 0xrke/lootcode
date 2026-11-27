// Photo pipeline: quality tiers. One table drives the hall (key shadow, floor reflector), the card env
// capture size, the neon area lights and the pixel-ratio cap, so both machines degrade the same way.
//
//   const q = pickQuality(renderer, 'auto');   // → 'high' | 'medium' | 'low'
//   PHOTO_QUALITY[q].prCap …
//
// Mapping onto the gacha's own stage tiers (gacha/render/stage.js QUALITY): same names, same meaning; the
// gacha governor may lower the pixel ratio inside a tier, it never changes the tier.
// Plain ES module: three only (no import needed here).

export const PHOTO_QUALITY = {
  high: {
    prCap: 2,            // pixel ratio cap (pr 1.5 upscaled looks soft on Retina)
    reflector: 0.5,      // floor reflection render target, fraction of the drawing buffer (0 = no reflector)
    areaLights: true,    // neon as light: floor-only line lights by default (4 RectAreaLights hit the +1.5 ms budget), see areaLights.js
    env: 512,            // card env cube capture size
    probe: 256,          // claw interior probe cube size
    keyShadow: 2048,     // hall key spot shadow map (0 = no shadow)
    floorRoughness: 0.32,
    silhouettes: 6,
    neonSpill: 0,        // the claw's own 'neon-spill' point lights (replaced by the area lights)
  },
  medium: {
    prCap: 1.5,
    reflector: 0.25,
    areaLights: false,
    env: 256,
    probe: 128,
    keyShadow: 1024,
    floorRoughness: 0.32,
    silhouettes: 6,
    neonSpill: 0.9,      // no area lights: the cheap point-light spill comes back
  },
  low: {
    prCap: 1.25,
    reflector: 0,        // floor shows the env reflection only (rougher, see floorRoughness)
    areaLights: false,
    env: 128,
    probe: 64,
    keyShadow: 0,
    floorRoughness: 0.45,
    silhouettes: 4,
    neonSpill: 0.9,
  },
};

const TIERS = ['high', 'medium', 'low'];

/**
 * Pick a tier. An explicit 'high' | 'medium' | 'low' is returned as is; 'auto' (or anything else):
 * desktop with a fine pointer → high, coarse pointer / mobile UA / small GPU → low, otherwise medium.
 * @param {import('three').WebGLRenderer | null} [renderer]
 * @param {string} [requested='auto']
 * @returns {'high'|'medium'|'low'}
 */
export function pickQuality(renderer, requested = 'auto') {
  if (TIERS.includes(requested)) return /** @type {any} */ (requested);
  if (typeof window === 'undefined') return 'medium';
  const mm = (q) => { try { return window.matchMedia?.(q).matches ?? false; } catch { return false; } };
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
  if (mobile || mm('(pointer: coarse)')) return 'low';
  const caps = renderer?.capabilities;
  if (caps && (caps.maxTextureSize < 8192 || caps.maxSamples < 4)) return 'low';
  if (mm('(pointer: fine)')) return 'high';
  return 'medium';
}
