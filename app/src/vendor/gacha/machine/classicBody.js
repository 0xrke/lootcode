// ─────────────────────────────────────────────────────────────────────────────
// Classic cast-metal gumball body (visual only; createMachine({ bodyStyle: 'classic' })).
//
// Replaces the boxy cabinet with a lathed, rounded body (flared foot, gentle waist, narrow neck under the
// globe), a raised chrome coin-mech plate on the front and a curved enamel name badge under the globe.
// All functional parts keep their config positions: the mech plate's FRONT FACE is the old front plane
// (DOOR_BEZEL.z0 ≈ BODY.frontZ), so crank plate, door bezel/flap, tray and pick proxies mount unchanged.
// Physics never sees the body shell (capsules only touch globe / wheel / chute / tray / door).
//
// Also: buildPedestal() — column on a stepped base for the tall "pedestal" model (style.size 3).
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { DOOR, CRANK } from '../config.js';
import { latheFrom, roundedRectShape, roundedRectHole } from './util.js';
import { DOOR_BEZEL } from './parts.js';

// front plane where the bezel/crank sit; the mech plate face is flush with it
const FRONT_Z = DOOR_BEZEL.z0;

// body silhouette: radius r(y) of the casting (y: 0 → 0.2965, where the collar shoulder takes over)
function bodyProfile() {
  const p = [];
  p.push([0, 0], [0.150, 0], [0.163, 0.0006]);
  // rounded foot ring
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * Math.PI; p.push([0.1655 + 0.0058 * Math.cos(a), 0.0058 + 0.0058 * Math.sin(a)]); }
  // small step, then a concave cove up into the waist
  p.push([0.1615, 0.0128], [0.1585, 0.0142]);
  for (let i = 1; i <= 10; i++) { const t = i / 10; p.push([0.1385 + 0.0200 * (1 - t) ** 2, 0.0142 + 0.0158 * t]); }
  // waist → neck: slow taper, then a straight neck under the badge
  for (let i = 1; i <= 24; i++) { const t = i / 24; p.push([0.1240 + 0.0145 * (1 - t) ** 1.6, 0.030 + 0.205 * t]); }
  // fine sampling of the straight part (the tray window is cut by triangle, see cutWindow)
  for (let y = 0.240; y <= 0.2885; y += 0.006) p.push([0.1240, y]);
  // neck bead under the collar shoulder
  p.push([0.1250, 0.2915], [0.1262, 0.2945], [0.1250, 0.2965], [0.1120, 0.2965]);
  return p;
}

/** Drop the shell triangles inside a front window (they would hide the tray seen through the door). */
function cutWindow(geo, { x, y0, y1 }) {
  const pos = geo.getAttribute('position');
  const idx = geo.getIndex();
  const keep = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    let inside = 0;
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(pos, idx.getX(i + k));
      if (v.z > 0 && Math.abs(v.x) < x && v.y > y0 && v.y < y1) inside++;
    }
    if (inside < 3) keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
  }
  geo.setIndex(keep);
  return geo;
}

/**
 * @param {object} mats   createMaterials() set (paintPlain = recolourable body paint, chrome, chromeSatin…)
 * @param {object} q      tessellation preset ({ lathe })
 * @returns {{ group, geos, badge: THREE.Mesh, badgeUV: {w,h} }}
 */
