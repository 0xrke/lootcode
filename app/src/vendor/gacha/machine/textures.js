// Procedural CanvasTextures for the machine (no external image files).
//  - paint maps for the cast body (albedo, AO+roughness, normal with flutes/orange-peel/chip edges, clearcoat mask)
//  - spun-metal maps for the wheel / base plate / floor ring (concentric turning marks)
//  - satin stipple normal map for the coin-mech plate face
//  - generic fine noise roughness map (chrome micro-variation)
//  - text labels: «100» price plaque and the «КАПСУЛЫ · 100» sticker
import * as THREE from 'three';
import { BODY, COIN_SLOT, CRANK } from '../config.js';
import { makeRng } from '../shared/rng.js';
import { fbmField, sampleField, clamp01, smoothstep, makeCanvas } from './util.js';
import { SHAPE, FOOT_H, VB, VC0 } from './bodyGeometry.js';

// Front-face hardware footprints that leave contact dirt / AO on the paint (machine-local metres).
export const FRONT_DECOR = {
  doorBezel: { halfW: 0.058, y0: 0.029, y1: 0.150 },
  lock: { y: 0.075, z: -0.072, r: 0.0105 },            // on the RIGHT side face
  sticker: { y: 0.188, z: 0.0, w: 0.118, h: 0.066 },    // on the RIGHT side face
  flutesSide: [0.010, 0.017, 0.024],                    // distance from the side face's front/back end
  flutesFront: [0.007, 0.014],                          // distance from the front face's outer end
  fluteY0: 0.046, fluteY1: 0.270, fluteW: 0.0056, fluteDepth: 0.00055,
};

