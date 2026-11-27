// Path-tracing lab (dev only): mounts a vendored machine with debug internals, captures the still
// pose its snapshot() uses, flattens the live scene into a path-tracer-friendly copy (world-space
// meshes, raster hacks removed, custom shaders swapped for physical materials) and renders it
// progressively with three-gpu-pathtracer's WebGLPathTracer into its own canvas.
//
// Driven from the page (window.__ptLab) by scratch playwright scripts. Nothing here touches
// app/src/vendor/** — the embed's own scene stays intact for the raster comparison.
import * as THREE from 'three';
import { WebGLPathTracer, PhysicalCamera, DenoiseMaterial, GradientEquirectTexture } from 'three-gpu-pathtracer';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getBVHExtremes } from 'three-mesh-bvh';

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const STYLES = {
  claw: { title: 'MIDNIGHT GRAB', style: { body: '#141b3c', accent: '#8a5cff', trim: 0, size: 1, led: '#22e6ff', globe: 0, palette: ['#7b3fe4', '#2f6bff', '#c0c6d0', '#a98bff', '#ffffff'] } },
  gacha: { title: 'CHERRY POP', style: { body: '#c8102e', accent: '#f4f4f4', trim: 0, size: 1, led: '#ffffff', globe: 0, palette: ['#ff4d6d', '#ffb703', '#8ecae6', '#90e0a0', '#c77dff', '#ffffff'] } },
};

const S = {
  kind: null, api: null, holder: null, srcScene: null, srcCamera: null, srcRenderer: null,
  pose: null, rasterUrl: null, W: 0, H: 0,
  renderer: null, pt: null, ptScene: null, ptCamera: null, composer: null, passes: null, report: null,
};

// -------------------------------------------------------------------------------------------
// mount + raster reference
// -------------------------------------------------------------------------------------------
export async function mount(kind, { w = 900, h = 1200, settleMs = 1500, seed = 12345, styleOverride = null } = {}) {
  await disposeAll();
  S.kind = kind; S.W = w; S.H = h;
  const holder = document.getElementById('pt-raster');
  holder.innerHTML = '';
  holder.style.cssText = `width:${w}px;height:${h}px;position:relative;`;
  S.holder = holder;
  const preset = STYLES[kind];
  const style = { ...preset.style, ...(styleOverride || {}) };
  const t0 = performance.now();
  let api;
  if (kind === 'claw') {
    const { createClawMachine } = await import('@/vendor/claw/embed.js');
    api = await createClawMachine(holder, { style, title: preset.title, prizes: [], assetBase: '/machines/claw/', environment: 'arcade', interactive: true, quality: 'high', muted: true, debug: true, seed });
    S.srcScene = api.debug.scene; S.srcCamera = api.debug.camera; S.srcRenderer = api.debug.renderer;
  } else {
    const { createGachaMachine } = await import('@/vendor/gacha/embed.js');
    api = await createGachaMachine(holder, { style, title: preset.title, prizes: [], assetBase: '/machines/gacha/', environment: 'arcade', interactive: true, quality: 'high', muted: true, debug: true, seed, models: false });
    const st = api._debug.stage;
    S.srcScene = st.scene; S.srcCamera = st.camera; S.srcRenderer = st.renderer;
  }
  S.api = api;
  const mountMs = performance.now() - t0;
  // let the live loop run (neon / LED vertex colours, bulbs and capsules are painted per frame)
  await sleep(settleMs);
  // raster reference: the embed's own 'ultra' still; capture the camera pose it renders with
  const pose = {};
  const capture = () => {
    const c = S.srcCamera;
    pose.position = c.position.clone(); pose.quaternion = c.quaternion.clone();
    pose.fov = c.fov; pose.aspect = c.aspect; pose.near = c.near; pose.far = c.far;
    pose.view = c.view?.enabled ? { ...c.view } : null;
  };
  const target = kind === 'claw' ? api.debug.env : api._debug.stage;
  const orig = target.render;
  target.render = function (...a) { capture(); return orig.apply(this, a); };
  const t1 = performance.now();
  let blob;
  try { blob = await api.snapshot({ width: w, height: h, quality: 'ultra' }); } finally { target.render = orig; }
  const snapMs = performance.now() - t1;
  S.pose = pose;
  S.rasterUrl = await blobToDataUrl(blob);
  // freeze the embed: off-screen → its IntersectionObserver stops the loop (physics + render)
  holder.style.cssText = `width:${w}px;height:${h}px;position:fixed;left:-40000px;top:0;`;
  await sleep(150);
  return { mountMs: Math.round(mountMs), snapMs: Math.round(snapMs), pose: { pos: pose.position.toArray().map((v) => +v.toFixed(3)), fov: pose.fov, aspect: +pose.aspect.toFixed(3) } };
}

export function rasterUrl() { return S.rasterUrl; }

// -------------------------------------------------------------------------------------------
// scene flattening + material conversion
// -------------------------------------------------------------------------------------------
const HIDE_NAMES = new Set(['bulb-halos', 'glass-streaks', 'underglow-spill', 'key-light-occluder', 'glassFarTint', 'glassNearTint', 'glassFarRefl']);

