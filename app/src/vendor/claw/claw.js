// Gantry + claw rig: visuals (rails, bridge, trolley, cable, head, 3 prongs) AND the
// kinematic Rapier colliders that follow the animated, swaying rig every physics step.
//
// Frames:
//   head frame  - origin at the hinge centre (plane through the prong pivots), +Y up the cable.
//   prong frame - origin at a prong pivot, +X radially outward, +Y up, +Z tangent;
//                 the prong opens by rotating about +Z (positive = outward).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CLAW, PLAY, BALLS, PHYS, CHUTE, GAME } from './config.js';
import { COLLISION } from './physics.js';

const DEG = Math.PI / 180;
const TUBE_R = 0.0042; // prong finger radius
const TIP_R = 0.0062; // rubber tip radius
const COLL_R = TUBE_R + 0.0012; // collider radius around the finger centre line
const CRADLE_CLEAR = 0.0015;
const ACCEL = CLAW.moveSpeed / 0.22; // gantry acceleration (m/s^2): ~0.22 s ramps
const VERT_ACCEL = 1.8; // winch ramps
const FLOOR_CLEAR = 0.004; // prong tips never go lower than floor + this
const SETTLE_SPEED = 0.1; // slack-cable sink while the prongs close
// Descent tuning (exported so dev tools can experiment):
//  jamDepth  - a prong pressed this deep into a ball that will not get out of the way -> the claw rests on the pile
//  deflect   - m/s of sideways shove given to a ball a descending prong presses on (the claw's weight pushes it aside)
//  palmScale - palm probe radius / headRadius (balls touching it count as "under the claw")
//  guard     - keep the head / fingers out of the acrylic chute guard walls
//  comply    - while closing, a finger pressing deeper than this into a ball that sits below it lifts the
//              claw (slack cable) instead of driving the kinematic finger through the ball
//  complyRise- max lift per physics step from that (and from the guard avoidance), m
export const CLAW_TUNE = {
  jamDepth: 0.025, settleJam: 0.025, deflect: 0.5, deflectFrom: 0.003, palmScale: 0.62, guard: true,
  comply: 0.005, complyGrab: 0.01, complyRise: 0.0025,
};

// ------------------------------------------------------------------ prong shape
// Designed in the CLOSED pose (closedAngleDeg) in the axis plane (u = radial distance
// from the claw axis, y = height relative to the hinge plane): from the pivot the finger
// bows outward around a ball of radiusMax sitting at holdOffsetY, then hooks inward
// under it. Chord pivot->tip = prongLength.
function designProng() {
  const R = BALLS.radiusMax + TUBE_R + CRADLE_CLEAR;
  const cy = CLAW.holdOffsetY;
  const pu = CLAW.hingeRadius;
  const arc = (phi) => ({ u: R * Math.sin(phi), y: cy - R * Math.cos(phi) });
  let phiTip = 30 * DEG;
  for (let phi = 150 * DEG; phi > 2 * DEG; phi -= 0.05 * DEG) {
    const p = arc(phi);
    if (Math.hypot(p.u - pu, p.y) >= CLAW.prongLength) { phiTip = phi; break; }
  }
  const pts = [{ u: pu, y: 0 }, { u: pu + 0.004, y: -0.009 }];
  const phiStart = 128 * DEG;
  const n = 7;
  for (let i = 0; i <= n; i++) pts.push(arc(phiStart + (phiTip - phiStart) * (i / n)));
  // closed pose -> rest pose (angle 0): rotate about the pivot by -closedAngle
  const a = -CLAW.closedAngleDeg * DEG;
  const ca = Math.cos(a), sa = Math.sin(a);
  return pts.map((p) => {
    const x = p.u - pu, y = p.y;
    return new THREE.Vector3(x * ca - y * sa, x * sa + y * ca, 0);
  });
}

const REST_PTS = designProng();
const PRONG_CURVE = new THREE.CatmullRomCurve3(REST_PTS, false, 'centripetal');
const CURVE_SAMPLES = PRONG_CURVE.getSpacedPoints(24); // for geometry queries
const TIP_REST = CURVE_SAMPLES[CURVE_SAMPLES.length - 1].clone();
const TIP_DIR_REST = PRONG_CURVE.getTangentAt(1).normalize();

/** Rotate a rest-frame point about the pivot (+Z) by theta (rad), into out {x,y}. */
function rotZ(p, theta, out) {
  const c = Math.cos(theta), s = Math.sin(theta);
  out.x = p.x * c - p.y * s;
  out.y = p.x * s + p.y * c;
  return out;
}

// Tables over the prong angle: radial reach (for the glass-wall clamp) and lowest point.
const TABLE_MIN = -12, TABLE_MAX = 50, TABLE_STEP = 0.25;
const reachTable = [], lowTable = [];
{
  const o = { x: 0, y: 0 };
  for (let d = TABLE_MIN; d <= TABLE_MAX + 1e-6; d += TABLE_STEP) {
    let reach = 0, low = 0;
    for (const p of CURVE_SAMPLES) {
      rotZ(p, d * DEG, o);
      reach = Math.max(reach, CLAW.hingeRadius + o.x + TUBE_R);
      low = Math.min(low, o.y - TUBE_R);
    }
    rotZ(TIP_REST, d * DEG, o);
    reach = Math.max(reach, CLAW.hingeRadius + o.x + TIP_R);
    low = Math.min(low, o.y - TIP_R);
    reachTable.push(reach);
    lowTable.push(low);
  }
}
function tableAt(table, deg) {
  const f = (THREE.MathUtils.clamp(deg, TABLE_MIN, TABLE_MAX) - TABLE_MIN) / TABLE_STEP;
  const i = Math.floor(f), j = Math.min(i + 1, table.length - 1);
  return table[i] + (table[j] - table[i]) * (f - i);
}
/** Largest angle whose radial reach stays within `reach`. */
function angleForReach(reach) {
  for (let i = reachTable.length - 1; i >= 0; i--) if (reachTable[i] <= reach) return TABLE_MIN + i * TABLE_STEP;
  return TABLE_MIN;
}

/**
 * Where a ball of radius r rests in the claw at prong angle `deg`: its centre's y relative
 * to the hinge plane (lowest non-penetrating position under the palm), and whether the
 * prongs actually support it (otherwise it would fall through).
 */
export function cradleRest(r, deg) {
  const o = { x: 0, y: 0 };
  const pts = CURVE_SAMPLES.map((p) => {
    rotZ(p, deg * DEG, o);
    return { u: CLAW.hingeRadius + o.x, y: o.y, rr: r + TUBE_R };
  });
  rotZ(TIP_REST, deg * DEG, o);
  pts.push({ u: CLAW.hingeRadius + o.x, y: o.y, rr: r + TIP_R });
  const hits = (yc) => pts.some((p) => p.u * p.u + (p.y - yc) * (p.y - yc) < p.rr * p.rr);
  const top = -(r + 0.003);
  if (hits(top)) return { yc: top, supported: true };
  let last = top;
  for (let yc = top; yc > -0.3; yc -= 0.0005) {
    if (hits(yc)) return { yc: last, supported: true };
    last = yc;
  }
  const tipY = Math.min(...pts.map((p) => p.y));
  return { yc: tipY + r * 0.35, supported: false };
}

const cradleCache = new Map();
/** cradleRest() memoised on (radius, angle rounded to 0.25 deg) for per-step use. */
function cradleRestCached(r, deg) {
  const key = `${r.toFixed(4)}|${Math.round(deg * 4)}`;
  let v = cradleCache.get(key);
  if (!v) {
    v = cradleRest(r, Math.round(deg * 4) / 4);
    if (cradleCache.size > 4000) cradleCache.clear();
    cradleCache.set(key, v);
  }
  return v;
}

/** Smallest prong angle at which a ball of radius r is no longer supported (falls through). */
export function releaseAngle(r) {
  for (let d = CLAW.closedAngleDeg; d <= CLAW.openAngleDeg; d += 0.5) if (!cradleRestCached(r, d).supported) return d;
  return CLAW.openAngleDeg;
}