function finishTexture(canvas, { srgb = false, wrap = THREE.ClampToEdgeWrapping, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = wrap;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Paint maps for the body, in the body UV layout (see bodyGeometry.js).
 * Returns { map, ormMap (R = AO, G = roughness), normalMap, clearcoatMap }.
 */
export function makePaintMaps(uvInfo, { size = 2048, seed = 7, base: baseColor = [150, 13, 21] } = {}) {
  const W = size, H = size / 2;
  const rng = makeRng(seed);
  const { L } = uvInfo;
  const pxU = W / L;                         // pixels per metre along u
  const pxV = (H * VB) / BODY.height;        // pixels per metre along y (body region)
  const toPx = (u, y) => [u * W, H - pxV * y];

  // ── chips (canvas paths: R = primer halo, G = bare metal) ───────────────────────────────
  const chipC = makeCanvas(W, H);
  const cc = chipC.getContext('2d');
  cc.fillStyle = '#000'; cc.fillRect(0, 0, W, H);
  const chip = (u, y, rMeters, primerScale = 1.45) => {
    const [cx, cy] = toPx(u, y);
    const n = 7 + Math.floor(rng() * 6);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng() * 0.5;
      const rr = rMeters * (0.45 + rng() * 0.75);
      pts.push([Math.cos(a) * rr * pxU, Math.sin(a) * rr * pxV * (0.6 + rng() * 0.5)]);
    }
    const poly = (s, style) => {
      cc.fillStyle = style; cc.beginPath();
      pts.forEach(([x, y], i) => (i ? cc.lineTo(cx + x * s, cy + y * s) : cc.moveTo(cx + x * s, cy + y * s)));
      cc.closePath(); cc.fill();
    };
    poly(primerScale, 'rgb(255,0,0)');
    if (rng() < 0.8) poly(0.75, 'rgb(255,255,0)');
  };
  // bottom edge of the foot band: chips cluster at the corners and where shoes/boxes hit the front
  for (const [u0, u1] of uvInfo.cornerRanges) {
    const k = 3 + Math.floor(rng() * 4);
    for (let i = 0; i < k; i++) chip(u0 + (u1 - u0) * rng(), FOOT_H + 0.0015 + rng() * 0.009, 0.0006 + rng() * 0.0016);
  }
  for (let i = 0; i < 18; i++) chip(rng(), FOOT_H + 0.001 + rng() * 0.010, 0.0004 + rng() * 0.0012);
  // a few on the vertical corners and the top edge
  for (const [u0, u1] of uvInfo.cornerRanges) {
    const k = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < k; i++) chip(u0 + (u1 - u0) * (0.3 + 0.4 * rng()), 0.04 + rng() * 0.24, 0.0004 + rng() * 0.001);
  }
  const chipData = cc.getImageData(0, 0, W, H).data;

  // ── AO / crevice dirt (canvas, white = open, dark = occluded) ───────────────────────────
  const aoC = makeCanvas(W, H);
  const ac = aoC.getContext('2d');
  ac.fillStyle = '#fff'; ac.fillRect(0, 0, W, H);
  // front-face affine transform: draw in metres (x, y) on the front face
  const E_ref = SHAPE.hwBottom - SHAPE.r0;
  const frontT = () => ac.setTransform(-pxU, 0, 0, -pxV, W * uvInfo.frontStartU + pxU * E_ref, H);
  const rightT = () => ac.setTransform(pxU, 0, 0, -pxV, W * uvInfo.rightStartU + pxU * (SHAPE.hz - SHAPE.r0), H);
  const blurPx = (m) => `blur(${Math.max(1, m * pxU).toFixed(1)}px)`;
  const halo = (drawPath, alpha, blurM, grow = 0) => {
    ac.save(); ac.filter = blurPx(blurM); ac.globalAlpha = alpha; ac.fillStyle = '#000';
    drawPath(grow); ac.fill(); ac.restore();
  };
  const rrect = (x0, y0, x1, y1, r) => { ac.beginPath(); ac.roundRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0), r); };
  frontT();
  // crank plate: tight dark contact line + broader soft occlusion
  const [, cy] = CRANK.center;
  halo((g) => { ac.beginPath(); ac.arc(0, cy, CRANK.plateRadius + g, 0, Math.PI * 2); }, 0.55, 0.0016, 0.0006);
  halo((g) => { ac.beginPath(); ac.arc(0, cy, CRANK.plateRadius + g, 0, Math.PI * 2); }, 0.35, 0.007, 0.002);
  const cs = COIN_SLOT;
  halo((g) => rrect(-cs.plateWidth / 2 - g, cs.center[1] - cs.plateHeight / 2 - g, cs.plateWidth / 2 + g, cs.center[1] + cs.plateHeight / 2 + g, 0.006), 0.5, 0.0015, 0.0006);
  halo((g) => rrect(-cs.plateWidth / 2 - g, cs.center[1] - cs.plateHeight / 2 - g, cs.plateWidth / 2 + g, cs.center[1] + cs.plateHeight / 2 + g, 0.006), 0.3, 0.006, 0.002);
  const db = FRONT_DECOR.doorBezel;
  halo((g) => rrect(-db.halfW - g, db.y0 - g, db.halfW + g, db.y1 + g, 0.006), 0.55, 0.0015, 0.0006);
  halo((g) => rrect(-db.halfW - g, db.y0 - g, db.halfW + g, db.y1 + g, 0.006), 0.32, 0.007, 0.002);
  // side lock
  rightT();
  const lk = FRONT_DECOR.lock;
  halo((g) => { ac.beginPath(); ac.arc(lk.z, lk.y, lk.r + g, 0, Math.PI * 2); }, 0.5, 0.0015, 0.0005);
  halo((g) => { ac.beginPath(); ac.arc(lk.z, lk.y, lk.r + g, 0, Math.PI * 2); }, 0.3, 0.005, 0.0015);
  ac.setTransform(1, 0, 0, 1, 0, 0);
  // plinth cove crevice + foot band bottom
  const band = (y0, y1, alpha, blur) => {
    ac.save(); ac.filter = `blur(${blur}px)`; ac.globalAlpha = alpha; ac.fillStyle = '#000';
    ac.fillRect(-20, H - pxV * y1, W + 40, pxV * (y1 - y0)); ac.restore();
  };
  band(0.0142, 0.0175, 0.45, 3);
  band(0.0140, 0.0240, 0.18, 6);
  // top deck: darker close to the collar footprint (v → 1)
  const g = ac.createLinearGradient(0, 0, 0, H * (1 - VC0));
  g.addColorStop(0, 'rgba(0,0,0,0.62)'); g.addColorStop(0.12, 'rgba(0,0,0,0.42)'); g.addColorStop(0.45, 'rgba(0,0,0,0.08)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ac.fillStyle = g; ac.fillRect(0, 0, W, H * (1 - VC0) + 1);
  const aoData = ac.getImageData(0, 0, W, H).data;

  // ── flute positions in u ───────────────────────────────────────────────────────────────
  const fl = FRONT_DECOR;
  const fluteU = [];
  for (const d of fl.flutesSide) {
    fluteU.push(uvInfo.rightEndU - d / L, uvInfo.rightStartU + d / L, uvInfo.leftStartU + d / L, uvInfo.leftEndU - d / L);
  }
  for (const d of fl.flutesFront) fluteU.push(uvInfo.frontStartU + d / L, uvInfo.frontEndU - d / L);
  const fluteHalfPx = (fl.fluteW / 2) * pxU;

  // ── fields ────────────────────────────────────────────────────────────────────────────
  const LW = 512, LH = 256;
  const low = fbmField(LW, LH, rng, { cellsX: 12, cellsY: 3, octaves: 4 });     // blotchy colour/roughness
  const smudge = fbmField(LW, LH, rng, { cellsX: 40, cellsY: 10, octaves: 3 }); // finger smudges
  const PW = 256;
  const peel = fbmField(PW, PW, rng, { cellsX: 24, cellsY: 24, octaves: 2, gain: 0.45 }); // orange peel

  // height field (metres) → normal map
  const hgt = new Float32Array(W * H);
  // NOTE: no orange-peel term — at 8 bits/channel it quantises into visible ripples at grazing angles.
  const peelScale = 0.0;
  for (let j = 0; j < H; j++) {
    const v = 1 - (j + 0.5) / H;
    const inBody = v <= VB;
    const y = (v * BODY.height) / VB;
    for (let i = 0; i < W; i++) {
      // orange peel: periodic in physical space (≈ 0.54 mm/px in u, 0.34 mm/px in v)
      let h = peelScale * sampleField(peel, PW, PW, i / 150, j / 240);
      const k = j * W + i;
      if (chipData[k * 4] > 127) h -= chipData[k * 4 + 1] > 127 ? 0.00009 : 0.00004;
      hgt[k] = inBody ? h : h * 0.3;
    }
  }
  // casting parting line: a faint raised ridge running around the middle of the foot band
  {
    const yp = 0.0085, wp = 0.0007, hp = 0.00006;
    const j0 = Math.floor(H - pxV * (yp + wp)), j1 = Math.ceil(H - pxV * (yp - wp));
    for (let j = Math.max(0, j0); j <= Math.min(H - 1, j1); j++) {
      const y = ((1 - (j + 0.5) / H) * BODY.height) / VB;
      const t = Math.abs(y - yp) / wp; if (t >= 1) continue;
      const add = hp * (0.5 + 0.5 * Math.cos(Math.PI * t));
      for (let i = 0; i < W; i++) hgt[j * W + i] += add;
    }
  }
  // flutes: cosine grooves with rounded ends
  for (const u of fluteU) {
    const ci = u * W;
    const i0 = Math.max(0, Math.floor(ci - fluteHalfPx - 2)), i1 = Math.min(W - 1, Math.ceil(ci + fluteHalfPx + 2));
    for (let j = 0; j < H; j++) {
      const v = 1 - (j + 0.5) / H; if (v > VB) continue;
      const y = (v * BODY.height) / VB;
      if (y < fl.fluteY0 - 0.01 || y > fl.fluteY1 + 0.01) continue;
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5 - ci) / pxU;
        // distance to the groove's centre segment → rounded (capsule-shaped) ends
        const dy = y < fl.fluteY0 ? fl.fluteY0 - y : y > fl.fluteY1 ? y - fl.fluteY1 : 0;
        const dist = Math.hypot(dx, dy);
        if (dist < fl.fluteW / 2) hgt[j * W + i] -= fl.fluteDepth * (0.5 + 0.5 * Math.cos((Math.PI * dist) / (fl.fluteW / 2)));
      }
    }
  }
  const nC = makeCanvas(W, H), nctx = nC.getContext('2d');
  const nImg = nctx.createImageData(W, H), nd = nImg.data;
  const mU = 1 / pxU, mV = 1 / pxV;
  for (let j = 0; j < H; j++) {
    const jm = Math.max(0, j - 1), jp = Math.min(H - 1, j + 1);
    for (let i = 0; i < W; i++) {
      const im = i > 0 ? i - 1 : W - 1, ip = i < W - 1 ? i + 1 : 0;
      const dhdu = (hgt[j * W + ip] - hgt[j * W + im]) / (2 * mU);
      const dhdv = -(hgt[jp * W + i] - hgt[jm * W + i]) / ((jp - jm) * mV); // canvas rows go DOWN in v
      let nx = -dhdu, ny = -dhdv, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const k = (j * W + i) * 4;
      nd[k] = (nx * 0.5 + 0.5) * 255; nd[k + 1] = (ny * 0.5 + 0.5) * 255; nd[k + 2] = (nz * 0.5 + 0.5) * 255; nd[k + 3] = 255;
    }
  }
  nctx.putImageData(nImg, 0, 0);

  // ── albedo / ORM / clearcoat ──────────────────────────────────────────────────────────
  const colC = makeCanvas(W, H), colx = colC.getContext('2d'), colImg = colx.createImageData(W, H), cd = colImg.data;
  const ormC = makeCanvas(W, H), ormx = ormC.getContext('2d'), ormImg = ormx.createImageData(W, H), od = ormImg.data;
  const ccC = makeCanvas(W, H), ccx = ccC.getContext('2d'), ccImg = ccx.createImageData(W, H), qd = ccImg.data;
  // candy red (sRGB) and wear colours
  // base: sRGB albedo of the paint. A neutral light grey lets callers tint via material.color (embed styles).
  const base = baseColor, primer = [92, 86, 80], metal = [48, 48, 50], dirt = [70, 40, 30];
  for (let j = 0; j < H; j++) {
    const v = 1 - (j + 0.5) / H;
    const y = (v * BODY.height) / VB;
    for (let i = 0; i < W; i++) {
      const k = j * W + i, k4 = k * 4;
      const u = (i + 0.5) / W;
      const n = sampleField(low, LW, LH, u, v);
      const sm = sampleField(smudge, LW, LH, u * 3.0, v * 1.7);
      const ao = aoData[k4] / 255;
      const occl = 1 - ao;
      // groove dirt: darken inside flutes (height < 0 there)
      const groove = clamp01(-hgt[k] / FRONT_DECOR.fluteDepth);
      let r = base[0] * (1 + 0.05 * n), gg = base[1] * (1 + 0.08 * n), b = base[2] * (1 + 0.08 * n);
      const dirtAmt = clamp01(occl * 0.55 + groove * 0.35);
      r += (dirt[0] - r) * dirtAmt * 0.6; gg += (dirt[1] - gg) * dirtAmt * 0.6; b += (dirt[2] - b) * dirtAmt * 0.6;
      // faint sun-fade / handling wear on the lower front & near the crank
      const isPrimer = chipData[k4] > 127, isMetal = chipData[k4 + 1] > 127;
      // grooves hold grime → rougher (also tames specular aliasing of the narrow flutes)
      let rough = 0.30 + 0.05 * n + 0.04 * Math.max(0, sm) + dirtAmt * 0.18 + groove * 0.35;
      let ccm = 1 - dirtAmt * 0.25;
      if (isPrimer) { r = primer[0]; gg = primer[1]; b = primer[2]; rough = 0.75; ccm = 0; }
      if (isMetal) { const t = 0.85 + 0.3 * n; r = metal[0] * t; gg = metal[1] * t; b = metal[2] * t; rough = 0.55; ccm = 0; }
      cd[k4] = r; cd[k4 + 1] = gg; cd[k4 + 2] = b; cd[k4 + 3] = 255;
      od[k4] = 255 * (0.25 + 0.75 * ao); od[k4 + 1] = 255 * clamp01(rough); od[k4 + 2] = 0; od[k4 + 3] = 255;
      qd[k4] = 255 * clamp01(ccm); qd[k4 + 1] = 255; qd[k4 + 2] = 255; qd[k4 + 3] = 255;
    }
  }
  colx.putImageData(colImg, 0, 0); ormx.putImageData(ormImg, 0, 0); ccx.putImageData(ccImg, 0, 0);

  return {
    map: finishTexture(colC, { srgb: true }),
    ormMap: finishTexture(ormC),
    normalMap: finishTexture(nC),
    clearcoatMap: finishTexture(ccC),
  };
}