function classify(o, mat, cfg) {
  const n = o.name || '';
  if (!mat) return 'skip';
  if (mat.colorWrite === false || (mat.transparent && mat.opacity === 0)) return 'skip';
  if (HIDE_NAMES.has(n)) return 'skip';
  if (n === 'glassNearRefl') return 'thinGlass';
  if (mat.isShaderMaterial || mat.isRawShaderMaterial) return 'skip';
  if (mat.isMeshBasicMaterial) {
    if (mat.blending === THREE.AdditiveBlending) return o.userData?.base ? 'sign' : 'skip';
    if (mat.transparent && mat.color.getHex() === 0) return 'skip'; // fake contact shadow
    if (n === 'hall-backdrop') return 'backdrop';
    if (mat.vertexColors) return 'vcolorEmissive';
    if (mat.transparent && mat.map) return 'billboard';
    const lum = Math.max(mat.color.r, mat.color.g, mat.color.b);
    return lum < 0.05 && !mat.map ? 'black' : 'emissive';
  }
  if (mat.isMeshStandardMaterial) {
    if (n === 'hall-apron' && cfg.apron === 'off') return 'skip';
    if (mat.transparent && mat.opacity < 0.9 && !mat.map && !mat.alphaMap) {
      if (/^ball-/.test(o.parent?.name || '')) return mat.side === THREE.BackSide || cfg.shells === 'off' ? 'skip' : cfg.shells === 'opaque' ? 'shellOpaque' : 'shell';
      return cfg.glass === 'off' ? 'skip' : cfg.glass === 'thin' ? 'thinGlass' : 'glass';
    }
    return 'keep';
  }
  return 'skip';
}

function emissiveMat(color, { map = null, alphaFrom = null, side = THREE.FrontSide, transparent = false, k = 1 } = {}) {
  const m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1, metalness: 0, emissiveMap: map, map: alphaFrom, transparent, side });
  m.emissive.copy(color).multiplyScalar(k);
  m.emissiveIntensity = 1;
  return m;
}

function glassMat(src, cfg, { thin = false } = {}) {
  const tint = src?.color && src.color.getHex() !== 0 ? src.color.clone() : new THREE.Color(0.9, 0.97, 0.94);
  const m = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: 0, roughness: cfg.glassRough, transmission: 1, ior: 1.5,
    thickness: thin ? 0 : 0.006, side: THREE.DoubleSide, specularIntensity: 1,
  });
  if (!thin) { m.attenuationColor = tint.lerp(new THREE.Color(1, 1, 1), 0.35); m.attenuationDistance = cfg.glassAtten; }
  return m;
}

/** Re-group a geometry's triangles by a per-triangle key → { geometry (with groups), keys[] }. */
function regroup(geo, keyOf) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const triCount = g.attributes.position.count / 3;
  const buckets = new Map();
  for (let t = 0; t < triCount; t++) {
    const k = keyOf(g, t);
    let b = buckets.get(k.key);
    if (!b) { b = { key: k.key, value: k.value, n: 0, tris: [] }; buckets.set(k.key, b); }
    b.tris.push(t);
    if (k.accumulate) k.accumulate(b);
    b.n++;
  }
  const out = new THREE.BufferGeometry();
  const list = [...buckets.values()];
  for (const name of Object.keys(g.attributes)) {
    const a = g.attributes[name];
    const arr = new a.array.constructor(a.array.length);
    let w = 0;
    for (const b of list) for (const t of b.tris) {
      for (let v = 0; v < 3; v++) for (let c = 0; c < a.itemSize; c++) arr[w++] = a.array[(t * 3 + v) * a.itemSize + c];
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize, a.normalized));
  }
  let start = 0;
  list.forEach((b, i) => { out.addGroup(start, b.tris.length * 3, i); start += b.tris.length * 3; });
  g.dispose();
  return { geometry: out, buckets: list };
}

/** Emissive vertex-coloured mesh (LED strips, neon tubes) → groups by colour, one emissive material each. */
function splitVertexColorEmissive(geo, mat) {
  const col = geo.attributes.color;
  const c = new THREE.Color();
  const { geometry, buckets } = regroup(geo, (g, t) => {
    const a = g.attributes.color;
    c.setRGB(0, 0, 0);
    for (let v = 0; v < 3; v++) c.r += a.getX(t * 3 + v) / 3, c.g += a.getY(t * 3 + v) / 3, c.b += a.getZ(t * 3 + v) / 3;
    const L = Math.max(c.r, c.g, c.b);
    if (L < 1e-3 || !col) return { key: 'black', value: new THREE.Color(0, 0, 0) };
    const q = (x) => Math.round((x / L) * 10);
    const key = `${Math.round(Math.log2(L) * 4)}|${q(c.r)}|${q(c.g)}|${q(c.b)}`;
    const cc = c.clone();
    return { key, value: new THREE.Color(0, 0, 0), accumulate: (b) => b.value.add(cc) };
  });
  const base = mat.color.clone();
  const mats = buckets.map((b) => {
    const avg = b.value.clone().multiplyScalar(1 / Math.max(1, b.n)).multiply(base);
    return emissiveMat(avg, { side: mat.side });
  });
  return { geometry, materials: mats };
}

