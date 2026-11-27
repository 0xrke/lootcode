// Cast-metal cabinet: a lofted rounded-rectangle shell with a foot plinth, a cove flare,
// a slight taper towards the top (sides only — the FRONT stays vertical at BODY.frontZ so the
// crank plate / coin slot / door mount flush), a filleted top edge and a flat top deck under the collar.
//
// UV layout (shared with the procedural paint textures in textures.js):
//   u ∈ [0,1]   : position around the perimeter, measured on a reference section (seam = back centre)
//   v ∈ [0,VB]  : body sides, v = VB · y / BODY.height
//   v ∈ [VC0,1] : top deck, v = 1 at the collar footprint, decreasing with distance from it
import * as THREE from 'three';
import { BODY, DOOR } from '../config.js';

export const FOOT_H = 0.003;                 // rubber feet height; the casting starts above them
export const VB = 0.86;                      // v range used by the body sides
export const VC0 = 0.88;                     // v at the outer edge of the top deck region
export const DECK_INNER_R = 0.128;           // inner edge of the top deck (hidden under the collar)
export const DECK_FADE = 0.075;              // metres of deck distance mapped onto [VC0, 1]

// Body shape parameters (local to the machine module; BODY.* gives the nominal box).
export const SHAPE = {
  hz: BODY.depth / 2,                        // half depth (front at +hz = BODY.frontZ)
  r0: BODY.cornerRadius,
  hwBottom: BODY.width / 2 + 0.001,          // 0.151 at the plinth top
  hwTop: BODY.width / 2 - 0.010,             // 0.140 under the shoulder (collar r = 0.135 still fits)
  yTaper0: 0.0305, yTaper1: 0.292,
  plinth: 0.012,                             // how far the foot band sticks out
  topFillet: 0.008,
};

export function hw0(y) {
  const { hwBottom, hwTop, yTaper0, yTaper1 } = SHAPE;
  if (y <= yTaper0) return hwBottom;
  if (y >= yTaper1) return hwTop;
  return hwBottom + ((hwTop - hwBottom) * (y - yTaper0)) / (yTaper1 - yTaper0);
}

/** Profile rows: [{ y, d }] where d = outward offset of the rounded-rect section. */
function profileRows(q) {
  const rows = [];
  const P = SHAPE.plinth;
  // underside edge round + foot band
  rows.push({ y: FOOT_H, d: P - 0.0028 }, { y: FOOT_H + 0.0005, d: P - 0.0012 }, { y: FOOT_H + 0.0014, d: P - 0.0003 },
    { y: FOOT_H + 0.003, d: P });
  rows.push({ y: 0.0125, d: P });
  // round-over on top of the band
  rows.push({ y: 0.0133, d: P - 0.0004 }, { y: 0.0140, d: P - 0.0013 });
  // elliptical cove (concave) flaring into the vertical wall
  const y0 = 0.0145, Ry = SHAPE.yTaper0 - y0, Rd = P - 0.002;
  const nc = q.coveSteps;
  for (let i = 0; i <= nc; i++) {
    const th = (i / nc) * (Math.PI / 2);
    rows.push({ y: y0 + Ry * (1 - Math.cos(th)), d: Rd * (1 - Math.sin(th)) });
  }
  // straight (tapered) wall — rows at the door opening edges must exist exactly
  for (const y of [0.035, 0.06, DOOR.hingeY - 0.025, DOOR.hingeY, 0.135, 0.16, 0.185, 0.21, 0.235, 0.26]) rows.push({ y, d: 0 });
  // top fillet
  const rt = SHAPE.topFillet, nf = q.filletSteps;
  for (let i = 0; i <= nf; i++) {
    const th = (i / nf) * (Math.PI / 2);
    rows.push({ y: SHAPE.yTaper1 + rt * Math.sin(th), d: -rt * (1 - Math.cos(th)) });
  }
  rows.sort((a, b) => a.y - b.y);
  return rows.filter((r, i) => i === 0 || r.y - rows[i - 1].y > 1e-6);
}

/**
 * Column descriptors around the perimeter. Each returns (x, z, nx, nz) for a section (hw, hz, r).
 * Order: back centre → back-right corner → right side → front-right corner → front (+x → −x)
 *        → front-left corner → left side → back-left corner → back centre (seam duplicate).
 */