/**
 * Spun / turned metal maps for disc parts centred on the machine axis (wheel, base plate, floor ring).
 * UVs of those ExtrudeGeometries are planar shape coordinates in metres; use repeat/offset from
 * `spunUVTransform` so the texture centre sits on the axis.
 */
export const SPUN_SPAN = 0.24;   // metres covered by the texture
export function makeSpunMetalMaps({ size = 1024, seed = 11 } = {}) {
  const rng = makeRng(seed);
  const S = size;
  const ring = new Float32Array(2048);
  for (let i = 0; i < ring.length; i++) ring[i] = rng() * 2 - 1;
  // smooth the ring noise a little
  const rs = new Float32Array(ring.length);
  for (let i = 0; i < ring.length; i++) rs[i] = (ring[Math.max(0, i - 1)] + 2 * ring[i] + ring[Math.min(ring.length - 1, i + 1)]) / 4;
  const blot = fbmField(256, 256, rng, { cellsX: 6, cellsY: 6, octaves: 4 });
  const rC = makeCanvas(S, S), rx = rC.getContext('2d'), rImg = rx.createImageData(S, S), rd = rImg.data;
  const nC = makeCanvas(S, S), nx_ = nC.getContext('2d'), nImg = nx_.createImageData(S, S), nd = nImg.data;
  const ringAt = (rad) => { const f = (rad / (SPUN_SPAN / 2)) * (ring.length - 1); const i = Math.floor(f), t = f - i; return i >= ring.length - 1 ? 0 : rs[i] * (1 - t) + rs[i + 1] * t; };
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const x = ((i + 0.5) / S - 0.5) * SPUN_SPAN, y = ((j + 0.5) / S - 0.5) * SPUN_SPAN;
      const rad = Math.hypot(x, y);
      const rv = ringAt(rad);
      const bl = sampleField(blot, 256, 256, (i + 0.5) / S, (j + 0.5) / S);
      const k = (j * S + i) * 4;
      // G = roughness factor (material.roughness is the max)
      rd[k] = 255; rd[k + 1] = 255 * clamp01(0.72 + 0.12 * rv + 0.14 * bl); rd[k + 2] = 0; rd[k + 3] = 255;
      // normal: tiny radial ripples (turning marks)
      const d = 0.10 * (ringAt(rad + 0.0002) - ringAt(Math.max(0, rad - 0.0002)));
      const dx = rad > 1e-6 ? (x / rad) * d : 0, dy = rad > 1e-6 ? (y / rad) * d : 0;
      let a = -dx, b = dy, c = 1; const l = Math.hypot(a, b, c);
      nd[k] = (a / l * 0.5 + 0.5) * 255; nd[k + 1] = (b / l * 0.5 + 0.5) * 255; nd[k + 2] = (c / l * 0.5 + 0.5) * 255; nd[k + 3] = 255;
    }
  }
  rx.putImageData(rImg, 0, 0); nx_.putImageData(nImg, 0, 0);
  const rough = finishTexture(rC), normal = finishTexture(nC);
  for (const t of [rough, normal]) { t.repeat.set(1 / SPUN_SPAN, 1 / SPUN_SPAN); t.offset.set(0.5, 0.5); }
  return { roughnessMap: rough, normalMap: normal };
}

