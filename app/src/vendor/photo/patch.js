// Photo pipeline: chain-safe shader patches for three's built-in lit materials.
//
//   layerPatch(material, { ds, dsc, imp, scale, r, c, imp2, scale2, o })   → uniforms (live-editable)
//   emissiveFalloff(material, { rim, core, pow, vertexColor })              → uniforms (live-editable)
//
// CHAIN SAFETY: every patch keeps the material's previous onBeforeCompile (calls it first) and folds the
// previous customProgramCacheKey into its own, so patches stack with each other and with the machines' own
// patches (e.g. the claw's backdrop-print spec kill). Re-applying the same patch to a material REPLACES
// that patch (it does not stack a second copy). All numbers live in uniforms: changing them needs no
// recompile; only switching a map on/off (imp, imp2) changes the program.
// Plain ES module: three only.
import * as THREE from 'three';

const ownKeyOf = (m) => (Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey : null);

/**
 * Install `fn(shader, renderer)` as a named patch on `m`, after whatever was there before.
 * @param {THREE.Material} m
 * @param {string} id      patch id (re-installing the same id replaces it)
 * @param {() => string} key  this patch's program-cache key part (must encode every #define-like choice)
 * @param {(shader:any, renderer:any) => void} fn
 */
export function chainPatch(m, id, key, fn) {
  const store = (m.userData.photoPatches ??= {});
  const prevState = store[id];
  // if our previous copy of this patch is still the outermost one, unwrap it; otherwise (someone wrapped
  // after us) wrap the current chain: our old copy stays inside but becomes a no-op (see `live` below)
  let prevOBC, prevKey;
  if (prevState && m.onBeforeCompile === prevState.obc) {
    prevOBC = prevState.prevOBC;
    prevKey = prevState.prevKey;
  } else {
    if (prevState) prevState.live = false;
    prevOBC = m.onBeforeCompile;
    const own = ownKeyOf(m);
    // a default key is the source of onBeforeCompile: capture it now, before we replace it
    prevKey = own ? own.bind(m) : (() => { const s = String(prevOBC); return () => s; })();
  }
  const state = { live: true, prevOBC, prevKey, obc: null };
  state.obc = function photoPatchedOBC(shader, renderer) {
    if (typeof prevOBC === 'function') prevOBC.call(this, shader, renderer);
    if (state.live) fn(shader, renderer);
  };
  store[id] = state;
  m.onBeforeCompile = state.obc;
  m.customProgramCacheKey = function photoPatchedKey() { return `${prevKey()}|${id}:${state.live ? key() : '-'}`; };
  m.needsUpdate = true;
}

const vec2 = (v, d) => new THREE.Vector2(...(Array.isArray(v) ? v : d));

/**
 * Lookdev layer for MeshStandard / MeshPhysical materials (port of the materials spike's E.layer):
 *  - ds / dsc: scale of punctual-light specular (base / clearcoat) after lights_fragment_end. 0 = highlights
 *    only from the reflection env's shaped sources (no pinpoint "constellations"), 1 = unchanged.
 *  - imp + scale: object-space triplanar grayscale map (weights pow(|n|, 4)), RED channel = I in [0, 1]:
 *      roughness           *= r.x + r.y * I
 *      clearcoatRoughness  *= c.x + c.y * I   (clamped to [0.0525, 1])
 *  - imp2 + scale2 + o: second map I2 adds a faint smear to opacity: diffuseColor.a += o * I2.
 * `scale` is in repeats per metre of object space.
 * @param {THREE.Material} material
 * @param {{ds?:number, dsc?:number, imp?:THREE.Texture|null, scale?:number, r?:number[], c?:number[], imp2?:THREE.Texture|null, scale2?:number, o?:number}} [opts]
 * @returns {Record<string, {value:any}>} the patch uniforms
 */