/** The hall's bokeh backdrop: vertex colours fade it top / bottom; emission ignores vertex colours → bands. */
function splitBackdrop(geo, mat, bands = 40, gain = 1) {
  const p = geo.parameters;
  const hiRes = p ? new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, p.radialSegments, bands * 2, p.openEnded, p.thetaStart, p.thetaLength) : geo;
  const H = p?.height ?? 7.2;
  const fade = (v) => THREE.MathUtils.smoothstep(v, 0.0, 0.12) * (1 - THREE.MathUtils.smoothstep(v, 0.62, 0.95));
  const { geometry, buckets } = regroup(hiRes, (g, t) => {
    const pos = g.attributes.position;
    let y = 0;
    for (let v = 0; v < 3; v++) y += pos.getY(t * 3 + v) / 3;
    const v = (y + H / 2) / H;
    const band = Math.min(bands - 1, Math.max(0, Math.floor(v * bands)));
    return { key: band, value: fade((band + 0.5) / bands) };
  });
  if (hiRes !== geo) hiRes.dispose();
  const mats = buckets.map((b) => emissiveMat(mat.color, { map: mat.map, side: mat.side, k: b.value * gain }));
  return { geometry, materials: mats };
}

function convertMaterial(o, mat, cfg, cache, report) {
  const kind = classify(o, mat, cfg);
  report.kinds[kind] = (report.kinds[kind] || 0) + 1;
  if (kind === 'skip') { report.skipped.push(`${o.name || o.type}:${mat?.type}`); return null; }
  const key = `${kind}:${mat.uuid}`;
  if (cache.has(key)) return cache.get(key);
  let m;
  switch (kind) {
    case 'keep': {
      m = mat;
      // A/B knobs for the lacquer/chrome look under real (path traced) lighting
      const sheenK = cfg.sheenScale ?? 1, ccK = cfg.clearcoatRoughMin ?? 0, metalRough = cfg.metalRoughMin ?? 0;
      const ccnK = cfg.ccNormalK ?? 1;
      if ((sheenK !== 1 && mat.sheen > 0) || (ccK && mat.clearcoat > 0 && mat.clearcoatRoughness < ccK) || (metalRough && mat.metalness > 0.5 && mat.roughness < metalRough) || (ccnK !== 1 && mat.clearcoatNormalMap)) {
        m = mat.clone();
        if (mat.clearcoatNormalMap) { m.clearcoatNormalScale = mat.clearcoatNormalScale.clone().multiplyScalar(ccnK); if (ccnK === 0) m.clearcoatNormalMap = null; }
        if (mat.sheen > 0) m.sheen = mat.sheen * sheenK;
        if (ccK && mat.clearcoat > 0) m.clearcoatRoughness = Math.max(mat.clearcoatRoughness, ccK);
        if (metalRough && mat.metalness > 0.5) m.roughness = Math.max(mat.roughness, metalRough);
      }
      break;
    }
    case 'glass': m = glassMat(mat, cfg); break;
    case 'thinGlass': m = glassMat(null, cfg, { thin: true }); break;
    case 'shellOpaque': m = new THREE.MeshPhysicalMaterial({ color: mat.color.clone().multiplyScalar(1 / Math.max(0.05, mat.opacity)), roughness: 0.1, clearcoat: 1 }); break;
    case 'shell': {
      // capsule shell: thin tinted clear plastic (the raster colour is premultiplied by its opacity)
      m = glassMat(null, cfg, { thin: true });
      m.color.copy(mat.color).multiplyScalar(1 / Math.max(0.05, mat.opacity)).lerp(new THREE.Color(1, 1, 1), 0.2);
      m.roughness = 0.04;
      break;
    }
    case 'black': m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 }); break;
    case 'emissive': m = emissiveMat(mat.color, { map: mat.map, side: mat.side, k: cfg.emissiveGain }); break;
    case 'sign': m = emissiveMat(mat.color, { map: mat.map, alphaFrom: mat.map, transparent: true, side: THREE.DoubleSide, k: cfg.signGain }); break;
    case 'billboard': m = emissiveMat(mat.color, { map: mat.map, alphaFrom: mat.map, transparent: true, side: THREE.DoubleSide }); break;
    default: m = null;
  }
  cache.set(key, m);
  return m;
}

/**
 * WebGLPathTracer 0.0.28 bug: its merged geometry gets one group per *mesh* (materialIndex = mesh
 * index) while the material list spreads every material array, so any multi-material mesh shifts
 * every later mesh onto the wrong material. Never hand it a material array: split by group.
 */
function splitByGroups(geometry, materials) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
  const parts = [];
  for (const grp of groups) {
    const mat = materials[grp.materialIndex];
    if (!mat || (mat.transparent && mat.opacity === 0)) continue;
    const sub = new THREE.BufferGeometry();
    for (const k of Object.keys(g.attributes)) {
      const a = g.attributes[k];
      sub.setAttribute(k, new THREE.BufferAttribute(a.array.slice(grp.start * a.itemSize, (grp.start + grp.count) * a.itemSize), a.itemSize, a.normalized));
    }
    parts.push({ geometry: sub, material: mat });
  }
  return parts;
}

