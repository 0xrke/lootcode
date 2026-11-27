// HDRI look-dev lab (experiment only, not used by production pages).
//
// Mounts the vendored claw / gacha embed with debug internals and swaps the night-arcade hall for real
// photographic lighting at runtime:
//   await __lab.apply({ hdri: 'ferndale_studio_12', rot: 40, envInt: 1, bg: 'hdri', blur: 0.25, bgInt: 0.5, ... })
//   await __lab.shot({ w: 1200, h: 900 })  -> data URL (jpeg)
// apply(null) / apply({}) restores the vendored arcade hall (the current production look).
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

export const HDRI_BASE = 'http://127.0.0.1:3941';

const STYLE = {
  // seeded demo machines (scripts/seed-demo.ts): Midnight Grab / Cherry Pop
  claw: { body: '#141b3c', accent: '#8a5cff', trim: 0, size: 1, led: '#22e6ff', globe: 0, palette: [] },
  gacha: { body: '#c8102e', accent: '#f4f4f4', trim: 0, size: 1, led: '#ffffff', globe: 0, palette: [] },
};
const TITLE = { claw: 'MIDNIGHT GRAB', gacha: 'CHERRY POP' };
const TONES = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, none: THREE.NoToneMapping };

export const S = { kind: null, api: null };

// ------------------------------------------------------------------------------------------------ mount
export async function mount(kind, container, over = {}) {
  if (S.api) { try { S.api.dispose(); } catch { /* ignore */ } }
  S.kind = kind;
  if (kind === 'claw') {
    const { createClawMachine } = await import('@/vendor/claw/embed.js');
    S.api = await createClawMachine(container, {
      style: STYLE.claw, title: TITLE.claw, prizes: [], assetBase: '/machines/claw/', environment: 'arcade',
      quality: 'high', interactive: true, muted: true, debug: true, seed: 4242,
    });
    const d = S.api.debug;
    Object.assign(S, { scene: d.scene, camera: d.camera, renderer: d.renderer, env: d.env, floorY: 0, footprint: { w: 0.92, d: 0.86, z: 0.08 } });
  } else {
    const { createGachaMachine } = await import('@/vendor/gacha/embed.js');
    S.api = await createGachaMachine(container, {
      style: STYLE.gacha, title: TITLE.gacha, prizes: [], assetBase: over.assetBase || '/machines/gacha/', environment: over.environment || 'arcade',
      quality: 'high', interactive: true, muted: true, debug: true, seed: 4242, models: false,
    });
    const st = S.api._debug.stage;
    Object.assign(S, { scene: st.scene, camera: st.camera, renderer: st.renderer, stage: st, floorY: st.studio?.floorY ?? 0, footprint: { w: 0.46, d: 0.42, z: 0 } });
  }
  S.hall = S.scene.getObjectByName('arcade-hall');
  S.hallParts = classifyHall(S.hall);
  const { scene, renderer } = S;
  S.base = {
    environment: scene.environment, environmentIntensity: scene.environmentIntensity,
    background: scene.background, backgroundBlurriness: scene.backgroundBlurriness, backgroundIntensity: scene.backgroundIntensity,
    fog: scene.fog, toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure,
    post: readPost(),
  };
  S.lab = new THREE.Group();
  S.lab.name = 'lab-hdri';
  scene.add(S.lab);
  recordMaterials();
  return { kind, floorY: S.floorY, hallParts: Object.fromEntries(Object.entries(S.hallParts).map(([k, v]) => [k, v.length])) };
}

function classifyHall(hall) {
  const cats = {};
  const add = (k, o) => (cats[k] ||= []).push(o);
  for (const o of hall?.children ?? []) {
    if (o.isLight || !o.isMesh) add('lights', o);
    else if (o.name === 'hall-floor') add('floor', o);
    else if (o.name === 'hall-apron') add('apron', o);
    else if (o.name === 'hall-backdrop') add('backdrop', o);
    else if (o.renderOrder === -2) add('silhouettes', o);
    else if (o.renderOrder === -1) add('contact', o);
    else if (o.children.length) add('signs', o);
    else add('pools', o);
  }
  return cats;
}

function recordMaterials() {
  S.scene.traverse((o) => {
    if (o.parent === S.lab || isInside(o, S.lab)) return;
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      if (!m.userData.labBase) m.userData.labBase = { envMap: m.envMap ?? null, envMapIntensity: m.envMapIntensity };
    }
  });
}
const isInside = (o, root) => { for (let p = o; p; p = p.parent) if (p === root) return true; return false; };

function readPost() {
  if (S.kind === 'claw') {
    const b = S.env.bloom;
    const fin = S.env.composer?.passes.find((p) => p.uniforms?.uVignette);
    return { bloomStrength: b?.strength, bloomRadius: b?.radius, bloomThreshold: b?.threshold, vignette: fin?.uniforms.uVignette.value, grain: fin?.uniforms.uGrain.value };
  }
  return { bloom: { ...S.stage.bloomBase } };
}

