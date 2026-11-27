// Rapier world: static colliders of the machine (built from config.js), the ball
// pile, holding/releasing a ball in the claw, prize detection, escape recovery,
// impact sounds and the ?debug=1 collider wireframe.
import * as THREE from 'three';
import { CABINET, PLAY, CHUTE, SHAFT, PRIZE, BALLS, PHYS, GROUP, groups } from './config.js';

const T = 0.1; // thickness of solid colliders, always built OUTSIDE the inner faces

export const COLLISION = {
  STATIC: groups(GROUP.STATIC, GROUP.BALL | GROUP.HELD),
  BALL: groups(GROUP.BALL, GROUP.STATIC | GROUP.BALL | GROUP.CLAW | GROUP.HELD),
  CLAW: groups(GROUP.CLAW, GROUP.BALL),
  HELD: groups(GROUP.HELD, GROUP.STATIC | GROUP.BALL), // held / just-released ball ignores the prongs
  // query filters
  QUERY_BALLS: groups(GROUP.CLAW, GROUP.BALL), // free balls only
  QUERY_STATIC: groups(GROUP.BALL, GROUP.STATIC),
  QUERY_CLAW: groups(GROUP.BALL, GROUP.CLAW),
};

const POCKET_HOLD = 6.5; // s a won ball stays visible in the prize pocket
const GONE_TIME = 0.7; // s between "taken out of the pocket" and the refill drop
const MAX_SPEED = 3.0; // m/s clamp for balls in the play field (prevents solver explosions)
const MAX_SPEED_FALL = 6.0;
const MAX_ANG = 70; // rad/s

/** Is (x, z) above the prize shaft / pocket footprint? */
export function inShaftXZ(x, z, margin = 0.01) {
  return x > SHAFT.minX - margin && x < SHAFT.maxX + margin && z > SHAFT.minZ - margin && z < CABINET.frontZ + margin;
}

/** Is (x, z) in the chute corner (hole + guard walls) expanded by `margin`? */
export function inChuteZone(x, z, margin) {
  return x < CHUTE.maxX + margin && z > CHUTE.minZ - margin;
}

/**
 * createPhysics({ RAPIER, rng, audio, scene, debug })
 * rng: seeded rng (rng.js) used for ball sizes, spawn spots and release nudges.
 */
