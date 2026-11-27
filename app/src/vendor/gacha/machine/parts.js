// Geometry builders for the machine's sub-assemblies. All functions return meshes/groups in
// MACHINE-LOCAL space (= world space when the machine group sits at the origin).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GLOBE, COLLAR, LID, WHEEL, COVER, CHUTE, TRAY, DOOR, CRANK, COIN_SLOT } from '../config.js';
import { makeRng } from '../shared/rng.js';
import { makeWheelGeometry, makeBasePlateGeometry, makeFloorRingGeometry, makeChuteGeometries } from '../shared/mechanism.js';
import { filletPolyline, latheFrom, roundedRectShape, roundedRectHole } from './util.js';

const TAU = Math.PI * 2;
const GC = GLOBE.center[1];
/** y of the OUTER glass surface at horizontal radius r (upper hemisphere). */
export const glassTopY = (r) => GC + Math.sqrt(Math.max(0, GLOBE.radiusOuter ** 2 - r * r));
/** horizontal radius of the OUTER glass surface at height y. */
export const glassR = (y) => Math.sqrt(Math.max(0, GLOBE.radiusOuter ** 2 - (y - GC) ** 2));

function mesh(geometry, material, { cast = true, receive = true, name } = {}) {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = cast; m.receiveShadow = receive;
  if (name) m.name = name;
  return m;
}
/** Lathe around Z (front-facing hardware): profile [[r, h], ...] with h along +Z. */
function latheZ(points, segs) {
  const g = latheFrom(points, segs);
  g.rotateX(Math.PI / 2);      // lathe +Y → +Z
  return g;
}
/** Add a per-vertex colour attribute from fn(x, y, z) → brightness. */
function vertexAO(geometry, fn) {
  const p = geometry.getAttribute('position');
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const v = fn(p.getX(i), p.getY(i), p.getZ(i)); c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = v; }
  geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geometry;
}
/** Subdivided planar quad from 4 corners (p00, p10, p01, p11). */
function gridQuad(p00, p10, p01, p11, nu, nv) {
  const pos = [], uv = [], idx = [];
  const P = (u, v) => {
    const a = p00.clone().lerp(p10, u), b = p01.clone().lerp(p11, u);
    return a.lerp(b, v);
  };
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = P(i / nu, j / nv); pos.push(p.x, p.y, p.z); uv.push(i / nu, j / nv); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

// ── shared small hardware ─────────────────────────────────────────────────────────────────
export function makeScrewFactory(mats) {
  // pan head: flat top with a rounded edge (lathe around Z); slot sits only on the flat part
  const head = latheZ(filletPolyline([[0.0027, -0.0002], [0.0027, 0.0003, 0.0003], [0.0017, 0.0011, 0.0006], [0, 0.0011]], { segs: 4 }), 20);
  const slot = new THREE.BoxGeometry(0.0034, 0.0006, 0.0008);
  slot.translate(0, 0, 0.00076);
  const geos = [head, slot];
  const rng = makeRng(1234);                       // deterministic slot angles
  const make = (pos, normal = new THREE.Vector3(0, 0, 1), rot = rng() * Math.PI) => {
    const g = new THREE.Group();
    const h = mesh(head, mats.chrome, { cast: false }); const s = mesh(slot, mats.blackSlot, { cast: false, receive: false });
    g.add(h, s);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
    g.rotateZ(rot);
    g.position.copy(pos);
    return g;
  };
  return { make, geos };
}

// ── collar, lip ring, gasket, floor ring ─────────────────────────────────────────────────
export function buildCollar(mats, q) {
  const group = new THREE.Group(); group.name = 'collar';
  const geos = [];
  const R = COLLAR.radiusOuter;
  // low painted shoulder (part of the casting) rising from the body deck to the chrome retainer band
  const yTop = 0.3252, rTop = 0.1296, y0 = 0.2995;
  const prof = [[0.1120, 0.2965], [R + 0.0002, 0.2965], [R + 0.0002, y0]];
  for (let i = 1; i <= 16; i++) {
    const t = (i / 16) * (Math.PI / 2);
    prof.push([rTop + (R + 0.0002 - rTop) * Math.cos(t), y0 + (yTop - y0) * Math.sin(t)]);
  }
  prof.push([0.1172, yTop], [0.1120, 0.3200]);
  const collarG = latheFrom(prof, q.lathe);
  geos.push(collarG);
  group.add(mesh(collarG, mats.paintPlain, { name: 'collarShoulder' }));

  // chrome retainer band: bottom bead, slightly tapered band, rolled top lip that hugs the glass
  const ringPts = [[0.1290, 0.3242, 0.0004], [0.1318, 0.3262, 0.0012], [0.1300, 0.3286, 0.0010], [0.1290, 0.3346, 0.0016],
    [0.1282, 0.3372, 0.0014], [0.1238, 0.3392, 0.0012]];
  const inner = [];
  for (let y = 0.3390; y >= 0.3334; y -= 0.0008) inner.push([glassR(y) + 0.0002, y]);
  ringPts.push(...inner, [0.1172, 0.3334], [0.1172, 0.3242]);
  const ringG = latheFrom(filletPolyline(ringPts, { closed: true, segs: 5 }), q.lathe);
  geos.push(ringG);
  group.add(mesh(ringG, mats.chrome, { name: 'collarLip' }));

  // rubber gasket in the wedge between the glass foot and the lip ring
  const gk = [[glassR(0.3300) + 0.0001, 0.3300], [0.1171, 0.3300], [0.1171, 0.3333], [glassR(0.3333) + 0.0001, 0.3333]];
  const gasketG = latheFrom(gk, q.lathe);
  geos.push(gasketG);
  group.add(mesh(gasketG, mats.rubber, { cast: false, name: 'gasket' }));

  // floor ring (shared builder) — the glass foot rests on it
  const floorG = makeFloorRingGeometry({ segments: q.lathe });
  geos.push(floorG);
  group.add(mesh(floorG, mats.zinc, { name: 'floorRing' }));
  return { group, geos };
}

// ── interior mechanism ──────────────────────────────────────────────────────────────────
export function buildMechanism(mats, q, screws, { fins = true } = {}) {
  const geos = [];
  const fixed = new THREE.Group(); fixed.name = 'mechanismFixed';
  const wheel = new THREE.Group(); wheel.name = 'wheel';
  wheel.position.y = WHEEL.bottom;

  const wheelG = makeWheelGeometry({ segments: q.disc, holeSegments: q.hole });
  geos.push(wheelG);
  wheel.add(mesh(wheelG, mats.zinc, { name: 'wheelDisc' }));
  // hub dome (only the part above the wheel top is visible)
  const hub = WHEEL.hub;
  const th = Math.acos((WHEEL.top - hub.centerY) / hub.radius);
  const hubG = new THREE.SphereGeometry(hub.radius, q.disc, Math.round(q.disc / 4), 0, TAU, 0, th);
  hubG.translate(0, hub.centerY - WHEEL.bottom, 0);
  geos.push(hubG);
  wheel.add(mesh(hubG, mats.chrome, { name: 'hub' }));
  // centre nut on the dome
  const nutG = new THREE.CylinderGeometry(0.0055, 0.0062, 0.003, 6);
  nutG.translate(0, hub.centerY + hub.radius - WHEEL.bottom + 0.0007, 0);
  geos.push(nutG);
  wheel.add(mesh(nutG, mats.steelDark, { name: 'hubNut' }));
  // stirring fins, radial, between pockets (φ = 90° + k·180° at rest)
  const fin = WHEEL.fins;
  if (fins && fin && fin.count > 0) {
    const finG = new RoundedBoxGeometry(fin.length, fin.height, fin.thickness, 2, Math.min(0.002, fin.thickness / 2 - 1e-4));
    geos.push(finG);
    for (let i = 0; i < fin.count; i++) {
      const phi = Math.PI / 2 + (i * TAU) / fin.count;
      const r = hub.radius * 0.8 + fin.length / 2;      // same as the physics collider
      const m = mesh(finG, mats.chrome, { name: 'fin' });
      m.position.set(r * Math.sin(phi), WHEEL.top - WHEEL.bottom + fin.height / 2, r * Math.cos(phi));
      m.rotation.y = phi - Math.PI / 2;
      wheel.add(m);
    }
  }

  // base plate with the exit hole
  const baseG = makeBasePlateGeometry({ segments: q.disc, holeSegments: q.hole });
  geos.push(baseG);
  fixed.add(mesh(baseG, mats.steelDark, { name: 'basePlate' }));

  // cover over the exit: D-shaped plate whose outer edge follows the glass foot
  const bt = 0.0012, bs = 0.0012;
  const zIn = COVER.centerZ - COVER.depth / 2 + bs, hw = COVER.width / 2 - bs, rOut = 0.1010 - bs;   // outer edge follows the glass foot
  const zc = Math.sqrt(rOut * rOut - hw * hw);
  // shape space (x, sy) with sy = −z (ExtrudeGeometry is rotated −90° about X below)
  const cs = new THREE.Shape();
  const rc = 0.007;
  cs.moveTo(-hw + rc, -zIn);
  cs.lineTo(hw - rc, -zIn); cs.quadraticCurveTo(hw, -zIn, hw, -zIn - rc);
  cs.lineTo(hw, -zc);
  const a0 = Math.atan2(-zc, hw), a1 = Math.atan2(-zc, -hw);
  cs.absarc(0, 0, rOut, a0, a1, true);
  cs.lineTo(-hw, -zIn - rc); cs.quadraticCurveTo(-hw, -zIn, -hw + rc, -zIn);
  const coverG = new THREE.ExtrudeGeometry(cs, { depth: (COVER.y1 - COVER.y0) - 2 * bt, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: 3, curveSegments: 24 });
  coverG.rotateX(-Math.PI / 2);
  coverG.translate(0, COVER.y0 + bt, 0);
  geos.push(coverG);
  fixed.add(mesh(coverG, mats.zinc, { name: 'cover' }));
  for (const sx of [-1, 1]) fixed.add(screws.make(new THREE.Vector3(sx * 0.022, COVER.y1, COVER.centerZ + 0.016), new THREE.Vector3(0, 1, 0)));

  // chute (shared builder) — dark, slightly darker towards the top
  const ch = makeChuteGeometries({ radialSegments: q.hole });
  const chAO = (x, y) => 0.35 + 0.65 * (1 - THREE.MathUtils.smoothstep(y, 0.06, 0.20));
  for (const g of [ch.upper, ch.lower]) { vertexAO(g, chAO); geos.push(g); fixed.add(mesh(g, mats.cavityMetal, { cast: false, name: 'chute' })); }
  return { fixed, wheel, geos };
}

// ── prize tray cavity behind the door ────────────────────────────────────────────────────
export function buildTray(mats) {
  const geos = [];
  const group = new THREE.Group(); group.name = 'tray';
  const hw = TRAY.halfWidth, zb = TRAY.zBack, zf = DOOR.z, yc = TRAY.ceilingY;
  const floorY = (z) => TRAY.floorYBack + ((TRAY.floorYFront - TRAY.floorYBack) * (Math.min(z, TRAY.zFront) - zb)) / (TRAY.zFront - zb);
  // ambient occlusion: dark at the back / top, open towards the door
  const ao = (x, y, z) => {
    const depth = THREE.MathUtils.smoothstep(z, zb, zf);
    const side = 1 - 0.35 * Math.pow(Math.abs(x) / hw, 6);
    const top = 1 - 0.3 * THREE.MathUtils.smoothstep(y, 0.07, yc);
    return Math.max(0.12, (0.18 + 0.82 * depth) * side * top);
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // floor (rubber mat)
  const fl = gridQuad(V(-hw, floorY(TRAY.zFront), TRAY.zFront), V(hw, floorY(TRAY.zFront), TRAY.zFront), V(-hw, floorY(zb), zb), V(hw, floorY(zb), zb), 8, 8); // faces +Y
  vertexAO(fl, ao); geos.push(fl);
  group.add(mesh(fl, mats.rubberMat, { cast: false, name: 'trayFloor' }));
  // side walls
  for (const s of [-1, 1]) {
    const w = gridQuad(V(s * hw, floorY(zb), zb), V(s * hw, floorY(zf), zf), V(s * hw, yc, zb), V(s * hw, yc, zf), 8, 6);
    vertexAO(w, ao); geos.push(w);
    group.add(mesh(w, mats.cavityMetal, { cast: false, name: 'trayWall' }));
  }
  // back wall
  const bw = gridQuad(V(-hw, floorY(zb), zb), V(hw, floorY(zb), zb), V(-hw, yc, zb), V(hw, yc, zb), 8, 6);
  vertexAO(bw, ao); geos.push(bw);
  group.add(mesh(bw, mats.cavityMetal, { cast: false, name: 'trayBack' }));
  // ceiling with the chute hole (shape sy = z after rotateX(+90°))
  const cs = new THREE.Shape();
  cs.moveTo(-hw, zb); cs.lineTo(hw, zb); cs.lineTo(hw, zf); cs.lineTo(-hw, zf); cs.lineTo(-hw, zb);
  const hole = new THREE.Path(); hole.absarc(CHUTE.x, CHUTE.z, CHUTE.radius, 0, TAU, true);
  cs.holes.push(hole);
  const ceil = new THREE.ShapeGeometry(cs, 24);
  ceil.rotateX(Math.PI / 2); ceil.translate(0, yc, 0);
  vertexAO(ceil, (x, y, z) => ao(x, y, z) * 0.8); geos.push(ceil);
  group.add(mesh(ceil, mats.cavityMetal, { cast: false, name: 'trayCeiling' }));
  // front lip (rounded bar)
  const lipG = new RoundedBoxGeometry(2 * hw, TRAY.lipHeight + 0.003, 0.006, 2, 0.0022);
  lipG.translate(0, TRAY.floorYFront + (TRAY.lipHeight - 0.003) / 2, TRAY.zFront - 0.001);
  vertexAO(lipG, () => 0.9); geos.push(lipG);
  group.add(mesh(lipG, mats.rubberMat, { cast: false, name: 'trayLip' }));
  return { group, geos };
}

// ── door bezel + hinged flap ─────────────────────────────────────────────────────────────
export const DOOR_BEZEL = { halfW: 0.058, y0: 0.029, y1: 0.150, z0: 0.1395, z1: 0.1430 };
export const DOOR_PIVOT = new THREE.Vector3(0, DOOR.hingeY + 0.0015, 0.1458);   // visual hinge axis (barrel centre)

export function buildDoor(mats, q, screws) {
  const geos = [];
  const fixed = new THREE.Group(); fixed.name = 'doorBezel';
  const B = DOOR_BEZEL;
  const bt = 0.001, bs = 0.001;
  const outer = roundedRectShape(2 * B.halfW - 2 * bs, (B.y1 - B.y0) - 2 * bs, 0.006, 0, (B.y0 + B.y1) / 2);
  // opening in the bezel (slightly bigger than the tray opening: the bevel narrows it by `bs`)
  outer.holes.push(roundedRectHole(2 * DOOR.halfWidth + 2 * bs, (DOOR.hingeY - DOOR.bottomY) + 2 * bs, 0.0015, 0, (DOOR.bottomY + DOOR.hingeY) / 2));
  const bezelG = new THREE.ExtrudeGeometry(outer, { depth: (B.z1 - B.z0) - 2 * bt, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: 3, curveSegments: 8 });
  bezelG.translate(0, 0, B.z0 + bt);
  geos.push(bezelG);
  fixed.add(mesh(bezelG, mats.chromeSatin, { name: 'doorBezel' }));
  for (const sx of [-1, 1]) fixed.add(screws.make(new THREE.Vector3(sx * 0.047, 0.1265, B.z1)));
  // fixed hinge knuckles at both ends
  const knG = new THREE.CylinderGeometry(0.0036, 0.0036, 0.0046, 20);
  knG.rotateZ(Math.PI / 2);
  geos.push(knG);
  for (const sx of [-1, 1]) {
    const k = mesh(knG, mats.chrome, { name: 'hingeKnuckle' });
    k.position.set(sx * 0.0553, DOOR_PIVOT.y, DOOR_PIVOT.z - 0.0004);
    fixed.add(k);
  }

  // flap (in a pivot group; rotation.x = −t·maxOpen swings it outward/up)
  const pivot = new THREE.Group(); pivot.name = 'doorPivot';
  pivot.position.copy(DOOR_PIVOT);
  const fw = 0.0525, ft = 0.0032;
  // Side profile of the bent flap (z outward, y down from the hinge): flat upper half, lower half
  // bent outward into a shallow scoop with a curled finger lip — like the cast flap in the reference.
  const centre = filletPolyline([[0, -0.0010], [0, -0.0430, 0.010], [0.0070, -0.0735, 0.004], [0.0118, -0.0782]], { segs: 6 });
  const off = (sgn) => centre.map((p, i) => {
    const a = centre[Math.max(0, i - 1)], b = centre[Math.min(centre.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tx, ty); tx /= l; ty /= l;
    return [p[0] - sgn * ty * (ft / 2), p[1] + sgn * tx * (ft / 2)];   // p ± (t/2)·n, n = (−ty, tx) points outward
  });
  const front = off(1), back = off(-1);
  const fs = new THREE.Shape();
  front.forEach(([z, y], i) => (i ? fs.lineTo(z, y) : fs.moveTo(z, y)));
  for (let i = back.length - 1; i >= 0; i--) fs.lineTo(back[i][0], back[i][1]);
  const fbv = 0.0007;
  const flapG = new THREE.ExtrudeGeometry(fs, { depth: 2 * fw - 2 * fbv, bevelEnabled: true, bevelThickness: fbv, bevelSize: fbv * 0.6, bevelSegments: 2, curveSegments: 4 });
  flapG.rotateY(-Math.PI / 2);            // shape (z, y, depth) → world (−depth, y, z)
  flapG.translate(fw - fbv, 0, 0);
  flapG.computeVertexNormals();
  geos.push(flapG);
  pivot.add(mesh(flapG, mats.chromeDoor, { name: 'doorFlap' }));
  // embossed panel on the flat upper half
  const emb = roundedRectShape(0.078, 0.030, 0.005, 0, -0.0235);
  const embG = new THREE.ExtrudeGeometry(emb, { depth: 0.0003, bevelEnabled: true, bevelThickness: 0.0006, bevelSize: 0.0012, bevelSegments: 3, curveSegments: 8 });
  embG.translate(0, 0, ft / 2 + 0.0004);
  geos.push(embG);
  pivot.add(mesh(embG, mats.chrome, { name: 'doorEmboss' }));
  // hinge barrel (rotates with the flap)
  const barG = new THREE.CylinderGeometry(0.0032, 0.0032, 2 * fw - 0.0008, 24);
  barG.rotateZ(Math.PI / 2);
  geos.push(barG);
  pivot.add(mesh(barG, mats.chromeDoor, { name: 'doorBarrel' }));
  return { fixed, pivot, geos };
}

// ── coin-mech plate, crank handle, coin slot, price label ───────────────────────────────
export function buildCrank(mats, q) {
  const geos = [];
  const [cx, cy, cz] = CRANK.center;
  const plate = new THREE.Group(); plate.name = 'crankPlate';
  plate.position.set(cx, cy, cz);
  const R = CRANK.plateRadius;
  // polished rim bead
  const rim = filletPolyline([[R - 0.0095, 0.0000], [R, 0.0000, 0.0008], [R + 0.0002, 0.0042, 0.0022], [R - 0.0040, 0.0080, 0.0022], [R - 0.0082, 0.0056, 0.001], [R - 0.0095, 0.0047]], { closed: true, segs: 5 });
  const rimG = latheZ(rim, q.lathe);
  geos.push(rimG);
  plate.add(mesh(rimG, mats.chrome, { name: 'plateRim' }));
  // satin face, very slightly domed (planar UVs for the stipple texture)
  const faceR = R - 0.0088;
  const faceG = new THREE.RingGeometry(0.0150, faceR, q.lathe, 6);
  const fp = faceG.getAttribute('position');
  const fuv = faceG.getAttribute('uv');
  for (let i = 0; i < fp.count; i++) {
    const r = Math.hypot(fp.getX(i), fp.getY(i));
    fp.setZ(i, 0.0046 + 0.0014 * (1 - (r / faceR) ** 2));
    fuv.setXY(i, fp.getX(i), fp.getY(i));             // metres, like the extruded satin parts
  }
  faceG.computeVertexNormals();
  geos.push(faceG);
  plate.add(mesh(faceG, mats.chromeSatin, { name: 'plateFace' }));
  // backing disc (closes the plate against the body; also gives the shadow caster a solid)
  const backG = new THREE.CircleGeometry(R - 0.009, q.lathe);
  backG.translate(0, 0, 0.0004);
  geos.push(backG);
  plate.add(mesh(backG, mats.steelDark, { cast: false, name: 'plateBack' }));
  // stationary bearing ring around the shaft
  const brg = filletPolyline([[0.0140, 0.0040], [0.0245, 0.0040, 0.0006], [0.0246, 0.0078, 0.002], [0.0200, 0.0112, 0.002], [0.0140, 0.0106]], { closed: true, segs: 5 });
  const brgG = latheZ(brg, q.lathe);
  geos.push(brgG);
  plate.add(mesh(brgG, mats.chrome, { name: 'bearing' }));
  // price plaque «100» under the hub
  const lw = 0.0250, lh = 0.0094, ly = -0.0405;
  const frameS = roundedRectShape(lw + 0.0034, lh + 0.0034, 0.0022, 0, ly);
  frameS.holes.push(roundedRectHole(lw, lh, 0.0012, 0, ly));
  const frameG = new THREE.ExtrudeGeometry(frameS, { depth: 0.0004, bevelEnabled: true, bevelThickness: 0.0004, bevelSize: 0.0004, bevelSegments: 2, curveSegments: 6 });
  frameG.translate(0, 0, 0.0054);
  geos.push(frameG);
  plate.add(mesh(frameG, mats.chrome, { cast: false, name: 'priceFrame' }));
  const labelG = new THREE.PlaneGeometry(lw + 0.0006, lh + 0.0006);
  labelG.translate(0, ly, 0.0058);
  geos.push(labelG);
  plate.add(mesh(labelG, mats.priceLabel, { cast: false, name: 'priceLabel' }));

  // rotating handle: shaft + chunky wing lever + domed knob (all within handleMaxRadius, depth handleDepth)
  const handle = new THREE.Group(); handle.name = 'crankHandle';
  handle.position.set(cx, cy, cz);
  const D = CRANK.handleDepth;
  const shaftG = new THREE.CylinderGeometry(0.0125, 0.0125, 0.016, 32);
  shaftG.rotateX(Math.PI / 2); shaftG.translate(0, 0, 0.010 + 0.008);
  geos.push(shaftG);
  handle.add(mesh(shaftG, mats.chromeHandle, { name: 'shaft' }));
  // wing outline (bow-tie with rounded ends), bevelled for a cast, chunky look
  const ex = 0.0345, er = 0.0100, waist = 0.0068, bev = 0.0028;
  const ws = new THREE.Shape();
  ws.moveTo(ex, -er);
  ws.absarc(ex, 0, er, -Math.PI / 2, Math.PI / 2, false);
  ws.quadraticCurveTo(0.012, waist, 0, waist);
  ws.quadraticCurveTo(-0.012, waist, -ex, er);
  ws.absarc(-ex, 0, er, Math.PI / 2, Math.PI * 1.5, false);
  ws.quadraticCurveTo(-0.012, -waist, 0, -waist);
  ws.quadraticCurveTo(0.012, -waist, ex, -er);
  const wingDepth = 0.0090;
  const wingG = new THREE.ExtrudeGeometry(ws, { depth: wingDepth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: q.bevel, curveSegments: 24 });
  wingG.translate(0, 0, 0.0245 + bev);
  geos.push(wingG);
  handle.add(mesh(wingG, mats.chromeHandle, { name: 'wing' }));
  // knob: lathe around Z, domed to exactly handleDepth
  // knob: a flattish domed boss (not a ball) with a turned groove, like the reference handle
  const kr = 0.0186, kb = 0.0455, kh = D - kb;
  const knob = [[0, 0.0200], [0.0172, 0.0200, 0.0015], [0.0190, 0.0300, 0.0030], [0.0190, 0.0405, 0.0008],
    [0.0176, 0.0418, 0.0004], [0.0188, 0.0432, 0.0008], [kr, kb - 0.0006, 0.0025]];
  for (let i = 1; i <= 14; i++) { const t = (i / 14) * (Math.PI / 2); knob.push([kr * Math.cos(t), kb + kh * Math.sin(t)]); }
  const knobG = latheZ(filletPolyline(knob, { segs: 5 }), q.lathe);
  geos.push(knobG);
  handle.add(mesh(knobG, mats.chromeHandle, { name: 'knob' }));

  return { plate, handle, geos };
}

export function buildCoinSlot(mats) {
  const geos = [];
  const [x, y, z] = COIN_SLOT.center;
  const group = new THREE.Group(); group.name = 'coinSlot';
  group.position.set(x, y, z);
  const bt = 0.0010, bs = 0.0010;
  const s = roundedRectShape(COIN_SLOT.plateWidth - 2 * bs, COIN_SLOT.plateHeight - 2 * bs, 0.007);
  // chamfered entry: the bevel narrows the slot from (w + 2·bs) at the face to w in the middle
  s.holes.push(roundedRectHole(COIN_SLOT.slotWidth + 2 * bs, COIN_SLOT.slotHeight + 2 * bs, 0.0012));
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.004 - 2 * bt, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: 3, curveSegments: 10 });
  g.translate(0, 0, bt);
  geos.push(g);
  group.add(mesh(g, mats.chromeCoin, { name: 'coinPlate' }));
  // dark inside of the slot
  const blk = new THREE.PlaneGeometry(COIN_SLOT.slotWidth + 0.004, COIN_SLOT.slotHeight + 0.004);
  blk.translate(0, 0, 0.0003);
  geos.push(blk);
  group.add(mesh(blk, mats.blackSlot, { cast: false, receive: false, name: 'slotDark' }));
  // coin (shown by setCoinInserted): brass disc standing in the slot, only its rim is visible
  const coinR = 0.0115;
  const coinG = new THREE.CylinderGeometry(coinR, coinR, 0.0018, 40);
  coinG.rotateZ(Math.PI / 2);
  coinG.translate(0, 0, 0.0028 - coinR);
  geos.push(coinG);
  const coin = mesh(coinG, mats.brass, { cast: false, name: 'coin' });
  coin.visible = false;
  group.add(coin);
  return { group, coin, geos };
}

// ── lid on top of the globe ──────────────────────────────────────────────────────────────
// Visual lid proportions follow the reference photos (a wide pan-shaped cap ≈ 0.5 × globe diameter).
// LID.radius / LID.baseY in config describe the physics cap region; the visual flange is wider and
// rests on the glass lower down, while the knob top is exactly at LID.baseY + LID.height.
export const LID_VIS = { flangeR: 0.087, bandR: 0.0775 };
export function buildLid(mats, q) {
  const geos = [];
  const group = new THREE.Group(); group.name = 'lid';
  const FR = LID_VIS.flangeR, BR = LID_VIS.bandR, top = LID.baseY + LID.height;
  const gy = glassTopY(FR - 0.003);                     // where the flange rests on the glass
  // underside (dull, it is only seen through the glass) — follows the glass 0.4 mm above it
  const under = [];
  for (let r = FR - 0.0035; r > 0.0005; r -= 0.008) under.push([r, glassTopY(r) + 0.0004]);
  under.push([0, glassTopY(0) + 0.0004]);
  const underG = latheFrom(under.reverse(), q.lathe);       // axis → rim so the normals face down
  // shell: rolled flange → short band → ridge → step → domed top → knob on a neck
  const yBand0 = gy + 0.0078, yRidge = yBand0 + 0.0125;
  const pts = [[FR - 0.0035, glassTopY(FR - 0.0035) + 0.0002],
    [FR + 0.0005, gy + 0.0012, 0.0012], [FR + 0.0002, gy + 0.0040, 0.0012], [BR + 0.0030, gy + 0.0052, 0.0015],
    [BR, yBand0, 0.0020], [BR - 0.0004, yRidge - 0.0012, 0.0010], [BR + 0.0016, yRidge, 0.0010], [BR + 0.0008, yRidge + 0.0026, 0.0010],
    [BR - 0.0042, yRidge + 0.0032, 0.0012], [BR - 0.0046, yRidge + 0.0050, 0.0012]];
  const yd0 = yRidge + 0.0050, kr = 0.0062, kc = top - kr, domeTop = kc - 0.0035;
  for (let i = 1; i <= 12; i++) { const t = i / 12; pts.push([(BR - 0.0050) * (1 - t) + 0.0075 * t, yd0 + (domeTop - yd0) * Math.sin((t * Math.PI) / 2)]); }
  // knob ball sitting on the dome (starts just above the dome surface)
  for (let i = 0; i <= 12; i++) { const a = -0.5 + (i / 12) * (Math.PI / 2 + 0.5); pts.push([kr * Math.cos(a), kc + kr * Math.sin(a)]); }
  pts[pts.length - 1][0] = 0;
  const lidG = latheFrom(filletPolyline(pts, { segs: 4 }), q.lathe);
  geos.push(lidG, underG);
  group.add(mesh(lidG, mats.chrome, { name: 'lidShell' }));
  group.add(mesh(underG, mats.steelDark, { cast: false, name: 'lidUnderside' }));
  // keyhole escutcheon on the band front
  const ky = (yBand0 + yRidge) / 2 - 0.0004;
  const escG = latheZ(filletPolyline([[0, 0], [0.0050, 0, 0.0004], [0.0050, 0.0010, 0.0006], [0.0041, 0.0016, 0.0004], [0, 0.0016]], { segs: 3 }), 32);
  escG.translate(0, 0, BR - 0.0007);
  geos.push(escG);
  const esc = mesh(escG, mats.chrome, { cast: false, name: 'lidKeyEscutcheon' });
  esc.position.y = ky;
  group.add(esc);
  const kz = BR - 0.0007 + 0.0016 + 0.00006;
  const khC = new THREE.CircleGeometry(0.0012, 20); khC.translate(0, 0.0006, kz);
  const khS = new THREE.PlaneGeometry(0.0010, 0.0027); khS.translate(0, -0.0010, kz);
  geos.push(khC, khS);
  for (const g of [khC, khS]) { const m = mesh(g, mats.blackSlot, { cast: false, receive: false, name: 'keyhole' }); m.position.y = ky; group.add(m); }
  return { group, geos };
}