function addMesh(out, geometry, material, matrixWorld, name) {
  if (Array.isArray(material)) {
    let last = null;
    for (const { geometry: g, material: m } of splitByGroups(geometry, material)) last = addMesh(out, g, m, matrixWorld, name);
    return last;
  }
  const m = new THREE.Mesh(geometry, material);
  m.matrixAutoUpdate = false;
  m.matrix.copy(matrixWorld);
  m.matrixWorld.copy(matrixWorld);
  m.name = name;
  out.add(m);
  return m;
}

/** Bake world transforms and merge every single-material mesh that shares a material (fewer, bigger meshes). */
function mergeByMaterial(scene) {
  const groups = new Map();
  const keepers = [];
  for (const m of [...scene.children]) {
    if (!m.isMesh) continue;
    if (Array.isArray(m.material)) { keepers.push(m); continue; }
    let g = groups.get(m.material);
    if (!g) { g = []; groups.set(m.material, g); }
    g.push(m);
  }
  let before = 0, after = keepers.length;
  for (const [mat, list] of groups) {
    before += list.length;
    const wantColor = !!mat.vertexColors;
    const geos = list.map((mesh) => {
      let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', ...(wantColor ? ['color'] : [])].includes(k)) g.deleteAttribute(k);
      for (const k of Object.keys(g.morphAttributes)) delete g.morphAttributes[k];
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (wantColor && !g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
      // normalise attribute types (merge needs identical array types / normalisation)
      for (const k of Object.keys(g.attributes)) {
        const a = g.attributes[k];
        if (!(a.array instanceof Float32Array) || a.normalized || a.isInterleavedBufferAttribute) {
          const f = new Float32Array(a.count * a.itemSize);
          for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent ? a.getComponent(i, c) : a.array[i * a.itemSize + c];
          g.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize));
        }
      }
      g.clearGroups();
      g.applyMatrix4(mesh.matrixWorld);
      if (mesh.matrixWorld.determinant() < 0) {
        // mirrored transform: restore counter-clockwise winding
        for (const k of Object.keys(g.attributes)) {
          const a = g.attributes[k]; const n = a.itemSize; const arr = a.array;
          for (let t = 0; t < a.count; t += 3) for (let c = 0; c < n; c++) { const i1 = (t + 1) * n + c, i2 = (t + 2) * n + c; const tmp = arr[i1]; arr[i1] = arr[i2]; arr[i2] = tmp; }
        }
      }
      return g;
    });
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) { console.warn('[ptLab] merge failed for', mat.name || mat.type); continue; }
    for (const mesh of list) scene.remove(mesh);
    const mm = new THREE.Mesh(merged, mat);
    mm.name = `merged:${mat.name || mat.type}:${list.length}`;
    scene.add(mm);
    after++;
  }
  return { before: before + keepers.length, after };
}

export const DEFAULT_CFG = {
  glassRough: 0.02, glassAtten: 0.5, emissiveGain: 1, signGain: 1, apron: 'on',
  lightRadius: 0.12, fakeLights: 'drop', env: 'hemi', envIntensity: 1, hemiBoost: 1,
  extraLights: 'none',
};

