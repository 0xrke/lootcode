// ─────────────────────────────────────────────────────────────────────────────
// Rapier simulation of the real dispensing mechanism.
//
//   globe (glass trimesh) ─ pile of capsules (balls, CCD)
//        │
//   kinematic pocket wheel (trimesh from makeWheelGeometry + hub dome + fins)
//        │  a pocket carries ONE capsule over the exit; the fixed COVER stops refilling there
//   base plate with exit hole ─ chute (tube) ─ prize tray (sloped floor, walls, ceiling, lip) ─ door
//
// Every functional collider is built from config.js / shared/mechanism.js so it equals the visuals.
// Runs in the browser and in Node (scripts/physics-test.mjs). No DOM access.
// ─────────────────────────────────────────────────────────────────────────────
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  GLOBE, LID, FLOOR_Y, FLOOR_RING, WHEEL, BASE_PLATE, COVER, CHUTE, TRAY, DOOR, BODY,
  CAPSULE, PHYSICS, CRANK, deg,
} from '../config.js';
import {
  makeWheelGeometry, makeBasePlateGeometry, makeFloorRingGeometry, makeGlobeShellGeometry,
  makeChuteGeometries, toTrimeshArrays, pocketAnglesRad, polarXZ,
} from '../shared/mechanism.js';
import { bus as globalBus } from '../shared/events.js';
import { makeRng } from '../shared/rng.js';

// ── Physics-only tuning (local; not shared with other modules) ───────────────
export const PHYS_TUNE = {
  // Rapier's internal tolerances (allowed penetration, prediction distance, sleep thresholds) scale
  // with lengthUnit. Our dynamic objects are 5 cm, so a "human" unit of 1 m would make them sloppy.
  lengthUnit: 0.1,
  internalPgsIterations: 1,
  maxCcdSubsteps: 2,
  contactSkin: 0,              // metres; 0 = off
  // Rapier TriMeshFlags per surface type: 'fix' | 'fix2' | 'merge' | 'none'.
  // NOTE: one-sided FIX_INTERNAL_EDGES gives FALSE support on sharp convex edges (a ball rested with its
  // centre 21 mm inside an empty 29 mm pocket), so sharp parts (wheel, plate, ring) must not use it.
  trimeshSmooth: 'fix',        // glass globe, chute tubes (smooth, concave as seen by the capsules)
  trimeshSharp: 'fix2',        // wheel, base plate, floor ring (extruded, sharp rims)
  glassInset: 0,               // m: physics glass radius = GLOBE.radiusInner − glassInset (see report)
  glassFrictionMin: true,      // Min combine with the capsule (true) or Average (false)
  capsuleFriction: null,       // null → CAPSULE.friction
  maxLinSpeed: 3.6,            // m/s  (free fall globe-top → tray ≈ 3.4 m/s). Caps any solver explosion.
  maxAngSpeed: 120,            // rad/s
  wheelMaxStepRad: 0.05,       // max kinematic wheel rotation per substep (≈ 6 rad/s at 120 Hz)
  wheelFriction: 0.22,         // smooth turned metal: low drag so the pile does not ride along
  wheelFrictionMin: true,      // combine rule Min → the wheel's own (low) friction wins over the capsule's
  hubFriction: 0.5,            // agitator dome
  finFriction: null,           // null → wheelFriction
  finsEnabled: true,
  finRound: true,              // physics fins have fully rounded edges (≤ 3 mm visual difference)
  // Collision → sound events
  forceEventThreshold: 0.25,   // N (Rapier only reports contact forces above this)
  minImpactSpeed: 0.10,        // m/s normal approach speed below which nothing is audible
  fullImpactSpeed: 1.8,        // m/s → strength 1
  collisionRate: 12,           // events / s (token bucket)
  collisionBurst: 2,
  collisionMaxAge: 0.12,       // s a pending (merged) impact may wait for a token
  // Spawning
  spawnGap: 0.002,             // extra clearance between spawned capsules
  refillInterval: 0.07,        // s between capsules poured in by refill()
  // States / events
  landedSpeed: 0.05,           // m/s
  landedHold: 0.2,             // s slow in the tray → capsule:landed
  // Pocket feeding (see assist()). Acts ONLY while the wheel turns and ONLY around EMPTY pockets outside the
  // cover zone. Two strengths: "assist" for any such pocket, "rescue" for pockets in the back half
  // (φ ∈ [rescueFromDeg, 360° − assistMinPhiDeg]) — the ones that must be full before they reach the exit.
  // Tuned with scripts/physics-test.mjs (4 seeds × 40 turns): ≈ 99 % exactly-one with a full globe.
  assist: true,
  assistAccel: 2.0,            // m/s² horizontal pull of the best candidate towards the pocket centre
  assistDown: 2.0,             // m/s² extra downward push on it
  assistMakeRoom: 1.5,         // m/s² sideways push of the other strut members
  assistRadius: 0.05,          // m: capsules whose centre is this close (horizontally) to the pocket centre
  assistHeight: 0.05,          // m above FLOOR_Y (bottom layer + the one pressing on it)
  assistMinPhiDeg: 75,         // pockets closer than this to the exit (cover zone) are left alone
  assistFriction: 0.05,        // capsule friction of strut members while feeding (restored right after)
  assistLift: 0.8,             // fraction of g cancelled for the capsule column above the pocket
  rescueFromDeg: 90,
  rescueAccel: 20,             // m/s² pull on ONE capsule (≈ 0.33 N) — the wedged one; only while it is stuck
  rescueDown: 10,
  rescueSide: 10,
  rescueUp: 1.5,
  rescueFriction: 0.02,
  rescueLift: 1.2,             // column above the pocket may drift up at ≤ 0.2 g while it is being fed
  liftRadius: 0.06,            // m (horizontal) around the pocket centre
  liftHeight: 0.16,            // m above FLOOR_Y
  assistHold: 0.3,             // s the feeding keeps acting after the wheel stopped (pile still in motion)
  // Ratchet-click knock: every crank detent (CRANK.detentDeg → wheel detentDeg·gearRatio) bottom-layer
  // capsules receive a small random velocity change (a real crank mechanism knocks at every click).
  shake: true,
  shakeSpeed: 0.06,            // m/s typical random kick (uniform 0.5×..1.5×)
  shakeUp: 0.02,               // m/s upward part
  shakeHeight: 0.07,           // m above FLOOR_Y affected
};