// ------------------------------------------------------------------------------------------------ HDRI
const hdrCache = new Map();
function loadHdr(id, res = '2k') {
  const key = `${id}_${res}`;
  if (!hdrCache.has(key)) {
    hdrCache.set(key, new HDRLoader().loadAsync(`${HDRI_BASE}/${id}/${id}_${res}.hdr`).then((t) => {
      t.mapping = THREE.EquirectangularReflectionMapping;
      t.userData.dominant = dominantLight(t);
      return t;
    }));
  }
  return hdrCache.get(key);
}

/** Key light of the HDRI: the 20-deg cone holding the most energy (64x32 cells), refined to its energy
 *  centroid (three's equirect convention, unrotated). share = that cone's part of the total energy. */
function dominantLight(tex) {
  const { width: w, height: h, data } = tex.image;
  const half = data instanceof Uint16Array;
  const f = half ? (i) => THREE.DataUtils.fromHalfFloat(data[i]) : (i) => data[i];
  const ch = data.length / (w * h);
  const CW = 64, CH = 32, bx = w / CW, by = h / CH;
  const cells = [];
  let total = 0, wsum = 0;
  for (let cy = 0; cy < CH; cy++) for (let cx = 0; cx < CW; cx++) {
    let s = 0, n = 0, r = 0, g = 0, b = 0;
    for (let y = Math.floor(cy * by); y < Math.floor((cy + 1) * by); y += 2) for (let x = Math.floor(cx * bx); x < Math.floor((cx + 1) * bx); x += 2) {
      const i = (y * w + x) * ch;
      const R = f(i), G = f(i + 1), Bb = f(i + 2);
      r += R; g += G; b += Bb;
      s += 0.2126 * R + 0.7152 * G + 0.0722 * Bb; n++;
    }
    const el = (0.5 - (cy + 0.5) / CH) * Math.PI;
    const az = ((cx + 0.5) / CW - 0.5) * 2 * Math.PI; // atan2(z, x)
    const v = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    const e = (s / n) * Math.cos(el);
    total += e;
    wsum += Math.cos(el);
    cells.push({ v, e, rgb: [r / n, g / n, b / n] });
  }
  const cosR = Math.cos(THREE.MathUtils.degToRad(20));
  let best = -1, bc = null;
  for (const c of cells) {
    let s = 0;
    for (const o of cells) if (o.v.dot(c.v) >= cosR) s += o.e;
    if (s > best) { best = s; bc = c; }
  }
  const d = new THREE.Vector3();
  const col = [0, 0, 0];
  for (const o of cells) if (o.v.dot(bc.v) >= cosR) { d.addScaledVector(o.v, o.e); const k = Math.cos(Math.asin(o.v.y)); col[0] += o.rgb[0] * k; col[1] += o.rgb[1] * k; col[2] += o.rgb[2] * k; }
  d.normalize();
  const mx = Math.max(...col, 1e-6);
  const color = new THREE.Color(col[0] / mx, col[1] / mx, col[2] / mx);
  return { dir: d, color, share: best / total, mean: total / wsum, azDeg: THREE.MathUtils.radToDeg(Math.atan2(d.z, d.x)), elDeg: THREE.MathUtils.radToDeg(Math.asin(d.y)) };
}

let plateP = null;
function loadPlate() {
  plateP ??= new THREE.TextureLoader().loadAsync('/machines/claw/textures/arcade_bokeh.webp').then((t) => { t.colorSpace = THREE.SRGBColorSpace; return t; });
  return plateP;
}

