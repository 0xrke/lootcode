// Photo pipeline: neon tubes as real light sources (high tier only).
//
//   const neon = createNeonAreaLights(cabinetGroup, segments, { width: 0.012 });
//   per frame: neon.setGain(NEON_GAIN * k)      (follow the cabinet's own neon chase / flash)
//   neon.dispose()
//
//   segments: [{ a: [x,y,z], b: [x,y,z], color, sides: ['in','front'], intensity? }] in `parent` space.
//   Each side becomes one RectAreaLight (width × |b − a|) at the tube's centre, facing:
//     'in'    horizontally toward the parent's centre axis (grazes the cabinet face between two posts)
//     'out'   the opposite of 'in'
//     'front' along ±z away from the centre (front posts face +z, back posts −z)
//     'back'  the opposite of 'front'
//     'up' / 'down', or an explicit direction [x, y, z]
//
// BUDGET: RectAreaLights are evaluated for every lit pixel on screen. Measured (lead spike, M4 Max): 10 rects
// cost +3.8 ms at pr 1.5. Ship ≤ 4 per machine; if that is still over +1.5 ms at pr 2, use the floor-only
// line lights instead (createFloorLineLights below): same streaks on the floor, cost only on floor pixels.
// Plain ES module: three + three/addons only.
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

let ltcReady = false;
/** RectAreaLight needs its LTC lookup tables once per page. */
export function initAreaLights() {
  if (ltcReady) return;
  RectAreaLightUniformsLib.init();
  ltcReady = true;
}

const v3 = (p) => (p && p.isVector3 ? p.clone() : new THREE.Vector3(...p));

function sideDir(side, mid, axis) {
  if (Array.isArray(side) || side?.isVector3) return v3(side).normalize();
  const hz = new THREE.Vector3(-mid.x, 0, 0);
  switch (side) {
    case 'in': case 'out': {
      // horizontal, perpendicular to the tube, toward the centre axis (x = 0) — or toward z = 0 for x-aligned tubes
      let d = Math.abs(axis.x) > 0.7 ? new THREE.Vector3(0, 0, -mid.z) : hz;
      if (d.lengthSq() < 1e-8) d = new THREE.Vector3(0, 0, -1);
      d.normalize();
      return side === 'in' ? d : d.negate();
    }
    case 'front': return new THREE.Vector3(0, 0, mid.z >= 0 ? 1 : -1);
    case 'back': return new THREE.Vector3(0, 0, mid.z >= 0 ? -1 : 1);
    case 'up': return new THREE.Vector3(0, 1, 0);
    case 'down': return new THREE.Vector3(0, -1, 0);
    default: return new THREE.Vector3(0, 0, 1);
  }
}

/**
 * @param {THREE.Object3D} parent
 * @param {{a:number[]|THREE.Vector3, b:number[]|THREE.Vector3, color:any, sides?:Array<string|number[]>, intensity?:number}[]} segments
 * @param {{width?:number, intensity?:number}} [o]
 * @returns {{lights:THREE.RectAreaLight[], group:THREE.Group, setGain(k:number):void, setVisible(v:boolean):void, dispose():void}}
 */
export function createNeonAreaLights(parent, segments, { width = 0.012, intensity = 1 } = {}) {
  initAreaLights();
  const group = new THREE.Group();
  group.name = 'photo-neon-lights';
  const lights = [];
  for (const s of segments) {
    const a = v3(s.a), b = v3(s.b);
    const len = a.distanceTo(b);
    if (len < 1e-4) continue;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const axis = b.clone().sub(a).normalize();
    for (const side of s.sides || ['in']) {
      const dir = sideDir(side, mid, axis);
      const l = new THREE.RectAreaLight(new THREE.Color(s.color), 1, width, len);
      l.position.copy(mid);
      // orient: local −Z… three's RectAreaLight emits toward its lookAt target; its height (local Y) must
      // follow the tube axis, so build the basis explicitly
      const z = dir.clone().negate();                     // Object3D.lookAt for lights points +Z at the target
      const y = axis.clone().sub(z.clone().multiplyScalar(axis.dot(z))).normalize();
      const x = new THREE.Vector3().crossVectors(y, z).normalize();
      l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      l.userData.base = (s.intensity ?? 1) * intensity;
      group.add(l);
      lights.push(l);
    }
  }
  parent.add(group);
  return {
    lights, group,
    setGain(k) { for (const l of lights) l.intensity = l.userData.base * k; },
    setVisible(v) { group.visible = !!v; },
    dispose() { group.removeFromParent(); for (const l of lights) l.dispose(); lights.length = 0; },
  };
}

/**
 * Floor-only neon line lights: an analytic GGX highlight of N line segments, evaluated inside the floor
 * material's shader only (cost = floor pixels × N), as the cheap alternative to RectAreaLights. Gives the
 * coloured vertical streaks on a glossy floor under neon posts (reference m2) without lighting anything
 * else. Representative-point line light (Karis 2013) on the floor's own roughness + clearcoat.
 *
 *   const lines = createFloorLineLights(hall.floor.material, segments, { max: 8 });
 *   per frame: lines.setGain(k); if the machine moves / scales: lines.setSegments(segmentsInWorldSpace)
 *
 * segments: [{ a, b, color, intensity? }] in WORLD space. Chain-safe onBeforeCompile (see patch.js).
 * @param {THREE.MeshStandardMaterial} material
 * @param {{a:number[]|THREE.Vector3, b:number[]|THREE.Vector3, color:any, intensity?:number}[]} segments
 * @param {{max?:number, radius?:number, scale?:number}} [o]   radius: tube radius (m) used to widen the highlight a little;
 *   scale: calibration so that setGain(k) takes the SAME k as createNeonAreaLights (claw: NEON_GAIN · chase · 2) and
 *   gives m2-like floor streaks (0.06, tuned in impl/wp1/_cmp-neon-*.png; 1.0 read as four floodlit cones)
 */
