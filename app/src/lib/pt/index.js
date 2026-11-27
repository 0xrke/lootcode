// Path-traced card stills (photoreal plan WP5). Offline / dev tool only: never imported by production code.
// See README.md.
export { flattenScene, addCardLights, FLATTEN_DEFAULTS } from './flatten.js';
export { createTracer, webgpuAvailable, OIDN_WEIGHTS, TRACER_DEFAULTS } from './tracer.js';
export { renderPtStill, imageStats, sideBySide, PT_CALIBRATION } from './still.js';
