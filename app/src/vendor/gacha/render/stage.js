// ─────────────────────────────────────────────────────────────────────────────
// Stage: renderer, camera + OrbitControls, HDRI environment, toy-shop backdrop, wooden
// counter, key light with contact-hardening soft shadows (PCSS), post-processing and
// quality presets.  API: see CONTRACT.md › Stage.
//
//   const stage = await createStage(canvas, { quality: 'high', onProgress });
//   scene.add(machine.group); … loop: stage.render(dt)
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { CAMERA, ASSETS, deg } from '../config.js';
import { installPCSS, pcssRadiusFor } from './pcss.js';
import { createCounter, loadCounterTextures } from './counter.js';
import { createBackdrop, loadBackdropTexture } from './backdrop.js';
import { createPost, BLOOM_DEFAULTS } from './post.js';
import { buildEnvironment } from './environment.js';
import { createStudio, STUDIO_POST } from './studioKit.js';
import { createArcadeSet, GACHA_ARCADE_POST } from './arcadeSet.js';
import { addSMAA } from '../../photo/index.js';   // photoreal WP3: shared photo pipeline (SMAA after OutputPass)

// Look-dev constants (tuned against reference/machine-ref-*.png).
export const STAGE = {
  hdri: { high: 'witsand_woolshop_2k.hdr', low: 'witsand_woolshop_1k.hdr' }, // Poly Haven, CC0
  // Content at azimuth α (atan2(z, x)) appears at α − rotation. The HDRI's shop window is at
  // α ≈ −168°; 37° moves it to the front-left, where the key light and the plate's window are.
  envRotationDeg: 37,
  envIntensity: 0.9,
  backgroundBlurriness: 0.32, // only visible where the backdrop plate does not cover
  backgroundIntensity: 0.55,
  toneMapping: 'neutral',    // 'neutral' | 'aces' | 'agx' — Neutral keeps the candy-red & capsule hues true
  exposure: 1.0,
  key: {
    color: '#ffe2c2',          // warm daylight through an old shop window
    intensity: 2.2,
    dir: [-0.78, 0.58, 0.36],  // from front-left, ~35° elevation
    distance: 2.5,
    target: [0, 0.27, 0],
    halfBox: 0.45,             // shadow frustum ±0.45 m around the machine
    angularRadiusDeg: 6.5,     // apparent size of the window → PCSS penumbra growth
    bias: -0.0003,
    normalBias: 0.002,
  },
  rim: { color: '#ffd7a8', intensity: 0.9, dir: [0.55, 0.45, -0.7] },  // shop lamps behind-right, no shadow
};

const TONE = {
  neutral: THREE.NeutralToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
};

// pixelRatioMin: floor for the adaptive-resolution governor (see ADAPT).
// MSAA drops to 2 samples once the pixel ratio is ≥ 1.5 (the pixels are already tiny).
export const QUALITY = {
  high:   { pixelRatioMax: 2,   pixelRatioMin: 1,    shadowMapSize: 2048, pcss: true,  post: true,  msaa: 4, ao: true,  pcfRadius: 3 },
  medium: { pixelRatioMax: 1.5, pixelRatioMin: 0.85, shadowMapSize: 1024, pcss: false, post: true,  msaa: 4, ao: false, pcfRadius: 3 },
  low:    { pixelRatioMax: 1,   pixelRatioMin: 0.75, shadowMapSize: 1024, pcss: false, post: false, msaa: 0, ao: false, pcfRadius: 2 },
};

// Adaptive resolution: if the median frame interval over a window stays above slowMs twice in a
// row, the pixel ratio is lowered (cost ∝ pr²) down to the preset's pixelRatioMin; it is raised
// again only when frames are clearly faster than needed (high-refresh displays). Frame-time
// spikes (GC, asset loads, hidden tab) are ignored via the median and the hitch cut-off.
// Off by default under automation (navigator.webdriver) so screenshots are deterministic.
export const ADAPT = { windowFrames: 45, slowMs: 20.5, fastMs: 11.5, cooldownMs: 1500, hitchMs: 250, targetMs: 16.7 };

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} [opts]
 * @param {'high'|'medium'|'low'} [opts.quality='high']
 * @param {(p:number, label:string) => void} [opts.onProgress]  0..1 with a Russian label
 * @param {string} [opts.baseUrl]          asset root URL prefix (default '/')
 * @param {boolean} [opts.adaptiveResolution]  pixel-ratio governor (default: on, off under automation)
 * @param {object} [opts.pcss]             PCSS shader options (see pcss.js; first call wins)
 * @param {number} [opts.envRotationDeg]   HDRI yaw (look-dev)
 * @param {string} [opts.hdri]             HDRI file name in ASSETS.envDir (look-dev / fallback test)
 * @param {'room'|'studio'} [opts.environment='room']  'room' = toy-shop counter (HDRI + plate), 'studio' = dark
 *   neon product studio (haze, wet reflective floor, podium; see studioKit.js)
 * @param {boolean} [opts.usePCSS=true]    false → never patch THREE.ShaderChunk (PCF soft shadows instead);
 *   the embed passes false so a host app's own three.js rendering is untouched
 * @param {string} [opts.led]              studio podium neon colour
 */
