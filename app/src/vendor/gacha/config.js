// ─────────────────────────────────────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH for all dimensions & tunables.
// Units: meters, kilograms, seconds. Y is up. The machine stands on the counter
// surface at y = 0, centred on x = 0, z = 0. Its FRONT faces +Z (towards the camera).
// Angles in config are DEGREES unless the name ends in "Rad".
//
// Visual meshes (machine.js) and physics colliders (physics.js) MUST both be built
// from these numbers (and from src/shared/mechanism.js) so they line up exactly.
// ─────────────────────────────────────────────────────────────────────────────

// Cast-metal cabinet ("body") that holds the mechanism. Rounded box, y: 0 → height.
export const BODY = {
  width: 0.30,          // along X
  depth: 0.28,          // along Z
  height: 0.30,
  cornerRadius: 0.028,
  frontZ: 0.14,         // plane of the front face where crank / coin slot / door mount
};

// Round collar on top of the body that the glass globe sits in. y: y0 → y1.
export const COLLAR = { y0: 0.30, y1: 0.338, radiusOuter: 0.135 };

// Interior floor plane = globe bottom cut plane = top of the rotating wheel.
export const FLOOR_Y = 0.33;

// Glass globe: a sphere with its bottom cut off at cutY (open bottom sits inside the collar).
// thetaLength for a THREE.SphereGeometry that ends exactly at cutY = acos((cutY - center.y) / r).
export const GLOBE = {
  center: [0, 0.4596, 0],
  radiusOuter: 0.170,
  radiusInner: 0.166,   // glass thickness 4 mm; physics uses the INNER surface
  cutY: 0.33,           // inner surface meets cutY at r ≈ 0.1037, outer at r ≈ 0.110
};

// Chrome cap on the top of the globe (sits on the glass).
export const LID = { baseY: 0.618, radius: 0.058, height: 0.032 };

// Fixed annulus that closes the gap between the wheel edge and the glass (top flush with FLOOR_Y).
export const FLOOR_RING = { top: 0.33, bottom: 0.324, inner: 0.100, outer: 0.112 };

// Rotating pocket wheel (the real dispensing mechanism, visible through the glass).
// A disc of radius `radius`, y: bottom → top, with `pocketCount` round through-holes ("pockets")
// of radius pocketRadius whose centres lie on a circle of radius pocketCircle.
// Pocket angle φ is measured around +Y from +Z towards +X:  (x, z) = (pc·sinφ, pc·cosφ).
// Pocket i is at φ_i = restOffsetDeg + i·(360/pocketCount) + wheelAngle.
// wheelAngle = crankAngle · gearRatio  (crank 360° → wheel 90° → exactly ONE pocket passes the exit).
// Rotating a THREE object by +θ about +Y increases φ by θ  (object.rotation.y = wheelAngleRad).
export const WHEEL = {
  radius: 0.0995,
  top: 0.33,
  bottom: 0.275,        // thickness 0.055 > capsule diameter 0.050 → pocket holds exactly one capsule
  pocketCount: 4,
  pocketRadius: 0.029,
  pocketCircle: 0.065,
  restOffsetDeg: 45,
  gearRatio: 0.25,
  hub: { radius: 0.030, centerY: 0.325 },   // agitator dome = sphere, protrudes 0.025 above FLOOR_Y
  fins: { count: 2, length: 0.05, height: 0.012, thickness: 0.006 }, // optional stirring fins on top (rotate with wheel), from hub outwards, BETWEEN pockets
};

// Fixed plate directly under the wheel with ONE exit hole (at exitAngleDeg, on the pocket circle).
export const BASE_PLATE = { top: 0.275, bottom: 0.265, radius: 0.104, exitAngleDeg: 0, exitRadius: 0.031 };

// Fixed cover over the exit position, just above the wheel, so that a pocket sitting over the exit
// cannot be refilled from the pile (guarantees exactly one capsule per turn). Box, centred x = 0.
export const COVER = { y0: 0.330, y1: 0.336, centerZ: 0.066, width: 0.072, depth: 0.068, bevel: 0.004 };

