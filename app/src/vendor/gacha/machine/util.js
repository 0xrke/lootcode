// Small geometry / noise helpers used by the machine builders.
import * as THREE from 'three';

/**
 * Turn a polyline with per-corner fillet radii into a smooth polyline.
 * pts: [[x, y, r?], ...]  (r = fillet radius at that corner, 0/undefined = sharp)
 * closed: whether the polyline wraps around.  segs: arc segments per 90°.
 * Returns an array of [x, y].
 */
export function filletPolyline(pts, { closed = false, segs = 6 } = {}) {
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x, y, r = 0] = pts[i];
    const hasPrev = closed || i > 0, hasNext = closed || i < n - 1;
    if (!r || !hasPrev || !hasNext) { out.push([x, y]); continue; }
    const p0 = pts[(i - 1 + n) % n], p2 = pts[(i + 1) % n];
    let ax = p0[0] - x, ay = p0[1] - y, bx = p2[0] - x, by = p2[1] - y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    ax /= la; ay /= la; bx /= lb; by /= lb;
    const cos = Math.min(1, Math.max(-1, ax * bx + ay * by));
    const ang = Math.acos(cos);                       // interior angle at the corner
    if (ang < 1e-3 || Math.PI - ang < 1e-3) { out.push([x, y]); continue; }
    let t = r / Math.tan(ang / 2);
    t = Math.min(t, la * 0.5, lb * 0.5);              // keep it inside the neighbouring segments
    const rr = t * Math.tan(ang / 2);
    const sx = x + ax * t, sy = y + ay * t;           // tangent point on incoming segment
    const ex = x + bx * t, ey = y + by * t;           // tangent point on outgoing segment
    let mx = ax + bx, my = ay + by; const ml = Math.hypot(mx, my); mx /= ml; my /= ml;
    const d = rr / Math.sin(ang / 2);
    const cx = x + mx * d, cy = y + my * d;           // arc centre on the bisector
    let a0 = Math.atan2(sy - cy, sx - cx), a1 = Math.atan2(ey - cy, ex - cx);
    let da = a1 - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const steps = Math.max(2, Math.ceil((Math.abs(da) / (Math.PI / 2)) * segs));
    for (let s = 0; s <= steps; s++) {
      const a = a0 + (da * s) / steps;
      out.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
    }
  }
  return out;
}

/** LatheGeometry (axis +Y) from [[r, y], ...]. */
export function latheFrom(points, segments = 64, phiStart = 0, phiLength = Math.PI * 2) {
  const v = points.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y));
  return new THREE.LatheGeometry(v, segments, phiStart, phiLength);
}

/** Rounded rectangle THREE.Shape centred at (cx, cy). */
export function roundedRectShape(w, h, r, cx = 0, cy = 0, ShapeClass = THREE.Shape) {
  const s = new ShapeClass();
  const x0 = cx - w / 2, y0 = cy - h / 2, x1 = cx + w / 2, y1 = cy + h / 2;
  r = Math.min(r, w / 2, h / 2);
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0); s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r); s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

/** Rounded-rect path (for holes), wound clockwise. */
export function roundedRectHole(w, h, r, cx = 0, cy = 0) {
  const p = new THREE.Path();
  const x0 = cx - w / 2, y0 = cy - h / 2, x1 = cx + w / 2, y1 = cy + h / 2;
  r = Math.min(r, w / 2, h / 2);
  if (r <= 0) { p.moveTo(x0, y0); p.lineTo(x0, y1); p.lineTo(x1, y1); p.lineTo(x1, y0); p.lineTo(x0, y0); return p; }
  p.moveTo(x0 + r, y0);
  p.quadraticCurveTo(x0, y0, x0, y0 + r); p.lineTo(x0, y1 - r);
  p.quadraticCurveTo(x0, y1, x0 + r, y1); p.lineTo(x1 - r, y1);
  p.quadraticCurveTo(x1, y1, x1, y1 - r); p.lineTo(x1, y0 + r);
  p.quadraticCurveTo(x1, y0, x1 - r, y0); p.lineTo(x0 + r, y0);
  return p;
}

/** Circle path for holes. */
export function circleHole(cx, cy, r, segs = 32) {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, true);
  return p;
}

// ── Noise ────────────────────────────────────────────────────────────────────
/**
 * Periodic value-noise fBm field (w × h Float32Array, roughly in [-1, 1]).
 * Periodic in both axes so textures can wrap (the body seam is at u = 0/1).
 */
export function fbmField(w, h, rng, { cellsX = 8, cellsY = 4, octaves = 4, gain = 0.5 } = {}) {
  const out = new Float32Array(w * h);
  let amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    const gx = cellsX << o, gy = cellsY << o;
    const grid = new Float32Array(gx * gy);
    for (let i = 0; i < grid.length; i++) grid[i] = rng() * 2 - 1;
    for (let j = 0; j < h; j++) {
      const fy = (j / h) * gy; const iy = Math.floor(fy); let ty = fy - iy; ty = ty * ty * (3 - 2 * ty);
      const y0 = (iy % gy) * gx, y1 = ((iy + 1) % gy) * gx;
      for (let i = 0; i < w; i++) {
        const fx = (i / w) * gx; const ix = Math.floor(fx); let tx = fx - ix; tx = tx * tx * (3 - 2 * tx);
        const x0 = ix % gx, x1 = (ix + 1) % gx;
        const a = grid[y0 + x0], b = grid[y0 + x1], c = grid[y1 + x0], d = grid[y1 + x1];
        out[j * w + i] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty);
      }
    }
    norm += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

/** Bilinear sample of a periodic field at normalised (u, v). */
export function sampleField(field, w, h, u, v) {
  const fx = (((u % 1) + 1) % 1) * w - 0.5, fy = (((v % 1) + 1) % 1) * h - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const x0 = ((ix % w) + w) % w, x1 = (x0 + 1) % w, y0 = ((iy % h) + h) % h, y1 = (y0 + 1) % h;
  const a = field[y0 * w + x0], b = field[y0 * w + x1], c = field[y1 * w + x0], d = field[y1 * w + x1];
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

/** Make a canvas (DOM or Offscreen). */
export function makeCanvas(w, h) {
  if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  return new OffscreenCanvas(w, h);
}
