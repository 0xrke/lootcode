// ─────────────────────────────────────────────────────────────────────────────
// studioKit — the shared Lootcade "neon product studio" (gacha + claw machines live in the same set).
// Self-contained: imports only three + three/addons. No assumptions about the machine.
//
//   const studio = await createStudio({ renderer, scene, camera, quality: 'high',
//     colors: { key: '#ff3d9a', rim: '#22c7ff', haze: '#0c0914', led: '#ff3d9a' },
//     podium: { width: 0.5, depth: 0.42, height: 0.2 },        // or podium: false
//     hdrUrl: '/assets/env/studio_small_03_768.hdr' });       // optional, falls back to procedural
//   // machine stands on y = studio.podiumTopY (0); floor is at y = -podium.height
//   renderer.toneMapping = STUDIO_POST.toneMapping;  …  (see STUDIO_POST)
//   each frame: studio.update(dt);  on resize: studio.resize(w, h) (drawing-buffer px);  studio.dispose()
//
// Contents
//   • haze backdrop  — camera-relative dome: fbm smoke, magenta left / cyan right, violet-black top, no horizon
//   • wet floor      — planar reflection (Reflector, mip-blurred + vertical streak taps, roughness noise,
//                      fresnel, fades into the haze). 'low' quality: no reflection pass, faked glow streaks.
//   • podium         — glossy black rounded slab with a soft neon rim (blooms; LED colour)
//   • lights         — white top softbox key (casts shadow), hot-pink key from the left, cyan rim right/back,
//                      dim violet fill. Placed relative to the camera's start azimuth (viewAzimuthDeg).
//   • envTexture     — studio HDRI (softboxes) + pink/cyan/white strip panels → PMREM. Chrome/glass/clearcoat
//                      get long coloured strip highlights. Visible background stays the haze.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export const STUDIO_KIT_VERSION = '1.0.0';

export const STUDIO_DEFAULTS = {
  colors: { key: '#ff3d9a', rim: '#22c7ff', haze: '#0c0914', led: '#ff3d9a' },
  podium: { width: 0.5, depth: 0.42, height: 0.2, radius: 0.045 },
  viewAzimuthDeg: 20,          // camera start azimuth (deg, around +Y from +Z); lights/env are placed relative to it
  envRotationDeg: 200,
};

/** Suggested renderer/post settings for the studio look (apply in your own pipeline). */
export const STUDIO_POST = {
  toneMapping: THREE.ACESFilmicToneMapping,   // AgX greys out the saturated candy colours; ACES keeps them punchy
  exposure: 0.9,
  bloom: { strength: 0.32, radius: 0.35, threshold: 1.15 },   // HDR threshold: neon/LEDs and hot speculars only
  vignette: 0.5,
  grain: 0.022,
};

// HDR gain of the neon rim: must clear STUDIO_POST.bloom.threshold so it glows softly
const NEON_GAIN = 9.0, NEON_GAIN_NO_POST = 2.0;   // 'low' renders without bloom

const QUALITY = {
  low:    { reflect: 0,    shadow: 1024, haze: 1 },
  medium: { reflect: 0.4,  shadow: 1024, haze: 2 },
  high:   { reflect: 0.55, shadow: 2048, haze: 3 },
  ultra:  { reflect: 1.0,  shadow: 4096, haze: 3 },
};

// ── shared GLSL ──
const NOISE = /* glsl */`
  float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p, int oct){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { if (i >= oct) break; s += a*vnoise(p); p = p*2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
`;