/** Weakest prong angle (<= weakAngleDeg) that still just supports a ball of radius r. */
export function weakHoldAngle(r) {
  for (let d = CLAW.weakAngleDeg; d >= CLAW.closedAngleDeg; d -= 0.25) {
    // require the tips to reach ~4 mm under the ball's silhouette so it visibly rests on them
    const tipU = CLAW.hingeRadius + rotZ(TIP_REST, d * DEG, { x: 0, y: 0 }).x;
    if (tipU <= r + TIP_R - 0.004 && cradleRest(r, d).supported) return d;
  }
  return CLAW.closedAngleDeg;
}

// ------------------------------------------------------------------ materials
function makeMaterials() {
  const M = {
    chrome: new THREE.MeshPhysicalMaterial({ name: 'claw-chrome', color: 0xcdd0d4, metalness: 1, roughness: 0.1 }),
    satin: new THREE.MeshPhysicalMaterial({ name: 'claw-satin', color: 0xd6d9de, metalness: 1, roughness: 0.3 }),
    plastic: new THREE.MeshPhysicalMaterial({
      name: 'claw-plastic', color: 0x0c0c0e, metalness: 0, roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.22,
    }),
    darkMetal: new THREE.MeshStandardMaterial({ name: 'claw-dark-metal', color: 0x2a2c31, metalness: 0.75, roughness: 0.42 }),
    rubber: new THREE.MeshStandardMaterial({ name: 'claw-rubber', color: 0x161616, metalness: 0, roughness: 0.88 }),
    cable: new THREE.MeshStandardMaterial({ name: 'claw-cable', color: 0x1b1b1d, metalness: 0.55, roughness: 0.5 }),
    brass: new THREE.MeshStandardMaterial({ name: 'claw-motor-can', color: 0x8a8f99, metalness: 1, roughness: 0.28 }),
    // brushed steel guide rods: streaky highlight along the rod instead of a mirror flare
    rail: new THREE.MeshPhysicalMaterial({
      name: 'claw-rail', color: 0xb9bcc2, metalness: 1, roughness: 0.32, anisotropy: 0.6, anisotropyRotation: Math.PI / 2, envMapIntensity: 0.5,
    }),
    powder: new THREE.MeshPhysicalMaterial({ name: 'claw-powder-coat', color: 0x141418, metalness: 0.2, roughness: 0.45 }),
  };
  // the guide rods lie right under the overhead key: a mirror-like line glint along their whole
  // length would bloom into white bars; keep a soft sheen instead
  M.rail.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      '#include <lights_fragment_end>\n\treflectedLight.directSpecular *= 0.25;',
    );
  };
  M.rail.customProgramCacheKey = () => 'claw-rail-ds';
  return M;
}