export function buildPtScene(src, camera, cfg = DEFAULT_CFG) {
  const t0 = performance.now();
  src.updateMatrixWorld(true);
  const out = new THREE.Scene();
  const cache = new Map();
  const report = { meshes: 0, instancesExpanded: 0, tris: 0, kinds: {}, skipped: [], lights: [], hemi: null };
  const mw = new THREE.Matrix4(), im = new THREE.Matrix4(), ic = new THREE.Color();
  const tinted = new Map();
  src.traverseVisible((o) => {
    if (o.isLight) return;
    if (!o.isMesh || !o.geometry) return;
    if (!camera.layers.test(o.layers)) { report.skipped.push(`${o.name}:layers`); return; }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    // special geometry splits
    const k0 = classify(o, mats[0], cfg);
    if (!Array.isArray(o.material) && (k0 === 'vcolorEmissive' || k0 === 'backdrop')) {
      report.kinds[k0] = (report.kinds[k0] || 0) + 1;
      const { geometry, materials } = k0 === 'backdrop' ? splitBackdrop(o.geometry, o.material, 40, cfg.backdropGain ?? 1) : splitVertexColorEmissive(o.geometry, o.material);
      addMesh(out, geometry, materials, o.matrixWorld, o.name);
      report.meshes++; report.tris += geometry.attributes.position.count / 3;
      return;
    }
    const conv = mats.map((m) => convertMaterial(o, m, cfg, cache, report));
    if (conv.every((m) => !m)) return;
    const invisible = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0 });
    const material = Array.isArray(o.material) ? conv.map((m) => m || invisible) : conv[0];
    const triPer = (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
    if (o.isInstancedMesh) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, im);
        mw.multiplyMatrices(o.matrixWorld, im);
        let m = material;
        if (o.instanceColor && !Array.isArray(material)) {
          o.getColorAt(i, ic);
          const key = `${material.uuid}:${ic.getHexString()}:${ic.r.toFixed(2)}`;
          if (!tinted.has(key)) {
            const t = material.clone();
            if (t.emissive && material.emissive.getHex() !== 0 && material.color.getHex() === 0) t.emissive.multiply(ic); else t.color.multiply(ic);
            tinted.set(key, t);
          }
          m = tinted.get(key);
        }
        addMesh(out, o.geometry, m, mw, `${o.name}#${i}`);
        report.instancesExpanded++; report.tris += triPer;
      }
      return;
    }
    addMesh(out, o.geometry, material, o.matrixWorld, o.name);
    report.meshes++; report.tris += triPer;
  });
  // lights (world space)
  const wp = new THREE.Vector3(), wt = new THREE.Vector3();
  src.traverseVisible((o) => {
    if (!o.isLight || o.intensity <= 0) return;
    if (cfg.fakeLights === 'drop' && /neon-spill/.test(o.name)) { report.lights.push(`dropped ${o.name}`); return; }
    o.getWorldPosition(wp);
    const lid = `${o.type}:${o.name}@${wp.toArray().map((v) => v.toFixed(2))}`;
    if (cfg.dropLights && new RegExp(cfg.dropLights).test(lid)) { report.lights.push(`dropped ${lid}`); return; }
    const gain = Object.entries(cfg.lightGain ?? {}).find(([re]) => new RegExp(re).test(lid))?.[1] ?? 1;
    if (o.isSpotLight) {
      const l = new THREE.SpotLight(o.color, o.intensity * gain, o.distance, o.angle, o.penumbra, o.decay);
      l.position.copy(wp); o.target.getWorldPosition(wt); l.target.position.copy(wt);
      l.radius = cfg.lightRadius; l.name = o.name;
      out.add(l, l.target);
      report.lights.push(`spot ${o.name || ''} I=${(o.intensity * gain).toFixed(2)} @${wp.toArray().map((v) => v.toFixed(2))}`);
    } else if (o.isPointLight) {
      const l = new THREE.PointLight(o.color, o.intensity * gain, o.distance, o.decay);
      l.position.copy(wp); l.name = o.name; out.add(l);
      report.lights.push(`point ${o.name || ''} I=${(o.intensity * gain).toFixed(2)} @${wp.toArray().map((v) => v.toFixed(2))}`);
    } else if (o.isDirectionalLight) {
      const l = new THREE.DirectionalLight(o.color, o.intensity);
      l.position.copy(wp); o.target.getWorldPosition(wt); l.target.position.copy(wt); out.add(l, l.target);
      report.lights.push(`dir ${o.name || ''} I=${o.intensity.toFixed(2)}`);
    } else if (o.isRectAreaLight) {
      out.add(o.clone()); report.lights.push(`rect ${o.name}`);
    } else if (o.isHemisphereLight) {
      report.hemi = { sky: o.color.clone(), ground: o.groundColor.clone(), intensity: o.intensity };
    }
  });
  if (cfg.merge !== false) report.merged = mergeByMaterial(out);
  out.updateMatrixWorld(true);
  report.buildMs = Math.round(performance.now() - t0);
  report.materials = cache.size + tinted.size;
  report.skipped = [...new Set(report.skipped)];
  return { scene: out, report };
}

// the hall's env-scene light panels as real area lights (the raster env map is a PMREM of them)
function addHallPanels(scene, cfg, floorY) {
  const panel = (hex, k, pos, [w, h], look) => {
    const l = new THREE.RectAreaLight(hex, k, w, h);
    l.position.set(pos[0], pos[1] + floorY, pos[2]);
    l.lookAt(look[0], look[1] + floorY, look[2]);
    scene.add(l);
    return l;
  };
  const e = 0.55 * cfg.panelGain; // raster: scene.environmentIntensity 0.55 × panel radiance
  panel(0xfff0e0, 2.0 * e, [0.3, 4.6, 0.6], [3.0, 1.4], [0, 0, 0.2]);
  panel(0xffd8b0, 0.8 * e, [4.5, 2.2, -0.4], [1.4, 1.6], [0, 1, 0]);
}

// -------------------------------------------------------------------------------------------
// path tracer
// -------------------------------------------------------------------------------------------
let hdrCache = null;
async function loadHdr(url) {
  if (hdrCache?.url === url) return hdrCache.tex;
  const tex = await new HDRLoader().loadAsync(url);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  hdrCache = { url, tex };
  return tex;
}