// look v3: pocket feeding for the composition variant gv 2 (config.js CAPSULE_V2: 128 × r 0.025, embed passes it as
// createPhysics({ tune })). The pocket leaves the 0.025 capsule only 4 mm of play, and the pile (packed by the settle
// flow) wedges the bottom layer over an empty pocket for several turns in a row. Headless, 6 seeds × 30 turns (embed timing,
// shots/look3/gacha/_src/phys-test.mjs): exactly one capsule per turn on 90 % of turns with PHYS_TUNE and 99.4–100 % with
// this. A stronger rescue pull on the one wedged capsule plus a firmer detent knock; never two capsules per turn.
export const PHYS_TUNE_GV2 = { rescueAccel: 45, rescueDown: 20, shakeSpeed: 0.1 };

const KIND_GLASS = 'glass', KIND_METAL = 'metal', KIND_WOOD = 'wood', KIND_CAPSULE = 'capsule';

let rapierInit = null;
/** Initialise the Rapier WASM module once (safe to call many times). */
export function initRapier() {
  if (!rapierInit) rapierInit = RAPIER.init().then(() => RAPIER);
  return rapierInit;
}

// ── geometry helpers ─────────────────────────────────────────────────────────
/** Weld vertices (positions only) so Rapier can build edge topology (needed for FIX_INTERNAL_EDGES). */
function weld(geometry) {
  const g = geometry.clone();
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  const m = mergeVertices(g, 1e-6);
  g.dispose();
  return m;
}
/** Trimesh collider desc from a THREE geometry. flip = reverse winding (normals face the other way). */
function trimeshDesc(geometry, { flip = false, sharp = false } = {}) {
  const flags = trimeshFlags(sharp ? PHYS_TUNE.trimeshSharp : PHYS_TUNE.trimeshSmooth);
  const g = weld(geometry);
  const { vertices, indices } = toTrimeshArrays(g);
  g.dispose();
  if (flip) for (let i = 0; i < indices.length; i += 3) { const t = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = t; }
  return RAPIER.ColliderDesc.trimesh(vertices, indices, flags);
}
function trimeshFlags(mode) {
  const F = RAPIER.TriMeshFlags;
  if (mode === 'fix') return F.FIX_INTERNAL_EDGES;
  if (mode === 'fix2') return F.FIX_INTERNAL_EDGES_TWO_SIDED;
  if (mode === 'merge') return F.MERGE_DUPLICATE_VERTICES;
  return 0;
}
const quatY = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
const quatX = (a) => ({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) });
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Tray floor height at depth z (floor slopes down towards the front).
const trayFloorY = (z) => TRAY.floorYBack + ((z - TRAY.zBack) / (TRAY.zFront - TRAY.zBack)) * (TRAY.floorYFront - TRAY.floorYBack);

/**
 * Create the physics world. See CONTRACT.md "Physics".
 * @param {object} o
 * @param {number} [o.seed]        rng seed for spawn jitter / orientations
 * @param {object} [o.bus]         event bus (defaults to the shared one)
 * @param {boolean} [o.emitEvents] set false to keep the simulation silent (tests)
 * @param {object} [o.tune]       look v3: per-instance overrides of PHYS_TUNE (composition variant gv 2); none → PHYS_TUNE itself
 */