// Haze dome. Coordinates are camera-relative (view space) so the composition holds while the camera orbits.
const HazeShader = {
  uniforms: {
    uBase: { value: new THREE.Color() }, uKey: { value: new THREE.Color() }, uRim: { value: new THREE.Color() },
    uTime: { value: 0 }, uOct: { value: 3 }, uAspect: { value: 1 }, uTanHalf: { value: 0.24 }, uGain: { value: 1 },
  },
  vertexShader: /* glsl */`
    varying vec3 vDirV; varying vec3 vDirW;
    void main(){
      vec4 w = modelMatrix * vec4(position, 1.0);
      vDirW = w.xyz - cameraPosition;
      vDirV = (viewMatrix * vec4(vDirW, 0.0)).xyz;
      gl_Position = projectionMatrix * viewMatrix * w;
      gl_Position.z = gl_Position.w * 0.99999;     // always behind everything
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 uBase, uKey, uRim; uniform float uTime, uAspect, uTanHalf, uGain; uniform int uOct;
    varying vec3 vDirV; varying vec3 vDirW;
    ${NOISE}
    void main(){
      vec3 d = normalize(vDirV);
      // frame coordinates: y in [-1, 1] bottom→top, x in [-aspect, aspect] (camera-relative: holds while orbiting)
      vec2 p = d.xy / max(0.2, -d.z) / uTanHalf;
      float A = max(uAspect, 0.75);
      float t = uTime;
      vec2 q = p * vec2(0.9, 1.15);
      float n1 = fbm(q * 1.2 + vec2(t * 0.025, -t * 0.008), uOct);
      float n2 = fbm(q * 2.9 + vec2(-t * 0.035, t * 0.012) + n1 * 1.4, uOct);
      float smoke = clamp(0.62 + 0.85 * (n1 - 0.5) + 0.55 * (n2 - 0.5), 0.12, 1.4);
      float wisps = smoothstep(0.5, 0.85, n2);
      // coloured blooms behind the left / right flank of the subject
      float S = 0.5 + 0.32 * A;                       // bloom spread from the subject (sits on the camera axis)
      vec2 a = (p - vec2(-S, -0.28)) / vec2(0.32 + 0.22 * A, 0.8);
      vec2 b = (p - vec2( S * 1.02, -0.22)) / vec2(0.32 + 0.22 * A, 0.8);
      float kL = exp(-dot(a, a) * 1.05), kR = exp(-dot(b, b) * 1.05);
      vec3 c = uBase;
      c += uKey * kL * (smoke * 0.75 + wisps * 0.45) * 0.62 * uGain;
      c += uRim * kR * (smoke * 0.75 + wisps * 0.45) * 0.55 * uGain;
      // faint violet bridge behind the subject
      vec3 violet = mix(uKey, uRim, smoothstep(-0.5 * A, 0.5 * A, p.x)) * vec3(0.5, 0.3, 1.0);
      c += violet * 0.07 * smoke * exp(-pow(p.y + 0.25, 2.0) * 2.5) * uGain;
      // horizon glow (world-horizontal directions; the floor dissolves into it, no seam)
      float hy = normalize(vDirW).y;
      c += mix(uKey, uRim, smoothstep(-0.8 * A, 0.8 * A, p.x)) * 0.035 * exp(-pow(hy * 9.0, 2.0)) * (0.4 + 0.6 * smoke) * (0.35 + kL + kR) * uGain;
      // fall-off to violet-black at the top and the far edges
      c = mix(c, uBase, smoothstep(0.0, 1.0, p.y) * 0.9);
      c = mix(c, uBase * 0.6, smoothstep(S + 0.6, S + 1.6, abs(p.x)));
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

// Wet floor (used as Reflector shader; without a reflection it renders with tDiffuse unused).
const FloorShader = {
  name: 'StudioFloor',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uHasRefl: { value: 1 }, uReflect: { value: 0.85 }, uTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
    uKey: { value: new THREE.Color() }, uRim: { value: new THREE.Color() },
    uFade: { value: new THREE.Vector2(0.9, 4.2) }, uTime: { value: 0 }, uMaxLod: { value: 5 },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUvR; varying vec3 vWorld; varying vec3 vView;
    void main(){
      vUvR = textureMatrix * vec4(position, 1.0);
      vec4 w = modelMatrix * vec4(position, 1.0);
      vWorld = w.xyz;
      vec4 mv = viewMatrix * w; vView = mv.xyz;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 color, uKey, uRim; uniform sampler2D tDiffuse;
    uniform float uHasRefl, uReflect, uTime, uMaxLod; uniform vec2 uTexel, uFade;
    varying vec4 vUvR; varying vec3 vWorld; varying vec3 vView;
    ${NOISE}
    void main(){
      float dist = length(vWorld.xz);
      // wet / dry patches and fine grit modulate gloss
      float wet = fbm(vWorld.xz * 2.2 + 3.0, 4);
      float grit = vnoise(vWorld.xz * 140.0);
      float rough = mix(0.55, 1.6, smoothstep(0.3, 0.75, wet)) * mix(0.85, 1.15, grit);
      vec3 V = normalize(cameraPosition - vWorld);
      float F = 0.03 + 0.97 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
      vec3 c = color;
      float sx = vView.x / max(0.1, -vView.z);          // camera-relative side (-left / +right)
      if (uHasRefl > 0.5) {
        vec2 uv = vUvR.xy / vUvR.w;
        float spread = (1.2 + dist * 5.0) * rough;
        float lod = clamp(log2(spread) + 0.6, 0.0, uMaxLod);
        vec3 r = vec3(0.0);
        // vertical streak taps (wet-floor smear) + a little horizontal
        r += textureLod(tDiffuse, uv, lod).rgb * 0.22;
        for (int i = 1; i <= 4; i++) {
          float o = float(i) * spread * uTexel.y * 2.2;
          r += textureLod(tDiffuse, uv + vec2(0.0, o), lod).rgb * (0.12 - float(i) * 0.015);
          r += textureLod(tDiffuse, uv - vec2(0.0, o), lod).rgb * (0.12 - float(i) * 0.015);
        }
        r += textureLod(tDiffuse, uv + vec2(spread * uTexel.x * 1.5, 0.0), lod).rgb * 0.08;
        r += textureLod(tDiffuse, uv - vec2(spread * uTexel.x * 1.5, 0.0), lod).rgb * 0.08;
        r /= 0.22 + 2.0 * (0.12 * 4.0 - 0.015 * 10.0) + 0.16;
        c += r * uReflect * mix(0.45, 1.0, F) * mix(1.15, 0.7, smoothstep(0.3, 0.75, wet));
      }
      // coloured light spill + streaks (stand-in for reflected neon; also the only reflection on 'low')
      float streak = 0.55 + 0.45 * vnoise(vec2(sx * 26.0, dist * 0.6));
      float spill = (1.0 - smoothstep(0.6, 3.0, dist)) * streak;
      float spillK = 0.05 + (1.0 - uHasRefl) * 0.08;
      c += uKey * smoothstep(0.15, 1.3, -sx) * spill * spillK;
      c += uRim * smoothstep(0.15, 1.3,  sx) * spill * spillK;
      float alpha = 1.0 - smoothstep(uFade.x, uFade.y, dist);
      gl_FragColor = vec4(c, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Reflection environment: studio HDRI (dimmed, rotated) + emissive strip panels in the key/rim colours.
 * Panel directions are camera-relative (yaw = view azimuth) so the strips land on the visible flanks.
 */
function buildEnv(renderer, { hdr, colors, yaw, envRotationDeg }) {
  const env = new THREE.Scene();
  if (hdr) {
    env.background = hdr;
    env.backgroundIntensity = 0.22;   // dim: the grey studio walls would veil every clearcoat (strips carry the highlights)
    env.backgroundRotation.set(0, THREE.MathUtils.degToRad(envRotationDeg) + yaw, 0);
  } else env.background = new THREE.Color('#06050a');
  const rot = new THREE.Matrix4().makeRotationY(yaw);
  const geos = [], mats = [];
  const panel = (w, h, color, intensity, pos, look = [0, 0.4, 0]) => {
    const g = new THREE.PlaneGeometry(w, h); geos.push(g);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }); mats.push(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.fromArray(pos).applyMatrix4(rot);
    mesh.lookAt(new THREE.Vector3().fromArray(look));
    env.add(mesh);
  };
  // tall coloured strips: left/front-left (key) and right/back-right (rim)
  panel(0.55, 4.2, colors.key, 7.0, [-3.0, 1.2, 0.9]);
  panel(0.45, 4.2, colors.key, 4.0, [-2.6, 1.0, -2.2]);
  panel(0.5, 4.2, colors.rim, 7.0, [3.0, 1.1, -1.4]);
  panel(0.4, 4.0, colors.rim, 3.5, [2.8, 1.0, 1.6]);
  // broad soft coloured walls (fill the reflections of curved chrome)
  panel(5, 3, colors.key, 0.14, [-4.5, 0.8, 0.5]);
  panel(5, 3, colors.rim, 0.12, [4.5, 0.8, -0.5]);
  // white strip softbox overhead-front → the long clearcoat highlight
  panel(2.6, 0.35, '#ffffff', 5.0, [0.2, 3.0, 1.8]);
  panel(0.35, 2.0, '#ffffff', 2.2, [-1.6, 2.4, 2.4]);
  // dark floor bounce
  panel(10, 10, '#0d0a14', 1, [0, -1.5, 0], [0, 0, 0]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, 0.0, 0.1, 60);
  pmrem.dispose();
  geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose());
  return rt;
}

/**
 * @param {object} o
 * @param {THREE.WebGLRenderer} o.renderer
 * @param {THREE.Scene} o.scene          the kit adds its group, sets scene.environment / background
 * @param {THREE.Camera} [o.camera]
 * @param {{key?,rim?,haze?,led?}} [o.colors]
 * @param {'low'|'medium'|'high'|'ultra'} [o.quality]
 * @param {{width,depth,height,radius?}|false} [o.podium]
 * @param {string} [o.hdrUrl]            studio HDRI (equirect .hdr); omitted/failed → procedural only
 * @param {number} [o.viewAzimuthDeg]    camera start azimuth, lights are placed relative to it
 * @param {AbortSignal} [o.signal]
 */
export async function createStudio({
  renderer, scene, camera = null, colors = {}, quality = 'high', podium = {}, hdrUrl = null,
  viewAzimuthDeg = STUDIO_DEFAULTS.viewAzimuthDeg, envRotationDeg = STUDIO_DEFAULTS.envRotationDeg, signal,
} = {}) {
  const C = { ...STUDIO_DEFAULTS.colors, ...colors };
  const P = podium === false ? null : { ...STUDIO_DEFAULTS.podium, ...podium };
  const yaw = THREE.MathUtils.degToRad(viewAzimuthDeg);
  const rel = (x, y, z) => new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  let q = QUALITY[quality] || QUALITY.high;
  const floorY = P ? -P.height : 0;

  let hdr = null;
  if (hdrUrl) {
    try { hdr = await new HDRLoader().loadAsync(hdrUrl); hdr.mapping = THREE.EquirectangularReflectionMapping; }
    catch (e) { console.warn('[studioKit] HDRI failed, using procedural env', e?.message || e); }
  }
  if (signal?.aborted) { hdr?.dispose(); throw new DOMException('Aborted', 'AbortError'); }
  let envRT = buildEnv(renderer, { hdr, colors: C, yaw, envRotationDeg });
  hdr?.dispose();

  const group = new THREE.Group(); group.name = 'studioKit';
  const geos = [], mats = [], texs = [];
  const own = (g, m) => { if (g) geos.push(g); if (m) mats.push(m); };

  // ── haze dome ──
  const hazeG = new THREE.SphereGeometry(9, 48, 24);
  const hazeM = new THREE.ShaderMaterial({ ...HazeShader, uniforms: THREE.UniformsUtils.clone(HazeShader.uniforms), side: THREE.BackSide, depthWrite: false, fog: false });
  const haze = new THREE.Mesh(hazeG, hazeM); haze.name = 'studioHaze'; haze.renderOrder = -100; haze.frustumCulled = false; haze.userData.noAO = true;
  own(hazeG, hazeM); group.add(haze);

  // ── wet floor ──
  const floorG = new THREE.PlaneGeometry(9, 9); floorG.rotateX(-Math.PI / 2);
  let floor = null, reflector = null;
  const floorUniforms = (m) => {
    m.uniforms.uKey.value.set(C.key); m.uniforms.uRim.value.set(C.rim);
  };
  function buildFloor() {
    if (floor) { group.remove(floor); floor.material.dispose(); reflector?.getRenderTarget?.().dispose(); floor = reflector = null; }
    const base = new THREE.Color('#050409');
    if (q.reflect > 0) {
      const g = floorG.clone(); g.rotateX(Math.PI / 2);         // Reflector expects an XY plane (normal +Z)
      reflector = new Reflector(g, { shader: FloorShader, textureWidth: 256, textureHeight: 256, multisample: 0, clipBias: 0.0005, color: base });
      reflector.rotation.x = -Math.PI / 2;
      const rt = reflector.getRenderTarget();
      rt.texture.generateMipmaps = true; rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
      reflector.material.transparent = true; reflector.material.depthWrite = false;
      floor = reflector;
      floor.userData.ownGeometry = g;
    } else {
      const m = new THREE.ShaderMaterial({ ...FloorShader, uniforms: THREE.UniformsUtils.clone(FloorShader.uniforms), transparent: true, depthWrite: false });
      m.uniforms.color.value = base; m.uniforms.uHasRefl.value = 0;
      m.uniforms.textureMatrix.value = new THREE.Matrix4();
      floor = new THREE.Mesh(floorG, m);
    }
    floorUniforms(floor.material);
    floor.position.y = floorY; floor.name = 'studioFloor'; floor.userData.noAO = true; floor.renderOrder = -50;
    group.add(floor);
    sizeReflection();
  }
  const drawSize = new THREE.Vector2(1, 1);
  function sizeReflection() {
    if (!reflector) return;
    const w = Math.max(64, Math.round(drawSize.x * q.reflect)), h = Math.max(64, Math.round(drawSize.y * q.reflect));
    reflector.getRenderTarget().setSize(w, h);
    reflector.material.uniforms.uTexel.value.set(1 / w, 1 / h);
    reflector.material.uniforms.uMaxLod.value = Math.max(1, Math.floor(Math.log2(Math.min(w, h))) - 3);
  }

  // ── podium ──
  let edgeM = null, glowM = null;
  const podiumParts = [];
  if (P) {
    const podG = new RoundedBoxGeometry(P.width, P.height, P.depth, 6, P.radius);
    podG.translate(0, -P.height / 2, 0);
    const podM = new THREE.MeshPhysicalMaterial({ color: '#07060a', roughness: 0.22, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.04, specularIntensity: 0.8, envMapIntensity: 1.0 });
    const pod = new THREE.Mesh(podG, podM); pod.name = 'podium'; pod.receiveShadow = true; pod.castShadow = true; podiumParts.push(pod);
    own(podG, podM); group.add(pod);
    // neon rim: thin rounded-rect tube just under the top edge, HDR emissive → bloom makes the soft glow
    const ins = 0.002, hw = P.width / 2 - ins, hd = P.depth / 2 - ins, rr = Math.max(0.005, P.radius - ins);
    const pts = [], seg = 12;
    const corner = (cx, cz, a0) => { for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * Math.PI / 2; pts.push(new THREE.Vector3(cx + Math.cos(a) * rr, 0, cz + Math.sin(a) * rr)); } };
    corner(hw - rr, hd - rr, 0); corner(-hw + rr, hd - rr, Math.PI / 2); corner(-hw + rr, -hd + rr, Math.PI); corner(hw - rr, -hd + rr, 1.5 * Math.PI);
    const path = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.05);
    const edgeG = new THREE.TubeGeometry(path, pts.length * 3, 0.0011, 6, true);   // fine line; bloom makes the halo
    edgeG.translate(0, -0.006, 0);
    edgeG.scale((P.width / 2 + 0.0008) / hw, 1, (P.depth / 2 + 0.0008) / hd);
    edgeM = new THREE.MeshBasicMaterial({ color: new THREE.Color(C.led).multiplyScalar(NEON_GAIN) });
    const edge = new THREE.Mesh(edgeG, edgeM); edge.name = 'podiumNeon'; edge.userData.noAO = true; podiumParts.push(edge);
    own(edgeG, edgeM); group.add(edge);
    // soft halo band on the podium's top face / sides (cheap stand-in for light spill from the neon)
    const glowTex = glowTexture(); texs.push(glowTex);
    glowM = new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(C.led), transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending });
    const poolG = new THREE.PlaneGeometry(P.width * 3.2, P.depth * 3.2); poolG.rotateX(-Math.PI / 2); poolG.translate(0, floorY + 0.001, 0);
    const pool = new THREE.Mesh(poolG, glowM); pool.userData.noAO = true; pool.renderOrder = -40; podiumParts.push(pool);
    own(poolG, glowM); group.add(pool);
  }

  // ── lights ──
  const key = new THREE.DirectionalLight('#fff1ea', 1.5);             // white top softbox: shapes + shadow
  key.position.copy(rel(0.35, 2.6, 1.5)); key.target.position.set(0, 0.25, 0);
  key.castShadow = true;
  const sc = key.shadow.camera;
  sc.left = -0.62; sc.right = 0.62; sc.top = 0.95; sc.bottom = -0.62;   // room for tall (pedestal) machines sc.near = 1.2; sc.far = 4.8; sc.updateProjectionMatrix();
  key.shadow.bias = -0.0003; key.shadow.normalBias = 0.002; key.shadow.mapSize.set(q.shadow, q.shadow);
  const pink = new THREE.DirectionalLight(C.key, 3.2);                // hot-pink side/rim wash on the left flank
  pink.position.copy(rel(-2.2, 0.6, -1.1));                          // from the side: the front keeps its true colour
  const cyan = new THREE.DirectionalLight(C.rim, 5.5);                // cyan rim, outlines the right edge
  cyan.position.copy(rel(2.3, 0.8, -1.6));
  const cyanFill = new THREE.DirectionalLight(C.rim, 1.1);
  cyanFill.position.copy(rel(2.0, 0.4, 1.2));
  const fill = new THREE.HemisphereLight('#5a4a8c', '#000000', 0.25);
  group.add(key, key.target, pink, cyan, cyanFill, fill);

  scene.add(group);
  const prevEnv = scene.environment, prevBg = scene.background, prevFog = scene.fog;
  scene.environment = envRT.texture;
  scene.background = new THREE.Color(C.haze);
  scene.fog = null;

  function applyColors() {
    hazeM.uniforms.uBase.value.set(C.haze);
    hazeM.uniforms.uKey.value.set(C.key).multiplyScalar(1.0);
    hazeM.uniforms.uRim.value.set(C.rim).multiplyScalar(1.0);
    if (floor) floorUniforms(floor.material);
    edgeM?.color.set(C.led).multiplyScalar(quality === 'low' ? NEON_GAIN_NO_POST : NEON_GAIN);
    glowM?.color.set(C.led);
    pink.color.set(C.key); cyan.color.set(C.rim); cyanFill.color.set(C.rim);
    scene.background?.set?.(C.haze);
  }
  buildFloor();
  applyColors();
  hazeM.uniforms.uOct.value = q.haze;

  let t = 0, disposed = false;
  const kit = {
    version: STUDIO_KIT_VERSION,
    group, envTexture: envRT.texture, shadowLight: key, lights: [key, pink, cyan, cyanFill, fill],
    podiumTopY: 0, podiumHeight: P ? P.height : 0, floorY, post: STUDIO_POST,
    get quality() { return quality; },
    /** Change key/rim/haze/led colours. The env strips keep their build-time colours unless rebuildEnv. */
    setColors(c = {}) { Object.assign(C, c); applyColors(); },
    setLed(hex) { C.led = hex; applyColors(); },
    /** Show/hide the podium (e.g. a floor-standing pedestal machine). The floor stays at floorY. */
    setPodiumVisible(on) { for (const o of podiumParts) o.visible = !!on; },
    get podiumVisible() { return podiumParts.length ? podiumParts[0].visible : false; },
    setQuality(name) {
      if (!QUALITY[name] || name === quality) return;
      const prevReflect = q.reflect > 0;
      quality = name; q = QUALITY[name];
      if (key.shadow.mapSize.x !== q.shadow) { key.shadow.mapSize.set(q.shadow, q.shadow); key.shadow.map?.dispose(); key.shadow.map = null; }
      hazeM.uniforms.uOct.value = q.haze;
      applyColors();
      if (prevReflect !== q.reflect > 0) buildFloor(); else sizeReflection();
    },
    update(dt = 0.016) {
      t += dt;
      if (camera?.isPerspectiveCamera) hazeM.uniforms.uTanHalf.value = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (camera.zoom || 1);
      hazeM.uniforms.uTime.value = t;
      if (floor) floor.material.uniforms.uTime.value = t;
      if (glowM) glowM.opacity = 0.2 + 0.03 * Math.sin(t * 1.3);
    },
    /** Drawing-buffer size in px (sizes the reflection target). */
    resize(w, h) {
      drawSize.set(Math.max(1, w), Math.max(1, h));
      hazeM.uniforms.uAspect.value = w / Math.max(1, h);
      sizeReflection();
    },
    dispose() {
      if (disposed) return; disposed = true;
      if (floor) { floor.material.dispose(); reflector?.getRenderTarget().dispose(); reflector?.dispose?.(); floor.userData.ownGeometry?.dispose(); }
      floorG.dispose();
      geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); texs.forEach((x) => x.dispose());
      key.shadow.map?.dispose(); key.dispose(); pink.dispose(); cyan.dispose(); cyanFill.dispose(); fill.dispose();
      envRT.dispose();
      group.removeFromParent();
      if (scene.environment === envRT.texture) scene.environment = prevEnv ?? null;
      if (scene.background?.isColor) scene.background = prevBg ?? null;
      scene.fog = prevFog ?? null;
    },
  };
  if (camera?.isPerspectiveCamera) {
    const s = renderer.getDrawingBufferSize(new THREE.Vector2()); kit.resize(s.x, s.y);
  }
  return kit;
}