export function createFloorLineLights(material, segments, { max = 8, radius = 0.01, scale = 0.06 } = {}) {
  const N = max;
  const U = {
    phLA: { value: Array.from({ length: N }, () => new THREE.Vector3()) },
    phLB: { value: Array.from({ length: N }, () => new THREE.Vector3()) },
    phLC: { value: Array.from({ length: N }, () => new THREE.Vector3()) },
    phLN: { value: 0 },
    phLGain: { value: scale },
    phLR: { value: radius },
  };
  const base = [];
  function setSegments(segs) {
    base.length = 0;
    const n = Math.min(N, segs.length);
    for (let i = 0; i < n; i++) {
      const s = segs[i];
      U.phLA.value[i].copy(v3(s.a));
      U.phLB.value[i].copy(v3(s.b));
      const c = new THREE.Color(s.color).multiplyScalar(s.intensity ?? 1);
      base.push(c);
      U.phLC.value[i].set(c.r, c.g, c.b);
    }
    U.phLN.value = n;
  }
  setSegments(segments);
  const prev = material.onBeforeCompile;
  const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey') ? material.customProgramCacheKey.bind(material) : null;
  const prevSrc = String(prev);
  const prevKey = own || (() => prevSrc);
  let live = true;
  material.onBeforeCompile = function photoLinesOBC(sh, r) {
    if (typeof prev === 'function') prev.call(this, sh, r);
    if (!live) return;
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPhLW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n\tvPhLW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
#define PH_LMAX ${N}
varying vec3 vPhLW;
uniform vec3 phLA[PH_LMAX]; uniform vec3 phLB[PH_LMAX]; uniform vec3 phLC[PH_LMAX];
uniform int phLN; uniform float phLGain; uniform float phLR;
// GGX D·Vis·F for a representative point on a segment (Karis 2013, "Real Shading in UE4", tube lights)
vec3 phLineSpec(vec3 P, vec3 N, vec3 V, float rough, vec3 F0, vec3 A, vec3 B, vec3 C) {
  vec3 R = reflect(-V, N);
  vec3 L0 = A - P, L1 = B - P, Ld = L1 - L0;
  float RdLd = dot(R, Ld);
  float t = clamp((dot(R, L0) * RdLd - dot(L0, Ld)) / max(dot(Ld, Ld) - RdLd * RdLd, 1e-6), 0.0, 1.0);
  vec3 Lp = L0 + t * Ld;
  float dist = length(Lp);
  vec3 L = Lp / dist;
  float NoL = clamp(dot(N, L), 0.0, 1.0);
  if (NoL <= 0.0) return vec3(0.0);
  float a = max(rough * rough, 0.002);
  float aP = clamp(a + phLR / (2.0 * dist), 0.0, 1.0);   // sphere/tube widening
  float norm = (a / aP);                                  // energy conservation for the widened lobe
  vec3 H = normalize(V + L);
  float NoH = clamp(dot(N, H), 0.0, 1.0), NoV = clamp(dot(N, V), 1e-4, 1.0), VoH = clamp(dot(V, H), 0.0, 1.0);
  float a2 = aP * aP;
  float dd = NoH * NoH * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * dd * dd);
  float k = a * 0.5;
  float Vis = 1.0 / ((NoL * (1.0 - k) + k) * (NoV * (1.0 - k) + k) * 4.0);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - VoH, 5.0);
  // line irradiance falloff: length of the segment over distance² (≈ a line of uniform radiance)
  float len = length(Ld);
  float E = len / (dist * dist + 0.25 * len * len) * 0.25;
  return D * Vis * F * NoL * norm * C * E;
}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  vec3 phN = inverseTransformDirection(normal, viewMatrix);
  vec3 phV = normalize(cameraPosition - vPhLW);
  vec3 phAcc = vec3(0.0);
  for (int i = 0; i < PH_LMAX; i++) {
    if (i >= phLN) break;
    phAcc += phLineSpec(vPhLW, phN, phV, material.roughness, material.specularColor, phLA[i], phLB[i], phLC[i]);
  #ifdef USE_CLEARCOAT
    phAcc += material.clearcoat * phLineSpec(vPhLW, phN, phV, material.clearcoatRoughness, material.clearcoatF0, phLA[i], phLB[i], phLC[i]);
  #endif
  }
  reflectedLight.directSpecular += phAcc * phLGain;
}`);
  };
  material.customProgramCacheKey = () => `${prevKey()}|photo-lines:${live ? N : '-'}`;
  material.needsUpdate = true;
  return {
    uniforms: U,
    setGain(k) { U.phLGain.value = k * scale; },
    setSegments,
    dispose() { live = false; material.needsUpdate = true; },
  };
}