function columns(q) {
  const cols = [];
  const corner = (cxs, czs, a0) => {
    for (let i = 0; i < q.cornerSegs; i++) {
      const a = a0 + (i / q.cornerSegs) * (Math.PI / 2);
      cols.push({ seg: 'corner', f: (hw, hz, r) => [cxs * (hw - r) + r * Math.cos(a), czs * (hz - r) + r * Math.sin(a), Math.cos(a), Math.sin(a)] });
    }
  };
  const nb = q.backSegs, ns = q.sideSegs;
  for (let i = 0; i < nb; i++) { const t = i / nb; cols.push({ seg: 'back', f: (hw, hz, r) => [t * (hw - r), -hz, 0, -1] }); }
  corner(1, -1, -Math.PI / 2);
  for (let i = 0; i < ns; i++) { const t = i / ns; cols.push({ seg: 'right', f: (hw, hz, r) => [hw, -(hz - r) + t * 2 * (hz - r), 1, 0] }); }
  corner(1, 1, 0);
  // front: outer column moves with the taper; inner columns are at fixed x so the door opening
  // (|x| ≤ DOOR.halfWidth) is cut exactly along mesh lines.
  cols.push({ seg: 'front', f: (hw, hz, r) => [hw - r, hz, 0, 1] });
  const fx = [];
  for (let x = 0.10; x > -0.1001; x -= 0.025) fx.push(+x.toFixed(4));
  for (const x of fx) cols.push({ seg: 'front', x, f: (hw, hz) => [x, hz, 0, 1] });
  cols.push({ seg: 'front', f: (hw, hz, r) => [-(hw - r), hz, 0, 1] });
  // (the next corner starts exactly at that point, so drop the duplicate by starting the corner at i=1)
  cols.pop();
  corner(-1, 1, Math.PI / 2);
  for (let i = 0; i < ns; i++) { const t = i / ns; cols.push({ seg: 'left', f: (hw, hz, r) => [-hw, (hz - r) - t * 2 * (hz - r), -1, 0] }); }
  corner(-1, -1, Math.PI);
  for (let i = 0; i <= nb; i++) { const t = 1 - i / nb; cols.push({ seg: 'back', f: (hw, hz, r) => [-t * (hw - r), -hz, 0, -1] }); }
  return cols;
}

/**
 * Builds the body shell geometry.
 * Returns { geometry, uvInfo } — uvInfo lets textures.js convert body positions to texture coords.
 */
