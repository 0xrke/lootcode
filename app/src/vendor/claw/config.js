// Shared geometry + tuning contract for every module.
// Units: meters / seconds / kilograms. Right-handed, +Y up.
// The machine stands on the room floor (y = 0) centred at x = 0, z = 0.
// +Z points toward the player (machine front). +X is the player's right.
//
// Visual modules (cabinet, environment) and the physics module both build from
// these numbers, so the rendered machine and the invisible colliders line up.
// Change a dimension here, never as a magic number inside a module.

export const CABINET = {
  width: 0.92,            // outer X extent  (x in [-0.46, 0.46])
  depth: 0.86,            // outer Z extent  (z in [-0.43, 0.43])
  frontZ: 0.43,           // outer front face of the lower cabinet
  baseTopY: 0.92,         // top of the lower cabinet body
  floorBoardTopY: 0.95,   // top surface of the prize floor board (board spans 0.92..0.95)
  glassBottomY: 0.95,     // glass panels sit on chrome rails at the floor level
  glassTopY: 1.78,        // top edge of the glass box
  roofTopY: 1.86,         // top of the roof slab that caps the glass box
  marqueeBottomY: 1.86,   // lit marquee sign box sits on the roof
  marqueeTopY: 2.14,
  marqueeFrontZ: 0.45,    // marquee overhangs the front slightly
  postSize: 0.04,         // square corner posts (centred at x=+-0.44, z=+-0.41), y 0.92..1.86
  glassThickness: 0.006,
};

// Interior of the glass box (where balls live).
export const PLAY = {
  minX: -0.42, maxX: 0.42,
  minZ: -0.39, maxZ: 0.39,
  floorY: 0.95,
  ceilingY: 1.78,
};

// Square prize hole in the play floor, front-left corner.
export const CHUTE = {
  minX: -0.42, maxX: -0.20,
  minZ: 0.17, maxZ: 0.39,
  center: { x: -0.31, z: 0.28 },
  // Clear acrylic guard walls on the two inner sides of the hole so balls do
  // not roll in by themselves:
  //   wall A: plane x = maxX, spanning z in [minZ, PLAY.maxZ]
  //   wall B: plane z = minZ, spanning x in [PLAY.minX, maxX]
  guardHeight: 0.12,       // from PLAY.floorY up to 1.07
  guardThickness: 0.006,   // visual thickness; colliders use 0.02 to avoid tunnelling
};

// Vertical shaft under the hole, inside the lower cabinet, leading to the prize door.
export const SHAFT = {
  minX: -0.42, maxX: -0.20,
  minZ: 0.17, maxZ: 0.39,
  topY: 0.95,
  // The front wall (z = maxZ) only spans y in [PRIZE.doorTopY, topY]; below it the
  // shaft opens forward into the prize pocket.
};

// Prize pocket + door at the bottom front-left of the cabinet.
export const PRIZE = {
  minX: -0.42, maxX: -0.20,
  // Ramp under the shaft: its top surface is the line from (z=rampBackZ, y=rampBackY)
  // down to (z=rampFrontZ, y=rampFrontY), across x in [minX, maxX].
  rampBackZ: 0.17, rampBackY: 0.34,
  rampFrontZ: 0.43, rampFrontY: 0.24,
  // Door opening in the cabinet front face (z = CABINET.frontZ), closed by a
  // transparent smoked push-flap hinged at the top. Won balls come to rest
  // against the flap, visible from outside.
  doorBottomY: 0.24, doorTopY: 0.44,
};

// Control desk protruding from the cabinet front.
export const PANEL = {
  backZ: 0.43, frontZ: 0.66,
  bottomY: 0.80,
  topBackY: 0.96,          // the top surface slopes down toward the player
  topFrontY: 0.93,
  // Positions of controls on the sloped top surface (y follows the slope).
  joystick:    { x: -0.20, z: 0.555 },
  startButton: { x:  0.05, z: 0.555, radius: 0.022 },  // green, smaller
  dropButton:  { x:  0.22, z: 0.555, radius: 0.038 },  // big red
  // Credit / timer LED display: small box on the back edge of the desk top.
  display:     { x: 0.10, z: 0.455, width: 0.26, height: 0.05 },
  // Coin acceptor on the vertical front face of the desk (z = frontZ).
  coinSlot:    { x: 0.33, y: 0.865 },
};