function mesh(geo, mat, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// ------------------------------------------------------------------ rig visuals
function buildVisuals(M) {
  const group = new THREE.Group();
  group.name = 'claw-rig';
  const gy = CLAW.gantryY;
  const railX = PLAY.maxX - 0.014;

  // static frame: two side rails along Z + front/back cross members, hung from the roof
  const railGeoZ = new THREE.BoxGeometry(0.024, 0.026, PLAY.maxZ - PLAY.minZ);
  const railGeoX = new THREE.BoxGeometry(2 * railX + 0.024, 0.018, 0.02);
  for (const s of [-1, 1]) {
    const rail = mesh(railGeoZ, M.satin);
    rail.position.set(s * railX, gy + 0.018, 0);
    group.add(rail);
    // slot/groove line on the inner face of the extrusion
    const groove = mesh(new THREE.BoxGeometry(0.002, 0.008, PLAY.maxZ - PLAY.minZ), M.darkMetal, { cast: false });
    groove.position.set(s * (railX - 0.0125), gy + 0.018, 0);
    group.add(groove);
  }
  for (const z of [PLAY.minZ + 0.012, PLAY.maxZ - 0.012]) {
    const cross = mesh(railGeoX, M.satin);
    cross.position.set(0, gy + 0.026, z);
    group.add(cross);
  }
  // hanger brackets to the roof
  const hangGeo = new THREE.BoxGeometry(0.03, PLAY.ceilingY - (gy + 0.03), 0.03);
  for (const sx of [-1, 1]) for (const z of [PLAY.minZ + 0.03, PLAY.maxZ - 0.03]) {
    const h = mesh(hangGeo, M.darkMetal);
    h.position.set(sx * railX, (PLAY.ceilingY + gy + 0.03) / 2, z);
    group.add(h);
  }

  // bridge (moves along Z): two chrome rods + end carriages riding the rails
  const bridge = new THREE.Group();
  bridge.name = 'claw-bridge';
  group.add(bridge);
  const rodGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 2 * railX - 0.03, 20);
  rodGeo.rotateZ(Math.PI / 2);
  for (const dz of [-0.022, 0.022]) {
    const rod = mesh(rodGeo, M.rail);
    rod.position.set(0, gy - 0.002, dz);
    bridge.add(rod);
  }
  const carGeo = new THREE.BoxGeometry(0.05, 0.04, 0.078);
  for (const s of [-1, 1]) {
    const car = mesh(carGeo, M.plastic);
    car.position.set(s * (railX - 0.01), gy + 0.004, 0);
    bridge.add(car);
    // wheels/bearings on the rail
    for (const dz of [-0.026, 0.026]) {
      const wheel = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 16).rotateZ(Math.PI / 2), M.darkMetal);
      wheel.position.set(s * (railX - 0.031), gy + 0.018, dz);
      bridge.add(wheel);
    }
  }
  // Z drive motor on the right carriage
  const motorGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.042, 24).rotateX(Math.PI / 2);
  const zMotor = mesh(motorGeo, M.brass);
  zMotor.position.set(railX - 0.045, gy + 0.012, -0.02);
  bridge.add(zMotor);
  const zCap = mesh(new THREE.CylinderGeometry(0.0145, 0.0145, 0.008, 24).rotateX(Math.PI / 2), M.plastic);
  zCap.position.set(railX - 0.045, gy + 0.012, -0.044);
  bridge.add(zCap);

  // trolley (moves along X on the bridge)
  const trolley = new THREE.Group();
  trolley.name = 'claw-trolley';
  bridge.add(trolley);
  const tb = CLAW.trolleyBottomY;
  const body = mesh(new RoundedBoxGeometry(0.084, gy + 0.008 - tb, 0.074, 2, 0.004), M.powder);
  body.position.set(0, (gy + 0.008 + tb) / 2, 0);
  trolley.add(body);
  const lid = mesh(new RoundedBoxGeometry(0.088, 0.006, 0.078, 2, 0.0025), M.plastic);
  lid.position.set(0, gy + 0.011, 0);
  trolley.add(lid);
  // bolt heads on the front face, a cable-guide pulley under the winch, a seam line
  const boltHead = new THREE.CylinderGeometry(0.0032, 0.0032, 0.003, 6).rotateX(Math.PI / 2);
  for (const sx of [-1, 1]) for (const by of [tb + 0.008, gy - 0.004]) {
    const bh = mesh(boltHead, M.satin, { cast: false });
    bh.position.set(sx * 0.032, by, 0.0375);
    trolley.add(bh);
  }
  const seam = mesh(new THREE.BoxGeometry(0.0855, 0.0012, 0.0755), M.darkMetal, { cast: false });
  seam.position.set(0, (gy + tb) / 2, 0);
  trolley.add(seam);
  const pulley = mesh(new THREE.TorusGeometry(0.009, 0.0028, 10, 24), M.satin);
  pulley.position.set(0, tb + 0.006, 0.0395);
  trolley.add(pulley);
  const axle = mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.006, 10).rotateX(Math.PI / 2), M.chrome, { cast: false });
  axle.position.set(0, tb + 0.006, 0.0395);
  trolley.add(axle);
  for (const dz of [-0.022, 0.022]) {
    for (const sx of [-1, 1]) {
      const bush = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.014, 20).rotateZ(Math.PI / 2), M.chrome);
      bush.position.set(sx * 0.046, gy - 0.002, dz);
      trolley.add(bush);
    }
  }
  const xMotor = mesh(motorGeo, M.brass);
  xMotor.position.set(0.018, gy + 0.028, 0);
  trolley.add(xMotor);
  const winch = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 24).rotateZ(Math.PI / 2), M.brass);
  winch.position.set(-0.022, gy + 0.026, 0);
  trolley.add(winch);
  // cable spool flanges + wound cable on the winch drum
  for (const dx of [-0.024, 0.024]) {
    const fl = mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.003, 24).rotateZ(Math.PI / 2), M.darkMetal);
    fl.position.set(-0.022 + dx, gy + 0.026, 0);
    trolley.add(fl);
  }
  const wound = mesh(new THREE.CylinderGeometry(0.0135, 0.0135, 0.044, 24).rotateZ(Math.PI / 2), M.cable);
  wound.position.set(-0.022, gy + 0.026, 0);
  trolley.add(wound);
  const grommet = mesh(new THREE.CylinderGeometry(0.006, 0.011, 0.01, 20), M.rubber);
  grommet.position.set(0, tb - 0.004, 0);
  trolley.add(grommet);

  // cable: unit-length cylinder hanging down from its origin, scaled to the cable length
  const cableGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 8, 1, true).translate(0, -0.5, 0);
  const cable = mesh(cableGeo, M.cable, { receive: false });
  cable.name = 'claw-cable';
  group.add(cable);

  // head
  const head = new THREE.Group();
  head.name = 'claw-head';
  group.add(head);
  const H = CLAW.headHeight, HR = CLAW.headRadius;
  // hub + flange at the bottom (black), main can (black gloss) with chrome bands, chrome dome
  const hub = mesh(new THREE.LatheGeometry([
    new THREE.Vector2(0.0, -0.006), new THREE.Vector2(0.018, -0.006), new THREE.Vector2(0.024, -0.002),
    new THREE.Vector2(0.026, 0.006), new THREE.Vector2(0.026, 0.011), new THREE.Vector2(0.0, 0.011),
  ], 40), M.plastic);
  head.add(hub);
  const flange = mesh(new THREE.LatheGeometry([
    new THREE.Vector2(0.024, 0.009), new THREE.Vector2(HR - 0.002, 0.009), new THREE.Vector2(HR + 0.0015, 0.0115),
    new THREE.Vector2(HR + 0.0015, 0.0145), new THREE.Vector2(HR - 0.002, 0.016), new THREE.Vector2(0.024, 0.016),
  ], 56), M.chrome);
  head.add(flange);
  const can = mesh(new THREE.CylinderGeometry(HR, HR, 0.04, 56, 1, true), M.plastic);
  can.position.y = 0.036;
  head.add(can);
  const band = mesh(new THREE.TorusGeometry(HR + 0.0004, 0.0022, 10, 64).rotateX(Math.PI / 2), M.chrome);
  band.position.y = 0.036;
  head.add(band);
  const dome = mesh(new THREE.LatheGeometry([
    new THREE.Vector2(HR - 0.002, 0.054), new THREE.Vector2(HR + 0.0015, 0.0565), new THREE.Vector2(HR + 0.0015, 0.0595),
    new THREE.Vector2(HR - 0.004, 0.063), new THREE.Vector2(0.03, 0.0705), new THREE.Vector2(0.018, 0.0765),
    new THREE.Vector2(0.011, H), new THREE.Vector2(0.0, H + 0.0005),
  ], 56), M.chrome);
  head.add(dome);
  // ring of bolts on the sloped dome shoulder
  const boltGeo = new THREE.CylinderGeometry(0.0034, 0.0034, 0.003, 6);
  {
    const r0 = HR - 0.004, y0 = 0.063, r1 = 0.03, y1 = 0.0705;
    const br = 0.036, t = (r0 - br) / (r0 - r1), by = y0 + (y1 - y0) * t;
    const slope = Math.atan2(y1 - y0, r0 - r1);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const bolt = mesh(boltGeo, M.satin, { cast: false });
      bolt.position.copy(out).multiplyScalar(br).setY(by + 0.001);
      const n = out.clone().multiplyScalar(Math.sin(slope)).add(new THREE.Vector3(0, Math.cos(slope), 0)).normalize();
      bolt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      head.add(bolt);
    }
  }
  // cable clamp / eye on top
  const clamp = mesh(new THREE.CylinderGeometry(0.0055, 0.007, 0.012, 20), M.satin);
  clamp.position.y = H + 0.006;
  head.add(clamp);
  const eye = mesh(new THREE.TorusGeometry(0.0045, 0.0014, 8, 20), M.chrome);
  eye.position.y = H + 0.015;
  head.add(eye);

  // prongs
  const prongDirs = [];
  const prongPivots = [];
  const prongArms = [];
  const tubeGeo = new THREE.TubeGeometry(PRONG_CURVE, 56, TUBE_R, 12, false);
  tubeGeo.scale(1, 1, 1.45); // flat-ish stamped finger, wider than thick
  const padCurve = new THREE.CatmullRomCurve3(PRONG_CURVE.getSpacedPoints(40).slice(26), false, 'centripetal');
  const padGeo = new THREE.TubeGeometry(padCurve, 20, TUBE_R + 0.0011, 12, false);
  padGeo.scale(1, 1, 1.45);
  const tipGeo = new THREE.SphereGeometry(TIP_R, 20, 14);
  tipGeo.scale(1, 1, 1.15);
  const knuckleGeo = new THREE.CylinderGeometry(0.0046, 0.0046, 0.0125, 18).rotateX(Math.PI / 2);
  const pinGeo = new THREE.CylinderGeometry(0.0019, 0.0019, 0.019, 10).rotateX(Math.PI / 2);
  const lugGeo = new THREE.BoxGeometry(0.014, 0.016, 0.0035);
  for (let k = 0; k < CLAW.prongCount; k++) {
    const beta = (k / CLAW.prongCount) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.sin(beta), 0, -Math.cos(beta));
    prongDirs.push(dir);
    const pivot = new THREE.Group();
    pivot.position.copy(dir).multiplyScalar(CLAW.hingeRadius);
    pivot.rotation.y = Math.PI / 2 - beta; // local +X -> dir
    head.add(pivot);
    prongPivots.push(pivot);
    // bracket lugs either side of the knuckle
    for (const s of [-1, 1]) {
      const lug = mesh(lugGeo, M.plastic);
      lug.position.set(-0.004, 0.004, s * 0.0085);
      pivot.add(lug);
    }
    const pin = mesh(pinGeo, M.chrome, { cast: false });
    pivot.add(pin);
    const arm = new THREE.Group();
    pivot.add(arm);
    prongArms.push(arm);
    arm.add(mesh(knuckleGeo, M.chrome));
    arm.add(mesh(tubeGeo, M.chrome));
    arm.add(mesh(padGeo, M.rubber));
    const tip = mesh(tipGeo, M.rubber);
    tip.position.copy(TIP_REST);
    tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), TIP_DIR_REST);
    arm.add(tip);
  }

  return { group, bridge, trolley, cable, head, prongDirs, prongPivots, prongArms };
}

// ------------------------------------------------------------------ factory
/**
 * createClaw({ scene, physics, rng }) -> ClawAPI
 * physics: object returned by createPhysics (world, RAPIER, balls, hold/release...).
 * rng: seeded rng for the small random sway kicks (keeps ?seed runs reproducible).
 */
