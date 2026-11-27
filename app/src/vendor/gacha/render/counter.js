// ─────────────────────────────────────────────────────────────────────────────
// Wooden shop counter the machine stands on. Top surface at y = 0.
//   • top slab: one swept profile (flat top → rounded front nosing → front face →
//     small bottom round → underside) with UVs in real-world metres, so the
//     wood grain runs left-right (along X) at its true scale;
//   • end caps at x = ±width/2;
//   • cabinet/apron below (rarely visible, only from low camera angles);
//   • baked contact-occlusion texture (aoMap, uv1) around the machine footprint so the
//     machine looks grounded in the environment light (the key light shadow is real).
// CC0 textures: Poly Haven "wood_table_001" (diff / rough / nor_gl, 2k, 1.5 m tile).
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { BODY } from '../config.js';

export const COUNTER = {
  width: 2.4,            // X
  depth: 1.0,            // Z
  frontZ: 0.34,          // front edge (machine centre 0.34 m behind it, its front face 0.2 m)
  thickness: 0.042,
  noseRadius: 0.011,     // rounded front edge
  bottomRadius: 0.004,
  apronInset: 0.035,     // cabinet front is set back under the overhang
  apronBottom: -0.95,
  texMeters: 1.5,        // physical size of one texture tile
  aoExtent: 0.9,         // contact-AO texture covers ±aoExtent/2 around the origin (m)
  aoSize: 512,
};

const WOOD = {
  diff: 'wood_table_001_diff_2k.jpg',
  rough: 'wood_table_001_rough_2k.jpg',
  normal: 'wood_table_001_nor_gl_2k.jpg',
};

/**
 * Load the counter textures. Resolves to null maps if anything fails (caller falls back
 * to a flat wood colour) — never rejects.
 */
export async function loadCounterTextures(baseUrl, renderer, onItem = () => {}) {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const load = async (file, srgb) => {
    try {
      const t = await loader.loadAsync(baseUrl + file);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = aniso;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return t;
    } catch {
      return null;
    } finally {
      onItem();
    }
  };
  const [map, roughnessMap, normalMap] = await Promise.all([
    load(WOOD.diff, true), load(WOOD.rough, false), load(WOOD.normal, false),
  ]);
  return { map, roughnessMap, normalMap };
}

/**
 * @param {{map?:THREE.Texture, roughnessMap?:THREE.Texture, normalMap?:THREE.Texture}} tex
 * @param {{footprint?:{width:number, depth:number, radius:number}}} [opts]
 */