export async function setupPt(userCfg = {}) {
  const cfg = { ...DEFAULT_CFG, panels: 'on', panelGain: 1, fStop: 4, focus: 'machine', bounces: 8, transmissiveBounces: 10, filterGlossy: 0.5, tiles: 2,
    toneMapping: 'aces', exposure: 0.85, bloom: 0.25, bloomRadius: 0.35, bloomThreshold: 1.8, denoise: 0, denoiseSigma: 3, denoiseThreshold: 0.05, vignette: 0.25,
    ...userCfg };
  const { W, H } = S;
  disposePt();
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.style.cssText = `width:${W}px;height:${H}px;display:block;`;
  const host = document.getElementById('pt-out');
  host.innerHTML = '';
  host.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping }[cfg.toneMapping] ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = cfg.exposure;
  S.renderer = renderer;

  // scene
  const t0 = performance.now();
  const { scene, report } = buildPtScene(S.srcScene, S.srcCamera, cfg);
  const floorY = S.kind === 'gacha' ? -0.8 : 0;
  if (cfg.panels === 'on') addHallPanels(scene, cfg, floorY);
  for (let i = 0; i < (cfg.dummies || 0); i++) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -5 - i, 0, 0.01, -5 - i, 0, 0, -5 - i, 0.01]), 3));
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x333333 })));
  }
  if (cfg.debugMaterials) {
    // id view: every mesh flat-emissive in a colour hashed from its index (checks material indexing)
    let i = 0;
    for (const c of [...scene.children]) {
      if (c.isLight) { scene.remove(c); continue; }
      if (!c.isMesh) continue;
      const col = new THREE.Color().setHSL(((i * 0.618034) % 1), 0.8, 0.5);
      c.material = new THREE.MeshBasicMaterial({ color: col });
      c.material = emissiveMat(col);
      c.userData.idColor = col;
      i++;
    }
  }
  // background + environment
  scene.background = new THREE.Color(0x050409);
  if (cfg.env === 'hdri') {
    scene.environment = await loadHdr('/machines/gacha/assets/env/studio_small_03_768.hdr');
    scene.environmentIntensity = cfg.envIntensity;
  } else if (cfg.env === 'hemi') {
    const g = new GradientEquirectTexture(64);
    const h = report.hemi ?? { sky: new THREE.Color(0x2a2440), ground: new THREE.Color(0x07060a), intensity: 0.35 };
    // three's hemisphere light: diffuse out = albedo * colour * I / π; a uniform env of radiance L gives albedo * L
    g.topColor.copy(h.sky).multiplyScalar(h.intensity * cfg.hemiBoost / Math.PI);
    g.bottomColor.copy(h.ground).multiplyScalar(h.intensity * cfg.hemiBoost / Math.PI);
    g.exponent = 1;
    g.update();
    scene.environment = g;
    scene.environmentIntensity = cfg.envIntensity;
  } else {
    scene.environment = null;
  }
  S.ptScene = scene;
  report.flattenMs = Math.round(performance.now() - t0);

  // camera
  const p = S.pose;
  const cam = new PhysicalCamera(p.fov, W / H, p.near, p.far);
  cam.position.copy(p.position); cam.quaternion.copy(p.quaternion);
  cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  if (cfg.fStop > 0) {
    cam.fStop = cfg.fStop;
    const focusPt = S.kind === 'claw' ? new THREE.Vector3(0, 1.0, 0.35) : new THREE.Vector3(0, 0.3, 0.1);
    cam.focusDistance = typeof cfg.focus === 'number' ? cfg.focus : cam.position.distanceTo(focusPt);
    cam.apertureBlades = 7;
  } else {
    cam.fStop = 1e6;
  }
  S.ptCamera = cam;

  // tracer
  const pt = new WebGLPathTracer(renderer);
  pt.renderDelay = 0; pt.minSamples = 1; pt.fadeDuration = 0;
  pt.rasterizeScene = false; pt.dynamicLowRes = false; pt.renderToCanvas = false;
  pt.bounces = cfg.bounces; pt.transmissiveBounces = cfg.transmissiveBounces; pt.filterGlossyFactor = cfg.filterGlossy;
  pt.multipleImportanceSampling = true;
  pt.tiles.set(cfg.tiles, cfg.tiles);
  const t1 = performance.now();
  pt.setScene(scene, cam);
  report.setSceneMs = Math.round(performance.now() - t1);
  try { const e = getBVHExtremes(pt._generator.bvh)[0]; report.bvh = { nodes: e.nodeCount, leaves: e.leafNodeCount, depth: e.depth, tris: e.tris }; } catch (e) { report.bvh = String(e); }
  if (cfg.random != null) { pt._pathTracer.material.setDefine('RANDOM_TYPE', cfg.random); pt._pathTracer.material.needsUpdate = true; }
  if (cfg.stackDepth) { pt._pathTracer.material.defines.BVH_STACK_DEPTH = cfg.stackDepth; pt._pathTracer.material.needsUpdate = true; }
  S.pt = pt;

  // composite: PT target (linear HDR) → [denoise] → bloom → tone map + sRGB → vignette
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType }));
  composer.setPixelRatio(1); composer.setSize(W, H);
  const tex = new TexturePass(null);
  const dn = new ShaderPass(new DenoiseMaterial({ sigma: cfg.denoiseSigma, threshold: cfg.denoiseThreshold, kSigma: 1 }), 'map');
  dn.enabled = !!cfg.denoise;
  const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), cfg.bloom, cfg.bloomRadius, cfg.bloomThreshold);
  bloom.enabled = cfg.bloom > 0;
  const outPass = new OutputPass();
  const vig = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uAmt: { value: cfg.vignette }, uAspect: { value: W / H } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; uniform float uAmt; uniform float uAspect; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0); float v = 1.0 - uAmt * smoothstep(0.25, 0.95, length(d) * 1.1); gl_FragColor = vec4(c.rgb * v, c.a); }',
  });
  vig.enabled = cfg.vignette > 0;
  composer.addPass(tex); composer.addPass(dn); composer.addPass(bloom); composer.addPass(outPass); composer.addPass(vig);
  S.composer = composer; S.passes = { tex, dn, bloom, outPass, vig };
  S.cfg = cfg;
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  report.gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
  report.textures = countTextures(scene);
  report.ptMeshes = scene.children.filter((c) => c.isMesh).length;
  S.report = report;
  return report;
}

