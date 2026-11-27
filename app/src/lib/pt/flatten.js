// Path-traced stills (photoreal plan WP5): turn a live embed scene into a path-tracer-friendly copy.
//
// Port of the PT spike's buildPtScene (app/src/app/dev/lab/pt/ptLab.js), made reusable:
//   - world-space meshes, instanced meshes expanded, everything merged per material (fewer BVH leaves);
//   - raster-only hacks dropped (fake contact shadows, additive glow decals, the planar floor reflector,
//     glass tint shader layers, halos, light-decal spills);
//   - custom shaders swapped for physical materials (glass → transmissive MeshPhysical);
//   - unlit MeshBasic emitters (neon, LED strips, marquee, hall backdrop, signs) → emissive materials;
//   - the SAME photo rig as the raster: the hall's key / rim spots (soft, radius 0.12), the hemi as a
//     gradient environment, and the photo "cards" of the reflection env (vendor/photo CARD_PRESETS) as
//     real area lights that the camera does not see (they light and reflect, like the raster card env).
//
// Plain ES module, three only. Never mutates the source scene (materials are reused read-only or cloned).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Raster-only helpers by object name (never path traced). */
const HIDE_NAMES = new Set([
  'bulb-halos', 'glass-streaks', 'underglow-spill', 'key-light-occluder', 'glassFarTint', 'glassNearTint', 'glassFarRefl',
  'hall-contact', 'hall-pool', 'photo-floor-reflector', 'hall-apron', 'hall-carpet',
]);

export const FLATTEN_DEFAULTS = {
  glassRough: 0.02,      // clear acrylic / glass roughness
  glassAtten: 0.5,       // attenuation distance (m) of solid glass panes
  emissiveGain: 1,       // MeshBasic emitters (neon, LED, marquee)
  signGain: 1,           // distant hall signs
  backdropGain: 1,       // the bokeh wall
  lightRadius: 0.12,     // spot / point light radius (soft shadows; PLAN WP5: key spot radius 0.12)
  dropLights: null,      // RegExp source tested against "Type:name@x,y,z"
  lightGain: null,       // { regexSource: k }
  colorOverrides: null,  // [{ match(mat, mesh) → bool, color: hex, roughness?, clearcoat? }] — PT-only calibration
  merge: true,
};

const matsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []);

function classify(o, mat) {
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
    if (mat.transparent && mat.opacity < 0.9 && !mat.map && !mat.alphaMap) {
      if (/^ball-/.test(o.parent?.name || '')) return mat.side === THREE.BackSide ? 'skip' : 'shell';
      return 'glass';
    }
    return 'keep';
  }
  if (mat.isMeshLambertMaterial || mat.isMeshPhongMaterial) return 'keep';
  return 'skip';
}

/**
 * vendor/photo emissiveFalloff (the neon sheath, the claw's bulbs) dims an emitter's rim in the raster:
 * emission × mix(rim, core, (N·V)^pow). The tracer has no view-dependent emission, so the PT copy takes the
 * projected-area average of that factor over a cylinder (tubes) — the same mean radiance the raster shows.
 */