/** Tileable satin stipple (hammered / bead-blasted) normal map + roughness. */
export function makeStippleMaps({ size = 512, seed = 5 } = {}) {
  const rng = makeRng(seed);
  const S = size;
  const h = new Float32Array(S * S);
  // dense, small, overlapping dimples → reads as a cast / bead-blasted satin finish, not droplets
  const bumps = S * S / 14;
  for (let n = 0; n < bumps; n++) {
    const cx = rng() * S, cy = rng() * S, r = 1.2 + rng() * 2.2, a = (rng() * 2 - 1) * 0.8;
    const r2 = r * r;
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
      const d2 = dx * dx + dy * dy; if (d2 > r2) continue;
      const i = ((Math.floor(cx) + dx) % S + S) % S, j = ((Math.floor(cy) + dy) % S + S) % S;
      h[j * S + i] += a * (1 - d2 / r2);
    }
  }
  const nC = makeCanvas(S, S), nx = nC.getContext('2d'), img = nx.createImageData(S, S), d = img.data;
  const rC = makeCanvas(S, S), rx = rC.getContext('2d'), rImg = rx.createImageData(S, S), rd = rImg.data;
  const k = 0.22;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const hx = h[j * S + (i + 1) % S] - h[j * S + (i - 1 + S) % S];
    const hy = h[((j + 1) % S) * S + i] - h[((j - 1 + S) % S) * S + i];
    let a = -hx * k, b = hy * k, c = 1; const l = Math.hypot(a, b, c);
    const o = (j * S + i) * 4;
    d[o] = (a / l * 0.5 + 0.5) * 255; d[o + 1] = (b / l * 0.5 + 0.5) * 255; d[o + 2] = (c / l * 0.5 + 0.5) * 255; d[o + 3] = 255;
    rd[o] = 255; rd[o + 1] = 255 * clamp01(0.8 + 0.1 * h[j * S + i]); rd[o + 2] = 0; rd[o + 3] = 255;
  }
  nx.putImageData(img, 0, 0); rx.putImageData(rImg, 0, 0);
  return { normalMap: finishTexture(nC, { wrap: THREE.RepeatWrapping }), roughnessMap: finishTexture(rC, { wrap: THREE.RepeatWrapping }) };
}

