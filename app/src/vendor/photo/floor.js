// Photo pipeline: the hall floor — dark glossy vinyl + a blurred planar reflection.
//
//   const floor = createPhotoFloor({ renderer, scene, camera, parent: hallGroup, quality, center: [0, 0.25] });
//   floor.setEnv(cardEnv)          // the card env × 0.35 (explicit envMap, see env.js)
//   floor.tick()                   // once per frame (hall.update does it): allows one reflection render
//   floor.dispose()
//
// Look: a dark glossy floor (#0a0910, roughness .32, clearcoat .6/.18) that shows the machine and its neon
// as a soft, blurred, Fresnel-weighted reflection fading out with distance — what a polished arcade floor
// does in a night photo (reference m2: coloured vertical streaks under the neon posts).
//
// The reflection is three's Reflector (planar mirror render) with a custom shader: 12-tap Poisson blur
// sampled at a mip LOD, Schlick Fresnel 0.04 + 0.96 (1 − V.y)^5, fade from r0 to r1 around the machine,
// added on top of the floor (additive, depthWrite off). Its render target is a fraction of the drawing
// buffer (½ high, ¼ medium, none on low) and auto-resizes.
//
// Horizon fix (verified, impl/wp1): three parts together remove the floor/backdrop step.
//  1. the floor's card-env reflection fades with distance (envR0 2.5 → envR1 7 m, down to envFar 0.12): the
//     card env is a local probe, and at grazing angles far away it painted the floor magenta right up to the
//     dark backdrop foot — that bright-floor/dark-wall edge WAS the horizon line;
//  2. the planar reflection fades from r0 0.6 to r1 6 m only down to `far` 0.8 (not to 0), with the blur LOD
//     growing with distance (lod + lodGrow · smoothstep(lodD0, lodD1, d)), so the far floor softly mirrors
//     the wall's foot;
//  3. the backdrop foot eases to 0.12 over 1.6 m (hall.js) to meet that reflection.
// Plain ES module: three + three/addons only.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { PHOTO_QUALITY } from './quality.js';
import { chainPatch } from './patch.js';

export const FLOOR_DEFAULTS = Object.freeze({
  color: 0x0a0910, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.18, envIntensity: 0.35,
  strength: 0.35, lod: 2.5, lodGrow: 2.0, lodD0: 1.0, lodD1: 6.0, radius: 0.01, r0: 0.6, r1: 6.0, far: 0.8,
  planeSize: 20,
  // the card env is a LOCAL probe (captured at the machine, its cards ~2 m away): far from the machine its
  // grazing-angle reflection (the magenta / cyan strips) is wrong and lit the far floor as a bright band
  // that ended in a hard line against the dark backdrop foot (the "horizon step"). Fade it with distance.
  envR0: 2.5, envR1: 7.0, envFar: 0.12,
});