export function createClaw({ scene, physics, rng = Math.random }) {
  const { RAPIER, world } = physics;
  const rnd = () => rng() - 0.5;
  const M = makeMaterials();
  const V = buildVisuals(M);
  if (scene) scene.add(V.group);

  // ---------------- state
  const s = {
    x: CLAW.homeX, z: CLAW.homeZ, vx: 0, vz: 0, ax: 0, az: 0,
    hingeY: CLAW.hingeTopY, vy: 0,
    vert: 'idle', // idle | down | up
    stopReason: null,
    swayX: 0, swayZ: 0, swayVX: 0, swayVZ: 0, // pendulum angles (rad): + moves the head toward +x / +z
    twist: 0, twistV: 0,
    bounce: 0, bounceV: 0,
    angle: CLAW.closedAngleDeg + 10, // prong angle (deg, + = open)
    angleFrom: 0, angleTo: CLAW.closedAngleDeg + 10, angleT: 1, angleDur: 0, angleEase: 'inout',
    angleCap: 90,
    contact: false,
    lowY: Infinity,
    // per-finger elastic flex (deg, + = outward) on top of the common linkage angle: a ball
    // forcing its way past two fingers bends them out a little, and they spring back
    flex: new Array(CLAW.prongCount).fill(0),
    flexV: new Array(CLAW.prongCount).fill(0),
    flexHold: new Array(CLAW.prongCount).fill(0),
  };
  const drive = { mode: 'idle', jx: 0, jz: 0, tx: 0, tz: 0 };
  const listeners = { top: [], stop: [], rolledOut: [] };
  const emit = (n, ...a) => listeners[n].forEach((f) => f(...a));

  // pose (world) for the current and previous physics step
  const pose = {
    hinge: new THREE.Vector3(), quat: new THREE.Quaternion(), swayQ: new THREE.Quaternion(), cableLen: 0,
    pivot: new THREE.Vector3(),
  };
  const prev = { x: s.x, z: s.z, hinge: new THREE.Vector3(), quat: new THREE.Quaternion(), swayQ: new THREE.Quaternion(), cableLen: 0, angle: s.angle };
  const cur = { x: s.x, z: s.z, hinge: new THREE.Vector3(), quat: new THREE.Quaternion(), swayQ: new THREE.Quaternion(), cableLen: 0, angle: s.angle };
  const vel = new THREE.Vector3();

  // ---------------- kinematic colliders
  const kin = (desc) => world.createRigidBody(desc);
  const headBody = kin(RAPIER.RigidBodyDesc.kinematicPositionBased());
  const colliderHandles = new Set();
  const addColl = (desc, body) => {
    const c = world.createCollider(desc.setCollisionGroups(COLLISION.CLAW).setFriction(0.35).setRestitution(0.1), body);
    colliderHandles.add(c.handle);
    return c;
  };
  addColl(RAPIER.ColliderDesc.cylinder(CLAW.headHeight / 2, CLAW.headRadius).setTranslation(0, CLAW.headHeight / 2, 0), headBody);
  addColl(RAPIER.ColliderDesc.cylinder(0.008, 0.026).setTranslation(0, 0.002, 0), headBody);
  const prongBodies = [];
  {
    // capsules along the finger centre line (rest pose, prong frame)
    const keyPts = PRONG_CURVE.getSpacedPoints(6);
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    for (let k = 0; k < CLAW.prongCount; k++) {
      const body = kin(RAPIER.RigidBodyDesc.kinematicPositionBased());
      for (let i = 0; i < keyPts.length - 1; i++) {
        const a = keyPts[i], b = keyPts[i + 1];
        const d = b.clone().sub(a);
        const len = d.length();
        q.setFromUnitVectors(up, d.normalize());
        const mid = a.clone().add(b).multiplyScalar(0.5);
        addColl(RAPIER.ColliderDesc.capsule(len / 2, COLL_R).setTranslation(mid.x, mid.y, mid.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }), body);
      }
      addColl(RAPIER.ColliderDesc.ball(TIP_R).setTranslation(TIP_REST.x, TIP_REST.y, TIP_REST.z), body);
      prongBodies.push(body);
    }
  }

  // static per-prong rotations in the head frame
  const prongYawQ = V.prongDirs.map((d, k) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 - (k / CLAW.prongCount) * Math.PI * 2));
  const Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
  const tq1 = new THREE.Quaternion(), tq2 = new THREE.Quaternion(), tq3 = new THREE.Quaternion();
  const tv1 = new THREE.Vector3(), tv2 = new THREE.Vector3();

  function computePose() {
    const cableLen = Math.max(0.0, CLAW.trolleyBottomY - (s.hingeY + CLAW.headHeight)) + s.bounce;
    pose.pivot.set(s.x, CLAW.trolleyBottomY, s.z);
    tq1.setFromAxisAngle(Z, s.swayX);
    tq2.setFromAxisAngle(X, -s.swayZ);
    pose.swayQ.multiplyQuaternions(tq1, tq2);
    tq3.setFromAxisAngle(Y, s.twist);
    pose.quat.multiplyQuaternions(pose.swayQ, tq3);
    tv1.set(0, -(cableLen + CLAW.headHeight), 0).applyQuaternion(pose.swayQ);
    pose.hinge.copy(pose.pivot).add(tv1);
    pose.cableLen = cableLen;
  }

  /** World transform of prong k at angle `deg` (into outPos/outQuat). */
  function prongWorld(k, deg, outPos, outQuat) {
    outPos.copy(V.prongDirs[k]).multiplyScalar(CLAW.hingeRadius).applyQuaternion(pose.quat).add(pose.hinge);
    tq1.setFromAxisAngle(Z, (deg + s.flex[k]) * DEG);
    outQuat.copy(pose.quat).multiply(prongYawQ[k]).multiply(tq1);
  }

  const pPos = new THREE.Vector3(), pQuat = new THREE.Quaternion();
  function pushKinematics(teleport = false) {
    const t = { x: pose.hinge.x, y: pose.hinge.y, z: pose.hinge.z };
    const r = { x: pose.quat.x, y: pose.quat.y, z: pose.quat.z, w: pose.quat.w };
    if (teleport) { headBody.setTranslation(t, true); headBody.setRotation(r, true); }
    headBody.setNextKinematicTranslation(t);
    headBody.setNextKinematicRotation(r);
    for (let k = 0; k < prongBodies.length; k++) {
      prongWorld(k, s.angle, pPos, pQuat);
      const pt = { x: pPos.x, y: pPos.y, z: pPos.z };
      const pr = { x: pQuat.x, y: pQuat.y, z: pQuat.z, w: pQuat.w };
      if (teleport) { prongBodies[k].setTranslation(pt, true); prongBodies[k].setRotation(pr, true); }
      prongBodies[k].setNextKinematicTranslation(pt);
      prongBodies[k].setNextKinematicRotation(pr);
    }
  }

  /** Prong angle limit so the open fingers never poke through the glass. */
  function wallCap() {
    let cap = 90;
    for (let k = 0; k < V.prongDirs.length; k++) {
      tv2.copy(V.prongDirs[k]).applyQuaternion(pose.quat);
      const dx = tv2.x, dz = tv2.z;
      const h = Math.hypot(dx, dz) || 1;
      const ux = dx / h, uz = dz / h;
      let t = Infinity;
      if (ux > 1e-4) t = Math.min(t, (PLAY.maxX - pose.hinge.x) / ux);
      if (ux < -1e-4) t = Math.min(t, (PLAY.minX - pose.hinge.x) / ux);
      if (uz > 1e-4) t = Math.min(t, (PLAY.maxZ - pose.hinge.z) / uz);
      if (uz < -1e-4) t = Math.min(t, (PLAY.minZ - pose.hinge.z) / uz);
      cap = Math.min(cap, angleForReach(t - 0.004));
    }
    return cap;
  }

  // ---------------- held ball
  // { ball, yc, t, dur, off0: Vector3, qRel: Quaternion, target, follow, letGo, p: Vector3, v: Vector3 }
  let held = null;

  /**
   * attachBall(ball, { yc, dur, perch })
   * perch (optional) = { dir: head-frame unit vector (horizontal) toward a gap between two fingers,
   *   off: how far (m) the ball sits off the axis toward that gap, rock0/rockMax/rockGrow: rocking
   *   amplitude (m) } - a ball seated badly on two finger tips, visibly wobbling.
   */
  function attachBall(ball, { yc, dur = CLAW.closeTime, perch = null }) {
    physics.hold(ball);
    const off0 = ball.curP.clone().sub(pose.hinge).applyQuaternion(pose.quat.clone().invert());
    const qRel = pose.quat.clone().invert().multiply(ball.curQ);
    const target = new THREE.Vector3(0, yc, 0);
    if (perch) {
      perch.dir = perch.dir.clone().setY(0).normalize();
      perch.kick = perch.kick ?? 0;
      perch.phase = rng() * Math.PI * 2;
      target.addScaledVector(perch.dir, perch.off);
    }
    held = {
      ball, yc, t: 0, dur, off0, qRel, target, follow: false, letGo: null, perch, roll: null,
      p: ball.curP.clone(), v: new THREE.Vector3(), local: off0.clone(),
    };
  }

  /** Finger sample points (head frame) at linkage angle `deg`, with the radius a ball centre must keep. */
  function fingerPoints(r, deg, withFlex = false) {
    const o = { x: 0, y: 0 };
    const pts = [];
    for (let k = 0; k < V.prongDirs.length; k++) {
      const d = V.prongDirs[k];
      const a = (deg + (withFlex ? s.flex[k] : 0)) * DEG;
      const add = (p, rr) => { rotZ(p, a, o); const u = CLAW.hingeRadius + o.x; pts.push({ x: d.x * u, y: o.y, z: d.z * u, rr }); };
      for (const p of CURVE_SAMPLES) add(p, r + TUBE_R);
      add(TIP_REST, r + TIP_R);
    }
    return pts;
  }

  /**
   * Rest height (head frame y) of a ball of radius r sitting `off` metres off the axis toward
   * head-frame direction `dir`, with the fingers at `deg`: lowered until it touches a finger.
   * null when nothing supports it there (it would fall through).
   */
  function perchRest(r, deg, dir, off) {
    const pts = fingerPoints(r, deg);
    const cx = dir.x * off, cz = dir.z * off;
    const hits = (yc) => pts.some((p) => {
      const dx = p.x - cx, dy = p.y - yc, dz = p.z - cz;
      return dx * dx + dy * dy + dz * dz < p.rr * p.rr;
    });
    // come down from under the palm: first get clear of the finger roots (an off-centre ball
    // starts out overlapping them), then keep lowering until it settles onto the fingers
    let yc = -(r + 0.003);
    while (yc > -0.3 && hits(yc)) yc -= 0.0005;
    let last = yc;
    for (; yc > -0.3; yc -= 0.0005) {
      if (hits(yc)) return last;
      last = yc;
    }
    return null;
  }

  /** Head-frame unit directions toward the gaps between neighbouring fingers. */
  function gapDirs() {
    const n = V.prongDirs.length;
    return V.prongDirs.map((d, k) => d.clone().add(V.prongDirs[(k + 1) % n]).setY(0).normalize());
  }

  /**
   * The badly seated ball tips over the line through the two finger tips flanking its gap and
   * rolls out of the claw (the fingers stay closed; the two it squeezes past bend out a little).
   * Physically: an inverted pendulum about the tip line, kicked over its balance point.
   */
  function rollOut({ wait = 0 } = {}) {
    if (!held || held.roll) return false;
    // let it go with the rock: start the roll as the wobble swings toward the gap (so the fall
    // continues the visible motion), but no later than `wait` seconds from now
    if (wait > 0 && held.perch && !held.pendingRoll) { held.pendingRoll = { t: 0, wait }; return true; }
    held.pendingRoll = null;
    const dir = held.perch?.dir ?? gapDirs()[0];
    const ks = V.prongDirs.map((d, k) => [k, d.dot(dir)]).sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => e[0]);
    const o = { x: 0, y: 0 };
    const tips = ks.map((k) => {
      rotZ(TIP_REST, (s.angle + s.flex[k]) * DEG, o);
      const u = CLAW.hingeRadius + o.x;
      return new THREE.Vector3(V.prongDirs[k].x * u, o.y, V.prongDirs[k].z * u);
    });
    const P0 = tips[0].clone().add(tips[1]).multiplyScalar(0.5);
    const axis = tips[1].clone().sub(tips[0]).setY(0).normalize();
    const out = new THREE.Vector3().crossVectors(axis, Y).normalize();
    if (out.dot(dir) < 0) out.negate();
    const rel = held.local.clone().sub(P0);
    const lat = rel.dot(axis);
    const u = rel.dot(out), v = rel.y;
    const rho = Math.max(0.02, Math.hypot(u, v));
    const phi = Math.atan2(v, u);
    // just enough of a kick to get it over the balance point (above the tip line), then gravity
    const need = 2 * (g / rho) * Math.max(0, 1 - Math.sin(phi));
    const omega = -Math.sqrt(need * 1.15 + 3);
    held.roll = {
      P0, out, axis, lat, rho, phi, phi0: phi, omega, t: 0, ks,
      rollAxis: new THREE.Vector3().crossVectors(out, Y).normalize(), q0: held.qRel.clone(),
    };
    for (const k of ks) s.flexHold[k] = 7;
    return true;
  }
  const rollQ = new THREE.Quaternion();
  /** Advance the roll-out; returns the ball centre (head frame) into `out`, true when it is clear. */
  function rollStep(dt, outV) {
    const R = held.roll;
    R.t += dt;
    R.omega += -(g / R.rho) * Math.cos(R.phi) * dt;
    R.phi += R.omega * dt;
    outV.copy(R.P0).addScaledVector(R.out, R.rho * Math.cos(R.phi)).addScaledVector(Y, R.rho * Math.sin(R.phi)).addScaledVector(R.axis, R.lat);
    rollQ.setFromAxisAngle(R.rollAxis, R.phi - R.phi0);
    held.qRel.copy(rollQ).multiply(R.q0);
    return R.phi < 0.25 || R.t > 1.2;
  }

  /** Push a held ball centre out of the floor, glass and acrylic guard (kinematic bodies ignore them). */
  function clampHeld(p, r) {
    const m = r + 0.0015;
    p.x = THREE.MathUtils.clamp(p.x, PLAY.minX + m, PLAY.maxX - m);
    p.z = THREE.MathUtils.clamp(p.z, PLAY.minZ + m, PLAY.maxZ - m);
    const overHole = p.x > CHUTE.minX && p.x < CHUTE.maxX && p.z > CHUTE.minZ && p.z < CHUTE.maxZ;
    if (!overHole && p.y < PLAY.floorY + m) p.y = PLAY.floorY + m;
    if (p.y - m > GUARD_TOP) return;
    for (const [x0, x1, z0, z1] of GUARD_BOXES) {
      const cx = THREE.MathUtils.clamp(p.x, x0, x1), cz = THREE.MathUtils.clamp(p.z, z0, z1);
      const cy = THREE.MathUtils.clamp(p.y, PLAY.floorY, GUARD_TOP);
      const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
      const d = Math.hypot(dx, dy, dz);
      if (d >= m) continue;
      if (d > 1e-5) { const k = (m - d) / d; p.x += dx * k; p.y += dy * k; p.z += dz * k; continue; }
      // centre inside the box: leave along the cheapest axis
      const opts = [[x0 - m - p.x, 0, 0], [x1 + m - p.x, 0, 0], [0, 0, z0 - m - p.z], [0, 0, z1 + m - p.z], [0, GUARD_TOP + m - p.y, 0]];
      opts.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
      p.x += opts[0][0]; p.y += opts[0][1]; p.z += opts[0][2];
    }
  }

  const hp = new THREE.Vector3(), hq = new THREE.Quaternion(), ht = new THREE.Vector3();
  function updateHeld(dt) {
    if (!held) return;
    held.t += dt;
    if (held.follow) {
      // the ball rests on the fingers: as they open it slides down them, and drops once they no
      // longer support it (never straight through closed fingers)
      const cr = cradleRestCached(held.ball.radius, s.angle);
      if (held.letGo && (!cr.supported || held.t - held.letGo.t0 > 1.2)) { detachBall(held.letGo.nudge, held.letGo.velScale, held.letGo.push); return; }
      held.target.y = Math.min(held.target.y, cr.yc); // slides down only
    }
    let clear = false;
    if (held.roll) {
      clear = rollStep(dt, hp);
    } else {
      ht.copy(held.target);
      const P = held.perch;
      if (P) {
        // rocking on the two tips it sits on: a smooth lift barely moves it; the gantry jerking
        // into motion (acceleration) and the swinging carry (distance travelled) work it loose,
        // jolts (the top stop) add to it
        const sp = Math.hypot(s.vx, s.vz);
        P.travel = (P.travel ?? 0) + sp * dt;
        P.kick = P.kick * Math.exp(-2.2 * dt) + (P.accelGain ?? 0) * Math.hypot(s.ax, s.az) * dt;
        const amp = Math.min(P.rockMax ?? 0, (P.rock0 ?? 0) + (P.rockGrow ?? 0) * held.t + (P.moveGrow ?? 0) * P.travel) + P.kick;
        const w = 2 * Math.PI * 2.3;
        const ph = w * held.t + P.phase;
        ht.addScaledVector(P.dir, amp * Math.sin(ph));
        if (held.pendingRoll) {
          const R = held.pendingRoll;
          R.t += dt;
          // swinging outward, near the outer end of the rock (or out of patience)
          if ((Math.sin(ph) > 0.55 && Math.cos(ph) > 0) || R.t >= R.wait) R.go = true;
        }
        ht.x += -P.dir.z * amp * 0.45 * Math.sin(w * 0.73 * held.t + 1.3 * P.phase);
        ht.z += P.dir.x * amp * 0.45 * Math.sin(w * 0.73 * held.t + 1.3 * P.phase);
      }
      const u = Math.min(1, held.t / Math.max(1e-3, held.dur));
      const e = u * u * (3 - 2 * u);
      hp.lerpVectors(held.off0, ht, e);
    }
    held.local.copy(hp);
    if (held.pendingRoll?.go) rollOut();
    hp.applyQuaternion(pose.quat).add(pose.hinge);
    clampHeld(hp, held.ball.radius);
    held.v.copy(hp).sub(held.p).divideScalar(Math.max(1e-4, dt));
    held.p.copy(hp);
    hq.multiplyQuaternions(pose.quat, held.qRel);
    physics.setHeldPose(held.ball, { x: hp.x, y: hp.y, z: hp.z }, { x: hq.x, y: hq.y, z: hq.z, w: hq.w });
    if (clear) {
      // off the tips: free fall from here, the two bent fingers twang back, the claw sways
      const b = detachBall(0.01, 1);
      s.swayVX += rnd() * 0.25; s.swayVZ += rnd() * 0.25; s.twistV += rnd() * 0.3;
      emit('rolledOut', b);
    }
  }
  /**
   * Let go of the held ball at once. It keeps its own (kinematic) velocity, the horizontal
   * part scaled by `velScale`, plus a random nudge.
   */
  function detachBall(nudge = 0.05, velScale = 1, push = null) {
    if (!held) return null;
    const b = held.ball;
    const v = held.t > 0 ? held.v : vel;
    held = null;
    s.flexHold.fill(0);
    physics.release(b, { x: v.x * velScale + (push?.x ?? 0), y: Math.min(v.y, 0.5), z: v.z * velScale + (push?.z ?? 0) }, nudge);
    return b;
  }
  /** Let go once the opening fingers stop supporting the ball (it slides down them first). */
  function letGo({ nudge = 0.05, velScale = 1, push = null } = {}) {
    if (!held) return;
    held.follow = true;
    held.letGo = { nudge, velScale, push, t0: held.t };
  }

  // ---------------- per-step update
  const g = -PHYS.gravity;
  function step(dt) {
    // gantry velocity command
    let cvx = 0, cvz = 0;
    if (drive.mode === 'manual') {
      cvx = drive.jx * CLAW.moveSpeed;
      cvz = drive.jz * CLAW.moveSpeed;
    } else if (drive.mode === 'target') {
      const dx = drive.tx - s.x, dz = drive.tz - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.0006 && Math.hypot(s.vx, s.vz) < 0.02) {
        s.x = drive.tx; s.z = drive.tz; s.vx = 0; s.vz = 0;
      } else if (dist > 1e-6) {
        const sp = Math.min(CLAW.moveSpeed, Math.sqrt(2 * ACCEL * 0.85 * dist));
        cvx = (dx / dist) * sp;
        cvz = (dz / dist) * sp;
      }
    }
    // soft travel limits: always able to stop before the end
    const lim = (v, p, lo, hi) => {
      if (v > 0) return Math.min(v, Math.sqrt(2 * ACCEL * Math.max(0, hi - p)));
      if (v < 0) return Math.max(v, -Math.sqrt(2 * ACCEL * Math.max(0, p - lo)));
      return v;
    };
    cvx = lim(cvx, s.x, CLAW.minX, CLAW.maxX);
    cvz = lim(cvz, s.z, CLAW.minZ, CLAW.maxZ);
    let dvx = cvx - s.vx, dvz = cvz - s.vz;
    const dvl = Math.hypot(dvx, dvz), maxDv = ACCEL * dt;
    if (dvl > maxDv) { dvx *= maxDv / dvl; dvz *= maxDv / dvl; }
    s.vx += dvx; s.vz += dvz;
    s.ax = dvx / dt; s.az = dvz / dt;
    s.x += s.vx * dt; s.z += s.vz * dt;
    if (s.x < CLAW.minX) { s.x = CLAW.minX; s.vx = Math.max(0, s.vx); }
    if (s.x > CLAW.maxX) { s.x = CLAW.maxX; s.vx = Math.min(0, s.vx); }
    if (s.z < CLAW.minZ) { s.z = CLAW.minZ; s.vz = Math.max(0, s.vz); }
    if (s.z > CLAW.maxZ) { s.z = CLAW.maxZ; s.vz = Math.min(0, s.vz); }

    // winch
    if (s.vert === 'down') {
      s.vy = Math.max(s.vy - VERT_ACCEL * dt, -CLAW.dropSpeed);
      s.hingeY += s.vy * dt;
      if (s.hingeY <= CLAW.hingeBottomY) { s.hingeY = CLAW.hingeBottomY; stopDescent('bottom'); }
    } else if (s.vert === 'up') {
      s.vy = Math.min(s.vy + VERT_ACCEL * dt, CLAW.liftSpeed);
      s.hingeY += s.vy * dt;
      if (s.hingeY >= CLAW.hingeTopY) {
        s.hingeY = CLAW.hingeTopY;
        s.vy = 0;
        s.vert = 'idle';
        // the head slams into the trolley stop: bounce, sway and twist kick
        s.bounceV -= 0.2;
        s.swayVX += rnd() * 0.5;
        s.swayVZ += rnd() * 0.5 + 0.1;
        s.twistV += rnd() * 0.5;
        if (held?.perch) held.perch.kick += 0.0035; // the badly seated ball rocks hard in the jolt
        emit('top');
      }
    } else if (s.vert === 'settle') {
      s.vy = Math.max(s.vy - VERT_ACCEL * dt, -SETTLE_SPEED);
      s.hingeY += s.vy * dt;
      if (s.hingeY <= CLAW.hingeBottomY) { s.hingeY = CLAW.hingeBottomY; s.vert = 'idle'; s.vy = 0; }
    } else s.vy = 0;

    // prong animation
    const angle0 = s.angle, angleT0 = s.angleT;
    if (s.angleT < 1) {
      s.angleT = Math.min(1, s.angleT + dt / Math.max(1e-3, s.angleDur));
      const u = s.angleT;
      const e = s.angleEase === 'snap' ? 1 - Math.pow(1 - u, 3) : 0.5 - 0.5 * Math.cos(Math.PI * u);
      s.angle = s.angleFrom + (s.angleTo - s.angleFrom) * e;
    } else s.angle = s.angleTo;
    // finger flex springs (stiff, lightly damped: a short twang when released)
    for (let k = 0; k < s.flex.length; k++) {
      const kF = 700, cF = 2 * 0.28 * Math.sqrt(kF);
      s.flexV[k] += (-kF * (s.flex[k] - s.flexHold[k]) - cF * s.flexV[k]) * dt;
      s.flex[k] = THREE.MathUtils.clamp(s.flex[k] + s.flexV[k] * dt, -4, 14);
    }
    computePose();
    s.angleCap = wallCap();
    if (s.angle > s.angleCap) s.angle = s.angleCap;

    // never let the prong tips dig into the floor (closing at the bottom lifts the claw a bit)
    const minHinge = PLAY.floorY + FLOOR_CLEAR - tableAt(lowTable, s.angle);
    if (s.hingeY < minHinge) {
      s.hingeY = minHinge;
      if (s.vert === 'down') stopDescent('floor');
      else if (s.vert === 'settle') { s.vert = 'idle'; s.vy = 0; }
    }
    const resting = s.vert === 'idle' || s.vert === 'settle';
    // compliant fingers: closing onto balls that cannot get out of the way (pressed against the
    // floor / pile below) lifts the claw on its slack cable a little instead of pushing the
    // kinematic finger through them; if that is not enough the fingers wait for a step
    if (resting && s.angle < angle0 - 1e-6 && CLAW_TUNE.comply > 0) {
      computePose();
      // the ball being grabbed may be squeezed a little more than its neighbours
      const excess = () => {
        const out = prongJam(false, GAME.captureRadius);
        return Math.max(out - CLAW_TUNE.comply, jamInside - CLAW_TUNE.complyGrab);
      };
      const ex = excess();
      if (ex > 0) {
        s.hingeY += Math.min(CLAW_TUNE.complyRise, ex + 0.0005);
        computePose();
        if (excess() > CLAW_TUNE.comply * 1.5) { s.angle = angle0; s.angleT = angleT0; }
      }
    }
    // same for the acrylic chute guard: closing over its top edge lifts the claw smoothly (rate
    // limited, no jumps) and holds the fingers back until they clear the edge
    if (resting && s.hingeY < GUARD_TOP + 0.2) {
      computePose();
      if (guardHit()) {
        const yMax = s.hingeY + CLAW_TUNE.complyRise;
        while (s.hingeY < yMax - 1e-6 && guardHit()) { s.hingeY = Math.min(yMax, s.hingeY + 0.0005); computePose(); }
        if (guardHit() && s.angle < angle0) { s.angle = angle0; s.angleT = angleT0; computePose(); }
      }
    }

    // pendulum sway: driven by the trolley acceleration; stiffer when pulled up into the stop
    const cableLen = Math.max(0, CLAW.trolleyBottomY - (s.hingeY + CLAW.headHeight));
    const Lp = Math.max(0.085, cableLen + 0.065);
    const kTop = cableLen < 0.06 ? 2.6 : cableLen < 0.14 ? 2.6 - 1.6 * ((cableLen - 0.06) / 0.08) : 1;
    const w0 = Math.sqrt((g / Lp) * kTop);
    const zeta = s.contact ? 0.75 : held ? 0.13 : 0.1;
    s.swayVX += (-w0 * w0 * s.swayX - s.ax / Lp - 2 * zeta * w0 * s.swayVX) * dt;
    s.swayVZ += (-w0 * w0 * s.swayZ - s.az / Lp - 2 * zeta * w0 * s.swayVZ) * dt;
    s.swayX = THREE.MathUtils.clamp(s.swayX + s.swayVX * dt, -0.22, 0.22);
    s.swayZ = THREE.MathUtils.clamp(s.swayZ + s.swayVZ * dt, -0.22, 0.22);
    // twist on the cable
    const kT = 8, cT = 0.7;
    s.twistV += (-kT * s.twist - cT * s.twistV) * dt;
    s.twist += s.twistV * dt;
    // bounce along the cable after the top stop
    const kB = 900, cB = 2 * 0.22 * 30;
    s.bounceV += (-kB * s.bounce - cB * s.bounceV) * dt;
    s.bounce += s.bounceV * dt;

    computePose();
    if (s.vert !== 'up') s.lowY = Math.min(s.lowY, pose.hinge.y); // deepest point of this grab
    // velocity of the hinge (for releasing a ball with the claw's motion)
    prev.x = cur.x; prev.z = cur.z; prev.hinge.copy(cur.hinge); prev.quat.copy(cur.quat);
    prev.swayQ.copy(cur.swayQ); prev.cableLen = cur.cableLen; prev.angle = cur.angle;
    vel.copy(pose.hinge).sub(cur.hinge).divideScalar(dt);
    cur.x = s.x; cur.z = s.z; cur.hinge.copy(pose.hinge); cur.quat.copy(pose.quat);
    cur.swayQ.copy(pose.swayQ); cur.cableLen = pose.cableLen; cur.angle = s.angle;

    pushKinematics(false);
    updateHeld(dt);
    if (s.vert !== 'idle' || s.angleT < 1 || held || Math.hypot(s.vx, s.vz) > 0.001) {
      physics.wakeNear(pose.hinge.x, pose.hinge.z, 0.26);
    }
  }

  function stopDescent(reason) {
    if (s.vert !== 'down') return;
    s.vert = 'idle';
    s.vy = 0;
    s.stopReason = reason;
    s.contact = reason !== 'bottom';
    s.swayVX *= 0.3;
    s.swayVZ *= 0.3;
    emit('stop', reason);
  }

  // ---------------- contact checks after the physics step (descent)
  let palmShape = new RAPIER.Cylinder(0.004, CLAW.headRadius * CLAW_TUNE.palmScale);
  let palmScale = CLAW_TUNE.palmScale;
  const tipShape = new RAPIER.Ball(TIP_R + 0.001);
  const ID = { x: 0, y: 0, z: 0, w: 1 };
  const samplePts = CURVE_SAMPLES.filter((_, i) => i % 3 === 0 || i === CURVE_SAMPLES.length - 1);

  function palmTouches() {
    if (palmScale !== CLAW_TUNE.palmScale) { palmScale = CLAW_TUNE.palmScale; palmShape = new RAPIER.Cylinder(0.004, CLAW.headRadius * palmScale); }
    tv1.set(0, -0.006, 0).applyQuaternion(pose.quat).add(pose.hinge);
    let hit = false;
    world.intersectionsWithShape({ x: tv1.x, y: tv1.y, z: tv1.z }, { x: pose.quat.x, y: pose.quat.y, z: pose.quat.z, w: pose.quat.w },
      palmShape, () => { hit = true; return false; }, undefined, COLLISION.QUERY_BALLS);
    return hit;
  }

  function tipWorld(k, out) {
    prongWorld(k, s.angle, pPos, pQuat);
    return out.copy(TIP_REST).applyQuaternion(pQuat).add(pPos);
  }

  function tipBlockedByStatic() {
    for (let k = 0; k < prongBodies.length; k++) {
      tipWorld(k, tv1);
      tv1.y -= 0.003; // look slightly ahead of the motion
      if (world.intersectionWithShape({ x: tv1.x, y: tv1.y, z: tv1.z }, ID, tipShape, undefined, COLLISION.QUERY_STATIC)) return true;
    }
    return false;
  }

  /**
   * Deepest penetration of any prong sample point into a free ball that sits below it
   * (pressed down, cannot get out of the way). With `deflect`, such balls get a sideways
   * shove away from the claw axis, like the claw's weight pushing them aside.
   */
  const jammed = new Map();
  let jamInside = 0;
  function prongJam(deflect = false, skipInside = 0) {
    let worst = 0;
    jamInside = 0;
    jammed.clear();
    for (let k = 0; k < prongBodies.length; k++) {
      prongWorld(k, s.angle, pPos, pQuat);
      for (const p of samplePts) {
        tv1.copy(p).applyQuaternion(pQuat).add(pPos);
        for (const b of physics.balls) {
          if (b.mode !== 'free') continue;
          // balls right under the axis are what the fingers close around (the grab itself): they
          // get a larger allowance (reported as the second value)
          const inside = skipInside > 0 && Math.hypot(b.curP.x - pose.hinge.x, b.curP.z - pose.hinge.z) < skipInside;
          const dx = b.curP.x - tv1.x, dy = b.curP.y - tv1.y, dz = b.curP.z - tv1.z;
          const rr = b.radius + COLL_R;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < rr * rr && dy < 0) {
            const pen = rr - Math.sqrt(d2);
            if (inside) { jamInside = Math.max(jamInside, pen); continue; }
            worst = Math.max(worst, pen);
            if (pen > (jammed.get(b) ?? 0)) jammed.set(b, pen);
          }
        }
      }
    }
    if (deflect && CLAW_TUNE.deflect > 0) {
      for (const [b, pen] of jammed) {
        if (pen < CLAW_TUNE.deflectFrom) continue;
        let ox = b.curP.x - pose.hinge.x, oz = b.curP.z - pose.hinge.z;
        const l = Math.hypot(ox, oz);
        if (l < 1e-4) continue;
        ox /= l; oz /= l;
        const v = b.body.linvel();
        const along = v.x * ox + v.z * oz;
        const want = CLAW_TUNE.deflect * Math.min(1, pen / 0.01);
        if (along < want) b.body.setLinvel({ x: v.x + ox * (want - along), y: Math.max(v.y, 0.05), z: v.z + oz * (want - along) }, true);
      }
    }
    return worst;
  }

  // Acrylic chute guard walls (same boxes as the physics colliders). Only the tips are probed
  // against static geometry above, so a claw lowered right over a guard wall could otherwise sink
  // its head / finger bodies into the acrylic.
  const GUARD_TOP = PLAY.floorY + CHUTE.guardHeight;
  const GUARD_BOXES = [
    [CHUTE.maxX - 0.01, CHUTE.maxX + 0.01, CHUTE.minZ - 0.01, PLAY.maxZ],
    [PLAY.minX, CHUTE.maxX + 0.01, CHUTE.minZ - 0.01, CHUTE.minZ + 0.01],
  ];
  const guardDist = (p) => {
    let best = Infinity;
    for (const [x0, x1, z0, z1] of GUARD_BOXES) {
      const dx = Math.max(x0 - p.x, 0, p.x - x1), dz = Math.max(z0 - p.z, 0, p.z - z1), dy = Math.max(PLAY.floorY - p.y, 0, p.y - GUARD_TOP);
      best = Math.min(best, Math.hypot(dx, dy, dz));
    }
    return best;
  };
  function guardHit() {
    if (!CLAW_TUNE.guard) return false;
    // cheap reject: claw axis far from the chute corner
    if (pose.hinge.x - CHUTE.maxX > 0.2 || CHUTE.minZ - pose.hinge.z > 0.2) return false;
    if (pose.hinge.y - 0.16 > GUARD_TOP) return false;
    for (let k = 0; k < prongBodies.length; k++) {
      prongWorld(k, s.angle, pPos, pQuat);
      for (const p of samplePts) {
        tv1.copy(p).applyQuaternion(pQuat).add(pPos);
        tv1.y -= 0.003;
        if (guardDist(tv1) < COLL_R) return true;
      }
    }
    // head bottom rim
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      tv1.set(Math.cos(a) * CLAW.headRadius, -0.003, Math.sin(a) * CLAW.headRadius).applyQuaternion(pose.quat).add(pose.hinge);
      if (guardDist(tv1) < 0.002) return true;
    }
    return false;
  }

  function postStep() {
    if (s.vert === 'settle') {
      if (palmTouches() || tipBlockedByStatic() || guardHit() || prongJam(true) > CLAW_TUNE.settleJam) { s.vert = 'idle'; s.vy = 0; }
      return;
    }
    if (s.vert !== 'down' || s.vy > -0.02) return;
    if (palmTouches()) return stopDescent('ball');
    if (tipBlockedByStatic() || guardHit()) return stopDescent('blocked');
    if (prongJam(true) > CLAW_TUNE.jamDepth) return stopDescent('jam');
  }

  // ---------------- visuals
  const vq = new THREE.Quaternion(), vp = new THREE.Vector3();
  function syncVisual(alpha = 1) {
    const x = prev.x + (cur.x - prev.x) * alpha;
    const z = prev.z + (cur.z - prev.z) * alpha;
    V.bridge.position.z = z;
    V.trolley.position.x = x;
    vp.lerpVectors(prev.hinge, cur.hinge, alpha);
    vq.slerpQuaternions(prev.quat, cur.quat, alpha);
    V.head.position.copy(vp);
    V.head.quaternion.copy(vq);
    V.cable.position.set(x, CLAW.trolleyBottomY, z);
    V.cable.quaternion.slerpQuaternions(prev.swayQ, cur.swayQ, alpha);
    V.cable.scale.y = Math.max(0.001, prev.cableLen + (cur.cableLen - prev.cableLen) * alpha);
    const ang = (prev.angle + (cur.angle - prev.angle) * alpha) * DEG;
    V.prongArms.forEach((arm, k) => { arm.rotation.z = ang + s.flex[k] * DEG; });
  }

  // initial placement
  computePose();
  cur.hinge.copy(pose.hinge); cur.quat.copy(pose.quat); cur.swayQ.copy(pose.swayQ); cur.cableLen = pose.cableLen;
  prev.hinge.copy(pose.hinge); prev.quat.copy(pose.quat); prev.swayQ.copy(pose.swayQ); prev.cableLen = pose.cableLen;
  pushKinematics(true);
  syncVisual(1);

  const api = {
    group: V.group,
    colliderHandles,
    materials: M,
    get x() { return s.x; },
    get z() { return s.z; },
    get hingeY() { return s.hingeY; },
    get angle() { return s.angle; },
    get vert() { return s.vert; },
    get stopReason() { return s.stopReason; },
    get heldBall() { return held ? held.ball : null; },
    get velocity() { return vel; },
    get speed() { return Math.hypot(s.vx, s.vz); },
    get verticalSpeed() { return s.vy; },
    hinge: () => pose.hinge,
    headQuat: () => pose.quat,
    /** Manual joystick drive, -1..1 per axis (z = +1 toward the player). */
    setDrive(jx, jz) { drive.mode = 'manual'; drive.jx = jx; drive.jz = jz; },
    driveTo(x, z) {
      drive.mode = 'target';
      drive.tx = THREE.MathUtils.clamp(x, CLAW.minX, CLAW.maxX);
      drive.tz = THREE.MathUtils.clamp(z, CLAW.minZ, CLAW.maxZ);
    },
    stopDrive() { drive.mode = 'idle'; drive.jx = 0; drive.jz = 0; },
    get driveMode() { return drive.mode; },
    atTarget(eps = 0.0015) {
      return drive.mode === 'target' && Math.hypot(drive.tx - s.x, drive.tz - s.z) < eps && Math.hypot(s.vx, s.vz) < 0.01;
    },
    distToTarget() { return Math.hypot(drive.tx - s.x, drive.tz - s.z); },
    /** Animate the prongs to `deg` over `dur` seconds ('snap' = solenoid-like fast start). */
    setProngs(deg, dur, ease = 'inout') {
      s.angleFrom = s.angle;
      s.angleTo = deg;
      s.angleT = dur > 0 ? 0 : 1;
      s.angleDur = dur;
      s.angleEase = ease;
      if (dur <= 0) s.angle = deg;
    },
    prongsDone() { return s.angleT >= 1; },
    /** Lowest hinge height since the last descend() (the fingers reached around balls down there). */
    get lowHingeY() { return s.lowY; },
    descend() { s.lowY = Infinity; s.vert = 'down'; s.stopReason = null; s.contact = false; s.swayVX += rnd() * 0.06; s.swayVZ += rnd() * 0.06; },
    /** Slack cable: sink slowly while closing until the palm/prongs rest on something. */
    settle() { if (s.vert === 'idle') { s.vert = 'settle'; s.vy = 0; } },
    lift() { s.vert = 'up'; s.contact = false; },
    /** Stop vertical motion where it is. */
    haltVertical() { s.vert = 'idle'; s.vy = 0; },
    attachBall,
    detachBall,
    letGo,
    perchRest,
    gapDirs,
    /** Start the held ball rolling out between two fingers (see rollOut). */
    rollOut,
    get rolling() { return !!held?.roll; },
    /** Debug: gap (m) between the held ball surface and each finger (negative = overlap). */
    heldGaps() {
      if (!held) return null;
      const r = held.ball.radius, n = V.prongDirs.length, per = CURVE_SAMPLES.length + 1;
      const pts = fingerPoints(r, s.angle, true);
      const out = [];
      for (let k = 0; k < n; k++) {
        let m = Infinity;
        for (let i = k * per; i < (k + 1) * per; i++) {
          const p = pts[i];
          m = Math.min(m, Math.hypot(p.x - held.local.x, p.y - held.local.y, p.z - held.local.z) - p.rr);
        }
        out.push(m);
      }
      return out;
    },
    get perched() { return !!held?.perch; },
    /** Kick finger k outward (deg/s of flex velocity): a ball shoved past it bends it. */
    bumpProng(k, degPerSec) { s.flexV[k] += degPerSec; },
    get letting() { return !!held?.letGo; },
    cradleRest,
    releaseAngle,
    weakHoldAngle,
    /** Kick the pendulum (e.g. when a ball slips out). */
    kick(amount = 0.2) { s.swayVX += rnd() * amount; s.swayVZ += rnd() * amount; s.twistV += rnd() * amount; },
    on(name, fn) { listeners[name].push(fn); },
    step,
    postStep,
    syncVisual,
    /** Teleport the rig (tests / reset): no sway, idle. */
    reset() {
      Object.assign(s, { x: CLAW.homeX, z: CLAW.homeZ, vx: 0, vz: 0, hingeY: CLAW.hingeTopY, vy: 0, vert: 'idle', swayX: 0, swayZ: 0, swayVX: 0, swayVZ: 0, twist: 0, twistV: 0, bounce: 0, bounceV: 0 });
      s.flex.fill(0); s.flexV.fill(0); s.flexHold.fill(0);
      computePose();
      pushKinematics(true);
    },
    debugState() {
      return {
        x: +s.x.toFixed(4), z: +s.z.toFixed(4), hingeY: +s.hingeY.toFixed(4), angle: +s.angle.toFixed(2),
        vert: s.vert, stopReason: s.stopReason, sway: [+(s.swayX / DEG).toFixed(2), +(s.swayZ / DEG).toFixed(2)],
        hinge: [+pose.hinge.x.toFixed(4), +pose.hinge.y.toFixed(4), +pose.hinge.z.toFixed(4)],
      };
    },
  };
  return api;
}