/** Fine tileable roughness noise (G channel ≈ 0.75 ± 0.2) for polished chrome micro-variation and wear. */
export function makeMicroRoughness({ size = 512, seed = 3 } = {}) {
  const rng = makeRng(seed);
  const S = size;
  const f = fbmField(S, S, rng, { cellsX: 8, cellsY: 8, octaves: 5, gain: 0.55 });
  const c = makeCanvas(S, S), x = c.getContext('2d'), img = x.createImageData(S, S), d = img.data;
  for (let i = 0; i < S * S; i++) { d[i * 4] = 255; d[i * 4 + 1] = 255 * clamp01(0.72 + 0.28 * f[i]); d[i * 4 + 2] = 0; d[i * 4 + 3] = 255; }
  x.putImageData(img, 0, 0);
  // fine scratches
  x.globalCompositeOperation = 'lighter';
  for (let n = 0; n < 160; n++) {
    x.strokeStyle = `rgba(0,${20 + Math.floor(rng() * 40)},0,1)`; x.lineWidth = 0.6;
    x.beginPath(); const sx = rng() * S, sy = rng() * S, a = rng() * Math.PI, l = 10 + rng() * 60;
    x.moveTo(sx, sy); x.lineTo(sx + Math.cos(a) * l, sy + Math.sin(a) * l); x.stroke();
  }
  return finishTexture(c, { wrap: THREE.RepeatWrapping });
}