export function createCounter(tex = {}, opts = {}) {
  const C = COUNTER;
  const group = new THREE.Group();
  group.name = 'counter';

  const aoTexture = makeContactAO(opts.footprint || {
    width: BODY.width + 0.012, depth: BODY.depth + 0.012, radius: BODY.cornerRadius + 0.006,
  });

  // Varnished wood: base layer from the scans + a thin clear-coat for the lacquer sheen.
  const topMaterial = new THREE.MeshPhysicalMaterial({
    name: 'counterWood',
    color: new THREE.Color(1.5, 1.08, 0.72),    // the scan is a dark stain; lift it to a warm orange-brown
    map: tex.map || null,
    roughnessMap: tex.roughnessMap || null,
    roughness: tex.roughnessMap ? 1.15 : 0.42,
    normalMap: tex.normalMap || null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    clearcoat: 0.6,
    clearcoatRoughness: 0.12,
    aoMap: aoTexture,
    aoMapIntensity: 1.0,
    envMapIntensity: 1.0,
  });
  if (!tex.map) topMaterial.color.set('#6b3420');

  const apronMaterial = new THREE.MeshPhysicalMaterial({
    name: 'counterApron',
    color: new THREE.Color(0.52, 0.46, 0.42),
    map: tex.map || null,
    roughnessMap: tex.roughnessMap || null,
    roughness: tex.roughnessMap ? 1.5 : 0.6,
    normalMap: tex.normalMap || null,
    normalScale: new THREE.Vector2(0.4, 0.4),
    clearcoat: 0.2,
    clearcoatRoughness: 0.3,
  });
  if (!tex.map) apronMaterial.color.set('#4a2416');

  // ── top slab (swept profile) ──────────────────────────────────────────────
  const zf = C.frontZ, zb = C.frontZ - C.depth, t = C.thickness;
  const rn = C.noseRadius, rb = C.bottomRadius;
  const profile = []; // [z, y]
  profile.push([zb, 0]);
  // subdivide the flat top so the receiver-plane/AO interpolation stays well-conditioned
  const topSegs = 24;
  for (let i = 1; i <= topSegs; i++) profile.push([zb + ((zf - rn - zb) * i) / topSegs, 0]);
  arc(profile, zf - rn, -rn, rn, Math.PI / 2, 0, 10);
  profile.push([zf, -t + rb]);
  arc(profile, zf - rb, -t + rb, rb, 0, -Math.PI / 2, 4);
  profile.push([zb, -t]);

  const slabGeo = sweepProfileX(profile, -C.width / 2, C.width / 2, C.texMeters, C.aoExtent);
  const slab = new THREE.Mesh(slabGeo, topMaterial);
  slab.name = 'counterTop';
  slab.receiveShadow = true;
  slab.castShadow = false;
  group.add(slab);

  // end caps (flat polygons of the closed profile)
  const shape = new THREE.Shape(profile.map(([z, y]) => new THREE.Vector2(z, y)));
  for (const side of [-1, 1]) {
    const g = new THREE.ShapeGeometry(shape, 8);
    // ShapeGeometry is in XY; map (z, y) → place in the YZ plane at x = side·w/2
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getX(i), y = pos.getY(i);
      pos.setXYZ(i, (side * C.width) / 2, y, z);
      uv.setXY(i, y / C.texMeters, z / C.texMeters);
    }
    g.computeVertexNormals();
    // the (z, y) → (x, y, z) embedding mirrors the shape, so fix the winding per side
    if (Math.sign(g.attributes.normal.getX(0)) !== side) { flipWinding(g); g.computeVertexNormals(); }
    addUv1(g, C.aoExtent);
    const cap = new THREE.Mesh(g, topMaterial);
    cap.name = 'counterEnd';
    cap.receiveShadow = true;
    group.add(cap);
  }

  // ── cabinet / apron below ─────────────────────────────────────────────────
  const aw = C.width - 2 * 0.03, ah = -t - C.apronBottom, ad = C.depth - C.apronInset - 0.02;
  const apronGeo = new THREE.BoxGeometry(aw, ah, ad);
  metricBoxUVs(apronGeo, C.texMeters);
  const apron = new THREE.Mesh(apronGeo, apronMaterial);
  apron.name = 'counterApron';
  apron.position.set(0, C.apronBottom + ah / 2, zf - C.apronInset - ad / 2);
  apron.receiveShadow = true;
  group.add(apron);

  // A shallow shadow-gap/kick line under the nosing reads as a real counter: a thin dark strip.
  const gapGeo = new THREE.BoxGeometry(aw - 0.002, 0.006, 0.004);
  const gapMat = new THREE.MeshStandardMaterial({ color: '#1a0d07', roughness: 0.9 });
  const gap = new THREE.Mesh(gapGeo, gapMat);
  gap.position.set(0, -t - 0.003, zf - C.apronInset + 0.0021);
  group.add(gap);

  const materials = { top: topMaterial, apron: apronMaterial, gap: gapMat };

  return {
    group,
    materials,
    aoTexture,
    bounds: { xMin: -C.width / 2, xMax: C.width / 2, zMin: zb, zMax: zf },
    /** Re-bake the contact AO for a different machine footprint. */
    setFootprint(fp) {
      const old = topMaterial.aoMap;
      topMaterial.aoMap = makeContactAO(fp);
      topMaterial.needsUpdate = true;
      old?.dispose();
    },
    dispose() {
      group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      topMaterial.aoMap?.dispose();
      for (const m of Object.values(materials)) m.dispose();
    },
  };
}

// ── helpers ─────────────────────────────────────────────────────────────────