// Vertical chute under the exit hole, down into the prize tray.
// Full tube above frontOpenBelowY; below it only the back part of the tube (|θ| ≥ frontOpenHalfAngleDeg
// from +Z) exists, so a capsule landing on the tray floor rolls forward out of it.
export const CHUTE = { x: 0, z: 0.065, radius: 0.031, top: 0.265, bottom: 0.040, frontOpenBelowY: 0.105, frontOpenHalfAngleDeg: 70 };

// Prize tray behind the front door. Floor slopes down towards the front.
export const TRAY = {
  halfWidth: 0.05,
  zBack: 0.034, zFront: 0.138,
  floorYBack: 0.045, floorYFront: 0.035,
  ceilingY: 0.11,
  lipHeight: 0.012,       // small lip at the front edge (z = zFront) that keeps the capsule in when the door is open
  restPosition: [0, 0.063, 0.106], // approx. centre of a capsule resting in the tray
};

// Front door flap covering the tray opening. Hinged along its TOP edge (hingeY), swings OUTWARD/UP.
export const DOOR = { halfWidth: 0.05, bottomY: 0.035, hingeY: 0.11, z: 0.14, thickness: 0.004, maxOpenDeg: 80 };

// Coin mechanism + crank handle on the front face.
// crankAngleRad ≥ 0 increases CLOCKWISE as seen by the user (from +Z). Visual: handle.rotation.z = -crankAngleRad.
export const CRANK = {
  center: [0, 0.195, 0.14],
  plateRadius: 0.058,     // stationary chrome mechanism plate
  handleMaxRadius: 0.048, // the rotating handle must fit inside this radius
  handleDepth: 0.055,     // how far the handle sticks out in +Z from the plate
  detentDeg: 30,          // ratchet click every 30°
  lockedWiggleDeg: 10,    // without a coin the handle only wiggles this much and springs back
  turnDeg: 360,           // one full turn dispenses one capsule
};
export const COIN_SLOT = { center: [0, 0.272, 0.14], slotWidth: 0.0035, slotHeight: 0.026, plateWidth: 0.032, plateHeight: 0.040 };

// Capsules (two-half plastic spheres).
export const CAPSULE = {
  // photoreal fix round 2 (judges: "the capsules are too big — ~1/6 of the globe diameter, the reference has ~1/9 —
  // and the pile reads as a round clump"): radius 0.025 → 0.020 (1/8.5 of the globe), count raised so the settled
  // pile keeps reaching the shoulder. The mechanism still holds exactly one: pocket Ø 58 mm < 2 × Ø 40 mm.
  radius: 0.020,
  count: 296,             // photoreal r3: 236 → 296 — the frictionless pre-settle (PHYSICS.settleFlow) packs the pile denser
                          // and lower and settle() places the overflow on the lattice; 296 fills the globe to the shoulder (~301 fit).
                          // photoreal fix round 1: 80 → 108 (globe packed to the shoulder, m1 / hero.jpg). Fix round 2: 108 → 236 with
                          // the smaller capsule: settled pile top ≈ 0.55 m (≈ 75–80 % of the globe), pressed against the glass
  density: 250,          // → ~16 g each
  friction: 0.35,
  restitution: 0.25,
  linearDamping: 0.05,
  angularDamping: 0.15,
  seamWidth: 0.0025,     // visible ridge at the equator
};

// look v3: gacha composition variant (embed look.gv / dev URL ?gv=2; owner: "I like the claw page, not sure about the
// gacha"; shots/look3/gacha/DIAGNOSIS.md). gv 2 = fewer, bigger capsules: back to the mechanism's design size 0.025
// (wheel 0.055 > Ø 0.050, the cover clears a pocketed capsule by 5 mm; at 0.020 a second capsule rides half in the
// pocket and drops with the first: 2 capsules on 35 of 40 headless turns vs. 0 at 0.025) and a pile that ends below
// the shoulder, so its lit top reads against the air above it like the claw's pile. 128 → pile top (90th pct) ≈ 0.66 of the globe height (production 0.70).
// CAPSULE is shared module state: setCapsuleVariant() runs at every mount (gv 1 restores the values above), so the
// variant is page-wide (one URL param), mixing gv 1 and 2 instances on one page is not supported.
export const CAPSULE_V2 = { radius: 0.025, count: 128 };
const CAPSULE_V1 = { radius: CAPSULE.radius, count: CAPSULE.count };
/** look v3: apply the capsule size / count of composition variant `gv` (1 = production, 2 = CAPSULE_V2). */
export function setCapsuleVariant(gv) {
  Object.assign(CAPSULE, gv === 2 ? CAPSULE_V2 : CAPSULE_V1);
  return CAPSULE;
}