/**
 * Glass smudges: mostly clean (G ≈ 0.25 → crisp), with a few soft finger/cloth smears (G → 1, blurrier
 * reflections). Periodic in u, mapped on the globe's SphereGeometry UVs.
 */
export function makeGlassSmudgeMap({ size = 512, seed = 21 } = {}) {
  const rng = makeRng(seed);
  const W = size, H = size / 2;
  const f = fbmField(W, H, rng, { cellsX: 10, cellsY: 5, octaves: 5, gain: 0.55 });
  const c = makeCanvas(W, H), x = c.getContext('2d'), img = x.createImageData(W, H), d = img.data;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    const v = 1 - j / H;                         // 1 = globe top … 0 = foot
    const hands = 0.6 + 0.4 * smoothstep(0.3, 0.75, v); // a bit more handling on the upper half
    const s = smoothstep(0.18, 0.55, f[k]) * hands;
    d[k * 4] = 255; d[k * 4 + 1] = 255 * (0.25 + 0.75 * s); d[k * 4 + 2] = 0; d[k * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = finishTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** «100» price plaque: black enamel with cream lettering. */
export function makePriceLabel(text = '100') {
  const W = 512, H = 192;
  const c = makeCanvas(W, H), x = c.getContext('2d');
  x.fillStyle = '#0f0f10'; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#d9cfb6'; x.lineWidth = 8; x.beginPath(); x.roundRect(14, 14, W - 28, H - 28, 26); x.stroke();
  x.fillStyle = '#efe5cc';
  x.font = '800 128px "Helvetica Neue", Arial, sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, W / 2, H / 2 + 6);
  // speckle wear
  const rng = makeRng(99);
  for (let i = 0; i < 300; i++) { x.fillStyle = `rgba(0,0,0,${0.15 + rng() * 0.3})`; x.fillRect(rng() * W, rng() * H, 1 + rng() * 2, 1 + rng() * 2); }
  return finishTexture(c, { srgb: true });
}

/** Vintage-style unbranded sticker «КАПСУЛЫ · 100» (with alpha around the die-cut). */
export function makeSticker() {
  const W = 1024, H = 576;
  const c = makeCanvas(W, H), x = c.getContext('2d');
  const rng = makeRng(42);
  x.clearRect(0, 0, W, H);
  const R = 46;
  // paper
  x.save();
  x.beginPath(); x.roundRect(6, 6, W - 12, H - 12, R); x.clip();
  const pg = x.createLinearGradient(0, 0, W, H);
  pg.addColorStop(0, '#f6ecd3'); pg.addColorStop(1, '#ecdcb8');
  x.fillStyle = pg; x.fillRect(0, 0, W, H);
  // blue band
  x.fillStyle = '#1f4f9a'; x.fillRect(0, H * 0.70, W, H * 0.30);
  // borders
  x.strokeStyle = '#c4161f'; x.lineWidth = 16; x.beginPath(); x.roundRect(26, 26, W - 52, H - 52, R - 18); x.stroke();
  x.strokeStyle = '#c4161f'; x.lineWidth = 4; x.beginPath(); x.roundRect(44, 44, W - 88, H - 88, R - 28); x.stroke();
  // capsule icon
  const cx = 190, cy = 250, cr = 112;
  x.save(); x.beginPath(); x.arc(cx, cy, cr, Math.PI, 0); x.closePath(); x.fillStyle = '#e8343f'; x.fill(); x.restore();
  x.save(); x.beginPath(); x.arc(cx, cy, cr, 0, Math.PI); x.closePath(); x.fillStyle = '#fbf7ee'; x.fill(); x.restore();
  x.lineWidth = 10; x.strokeStyle = '#2a1a16'; x.beginPath(); x.arc(cx, cy, cr, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.moveTo(cx - cr, cy); x.lineTo(cx + cr, cy); x.stroke();
  x.fillStyle = 'rgba(255,255,255,0.75)'; x.beginPath(); x.ellipse(cx - 42, cy - 52, 30, 16, -0.6, 0, Math.PI * 2); x.fill();
  // stars
  const star = (sx, sy, r, col) => {
    x.fillStyle = col; x.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r * 0.45 : r; x.lineTo(sx + Math.cos(a) * rr, sy + Math.sin(a) * rr); }
    x.closePath(); x.fill();
  };
  star(330, 120, 26, '#f2b51d'); star(318, 360, 18, '#f2b51d'); star(70, 120, 16, '#f2b51d');
  // lettering
  x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  x.fillStyle = '#c4161f';
  x.font = '900 128px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  x.save(); x.translate(360, 250); x.scale(0.82, 1); x.fillText('КАПСУЛЫ', 0, 0); x.restore();
  x.fillStyle = '#2a1a16';
  x.font = 'italic 700 50px Georgia, "Times New Roman", serif';
  x.fillText('с сюрпризом внутри', 372, 330);
  x.fillStyle = '#f6ecd3';
  x.font = '900 112px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  x.textAlign = 'center';
  x.fillText('· 100 ·', W / 2, H * 0.70 + 128);
  // ageing: yellowing blotches, scuffs, edge wear
  for (let i = 0; i < 40; i++) {
    const gx = rng() * W, gy = rng() * H, gr = 30 + rng() * 140;
    const g = x.createRadialGradient(gx, gy, 0, gx, gy, gr);
    g.addColorStop(0, `rgba(150,110,40,${0.05 + rng() * 0.07})`); g.addColorStop(1, 'rgba(150,110,40,0)');
    x.fillStyle = g; x.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
  }
  x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 260; i++) {
    // nibble at the die-cut edge
    const t = rng(); let ex, ey;
    if (t < 0.25) { ex = rng() * W; ey = 6 + rng() * 8; } else if (t < 0.5) { ex = rng() * W; ey = H - 6 - rng() * 8; }
    else if (t < 0.75) { ex = 6 + rng() * 8; ey = rng() * H; } else { ex = W - 6 - rng() * 8; ey = rng() * H; }
    x.fillStyle = `rgba(0,0,0,${0.4 + rng() * 0.6})`; x.beginPath(); x.arc(ex, ey, 2 + rng() * 7, 0, Math.PI * 2); x.fill();
  }
  for (let i = 0; i < 70; i++) {
    x.strokeStyle = `rgba(0,0,0,${0.15 + rng() * 0.35})`; x.lineWidth = 1 + rng() * 2.5;
    x.beginPath(); const sx = rng() * W, sy = rng() * H, a = rng() * Math.PI * 2, l = 20 + rng() * 120;
    x.moveTo(sx, sy); x.lineTo(sx + Math.cos(a) * l, sy + Math.sin(a) * l); x.stroke();
  }
  x.restore();
  return finishTexture(c, { srgb: true });
}