export function buildClassicBody(mats, q) {
  const group = new THREE.Group(); group.name = 'classicBody';
  const geos = [];
  const add = (g, m, name, { cast = true, receive = true } = {}) => {
    geos.push(g); const o = new THREE.Mesh(g, m); o.name = name; o.castShadow = cast; o.receiveShadow = receive; group.add(o); return o;
  };

  // ── cast body shell (seam at the back) ──
  const segs = Math.max(96, q.lathe * 2);
  const shell = latheFrom(bodyProfile(), segs, Math.PI, Math.PI * 2);
  // window behind the mech plate's door opening (hidden by the plate around it)
  cutWindow(shell, { x: DOOR.halfWidth + 0.010, y0: DOOR.bottomY - 0.006, y1: DOOR.hingeY + 0.008 });
  shell.computeVertexNormals();
  add(shell, mats.paintPlain, 'bodyShell');

  // ── raised coin-mech plate: rounded rectangle block, face flush with the front plane, door opening ──
  const P = { halfW: 0.071, y0: 0.0215, y1: 0.2575, r: 0.016, back: 0.094 };
  const outer = roundedRectShape(2 * P.halfW, P.y1 - P.y0, P.r, 0, (P.y0 + P.y1) / 2);
  outer.holes.push(roundedRectHole(2 * DOOR.halfWidth + 0.003, (DOOR.hingeY - DOOR.bottomY) + 0.003, 0.003, 0, (DOOR.bottomY + DOOR.hingeY) / 2));
  const bev = 0.0035;
  const plateG = new THREE.ExtrudeGeometry(outer, { depth: FRONT_Z - P.back - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 4, curveSegments: 10 });
  plateG.translate(0, 0, P.back + bev);
  // planar UVs in metres for the satin stipple
  add(plateG, mats.chromeSatin, 'mechPlate');
  // satin inset panel behind the crank (between bezel top and plate top) — reads as the cast mech face
  const inset = roundedRectShape(2 * P.halfW - 0.016, (P.y1 - 0.008) - (DOOR_BEZEL.y1 + 0.004), 0.009, 0, (P.y1 - 0.008 + DOOR_BEZEL.y1 + 0.004) / 2);
  const insetG = new THREE.ExtrudeGeometry(inset, { depth: 0.0004, bevelEnabled: true, bevelThickness: 0.0005, bevelSize: 0.0008, bevelSegments: 2, curveSegments: 8 });
  insetG.translate(0, 0, FRONT_Z + 0.0004);
  add(insetG, mats.chrome, 'mechInset', { cast: false });
  // four corner screws on the plate
  const screwG = new THREE.SphereGeometry(0.0034, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  screwG.rotateX(Math.PI / 2);
  geos.push(screwG);
  for (const [sx, sy] of [[-1, P.y1 - 0.011], [1, P.y1 - 0.011], [-1, P.y0 + 0.011], [1, P.y0 + 0.011]]) {
    const s = new THREE.Mesh(screwG, mats.chrome); s.position.set(sx * (P.halfW - 0.010), sy, FRONT_Z + bev * 0.3); s.name = 'mechScrew'; group.add(s);
  }

  // ── curved name badge on the neck (enamel face + polished frame), above the mech plate ──
  const R = 0.1240;
  const bY0 = P.y1 + 0.0025, bY1 = 0.2955, half = 0.66;                 // ±38° of arc
  const frameG = new THREE.CylinderGeometry(R + 0.0032, R + 0.0032, bY1 - bY0, 64, 1, false, -half, 2 * half);
  frameG.translate(0, (bY0 + bY1) / 2, 0);
  add(frameG, mats.chrome, 'badgeFrame');
  const fh = (bY1 - bY0) - 0.0045, fhalf = half - 0.022;
  const faceG = new THREE.CylinderGeometry(R + 0.0042, R + 0.0042, fh, 64, 1, true, -fhalf, 2 * fhalf);
  faceG.translate(0, (bY0 + bY1) / 2, 0);
  const badge = add(faceG, mats.priceLabel, 'nameBadge', { cast: false });
  const badgeUV = { w: 2 * fhalf * (R + 0.0042), h: fh };                // metres (for the texture aspect)

  return { group, geos, badge, badgeUV };
}

/**
 * Tall pedestal under the machine (Gold Rush style): stepped round base, fluted column, collar plate.
 * Built from y = -height (floor) to y = 0 (machine foot). Uses paintPlain (body colour) + chrome trims.
 */
export function buildPedestal(mats, q, height = 0.32) {
  const group = new THREE.Group(); group.name = 'pedestal';
  const geos = [];
  const segs = Math.max(64, q.lathe);
  const add = (g, m, name) => { geos.push(g); const o = new THREE.Mesh(g, m); o.name = name; o.castShadow = true; o.receiveShadow = true; group.add(o); return o; };
  const H = height;
  // stepped base (painted) with chrome bands
  const base = [[0, -H], [0.205, -H], [0.209, -H + 0.004], [0.209, -H + 0.024], [0.205, -H + 0.028], [0.180, -H + 0.030],
    [0.176, -H + 0.034], [0.176, -H + 0.052], [0.170, -H + 0.056], [0.120, -H + 0.060], [0.0, -H + 0.060]];
  add(latheFrom(base, segs), mats.paintPlain, 'pedestalBase');
  const band = [[0.2095, -H + 0.0255], [0.2115, -H + 0.0275], [0.2115, -H + 0.0305], [0.1815, -H + 0.0315], [0.1795, -H + 0.0295], [0.2055, -H + 0.0285]];
  add(latheFrom(band, segs), mats.chrome, 'pedestalBand');
  // column: slight entasis, flared to a capital under the machine foot
  const col = [[0.0, -H + 0.058]];
  const n = 20, c0 = -H + 0.058, c1 = -0.03;
  for (let i = 0; i <= n; i++) { const t = i / n; col.push([0.112 - 0.014 * t + 0.006 * Math.sin(Math.PI * t), c0 + (c1 - c0) * t]); }
  for (let i = 1; i <= 8; i++) { const t = i / 8; col.push([0.098 + 0.070 * (1 - Math.cos(t * Math.PI / 2)) ** 1.2, c1 + 0.024 * Math.sin(t * Math.PI / 2)]); }
  col.push([0.168, -0.004], [0.168, 0], [0, 0]);
  add(latheFrom(col, segs), mats.paintPlain, 'pedestalColumn');
  // chrome rings at the column foot and under the capital
  for (const y of [-H + 0.066, c1 - 0.006]) {
    const g = new THREE.TorusGeometry(y < -0.1 ? 0.113 : 0.0995, 0.0045, 12, segs); g.rotateX(Math.PI / 2); g.translate(0, y, 0);
    add(g, mats.chrome, 'pedestalRing');
  }
  return { group, geos };
}