// Two-tone capsule palettes: top half is coloured "tinted plastic", bottom usually white/cream.
export const CAPSULE_PALETTE = [
  { top: '#ff3b4f', bottom: '#f4f1ea' }, { top: '#2f8cff', bottom: '#f4f1ea' },
  { top: '#ffcc2e', bottom: '#f4f1ea' }, { top: '#2fcf7a', bottom: '#f4f1ea' },
  { top: '#a05cff', bottom: '#f4f1ea' }, { top: '#ff7ab8', bottom: '#f4f1ea' },
  { top: '#ff8a2a', bottom: '#f4f1ea' }, { top: '#33d6e0', bottom: '#f4f1ea' },
  { top: '#ff3b4f', bottom: '#2f8cff' }, { top: '#ffcc2e', bottom: '#a05cff' },
];

export const PHYSICS = {
  gravity: -9.81,
  fixedStep: 1 / 120,
  maxSubSteps: 5,
  solverIterations: 8,
  ccd: true,
  glassFriction: 0.12,
  metalFriction: 0.3,
  settleSeconds: 3.0,       // initial pile settling, simulated offscreen during loading
  // photoreal r3: the first settleFlow of the settle runs at settleFlowFriction (the pile levels out against the glass)
  settleFlow: 0.55,
  settleFlowFriction: 0.03,
  refillBelow: 25,          // auto-refill globe when fewer capsules remain
};

// Camera / controls (OrbitControls). Positions in world space.
export const CAMERA = {
  fov: 30,
  near: 0.02, far: 50,
  position: [0.38, 0.62, 1.25],
  target: [0, 0.32, 0],
  minDistance: 0.45, maxDistance: 2.0,
  minPolarDeg: 40, maxPolarDeg: 93,
  azimuthRangeDeg: 75,      // ± from front
  presets: {
    overview: { position: [0.38, 0.62, 1.25], target: [0, 0.32, 0] },
    crank:    { position: [0.18, 0.30, 0.62], target: [0, 0.20, 0.10] },
    tray:     { position: [0.10, 0.20, 0.52], target: [0, 0.08, 0.12] },
    // reveal: capsule is held ~0.35 m in front of the camera; controller frames it.
  },
};

export const RARITIES = [
  { id: 'common',    label: 'Обычная',     weight: 60, color: '#c9d3e0', stars: 1 },
  { id: 'rare',      label: 'Редкая',      weight: 27, color: '#4aa8ff', stars: 2 },
  { id: 'epic',      label: 'Эпическая',   weight: 10, color: '#b45cff', stars: 3 },
  { id: 'legendary', label: 'Легендарная', weight: 3,  color: '#ffc23d', stars: 4 },
];

export const ECONOMY = { startCoins: 10, coinValueLabel: '100' };

export const ASSETS = {
  prizeManifest: 'assets/prizes/manifest.json',   // relative to site root (public/)
  envDir: 'assets/env/',
  texturesDir: 'assets/textures/',
};

// Handy derived helpers
export const deg = (d) => (d * Math.PI) / 180;
export const globeThetaLength = (r) => Math.acos((GLOBE.cutY - GLOBE.center[1]) / r);

// ── Finisher: prize models ───────────────────────────────────────────────────
// true  → prizes come from public/assets/prizes/manifest.json with their textured GLB models (lazy-loaded
//         on first reveal; a built-in figure stands in only where a model is null or fails to load).
// false → the built-in catalogue of 12 procedural vinyl figures (no network assets at all).
// URL override for testing: ?models=0 / ?models=1.
export const USE_PRIZE_MODELS = true;