export async function createStage(canvas, {
  quality = 'high', onProgress, baseUrl,
  // look-dev overrides (optional)
  pcss, envRotationDeg = STAGE.envRotationDeg, hdri,
  adaptiveResolution = !(typeof navigator !== 'undefined' && navigator.webdriver),
  environment = 'room', usePCSS = true, led, studioColors, viewAzimuthDeg,
  look = null,   // look v2: { bg, pedestal } for the arcade set (see ../../photo/look.js)
} = {}) {
  const isArcade = environment === 'arcade';
  const isStudio = environment === 'studio' || isArcade;    // set-based environments (own background, env map, lights)
  const SET_POST = isArcade ? GACHA_ARCADE_POST : STUDIO_POST;
  if (!QUALITY[quality]) quality = 'high';
  const progress = (p, label) => { try { onProgress?.(Math.max(0, Math.min(1, p)), label); } catch { /* UI errors must not break loading */ } };
  progress(0, 'Подготовка сцены');

  const root = baseUrl ?? '/';
  const envUrl = root + ASSETS.envDir;
  const texUrl = root + ASSETS.texturesDir;

  const pcssAvailable = usePCSS ? installPCSS(pcss) : false;   // options only matter on the first call

  // ── renderer ──────────────────────────────────────────────────────────────
  // look v2: alpha canvas, so the look bg 'off' / 'void' can show the host page; every opaque look writes alpha 1
  // (finish pass photoAlphaOut; without post the opaque scene background clears to alpha 1)
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: true, stencil: false, powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = isStudio ? SET_POST.toneMapping : TONE[STAGE.toneMapping];
  renderer.toneMappingExposure = isStudio ? SET_POST.exposure : STAGE.exposure;
  renderer.shadowMap.enabled = true;
  // shadows are re-rendered once per frame (not once per renderer.render() call — GTAO and
  // Bokeh do extra scene renders); render() raises needsUpdate.
  renderer.shadowMap.autoUpdate = false;

  const scene = new THREE.Scene();
  scene.name = 'stage';

  // ── camera & controls ─────────────────────────────────────────────────────
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, CAMERA.near, CAMERA.far);
  camera.position.fromArray(CAMERA.position);
  const controls = new OrbitControls(camera, canvas);
  controls.target.fromArray(CAMERA.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.7;
  controls.minDistance = CAMERA.minDistance;
  controls.maxDistance = CAMERA.maxDistance;
  controls.minPolarAngle = deg(CAMERA.minPolarDeg);
  controls.maxPolarAngle = deg(CAMERA.maxPolarDeg);
  controls.minAzimuthAngle = -deg(CAMERA.azimuthRangeDeg);
  controls.maxAzimuthAngle = deg(CAMERA.azimuthRangeDeg);
  controls.update();

  // ── lights ────────────────────────────────────────────────────────────────
  const K = STAGE.key;
  const studio = isArcade ? await createArcadeSet({ renderer, scene, camera, quality, assetBase: root + 'assets/', led, look, viewAzimuthDeg })   // look v2: + look, view
    : isStudio ? await createStudio({
    renderer, scene, camera, quality, hdrUrl: envUrl + 'studio_small_03_768.hdr',
    colors: { ...(studioColors || {}), ...(led ? { led } : {}) },
    ...(viewAzimuthDeg !== undefined ? { viewAzimuthDeg } : {}),
  }) : null;
  const shadowLight = studio ? studio.shadowLight : new THREE.DirectionalLight(K.color, K.intensity);
  if (!studio) {
  shadowLight.name = 'keyLight';
  const keyDir = new THREE.Vector3().fromArray(K.dir).normalize();
  shadowLight.target.position.fromArray(K.target);
  shadowLight.position.copy(shadowLight.target.position).addScaledVector(keyDir, K.distance);
  shadowLight.castShadow = true;
  const sc0 = shadowLight.shadow.camera;
  const sc = sc0;
  sc.left = -K.halfBox; sc.right = K.halfBox; sc.top = K.halfBox; sc.bottom = -K.halfBox;
  // depth range must reach the far end of the globe's shadow on the counter (~1.2 m behind it)
  sc.near = K.distance - 1.0; sc.far = K.distance + 1.5;
  sc.updateProjectionMatrix();
  shadowLight.shadow.bias = K.bias;
  shadowLight.shadow.normalBias = K.normalBias;
  scene.add(shadowLight, shadowLight.target);
  }
  const sc = shadowLight.shadow.camera;

  // photoreal WP3: the arcade set names its rim light (photo hall rim spot)
  const rimLight = studio ? (studio.rimLight ?? studio.lights[2]) : new THREE.DirectionalLight(STAGE.rim.color, STAGE.rim.intensity);
  if (!studio) {
    rimLight.name = 'rimLight';
    rimLight.position.fromArray(STAGE.rim.dir).normalize().multiplyScalar(3);
    scene.add(rimLight);
  }

  // ── assets (parallel) ─────────────────────────────────────────────────────
  let hdrFrac = 0, texDone = 0;
  const TEX_COUNT = 4;
  const report = () => progress(0.04 + 0.82 * (0.7 * hdrFrac + 0.3 * (texDone / TEX_COUNT)),
    hdrFrac < 1 ? 'Загрузка окружения' : 'Загрузка текстур');
  const hdrPromise = isStudio ? Promise.resolve(null) : new HDRLoader()
    .loadAsync(envUrl + (hdri || STAGE.hdri[quality === 'low' ? 'low' : 'high']), (e) => {
      if (e.lengthComputable && e.total) { hdrFrac = e.loaded / e.total; report(); }
    })
    .then((t) => { hdrFrac = 1; report(); return t; })
    .catch(() => { hdrFrac = 1; report(); return null; });
  const texPromise = isStudio ? Promise.resolve(null) : loadCounterTextures(texUrl, renderer, () => { texDone++; report(); });
  const plateTexPromise = isStudio ? Promise.resolve(null) : loadBackdropTexture(texUrl).finally(() => { texDone++; report(); });
  const [hdrTex, woodTex, plateTex] = await Promise.all([hdrPromise, texPromise, plateTexPromise]);

  // ── environment ───────────────────────────────────────────────────────────
  progress(0.9, 'Настройка освещения');
  if (hdrTex) hdrTex.mapping = THREE.EquirectangularReflectionMapping;
  const envSource = isArcade ? 'arcade' : isStudio ? 'studio' : hdrTex ? 'hdri' : 'room';
  const envRT = isStudio ? null : buildEnvironment(renderer, { hdr: hdrTex, plate: plateTex, rotationDeg: envRotationDeg });
  hdrTex?.dispose();
  const envTexture = isStudio ? studio.envTexture : envRT.texture;
  scene.environment = envTexture;              // rotation is baked into envTexture
  if (isStudio) {
    if (!isArcade) scene.environmentIntensity = 1.0;   // background / fog / env intensity are owned by the set (arcade: 0.55)
  } else {
    scene.environmentIntensity = hdrTex ? STAGE.envIntensity : 0.7;
    scene.background = envTexture;               // only seen where the backdrop does not cover
    scene.backgroundBlurriness = STAGE.backgroundBlurriness;
    scene.backgroundIntensity = STAGE.backgroundIntensity;
  }

  // ── set dressing ──────────────────────────────────────────────────────────
  const counter = isStudio ? null : createCounter(woodTex);
  if (counter) scene.add(counter.group);
  const backdrop = isStudio ? null : createBackdrop(plateTex);
  if (backdrop) scene.add(backdrop.group);

  // ── quality / post ────────────────────────────────────────────────────────
  let post = null;
  let q = QUALITY[quality];
  const bloomBase = isStudio ? SET_POST.bloom : BLOOM_DEFAULTS;
  const bloomState = { ...bloomBase };
  const focusState = { enabled: false, distance: 1.0 };
  const size = { w: 1, h: 1, pr: 1 };

  const maxPixelRatio = () => Math.min(window.devicePixelRatio || 1, q.pixelRatioMax);
  let postKey = '';

  function applyQuality(name) {
    quality = name;
    q = QUALITY[name];
    const usePCSS = q.pcss && pcssAvailable;
    renderer.shadowMap.type = usePCSS ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    // photoreal WP3: in the arcade the photo hall owns its key spot's shadow (map size per photo tier, radius 2)
    if (!isArcade) shadowLight.shadow.radius = usePCSS ? pcssRadiusFor(sc, deg(K.angularRadiusDeg)) : q.pcfRadius;
    if (!isArcade && shadowLight.shadow.mapSize.x !== q.shadowMapSize) {
      shadowLight.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      if (shadowLight.shadow.map) { shadowLight.shadow.map.dispose(); shadowLight.shadow.map = null; }
    }

    postKey = '';                       // force a post rebuild for the new preset
    setPixelRatio(maxPixelRatio());
  }

  /** Pixel ratio + the post chain settings that depend on it (rebuilt only when they change). */
  function setPixelRatio(pr) {
    renderer.setPixelRatio(pr);
    const msaa = pr >= 1.5 ? Math.min(q.msaa, 2) : q.msaa;
    const aoScale = pr > 1.33 ? 0.5 : 1;
    const key = q.post ? `${msaa}|${q.ao}|${aoScale}` : 'none';
    if (key !== postKey) {
      postKey = key;
      post?.dispose();
      post = null;
      if (q.post) {
        // photoreal WP0: GTAO off in the arcade set (dark halos / noise around the capsules)
        post = createPost(renderer, scene, camera, { msaa, ao: q.ao && !isArcade, aoScale, transparent: !!studio?.transparent, ...(isStudio ? { vignette: SET_POST.vignette, grain: SET_POST.grain, lift: SET_POST.lift } : {}) });   // photoreal fix round 1: + lift; look v2: + transparent
        post.setBloom(bloomState);
        post.setFocus(focusState);
        if (isArcade) addSMAA(post.composer, renderer);   // photoreal WP3: on only while pr < 1.75 at native density
      }
    }
    resize();
  }

  // ── adaptive resolution governor ──
  const perf = { frameMs: 0, pixelRatio: 1, adaptive: !!adaptiveResolution };
  const intervals = [];
  let lastFrameT = 0, lastChangeT = 0, slowWindows = 0;
  function govern(now) {
    const dtMs = now - lastFrameT;
    lastFrameT = now;
    if (!(dtMs > 0) || dtMs > ADAPT.hitchMs) return;        // first frame, paused or hidden tab
    intervals.push(dtMs);
    if (intervals.length < ADAPT.windowFrames) return;
    intervals.sort((a, b) => a - b);
    const med = intervals[intervals.length >> 1];
    intervals.length = 0;
    perf.frameMs = +med.toFixed(2);
    if (!perf.adaptive || now - lastChangeT < ADAPT.cooldownMs) return;
    const pr = renderer.getPixelRatio();
    const maxPR = maxPixelRatio(), minPR = Math.min(maxPR, q.pixelRatioMin);
    let next = pr;
    if (med > ADAPT.slowMs) {
      if (++slowWindows < 2) return;
      next = Math.max(minPR, pr * THREE.MathUtils.clamp(Math.sqrt(ADAPT.targetMs / med), 0.7, 0.9));
    } else {
      slowWindows = 0;
      if (med < ADAPT.fastMs && pr < maxPR) next = Math.min(maxPR, pr * 1.15);
    }
    if (Math.abs(next - pr) < 0.04) return;
    slowWindows = 0;
    lastChangeT = now;
    setPixelRatio(next);
  }

  function resize() {
    const w = Math.max(1, canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, canvas.clientHeight || window.innerHeight);
    const pr = renderer.getPixelRatio();
    size.w = w; size.h = h; size.pr = pr;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post?.setSize(w, h, pr);
    studio?.resize(Math.round(w * pr), Math.round(h * pr));
  }

  applyQuality(quality);

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  ro?.observe(canvas);
  const onWinResize = () => resize();
  window.addEventListener('resize', onWinResize);

  progress(1, 'Сцена готова');

  let disposed = false;
  // photoreal r3: shadow-map invalidation (see render). A cheap signature of every visible shadow caster's and light's
  // world transform; any change → re-render the shadow maps this frame.
  let shadowSig = NaN, shadowAge = 0;
  function shadowsMoved() {
    scene.updateMatrixWorld();
    let h = 0, i = 0;
    scene.traverseVisible((o) => {
      if (!((o.isMesh && o.castShadow) || (o.isLight && o.castShadow))) return;
      const e = o.matrixWorld.elements;
      i++;
      h += (e[12] * 1.31 + e[13] * 2.71 + e[14] * 3.17 + e[0] * 0.71 + e[2] * 1.93 + e[8] * 2.29 + e[5] * 0.37 + e[9] * 0.53) * ((i % 97) + 1);
    });
    h += i * 1e3;
    if (h === shadowSig) return false;
    shadowSig = h;
    return true;
  }

  const stage = {
    renderer, scene, camera, controls,
    envTexture,
    shadowLight,
    rimLight,
    counter,
    backdrop,
    get quality() { return quality; },
    get post() { return post; },
    /** { frameMs (median frame interval), pixelRatio, adaptive } — e.g. for a quality hint in the UI */
    get perf() { perf.pixelRatio = renderer.getPixelRatio(); return { ...perf }; },
    /** Enable/disable the adaptive-resolution governor (re-enabling restores the preset's max). */
    setAdaptiveResolution(on) {
      perf.adaptive = !!on;
      if (!on && renderer.getPixelRatio() !== maxPixelRatio()) setPixelRatio(maxPixelRatio());
    },
    envSource,
    studio,
    /** Bloom the scene runs with by default (setBloom() overrides on top of it). */
    bloomBase,

    /** Draw one frame (updates controls, re-renders the shadow map when needed, runs post if enabled). */
    render(dt = 1 / 60) {
      if (disposed) return;
      govern(performance.now());
      studio?.update(dt);
      controls.update(dt);
      // photoreal r3: shadow maps only when a shadow caster or a light moved / appeared (the key + rim shadow passes drew
      // the ~300-capsule pile twice more every frame although it sleeps almost all the time), plus once a second
      shadowAge += dt;
      if (renderer.shadowMap.enabled && (shadowsMoved() || shadowAge > 1)) { renderer.shadowMap.needsUpdate = true; shadowAge = 0; }
      if (post) post.render(dt);
      else renderer.render(scene, camera);
    },
    resize,
    setQuality(name) {
      if (!QUALITY[name] || name === quality) return;
      applyQuality(name);
      studio?.setQuality(name);
    },
    setBloom(opts) {
      Object.assign(bloomState, bloomBase, opts || {});
      post?.setBloom(bloomState);
    },
    /** look v2: { bg, pedestal } on the arcade set (other sets ignore it) → { transparent }. The finish pass follows
     *  the background (alpha output for 'off' / 'void'); the caller re-captures the reflection env and re-frames. */
    setLook(l = {}) {
      const r = studio?.setLook?.(l) ?? { transparent: false };
      post?.setTransparent?.(r.transparent);
      return r;
    },
    /** Depth of field (BokehPass) — e.g. for the prize reveal. No-op on 'low'. */
    setFocus({ enabled = false, distance, aperture, maxblur } = {}) {
      focusState.enabled = enabled;
      if (distance !== undefined) focusState.distance = distance;
      if (aperture !== undefined) focusState.aperture = aperture;
      if (maxblur !== undefined) focusState.maxblur = maxblur;
      post?.setFocus(focusState);
    },
    // ── extras (look-dev / integration helpers) ──
    setExposure(v) { renderer.toneMappingExposure = v; },
    setToneMapping(name) { if (TONE[name]) renderer.toneMapping = TONE[name]; },
    /** Smoothly move camera + orbit target (returns a promise). */
    flyTo({ position, target }, seconds = 0.9) {
      const p0 = camera.position.clone(), t0 = controls.target.clone();
      const p1 = new THREE.Vector3().fromArray(position), t1 = new THREE.Vector3().fromArray(target);
      const start = performance.now();
      return new Promise((resolve) => {
        const step = () => {
          if (disposed) return resolve();
          const k = Math.min(1, (performance.now() - start) / (seconds * 1000));
          const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
          camera.position.lerpVectors(p0, p1, e);
          controls.target.lerpVectors(t0, t1, e);
          if (k < 1) requestAnimationFrame(step); else resolve();
        };
        step();
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ro?.disconnect();
      window.removeEventListener('resize', onWinResize);
      controls.dispose();
      post?.dispose();
      counter?.dispose();
      backdrop?.dispose();
      if (studio) studio.dispose();
      else {
        shadowLight.shadow.map?.dispose();
        shadowLight.dispose();
        rimLight.dispose();
        envRT?.dispose();
      }
      woodTex && Object.values(woodTex).forEach((t) => t?.dispose());
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();   // free the GL context now (browsers cap live contexts at ~16)
    },
  };
  return stage;
}