const sphereVS = /* glsl */`
  varying vec3 vDir;
  void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const sphereFS = /* glsl */`
  uniform sampler2D map;
  uniform mat3 rot;
  uniform vec3 tint;
  uniform float sat;
  uniform float clampMax;
  // optional LDR backplate (the arcade bokeh photo) wrapped around at eye level, highlights expanded to HDR
  uniform sampler2D plate;
  uniform float usePlate, plateGain, plateExpand, plateAz, plateSpan, plateElMin, plateElMax, plateFade, plateMix, plateArc, plateArcFade;
  // grade for the HDRI outside the plate arc (behind the camera), below outElMax: dim + desaturate warm room content
  uniform float outDim, outSat, outElMax, floorDim, floorSat;
  varying vec3 vDir;
  #define RECIPROCAL_PI 0.3183098861837907
  #define RECIPROCAL_PI2 0.15915494309189535
  void main() {
    vec3 d = normalize(rot * vDir);
    vec2 uv = vec2(atan(d.z, d.x) * RECIPROCAL_PI2 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5);
    vec3 c = texture2D(map, uv).rgb * tint;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, sat);
    c = min(c, vec3(clampMax));
    if (usePlate > 0.5 && (outDim < 1.0 || outSat < 1.0)) {
      vec3 w0 = normalize(vDir);
      float az0 = degrees(atan(w0.z, w0.x));
      float el0 = degrees(asin(clamp(w0.y, -1.0, 1.0)));
      float da0 = abs(mod(az0 - plateAz + 540.0, 360.0) - 180.0);
      float inK = 1.0 - smoothstep(plateArc * 0.5 - plateArcFade, plateArc * 0.5, da0);
      float outK = (1.0 - inK) * (1.0 - smoothstep(outElMax - 10.0, outElMax, el0));
      float l0 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(c, mix(vec3(l0), c, outSat) * outDim, outK);
    }
    if (usePlate > 0.5 && (floorDim < 1.0 || floorSat < 1.0)) {
      // grade the HDRI's floor (below the plate band): its warm wood/glossy floor tints glass interiors amber
      float elF = degrees(asin(clamp(normalize(vDir).y, -1.0, 1.0)));
      float fK = 1.0 - smoothstep(plateElMin - 12.0, plateElMin, elF);
      float lF = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(c, mix(vec3(lF), c, floorSat) * floorDim, fK);
    }
    if (usePlate > 0.5) {
      vec3 w = normalize(vDir);                       // world direction (the plate is placed in world space)
      float az = degrees(atan(w.z, w.x));
      float el = degrees(asin(clamp(w.y, -1.0, 1.0)));
      float t = (az - plateAz) / plateSpan + 0.5;     // tiles of plateSpan degrees, mirrored
      float tt = abs(mod(t + 1.0, 2.0) - 1.0);
      float v = (el - plateElMin) / (plateElMax - plateElMin);
      if (v > 0.0 && v < 1.0) {
        vec3 p = texture2D(plate, vec2(tt, v)).rgb;   // sRGB texture -> linear
        float m = max(max(p.r, p.g), p.b);
        float L = min(m, plateExpand);
        float k = (L / (1.0 - L)) / max(L, 1e-4);      // inverse Reinhard on the max channel
        vec3 ph = p * k * plateGain;
        float da = abs(mod(az - plateAz + 540.0, 360.0) - 180.0);   // angular distance from the plate centre
        float arcK = 1.0 - smoothstep(plateArc * 0.5 - plateArcFade, plateArc * 0.5, da);
        float a = smoothstep(0.0, plateFade, v) * smoothstep(1.0, 1.0 - plateFade, v) * plateMix * arcK;
        c = mix(c, ph, a);
      }
    }
    gl_FragColor = vec4(c, 1.0);
  }`;

/** PMREM of the HDRI with the yaw baked in (content at azimuth a appears at a - rot). */
const pmremCache = new Map();
function bake(tex, { rot = 0, tint = [1, 1, 1], sat = 1, clampMax = 1e4, size = 512, plate = null } = {}) {
  const key = `${tex.uuid}|${rot}|${tint}|${sat}|${clampMax}|${size}|${plate ? JSON.stringify({ ...plate, tex: plate.tex?.uuid }) : ''}`;
  if (pmremCache.has(key)) return pmremCache.get(key);
  const scene = new THREE.Scene();
  const m3 = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(-THREE.MathUtils.degToRad(rot)));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: tex }, rot: { value: m3 }, tint: { value: new THREE.Vector3(...tint) }, sat: { value: sat }, clampMax: { value: clampMax },
      plate: { value: plate?.tex ?? null }, usePlate: { value: plate?.tex ? 1 : 0 }, plateGain: { value: plate?.gain ?? 1 }, plateExpand: { value: plate?.expand ?? 0.9 },
      plateAz: { value: plate?.az ?? -115 }, plateSpan: { value: plate?.span ?? 90 }, plateElMin: { value: plate?.elMin ?? -22 }, plateElMax: { value: plate?.elMax ?? 28 },
      plateFade: { value: plate?.fade ?? 0.18 }, plateMix: { value: plate?.mix ?? 1 }, plateArc: { value: plate?.arc ?? 400 }, plateArcFade: { value: plate?.arcFade ?? 30 },
      outDim: { value: plate?.outDim ?? 1 }, outSat: { value: plate?.outSat ?? 1 }, outElMax: { value: plate?.outElMax ?? 90 }, floorDim: { value: plate?.floorDim ?? 1 }, floorSat: { value: plate?.floorSat ?? 1 },
    },
    vertexShader: sphereVS, fragmentShader: sphereFS, side: THREE.BackSide, depthWrite: false,
  });
  const geo = new THREE.SphereGeometry(10, 128, 64);
  scene.add(new THREE.Mesh(geo, mat));
  const pmrem = new THREE.PMREMGenerator(S.renderer);
  const rt = pmrem.fromScene(scene, 0, 0.1, 100, { size });
  pmrem.dispose();
  geo.dispose(); mat.dispose();
  rt.texture.name = `lab-env-${key}`;
  pmremCache.set(key, rt);
  return rt;
}

// ------------------------------------------------------------------------------------------------ ground
function softRectTexture(inner, blurPx, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.filter = `blur(${blurPx}px)`;
  g.fillStyle = '#fff';
  const m = (1 - inner) / 2;
  g.fillRect(size * m, size * m, size * inner, size * inner);
  const t = new THREE.CanvasTexture(c);
  return t;
}

const DIR_SHADOW_ONLY = /* glsl */`
float labDirShadowMask() {
  float shadow = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow directionalLight;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
    directionalLight = directionalLightShadows[ i ];
    shadow *= receiveShadow ? getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;
  }
  #pragma unroll_loop_end
  #endif
  return shadow;
}`;

/** Shadow catcher that only shows directional-light shadows (the claw's interior spot has an occluder that would paint a disc). */
function shadowCatcherMaterial(opacity, color = 0x000000) {
  const m = new THREE.ShadowMaterial({ opacity, color, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <shadowmask_pars_fragment>', '#include <shadowmask_pars_fragment>\n' + DIR_SHADOW_ONLY)
      .replace('1.0 - getShadowMask()', '1.0 - labDirShadowMask()');
  };
  m.customProgramCacheKey = () => 'labDirShadowCatcher';
  return m;
}

function clearLab() {
  for (const o of [...S.lab.children]) {
    S.lab.remove(o);
    o.traverse((x) => {
      x.geometry?.dispose();
      const ms = Array.isArray(x.material) ? x.material : x.material ? [x.material] : [];
      for (const m of ms) { for (const k of ['map', 'alphaMap', 'normalMap', 'roughnessMap']) if (m[k]?.userData?.labOwned) m[k].dispose(); m.dispose(); }
      if (x.isLight) x.dispose?.();
      if (x.isReflector) x.dispose?.();
    });
  }
}


// ------------------------------------------------------------------------------------------------ grounded HDRI dome
// The HDRI projected onto a real floor plane (like three's GroundedSkybox) so the machine stands on the photographed
// floor at true scale, sampled from the PMREM cube with a blur that grows with the distance from the machine
// (a fake depth of field matching the blurred background).
const domeVS = /* glsl */`
  varying vec3 vDir;
  varying vec3 vWorld;
  void main() {
    vDir = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const domeFS = /* glsl */`
  uniform samplerCube envMap;
  uniform float maxLod, blurNear, blurFar, blurWall, r0, r1, intensity, floorY;
  varying vec3 vDir;
  varying vec3 vWorld;
  float r2mip(float r) { r = clamp(r, 0.0, 1.0); return maxLod * r * (2.0 - r); }
  void main() {
    vec3 d = normalize(vDir);
    float dist = length(vWorld.xz);
    float floorK = 1.0 - smoothstep(floorY + 0.02, floorY + 0.6, vWorld.y);
    float b = mix(blurWall, mix(blurNear, blurFar, smoothstep(r0, r1, dist)), floorK);
    vec3 c = textureLod(envMap, d, r2mip(b)).rgb * intensity;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
function groundedDome(envTex, { height = 1.7, radius = 30, floorY = 0, blurNear = 0.08, blurFar = 0.35, blurWall = 0.3, r0 = 0.8, r1 = 5, intensity = 1, size = 512 } = {}) {
  const geo = new THREE.SphereGeometry(radius, 256, 128);
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (v.y < 0) {
      const y1 = -height * 1.5;
      const f = v.y < y1 ? -height / v.y : 1 - (v.y * v.y) / (3 * y1 * y1);
      v.multiplyScalar(f);
      v.toArray(pos.array, 3 * i);
    }
  }
  pos.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      envMap: { value: envTex }, maxLod: { value: Math.log2(size) }, blurNear: { value: blurNear }, blurFar: { value: blurFar }, blurWall: { value: blurWall },
      r0: { value: r0 }, r1: { value: r1 }, intensity: { value: intensity }, floorY: { value: floorY },
    },
    vertexShader: domeVS, fragmentShader: domeFS, side: THREE.BackSide, depthWrite: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.y = floorY + height;
  m.renderOrder = -10;
  m.frustumCulled = false;
  m.name = 'lab-dome';
  m.userData.noAO = true;
  return m;
}


// ------------------------------------------------------------------------------------------------ blurred floor reflection
// Planar reflection (three's Reflector) with mipmapped target + a 12-tap Poisson blur, Fresnel-weighted and faded with
// the distance from the machine; drawn ADDITIVELY on top of the (photographed) floor. Only the machine is reflected:
// the dome / background / ground helpers are hidden while the mirrored view renders.
const ReflShader = {
  name: 'LabBlurredReflector',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, strength: { value: 0.3 }, lod: { value: 3 }, radius: { value: 0.01 }, r0: { value: 0.6 }, r1: { value: 2.5 }, floorY: { value: 0 } },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorld;
    void main() {
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorld = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float strength, lod, radius, r0, r1;
    varying vec4 vUv;
    varying vec3 vWorld;
    const vec2 P[12] = vec2[](vec2(-0.326,-0.406), vec2(-0.840,-0.074), vec2(-0.696,0.457), vec2(-0.203,0.621), vec2(0.962,-0.195), vec2(0.473,-0.480),
                              vec2(0.519,0.767), vec2(0.185,-0.893), vec2(0.507,0.064), vec2(0.896,0.412), vec2(-0.322,-0.933), vec2(-0.792,-0.598));
    void main() {
      vec2 uv = vUv.xy / vUv.w;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 12; i++) acc += textureLod(tDiffuse, uv + P[i] * radius, lod).rgb;
      acc /= 12.0;
      vec3 V = normalize(cameraPosition - vWorld);
      float F = 0.04 + 0.96 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
      float fade = 1.0 - smoothstep(r0, r1, length(vWorld.xz));
      gl_FragColor = vec4(acc * strength * F * fade, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
function blurredReflector({ floorY, w, h, strength = 0.3, lod = 3, radius = 0.012, r0 = 0.6, r1 = 2.5 }) {
  const r = new Reflector(new THREE.PlaneGeometry(14, 14), { textureWidth: w, textureHeight: h, clipBias: 0.003, shader: ReflShader, multisample: 0 });
  const rt = r.getRenderTarget();
  rt.texture.generateMipmaps = true;
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  Object.assign(r.material, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const u = r.material.uniforms;
  u.strength.value = strength; u.lod.value = lod; u.radius.value = radius; u.r0.value = r0; u.r1.value = r1;
  r.rotation.x = -Math.PI / 2;
  r.position.y = floorY + 0.0015;
  r.renderOrder = -0.5;
  r.name = 'lab-reflector';
  r.userData.noAO = true;
  const orig = r.onBeforeRender;
  r.onBeforeRender = function (renderer, scene, camera, ...rest) {
    if (camera !== S.camera) return; // only the main view (not GTAO / bokeh / shadow passes)
    const hidden = [];
    for (const o of S.lab.children) if (o !== r && o.visible && !o.isLight) { o.visible = false; hidden.push(o); }
    for (const list of [S.hallParts.floor || [], S.hallParts.apron || [], S.hallParts.contact || [], S.hallParts.pools || []]) for (const o of list) if (o.visible) { o.visible = false; hidden.push(o); }
    const bg = scene.background, fog = scene.fog;
    scene.background = null;
    try { orig.call(this, renderer, scene, camera, ...rest); } finally {
      scene.background = bg; scene.fog = fog;
      for (const o of hidden) o.visible = true;
    }
  };
  return r;
}

// ------------------------------------------------------------------------------------------------ restore
function restore() {
  const { scene, renderer, base } = S;
  clearLab();
  scene.environment = base.environment;
  scene.environmentIntensity = base.environmentIntensity;
  scene.background = base.background;
  scene.backgroundBlurriness = base.backgroundBlurriness;
  scene.backgroundIntensity = base.backgroundIntensity;
  scene.backgroundRotation.set(0, 0, 0);
  scene.environmentRotation.set(0, 0, 0);
  scene.fog = base.fog;
  renderer.toneMapping = base.toneMapping;
  renderer.toneMappingExposure = base.exposure;
  for (const list of Object.values(S.hallParts)) for (const o of list) o.visible = true;
  recordMaterials();
  S.scene.traverse((o) => {
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      const b = m.userData.labBase;
      if (!b) continue;
      if (m.envMap !== b.envMap) { m.envMap = b.envMap; m.needsUpdate = true; }
      m.envMapIntensity = b.envMapIntensity;
    }
  });
  S.scene.traverse((o) => {
    const m = o.material;
    if (m?.uniforms?.uTint && m.userData.labTint) { m.uniforms.uTint.value.copy(m.userData.labTint[0]); m.uniforms.uEdgeTint.value.copy(m.userData.labTint[1]); m.uniforms.uMaxAlpha.value = m.userData.labTint[2]; }
  });
  if (S.kind === 'claw') {
    S.env.setPost(base.post);
    const k = S.env.lights.key; // interior key restored below if changed
    if (S.base.interiorKeyI != null) k.intensity = S.base.interiorKeyI;
    for (const l of S.env.lights.fills) if (l.userData.labI != null) { l.intensity = l.userData.labI; }
  } else {
    S.stage.setBloom(base.post.bloom);
    const key = S.stage.shadowLight;
    if (S.base.gKey) { key.position.copy(S.base.gKey.pos); key.target.position.copy(S.base.gKey.tgt); key.intensity = S.base.gKey.i; key.color.copy(S.base.gKey.c); key.shadow.radius = S.base.gKey.r; key.shadow.intensity = 1; }
  }
}

// ------------------------------------------------------------------------------------------------ apply
/**
 * cfg:
 *   hdri        Poly Haven id (null/undefined -> the vendored arcade hall, i.e. the current look)
 *   res         '2k' | '1k'
 *   rot         yaw in degrees (content at azimuth a appears at a - rot); 'auto' points the HDRI key at keyAz
 *   envInt      env intensity (scene.environmentIntensity; explicit material envMaps get base * envInt)
 *   tint/sat/clampMax   grade of the baked env
 *   bg          'hdri' | 'hall' | 'black' | 'color'
 *   bgRot       extra yaw for the background only (default = rot: physically consistent)
 *   blur, bgInt background blurriness / intensity
 *   keep        hall parts that stay visible when bg !== 'hall' (e.g. ['floor'])
 *   hallLights  keep the hall's spot/hemi lights (default false with an HDRI)
 *   shadow      shadow-catcher opacity (0 = off); contact: contact-shadow opacity; contactScale
 *   key         { int, color, radius, intensity (shadow strength), dir: 'dominant' | [x,y,z] } the shadow light
 *   tone, exposure, bloom: { strength, threshold, radius }, vignette, grain
 *   interior    claw: multiplier for the interior key / fills
 */
export async function apply(cfg = {}) {
  const { scene, renderer } = S;
  restore();
  if (cfg.tone) renderer.toneMapping = TONES[cfg.tone];
  if (cfg.exposure != null) renderer.toneMappingExposure = cfg.exposure;
  applyPost(cfg);
  // gacha: the globe's tint layer is an UNLIT constant grey-green (#9fb3a8 / #24362d, alpha up to 0.42 at the rim):
  // glassTint scales its colour (0 = pure absorption/darkening), glassRimAlpha scales the grazing alpha
  if (cfg.glassTint != null || cfg.glassRimAlpha != null) {
    S.scene.traverse((o) => {
      const m = o.material;
      if (!m?.uniforms?.uTint) return;
      m.userData.labTint ??= [m.uniforms.uTint.value.clone(), m.uniforms.uEdgeTint.value.clone(), m.uniforms.uMaxAlpha.value];
      m.uniforms.uTint.value.copy(m.userData.labTint[0]).multiplyScalar(cfg.glassTint ?? 1);
      m.uniforms.uEdgeTint.value.copy(m.userData.labTint[1]).multiplyScalar(cfg.glassTint ?? 1);
      m.uniforms.uMaxAlpha.value = m.userData.labTint[2] * (cfg.glassRimAlpha ?? 1);
    });
  }
  if (!cfg.hdri) return { mode: 'hall' };

  const tex = await loadHdr(cfg.hdri, cfg.res || '2k');
  const dom = tex.userData.dominant;
  // rot: number, or { keyAz } -> yaw that puts the HDRI's key light at world azimuth keyAz (atan2(z, x), deg)
  const rot = typeof cfg.rot === 'object' && cfg.rot ? Math.round(dom.azDeg - cfg.rot.keyAz) : (cfg.rot ?? 0);
  if (cfg.norm) { cfg.envInt = cfg.norm / dom.mean; if (cfg.bgInt == null) cfg.bgInt = cfg.envInt * (cfg.bgK ?? 1); }
  // plate.level = the plate's linear level in the final env (independent of envInt)
  const plate = cfg.plate ? { ...cfg.plate, gain: (cfg.plate.level ?? 0.25) / (cfg.envInt ?? 1), tex: await loadPlate() } : null;
  const rt = bake(tex, { rot, tint: cfg.tint, sat: cfg.sat, clampMax: cfg.clampMax, size: cfg.pmremSize || 512, plate });
  const envInt = cfg.envInt ?? 1;
  scene.environment = rt.texture;
  scene.environmentIntensity = envInt;
  // explicit envMaps (gacha materials / glass) -> the new env, their own intensity kept relative
  scene.traverse((o) => {
    if (isInside(o, S.lab)) return;
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) {
      const b = m.userData.labBase;
      if (!b || !b.envMap) continue;
      m.envMap = rt.texture;
      m.envMapIntensity = b.envMapIntensity * envInt * (cfg.explicitEnvK ?? 1) * (m.name === 'glassReflFar' ? (cfg.glassFarRefl ?? 1) : 1);
      m.needsUpdate = true;
    }
  });

  // background
  const bg = cfg.bg || 'hdri';
  const hallVisible = (part) => (bg === 'hall' ? !['floor', 'apron', 'contact', 'pools', 'lights'].includes(part) || (cfg.keep || []).includes(part) : (cfg.keep || []).includes(part));
  for (const [part, list] of Object.entries(S.hallParts)) {
    const vis = part === 'lights' ? !!cfg.hallLights : hallVisible(part);
    for (const o of list) o.visible = vis;
  }
  if (bg === 'hdri') {
    const bgRt = cfg.bgRot != null && cfg.bgRot !== rot ? bake(tex, { rot: cfg.bgRot, tint: cfg.tint, sat: cfg.sat, size: cfg.pmremSize || 512, plate }) : rt;
    scene.background = bgRt.texture;
    scene.backgroundBlurriness = cfg.blur ?? 0.2;
    scene.backgroundIntensity = cfg.bgInt ?? 1;
    scene.fog = null;
  } else if (bg === 'black' || bg === 'color') {
    scene.background = new THREE.Color(cfg.bgColor ?? 0x040306);
    scene.fog = null;
  } else {
    // keep the hall's backdrop / fog
  }
  if (cfg.fog === false) scene.fog = null;
  if (bg === 'dome') {
    scene.background = new THREE.Color(0);
    scene.fog = null;
    const d = cfg.dome || {};
    S.lab.add(groundedDome(rt.texture, { height: d.height ?? 1.7, floorY: S.floorY, blurNear: d.blurNear ?? 0.06, blurFar: d.blurFar ?? (cfg.blur ?? 0.3), blurWall: d.blurWall ?? (cfg.blur ?? 0.3), r0: d.r0 ?? 0.9, r1: d.r1 ?? 5, intensity: cfg.bgInt ?? 1, size: cfg.pmremSize || 512 }));
  }

  // ground: shadow catcher + contact shadow + shadow light
  const floorY = S.floorY;
  const fp = S.footprint;
  if ((cfg.contact ?? 0.85) > 0) {
    const t = softRectTexture(0.56, 22);
    t.userData.labOwned = true;
    const k = cfg.contactScale ?? 1;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0, alphaMap: t, transparent: true, opacity: cfg.contact ?? 0.85, depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(0, floorY + 0.002, fp.z);
    m.scale.set(fp.w * 1.7 * k, (fp.d + 0.3) * 1.7 * k, 1);
    m.renderOrder = -1;
    m.name = 'lab-contact';
    S.lab.add(m);
    // tight AO line right at the foot
    const t2 = softRectTexture(0.86, 6);
    t2.userData.labOwned = true;
    const m2 = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0, alphaMap: t2, transparent: true, opacity: (cfg.contact ?? 0.85) * (cfg.footAO ?? 1), depthWrite: false }));
    m2.rotation.x = -Math.PI / 2;
    m2.position.set(0, floorY + 0.0025, fp.z);
    m2.scale.set(fp.w * 1.12, fp.d * 1.12, 1);
    m2.renderOrder = -1;
    m2.name = 'lab-foot-ao';
    S.lab.add(m2);
  }
  const keyCfg = cfg.key || {};
  const dir = new THREE.Vector3();
  if (Array.isArray(keyCfg.dir)) dir.fromArray(keyCfg.dir).normalize();
  else dir.copy(dom.dir).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(rot)); // world dir of the HDRI's key
  // keep the shadow light above the horizon
  if (dir.y < 0.35) { dir.y = 0.35; dir.normalize(); }
  S.lastKeyDir = dir.clone();
  if ((cfg.shadow ?? 0.5) > 0 || keyCfg.int) {
    if (S.kind === 'claw') {
      const l = new THREE.DirectionalLight(keyCfg.color === 'hdri' ? dom.color : (keyCfg.color ?? 0xffffff), keyCfg.int ?? 0);
      l.position.copy(dir).multiplyScalar(6);
      l.target.position.set(0, 0.8, 0);
      l.castShadow = (cfg.shadow ?? 0.5) > 0;
      const sc = l.shadow.camera;
      sc.left = -1.6; sc.right = 1.6; sc.top = 1.6; sc.bottom = -1.6; sc.near = 2; sc.far = 12;
      l.shadow.mapSize.set(2048, 2048);
      l.shadow.radius = keyCfg.radius ?? 8;
      l.shadow.bias = -0.0004; l.shadow.normalBias = 0.01;
      l.shadow.intensity = keyCfg.intensity ?? 1;
      l.name = 'lab-key';
      S.lab.add(l, l.target);
    } else {
      const key = S.stage.shadowLight;
      S.base.gKey ??= { pos: key.position.clone(), tgt: key.target.position.clone(), i: key.intensity, c: key.color.clone(), r: key.shadow.radius };
      key.position.copy(dir).multiplyScalar(4).add(new THREE.Vector3(0, 0.25, 0));
      key.target.position.set(0, 0.25, 0.1);
      key.intensity = keyCfg.int ?? 0;
      if (keyCfg.color) key.color.copy(keyCfg.color === 'hdri' ? dom.color : new THREE.Color(keyCfg.color));
      const sc = key.shadow.camera;
      sc.left = -1.2; sc.right = 1.2; sc.top = 1.4; sc.bottom = -1.4; sc.near = 1.0; sc.far = 9; sc.updateProjectionMatrix();
      key.shadow.radius = keyCfg.radius ?? 8;
      key.shadow.intensity = keyCfg.intensity ?? 1;
      key.shadow.map?.dispose(); key.shadow.map = null;
    }
    if ((cfg.shadow ?? 0.5) > 0) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), shadowCatcherMaterial(cfg.shadow ?? 0.5));
      p.rotation.x = -Math.PI / 2;
      p.position.y = floorY + 0.001;
      p.receiveShadow = true;
      p.name = 'lab-shadow-catcher';
      S.lab.add(p);
    }
  }
  if (cfg.reflect) {
    const c = cfg.reflect;
    const cv = S.renderer.domElement;
    S.lab.add(blurredReflector({ floorY: S.floorY, w: Math.round(cv.width / 2), h: Math.round(cv.height / 2), strength: c.strength, lod: c.lod, radius: c.radius, r0: c.r0, r1: c.r1 }));
  }
  if (S.kind === 'claw' && cfg.interior != null) {
    const k = S.env.lights.key;
    S.base.interiorKeyI ??= k.intensity;
    k.intensity = S.base.interiorKeyI * cfg.interior;
    for (const l of S.env.lights.fills) { l.userData.labI ??= l.intensity; l.intensity = l.userData.labI * cfg.interior; }
  }
  return { mode: 'hdri', rot, envInt: +envInt.toFixed(4), bgInt: +(cfg.bgInt ?? 1).toFixed(4), dominant: { color: '#' + dom.color.getHexString(), az: +dom.azDeg.toFixed(1), el: +dom.elDeg.toFixed(1), share: +dom.share.toFixed(2), mean: +dom.mean.toFixed(3) }, keyDirWorld: dir.toArray().map((v) => +v.toFixed(3)) };
}

function applyPost(cfg) {
  if (S.kind === 'claw') {
    const p = {};
    if (cfg.bloom) { p.bloomStrength = cfg.bloom.strength; p.bloomThreshold = cfg.bloom.threshold; p.bloomRadius = cfg.bloom.radius; }
    if (cfg.vignette != null) p.vignette = cfg.vignette;
    if (cfg.grain != null) p.grain = cfg.grain;
    for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
    S.env.setPost(p);
  } else {
    if (cfg.bloom) S.stage.setBloom(cfg.bloom);
    const fin = S.stage.post?.composer?.passes?.find((x) => x.uniforms?.vignette);
    if (fin && cfg.vignette != null) fin.uniforms.vignette.value = cfg.vignette;
    if (fin && cfg.grain != null) fin.uniforms.grain.value = cfg.grain;
  }
}

// ------------------------------------------------------------------------------------------------ shots
const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

/** pose: 'idle' (the embed's product shot, snapshot ultra) | 'play' (claw round framing) | { pos, target, fov } (manual, current canvas size) */
export async function shot({ w = 1200, h = 900, quality = 'ultra', pose = 'idle', zoomOut = 1, type = 'image/jpeg', q = 0.93 } = {}) {
  if (pose === 'idle' || pose === 'play') {
    if (pose === 'play' && S.kind === 'claw') S.api.setPhase('ready');
    const blob = await S.api.snapshot({ width: w, height: h, quality, zoomOut, type, encoderQuality: q });
    if (pose === 'play' && S.kind === 'claw') S.api.setPhase('idle');
    return blobToDataUrl(blob);
  }
  // manual camera (synchronous render + read back in the same task)
  const cam = S.camera;
  const saved = { pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov };
  cam.position.fromArray(pose.pos);
  cam.fov = pose.fov ?? cam.fov;
  cam.updateProjectionMatrix();
  cam.lookAt(new THREE.Vector3().fromArray(pose.target));
  cam.updateMatrixWorld();
  if (S.kind === 'claw') { S.env.render(); S.env.render(); }
  else { S.renderer.shadowMap.needsUpdate = true; (S.stage.post ? S.stage.post.render(1 / 60) : S.renderer.render(S.scene, cam)); }
  const url = S.renderer.domElement.toDataURL(type, q);
  cam.position.copy(saved.pos); cam.quaternion.copy(saved.quat); cam.fov = saved.fov; cam.updateProjectionMatrix();
  return url;
}

export function info() {
  const c = S.camera;
  return { kind: S.kind, cam: { pos: c.position.toArray(), fov: c.fov }, canvas: [S.renderer.domElement.width, S.renderer.domElement.height], tone: S.renderer.toneMapping, exposure: S.renderer.toneMappingExposure, envInt: S.scene.environmentIntensity, keyDir: S.lastKeyDir?.toArray() };
}

export async function dbgHdr(id, res = '2k') {
  const t = await loadHdr(id, res);
  const { width: w, height: h, data } = t.image;
  const half = data instanceof Uint16Array;
  const f = half ? (i) => THREE.DataUtils.fromHalfFloat(data[i]) : (i) => data[i];
  const ch = data.length / (w * h);
  let best = 0, bx = 0, by = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const i = (y * w + x) * ch;
    const l = 0.2126 * f(i) + 0.7152 * f(i + 1) + 0.0722 * f(i + 2);
    if (l > best) { best = l; bx = x; by = y; }
  }
  return { w, h, ch, type: data.constructor.name, flipY: t.flipY, best, bx, by, dominant: t.userData.dominant };
}