function arc(out, cz, cy, r, a0, a1, segs) {
  for (let i = 1; i <= segs; i++) {
    const a = a0 + ((a1 - a0) * i) / segs;
    out.push([cz + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
}

/**
 * Sweep a 2-D (z, y) profile along X. Smooth normals along the profile (it is tangent-
 * continuous everywhere except the back/bottom corner, which is never seen).
 * uv  = (arc length, x) / texMeters   → grain (texture V) runs along X
 * uv1 = contact-AO texture coordinates from (x, z)
 */
function sweepProfileX(profile, x0, x1, texMeters, aoExtent) {
  const n = profile.length;
  const pos = [], nor = [], uv = [], uv1 = [], idx = [];
  // per-vertex profile normals (outward = to the right of the travel direction in (z,y))
  const pn = profile.map((p, i) => {
    const a = profile[Math.max(0, i - 1)], b = profile[Math.min(n - 1, i + 1)];
    const dz = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dz, dy) || 1;
    // travel goes back→front over the top; outward normal = travel rotated +90° in (z, y)
    return [-dy / l, dz / l]; // [nz, ny]
  });
  let s = profile[0][0]; // start arc length at the back edge's z so the top UV ≈ z
  const sArr = [s];
  for (let i = 1; i < n; i++) {
    s += Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]);
    sArr.push(s);
  }
  for (const x of [x0, x1]) {
    for (let i = 0; i < n; i++) {
      const [z, y] = profile[i];
      pos.push(x, y, z);
      nor.push(0, pn[i][1], pn[i][0]);
      uv.push(sArr[i] / texMeters, x / texMeters);
      uv1.push(x / aoExtent + 0.5, z / aoExtent + 0.5);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const a = i, b = i + 1, c = n + i, d = n + i + 1;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  g.setIndex(idx);
  // make sure the winding matches the normals (front faces outward)
  const p = g.attributes.position, nn = g.attributes.normal;
  const A = new THREE.Vector3().fromBufferAttribute(p, idx[0]);
  const B = new THREE.Vector3().fromBufferAttribute(p, idx[1]);
  const Cc = new THREE.Vector3().fromBufferAttribute(p, idx[2]);
  const faceN = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(Cc, A));
  const vn = new THREE.Vector3().fromBufferAttribute(nn, idx[0]);
  if (faceN.dot(vn) < 0) flipWinding(g);
  g.computeBoundingSphere();
  return g;
}

function flipWinding(g) {
  const index = g.index;
  if (index) {
    const a = index.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    index.needsUpdate = true;
  }
}

function addUv1(g, aoExtent) {
  const p = g.attributes.position;
  const a = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { a[i * 2] = p.getX(i) / aoExtent + 0.5; a[i * 2 + 1] = p.getZ(i) / aoExtent + 0.5; }
  g.setAttribute('uv1', new THREE.BufferAttribute(a, 2));
}

/** Box UVs in metres; grain along X on the front/top, along Z on the sides. */
function metricBoxUVs(g, texMeters) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    if (ay > 0.5) uv.setXY(i, z / texMeters, x / texMeters);
    else if (ax > 0.5) uv.setXY(i, y / texMeters, z / texMeters);
    else uv.setXY(i, y / texMeters + 0.37, x / texMeters + 0.21);
  }
  uv.needsUpdate = true;
}

/**
 * Contact ambient occlusion around a rounded-rectangle footprint (machine base), baked
 * into a small single-channel canvas. aoMap reads the R channel; outside the baked area
 * the texture clamps to white (no occlusion).
 */
function makeContactAO({ width, depth, radius }) {
  const S = COUNTER.aoSize, E = COUNTER.aoExtent;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(S, S);
  const hx = width / 2 - radius, hz = depth / 2 - radius;
  for (let j = 0; j < S; j++) {
    // canvas row j ↔ uv.y = 1 - (j + .5)/S (flipY) ↔ z
    const z = ((1 - (j + 0.5) / S) - 0.5) * E;
    for (let i = 0; i < S; i++) {
      const x = ((i + 0.5) / S - 0.5) * E;
      // signed distance to the rounded rectangle
      const qx = Math.abs(x) - hx, qz = Math.abs(z) - hz;
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
      const d = outside + Math.min(Math.max(qx, qz), 0) - radius;
      let ao;
      if (d <= 0) ao = 0.25;
      else ao = 1 - 0.5 * Math.exp(-d / 0.012) - 0.22 * Math.exp(-d / 0.07);
      // fade to exactly 1 at the texture border so clamping is seamless
      const edge = Math.min(i, j, S - 1 - i, S - 1 - j) / (S * 0.06);
      ao = 1 - (1 - ao) * Math.min(1, edge);
      const v = Math.round(Math.max(0, Math.min(1, ao)) * 255);
      const k = (j * S + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v; img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.channel = 1;
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.name = 'counterContactAO';
  return tex;
}