export async function createPhysics({ seed, bus = globalBus, emitEvents = true, tune = null } = {}) {   // look v3: + tune
  await initRapier();
  const rng = makeRng(seed ?? ((Math.random() * 2 ** 32) >>> 0));
  const T = tune ? { ...PHYS_TUNE, ...tune } : PHYS_TUNE;   // look v3: + tune
  const R = CAPSULE.radius;
  const h = PHYSICS.fixedStep;

  const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
  world.timestep = h;
  world.lengthUnit = T.lengthUnit;
  world.numSolverIterations = PHYSICS.solverIterations;
  world.integrationParameters.numInternalPgsIterations = T.internalPgsIterations;
  world.maxCcdSubsteps = PHYSICS.ccd ? T.maxCcdSubsteps : 0;
  const eventQueue = new RAPIER.EventQueue(true);

  const kindOf = new Map();          // collider handle → 'glass' | 'metal' | 'wood' | 'capsule'
  const capsuleByCollider = new Map(); // collider handle → capsule entry
  const fixedBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const addFixed = (desc, kind, friction = PHYSICS.metalFriction) => {
    desc.setFriction(friction).setRestitution(0.2);
    if (T.contactSkin) desc.setContactSkin(T.contactSkin);
    const c = world.createCollider(desc, fixedBody);
    kindOf.set(c.handle, kind);
    return c;
  };
  const cuboid = (cx, cy, cz, hx, hy, hz, kind = KIND_METAL, rot) => {
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz);
    if (rot) d.setRotation(rot);
    return addFixed(d, kind);
  };
  const tmpGeoms = [];
  const keep = (g) => (tmpGeoms.push(g), g);

  // ── static scene ───────────────────────────────────────────────────────────
  // Counter (wood) top at y = 0.
  cuboid(0, -0.05, 0, 3, 0.05, 3, KIND_WOOD).setFriction(0.5);

  // Glass globe: INNER surface, winding flipped so triangle normals face the capsules (FIX_INTERNAL_EDGES
  // treats the mesh as one-sided and smooths contacts across the facet edges of the sphere).
  const glass = addFixed(trimeshDesc(keep(makeGlobeShellGeometry(GLOBE.radiusInner - T.glassInset)), { flip: true }), KIND_GLASS, PHYSICS.glassFriction);
  if (T.glassFrictionMin) glass.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
  // Lid cap: the globe has a filling opening under the chrome lid; close it with a disc at the lid base.
  addFixed(RAPIER.ColliderDesc.cylinder(0.012, LID.radius + 0.01).setTranslation(0, LID.baseY + 0.012, 0), KIND_METAL);

  // Floor ring (annulus between wheel edge and glass), base plate (exit hole), cover over the exit.
  addFixed(trimeshDesc(keep(makeFloorRingGeometry()), { sharp: true }), KIND_METAL);
  addFixed(trimeshDesc(keep(makeBasePlateGeometry()), { sharp: true }), KIND_METAL);
  {
    // Rounded slab (fully rounded edges, radius = half thickness): its edges always push a capsule
    // DOWN into the pocket or UP over the cover, never horizontally → a pocket can never pinch a ball
    // against a vertical cover face.
    const hy = (COVER.y1 - COVER.y0) / 2, br = hy * 0.98;
    addFixed(RAPIER.ColliderDesc.roundCuboid(COVER.width / 2 - br, hy - br, COVER.depth / 2 - br, br)
      .setTranslation(0, (COVER.y0 + COVER.y1) / 2, COVER.centerZ), KIND_METAL);
  }

  // Chute: upper full tube + lower back half-tube (front open into the tray). Normals face inwards.
  {
    const { upper, lower } = makeChuteGeometries();
    addFixed(trimeshDesc(keep(upper), { flip: true }), KIND_METAL);
    addFixed(trimeshDesc(keep(lower), { flip: true }), KIND_METAL);
  }

  // Prize tray: sloped floor, back wall, side walls, ceiling (open where the chute passes), front lip.
  const TW = 0.006; // wall thickness
  {
    const slope = Math.atan2(TRAY.floorYBack - TRAY.floorYFront, TRAY.zFront - TRAY.zBack);
    const zMid = (TRAY.zBack + TRAY.zFront) / 2, yMid = (TRAY.floorYBack + TRAY.floorYFront) / 2;
    const halfLen = (TRAY.zFront - TRAY.zBack) / 2 / Math.cos(slope) + 0.012, ht = 0.006;
    // Rotation +slope about X tilts +Z downwards; push the box centre down along the tilted normal.
    const ny = Math.cos(slope), nz = Math.sin(slope);
    cuboid(0, yMid - ny * ht, zMid - nz * ht, TRAY.halfWidth + TW, ht, halfLen, KIND_METAL, quatX(slope));
    const wallH = (TRAY.ceilingY - 0.01) / 2;
    cuboid(0, 0.01 + wallH, TRAY.zBack - TW / 2, TRAY.halfWidth + TW, wallH, TW / 2);                           // back
    for (const s of [-1, 1]) cuboid(s * (TRAY.halfWidth + TW / 2), 0.01 + wallH, zMid + 0.004, TW / 2, wallH, (TRAY.zFront - TRAY.zBack) / 2 + 0.004); // sides
    // Ceiling at y = ceilingY, with a square opening around the chute tube (the tube itself closes it).
    const cy = TRAY.ceilingY + TW / 2, cz0 = CHUTE.z + CHUTE.radius;
    const sideW = (TRAY.halfWidth - CHUTE.radius) / 2;
    for (const s of [-1, 1]) cuboid(s * (CHUTE.radius + sideW), cy, (TRAY.zBack + cz0) / 2, sideW, TW / 2, (cz0 - TRAY.zBack) / 2);
    cuboid(0, cy, (cz0 + TRAY.zFront) / 2, TRAY.halfWidth, TW / 2, (TRAY.zFront - cz0) / 2);
    // Front lip (keeps the capsule in when the door is open).
    const lipT = 0.004, lipTop = TRAY.floorYFront + TRAY.lipHeight;
    cuboid(0, (lipTop + TRAY.floorYFront - 0.006) / 2, TRAY.zFront - lipT / 2, TRAY.halfWidth, (lipTop - TRAY.floorYFront + 0.006) / 2, lipT / 2);
  }
  // Door (closed flap). Disabled when the user opens it.
  const doorHalfH = (DOOR.hingeY - DOOR.bottomY) / 2;
  const door = cuboid(0, DOOR.bottomY + doorHalfH, DOOR.z, DOOR.halfWidth + 0.004, doorHalfH, DOOR.thickness / 2);

  // Body exterior blockers: solid blocks around the tray/chute so nothing can get into the cabinet from
  // outside except through the door opening; kept below the base plate so they never touch the wheel.
  {
    const yTop = BASE_PLATE.bottom - 0.004, hy = yTop / 2;
    const xIn = TRAY.halfWidth + TW, xOut = BODY.width / 2, hz = BODY.depth / 2;
    for (const s of [-1, 1]) cuboid(s * (xIn + xOut) / 2, hy, 0, (xOut - xIn) / 2, hy, hz);              // left / right
    const zB = TRAY.zBack - TW;                                                                            // behind tray & chute
    cuboid(0, hy, (zB - hz) / 2, xIn, hy, (zB + hz) / 2);
    const zF0 = CHUTE.z + CHUTE.radius + 0.002;                                                            // front, above the tray
    cuboid(0, (TRAY.ceilingY + TW + yTop) / 2, (zF0 + hz) / 2, xIn, (yTop - TRAY.ceilingY - TW) / 2, (hz - zF0) / 2);
    cuboid(0, 0.005, (TRAY.zBack + hz) / 2, xIn, 0.005, (hz - TRAY.zBack) / 2);                           // under tray floor
  }
  for (const g of tmpGeoms) g.dispose();
  tmpGeoms.length = 0;

  // ── kinematic pocket wheel ─────────────────────────────────────────────────
  const wheelBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, WHEEL.bottom, 0));
  const addWheel = (desc, friction) => {
    desc.setFriction(friction).setRestitution(0.2);
    if (T.wheelFrictionMin) desc.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
    if (T.contactSkin) desc.setContactSkin(T.contactSkin);
    const c = world.createCollider(desc, wheelBody);
    kindOf.set(c.handle, KIND_METAL);
    return c;
  };
  {
    const g = makeWheelGeometry();
    addWheel(trimeshDesc(g, { sharp: true }), T.wheelFriction);
    g.dispose();
    addWheel(RAPIER.ColliderDesc.ball(WHEEL.hub.radius).setTranslation(0, WHEEL.hub.centerY - WHEEL.bottom, 0), T.hubFriction);
    if (T.finsEnabled) {
      const F = WHEEL.fins, thick = WHEEL.top - WHEEL.bottom;
      const rc = WHEEL.hub.radius * 0.8 + F.length / 2; // starts inside the dome, reaches hub + 0.044
      for (let i = 0; i < F.count; i++) {
        // between pockets: half a pocket pitch from the rest offset
        const phi = deg(WHEEL.restOffsetDeg) + Math.PI / WHEEL.pocketCount + (i * 2 * Math.PI) / F.count;
        const [x, z] = polarXZ(rc, phi);
        // Rounded bar (border radius = half thickness) so capsules cannot perch on a sharp fin top.
        const br = T.finRound ? F.thickness / 2 * 0.98 : 0;
        const desc = br
          ? RAPIER.ColliderDesc.roundCuboid(F.thickness / 2 - br, F.height / 2 - br, F.length / 2 - br, br)
          : RAPIER.ColliderDesc.cuboid(F.thickness / 2, F.height / 2, F.length / 2);
        addWheel(desc.setTranslation(x, thick + F.height / 2, z).setRotation(quatY(phi)), T.finFriction ?? T.wheelFriction);
      }
    }
  }
  let wheelTarget = 0;   // requested by setWheelAngle
  let wheelSim = 0;      // current kinematic angle in the simulation
  let wheelPrev = 0;     // angle before the last substep (interpolation)
  let wheelMoving = false;
  let lastMoveTime = -1e9;

  // ── capsules ───────────────────────────────────────────────────────────────
  const capsules = [];             // contract: [{ id, body, state }]
  const byId = new Map();
  let nextId = 1;
  const spawnQueue = [];           // pending entries poured in by refill()
  let spawnTimer = 0;
  const capsuleColliderDesc = () => {
    const d = RAPIER.ColliderDesc.ball(R).setDensity(CAPSULE.density)
      .setFriction(T.capsuleFriction ?? CAPSULE.friction).setRestitution(CAPSULE.restitution);
    if (emitEvents) d.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(T.forceEventThreshold);
    if (T.contactSkin) d.setContactSkin(T.contactSkin);
    return d;
  };
  const randomQuat = () => {
    // uniform random rotation (Shoemake)
    const u1 = rng(), u2 = rng() * 2 * Math.PI, u3 = rng() * 2 * Math.PI;
    const a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
    return { x: a * Math.sin(u2), y: a * Math.cos(u2), z: b * Math.sin(u3), w: b * Math.cos(u3) };
  };
  function newEntry(state) {
    const e = {
      id: nextId++, body: null, collider: null, state,
      seed: (rng() * 2 ** 32) >>> 0,        // stable per-capsule random (e.g. for colours)
      pos: new Float64Array(3), quat: new Float64Array([0, 0, 0, 1]),
      prevPos: new Float64Array(3), prevQuat: new Float64Array([0, 0, 0, 1]),
      vel: new Float64Array(3), speed: 0,
      dropped: false, landed: false, slowTime: 0, spawnedAt: simTime,
    };
    capsules.push(e); byId.set(e.id, e);
    return e;
  }
  function materialise(e, x, y, z, vx = 0, vy = 0, vz = 0) {
    const q = randomQuat();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z).setRotation(q).setLinvel(vx, vy, vz)
      .setLinearDamping(CAPSULE.linearDamping).setAngularDamping(CAPSULE.angularDamping)
      .setCcdEnabled(PHYSICS.ccd).setCanSleep(true));
    const col = world.createCollider(capsuleColliderDesc(), body);
    kindOf.set(col.handle, KIND_CAPSULE);
    capsuleByCollider.set(col.handle, e);
    e.body = body; e.collider = col; e.state = 'globe'; e.spawnedAt = simTime;
    e.pos[0] = e.prevPos[0] = x; e.pos[1] = e.prevPos[1] = y; e.pos[2] = e.prevPos[2] = z;
    e.quat[0] = e.prevQuat[0] = q.x; e.quat[1] = e.prevQuat[1] = q.y; e.quat[2] = e.prevQuat[2] = q.z; e.quat[3] = e.prevQuat[3] = q.w;
    if (emitEvents && !silent) bus.emit('capsule:spawned', { id: e.id });
  }
  const isLive = (e) => e.body !== null;
  const liveCapsules = () => capsules.filter(isLive);

  /** true if a capsule centred at p overlaps any live capsule (with extra gap). */
  function overlapsCapsule(x, y, z, gap = T.spawnGap) {
    const d2 = (2 * R + gap) ** 2;
    for (const e of capsules) {
      if (!e.body) continue;
      const dx = e.pos[0] - x, dy = e.pos[1] - y, dz = e.pos[2] - z;
      if (dx * dx + dy * dy + dz * dz < d2) return true;
    }
    return false;
  }
  /** Can a capsule centred at p sit in free globe space (glass, floor, hub, cover, lid)? */
  function freeGlobePoint(x, y, z, margin = 0.003) {
    const cx = x - GLOBE.center[0], cy = y - GLOBE.center[1], cz = z - GLOBE.center[2];
    if (Math.hypot(cx, cy, cz) > GLOBE.radiusInner - R - margin) return false;
    if (y < FLOOR_Y + R + margin || y > LID.baseY - R - margin) return false;
    const hy = y - WHEEL.hub.centerY;
    if (Math.hypot(x, hy, z) < WHEEL.hub.radius + R + margin + 0.012) return false; // hub + fins
    return true;
  }

  /** Pocket centres in world XZ for the current simulated wheel angle. */
  function pocketCentres(angle = wheelSim) {
    return pocketAnglesRad(angle).map((phi) => polarXZ(WHEEL.pocketCircle, phi));
  }
  /** For each pocket: id of the capsule sitting inside it (centre below the wheel top), or 0. */
  function pocketOccupancy(angle = wheelSim) {
    const pcs = pocketCentres(angle);
    return pcs.map(([px, pz]) => {
      for (const e of capsules) {
        if (!e.body) continue;
        if (e.pos[1] > FLOOR_Y || e.pos[1] < BASE_PLATE.bottom - R) continue;
        if (Math.hypot(e.pos[0] - px, e.pos[2] - pz) < WHEEL.pocketRadius) return e.id;
      }
      return 0;
    });
  }

  /**
   * Jittered close-packed lattice in the free globe space (lowest free sites first); next() hands the entry to put on
   * the next free site, or null to stop. photoreal r3: factored out of addCapsules so settle() can also place queued
   * capsules (see settle).
   */
  function placeOnLattice(next) {
    const s = 2 * R + T.spawnGap + 0.002;              // lattice pitch
    const layerH = s * Math.sqrt(2 / 3);
    const jit = 0.0009;
    let layer = 0;
    for (let y = FLOOR_Y + R + 0.004; y < LID.baseY - R; y += layerH, layer++) {
      const ox = (layer % 3) * s / 2, oz = (layer % 3) * s * Math.sqrt(3) / 6; // ABC stacking
      const sites = [];
      for (let row = -6; row <= 6; row++) {
        for (let col = -6; col <= 6; col++) {
          const x = col * s + (row & 1 ? s / 2 : 0) + ox - s;
          const z = row * s * Math.sqrt(3) / 2 + oz;
          if (!freeGlobePoint(x, y, z)) continue;
          sites.push([x + (rng() - 0.5) * jit, y + (rng() - 0.5) * jit, z + (rng() - 0.5) * jit]);
        }
      }
      // shuffle so a partial layer is not lopsided
      for (let i = sites.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [sites[i], sites[j]] = [sites[j], sites[i]]; }
      for (const [x, yy, z] of sites) {
        if (overlapsCapsule(x, yy, z)) continue;
        const e = next();
        if (!e) return;
        materialise(e, x, yy, z, 0, -0.05, 0);
      }
    }
  }

  /**
   * Spawn n capsules immediately inside the globe, on a jittered close-packed lattice in the free space
   * above the pile (lowest free sites first). With primePockets, empty pockets are filled first, as in a
   * machine that has been operated before (the cover makes the front pockets unfillable at rest).
   * Any capsules that do not fit are poured in later via the refill queue. Returns all ids.
   */
  function addCapsules(n, { primePockets = true } = {}) {
    const ids = [];
    if (primePockets) {
      const occ = pocketOccupancy();
      pocketCentres().forEach(([x, z], i) => {
        if (ids.length >= n || occ[i]) return;
        const e = newEntry('globe');
        materialise(e, x, BASE_PLATE.top + R + 0.0005, z);
        ids.push(e.id);
      });
    }
    placeOnLattice(() => {
      if (ids.length >= n) return null;
      const e = newEntry('globe');
      ids.push(e.id);
      return e;
    });
    if (ids.length < n) ids.push(...refill(n - ids.length));
    return ids;
  }

  /**
   * Pour n new capsules in through the top opening (under the lid), one every refillInterval seconds of
   * simulated time, so they fall onto the pile naturally. Returns the ids at once; until a capsule has
   * physically entered, its state is 'pending' and getTransform() returns false. 'capsule:spawned' {id}
   * is emitted on the bus when it appears.
   */
  function refill(n) {
    const ids = [];
    for (let i = 0; i < n; i++) { const e = newEntry('pending'); spawnQueue.push(e); ids.push(e.id); }
    return ids;
  }
  function tickSpawner() {
    if (!spawnQueue.length) return;
    spawnTimer -= h;
    if (spawnTimer > 0) return;
    const y = LID.baseY - R - 0.004;
    for (let attempt = 0; attempt < 8; attempt++) {
      const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.03;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      if (overlapsCapsule(x, y, z, 0.004)) continue;
      const e = spawnQueue.shift();
      materialise(e, x, y, z, (rng() - 0.5) * 0.15, -0.25, (rng() - 0.5) * 0.15);
      spawnTimer = T.refillInterval;
      return;
    }
    spawnTimer = T.refillInterval * 0.5; // globe full at the top: retry shortly
  }

  /**
   * Put one capsule straight into the (hidden) chute, below the base plate, so it drops into the tray.
   * Used by the embed as an invisible assist when a turn happened to bring an empty pocket to the exit,
   * so a predetermined on-chain outcome always gets a capsule. Returns the capsule id.
   */
  function spawnInChute() {
    const e = newEntry('globe');
    materialise(e, CHUTE.x, BASE_PLATE.bottom - R - 0.012, CHUTE.z, 0, -0.4, 0);
    e.state = 'chute';
    return e.id;
  }
  function removeCapsule(id) {
    const e = byId.get(id);
    if (!e || e.state === 'removed') return false;
    const qi = spawnQueue.indexOf(e);
    if (qi >= 0) spawnQueue.splice(qi, 1);
    if (e.body) {
      capsuleByCollider.delete(e.collider.handle);
      kindOf.delete(e.collider.handle);
      world.removeRigidBody(e.body);
    }
    e.body = null; e.collider = null; e.state = 'removed';
    return true;
  }

  // ── wheel / door control ───────────────────────────────────────────────────
  function setWheelAngle(rad) { if (Number.isFinite(rad)) wheelTarget = rad; }
  let doorOpenT = 0;
  function setDoorOpen(t) {
    doorOpenT = t;
    const closed = t <= 0.15;
    if (door.isEnabled() !== closed) {
      door.setEnabled(closed);
      for (const e of capsules) if (e.body && (e.state === 'tray' || e.state === 'out')) e.body.wakeUp();
    }
  }

  // ── simulation ─────────────────────────────────────────────────────────────
  let simTime = 0, acc = 0, alpha = 0;
  let silent = false;               // settle(): no bus events
  let stepsCount = 0, stepsWindowStart = 0, stepsPerSec = 0;
  let stepMsAvg = 0;
  let clampCount = 0;
  const impact = { best: null, sum: 0, count: 0, t: 0 };
  let tokens = T.collisionBurst;
  const tmpV = { x: 0, y: 0, z: 0 };

  function wakeGlobe() {
    for (const e of capsules) if (e.body && e.state === 'globe' && e.body.isSleeping()) e.body.wakeUp();
  }

  /**
   * Pocket-feeding agitation — only while the wheel turns, only around EMPTY pockets outside the cover zone.
   *
   * Why it is needed (measured, see report): the bottom layer of a full globe packs into two rings — capsules
   * leaning on the hub dome / fins (r ≈ 0.046–0.05) and capsules leaning on the glass bowl (r ≈ 0.0946, only
   * 0.6 mm outside the pocket edge). The pocket circle (0.065) lies between them, so a hub-side capsule and a
   * glass-side capsule form a radial strut (hub → capsule → capsule → glass) right over an empty pocket,
   * loaded by the pile above (≈ 0.5 N). Random shaking only compacts the pile further. A real machine frees
   * it by the knock of the ratchet and the shear of the pile; we emulate that with small forces:
   *  - the capsule closest to the pocket centre is pulled towards it and down,
   *  - the other strut members are pushed SIDEWAYS (tangentially, along the glass / around the hub) out of the
   *    strut line, slightly unloaded upwards.
   * The pocket that will reach the exit on the NEXT turn (sweeping ~180°→290°) gets the stronger "rescue"
   * setting. Forces only (≤ ~1 g on a 16 g capsule); nothing is ever moved directly.
   */
  const capsuleMass = (4 / 3) * Math.PI * R ** 3 * CAPSULE.density;
  function assist() {
    const occ = pocketOccupancy();
    const pcs = pocketCentres();
    const m = capsuleMass;
    for (let i = 0; i < pcs.length; i++) {
      if (occ[i]) continue;
      const [px, pz] = pcs[i];
      const phiP = Math.atan2(px, pz);
      if (Math.abs(phiP) < deg(T.assistMinPhiDeg)) continue; // at / near the cover
      const phiDeg = ((phiP * 180) / Math.PI + 360) % 360;
      const rescue = phiDeg >= T.rescueFromDeg && phiDeg <= 360 - T.assistMinPhiDeg;
      const pull = rescue ? T.rescueAccel : T.assistAccel, down = rescue ? T.rescueDown : T.assistDown;
      const side = rescue ? T.rescueSide : T.assistMakeRoom, up = rescue ? T.rescueUp : 0;
      let best = null, bestScore = Infinity;
      const near = [];
      for (const e of capsules) {
        if (!e.body || e.state !== 'globe') continue;
        const dy = e.pos[1] - FLOOR_Y;
        if (dy < -0.01 || dy > T.assistHeight) continue;          // pocketed ones (dy ≈ −0.03) are skipped
        const d = Math.hypot(e.pos[0] - px, e.pos[2] - pz);
        if (d > T.assistRadius) continue;
        near.push(e); e._d = d;
        const score = d + 0.5 * Math.max(0, dy - R);              // horizontally closest, prefer low ones
        if (score < bestScore) { bestScore = score; best = e; }
      }
      // Load relief: the column above the pocket becomes (partly) weightless for the moment, so the
      // bottom layer is no longer pinned by the pile (it does not visibly float: liftK ≤ 1).
      const liftK = rescue ? T.rescueLift : T.assistLift;
      if (liftK > 0) {
        for (const e of capsules) {
          if (!e.body || e.state !== 'globe' || e.assisted) continue;
          const dy = e.pos[1] - FLOOR_Y;
          if (dy <= T.assistHeight * 0.6 || dy > T.liftHeight) continue;
          if (Math.hypot(e.pos[0] - px, e.pos[2] - pz) > T.liftRadius) continue;
          tmpV.x = 0; tmpV.y = -PHYSICS.gravity * m * liftK; tmpV.z = 0;
          e.body.addForce(tmpV, true);
          e.assisted = 1;
        }
      }
      for (const e of near) {
        const d = e._d || 1e-6;
        // Slippery strut: friction holds the loaded arch; while being fed, its members slide freely.
        const fr = rescue ? T.rescueFriction : T.assistFriction;
        if (typeof fr === 'number') { if (!e.slippery) e.collider.setFriction(fr); e.slippery = 2; }
        if (e === best) {
          const dx = px - e.pos[0], dz = pz - e.pos[2];
          tmpV.x = (dx / d) * m * pull; tmpV.y = -m * down; tmpV.z = (dz / d) * m * pull;
        } else {
          // tangential direction (around the wheel axis) that increases the angular gap to the pocket
          const r = Math.hypot(e.pos[0], e.pos[2]) || 1e-6;
          let dphi = Math.atan2(e.pos[0], e.pos[2]) - phiP;
          dphi = Math.atan2(Math.sin(dphi), Math.cos(dphi));
          const s = dphi >= 0 ? 1 : -1;
          // d/dφ of (r sinφ, r cosφ) = (cosφ, −sinφ)
          tmpV.x = s * (e.pos[2] / r) * m * side; tmpV.y = m * up; tmpV.z = -s * (e.pos[0] / r) * m * side;
        }
        e.body.addForce(tmpV, true);
        e.assisted = 1;
      }
    }
  }
  const detentRad = deg(CRANK.detentDeg) * WHEEL.gearRatio;
  let lastDetent = 0;
  function shake() {
    for (const e of capsules) {
      if (!e.body || e.state !== 'globe') continue;
      const dy = e.pos[1] - FLOOR_Y;
      if (dy > T.shakeHeight) continue;
      const a = rng() * Math.PI * 2, s = T.shakeSpeed * (0.5 + rng());
      tmpV.x = Math.sin(a) * s * capsuleMass; tmpV.y = T.shakeUp * capsuleMass; tmpV.z = Math.cos(a) * s * capsuleMass;
      e.body.applyImpulse(tmpV, true);
    }
  }
  function clearAssistForces() {
    for (const e of capsules) {
      if (e.assisted && e.body) { e.body.resetForces(false); e.assisted = 0; }
      // restore friction one substep after a capsule left the feeding zone
      if (e.slippery && --e.slippery === 0 && e.collider) e.collider.setFriction(T.capsuleFriction ?? CAPSULE.friction);
    }
  }

  function substep(targetAngle) {
    const moving = Math.abs(targetAngle - wheelSim) > 1e-7;
    if (moving && !wheelMoving) wakeGlobe();
    wheelMoving = moving;
    wheelPrev = wheelSim;
    wheelSim = targetAngle;
    wheelBody.setNextKinematicRotation(quatY(wheelSim));

    tickSpawner();
    if (moving) lastMoveTime = simTime;
    if (T.assist && (moving || simTime - lastMoveTime < T.assistHold)) assist();
    const det = Math.floor(wheelSim / detentRad + 1e-6);
    if (det !== lastDetent) { if (T.shake && moving) shake(); lastDetent = det; }

    world.step(eventQueue);
    simTime += h;
    stepsCount++;
    clearAssistForces();
    if (emitEvents) eventQueue.drainContactForceEvents(onForceEvent);

    // Velocity bookkeeping: clamp runaway speeds (pinch protection) and keep the velocity for the
    // next step's impact estimate.
    for (const e of capsules) {
      const b = e.body;
      if (!b || b.isSleeping()) { e.vel[0] = e.vel[1] = e.vel[2] = 0; e.speed = 0; continue; }
      const v = b.linvel();
      let s = Math.hypot(v.x, v.y, v.z);
      if (s > T.maxLinSpeed) {
        const k = T.maxLinSpeed / s; v.x *= k; v.y *= k; v.z *= k; s = T.maxLinSpeed;
        b.setLinvel(v, false); clampCount++;
      }
      e.vel[0] = v.x; e.vel[1] = v.y; e.vel[2] = v.z; e.speed = s;
      const w = b.angvel(), ws = Math.hypot(w.x, w.y, w.z);
      if (ws > T.maxAngSpeed) { const k = T.maxAngSpeed / ws; w.x *= k; w.y *= k; w.z *= k; b.setAngvel(w, false); }
    }
  }

  // Contact-force event → candidate impact. Strength from the normal approach speed BEFORE the step
  // (resting pile contacts have ~0 approach speed, so they stay silent even under heavy load).
  const dirTmp = { x: 0, y: 0, z: 0 };
  function onForceEvent(ev) {
    const h1 = ev.collider1(), h2 = ev.collider2();
    const a = capsuleByCollider.get(h1), b = capsuleByCollider.get(h2);
    if (!a && !b) return;
    const dir = ev.maxForceDirection(dirTmp);
    const dl = Math.hypot(dir.x, dir.y, dir.z);
    if (dl < 1e-9) return;
    const ca = a || b, cb = a && b ? b : null;
    let vx = ca.vel[0], vy = ca.vel[1], vz = ca.vel[2];
    if (cb) { vx -= cb.vel[0]; vy -= cb.vel[1]; vz -= cb.vel[2]; }
    const vn = Math.abs(vx * dir.x + vy * dir.y + vz * dir.z) / dl;
    if (vn < T.minImpactSpeed) return;
    const strength = clamp((vn - T.minImpactSpeed) / (T.fullImpactSpeed - T.minImpactSpeed), 0.02, 1);
    const kind = cb ? KIND_CAPSULE : (kindOf.get(a ? h2 : h1) || KIND_METAL);
    if (!impact.best || strength > impact.best.strength) {
      if (impact.best) impact.sum += impact.best.strength;
      const p = ca.body.translation();
      impact.best = { kind, strength, position: [p.x, p.y, p.z] };
      if (!impact.count) impact.t = simTime;
    } else impact.sum += strength;
    impact.count++;
  }
  function flushImpacts(dt) {
    tokens = Math.min(T.collisionBurst, tokens + dt * T.collisionRate);
    if (!impact.best) return;
    const big = impact.best.strength > 0.55;
    if (tokens >= 1 || big) {
      tokens -= 1;
      const s = Math.min(1, impact.best.strength + 0.15 * impact.sum);
      if (emitEvents && !silent) bus.emit('capsule:collision', { kind: impact.best.kind, strength: s, position: impact.best.position, count: impact.count });
      impact.best = null; impact.sum = 0; impact.count = 0;
    } else if (simTime - impact.t > T.collisionMaxAge) {
      impact.best = null; impact.sum = 0; impact.count = 0; // too old to be in sync with the picture
    }
  }

  // State from position ------------------------------------------------------------------------------
  function classify(e) {
    const [x, y, z] = e.pos;
    if (y > BASE_PLATE.bottom) {
      const inside = y < FLOOR_Y + R
        ? Math.hypot(x, z) < FLOOR_RING.outer
        : Math.hypot(x - GLOBE.center[0], y - GLOBE.center[1], z - GLOBE.center[2]) < GLOBE.radiusInner + 0.004 && y < LID.baseY + 0.01;
      return inside ? 'globe' : 'out';
    }
    const inChuteColumn = Math.hypot(x - CHUTE.x, z - CHUTE.z) < CHUTE.radius + 0.006;
    if (y >= TRAY.ceilingY && inChuteColumn) return 'chute';
    if (Math.abs(x) < TRAY.halfWidth + 0.006 && z > TRAY.zBack - 0.006 && z < DOOR.z + 0.03
      && y < TRAY.ceilingY + 0.004 && y > trayFloorY(clamp(z, TRAY.zBack, TRAY.zFront)) - 0.01) return 'tray';
    return 'out';
  }

  function readBack() {
    for (const e of capsules) {
      if (!e.body) continue;
      const p = e.body.translation(), q = e.body.rotation();
      e.pos[0] = p.x; e.pos[1] = p.y; e.pos[2] = p.z;
      e.quat[0] = q.x; e.quat[1] = q.y; e.quat[2] = q.z; e.quat[3] = q.w;
    }
  }
  function snapshotPrev() {
    for (const e of capsules) { if (e.body) { e.prevPos.set(e.pos); e.prevQuat.set(e.quat); } }
  }
  function updateStates(dt) {
    for (const e of capsules) {
      if (!e.body) continue;
      const prev = e.state;
      const st = classify(e);
      e.state = st;
      if (st === 'chute' || (st === 'tray' && prev === 'globe')) {
        if (!e.dropped) { e.dropped = true; e.droppedAt = simTime; if (emitEvents && !silent) bus.emit('capsule:dropped', { id: e.id }); }
      }
      if (st === 'tray') {
        if (!e.landed) {
          e.slowTime = (e.body.isSleeping() || e.speed < T.landedSpeed) ? e.slowTime + dt : 0;
          if (e.slowTime >= T.landedHold) { e.landed = true; e.landedAt = simTime; if (emitEvents && !silent) bus.emit('capsule:landed', { id: e.id }); }
        }
      } else if (st === 'globe') { e.slowTime = 0; e.landed = false; e.dropped = false; }
    }
  }

  /** Advance by a frame delta using a fixed-step accumulator. Returns the number of substeps run. */
  function step(dt) {
    if (!(dt > 0)) return 0;
    acc += Math.min(dt, 0.25);
    let n = Math.floor(acc / h + 1e-9);
    if (n > PHYSICS.maxSubSteps) { n = PHYSICS.maxSubSteps; acc = n * h; } // slow-mo instead of a death spiral
    if (n > 0) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        // Spread the requested wheel change evenly over this frame's substeps, rate-limited per substep
        // (a big jump is caught up over the following frames instead of kicking capsules).
        const d = clamp((wheelTarget - wheelSim) / (n - i), -T.wheelMaxStepRad, T.wheelMaxStepRad);
        if (i === n - 1) snapshotPrev();
        substep(wheelSim + d);
        if (i < n - 1) readBack();
      }
      readBack();
      acc -= n * h;
      const ms = performance.now() - t0;
      stepMsAvg = stepMsAvg ? stepMsAvg * 0.95 + (ms / n) * 0.05 : ms / n;
      updateStates(n * h);
      flushImpacts(n * h);
    }
    alpha = clamp(acc / h, 0, 1);
    if (simTime - stepsWindowStart >= 1) { stepsPerSec = stepsCount / (simTime - stepsWindowStart); stepsCount = 0; stepsWindowStart = simTime; }
    return n;
  }

  /** Fast offscreen simulation (no bus events) — e.g. during loading. */
  function settle(seconds = PHYSICS.settleSeconds) {
    const wasSilent = silent;
    silent = true;
    const n = Math.round(seconds / h);
    // photoreal r3 (judges: "the pile floats as a dome in the middle, gaps along the glass"): the pile first settles
    // nearly frictionless (PHYSICS.settleFlow of the time at settleFlowFriction), so it flows out to the glass and
    // levels like a poured machine, then the real friction is restored for the rest (it locks in place).
    const flowN = Math.round(n * (PHYSICS.settleFlow ?? 0));
    const fr = T.capsuleFriction ?? CAPSULE.friction;
    const setFr = (f) => { for (const e of capsules) if (e.collider && e.state === 'globe' && !e.slippery) e.collider.setFriction(f); };
    if (flowN > 0) setFr(PHYSICS.settleFlowFriction ?? 0.03);
    // photoreal r3: capsules that did not fit the initial lattice (addCapsules → refill queue) used to pour in one by
    // one through the lid AFTER loading (≈ 0.07 s each, visible); while the pile compacts during the flow phase they
    // are now placed on the lattice in the freed space every 0.2 s, so the globe is full when the page shows it
    const placeEvery = Math.max(1, Math.round(0.2 / h));
    for (let i = 0; i < n; i++) {
      if (i < flowN && i % placeEvery === placeEvery - 1 && spawnQueue.length) {
        placeOnLattice(() => spawnQueue.shift() || null);
        setFr(PHYSICS.settleFlowFriction ?? 0.03);
      }
      if (i === flowN && flowN > 0) { setFr(fr); wakeGlobe(); }
      substep(wheelSim + clamp(wheelTarget - wheelSim, -T.wheelMaxStepRad, T.wheelMaxStepRad));
      readBack();
      if (i % 6 === 0) updateStates(6 * h);
    }
    updateStates(h);
    impact.best = null; impact.sum = 0; impact.count = 0;
    snapshotPrev();
    acc = 0; alpha = 0;
    for (const e of capsules) if (e.state === 'tray') e.landed = true; // nothing pending announcements
    silent = wasSilent;
    return stats();
  }

  // ── queries ────────────────────────────────────────────────────────────────
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  /** Interpolated transform (between the last two physics states) into THREE.Vector3 / Quaternion. */
  function getTransform(id, outPos, outQuat) {
    const e = byId.get(id);
    if (!e || !e.body) return false;
    const a = alpha;
    if (outPos) outPos.set(
      e.prevPos[0] + (e.pos[0] - e.prevPos[0]) * a,
      e.prevPos[1] + (e.pos[1] - e.prevPos[1]) * a,
      e.prevPos[2] + (e.pos[2] - e.prevPos[2]) * a);
    if (outQuat) {
      qa.set(e.prevQuat[0], e.prevQuat[1], e.prevQuat[2], e.prevQuat[3]);
      qb.set(e.quat[0], e.quat[1], e.quat[2], e.quat[3]);
      outQuat.slerpQuaternions(qa, qb, a);
    }
    return true;
  }
  const capsulesInTray = () => capsules.filter((e) => e.body && e.state === 'tray').map((e) => e.id);
  function stats() {
    const s = { inGlobe: 0, inChute: 0, inTray: 0, out: 0, pending: 0, removed: 0, sleeping: 0, stepsPerSec: Math.round(stepsPerSec), stepMs: +stepMsAvg.toFixed(3), simTime: +simTime.toFixed(3), clamps: clampCount };
    for (const e of capsules) {
      if (e.state === 'globe') s.inGlobe++; else if (e.state === 'chute') s.inChute++;
      else if (e.state === 'tray') s.inTray++; else if (e.state === 'out') s.out++;
      else if (e.state === 'pending') s.pending++; else if (e.state === 'removed') s.removed++;
      if (e.body && e.body.isSleeping()) s.sleeping++;
    }
    return s;
  }

  /**
   * Integrity check (tests / debug): capsules inside solid parts, below the plate outside the chute,
   * outside the glass, or overlapping each other badly.
   */
  function diagnose() {
    const issues = [];
    const ca = Math.cos(-wheelSim), sa = Math.sin(-wheelSim);
    const rest = pocketCentres(0);
    for (const e of capsules) {
      if (!e.body) continue;
      const [x, y, z] = e.pos;
      const rxz = Math.hypot(x, z);
      if (e.state === 'out') issues.push({ id: e.id, kind: 'out', pos: [x, y, z] });
      // centre inside the wheel's solid band and not in a pocket → tunnelled into the wheel
      if (y > WHEEL.bottom && y < WHEEL.top && rxz < WHEEL.radius) {
        // rotate into wheel-local frame (undo wheelSim about +Y)
        const lx = x * ca + z * sa, lz = -x * sa + z * ca;
        const inPocket = rest.some(([px, pz]) => Math.hypot(lx - px, lz - pz) < WHEEL.pocketRadius - R + 0.004);
        if (!inPocket) issues.push({ id: e.id, kind: 'in-wheel', pos: [x, y, z] });
      }
      if (y < BASE_PLATE.top - R + 0.002 && y > TRAY.ceilingY && Math.hypot(x - CHUTE.x, z - CHUTE.z) > CHUTE.radius - R + 0.003) {
        issues.push({ id: e.id, kind: 'off-chute', pos: [x, y, z] });
      }
      if (y > FLOOR_Y + R && Math.hypot(x - GLOBE.center[0], y - GLOBE.center[1], z - GLOBE.center[2]) > GLOBE.radiusInner - R + 0.003) {
        issues.push({ id: e.id, kind: 'in-glass', pos: [x, y, z] });
      }
    }
    return issues;
  }

  function dispose() {
    eventQueue.free();
    world.free();
    capsules.length = 0; byId.clear();
  }

  return {
    RAPIER, world,
    capsules,
    addCapsules, settle, setWheelAngle, setDoorOpen, step, getTransform, capsulesInTray, removeCapsule, refill, stats, spawnInChute,
    // extras
    getCapsule: (id) => byId.get(id) || null,
    wheelAngle: () => wheelPrev + (wheelSim - wheelPrev) * alpha,  // interpolated physics wheel angle
    get alpha() { return alpha; },
    get simTime() { return simTime; },
    get doorOpen() { return doorOpenT; },
    pocketOccupancy, diagnose,
    debugRender: () => world.debugRender(),
    dispose,
  };
}