/** y of the desk top surface at a given z (linear slope). */
export function panelTopY(z) {
  const t = (z - PANEL.backZ) / (PANEL.frontZ - PANEL.backZ);
  return PANEL.topBackY + (PANEL.topFrontY - PANEL.topBackY) * t;
}

export const CLAW = {
  // Gantry travel limits for the claw's vertical axis (x, z).
  minX: -0.31, maxX: 0.31,
  minZ: -0.27, maxZ: 0.28,
  homeX: -0.31, homeZ: 0.28,       // claw parks above the chute (= CHUTE.center)
  gantryY: 1.74,                   // rail / bridge height under the roof
  trolleyBottomY: 1.70,            // cable exits the trolley here
  // "Hinge" = plane through the prong pivots at the bottom of the claw head.
  hingeTopY: 1.58,                 // hinge height when fully raised
  hingeBottomY: 1.06,              // absolute lowest hinge height
  headHeight: 0.08,                // claw head housing above the hinge plane
  headRadius: 0.045,
  prongCount: 3,
  hingeRadius: 0.032,              // pivots sit on this radius around the axis
  prongLength: 0.13,
  openAngleDeg: 38,                // prong swing outward from vertical when open
  closedAngleDeg: -6,              // firm grip (tips cross slightly inward)
  weakAngleDeg: 6,                 // weak grip used for "slip" outcomes
  holdOffsetY: -0.068,             // held ball centre relative to the hinge plane
  moveSpeed: 0.20,                 // m/s gantry speed
  dropSpeed: 0.28,                 // m/s lowering
  liftSpeed: 0.22,                 // m/s raising
  closeTime: 0.55,                 // s for prongs to close
  openTime: 0.45,
};

export const BALLS = {
  count: 56,
  radiusMin: 0.055,
  radiusMax: 0.064,
  density: 55,           // ~50 g hollow plastic ball
  restitution: 0.35,
  friction: 0.45,
  linearDamping: 0.05,
  angularDamping: 0.35,
};

export const GAME = {
  timeLimit: 30,         // seconds to position the claw before an automatic drop
  startCredits: 5,
  defaultWinChance: 0.35,
  // Bonus/penalty for centring: effective chance = winChance ^ (1 / (alignMin + (1-alignMin)*alignment))
  // (game.js grabChance): 0% is never, 100% is always, an off-centre grab lowers the odds in between.
  alignMin: 0.6,
  captureRadius: 0.07,   // max horizontal offset (claw axis -> ball centre) to count as "under the claw"
};

export const PHYS = {
  gravity: -9.81,
  dt: 1 / 120,
  maxSubSteps: 6,
};

// Rapier interaction groups (16-bit membership << 16 | 16-bit filter).
export const GROUP = {
  STATIC: 0x0001,
  BALL: 0x0002,
  CLAW: 0x0004,
  HELD: 0x0008,
};
export const groups = (membership, filter) => (membership << 16) | filter;

export const CAMERA_VIEWS = {
  front: { pos: [0.0, 1.52, 1.45], target: [0.0, 1.22, 0.0], fov: 40 },
  side:  { pos: [1.45, 1.45, 0.15], target: [0.0, 1.2, 0.0], fov: 40 },
  top:   { pos: [0.0, 2.55, 0.42], target: [0.0, 1.0, 0.0], fov: 45 },
  prize: { pos: [-0.18, 0.62, 1.05], target: [-0.31, 0.32, 0.43], fov: 40 },
};

// Texture files produced by the asset generator (may be missing -> modules fall back to procedural canvas textures).
export const TEXTURE_FILES = {
  marquee: 'textures/marquee.webp',          // 3:1, backlit sign artwork with the title
  sideArt: 'textures/side_art.webp',         // 2:3 portrait, vinyl wrap for the lower cabinet sides
  backdrop: 'textures/backdrop.webp',        // 3:2, printed back wall inside the glass box
  carpet: 'textures/carpet.webp',            // 1:1 tileable arcade carpet
  arcadeBokeh: 'textures/arcade_bokeh.webp', // 16:9, out-of-focus arcade hall (room backdrop / reflections)
};