function countTextures(scene) {
  const set = new Set();
  scene.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) for (const k of Object.keys(m)) { const v = m[k]; if (v?.isTexture) set.add(v); }
  });
  return set.size;
}

function present({ denoise = null } = {}) {
  const { composer, passes, pt } = S;
  passes.tex.map = pt.target.texture;
  if (denoise !== null) passes.dn.enabled = !!denoise;
  composer.render();
}

function gpuSync() {
  const gl = S.renderer.getContext();
  const px = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
}

/** Accumulate until `spp` samples (or `maxMs`); returns timing. Captures PNG data URLs at `checkpoints`. */
export async function render({ spp = 256, maxMs = 120000, checkpoints = [], denoiseAt = [], yieldEvery = 2, reset = false } = {}) {
  const { pt } = S;
  if (reset) { pt.reset(); }
  const shots = {};
  const cps = [...new Set(checkpoints)].sort((a, b) => a - b);
  // first sample includes shader compile
  const tc = performance.now();
  pt.renderSample();
  gpuSync();
  const firstMs = performance.now() - tc;
  const t0 = performance.now();
  const s0 = pt.samples;
  let iter = 0;
  const marks = [];
  while (pt.samples < spp && performance.now() - t0 < maxMs) {
    pt.renderSample();
    iter++;
    if (cps.length && pt.samples >= cps[0]) {
      const at = cps.shift();
      gpuSync();
      const ms = performance.now() - t0;
      marks.push({ spp: at, ms: Math.round(ms) });
      present({ denoise: false });
      shots[`raw_${at}`] = S.renderer.domElement.toDataURL('image/png');
      if (denoiseAt.includes(at)) {
        present({ denoise: true });
        shots[`dn_${at}`] = S.renderer.domElement.toDataURL('image/png');
      }
    }
    if (iter % yieldEvery === 0) await nextFrame();
  }
  gpuSync();
  const totalMs = performance.now() - t0;
  const n = pt.samples - s0;
  present({ denoise: !!S.cfg.denoise });
  return { firstSampleMs: Math.round(firstMs), samples: +pt.samples.toFixed(2), totalMs: Math.round(totalMs), msPerSample: +(totalMs / Math.max(1e-6, n)).toFixed(2), marks, shots };
}

export function capture({ denoise = null } = {}) {
  present({ denoise });
  return S.renderer.domElement.toDataURL('image/png');
}

/** Change post settings without re-tracing (exposure, tone mapping, bloom, denoise, vignette). */
export function setPost(p = {}) {
  const { renderer, passes } = S;
  if (p.exposure != null) renderer.toneMappingExposure = p.exposure;
  if (p.toneMapping) renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping }[p.toneMapping];
  if (p.bloom != null) { passes.bloom.strength = p.bloom; passes.bloom.enabled = p.bloom > 0; }
  if (p.bloomThreshold != null) passes.bloom.threshold = p.bloomThreshold;
  if (p.bloomRadius != null) passes.bloom.radius = p.bloomRadius;
  if (p.vignette != null) { passes.vig.uniforms.uAmt.value = p.vignette; passes.vig.enabled = p.vignette > 0; }
  if (p.denoiseSigma != null) passes.dn.material.uniforms.sigma.value = p.denoiseSigma;
  if (p.denoiseThreshold != null) passes.dn.material.uniforms.threshold.value = p.denoiseThreshold;
  passes.outPass.needsUpdate = true;
  if (passes.outPass.material) passes.outPass.material.needsUpdate = true;
}

export function report() { return S.report; }

export function memoryInfo() {
  const info = S.renderer?.info;
  return info ? { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length } : null;
}

function disposePt() {
  try { S.pt?.dispose(); } catch { /* */ }
  try { S.composer?.dispose?.(); } catch { /* */ }
  try { S.renderer?.dispose(); S.renderer?.forceContextLoss(); } catch { /* */ }
  S.pt = null; S.composer = null; S.renderer = null;
}

export async function disposeAll() {
  disposePt();
  try { S.api?.dispose(); } catch { /* */ }
  S.api = null;
}

function blobToDataUrl(b) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
}

/** Side-by-side: [raster | path traced] on one canvas, labelled. */
export async function sideBySide(leftUrl, rightUrl, labels = ['Raster (current)', 'Path traced']) {
  const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
  const [a, b] = await Promise.all([load(leftUrl), load(rightUrl)]);
  const c = document.createElement('canvas');
  c.width = a.width + b.width + 8; c.height = Math.max(a.height, b.height);
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(a, 0, 0); g.drawImage(b, a.width + 8, 0);
  g.font = '600 22px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillText(labels[0], 16, 34); g.fillText(labels[1], a.width + 24, 34);
  return c.toDataURL('image/png');
}