export function buildBodyGeometry(quality = 'high') {
  const q = quality === 'low'
    ? { coveSteps: 5, filletSteps: 4, cornerSegs: 6, sideSegs: 6, backSegs: 3 }
    : quality === 'medium'
      ? { coveSteps: 7, filletSteps: 5, cornerSegs: 9, sideSegs: 8, backSegs: 4 }
      : { coveSteps: 9, filletSteps: 7, cornerSegs: 12, sideSegs: 10, backSegs: 5 };
  const rows = profileRows(q);
  const cols = columns(q);
  const nC = cols.length, nR = rows.length;
  const { hz, r0 } = SHAPE;

  // Perimeter parameter u from a reference section (taper bottom).
  const ref = cols.map((c) => c.f(SHAPE.hwBottom, hz, r0));
  const cum = [0];
  for (let i = 1; i < nC; i++) cum.push(cum[i - 1] + Math.hypot(ref[i][0] - ref[i - 1][0], ref[i][1] - ref[i - 1][1]));
  const L = cum[nC - 1];
  const uCol = cum.map((c) => c / L);

  const pos = [], uv = [], idx = [];
  for (let j = 0; j < nR; j++) {
    const { y, d } = rows[j];
    const hw = hw0(y) + d, hzz = hz + d, r = r0 + d;
    for (let i = 0; i < nC; i++) {
      const [x, z] = cols[i].f(hw, hzz, r);
      pos.push(x, y, z);
      uv.push(uCol[i], (VB * y) / BODY.height);
    }
  }
  const inDoor = (i, j) => {
    const c0 = cols[i], c1 = cols[i + 1];
    if (c0.seg !== 'front' || c1.seg !== 'front' || c0.x === undefined || c1.x === undefined) return false;
    const xm = (c0.x + c1.x) / 2, ym = (rows[j].y + rows[j + 1].y) / 2;
    return Math.abs(xm) < DOOR.halfWidth && ym > DOOR.bottomY && ym < DOOR.hingeY;
  };
  for (let j = 0; j < nR - 1; j++) {
    for (let i = 0; i < nC - 1; i++) {
      if (inDoor(i, j)) continue;
      const a = j * nC + i, b = a + 1, c = a + nC, e = c + 1;
      idx.push(a, e, b, a, c, e);           // CCW seen from outside (verified: front normal = +Z)
    }
  }

  // Top deck: annulus from the last row (top of the fillet) to a circle under the collar.
  const top = rows[nR - 1];
  const topBase = pos.length / 3;
  const deckOuter = [];
  for (let i = 0; i < nC; i++) {
    const x = pos[((nR - 1) * nC + i) * 3], z = pos[((nR - 1) * nC + i) * 3 + 2];
    deckOuter.push([x, z]);
  }
  for (let i = 0; i < nC; i++) {
    const [x, z] = deckOuter[i];
    const rr = Math.hypot(x, z);
    const dist = rr - DECK_INNER_R;
    pos.push(x, top.y, z);
    uv.push(uCol[i], 1 - (1 - VC0) * Math.min(1, dist / DECK_FADE));
    const s = DECK_INNER_R / rr;
    pos.push(x * s, top.y, z * s);
    uv.push(uCol[i], 1);
  }
  for (let i = 0; i < nC - 1; i++) {
    const o0 = topBase + i * 2, i0 = o0 + 1, o1 = o0 + 2, i1 = o0 + 3;
    idx.push(o0, i1, o1, o0, i0, i1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Weld normals across the u seam (first/last column share positions).
  const n2 = g.getAttribute('normal');
  for (let j = 0; j < nR; j++) {
    const a = j * nC, b = j * nC + nC - 1;
    const x = n2.getX(a) + n2.getX(b), y = n2.getY(a) + n2.getY(b), z = n2.getZ(a) + n2.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    n2.setXYZ(a, x / l, y / l, z / l); n2.setXYZ(b, x / l, y / l, z / l);
  }
  // Deck normals are exactly +Y.
  for (let k = topBase; k < n2.count; k++) n2.setXYZ(k, 0, 1, 0);
  // Real per-vertex tangents: the derivative-based fallback frame aliases into "dashes" on the
  // flute grooves at grazing angles.
  g.computeTangents();
  g.computeBoundingSphere();

  // Mapping helpers for texture painting -------------------------------------------------
  const segRange = (name, which) => {
    const ids = cols.map((c, i) => (c.seg === name ? i : -1)).filter((i) => i >= 0);
    return which === 'first' ? ids[0] : ids[ids.length - 1];
  };
  const iFront0 = segRange('front', 'first');
  const uFront0 = uCol[iFront0];                       // column at x = +(hw - r)
  const E_ref = SHAPE.hwBottom - r0;
  const iRight0 = cols.findIndex((c) => c.seg === 'right');
  const iLeft0 = cols.findIndex((c) => c.seg === 'left');
  // corners: start/end u
  const cornerRanges = [];
  for (let i = 0; i < nC; i++) {
    if (cols[i].seg === 'corner' && (i === 0 || cols[i - 1].seg !== 'corner')) {
      let k = i; while (k + 1 < nC && cols[k + 1].seg === 'corner') k++;
      cornerRanges.push([uCol[i], uCol[Math.min(k + 1, nC - 1)]]);
    }
  }
  const uvInfo = {
    L, VB, VC0,
    texV: (y) => (VB * y) / BODY.height,
    /** u for a point on the FRONT face with |x| ≤ 0.10 (exact) */
    frontU: (x) => uFront0 + (E_ref - x) / L,
    /** u for a point on the right side face at depth z (runs back → front) */
    rightU: (z) => uCol[iRight0] + (z + (hz - r0)) / L,
    /** u for a point on the left side face at depth z (runs front → back) */
    leftU: (z) => uCol[iLeft0] + ((hz - r0) - z) / L,
    rightEndU: uCol[iRight0] + (2 * (hz - r0)) / L,  // front end of the right side
    leftStartU: uCol[iLeft0],                         // front end of the left side
    rightStartU: uCol[iRight0],                       // back end of the right side
    leftEndU: uCol[iLeft0] + (2 * (hz - r0)) / L,     // back end of the left side
    frontStartU: uFront0,
    frontEndU: uFront0 + (2 * E_ref) / L,
    cornerRanges,
    rows: rows.map((r) => r.y),
  };
  return { geometry: g, uvInfo };
}

/** Flat underside (never really seen, closes the shell for shadows). */
export function buildBodyBottom() {
  const { hz, r0, plinth } = SHAPE;
  const hw = SHAPE.hwBottom + plinth - 0.0028, h = hz + plinth - 0.0028, r = r0 + plinth - 0.0028;
  const s = new THREE.Shape();
  s.moveTo(-hw + r, -h); s.lineTo(hw - r, -h); s.absarc(hw - r, -h + r, r, -Math.PI / 2, 0);
  s.lineTo(hw, h - r); s.absarc(hw - r, h - r, r, 0, Math.PI / 2);
  s.lineTo(-hw + r, h); s.absarc(-hw + r, h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(-hw, -h + r); s.absarc(-hw + r, -h + r, r, Math.PI, Math.PI * 1.5);
  const g = new THREE.ShapeGeometry(s, 6);
  g.rotateX(Math.PI / 2);   // shape (x, y) → (x, 0, y); normal → −Y
  g.translate(0, FOOT_H, 0);
  return g;
}
