// Photo pipeline: analytic contact occlusion from a set of spheres (photoreal fix round 1, new file).
//
//   const ao = createSphereAO({ max: 64 });
//   ao.patch(material, { indirect: 1, direct: 0.6 })   // any MeshStandard / MeshPhysical (chain-safe)
//   ao.set(i, worldCenter, radius); ao.count = n        // every frame, before rendering
//
// Why: screen-space AO (GTAO / N8AO) was tried on both machines and left halos and noise around the balls
// (PLAN §1 #4, WP2.8). Ball piles are spheres, so the exact occlusion of a sphere seen from a surface point
// is cheap to evaluate analytically (cos-weighted sphere solid angle, Quilez): no halos, no noise, no extra
// pass, stable in motion, and it costs only the pixels of the materials that use it.
//   occ_i = clamp(dot(n, d_i / l_i), 0, 1) * r_i² / l_i²,   d_i = c_i − p,   ao = Π (1 − occ_i)
// A sphere that contains p (capsule contents, the ball's own shell) is skipped, so a ball never shadows
// itself. ao scales indirect diffuse + indirect specular (env / probe) and, weaker, the direct light (a
// contact shadow for the soft overhead light, which casts no shadow map).
// photoreal r3 (additive): when a later patch declares `#define PH_AO_OUT` + a global `float phAoOut`, the
// occlusion is also written there (the claw adds its ceiling-LED specular after the lighting, occluded by it).
// Plain ES module: three only.
import * as THREE from 'three';
import { chainPatch } from './patch.js';

/**
 * @param {{max?: number, strength?: number}} [o]  max spheres (uniform array size), occlusion strength
 */
export function createSphereAO({ max = 64, strength = 1 } = {}) {
  const spheres = Array.from({ length: max }, () => new THREE.Vector4(0, -1e4, 0, 0));
  const U = { phAoS: { value: spheres }, phAoN: { value: 0 }, phAoK: { value: strength } };
  const MAX = max | 0;
  return {
    uniforms: U,
    get count() { return U.phAoN.value; },
    set count(n) { U.phAoN.value = Math.max(0, Math.min(MAX, n | 0)); },
    set(i, c, r) { if (i < MAX) spheres[i].set(c.x, c.y, c.z, r); },
    /**
     * @param {THREE.Material} material
     * @param {{indirect?: number, direct?: number}} [o]  how much of the occlusion the indirect / direct terms take
     */
    patch(material, { indirect = 1, direct = 0.6 } = {}) {
      const m = material;
      if (!m || !m.isMeshStandardMaterial) return;
      const L = { phAoI: { value: indirect }, phAoD: { value: direct } };
      chainPatch(m, 'photo-sphere-ao', () => `${MAX}`, (sh) => {
        Object.assign(sh.uniforms, U, L);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vPhAoW;')
          .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
	vPhAoW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
varying vec3 vPhAoW;
uniform vec4 phAoS[${MAX}]; uniform int phAoN; uniform float phAoK; uniform float phAoI; uniform float phAoD;
float phSphereAO(vec3 p, vec3 n) {
  float ao = 1.0;
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= phAoN) break;
    vec4 s = phAoS[i];
    vec3 d = s.xyz - p;
    float l2 = dot(d, d);
    if (l2 <= s.w * s.w * 1.0004) continue;      // p inside / on this sphere: its own shell or contents
    float l = sqrt(l2);
    float o = clamp(dot(n, d / l), 0.0, 1.0) * (s.w * s.w) / l2;
    ao *= 1.0 - clamp(o * phAoK, 0.0, 0.95);
  }
  return ao;
}`)
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  vec3 phAoN3 = inverseTransformDirection(normal, viewMatrix);
  float phAo = phSphereAO(vPhAoW, phAoN3);
#ifdef PH_AO_OUT
  phAoOut = phAo; // photoreal r3: exported for a later patch (claw interior LED specular), when it declares it
#endif
  reflectedLight.indirectDiffuse *= mix(1.0, phAo, phAoI);
  reflectedLight.indirectSpecular *= mix(1.0, phAo, phAoI);
  reflectedLight.directDiffuse *= mix(1.0, phAo, phAoD);
  reflectedLight.directSpecular *= mix(1.0, phAo, phAoD);
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= mix(1.0, phAo, phAoI);
  clearcoatSpecularDirect *= mix(1.0, phAo, phAoD);
#endif
}`);
      });
      return L;
    },
  };
}