export function layerPatch(material, { ds = 1, dsc, imp = null, scale = 2, r = [1, 0], c = [1, 0], imp2 = null, scale2 = 2, o = 0 } = {}) {
  const m = material;
  if (!m || !m.isMeshStandardMaterial) return null;
  const U = {
    phImp: { value: imp }, phScale: { value: scale }, phR: { value: vec2(r, [1, 0]) }, phC: { value: vec2(c, [1, 0]) },
    phDS: { value: ds }, phDSC: { value: dsc ?? ds }, phImp2: { value: imp2 }, phScale2: { value: scale2 }, phO: { value: o },
  };
  m.userData.photoLayer = U;
  const has1 = !!imp, has2 = !!imp2;
  chainPatch(m, 'photo-layer', () => `${has1 ? 1 : 0}${has2 ? 1 : 0}`, (sh) => {
    Object.assign(sh.uniforms, U);
    if (has1 || has2) {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPhP;\nvarying vec3 vPhN;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n\tvPhP = transformed; vPhN = objectNormal;');
    }
    let f = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform float phDS; uniform float phDSC;
${has1 || has2 ? `varying vec3 vPhP; varying vec3 vPhN;
float phTri(sampler2D t, float s) {
  vec3 w = pow(abs(normalize(vPhN)), vec3(4.0)); w /= (w.x + w.y + w.z + 1e-5);
  return texture2D(t, vPhP.yz * s).r * w.x + texture2D(t, vPhP.xz * s).r * w.y + texture2D(t, vPhP.xy * s).r * w.z;
}` : ''}
${has1 ? 'uniform sampler2D phImp; uniform float phScale; uniform vec2 phR; uniform vec2 phC;' : ''}
${has2 ? 'uniform sampler2D phImp2; uniform float phScale2; uniform float phO;' : ''}`);
    if (has1) {
      f = f.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
float phI = phTri(phImp, phScale);
roughnessFactor = clamp(roughnessFactor * (phR.x + phR.y * phI), 0.0, 1.0);`);
      f = f.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoatRoughness = clamp(material.clearcoatRoughness * (phC.x + phC.y * phI), 0.0525, 1.0);
#endif`);
    }
    if (has2) {
      f = f.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>
diffuseColor.a = clamp(diffuseColor.a + phO * phTri(phImp2, phScale2), 0.0, 1.0);`);
    }
    f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.directSpecular *= phDS;
#ifdef USE_CLEARCOAT
clearcoatSpecularDirect *= phDSC;
#endif`);
    sh.fragmentShader = f;
  });
  return U;
}

/**
 * Glass-bulb / neon-sheath emission: brighter core facing the camera, darker saturated rim.
 *   emission *= mix(rim, core, pow(|N·V|, pow))      (× vertex colour if vertexColor)
 * Works on lit materials (scales totalEmissiveRadiance) and on MeshBasicMaterial (scales outgoingLight,
 * e.g. the claw's unlit 'neon-tubes').
 * @param {THREE.Material} material
 * @param {{rim?:number, core?:number, pow?:number, vertexColor?:boolean}} [opts]
 */
export function emissiveFalloff(material, { rim = 0.35, core = 1, pow = 1.6, vertexColor = false } = {}) {
  const m = material;
  if (!m) return null;
  const U = { phRim: { value: rim }, phCore: { value: core }, phPow: { value: pow } };
  m.userData.photoEmissive = U;
  const lit = !!m.isMeshStandardMaterial || !!m.isMeshPhongMaterial || !!m.isMeshLambertMaterial;
  chainPatch(m, 'photo-emissive', () => `${lit ? 'L' : 'B'}${vertexColor ? 1 : 0}`, (sh) => {
    Object.assign(sh.uniforms, U);
    // lit materials always define objectNormal (skinning / morph aware); MeshBasic only with an envMap,
    // so it uses the raw normal attribute (always declared by three's shader prefix)
    const nrm = lit ? 'objectNormal' : 'normal';
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPhEN;\nvarying vec3 vPhEV;')
      .replace('#include <project_vertex>', `#include <project_vertex>\n\tvPhEN = normalize(normalMatrix * ${nrm}); vPhEV = -mvPosition.xyz;`);
    const fall = `float phNV = clamp(abs(dot(normalize(vPhEN), normalize(vPhEV))), 0.0, 1.0);
float phK = mix(phRim, phCore, pow(phNV, phPow));`;
    const vc = vertexColor ? `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )
phE *= vColor.rgb;
#endif` : '';
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPhEN;\nvarying vec3 vPhEV;\nuniform float phRim; uniform float phCore; uniform float phPow;');
    if (lit) {
      f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ ${fall}
vec3 phE = vec3(phK);${vc}
totalEmissiveRadiance *= phE; }`);
    } else {
      f = f.replace('#include <opaque_fragment>', `{ ${fall}
vec3 phE = vec3(phK);
outgoingLight *= phE; }
#include <opaque_fragment>`);
    }
    sh.fragmentShader = f;
  });
  return U;
}

/** Remove all photo patches from a material (restores the chain that was there before the first one). */
export function removePatches(material) {
  const store = material?.userData?.photoPatches;
  if (!store) return;
  for (const st of Object.values(store)) st.live = false;
  material.needsUpdate = true;
}
