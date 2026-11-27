// Photo pipeline (photoreal plan WP1): the shared night-arcade look for the claw and the gacha embeds.
// Re-exports the §4 API contract (see README.md). Plain ES modules, three + three/addons only.
export { PHOTO_POST, PHOTO_POST_GACHA, DITHER_GLSL, ALPHA_OUT_GLSL, addSMAA } from './post.js';   // look v2: + ALPHA_OUT_GLSL
export { CARD_PRESETS, captureCardEnv, captureInteriorProbe, assignEnv, disposeEnv } from './env.js';
export { pickQuality, PHOTO_QUALITY } from './quality.js';
export { createPhotoHall, HALL_LIGHTS } from './hall.js';
export { createPhotoFloor, FLOOR_DEFAULTS, BlurredReflectorShader } from './floor.js';
export { loadImperfectionMaps, IMPERFECTION_FILES } from './textures.js';
export { layerPatch, emissiveFalloff, removePatches, chainPatch } from './patch.js';
export { createNeonAreaLights, createFloorLineLights, initAreaLights } from './areaLights.js';
// photoreal fix round 1 (claw): analytic sphere contact occlusion for ball / capsule piles (additive export)
export { createSphereAO } from './contactAO.js';
// photoreal fix round 2 (claw): soften the hall's bokeh backplate (opt-in, additive export)
export { softenBackdrop } from './backdrop.js';
// look v2: background / pedestal / framing switches (glow sweep + shared look option normaliser)
export { createGlowSweep, GLOW } from './glow.js';
export { normalizeLook, LOOK_BG, LOOK_FRAMES, LOOK_PEDESTALS, isTransparentBg } from './look.js';