/** Debug: the flattened PT scene drawn by the plain rasteriser (checks the conversion, not the tracer). */
export function rasterPreview() {
  const { renderer, ptScene, ptCamera } = S;
  renderer.setRenderTarget(null);
  renderer.render(ptScene, ptCamera);
  return renderer.domElement.toDataURL('image/png');
}

/** Debug: every mesh in the source scene with its classification. */
export function inventory() {
  const rows = [];
  S.srcScene.traverseVisible((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    rows.push({
      name: o.name, type: o.type, path: pathOf(o),
      mats: mats.map((m) => ({ type: m.type, name: m.name, kind: classify(o, m, S.cfg ?? DEFAULT_CFG), transparent: m.transparent, opacity: +m.opacity.toFixed(3), map: !!m.map, emissiveMap: !!m.emissiveMap, color: m.color?.getHexString(), emissive: m.emissive?.getHexString(), vc: m.vertexColors, blending: m.blending, side: m.side })),
      groups: o.geometry.groups.length, verts: o.geometry.attributes.position.count,
    });
  });
  return rows;
}
function pathOf(o) { const p = []; let c = o.parent; while (c && p.length < 4) { p.push(c.name || c.type); c = c.parent; } return p.join('<'); }

/** Debug: statistics of the accumulated linear HDR image (NaN / Inf / max / mean luminance). */
export function targetStats() {
  const { renderer, pt } = S;
  const t = pt.target;
  const buf = new Float32Array(t.width * t.height * 4);
  renderer.readRenderTargetPixels(t, 0, 0, t.width, t.height, buf);
  let nan = 0, inf = 0, max = 0, sum = 0, n = 0, over10 = 0;
  for (let i = 0; i < buf.length; i += 4) {
    const L = 0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2];
    if (Number.isNaN(L)) { nan++; continue; }
    if (!Number.isFinite(L)) { inf++; continue; }
    if (L > max) max = L;
    if (L > 10) over10++;
    sum += L; n++;
  }
  return { nan, inf, max: +max.toFixed(2), mean: +(sum / Math.max(1, n)).toFixed(4), over10, w: t.width, h: t.height };
}

/** Debug: the lights the tracer sees (world position, intensity, colour). */
export function lightDump() {
  const out = [];
  S.ptScene.traverse((o) => { if (o.isLight) out.push([o.type, o.name, +o.intensity.toFixed(3), o.color.getHexString(), o.position.toArray().map((v) => +v.toFixed(2)), o.target ? o.target.position.toArray().map((v) => +v.toFixed(2)) : null]); });
  return out;
}

/** Debug: the path tracing material's defines + a few uniforms. */
export function ptDebug() {
  const m = S.pt._pathTracer.material;
  return {
    defines: { ...m.defines }, bounces: m.bounces, transmissiveBounces: m.transmissiveBounces,
    lightsCount: m.lights?.count, envIntensity: m.environmentIntensity, programs: S.renderer.info.programs?.length,
    features: Object.keys(m.materials.features._features),
  };
}

/** Ground-truth check: grey Lambert plane lit by one point light (1 cd at 1 m) → expected radiance albedo/π. */
export async function groundTruth({ glass = false, emitters = 0, spp = 64 } = {}) {
  const W = 64, H = 64;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial({ color: new THREE.Color(0.5, 0.5, 0.5), roughness: 1, metalness: 0 }));
  plane.rotation.x = -Math.PI / 2;
  scene.add(plane);
  const l = new THREE.PointLight(0xffffff, 1, 0, 2);
  l.position.set(0, 1, 0);
  scene.add(l);
  if (glass) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transmission: 1, roughness: 0.02, ior: 1.5, thickness: 0, side: THREE.DoubleSide }));
    g.rotation.x = -Math.PI / 2; g.position.y = 0.5; scene.add(g);
  }
  for (let i = 0; i < emitters; i++) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.01), new THREE.MeshStandardMaterial({ color: 0, emissive: new THREE.Color(1, 1, 1) }));
    e.position.set(3 + i, 0.5, 3); scene.add(e);
  }
  const cam = new THREE.PerspectiveCamera(20, 1, 0.1, 10);
  cam.position.set(0, 3, 0.001); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
  const pt = new WebGLPathTracer(renderer);
  pt.renderDelay = 0; pt.minSamples = 1; pt.fadeDuration = 0; pt.rasterizeScene = false; pt.dynamicLowRes = false; pt.renderToCanvas = false;
  pt.tiles.set(1, 1);
  pt.setScene(scene, cam);
  while (pt.samples < spp) { pt.renderSample(); await nextFrame(); }
  const buf = new Float32Array(W * H * 4);
  renderer.readRenderTargetPixels(pt.target, 0, 0, W, H, buf);
  const c = ((H / 2) * W + W / 2) * 4;
  const v = buf[c];
  pt.dispose(); renderer.dispose(); renderer.forceContextLoss();
  return { center: +v.toFixed(4), expected: +(0.5 / Math.PI).toFixed(4) };
}

/** Shared state for the WebGPU backend (ptGpu.js). */
export function labState() { return S; }
export function addHallPanelsTo(scene, cfg, floorY) { addHallPanels(scene, { panelGain: 1, ...cfg }, floorY); }