function falloffMean(mat) {
  const U = mat?.userData?.photoEmissive;
  if (!U) return 1;
  const rim = U.phRim.value, core = U.phCore.value, p = U.phPow.value;
  // mean over the projected width of a cylinder: ∫ cos^(p+1)θ dθ / 2, θ ∈ [−π/2, π/2]
  let acc = 0;
  const N = 64;
  for (let i = 0; i < N; i++) { const t = -Math.PI / 2 + ((i + 0.5) / N) * Math.PI; acc += Math.pow(Math.cos(t), p + 1); }
  const avg = (acc * Math.PI) / N / 2;
  return rim + (core - rim) * avg;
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

/** Re-group a geometry's triangles by a per-triangle key → { geometry (with groups), buckets[] }. */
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

const triColor = (g, t, c) => {
  const a = g.attributes.color;
  c.setRGB(0, 0, 0);
  if (!a) return c.setRGB(1, 1, 1);
  for (let v = 0; v < 3; v++) { c.r += a.getX(t * 3 + v) / 3; c.g += a.getY(t * 3 + v) / 3; c.b += a.getZ(t * 3 + v) / 3; }
  return c;
};

/**
 * Vertex-coloured unlit mesh (LED strips, neon tubes, the hall backdrop's brightness ramp) → one emissive
 * material per quantised triangle colour (the tracer's emission ignores vertex colours).
 */
function splitVertexColorEmissive(geo, mat, { k = 1, logSteps = 4 } = {}) {
  const c = new THREE.Color();
  const { geometry, buckets } = regroup(geo, (g, t) => {
    triColor(g, t, c);
    const L = Math.max(c.r, c.g, c.b);
    if (L < 1e-3) return { key: 'black', value: new THREE.Color(0, 0, 0) };
    const q = (x) => Math.round((x / L) * 10);
    const key = `${Math.round(Math.log2(L) * logSteps)}|${q(c.r)}|${q(c.g)}|${q(c.b)}`;
    const cc = c.clone();
    return { key, value: new THREE.Color(0, 0, 0), accumulate: (b) => b.value.add(cc) };
  });
  const base = mat.color.clone();
  const mats = buckets.map((b) => {
    const avg = b.value.clone().multiplyScalar(1 / Math.max(1, b.n)).multiply(base);
    // the backdrop keeps its photo (emissiveMap); its brightness ramp is the vertex colour
    return emissiveMat(avg, { map: mat.map, side: mat.side, k });
  });
  return { geometry, materials: mats };
}

/** The hall backdrop: subdivide (its ramp is per vertex) and split by vertex brightness into bands. */
function splitBackdrop(geo, mat, gain) {
  const p = geo.parameters;
  let src = geo;
  if (p && geo.type === 'CylinderGeometry' && geo.attributes.color) {
    // finer rows so the per-band (flat) emission follows the authored ramp closely
    const hi = new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, p.radialSegments, Math.max(p.heightSegments, 96), p.openEnded, p.thetaStart, p.thetaLength);
    // resample the authored vertex ramp (a function of height only) onto the new rows
    const ys = [], fs = [];
    const pos = geo.attributes.position, col = geo.attributes.color;
    for (let i = 0; i <= p.heightSegments; i++) { ys.push(pos.getY(i * (p.radialSegments + 1))); fs.push(col.getX(i * (p.radialSegments + 1))); }
    const f = (y) => {
      for (let i = 0; i < ys.length - 1; i++) {
        const a = ys[i], b = ys[i + 1];
        if ((y <= a && y >= b) || (y >= a && y <= b)) { const t = b === a ? 0 : (y - a) / (b - a); return fs[i] + (fs[i + 1] - fs[i]) * t; }
      }
      return fs[y > ys[0] === ys[0] > ys[ys.length - 1] ? 0 : ys.length - 1];
    };
    const hp = hi.attributes.position;
    const hc = new Float32Array(hp.count * 3);
    for (let i = 0; i < hp.count; i++) { const v = f(hp.getY(i)); hc[i * 3] = hc[i * 3 + 1] = hc[i * 3 + 2] = v; }
    hi.setAttribute('color', new THREE.BufferAttribute(hc, 3));
    src = hi;
  }
  const out = splitVertexColorEmissive(src, mat, { k: gain, logSteps: 8 });
  if (src !== geo) src.dispose();
  return out;
}

function convertMaterial(o, mat, cfg, cache, report) {
  const kind = classify(o, mat);
  report.kinds[kind] = (report.kinds[kind] || 0) + 1;
  if (kind === 'skip') { report.skipped.push(`${o.name || o.type}:${mat?.type}`); return null; }
  const key = `${kind}:${mat.uuid}`;
  if (cache.has(key)) return cache.get(key);
  let m;
  switch (kind) {
    case 'keep': {
      m = mat;
      const ov = cfg.colorOverrides?.find((r) => r.match(mat, o));
      // lacquer recipe (PLAN §1 #6): no sheen, no orange-peel clearcoat normal — clone only when needed
      const fk = mat.emissive && mat.emissive.getHex() !== 0 ? falloffMean(mat) : 1;
      if (ov || mat.sheen > 0 || mat.clearcoatNormalMap || fk !== 1) {
        m = mat.clone();
        if (mat.sheen > 0) m.sheen = 0;
        if (mat.clearcoatNormalMap) m.clearcoatNormalMap = null;
        if (fk !== 1) m.emissiveIntensity = mat.emissiveIntensity * fk;
        if (ov) {
          if (ov.color != null) m.color.set(ov.color);
          if (ov.roughness != null) m.roughness = ov.roughness;
          if (ov.clearcoat != null && 'clearcoat' in m) m.clearcoat = ov.clearcoat;
          report.overrides = (report.overrides || 0) + 1;
        }
      }
      break;
    }
    case 'glass': m = glassMat(mat, cfg); break;
    case 'thinGlass': m = glassMat(null, cfg, { thin: true }); break;
    case 'shell': {
      // capsule / ball shell: thin tinted clear plastic (the raster colour is premultiplied by its opacity)
      m = glassMat(null, cfg, { thin: true });
      m.color.copy(mat.color).multiplyScalar(1 / Math.max(0.05, mat.opacity)).lerp(new THREE.Color(1, 1, 1), 0.2);
      m.roughness = 0.04;
      break;
    }
    case 'black': m = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 }); break;
    case 'emissive': m = emissiveMat(mat.color, { map: mat.map, side: mat.side, k: cfg.emissiveGain * falloffMean(mat) }); break;
    case 'sign': m = emissiveMat(mat.color, { map: mat.map, alphaFrom: mat.map, transparent: true, side: THREE.DoubleSide, k: cfg.signGain }); break;
    case 'billboard': m = emissiveMat(mat.color, { map: mat.map, alphaFrom: mat.map, transparent: true, side: THREE.DoubleSide }); break;
    default: m = null;
  }
  cache.set(key, m);
  return m;
}

