// One capsule mesh per physics capsule, kept in sync with the (interpolated) Rapier bodies.
//
// Colours come from the capsule's stable physics seed (makeRng(entry.seed)), so every view of the same
// capsule agrees. Meshes are created lazily (refilled capsules appear when their body materialises),
// hidden while a capsule is still 'pending', and dropped when the capsule is removed — except for the one
// handed over to the reveal via detach(), which the reveal owns from then on.
import * as THREE from 'three';
import { createCapsuleMesh, capsuleColors, warmCapsuleMaterials, CAPSULE_R3, CAPSULE_DATA_W, deepShade, accentShade } from '../capsule/capsuleMesh.js';   // look v3 polish: + accentShade
import { makeRng } from '../shared/rng.js';
import { CAPSULE, FLOOR_Y } from '../config.js';
import { createSphereAO } from '../../photo/index.js';   // photoreal r3: capsule → wheel / floor-ring contact occlusion

// photoreal r3: per-capsule variation (judges: "every capsule carries the same gloss") — ranges of the per-capsule
// jitter written to the data texture (capsule/capsuleMesh.js CAPSULE_R3): value ±, per-channel hue ±, roughness ±,
// coat roughness ±, reflection strength ±. Stable per capsule (from its physics seed).
// look v2: hue 0.035 → 0.02, spec 0.3 → 0.2 (juicy: every capsule keeps a saturated colour and a glint)
const JITTER = { value: 0.07, hue: 0.02, rough: 0.06, coat: 0.04, spec: 0.2 };
const NB = 4;                 // neighbours per capsule in the data texture (6 cost +0.25 ms at pr 2 for no visible gain)
const NB_RANGE = 2.9;         // only neighbours whose centres are closer than NB_RANGE × R (≈ touching / next shell)

/**
 * look v2: the finish mix (claw prize balls: glossy 34 %, metal 26 %, capsule 12 %, glitter 16 %, pearl 12 %; the gacha
 * keeps more plain plastic so it still reads as a capsule machine). Cumulative thresholds, see finishOf().
 */
export const FINISH_MIX = [['gloss', 0.26], ['twoTone', 0.2], ['clear', 0.14], ['metal', 0.14], ['glitter', 0.14], ['pearl', 0.12]];
const CREAM = '#f4f1ea';
const SOFT_REMAP = { metal: 'gloss', pearl: 'gloss', glitter: 'gloss' };   // look v3 (finishOf); all → one-mesh 'gloss': no extra draw calls
/** Stable finish + colours of a capsule from its seed and the host palette picker ({top, bottom}). */
export function finishOf(seed, { top, bottom, accent: accentHex = null, shade = null }, lookFinish = 'current') {   // look v3: + lookFinish; polish: + accent, shade (tonal palettes)
  const rnd = makeRng((seed ^ 0x2f6b8a1d) >>> 0);
  let u = rnd(), finish = FINISH_MIX[FINISH_MIX.length - 1][0];
  for (const [f, p] of FINISH_MIX) { if (u < p) { finish = f; break; } u -= p; }
  // look v3: a soft look has no mirror finishes — metal / pearl / glitter → one soft colour (twoTone + clear stay)
  // (same rng sequence: the colours of every other capsule stay put)
  // look v3 polish: … and the old mirror-metal share (14 %) keeps the pile's darks as black-cherry capsules (accentShade)
  const accent = lookFinish !== 'current' && finish === 'metal';
  if (lookFinish !== 'current' && SOFT_REMAP[finish]) finish = SOFT_REMAP[finish];
  if (accent) { top = accentHex || accentShade(top); bottom = top; }
  // look v2 r2: a solid seed's second colour is the deep shade of its top (was cream: too many white halves)
  const other = bottom !== top ? bottom : shade || deepShade(top) || CREAM;   // look v3 polish: + shade
  const r2 = rnd();
  switch (finish) {
    case 'twoTone': return { finish, top, bottom: other };
    // the claw's clear capsule: a clear (faintly tinted) shell on a coloured bottom with a toy in another colour
    case 'clear': return { finish, top: r2 < 0.5 ? '#ffffff' : other, bottom: top, toy: other === top ? CREAM : other, toyShape: Math.floor(rnd() * 3) };
    default: return { finish, top, bottom: top };
  }
}