export function createPhysics({ RAPIER, rng, audio = null, scene = null, debug = false }) {
  const world = new RAPIER.World({ x: 0, y: PHYS.gravity, z: 0 });
  world.timestep = PHYS.dt;
  // Our dynamic objects are ~12 cm: scale Rapier's internal tolerances / sleep thresholds.
  world.lengthUnit = 0.25;
  world.numSolverIterations = 6;

  const spawnRng = rng.fork('spawn');
  const nudgeRng = rng.fork('nudge');

  // ---------------------------------------------------------------- static geometry
  const fixedBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const staticColliders = [];
  function addBox(x0, x1, y0, y1, z0, z1, { friction = 0.5, restitution = 0.3, rot = null } = {}) {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return null;
    const d = RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)
      .setTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
      .setFriction(friction)
      .setRestitution(restitution)
      .setCollisionGroups(COLLISION.STATIC);
    if (rot) d.setRotation(rot);
    const c = world.createCollider(d, fixedBody);
    staticColliders.push(c);
    return c;
  }

  const fy = PLAY.floorY;
  const floorOpts = { friction: 0.55, restitution: 0.22 };
  // Prize floor board with the square chute hole (pieces around the hole).
  const hx0 = CHUTE.minX, hx1 = CHUTE.maxX, hz0 = CHUTE.minZ, hz1 = CHUTE.maxZ;
  const ax0 = PLAY.minX - T, ax1 = PLAY.maxX + T, az0 = PLAY.minZ - T, az1 = PLAY.maxZ + T;
  addBox(ax0, ax1, fy - T, fy, az0, hz0, floorOpts); // behind the hole (full width)
  addBox(ax0, ax1, fy - T, fy, hz1, az1, floorOpts); // in front of the hole (empty: hole touches the glass)
  addBox(ax0, hx0, fy - T, fy, hz0, hz1, floorOpts); // left of the hole (empty)
  addBox(hx1, ax1, fy - T, fy, hz0, hz1, floorOpts); // right of the hole
  // Glass walls (inner faces at PLAY bounds).
  const glassOpts = { friction: 0.15, restitution: 0.4 };
  const gy0 = fy - T, gy1 = CABINET.roofTopY + T;
  addBox(PLAY.minX - T, PLAY.minX, gy0, gy1, az0, az1, glassOpts);
  addBox(PLAY.maxX, PLAY.maxX + T, gy0, gy1, az0, az1, glassOpts);
  addBox(ax0, ax1, gy0, gy1, PLAY.minZ - T, PLAY.minZ, glassOpts);
  addBox(ax0, ax1, gy0, gy1, PLAY.maxZ, PLAY.maxZ + T, glassOpts);
  // Roof / ceiling.
  addBox(ax0, ax1, PLAY.ceilingY, PLAY.ceilingY + T, az0, az1);
  // Acrylic chute guard walls (collider 0.02 thick, centred on the wall plane).
  const gh = 0.01, gTop = fy + CHUTE.guardHeight;
  const acrylic = { friction: 0.2, restitution: 0.35 };
  addBox(CHUTE.maxX - gh, CHUTE.maxX + gh, fy, gTop, CHUTE.minZ - gh, PLAY.maxZ, acrylic); // wall A (x = maxX)
  addBox(PLAY.minX, CHUTE.maxX + gh, fy, gTop, CHUTE.minZ - gh, CHUTE.minZ + gh, acrylic); // wall B (z = minZ)
  const GUARD_BOXES = [
    [CHUTE.maxX - gh, CHUTE.maxX + gh, CHUTE.minZ - gh, PLAY.maxZ],
    [PLAY.minX, CHUTE.maxX + gh, CHUTE.minZ - gh, CHUTE.minZ + gh],
  ];
  // Shaft (4 walls) + prize pocket side walls (same planes, continued down to the ramp).
  const shaftBottom = Math.min(PRIZE.rampFrontY, PRIZE.rampBackY) - 0.12;
  const pocketFront = CABINET.frontZ + T;
  addBox(SHAFT.minX - T, SHAFT.minX, shaftBottom, SHAFT.topY, SHAFT.minZ - T, pocketFront, acrylic); // left
  addBox(SHAFT.maxX, SHAFT.maxX + T, shaftBottom, SHAFT.topY, SHAFT.minZ - T, pocketFront, acrylic); // right
  addBox(SHAFT.minX - T, SHAFT.maxX + T, shaftBottom, SHAFT.topY, SHAFT.minZ - T, SHAFT.minZ, acrylic); // back
  addBox(SHAFT.minX - T, SHAFT.maxX + T, PRIZE.doorTopY, SHAFT.topY, SHAFT.maxZ, pocketFront, acrylic); // front, above the door
  // Sloped ramp under the shaft: top surface from (rampBackZ, rampBackY) to (rampFrontZ, rampFrontY).
  {
    const dz = PRIZE.rampFrontZ - PRIZE.rampBackZ;
    const dy = PRIZE.rampFrontY - PRIZE.rampBackY; // negative: slopes down toward the player
    const len = Math.hypot(dz, dy);
    const beta = Math.atan2(-dy, dz); // tilt about +X so the local +Y becomes the surface normal
    const n = { y: Math.cos(beta), z: Math.sin(beta) };
    const ht = 0.03, hl = len / 2 + 0.08, hw = (PRIZE.maxX - PRIZE.minX) / 2 + 0.02;
    const midY = (PRIZE.rampBackY + PRIZE.rampFrontY) / 2, midZ = (PRIZE.rampBackZ + PRIZE.rampFrontZ) / 2;
    const d = RAPIER.ColliderDesc.cuboid(hw, ht, hl)
      .setTranslation((PRIZE.minX + PRIZE.maxX) / 2, midY - n.y * ht, midZ - n.z * ht)
      .setRotation({ x: Math.sin(beta / 2), y: 0, z: 0, w: Math.cos(beta / 2) })
      .setFriction(0.4)
      .setRestitution(0.2)
      .setCollisionGroups(COLLISION.STATIC);
    staticColliders.push(world.createCollider(d, fixedBody));
  }
  // Smoked push-flap closing the prize door (soft: almost no bounce).
  addBox(PRIZE.minX - 0.02, PRIZE.maxX + 0.02, PRIZE.doorBottomY - 0.06, PRIZE.doorTopY, CABINET.frontZ, CABINET.frontZ + 0.04,
    { friction: 0.6, restitution: 0.05 });

  // ---------------------------------------------------------------- balls
  const balls = [];
  const listeners = { prize: [], pocket: [], refill: [] };
  const emit = (name, ...args) => listeners[name].forEach((f) => f(...args));
  let simTime = 0;
  let lastHitTime = -1;
  let soundsEnabled = false;
  let avoidXZ = null; // () => {x, z} of the claw: refills never spawn right under it

  function safeBounds(r) {
    const m = r + 0.006;
    return { minX: PLAY.minX + m, maxX: PLAY.maxX - m, minZ: PLAY.minZ + m, maxZ: PLAY.maxZ - m };
  }

  /** Random spot in the air above the pile that overlaps neither other spots nor the chute corner. */
  function findSpot(r, taken, yMin, yMax, rnd = spawnRng, chuteMargin = r + 0.03) {
    const b = safeBounds(r);
    const claw = avoidXZ ? avoidXZ() : null;
    let best = null;
    for (let attempt = 0; attempt < 400; attempt++) {
      const grow = Math.floor(attempt / 80) * 0.12; // relax the height range if crowded
      const p = {
        x: rnd.range(b.minX, b.maxX),
        y: rnd.range(yMin, yMax + grow),
        z: rnd.range(b.minZ, b.maxZ),
      };
      if (inChuteZone(p.x, p.z, chuteMargin)) continue;
      if (claw && Math.hypot(p.x - claw.x, p.z - claw.z) < 0.17) continue;
      let ok = true;
      for (const q of taken) {
        const rr = r + q.r + 0.004;
        const dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
        if (dx * dx + dy * dy + dz * dz < rr * rr) { ok = false; break; }
      }
      best = p;
      if (ok) return p;
    }
    return best;
  }

  for (let i = 0; i < BALLS.count; i++) {
    const r = spawnRng.range(BALLS.radiusMin, BALLS.radiusMax);
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(0, 2 + i, 0)
        .setLinearDamping(BALLS.linearDamping)
        .setAngularDamping(BALLS.angularDamping)
        .setCcdEnabled(true)
        .setCanSleep(true),
    );
    const collider = world.createCollider(
      RAPIER.ColliderDesc.ball(r)
        .setDensity(BALLS.density)
        .setRestitution(BALLS.restitution)
        .setFriction(BALLS.friction)
        .setCollisionGroups(COLLISION.BALL),
      body,
    );
    balls.push({
      index: i,
      radius: r,
      body,
      collider,
      mode: 'free', // free | held | dropping | shaft | gone
      modeTime: 0,
      pocketed: false,
      mesh: null,
      prevP: new THREE.Vector3(),
      curP: new THREE.Vector3(),
      prevQ: new THREE.Quaternion(),
      curQ: new THREE.Quaternion(),
      v: { x: 0, y: 0, z: 0 },
      lastHit: -1,
    });
  }
  const colliderToBall = new Map(balls.map((b) => [b.collider.handle, b]));

  function readPose(b) {
    const t = b.body.translation();
    const q = b.body.rotation();
    b.curP.set(t.x, t.y, t.z);
    b.curQ.set(q.x, q.y, q.z, q.w);
  }
  function snapPose(b) {
    readPose(b);
    b.prevP.copy(b.curP);
    b.prevQ.copy(b.curQ);
  }

  function teleport(b, p, spin = 0) {
    b.body.setTranslation(p, true);
    b.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.body.setAngvel({ x: spin * nudgeRng.range(-1, 1), y: spin * nudgeRng.range(-1, 1), z: spin * nudgeRng.range(-1, 1) }, true);
    b.v = { x: 0, y: 0, z: 0 };
    snapPose(b);
  }

  function setFree(b) {
    if (b.body.isKinematic()) b.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    if (!b.body.isEnabled()) b.body.setEnabled(true);
    b.collider.setCollisionGroups(COLLISION.BALL);
    b.mode = 'free';
    b.modeTime = 0;
    b.pocketed = false;
    if (b.mesh) b.mesh.visible = true;
  }

  /** Teleport every non-held ball to random spots in the air; they fall and settle. */
  function scatter(yMin, yMax, chuteExtra = 0.03) {
    const taken = [];
    for (const b of balls) if (b.mode === 'held') taken.push({ x: b.curP.x, y: b.curP.y, z: b.curP.z, r: b.radius });
    for (const b of balls) {
      if (b.mode === 'held') continue;
      setFree(b);
      const p = findSpot(b.radius, taken, yMin, yMax, spawnRng, b.radius + chuteExtra);
      taken.push({ ...p, r: b.radius });
      teleport(b, p, 2);
    }
  }

  /** Drop a ball back into the machine from above the pile. */
  function refill(b) {
    setFree(b);
    const taken = balls.filter((o) => o !== b && o.mode !== 'gone').map((o) => ({ x: o.curP.x, y: o.curP.y, z: o.curP.z, r: o.radius }));
    const p = findSpot(b.radius, taken, 1.42, 1.5, spawnRng, b.radius + 0.12); // never hop into the chute (would count as a prize)
    teleport(b, p, 3);
    emit('refill', b);
  }

  /** Ball left the machine somehow: put it back above the pile. */
  function recover(b) {
    refill(b);
  }

  function hold(b) {
    if (b.mode === 'held') return;
    b.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    b.collider.setCollisionGroups(COLLISION.HELD);
    b.mode = 'held';
    b.modeTime = 0;
  }

  function setHeldPose(b, pos, quat) {
    b.body.setNextKinematicTranslation(pos);
    b.body.setNextKinematicRotation(quat);
  }

  /** Back to dynamic; it keeps ignoring the prongs until it is clear of the claw. */
  function release(b, vel = { x: 0, y: 0, z: 0 }, nudge = 0.06) {
    if (b.mode !== 'held') return;
    b.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    b.body.setLinvel({
      x: vel.x + nudgeRng.range(-nudge, nudge),
      y: vel.y,
      z: vel.z + nudgeRng.range(-nudge, nudge),
    }, true);
    b.body.setAngvel({ x: nudgeRng.range(-3, 3), y: nudgeRng.range(-3, 3), z: nudgeRng.range(-3, 3) }, true);
    b.mode = 'dropping';
    b.modeTime = 0;
    b.v = b.body.linvel();
  }

  function overlapsClaw(b) {
    const shape = new RAPIER.Ball(b.radius + 0.002);
    const hit = world.intersectionWithShape(b.curP, { x: 0, y: 0, z: 0, w: 1 }, shape, undefined, COLLISION.QUERY_CLAW);
    shape.free?.();
    return !!hit;
  }

  /** A ball riding on the prongs that the roll did not grant: roll it off the claw. */
  function ejectFromClaw(b, dirX, dirZ, speed = 0.22, vy = null) {
    if (b.mode !== 'free') return;
    if (b.body.isSleeping()) b.body.wakeUp();
    const v = b.body.linvel();
    b.body.setLinvel({ x: v.x + dirX * speed, y: vy ?? Math.min(v.y, 0), z: v.z + dirZ * speed }, true);
    b.collider.setCollisionGroups(COLLISION.HELD);
    b.mode = 'dropping';
    b.modeTime = 0;
  }

  function wakeNear(x, z, radius) {
    const r2 = radius * radius;
    for (const b of balls) {
      if (b.mode !== 'free' && b.mode !== 'dropping') continue;
      const dx = b.curP.x - x, dz = b.curP.z - z;
      if (dx * dx + dz * dz < r2 && b.body.isSleeping()) b.body.wakeUp();
    }
  }

  function impactSound(b, dv) {
    if (!soundsEnabled || !audio) return;
    if (dv < 0.32) return;
    if (simTime - b.lastHit < 0.09 || simTime - lastHitTime < 0.03) return;
    b.lastHit = simTime;
    lastHitTime = simTime;
    const volume = Math.min(1, Math.max(0.05, (dv - 0.3) / 2.2));
    const pitch = (0.06 / b.radius) * (0.9 + Math.random() * 0.2);
    audio.play('ball_hit', { volume, pitch });
  }

  // ---------------------------------------------------------------- step
  function postStep(dt, { events = true } = {}) {
    const g = PHYS.gravity * dt;
    for (const b of balls) {
      if (b.mode === 'gone') {
        b.modeTime += dt;
        if (b.modeTime >= GONE_TIME) refill(b);
        continue;
      }
      readPose(b);
      if (b.mode === 'held') { b.modeTime += dt; continue; }
      const p = b.curP;
      const v = b.body.linvel();

      // escaped / broken?
      const bad = !Number.isFinite(p.x + p.y + p.z) || p.y < 0.08 || p.y > 2.3 || Math.abs(p.x) > 0.62 || p.z < -0.62 || p.z > 0.8;
      if (bad) { recover(b); continue; }

      const shaftXZ = inShaftXZ(p.x, p.z);
      if (b.mode !== 'shaft' && p.y < PLAY.floorY - 0.02) {
        if (shaftXZ) {
          b.mode = 'shaft';
          b.modeTime = 0;
          b.pocketed = false;
          b.collider.setCollisionGroups(COLLISION.BALL);
          if (events) emit('prize', b);
          else { refill(b); continue; }
        } else { recover(b); continue; } // fell through the floor somewhere
      }

      // Safety net: the kinematic fingers can overpower the solver for a step and shove a free
      // ball into the floor / glass. Project it back out (and kill the velocity into the wall).
      if (b.mode === 'free' && !shaftXZ && p.y > PLAY.floorY - 0.01) {
        const r = b.radius, slack = 0.003;
        let moved = false;
        if (p.y < PLAY.floorY + r - slack) { p.y = PLAY.floorY + r - slack * 0.5; if (v.y < 0) v.y = 0; moved = true; }
        if (p.x < PLAY.minX + r - slack) { p.x = PLAY.minX + r - slack * 0.5; if (v.x < 0) v.x = 0; moved = true; }
        if (p.x > PLAY.maxX - r + slack) { p.x = PLAY.maxX - r + slack * 0.5; if (v.x > 0) v.x = 0; moved = true; }
        if (p.z < PLAY.minZ + r - slack) { p.z = PLAY.minZ + r - slack * 0.5; if (v.z < 0) v.z = 0; moved = true; }
        if (p.z > PLAY.maxZ - r + slack) { p.z = PLAY.maxZ - r + slack * 0.5; if (v.z > 0) v.z = 0; moved = true; }
        // acrylic chute guard walls (collider boxes)
        if (p.y - r < gTop) {
          for (const [x0, x1, z0, z1] of GUARD_BOXES) {
            const cx = Math.min(Math.max(p.x, x0), x1), cy = Math.min(Math.max(p.y, fy), gTop), cz = Math.min(Math.max(p.z, z0), z1);
            const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
            const d = Math.hypot(dx, dy, dz);
            if (d > 1e-5 && d < r - slack) {
              const k = (r - slack * 0.5 - d) / d;
              p.x += dx * k; p.y += dy * k; p.z += dz * k;
              const vn = (v.x * dx + v.y * dy + v.z * dz) / d;
              if (vn < 0) { v.x -= (vn * dx) / d; v.y -= (vn * dy) / d; v.z -= (vn * dz) / d; }
              moved = true;
            }
          }
        }
        if (moved) { b.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true); b.body.setLinvel(v, true); }
      }

      // The guard walls have a cap sloped toward the pile (like real machines): a ball never stays
      // perched on top of the acrylic, where the shoving pile could later tip it into the hole.
      if (b.mode === 'free' && p.y > gTop && p.y < gTop + b.radius + 0.02) {
        const onA = Math.abs(p.x - CHUTE.maxX) < b.radius * 0.8 && p.z > CHUTE.minZ - b.radius * 0.8;
        const onB = Math.abs(p.z - CHUTE.minZ) < b.radius * 0.8 && p.x < CHUTE.maxX + b.radius * 0.8;
        if (onA || onB) {
          const nx = onA ? 1 : 0, nz = onB ? -1 : 0;
          const n = Math.hypot(nx, nz);
          const along = (v.x * nx + v.z * nz) / n;
          if (along < 0.12) {
            const k = 0.12 - along;
            b.body.setLinvel({ x: v.x + (nx / n) * k, y: v.y, z: v.z + (nz / n) * k }, true);
            if (b.body.isSleeping()) b.body.wakeUp();
          }
        }
      }

      // speed clamp (kinematic prongs can squeeze balls; never let them explode). Released / prize
      // balls and anything in plain free fall (mostly downward) may fall faster.
      const freeFall = v.y < 0 && v.x * v.x + v.z * v.z < 0.25 * v.y * v.y;
      const maxS = b.mode === 'free' && !shaftXZ && !freeFall ? MAX_SPEED : MAX_SPEED_FALL;
      const s2 = v.x * v.x + v.y * v.y + v.z * v.z;
      if (s2 > maxS * maxS) {
        const k = maxS / Math.sqrt(s2);
        v.x *= k; v.y *= k; v.z *= k;
        b.body.setLinvel(v, true);
      }
      const w = b.body.angvel();
      const w2 = w.x * w.x + w.y * w.y + w.z * w.z;
      if (w2 > MAX_ANG * MAX_ANG) {
        const k = MAX_ANG / Math.sqrt(w2);
        b.body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
      }

      // impact = velocity change beyond what gravity alone explains
      const dvx = v.x - b.v.x, dvy = v.y - b.v.y - g, dvz = v.z - b.v.z;
      const dv = Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz);
      b.v = { x: v.x, y: v.y, z: v.z };

      b.modeTime += dt;
      if (b.mode === 'dropping') {
        if (b.modeTime > 2.5 || (b.modeTime > 0.1 && !overlapsClaw(b))) {
          b.collider.setCollisionGroups(COLLISION.BALL);
          b.mode = 'free';
          b.modeTime = 0;
        }
        impactSound(b, dv);
      } else if (b.mode === 'shaft') {
        if (!b.pocketed && p.y < PRIZE.doorTopY + 0.02 && dv > 0.3) {
          b.pocketed = true;
          if (events && soundsEnabled && audio) audio.play('prize_drop', { volume: Math.min(1, 0.4 + dv / 4) });
          if (events) emit('pocket', b);
        } else if (b.pocketed) impactSound(b, dv * 0.6);
        if (b.modeTime > POCKET_HOLD) {
          b.mode = 'gone';
          b.modeTime = 0;
          b.body.setEnabled(false);
          if (b.mesh) b.mesh.visible = false;
        }
      } else impactSound(b, dv);
    }
  }

  function step(dt) {
    for (const b of balls) {
      b.prevP.copy(b.curP);
      b.prevQ.copy(b.curQ);
    }
    world.step();
    simTime += dt;
    postStep(dt);
  }

  /** Simulate silently until the pile has settled (balls in the chute are put back). */
  function presettle(steps) {
    for (let i = 0; i < steps; i++) {
      world.step();
      simTime += PHYS.dt;
      postStep(PHYS.dt, { events: false });
    }
    for (const b of balls) { b.v = b.body.linvel(); snapPose(b); }
  }

  function maxSpeed() {
    let m = 0;
    for (const b of balls) {
      if (b.mode === 'gone' || b.mode === 'held' || b.mode === 'shaft') continue;
      const v = b.body.linvel();
      m = Math.max(m, Math.hypot(v.x, v.y, v.z));
    }
    return m;
  }

  // ---------------------------------------------------------------- visuals
  const tmpP = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  let debugLines = null;
  if (debug && scene) {
    const geo = new THREE.BufferGeometry();
    const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthTest: false });
    debugLines = new THREE.LineSegments(geo, mat);
    debugLines.frustumCulled = false;
    debugLines.renderOrder = 999;
    scene.add(debugLines);
  }

  function syncVisuals(alpha = 1) {
    for (const b of balls) {
      if (!b.mesh) continue;
      tmpP.lerpVectors(b.prevP, b.curP, alpha);
      tmpQ.slerpQuaternions(b.prevQ, b.curQ, alpha);
      b.mesh.position.copy(tmpP);
      b.mesh.quaternion.copy(tmpQ);
    }
    if (debugLines) {
      const { vertices, colors } = world.debugRender();
      const geo = debugLines.geometry;
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 4));
      geo.computeBoundingSphere();
    }
  }

  // initial pile: scatter in the air (presettle() lets it fall before the first frame)
  scatter(PLAY.floorY + 0.075, PLAY.floorY + 0.62);
  for (const b of balls) snapPose(b);

  return {
    RAPIER,
    world,
    balls,
    staticColliders,
    colliderToBall,
    get time() { return simTime; },
    step,
    presettle,
    hold,
    setHeldPose,
    release,
    wakeNear,
    ejectFromClaw,
    teleport,
    refill,
    syncVisuals,
    maxSpeed,
    /** Re-scatter every ball (not the held one) above the pile: a visible shuffle. */
    // keep well away from the chute: balls bouncing off the pile must not hop over the guard
    resetBalls() { scatter(PLAY.floorY + 0.12, PLAY.floorY + 0.7, 0.12); },
    enableSounds(on) { soundsEnabled = on; },
    /** The player takes the prizes out of the pocket: they vanish and are dropped back in later. */
    collectPocket() {
      for (const b of balls) {
        if (b.mode !== 'shaft' || !b.pocketed) continue;
        b.mode = 'gone';
        b.modeTime = 0;
        b.body.setEnabled(false);
        if (b.mesh) b.mesh.visible = false;
      }
    },
    setAvoid(fn) { avoidXZ = fn; },
    on(name, fn) { listeners[name].push(fn); return () => { listeners[name] = listeners[name].filter((f) => f !== fn); }; },
    ballByCollider(handle) { return colliderToBall.get(handle) ?? null; },
    /** Free the Rapier world (WASM memory). The physics object is unusable afterwards. */
    dispose() {
      for (const k of Object.keys(listeners)) listeners[k] = [];
      try { world.free(); } catch { /* already freed */ }
    },
  };
}