/**
 * three-gpu-pathtracer merges one group per *mesh* while spreading every material array, so a
 * multi-material mesh shifts every later mesh onto the wrong material. Never hand it an array: split by group.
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
    for (const { geometry: g, material: m } of splitByGroups(geometry, material)) addMesh(out, g, m, matrixWorld, name);
    return;
  }
  const m = new THREE.Mesh(geometry, material);
  m.matrixAutoUpdate = false;
  m.matrix.copy(matrixWorld);
  m.matrixWorld.copy(matrixWorld);
  m.name = name;
  out.add(m);
}

/** Bake world transforms and merge every mesh that shares a material. */
function mergeByMaterial(scene) {
  const groups = new Map();
  for (const m of [...scene.children]) {
    if (!m.isMesh || Array.isArray(m.material)) continue;
    let g = groups.get(m.material);
    if (!g) { g = []; groups.set(m.material, g); }
    g.push(m);
  }
  let before = 0, after = 0;
  for (const [mat, list] of groups) {
    before += list.length;
    const geos = list.map((mesh) => {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      for (const k of Object.keys(g.morphAttributes)) delete g.morphAttributes[k];
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      for (const k of Object.keys(g.attributes)) {
        const a = g.attributes[k];
        if (!(a.array instanceof Float32Array) || a.normalized || a.isInterleavedBufferAttribute) {
          const f = new Float32Array(a.count * a.itemSize);
          for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c);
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
    if (!merged) { after += list.length; continue; }
    for (const mesh of list) scene.remove(mesh);
    const mm = new THREE.Mesh(merged, mat);
    mm.name = `merged:${mat.name || mat.type}:${list.length}`;
    scene.add(mm);
    after++;
  }
  return { before, after };
}

const fmt = (v) => v.toArray().map((x) => x.toFixed(2)).join(',');

/**
 * Flatten `src` (as seen by `camera`) into a new scene for the path tracer.
 * @param {THREE.Scene} src
 * @param {THREE.Camera} camera  only objects on the camera's layers are kept
 * @param {Partial<typeof FLATTEN_DEFAULTS>} [userCfg]
 * @returns {{ scene: THREE.Scene, report: any }}
 */
export function flattenScene(src, camera, userCfg = {}) {
  const cfg = { ...FLATTEN_DEFAULTS, ...userCfg };
  const t0 = performance.now();
  src.updateMatrixWorld(true);
  const out = new THREE.Scene();
  const cache = new Map();
  const report = { meshes: 0, instancesExpanded: 0, tris: 0, kinds: {}, skipped: [], lights: [], hemi: null, rig: null };
  const mw = new THREE.Matrix4(), im = new THREE.Matrix4(), ic = new THREE.Color();
  const tinted = new Map();
  src.traverseVisible((o) => {
    if (o.isLight || !o.isMesh || !o.geometry) return;
    if (!camera.layers.test(o.layers)) { report.skipped.push(`${o.name}:layers`); return; }
    const mats = matsOf(o);
    const k0 = classify(o, mats[0]);
    if (!Array.isArray(o.material) && (k0 === 'vcolorEmissive' || k0 === 'backdrop')) {
      report.kinds[k0] = (report.kinds[k0] || 0) + 1;
      const { geometry, materials } = k0 === 'backdrop'
        ? splitBackdrop(o.geometry, o.material, cfg.backdropGain)
        : splitVertexColorEmissive(o.geometry, o.material, { k: cfg.emissiveGain * falloffMean(o.material) });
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
          const key = `${material.uuid}:${ic.getHexString()}`;
          if (!tinted.has(key)) {
            const t = material.clone();
            // emitters (bulbs, LEDs) carry their colour in the emission; plain parts in the albedo
            if (t.emissive && material.emissive.getHex() !== 0) t.emissive.multiply(ic);
            if (!(t.emissive && material.emissive.getHex() !== 0 && material.color.getHex() === 0)) t.color.multiply(ic);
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

  // lights (world space) ------------------------------------------------------------------------
  const wp = new THREE.Vector3(), wt = new THREE.Vector3();
  const dropRe = cfg.dropLights ? new RegExp(cfg.dropLights) : null;
  src.traverseVisible((o) => {
    if (!o.isLight || o.intensity <= 0) return;
    o.getWorldPosition(wp);
    const lid = `${o.type}:${o.name}@${fmt(wp)}`;
    // the cabinet's neon-spill points fake the neon's light; the emissive tubes light the scene for real
    if (/neon-spill/.test(o.name) || (dropRe && dropRe.test(lid))) { report.lights.push(`dropped ${lid}`); return; }
    const gain = Object.entries(cfg.lightGain ?? {}).find(([re]) => new RegExp(re).test(lid))?.[1] ?? 1;
    if (o.isSpotLight) {
      const l = new THREE.SpotLight(o.color, o.intensity * gain, o.distance, o.angle, o.penumbra, o.decay);
      l.position.copy(wp); o.target.getWorldPosition(wt); l.target.position.copy(wt);
      l.radius = cfg.lightRadius; l.name = o.name;
      out.add(l, l.target);
      report.lights.push(`spot ${o.name} I=${(o.intensity * gain).toFixed(2)} @${fmt(wp)}`);
    } else if (o.isPointLight) {
      const l = new THREE.PointLight(o.color, o.intensity * gain, o.distance, o.decay);
      l.position.copy(wp); l.name = o.name; out.add(l);
      report.lights.push(`point ${o.name} I=${(o.intensity * gain).toFixed(2)} @${fmt(wp)}`);
    } else if (o.isDirectionalLight) {
      const l = new THREE.DirectionalLight(o.color, o.intensity * gain);
      l.position.copy(wp); o.target.getWorldPosition(wt); l.target.position.copy(wt); out.add(l, l.target);
      report.lights.push(`dir ${o.name} I=${(o.intensity * gain).toFixed(2)}`);
    } else if (o.isRectAreaLight) {
      const l = o.clone(); l.matrixAutoUpdate = false; l.matrix.copy(o.matrixWorld); l.matrixWorld.copy(o.matrixWorld);
      out.add(l); report.lights.push(`rect ${o.name}`);
    } else if (o.isHemisphereLight) {
      report.hemi = { sky: o.color.clone(), ground: o.groundColor.clone(), intensity: o.intensity * gain };
    }
  });
  if (cfg.merge) report.merged = mergeByMaterial(out);
  out.updateMatrixWorld(true);
  report.buildMs = Math.round(performance.now() - t0);
  report.materials = cache.size + tinted.size;
  report.skipped = [...new Set(report.skipped)];
  return { scene: out, report };
}

/**
 * The photo rig's reflection "cards" (vendor/photo CARD_PRESETS) as area lights, so the path tracer gets the
 * same broad, shaped highlights (and their soft fill) as the raster's card env. RectAreaLights are invisible
 * to camera rays in three-gpu-pathtracer (`visibleToCameraRays` false), like the cards in the raster, which
 * exist only during the env capture.
 *
 * `distance`: the raster sees the cards through a PMREM captured at (0, cy, 0) — i.e. at infinity, with the
 * same angular size from every surface point. Real cards at their preset distance (≈3 m) have parallax: the
 * lower stand / pedestal faces then miss the front scrim entirely (they read black instead of the raster's
 * soft grey sheen). Pushing each card out from the capture centre by `distance` and growing it by the same
 * factor keeps its solid angle (so the same irradiance and highlight size) while cutting the parallax.
 * It must stay inside the hall's backdrop cylinder (R 9 m), or the wall occludes it.
 * @param {THREE.Scene} scene
 * @param {{cy:number, top:number, cards:any[]}} preset   CARD_PRESETS.claw | .gacha
 * @param {{origin?:THREE.Vector3, scale?:number, gain?:number, distance?:number}} [o]  origin = machine root world position
 * @returns {THREE.RectAreaLight[]}
 */
export function addCardLights(scene, preset, { origin = new THREE.Vector3(), scale = 1, gain = 1, distance = 1 } = {}) {
  const lights = [];
  const look = new THREE.Vector3(origin.x, preset.cy * scale + origin.y, origin.z);
  const p = new THREE.Vector3();
  for (const c of preset.cards) {
    if (!(c.k > 0)) continue;
    const y = Array.isArray(c.pos[1]) ? preset[c.pos[1][0]] + c.pos[1][1] : c.pos[1];
    p.set(c.pos[0] * scale + origin.x, y * scale + origin.y, c.pos[2] * scale + origin.z);
    p.sub(look).multiplyScalar(distance).add(look);
    // MeshBasic card radiance = linear colour × k  ↔  RectAreaLight radiance = colour × intensity
    const l = new THREE.RectAreaLight(new THREE.Color(c.color), c.k * gain, c.size[0] * scale * distance, c.size[1] * scale * distance);
    l.position.copy(p);
    l.lookAt(look);
    l.name = `pt-card-${c.name}`;
    l.visibleToCameraRays = false;
    scene.add(l);
    lights.push(l);
  }
  scene.updateMatrixWorld(true);
  return lights;
}