/**
 * photoreal r3: the per-capsule data texture (one row per capsule, see capsuleMesh.js CAPSULE_R3) — neighbour spheres
 * for contact / specular occlusion, colour + gloss jitter, wheel-floor height. Re-written only when a capsule moved.
 */
function createCapsuleData() {
  let cap = 0, tex = null, data = null;
  const free = [];
  let next = 0;
  function ensure(n) {
    if (n <= cap) return;
    const ncap = Math.max(256, 1 << Math.ceil(Math.log2(n)));
    const nd = new Float32Array(CAPSULE_DATA_W * 4 * ncap);
    if (data) nd.set(data);
    tex?.dispose();
    data = nd; cap = ncap;
    tex = new THREE.DataTexture(data, CAPSULE_DATA_W, cap, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
  }
  ensure(256);
  return {
    get texture() { return tex; },
    get data() { return data; },
    alloc() { const i = free.length ? free.pop() : next++; ensure(i + 1); return i; },
    release(i) { if (i >= 0) { data.fill(0, i * CAPSULE_DATA_W * 4, (i + 1) * CAPSULE_DATA_W * 4); free.push(i); } },
    dirty() { tex.needsUpdate = true; },
    dispose() { tex?.dispose(); tex = null; },
  };
}

/**
 * @param {object} o
 * @param {(entry) => {top:string,bottom:string}} [o.colorsFor]  colour picker per physics entry (default: palette by seed)
 * @param {THREE.Object3D} [o.parent=scene]  where the capsule root is added (e.g. a scaled rig group)
 */
export function createCapsuleView({ scene, phys, detail = 'medium', colorsFor = null, parent = scene, lookFinish = 'current', tonal = false }) {   // look v3: + lookFinish; look v3 polish: + tonal (a shade-ladder palette, capsuleMesh.js tonalColor)
  const root = new THREE.Group();
  root.name = 'capsules';
  parent.add(root);
  let pickColors = colorsFor || ((e) => capsuleColors(makeRng(e.seed)));
  let curLook = lookFinish;   // look v3: 'current' | 'satin' | 'pastel' | 'jelly'
  warmCapsuleMaterials(curLook);

  const views = new Map();           // capsule id → capsule mesh api
  let curDetail = detail;

  // photoreal r3: per-capsule data (row index via the capsule's morph influence)
  const cdata = createCapsuleData();
  const bindData = () => { CAPSULE_R3.capData.value = cdata.texture; };
  const setRow = (v, row) => {
    v.group.userData.capRow = row;
    for (const h of v.meshes) if (h.morphTargetInfluences) h.morphTargetInfluences[0] = row + 1;   // look v2: v.meshes (+ merged)
  };
  function initRow(v, e) {
    const row = cdata.alloc();
    setRow(v, row);
    for (const h of v.meshes) h.onBeforeRender = bindData;   // look v2: v.meshes (+ merged)
    const rnd = makeRng((e.seed ^ 0x5bd1e995) >>> 0);
    const val = 1 + (rnd() * 2 - 1) * JITTER.value;
    const d = cdata.data, o = row * CAPSULE_DATA_W * 4;
    for (let c = 0; c < 3; c++) d[o + 24 + c] = val * (1 + (rnd() * 2 - 1) * JITTER.hue);
    d[o + 27] = 1 + (rnd() * 2 - 1) * JITTER.spec;   // reflection strength (wear / dust)
    d[o + 28] = (rnd() * 2 - 1) * JITTER.rough;
    d[o + 29] = (rnd() * 2 - 1) * JITTER.coat;
    for (let i = 0; i < NB; i++) d[o + i * 4 + 3] = 0;
    lastHash = NaN;   // force a neighbour pass
  }
  // photoreal r3: the lowest capsules occlude the zinc wheel / floor ring / cover under the pile (attachFloorAO)
  let floorAO = null;
  const FLOOR_AO_MAX = 48;
  const wp = [];                     // scratch: world centres
  const tmp = new THREE.Vector3(), floorW = new THREE.Vector3(), sc = new THREE.Vector3();
  let lastHash = NaN;
  // look v2: the globe's cap light (rig-local position, see capsuleMesh.js CAPSULE_R3 texels 4–5); off until set
  const capLight = { pos: new THREE.Vector3(0, 0.6, 0.02), color: new THREE.Color(1, 1, 1), gain: 0, soft: 0.1, ver: 0 };
  const lightW = new THREE.Vector3();
  /** Neighbours (world space) for every visible capsule in the machine; skipped while nothing moved. */
  function updateNeighbours() {
    const list = [];
    for (const v of views.values()) if (v.group.visible && v.group.userData.capRow >= 0 && v.group.parent === root) list.push(v);
    root.updateWorldMatrix(true, false);
    root.matrixWorld.decompose(tmp, new THREE.Quaternion(), sc);
    const k = sc.x, Rw = CAPSULE.radius * k;
    let hash = k * 7.31 + capLight.ver * 0.917;   // look v2: + cap light changes
    for (let i = 0; i < list.length; i++) {
      const p = (wp[i] ??= new THREE.Vector3()).copy(list[i].group.position).applyMatrix4(root.matrixWorld);
      hash += p.x * 1.7 + p.y * 3.1 + p.z * 5.3 + i * 1e-3;
    }
    if (hash === lastHash) return;
    lastHash = hash;
    floorW.set(0, FLOOR_Y, 0).applyMatrix4(root.parent ? root.parent.matrixWorld : root.matrixWorld);
    lightW.copy(capLight.pos).applyMatrix4(root.matrixWorld);   // look v2
    const lg = capLight.gain * k * k, ls = (capLight.soft * k) ** 2, lc = capLight.color;
    const d = cdata.data, lim2 = (NB_RANGE * Rw) ** 2;
    const best = new Array(NB), bd = new Float64Array(NB);
    for (let i = 0; i < list.length; i++) {
      const p = wp[i];
      let n = 0;
      for (let j = 0; j < list.length; j++) {
        if (j === i) continue;
        const q = wp[j];
        const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > lim2) continue;
        if (n < NB) { best[n] = j; bd[n] = d2; n++; continue; }
        let w = 0; for (let t = 1; t < NB; t++) if (bd[t] > bd[w]) w = t;
        if (d2 < bd[w]) { best[w] = j; bd[w] = d2; }
      }
      const o = list[i].group.userData.capRow * CAPSULE_DATA_W * 4;
      for (let t = 0; t < NB; t++) {
        if (t < n) { const q = wp[best[t]]; d[o + t * 4] = q.x; d[o + t * 4 + 1] = q.y; d[o + t * 4 + 2] = q.z; d[o + t * 4 + 3] = Rw; }
        else d[o + t * 4 + 3] = 0;
      }
      // look v2: no wheel-floor occlusion once a capsule is below the floor (chute / tray): it kept a dark underside there
      // and lost it at detach (a visible jump as the reveal picked it up)
      d[o + 30] = p.y < floorW.y - Rw ? -1e4 : floorW.y; d[o + 31] = Rw;
      d[o + 16] = lightW.x; d[o + 17] = lightW.y; d[o + 18] = lightW.z; d[o + 19] = lg;   // look v2: cap light
      d[o + 20] = lc.r; d[o + 21] = lc.g; d[o + 22] = lc.b; d[o + 23] = ls;
    }
    cdata.dirty();
    if (floorAO) {
      const idx = list.map((_, i) => i).sort((a, b) => wp[a].y - wp[b].y);
      const n = Math.min(FLOOR_AO_MAX, idx.length);
      for (let t = 0; t < n; t++) floorAO.set(t, wp[idx[t]], Rw);
      floorAO.count = n;
    }
  }

  function ensure(e) {
    let v = views.get(e.id);
    if (!v) {
      // look v2: a finish per capsule (stable from its seed), colours from the host palette picker
      v = createCapsuleMesh({ ...finishOf(e.seed, pickColors(e), curLook), detail: curDetail, lookFinish: curLook, tonal });   // look v3: + lookFinish; polish: + tonal
      v.group.userData.capsuleId = e.id;
      initRow(v, e);   // photoreal r3
      root.add(v.group);
      views.set(e.id, v);
    }
    return v;
  }

  /** Call once per frame after phys.step(). */
  function sync() {
    for (const e of phys.capsules) {
      const v = views.get(e.id);
      if (!e.body) {
        if (!v) continue;
        if (e.state === 'removed') { cdata.release(v.group.userData.capRow); v.dispose(); views.delete(e.id); } else v.group.visible = false;   // r3: + release
        continue;
      }
      const view = v || ensure(e);
      view.group.visible = true;
      phys.getTransform(e.id, view.group.position, view.group.quaternion);
    }
    updateNeighbours();   // photoreal r3
  }

  const api = {
    root,
    sync,
    get: (id) => views.get(id) || null,
    /** Hand a capsule mesh over (e.g. to the reveal): it is re-parented to the scene in world space. */
    detach(id) {
      const v = views.get(id);
      if (!v) return null;
      views.delete(id);
      v.split();   // look v2: the reveal animates the two halves
      // look v2: the reveal capsule KEEPS its row (colour jitter, gloss offsets, cap light) so it does not change colour as
      // it leaves the machine; only the pile terms go (no neighbours, no wheel floor). Freed when the reveal disposes it.
      const row = v.group.userData.capRow;
      if (row >= 0) {
        const d = cdata.data, o = row * CAPSULE_DATA_W * 4;
        for (let i = 0; i < NB; i++) d[o + i * 4 + 3] = 0;
        d[o + 30] = -1e4;
        cdata.dirty();
        const dispose0 = v.dispose;
        v.dispose = () => { dispose0(); if (v.group.userData.capRow >= 0) { cdata.release(v.group.userData.capRow); setRow(v, -1); } };
      }
      v.group.scale.setScalar(1);
      scene.attach(v.group);
      return v;
    },
    /** Visible capsule groups for the given ids (raycast targets). */
    groups(ids) { const out = []; for (const id of ids) { const v = views.get(id); if (v && v.group.visible) out.push(v.group); } return out; },
    setDetail(d) {
      curDetail = d;
      for (const v of views.values()) v.setDetail(d, { insert: false });
    },
    /** Rebuild every capsule mesh with new colours (meshes are cheap: shared geometry + cached materials). */
    recolor(fn) {
      if (fn) pickColors = fn;
      for (const v of views.values()) { cdata.release(v.group.userData.capRow); v.dispose(); }   // r3: + release
      views.clear();
      sync();
    },
    get count() { return views.size; },
    /** look v3: the soft look finish of every capsule in the machine ('current' | 'satin' | 'pastel' | 'jelly'); rebuilds them. */
    get lookFinish() { return curLook; },
    setLookFinish(f) {
      if (f === curLook) return;
      curLook = f;
      warmCapsuleMaterials(curLook);
      api.recolor();
    },
    /**
     * look v2: the globe's cap light — a soft point light under the lid (rig-local `pos`), irradiance
     * gain / (d² + soft²) × colour on the capsules only (capsuleMesh.js CAPSULE_R3). gain 0 = off.
     */
    setCapLight({ pos, color, gain, soft } = {}) {
      if (pos) capLight.pos.fromArray(pos);
      if (color != null) capLight.color.set(color);
      if (gain != null) capLight.gain = gain;
      if (soft != null) capLight.soft = soft;
      capLight.ver++;
    },
    /**
     * photoreal r3: analytic sphere occlusion (photo/contactAO.js) from the lowest capsules on the given materials
     * (the machine's own zinc: wheel disc, floor ring, cover) — dark contact under the pile, no punctual glints
     * between the bottom row.
     */
    attachFloorAO(materials) {
      floorAO ??= createSphereAO({ max: FLOOR_AO_MAX, strength: 1.6 });
      for (const m of materials) floorAO.patch(m, { indirect: 1, direct: 0.85 });
      lastHash = NaN;
    },
    dispose() {
      for (const v of views.values()) v.dispose();
      views.clear();
      root.removeFromParent();
      if (CAPSULE_R3.capData.value === cdata.texture) CAPSULE_R3.capData.value = null;   // r3
      cdata.dispose();
    },
  };
  root.userData.capsuleView = api;   // look v2: the arcade photo profile finds the view through the rig (setCapLight)
  return api;
}
