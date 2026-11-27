// Prize catalogue: manifest loading, rarity-weighted rolls, GLB models (normalised) and a built-in set of
// 12 procedural vinyl-toy figures used whenever the manifest or a model is missing / fails to load.
//
//   const prizes = await loadPrizes();            // ASSETS.prizeManifest, falls back to built-ins
//   const p = prizes.roll(rng);                    // { id, name, rarity, description, image, thumb, model }
//   const obj = await prizes.getModel(p);          // Object3D, base at y = 0, height 1, front = +Z
//
// Objects returned by getModel() are clones that SHARE geometry/materials with an internal cache:
// remove them from the scene when done, but don't dispose their resources (prizes.dispose() does).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { ASSETS, RARITIES, USE_PRIZE_MODELS } from '../config.js';

/** Manifest paths are relative to the site root → make them absolute so they work from any page. */
const resolveUrl = (u, base = '/') => (!u || /^(?:[a-z]+:|\/)/i.test(u) ? u : base + u);
const RARITY_IDS = RARITIES.map((r) => r.id);

// ═════════════════════════════════════════════════════════════════════════════
// Procedural figures
// ═════════════════════════════════════════════════════════════════════════════
const V3 = THREE.Vector3;
const D2R = Math.PI / 180;

// shared unit geometries (lazily created)
const GEO = {};
const geo = (key, make) => (GEO[key] ??= make());
const G = {
  sphere: () => geo('sphere', () => new THREE.SphereGeometry(1, 40, 28)),
  hemiUp: () => geo('hemiUp', () => new THREE.SphereGeometry(1, 40, 14, 0, Math.PI * 2, 0, Math.PI / 2)),
  hemiDown: () => geo('hemiDown', () => new THREE.SphereGeometry(1, 40, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)),
  cone: () => geo('cone', () => new THREE.ConeGeometry(1, 1, 28, 1)),
  cyl: () => geo('cyl', () => new THREE.CylinderGeometry(1, 1, 1, 28, 1)),
  capsule: () => geo('capsule', () => new THREE.CapsuleGeometry(0.5, 1, 8, 20)),   // 1 wide, 2 tall
  arc: () => geo('arc', () => new THREE.TorusGeometry(1, 0.17, 8, 24, Math.PI)),   // upper half-ring ∩
  arcThin: () => geo('arcThin', () => new THREE.TorusGeometry(1, 0.08, 8, 32, Math.PI)),
  torus: (tube) => geo('torus' + tube, () => new THREE.TorusGeometry(1, tube, 14, 48)),
  rbox: (w, h, d, r) => geo(`rbox${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 4, r)),
};

// cached materials
const MAT = new Map();
const mat = (key, make) => { let m = MAT.get(key); if (!m) { m = make(); m.name = key; MAT.set(key, m); } return m; };
/** Soft-touch glossy vinyl (the look of designer mini figures). */
const vinyl = (color, { rough = 0.4, coat = 0.6 } = {}) => mat(`vinyl${color}${rough}${coat}`, () => new THREE.MeshPhysicalMaterial({
  color, roughness: rough, clearcoat: coat, clearcoatRoughness: 0.18, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new THREE.Color('#ffffff'),
}));
const gloss = (color) => mat('gloss' + color, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }));
const glow = (color, k = 2.5) => mat(`glow${color}${k}`, () => new THREE.MeshStandardMaterial({ color: '#000000', emissive: color, emissiveIntensity: k, roughness: 0.4 }));
const metal = (color, rough = 0.25) => mat(`metal${color}${rough}`, () => new THREE.MeshPhysicalMaterial({ color, metalness: 1, roughness: rough, clearcoat: 0.4, clearcoatRoughness: 0.1 }));
const highlight = () => mat('eyeHighlight', () => new THREE.MeshBasicMaterial({ color: '#ffffff' }));

function mesh(parent, geometry, material, p, s, r) {
  const m = new THREE.Mesh(geometry, material);
  if (p) m.position.fromArray(p);
  if (s !== undefined) (typeof s === 'number' ? m.scale.setScalar(s) : m.scale.fromArray(s));
  if (r) m.rotation.fromArray(r);
  parent.add(m);
  return m;
}
const ell = (parent, material, p, s, r) => mesh(parent, G.sphere(), material, p, s, r);

/** Point + outward normal on an ellipsoid (centre c, radii rad) at yaw/pitch degrees (yaw 0 = +Z). */
function onEll(c, rad, yaw, pitch, out = 0) {
  const y = yaw * D2R, p = pitch * D2R;
  const d = new V3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
  const pos = new V3(c[0] + rad[0] * d.x, c[1] + rad[1] * d.y, c[2] + rad[2] * d.z);
  const n = new V3(d.x / rad[0], d.y / rad[1], d.z / rad[2]).normalize();
  return { p: pos.addScaledVector(n, out), n };
}
const Z = new V3(0, 0, 1);
/** Surface detail whose local +Z follows the normal (eyes, cheeks, mouths, spots). */
function decal(parent, geometry, material, at, scale, spin = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.copy(at.p);
  m.quaternion.setFromUnitVectors(Z, at.n);
  if (spin) m.rotateZ(spin);
  typeof scale === 'number' ? m.scale.setScalar(scale) : m.scale.fromArray(scale);
  parent.add(m);
  return m;
}
const EYE = () => gloss('#17131c');
function eye(parent, at, r) {
  const e = decal(parent, G.sphere(), EYE(), at, [r, r * 1.2, r * 0.5]);
  mesh(e, G.sphere(), highlight(), [-0.36, 0.42, 0.82], 0.3);
  mesh(e, G.sphere(), highlight(), [0.32, -0.38, 0.86], 0.13);
  return e;
}
const BLUSH = () => vinyl('#ff8fa8', { rough: 0.65, coat: 0.2 });
const blush = (parent, at, r) => decal(parent, G.sphere(), BLUSH(), at, [r, r * 0.6, r * 0.22]);
const smile = (parent, at, w, material = EYE(), thin = false) => decal(parent, thin ? G.arcThin() : G.arc(), material, at, [w, w, w], Math.PI);
const happyEye = (parent, at, w, material = EYE()) => decal(parent, G.arc(), material, at, [w, w * 0.9, w]);

/** Tube along a curve whose radius tapers from r0 to r1, with rounded ends. */
function taperedTube(parent, material, pts, r0, r1, segs = 28) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => new V3(...p)));
  const g = new THREE.TubeGeometry(curve, segs, 1, 14, false);
  const pos = g.attributes.position, c = new V3(), v = new V3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, r = r0 + (r1 - r0) * t;
    curve.getPointAt(t, c);
    for (let j = 0; j <= 14; j++) {
      const k = i * 15 + j;
      v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  mesh(parent, g, material);
  ell(parent, material, curve.getPointAt(0).toArray(), r0 * 0.98);
  ell(parent, material, curve.getPointAt(1).toArray(), r1 * 0.98);
  return g;
}

/** Lathe with a smooth seam (computeVertexNormals leaves a crease at φ = 0/2π). */
function smoothLathe(points, segments, displace) {
  const g = new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), segments);
  const pos = g.attributes.position;
  if (displace) {
    const v = new V3();
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); displace(v); pos.setXYZ(i, v.x, v.y, v.z); }
  }
  g.computeVertexNormals();
  const n = g.attributes.normal, P = points.length;
  for (let j = 0; j < P; j++) {
    const a = j, b = segments * P + j;     // LatheGeometry: vertex = i * P + j
    const x = (n.getX(a) + n.getX(b)) / 2, y = (n.getY(a) + n.getY(b)) / 2, z = (n.getZ(a) + n.getZ(b)) / 2;
    n.setXYZ(a, x, y, z); n.setXYZ(b, x, y, z);
  }
  return g;
}

// ── the twelve figures (built ~1 unit tall, front = +Z; normalised afterwards) ─────────────
function buildCat(g) {
  const fur = vinyl('#f59a45'), cream = vinyl('#fff1dc'), pink = vinyl('#ff9db2', { rough: 0.5 }), stripe = vinyl('#de7426');
  ell(g, fur, [0, 0.27, 0], [0.29, 0.27, 0.25]);
  ell(g, cream, [0, 0.25, 0.12], [0.19, 0.19, 0.14]);
  const H = [0, 0.68, 0.02], HR = [0.36, 0.3, 0.3];
  ell(g, fur, H, HR);
  ell(g, cream, [0, 0.6, 0.255], [0.15, 0.09, 0.075]);
  ell(g, pink, [0, 0.64, 0.33], [0.034, 0.024, 0.02]);
  for (const s of [-1, 1]) {
    mesh(g, G.cone(), fur, [s * 0.2, 0.93, 0], [0.12, 0.2, 0.08], [0, 0, -s * 0.35]);
    mesh(g, G.cone(), pink, [s * 0.196, 0.915, 0.035], [0.07, 0.13, 0.04], [0, 0, -s * 0.35]);
    eye(g, onEll(H, HR, s * 25, 6, -0.012), 0.056);
    blush(g, onEll(H, HR, s * 42, -9, -0.006), 0.058);
    smile(g, { p: new V3(s * 0.024, 0.605, 0.325), n: new V3(s * 0.1, -0.1, 1).normalize() }, 0.024);
    ell(g, cream, [s * 0.12, 0.05, 0.2], [0.075, 0.06, 0.085]);
    ell(g, fur, [s * 0.2, 0.06, 0.06], [0.1, 0.065, 0.12]);
  }
  for (const [yaw, len] of [[0, 0.075], [-16, 0.06], [16, 0.06]]) decal(g, G.sphere(), stripe, onEll(H, HR, yaw, 58, -0.012), [0.026, len, 0.02]);
  taperedTube(g, fur, [[0.1, 0.12, -0.2], [0.28, 0.18, -0.3], [0.36, 0.38, -0.25], [0.3, 0.52, -0.14]], 0.055, 0.036);
}

function buildFrog(g) {
  const green = vinyl('#5fc653'), belly = vinyl('#eef7b6'), white = vinyl('#ffffff', { rough: 0.25 }), pad = vinyl('#2f8f4e', { rough: 0.5 });
  mesh(g, new THREE.CylinderGeometry(0.5, 0.5, 0.04, 48, 1, false, 0.35, Math.PI * 2 - 0.7), pad, [0, 0.02, 0], 1, [0, Math.PI, 0]);
  const f = new THREE.Group(); f.position.y = 0.035; g.add(f);
  const B = [0, 0.32, 0], BR = [0.4, 0.32, 0.34];
  ell(f, green, B, BR);
  ell(f, belly, [0, 0.25, 0.19], [0.26, 0.2, 0.15]);
  smile(f, onEll(B, BR, 0, 15, -0.003), 0.085, EYE(), true);
  for (const s of [-1, 1]) {
    ell(f, green, [s * 0.19, 0.6, 0.08], 0.14);
    ell(f, white, [s * 0.19, 0.625, 0.165], [0.105, 0.105, 0.075]);
    eye(f, { p: new V3(s * 0.2, 0.63, 0.232), n: new V3(s * 0.12, 0.05, 1).normalize() }, 0.056);
    blush(f, onEll(B, BR, s * 40, 12, -0.004), 0.06);
    ell(f, green, [s * 0.22, 0.16, 0.25], [0.08, 0.06, 0.09]);
    ell(f, green, [s * 0.27, 0.04, 0.12], [0.14, 0.05, 0.13]);
  }
}

function buildChick(g) {
  const yellow = vinyl('#ffd84d'), orange = vinyl('#ff9a2e'), shell = mat('shell', () => new THREE.MeshPhysicalMaterial({ color: '#fbf4e4', roughness: 0.35, clearcoat: 0.5, side: THREE.DoubleSide, shadowSide: THREE.BackSide }));
  const B = [0, 0.45, 0], BR = [0.36, 0.36, 0.36];
  ell(g, yellow, B, BR);
  mesh(g, G.hemiDown(), shell, [0, 0.36, 0], 0.39);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    mesh(g, G.cone(), shell, [0.382 * Math.sin(a), 0.39, 0.382 * Math.cos(a)], [0.075, 0.08, 0.016], [0, a, 0]);
  }
  mesh(g, G.cone(), orange, [0, 0.455, 0.385], [0.06, 0.11, 0.045], [Math.PI / 2, 0, 0]);
  for (const s of [-1, 1]) {
    eye(g, onEll(B, BR, s * 22, 14, -0.012), 0.052);
    blush(g, onEll(B, BR, s * 40, 2, -0.006), 0.055);
    ell(g, yellow, [s * 0.33, 0.47, 0.02], [0.07, 0.14, 0.11], [0, 0, s * 0.4]);
  }
  for (const s of [-1, 0, 1]) mesh(g, G.cone(), yellow, [s * 0.045, 0.83, 0], [0.04, 0.13, 0.04], [0, 0, -s * 0.45]);
}

function buildPenguin(g) {
  const navy = vinyl('#2d3a66'), white = vinyl('#f8f7f2'), orange = vinyl('#ff9f1c'), red = vinyl('#e8414b');
  ell(g, navy, [0, 0.44, 0], [0.33, 0.44, 0.31]);
  ell(g, white, [0, 0.37, 0.12], [0.25, 0.32, 0.2]);
  const F = [0, 0.66, 0.15], FR = [0.23, 0.17, 0.16];
  ell(g, white, F, FR);
  mesh(g, G.cone(), orange, [0, 0.615, 0.33], [0.05, 0.08, 0.035], [Math.PI / 2, 0, 0]);
  mesh(g, G.torus(0.16), red, [0, 0.54, 0.0], [0.315, 0.31, 0.3], [Math.PI / 2, 0, 0]);
  mesh(g, G.rbox(0.09, 0.2, 0.035, 0.015), red, [0.15, 0.42, 0.27], 1, [-0.25, 0, 0.2]);
  for (const s of [-1, 1]) {
    eye(g, onEll(F, FR, s * 30, 18, -0.01), 0.045);
    blush(g, onEll(F, FR, s * 52, -12, -0.004), 0.045);
    ell(g, navy, [s * 0.32, 0.4, 0], [0.06, 0.2, 0.11], [0, 0, s * 0.35]);
    ell(g, orange, [s * 0.12, 0.025, 0.17], [0.09, 0.035, 0.12]);
  }
}

function buildBunny(g) {
  const white = vinyl('#fbf6f2'), pink = vinyl('#ffb3c6', { rough: 0.5 }), carrot = vinyl('#ff8a2a'), leaf = vinyl('#57c24a');
  ell(g, white, [0, 0.25, 0], [0.27, 0.25, 0.24]);
  const H = [0, 0.6, 0.02], HR = [0.31, 0.27, 0.27];
  ell(g, white, H, HR);
  ell(g, pink, [0, 0.585, 0.29], [0.03, 0.022, 0.02]);
  ell(g, white, [0, 0.18, -0.25], 0.08);
  const c = new THREE.Group(); c.position.set(0.02, 0.27, 0.27); c.rotation.z = 0.55; g.add(c);
  mesh(c, G.cone(), carrot, [0, -0.02, 0], [0.065, 0.24, 0.065], [Math.PI, 0, 0]);
  for (const a of [-0.35, 0, 0.35]) mesh(c, G.cone(), leaf, [Math.sin(a) * 0.03, 0.15, 0], [0.025, 0.1, 0.025], [0, 0, -a]);
  for (const s of [-1, 1]) {
    mesh(g, G.capsule(), white, [s * 0.11, 0.98, -0.02], [0.13, 0.17, 0.08], [0, 0, -s * 0.13]);
    mesh(g, G.capsule(), pink, [s * 0.11, 0.98, 0.016], [0.07, 0.13, 0.04], [0, 0, -s * 0.13]);
    eye(g, onEll(H, HR, s * 25, 6, -0.012), 0.05);
    blush(g, onEll(H, HR, s * 42, -8, -0.006), 0.052);
    smile(g, { p: new V3(s * 0.02, 0.556, 0.288), n: new V3(s * 0.1, -0.1, 1).normalize() }, 0.02);
    ell(g, white, [s * 0.09, 0.3, 0.24], [0.06, 0.05, 0.06]);
    ell(g, white, [s * 0.14, 0.04, 0.12], [0.09, 0.05, 0.12]);
  }
}

function buildMushroom(g) {
  const cap = vinyl('#e2393f'), dot = vinyl('#fff7ea'), stem = vinyl('#f5e6cc'), gills = vinyl('#e9d3b0', { rough: 0.6, coat: 0.2 });
  mesh(g, smoothLathe([[0, 0], [0.2, 0], [0.245, 0.035], [0.25, 0.13], [0.235, 0.28], [0.2, 0.42], [0, 0.42]], 48), stem);
  mesh(g, new THREE.CylinderGeometry(0.44, 0.19, 0.06, 48), gills, [0, 0.4, 0]);
  const C = [0, 0.41, 0], CR = [0.46, 0.34, 0.46];
  mesh(g, G.hemiUp(), cap, C, CR);
  mesh(g, G.torus(0.07), cap, [0, 0.41, 0], [0.44, 0.44, 0.44], [Math.PI / 2, 0, 0]);
  for (const [yaw, pitch, r] of [[0, 90, 0.08], [0, 38, 0.07], [72, 40, 0.065], [-72, 40, 0.065], [140, 36, 0.07], [-140, 36, 0.07], [36, 64, 0.055], [-36, 64, 0.055], [180, 62, 0.06]]) {
    decal(g, G.sphere(), dot, onEll(C, CR, yaw, pitch, -0.006), [r, r, r * 0.25]);
  }
  for (const s of [-1, 1]) {
    eye(g, { p: new V3(s * 0.075, 0.27, 0.236), n: new V3(s * 0.3, 0.05, 1).normalize() }, 0.04);
    blush(g, { p: new V3(s * 0.15, 0.215, 0.2), n: new V3(s * 0.6, 0, 1).normalize() }, 0.04);
  }
  smile(g, { p: new V3(0, 0.215, 0.248), n: new V3(0, 0, 1) }, 0.03);
}

function buildRobot(g) {
  const body = mat('robotPaint', () => new THREE.MeshPhysicalMaterial({ color: '#a8bdd2', metalness: 0.55, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.15 }));
  const accent = vinyl('#ff6a3d'), dark = gloss('#141a26'), steel = metal('#8d97a3', 0.3);
  mesh(g, G.rbox(0.52, 0.4, 0.42, 0.08), body, [0, 0.74, 0]);
  mesh(g, G.rbox(0.42, 0.24, 0.06, 0.03), dark, [0, 0.745, 0.19]);
  mesh(g, G.cyl(), steel, [0, 1.0, 0], [0.014, 0.16, 0.014]);
  ell(g, glow('#ff4a4a', 3), [0, 1.09, 0], 0.045);
  mesh(g, G.cyl(), dark, [0, 0.55, 0], [0.08, 0.06, 0.08]);
  mesh(g, G.rbox(0.42, 0.32, 0.32, 0.07), body, [0, 0.38, 0]);
  mesh(g, G.rbox(0.24, 0.14, 0.03, 0.012), dark, [0, 0.4, 0.158]);
  [['#ff4a4a', -0.06], ['#ffd23f', 0], ['#4dff88', 0.06]].forEach(([c, x]) => ell(g, glow(c, 2.4), [x, 0.4, 0.176], [0.022, 0.022, 0.012]));
  smile(g, { p: new V3(0, 0.7, 0.223), n: Z }, 0.05, glow('#59f3ff', 3));
  for (const s of [-1, 1]) {
    ell(g, glow('#59f3ff', 3), [s * 0.1, 0.77, 0.222], [0.042, 0.058, 0.015]);
    mesh(g, G.cyl(), accent, [s * 0.28, 0.74, 0], [0.065, 0.05, 0.065], [0, 0, Math.PI / 2]);
    mesh(g, G.capsule(), body, [s * 0.265, 0.36, 0], [0.09, 0.08, 0.09], [0, 0, s * 0.3]);
    ell(g, accent, [s * 0.3, 0.24, 0.02], 0.055);
    mesh(g, G.cyl(), steel, [s * 0.1, 0.15, 0], [0.055, 0.14, 0.055]);
    mesh(g, G.rbox(0.15, 0.07, 0.2, 0.03), accent, [s * 0.1, 0.035, 0.03]);
  }
}

function buildGhost(g) {
  const ghost = mat('ghost', () => new THREE.MeshPhysicalMaterial({
    color: '#f2f4ff', roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 1, sheenColor: new THREE.Color('#cfe0ff'),
    sheenRoughness: 0.5, emissive: '#a8c4ff', emissiveIntensity: 0.16, side: THREE.DoubleSide, shadowSide: THREE.BackSide,
  }));
  const prof = [];
  for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI / 2; prof.push([0.34 * Math.sin(a), 0.66 + 0.34 * Math.cos(a)]); }
  prof.push([0.35, 0.5], [0.365, 0.34], [0.375, 0.2], [0.38, 0.1]);
  const body = smoothLathe(prof, 72, (v) => {
    const w = THREE.MathUtils.clamp((0.36 - v.y) / 0.26, 0, 1);
    const phi = Math.atan2(v.x, v.z);
    v.y += w * 0.055 * Math.sin(phi * 7);
    const flare = 1 + w * 0.06 * Math.cos(phi * 7);
    v.x *= flare; v.z *= flare;
  });
  mesh(g, body, ghost);
  const B = [0, 0.66, 0], BR = [0.34, 0.34, 0.34];
  decal(g, G.sphere(), EYE(), onEll(B, BR, 0, -14, -0.01), [0.04, 0.05, 0.016]);
  for (const s of [-1, 1]) {
    const e = decal(g, G.sphere(), EYE(), onEll(B, BR, s * 21, 6, -0.012), [0.045, 0.07, 0.02]);
    mesh(e, G.sphere(), highlight(), [-0.3, 0.45, 0.8], 0.28);
    blush(g, onEll(B, BR, s * 38, -8, -0.006), 0.05);
    ell(g, ghost, [s * 0.36, 0.48, 0.06], [0.1, 0.06, 0.07], [0, 0, s * 0.5]);
  }
}

function buildOctopus(g) {
  const purple = vinyl('#b46cff'), spot = vinyl('#dfa6ff'), bow = vinyl('#ff5fa2');
  const H = [0, 0.58, 0], HR = [0.34, 0.36, 0.32];
  ell(g, purple, H, HR);
  for (const [yaw, pitch, r] of [[150, 40, 0.06], [-130, 55, 0.05], [100, 62, 0.045], [-60, 70, 0.04]]) decal(g, G.sphere(), spot, onEll(H, HR, yaw, pitch, -0.006), [r, r, r * 0.25]);
  for (const a of [-125, -75, -25, 25, 75, 125, 180]) {
    const s = Math.sin(a * D2R), c = Math.cos(a * D2R);
    taperedTube(g, purple, [[0.18 * s, 0.34, 0.18 * c], [0.32 * s, 0.13, 0.32 * c], [0.45 * s, 0.05, 0.45 * c], [0.54 * s, 0.11, 0.54 * c], [0.5 * s, 0.19, 0.5 * c]], 0.085, 0.026, 32);
  }
  smile(g, onEll(H, HR, 0, -20, -0.004), 0.05);
  for (const s of [-1, 1]) {
    eye(g, onEll(H, HR, s * 22, -6, -0.012), 0.06);
    blush(g, onEll(H, HR, s * 40, -18, -0.006), 0.055);
    ell(g, bow, [s * 0.085, 0.93, 0.02], [0.09, 0.06, 0.04], [0, 0, s * 0.3]);
  }
  ell(g, bow, [0, 0.93, 0.03], 0.035);
}

function buildDino(g) {
  const skin = mat('dinoSkin', () => new THREE.MeshPhysicalMaterial({ color: '#36c49c', roughness: 0.36, clearcoat: 0.8, clearcoatRoughness: 0.15, iridescence: 0.55, iridescenceIOR: 1.5 }));
  const belly = vinyl('#fff0c0'), spike = vinyl('#ff9a3c');
  ell(g, skin, [0, 0.32, -0.02], [0.3, 0.3, 0.33]);
  ell(g, belly, [0, 0.3, 0.19], [0.2, 0.22, 0.13]);
  const H = [0, 0.7, 0.06], HR = [0.3, 0.27, 0.29];
  ell(g, skin, H, HR);
  const S = [0, 0.63, 0.27], SR = [0.21, 0.14, 0.14];
  ell(g, skin, S, SR);
  smile(g, onEll(S, SR, 0, -20, -0.004), 0.06);
  for (const s of [-1, 1]) {
    ell(g, EYE(), [s * 0.05, 0.67, 0.405], [0.016, 0.012, 0.01]);
    eye(g, onEll(H, HR, s * 32, 14, -0.012), 0.058);
    blush(g, onEll(S, SR, s * 58, -4, -0.004), 0.045);
    ell(g, skin, [s * 0.24, 0.42, 0.17], [0.06, 0.09, 0.06], [-0.5, 0, 0]);
    ell(g, skin, [s * 0.17, 0.05, 0.1], [0.11, 0.07, 0.14]);
  }
  const ctr = new V3(0, 0.5, 0);
  for (const [x, y, z, r] of [[0, 0.98, 0.0, 0.08], [0, 0.89, -0.19, 0.09], [0, 0.66, -0.31, 0.085], [0, 0.46, -0.36, 0.08], [0, 0.27, -0.37, 0.07]]) {
    const m = mesh(g, G.cone(), spike, [x, y, z], [r * 0.5, r * 1.7, r]);
    m.quaternion.setFromUnitVectors(new V3(0, 1, 0), new V3(x, y, z).sub(ctr).normalize());
  }
  taperedTube(g, skin, [[0, 0.22, -0.26], [0, 0.13, -0.46], [0.06, 0.07, -0.6], [0.17, 0.05, -0.68]], 0.11, 0.03);
}

function buildUfo(g) {
  const chrome = metal('#e6eaf2', 0.12), paint = vinyl('#7a5cff', { rough: 0.3, coat: 1 }), alien = vinyl('#8de85c');
  const glass = mat('ufoGlass', () => new THREE.MeshPhysicalMaterial({ color: '#ecfaff', transmission: 1, roughness: 0.03, thickness: 0.05, ior: 1.5, specularIntensity: 1 }));
  const u = new THREE.Group(); u.position.y = 0.08; g.add(u);
  mesh(u, smoothLathe([[0, 0.08], [0.12, 0.08], [0.3, 0.14], [0.47, 0.2], [0.5, 0.222], [0.48, 0.25], [0.3, 0.3], [0.24, 0.31], [0, 0.31]], 72), chrome);
  mesh(u, G.torus(0.05), paint, [0, 0.218, 0], [0.49, 0.49, 0.49], [Math.PI / 2, 0, 0]);
  mesh(u, G.torus(0.12), glow('#5de0ff', 1.4), [0, 0.085, 0], [0.15, 0.15, 0.15], [Math.PI / 2, 0, 0]);
  const cols = ['#ff5d8f', '#ffd23f', '#5de0ff'];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ell(u, glow(cols[i % 3], 3), [0.42 * Math.sin(a), 0.268, 0.42 * Math.cos(a)], 0.022);
  }
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 3;
    const leg = mesh(g, G.cyl(), chrome, [0.27 * Math.sin(a), 0.09, 0.27 * Math.cos(a)], [0.014, 0.17, 0.014]);
    leg.rotation.set(Math.cos(a) * 0.3, 0, -Math.sin(a) * 0.3);
    ell(g, chrome, [0.3 * Math.sin(a), 0.015, 0.3 * Math.cos(a)], [0.04, 0.02, 0.04]);
  }
  ell(u, alien, [0, 0.36, 0], [0.1, 0.08, 0.09]);
  const A = [0, 0.48, 0], AR = [0.15, 0.13, 0.14];
  ell(u, alien, A, AR);
  for (const s of [-1, 1]) {
    const e = decal(u, G.sphere(), EYE(), onEll(A, AR, s * 30, 6, -0.008), [0.05, 0.03, 0.02], -s * 0.45);
    mesh(e, G.sphere(), highlight(), [-0.3, 0.4, 0.8], 0.3);
    mesh(u, G.cyl(), alien, [s * 0.06, 0.64, 0], [0.008, 0.1, 0.008], [0, 0, -s * 0.35]);
    ell(u, glow('#fff36b', 2.5), [s * 0.08, 0.69, 0], 0.02);
  }
  smile(u, onEll(A, AR, 0, -22, -0.003), 0.03);
  mesh(u, G.hemiUp(), glass, [0, 0.3, 0], 0.26);
}

function buildLuckyCat(g) {
  const gold = mat('gold', () => new THREE.MeshPhysicalMaterial({ color: '#ffcf63', metalness: 1, roughness: 0.17, clearcoat: 0.6, clearcoatRoughness: 0.06 }));
  const red = vinyl('#d4152b', { rough: 0.25, coat: 1 });
  const velvet = mat('velvet', () => new THREE.MeshPhysicalMaterial({ color: '#8f0d22', roughness: 0.7, sheen: 1, sheenColor: new THREE.Color('#ff5a6e'), sheenRoughness: 0.35 }));
  const crystal = mat('crystal', () => new THREE.MeshPhysicalMaterial({
    color: '#eefaff', transmission: 1, roughness: 0, ior: 2.1, thickness: 0.12, dispersion: 5, iridescence: 0.35,
    specularIntensity: 1, flatShading: true,
  }));
  const pink = vinyl('#ff9db2', { rough: 0.5 });
  mesh(g, G.rbox(0.72, 0.12, 0.6, 0.05), velvet, [0, 0.06, 0]);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    ell(g, gold, [sx * 0.34, 0.1, sz * 0.28], 0.025);
    mesh(g, G.cone(), gold, [sx * 0.355, 0.06, sz * 0.295], [0.022, 0.07, 0.022]);
  }
  const c = new THREE.Group(); c.position.y = 0.1; g.add(c);
  ell(c, gold, [0, 0.33, 0], [0.27, 0.3, 0.24]);
  const H = [0, 0.74, 0.02], HR = [0.33, 0.28, 0.28];
  ell(c, gold, H, HR);
  ell(c, pink, [0, 0.705, 0.3], [0.03, 0.022, 0.018]);
  mesh(c, G.torus(0.17), red, [0, 0.5, 0.01], [0.215, 0.2, 0.2], [Math.PI / 2, 0, 0]);
  ell(c, gold, [0, 0.43, 0.215], 0.06);
  ell(c, EYE(), [0, 0.415, 0.272], [0.03, 0.006, 0.01]);
  for (const s of [-1, 1]) {
    mesh(c, G.cone(), gold, [s * 0.19, 0.98, 0], [0.11, 0.18, 0.07], [0, 0, -s * 0.35]);
    mesh(c, G.cone(), red, [s * 0.186, 0.965, 0.03], [0.065, 0.11, 0.03], [0, 0, -s * 0.35]);
    happyEye(c, onEll(H, HR, s * 24, 8, -0.006), 0.05);
    blush(c, onEll(H, HR, s * 42, -8, -0.006), 0.05);
    smile(c, { p: new V3(s * 0.022, 0.67, 0.3), n: new V3(s * 0.1, -0.1, 1).normalize() }, 0.022);
    ell(c, gold, [s * 0.16, 0.06, 0.15], [0.08, 0.06, 0.09]);
  }
  // raised beckoning paw (viewer's right) and the paw holding the crystal
  mesh(c, G.capsule(), gold, [0.25, 0.64, 0.1], [0.12, 0.13, 0.12], [0.15, 0, -0.28]);
  ell(c, gold, [0.29, 0.81, 0.13], [0.085, 0.085, 0.075]);
  ell(c, pink, [0.29, 0.81, 0.2], [0.035, 0.035, 0.012]);
  ell(c, gold, [-0.15, 0.34, 0.2], [0.085, 0.1, 0.09]);
  // brilliant-cut gem: 10-sided lathe, faceted by flatShading
  mesh(c, new THREE.LatheGeometry([[0, -0.1], [0.1, 0], [0.1, 0.012], [0.062, 0.05], [0, 0.05]].map(([x, y]) => new THREE.Vector2(x, y)), 10), crystal, [-0.09, 0.4, 0.27], 1, [0.5, 0.3, 0.35]);
  taperedTube(c, gold, [[0.05, 0.1, -0.22], [0.22, 0.12, -0.3], [0.3, 0.3, -0.26], [0.24, 0.44, -0.16]], 0.05, 0.035);
}

/** Built-in catalogue. `keywords` map manifest prizes without a model to a matching figure. */
const FIGURES = [
  { id: 'kitten', name: 'Котёнок Мисо', rarity: 'common', description: 'Рыжий непоседа. Обожает солнечные подоконники и клубки ниток.', keywords: ['cat', 'kitten', 'kitty', 'neko'], build: buildCat },
  { id: 'froggy', name: 'Лягушонок Ква', rarity: 'common', description: 'Сидит на кувшинке и улыбается каждому, кто проходит мимо.', keywords: ['frog', 'toad'], build: buildFrog },
  { id: 'chick', name: 'Цыплёнок Пип', rarity: 'common', description: 'Только что вылупился и уже готов к приключениям.', keywords: ['chick', 'duck', 'bird', 'egg'], build: buildChick },
  { id: 'penguin', name: 'Пингвин Тоби', rarity: 'common', description: 'Никогда не мёрзнет: у него есть любимый красный шарф.', keywords: ['penguin', 'seal', 'polar'], build: buildPenguin },
  { id: 'bunny', name: 'Зайка Моти', rarity: 'common', description: 'Делится морковкой только с лучшими друзьями.', keywords: ['bunny', 'rabbit', 'hare'], build: buildBunny },
  { id: 'mushroom', name: 'Грибочек Тоша', rarity: 'common', description: 'Вырос после тёплого дождя и очень этим гордится.', keywords: ['mushroom', 'acorn', 'hedgehog', 'sprout', 'forest'], build: buildMushroom },
  { id: 'robot', name: 'Робот Бип', rarity: 'rare', description: 'Говорит «бип», когда рад. А рад он почти всегда.', keywords: ['robot', 'bot', 'astro', 'mech'], build: buildRobot },
  { id: 'ghost', name: 'Привидение Бу', rarity: 'rare', description: 'Самое нестрашное привидение на свете. Боится темноты.', keywords: ['ghost', 'cloud', 'sheep', 'spirit'], build: buildGhost },
  { id: 'octopus', name: 'Осьминожка Ина', rarity: 'rare', description: 'Умеет обнимать сразу семерых. Восьмая лапка — для бантика.', keywords: ['octopus', 'squid', 'sushi', 'sea'], build: buildOctopus },
  { id: 'dino', name: 'Дино Рекс', rarity: 'epic', description: 'Переливается на солнце, как настоящий драгоценный камень.', keywords: ['dino', 'dragon', 'axolotl', 'lizard', 'rex'], build: buildDino },
  { id: 'ufo', name: 'Пришелец Зум', rarity: 'epic', description: 'Прилетел за капсулами и решил остаться.', keywords: ['alien', 'ufo', 'nebula', 'space', 'star'], build: buildUfo },
  { id: 'lucky-cat', name: 'Золотой манэки-нэко', rarity: 'legendary', description: 'Машет лапкой на удачу и держит волшебный кристалл.', keywords: ['lucky', 'gold', 'golden', 'star', 'treasure'], build: buildLuckyCat },
];

function buildFigure(fig) {
  const g = new THREE.Group();
  g.name = 'figure:' + fig.id;
  fig.build(g);
  return g;
}

// ═════════════════════════════════════════════════════════════════════════════
// Normalisation / material hygiene
// ═════════════════════════════════════════════════════════════════════════════
/** Wrap obj so that its bounding box is centred on X/Z, sits on y = 0 and is exactly 1 tall. */
function normalise(obj) {
  const pivot = new THREE.Group();
  pivot.add(obj);
  pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(pivot, true);
  const h = Math.max(1e-6, box.max.y - box.min.y);
  const s = 1 / h;
  const c = box.getCenter(new V3());
  pivot.scale.setScalar(s);
  pivot.position.set(-c.x * s, -box.min.y * s, -c.z * s);
  const root = new THREE.Group();
  root.add(pivot);
  root.userData.size = box.getSize(new V3()).multiplyScalar(s);   // width/height(=1)/depth after scaling
  return root;
}

function sanitise(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue;
      if (m.map) { m.map.colorSpace = THREE.SRGBColorSpace; m.map.anisotropy = Math.max(m.map.anisotropy, 4); }
      if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      if ('envMapIntensity' in m) m.envMapIntensity = 1;
      // image-to-3D exports sometimes flag opaque materials as transparent → sorting artefacts
      if (m.transparent && m.opacity >= 0.999 && !m.alphaMap && !(m.map && m.alphaTest > 0)) m.transparent = false;
    }
  });
  return root;
}

// ═════════════════════════════════════════════════════════════════════════════
// Thumbnails (procedural figures / prizes without a thumb)
// ═════════════════════════════════════════════════════════════════════════════
async function renderThumbnails(objects, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  } catch { return objects.map(() => null); }
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const envRT = pmrem.fromScene(room, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.85;
  const key = new THREE.DirectionalLight('#fff4e6', 1.6); key.position.set(-1, 2, 2.5); scene.add(key);
  const rim = new THREE.DirectionalLight('#ffe0c0', 1.0); rim.position.set(1.5, 1.2, -2); scene.add(rim);
  const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
  const out = [];
  for (const obj of objects) {
    scene.add(obj);
    const sz = obj.userData.size || new V3(1, 1, 1);
    const r = 0.5 * Math.max(1, Math.hypot(sz.x, sz.z) * 0.85);
    const dist = (r * 1.12) / Math.sin((cam.fov * D2R) / 2);
    cam.position.set(Math.sin(0.42) * dist, 0.5 + dist * 0.22, Math.cos(0.42) * dist);
    cam.lookAt(0, 0.47, 0);
    try {
      await renderer.compileAsync(scene, cam);
      renderer.render(scene, cam);
      out.push(canvas.toDataURL('image/png'));
    } catch { out.push(null); }
    scene.remove(obj);
  }
  envRT.dispose(); pmrem.dispose(); room.dispose?.();
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}

// ═════════════════════════════════════════════════════════════════════════════
// Public API
// ═════════════════════════════════════════════════════════════════════════════
function figureFor(prize) {
  if (prize.procedural) return FIGURES.find((f) => f.id === prize.procedural);
  const tokens = String(prize.id || '').toLowerCase().split(/[^a-z0-9]+/);
  const hits = FIGURES.filter((f) => f.keywords.some((k) => tokens.includes(k)));
  const same = hits.find((f) => f.rarity === prize.rarity);
  if (same || hits[0]) return same || hits[0];
  const pool = FIGURES.filter((f) => f.rarity === prize.rarity);
  const list = pool.length ? pool : FIGURES;
  let h = 0; for (const ch of String(prize.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/**
 * @param {string|null} [url] manifest URL (site-root relative). null → built-in figures only.
 *   Default: ASSETS.prizeManifest when USE_PRIZE_MODELS (config.js) is true, otherwise null.
 * @param {{ thumbnails?: boolean, base?: string }} [opts] thumbnails:false skips generating fallback thumbs up front;
 *   base = URL prefix for site-root-relative paths (default '/')
 */
export async function loadPrizes(url = USE_PRIZE_MODELS ? ASSETS.prizeManifest : null, { thumbnails = true, base = '/' } = {}) {
  let list = null, source = 'fallback';
  if (url) {
    try {
      const res = await fetch(resolveUrl(url, base), { cache: 'no-cache' });
      if (res.ok) {
        const json = await res.json();
        const items = Array.isArray(json) ? json : json.prizes;
        if (Array.isArray(items) && items.length) {
          list = items.filter((p) => p && p.id).map((p) => ({
            id: String(p.id),
            name: p.name || p.id,
            rarity: RARITY_IDS.includes(p.rarity) ? p.rarity : 'common',
            description: p.description || '',
            image: resolveUrl(p.image, base) || null,
            thumb: resolveUrl(p.thumb, base) || null,
            model: resolveUrl(p.model, base) || null,
          }));
          source = 'manifest';
        }
      }
    } catch { /* fall back below */ }
    if (!list) console.info('[prizes] manifest unavailable — using built-in figures');
  }
  if (!list) {
    list = FIGURES.map((f) => ({ id: f.id, name: f.name, rarity: f.rarity, description: f.description, image: null, thumb: null, model: null, procedural: f.id }));
  }
  const byId = new Map(list.map((p) => [p.id, p]));
  const byRarity = new Map(RARITY_IDS.map((id) => [id, list.filter((p) => p.rarity === id)]));

  const templates = new Map();     // prize.id → Promise<Object3D>
  const gltfResources = new Set(); // geometries/materials/textures owned by loaded GLBs (+ one-off figure geometries)
  let loader = null;

  function proceduralTemplate(prize) {
    const fig = figureFor(prize);
    const root = sanitise(normalise(buildFigure(fig)));
    root.userData.figure = fig.id;
    const shared = new Set(Object.values(GEO));
    root.traverse((o) => { if (o.geometry && !shared.has(o.geometry)) gltfResources.add(o.geometry); });
    return root;
  }

  async function gltfTemplate(prize) {
    if (!loader) { loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder); }
    const gltf = await loader.loadAsync(prize.model);
    const scene = gltf.scene || gltf.scenes?.[0];
    if (!scene) throw new Error('empty glTF');
    scene.traverse((o) => {
      if (o.geometry) gltfResources.add(o.geometry);
      for (const m of [].concat(o.material || [])) {
        gltfResources.add(m);
        for (const v of Object.values(m)) if (v && v.isTexture) gltfResources.add(v);
      }
    });
    return sanitise(normalise(scene));
  }

  function getTemplate(prize) {
    let t = templates.get(prize.id);
    if (!t) {
      t = (prize.model ? gltfTemplate(prize) : Promise.reject(new Error('no model')))
        .catch((e) => {
          if (prize.model) console.info(`[prizes] model for "${prize.id}" failed (${e.message}) — using a built-in figure`);
          return proceduralTemplate(prize);
        });
      templates.set(prize.id, t);
    }
    return t;
  }

  const api = {
    list, byId, source,
    rarities: RARITIES,
    /** Rarity-weighted (RARITIES[].weight), then uniform within the rarity; empty rarity → nearest available. */
    roll(rng = Math.random) {
      const total = RARITIES.reduce((s, r) => s + r.weight, 0);
      let x = rng() * total, i = 0;
      while (i < RARITIES.length - 1 && x >= RARITIES[i].weight) { x -= RARITIES[i].weight; i++; }
      const has = (k) => k >= 0 && k < RARITIES.length && byRarity.get(RARITIES[k].id).length > 0;
      if (!has(i)) {
        for (let d = 1; d < RARITIES.length; d++) {
          if (has(i - d)) { i -= d; break; }
          if (has(i + d)) { i += d; break; }
        }
      }
      const pool = byRarity.get(RARITIES[i].id);
      return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))] || list[0];
    },
    /** Normalised model: base at y = 0, height 1, centred on X/Z, front = +Z. Shares cached resources. */
    async getModel(prize) {
      const t = await getTemplate(typeof prize === 'string' ? byId.get(prize) : prize);
      const o = cloneSkinned(t);
      o.userData = { ...t.userData, prizeId: prize.id };
      return o;
    },
    /** Thumbnail URL/dataURL (manifest thumb, or rendered from the model / figure). */
    async getThumb(prize) {
      if (prize.thumb) return prize.thumb;
      await api.ensureThumbnails([prize]);
      return prize.thumb;
    },
    /** Render thumbnails (and `image` if missing) for prizes that have none. */
    async ensureThumbnails(items = list) {
      const todo = items.filter((p) => !p.thumb);
      if (!todo.length) return;
      const objs = await Promise.all(todo.map((p) => api.getModel(p)));
      const urls = await renderThumbnails(objs, 256);
      todo.forEach((p, i) => { if (urls[i]) { p.thumb = urls[i]; p.image ??= urls[i]; } });
    },
    /** True when the prize will be shown as a built-in procedural figure (no GLB). */
    isProcedural(prize) { return !prize.model; },
    dispose() {
      for (const r of gltfResources) r.dispose?.();
      gltfResources.clear();
      templates.clear();
    },
  };
  if (thumbnails) await api.ensureThumbnails();
  return api;
}

/** Free the shared procedural-figure geometries/materials (call once on app teardown). */
export function disposeFigureCache() {
  for (const g of Object.values(GEO)) g.dispose();
  for (const k of Object.keys(GEO)) delete GEO[k];
  for (const m of MAT.values()) m.dispose();
  MAT.clear();
}

export { FIGURES as BUILTIN_FIGURES };