export const BlurredReflectorShader = {
  name: 'PhotoBlurredReflector',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    strength: { value: FLOOR_DEFAULTS.strength }, lod: { value: FLOOR_DEFAULTS.lod }, lodGrow: { value: FLOOR_DEFAULTS.lodGrow },
    lodD: { value: new THREE.Vector2(FLOOR_DEFAULTS.lodD0, FLOOR_DEFAULTS.lodD1) }, radius: { value: FLOOR_DEFAULTS.radius },
    r0: { value: FLOOR_DEFAULTS.r0 }, r1: { value: FLOOR_DEFAULTS.r1 }, far: { value: FLOOR_DEFAULTS.far }, center: { value: new THREE.Vector2() },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float strength, lod, lodGrow, radius, r0, r1, far;
    uniform vec2 lodD, center;
    varying vec4 vUv;
    varying vec3 vWorld;
    const vec2 P[12] = vec2[](vec2(-0.326,-0.406), vec2(-0.840,-0.074), vec2(-0.696,0.457), vec2(-0.203,0.621),
                              vec2(0.962,-0.195), vec2(0.473,-0.480), vec2(0.519,0.767), vec2(0.185,-0.893),
                              vec2(0.507,0.064), vec2(0.896,0.412), vec2(-0.322,-0.933), vec2(-0.792,-0.598));
    void main() {
      vec2 uv = vUv.xy / vUv.w;
      float d = length(vWorld.xz - center);
      float g = smoothstep(lodD.x, lodD.y, d);
      float l = lod + lodGrow * g;              // blur grows with distance (rough floors blur far reflections)
      float rad = radius * (1.0 + 1.5 * g);
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 12; i++) acc += textureLod(tDiffuse, uv + P[i] * rad, l).rgb;
      acc /= 12.0;
      vec3 V = normalize(cameraPosition - vWorld);
      float F = 0.04 + 0.96 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
      float fade = mix(1.0, far, smoothstep(r0, r1, d));   // far floor keeps a share of the reflection (horizon)
      gl_FragColor = vec4(acc * strength * F * fade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

/**
 * @param {object} o
 * @param {THREE.WebGLRenderer} o.renderer
 * @param {THREE.Scene} o.scene
 * @param {THREE.Camera} [o.camera]   main camera: the reflection renders only for it (recommended); without it,
 *                                    any camera except cube-capture cameras triggers it (once per tick)
 * @param {THREE.Object3D} [o.parent] where the floor lives (the hall group, already at floorY)
 * @param {'high'|'medium'|'low'} [o.quality]
 * @param {number[]} [o.center]       machine centre [x, z] in world space (reflection fade centre)
 * @param {THREE.Object3D[]} [o.hideInReflection]  flat decals hidden while the reflection renders
 */
export function createPhotoFloor({
  renderer, scene, camera = null, parent = scene, quality = 'high', center = [0, 0], hideInReflection = [], size = 30, ...over
} = {}) {
  const P = { ...FLOOR_DEFAULTS, ...over };
  let q = PHOTO_QUALITY[quality] ? quality : 'high';
  const material = new THREE.MeshPhysicalMaterial({
    name: 'photoFloor', color: P.color, roughness: PHOTO_QUALITY[q].floorRoughness, metalness: 0,
    clearcoat: P.clearcoat, clearcoatRoughness: P.clearcoatRoughness, envMapIntensity: P.envIntensity,
  });
  // env distance fade (see FLOOR_DEFAULTS.envR0): scales the IBL radiance / irradiance of the floor only
  const envFade = {
    phEnvC: { value: new THREE.Vector2(center[0], center[1]) },
    phEnvR: { value: new THREE.Vector3(P.envR0, P.envR1, P.envFar) },
  };
  chainPatch(material, 'photo-floor-envfade', () => '1', (sh) => {
    Object.assign(sh.uniforms, envFade);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPhFloorW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n\tvPhFloorW = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPhFloorW;\nuniform vec2 phEnvC;\nuniform vec3 phEnvR;')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
{
  float phEF = mix(1.0, phEnvR.z, smoothstep(phEnvR.x, phEnvR.y, length(vPhFloorW - phEnvC)));
  radiance *= phEF; iblIrradiance *= phEF;
#ifdef USE_CLEARCOAT
  clearcoatRadiance *= phEF;
#endif
}`);
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.name = 'hall-floor';
  parent.add(mesh);

  let reflector = null;
  let tick = 0, renderedTick = -1;
  const buf = new THREE.Vector2();
  let scaleK = 1;
  // look v2: reflection switches that survive a reflector rebuild (setQuality)
  const refl = { visible: true, strength: 1, far: P.far };

  function buildReflector() {
    const frac = PHOTO_QUALITY[q].reflector;
    if (!(frac > 0)) return;
    renderer.getDrawingBufferSize(buf);
    const w = Math.max(1, Math.round(buf.x * frac)), h = Math.max(1, Math.round(buf.y * frac));
    const r = new Reflector(new THREE.PlaneGeometry(P.planeSize, P.planeSize), {
      textureWidth: w, textureHeight: h, clipBias: 0.003, shader: BlurredReflectorShader, multisample: 0,
    });
    const rt = r.getRenderTarget();
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    // look v2: additive in colour (as AdditiveBlending with the shader's alpha 1) but alpha UNTOUCHED, so on a
    // transparent canvas (look bg 'off') the reflection adds light without making the whole floor plane opaque
    Object.assign(r.material, {
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const u = r.material.uniforms;
    u.strength.value = P.strength * refl.strength; u.lod.value = P.lod; u.lodGrow.value = P.lodGrow;   // look v2: × refl.strength
    u.lodD.value.set(P.lodD0, P.lodD1); u.radius.value = P.radius;
    u.center.value.set(center[0], center[1]);
    u.far.value = refl.far;   // look v2: was P.far (setReflection may change it)
    r.rotation.x = -Math.PI / 2;
    r.position.y = 0.0015;
    r.renderOrder = -0.5;
    r.name = 'photo-floor-reflector';
    r.userData.frac = frac;
    r.visible = refl.visible;   // look v2
    const orig = r.onBeforeRender;
    r.onBeforeRender = function photoReflectorBeforeRender(rend, sc, cam, ...rest) {
      if (camera ? cam !== camera : cam.parent?.type === 'CubeCamera') return;
      if (renderedTick === tick) return;            // once per frame (GTAO / DOF / extra renders reuse it)
      renderedTick = tick;
      // keep the target at the requested fraction of the drawing buffer
      rend.getDrawingBufferSize(buf);
      const tw = Math.max(1, Math.round(buf.x * frac)), th = Math.max(1, Math.round(buf.y * frac));
      if (rt.width !== tw || rt.height !== th) rt.setSize(tw, th);
      const hid = [];
      for (const o of hideInReflection) if (o.visible) { o.visible = false; hid.push(o); }
      const fog = sc.fog;
      sc.fog = null;
      try { orig.call(this, rend, sc, cam, ...rest); } finally { sc.fog = fog; for (const o of hid) o.visible = true; }
    };
    parent.add(r);
    reflector = r;
    applyScale();
  }

  function applyScale() {
    if (!reflector) return;
    const u = reflector.material.uniforms;
    u.r0.value = P.r0 * scaleK;
    u.r1.value = P.r1 * Math.max(1, scaleK);
  }

  function disposeReflector() {
    if (!reflector) return;
    reflector.removeFromParent();
    reflector.geometry.dispose();
    reflector.dispose();
    reflector = null;
  }

  buildReflector();

  return {
    mesh, material,
    get reflector() { return reflector; },
    /** Card env (explicit envMap) × intensity (default 0.35). */
    setEnv(env, intensity = P.envIntensity) {
      if (material.envMap !== env) { material.envMap = env; material.needsUpdate = true; }
      material.envMapIntensity = intensity;
    },
    /** Machine centre [x, z] in world space (reflection fade centre). */
    setCenter(x, z) { center = [x, z]; envFade.phEnvC.value.set(x, z); if (reflector) reflector.material.uniforms.center.value.set(x, z); },
    setScale(k) { scaleK = k; envFade.phEnvR.value.set(P.envR0 * k, P.envR1 * Math.max(1, k), P.envFar); applyScale(); },
    setQuality(name) {
      if (!PHOTO_QUALITY[name] || name === q) return;
      q = name;
      material.roughness = PHOTO_QUALITY[q].floorRoughness;
      const want = PHOTO_QUALITY[q].reflector;
      if (!reflector || reflector.userData.frac !== want) { disposeReflector(); buildReflector(); }
    },
    /** look v2: show / hide the planar reflection and scale its strength (× FLOOR_DEFAULTS.strength); kept across
     *  setQuality. The floor mesh itself is toggled by the caller (mesh.visible). */
    setReflection({ visible = refl.visible, strength = refl.strength, far = P.far } = {}) {
      refl.visible = !!visible;
      refl.strength = strength;
      refl.far = far;   // the far-floor share (FLOOR_DEFAULTS.far unless given)
      if (reflector) {
        reflector.visible = refl.visible;
        reflector.material.uniforms.strength.value = P.strength * refl.strength;
        reflector.material.uniforms.far.value = refl.far;
      }
    },
    /** Allow one reflection render (call once per frame, before rendering). */
    tick() { tick++; },
    dispose() {
      disposeReflector();
      mesh.removeFromParent();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
