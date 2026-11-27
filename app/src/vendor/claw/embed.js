// Embeddable claw machine: the 3D scene only (no HUD, no DOM outside the container), for a host
// app that decides every outcome itself (e.g. an on-chain VRF). Plain ES module: imports only
// 'three', 'three/addons/*' and '@dimforge/rapier3d-compat' (+ this repo's src/ modules).
//
//   const m = await createClawMachine(container, { title, style, prizes, assetBase, onEvent, ... });
//   m.setPhase('ready');            // a round is live, the player steers (m.steer / keyboard)
//   m.drop();                       // -> onEvent('drop') right away: fire the pull now
//   m.resolve({ prizeIndex });      // whenever the result arrives (the claw waits in its squeeze)
//   // -> onEvent('result', { prizeIndex }) when the prize lands in the pocket / the claw is home
//   m.dispose();
//
// See EMBED.md for the full contract.
import * as THREE from 'three';
import { PHYS, CABINET, CLAW } from './config.js';
import { loadTextures } from './textures.js';
import { createEnvironment } from './scene/environment.js';
import { createCabinet } from './scene/cabinet.js';
import { createBallVisual } from './scene/balls-visual.js';
import { createAudio } from './audio.js';
import { createPhysics } from './physics.js';
import { createClaw } from './claw.js';
import { createGame } from './game.js';
import { createRng, randomSeed } from './rng.js';
import { createStudio, STUDIO_POST } from './render/studioKit.js';
import { createArcade, ARCADE_POST } from './scene/arcadeKit.js';
// photoreal WP2: the shared photo pipeline (night-arcade hall, card env, glossy floor, post, quality tiers)
import { createPhotoHall, PHOTO_POST, PHOTO_QUALITY, addSMAA, pickQuality as photoPickQuality } from '../photo/index.js';
import { createClawPhotoLook } from './scene/photoLook.js';
import { normalizeLook, productLook } from '../photo/look.js'; // look v2: bg / frame switches (see EMBED.md)
import { normalizeFinish } from '../photo/finish.js'; // look v3: ball finish switch (look.finish, see EMBED.md)

const STUDIO_HDR = 'assets/env/studio_small_03_768.hdr';

const PRESETTLE_STEPS = 600;
const DEFAULT_TITLE = 'PRIZE CLAW';
const PLAY_PHASES = new Set(['ready', 'moving']);
// style.size 0..3: visual-only uniform scale of the whole machine (physics runs at 1:1 inside it)
const SIZE_SCALE = [0.75, 1, 1.15, 1.3];

/**
 * Night-hall look: fewer, calmer highlights on the cabinet. Lacquer gets a softer, weaker
 * clearcoat, glass and chrome reflect less of the env, and the painted-on glass streaks go.
 * Idempotent (the original values are kept in material.userData), so it is re-run after setStyle.
 */
function calmMachine(root, { photo = false } = {}) {
  root.traverse((o) => {
    if (o.name === 'glass-streaks') o.visible = false;
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (!m.isMeshStandardMaterial || m.userData.isBall || m.userData.photoBulb) continue;
      const b = (m.userData.calmBase ??= { env: m.envMapIntensity, cc: m.clearcoat ?? 0, ccr: m.clearcoatRoughness ?? 0 });
      const glass = m.transparent && m.opacity < 0.5;
      const metal = m.metalness > 0.6;
      // photoreal WP2 (PLAN WP2.1): in the photo hall every material has an EXPLICIT envMap (photoLook), so
      // these env multipliers would start to work and dim everything: only the clearcoat tweaks stay
      if (photo) {
        if (!glass && !metal && b.cc > 0) {
          m.clearcoat = b.cc * 0.55;
          m.clearcoatRoughness = Math.max(b.ccr, 0.09);
        }
        continue;
      }
      if (glass) m.envMapIntensity = b.env * 0.55;
      else if (metal) m.envMapIntensity = b.env * (m.color.getHSL({}).l < 0.1 ? 0.35 : 0.8); // the dark smoked back mirror stays dark
      else if (b.cc > 0) {
        m.envMapIntensity = b.env * 0.6;
        m.clearcoat = b.cc * 0.55;
        m.clearcoatRoughness = Math.max(b.ccr, 0.09);
      }
    }
  });
}
const sizeScale = (v) => SIZE_SCALE[clamp(Math.round(Number(v)), 0, 3)] ?? 1;
const FOV_IDLE = 27;   // product-shot lens (~50 mm on full frame)
const FOV_PLAY = 34;
const FOV_CLOSE = 30; // look v2: frame 'close' (idle)
const IDLE_AZIMUTH = 0.5; // rad: the front turned ~30 deg to the left (3/4 view)

let rapierPromise = null;
function loadRapier() {
  if (!rapierPromise) {
    rapierPromise = import('@dimforge/rapier3d-compat').then(async (mod) => {
      const R = mod.default ?? mod;
      await R.init();
      return R;
    });
    rapierPromise.catch(() => { rapierPromise = null; });
  }
  return rapierPromise;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function pickQuality(q, interactive) {
  // photoreal WP2: 'medium' is a tier too (vendor/photo quality.js)
  if (q === 'high' || q === 'medium' || q === 'low') return q;
  // auto: phones / small GPUs and passive previews get the cheap path
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  if (!interactive) return 'low';
  if (mobile || cores <= 4) return 'low';
  // photoreal WP2: desktop → the photo pipeline's pick (fine pointer → high, coarse → low, else medium)
  return photoPickQuality(null, 'auto');
}

function abortError() {
  const e = new Error('createClawMachine aborted');
  e.name = 'AbortError';
  return e;
}

/**
 * @param {HTMLElement} container
 * @param {object} opts see EMBED.md
 * @returns {Promise<object>} the embed API
 */
export async function createClawMachine(container, opts = {}) {
  if (!container) throw new Error('createClawMachine: container is required');
  const o = {
    style: {},
    title: '',
    prizes: [],
    assetBase: '',
    quality: 'auto',
    environment: 'arcade',
    interactive: true,
    roundSeconds: 30,
    muted: false,
    onEvent: null,
    seed: null,
    signal: null,
    debug: false,
    ...opts,
  };
  const interactive = o.interactive !== false;
  const quality = pickQuality(o.quality, interactive);
  let look = normalizeLook(o.look, productLook('claw', interactive)); // look v2: { bg, frame, bgColor } (pedestal: gacha only); production default: hall, 'close' live / 'hero' preview
  let ballFinish = normalizeFinish(o.look?.finish); // look v3: 'current' (default) | 'satin' | 'pastel' | 'jelly'
  // look v3 polish: look.tone.back (host dev ?theme= only, mount time): the body colour the quilted back panel takes a little of
  const toneBack = o.look?.tone?.tonal && /^#[0-9a-f]{6}$/i.test(o.look.tone.back || '') ? o.look.tone.back : null;
  // look v4: the look tone also colours the 'glow' sweep's two blooms ({ key, rim } → { pink, blue }), like the gacha's
  const toneGlow = (t) => (t?.tonal && /^#[0-9a-f]{6}$/i.test(t.key || '') && /^#[0-9a-f]{6}$/i.test(t.rim || '') ? { pink: t.key, blue: t.rim } : null);
  let tone = o.look?.tone?.tonal ? { key: toneGlow(o.look.tone)?.pink || null, rim: toneGlow(o.look.tone)?.blue || null, back: toneBack } : null;   // look v4
  let style = { ...(o.style || {}) };
  let prizes = Array.isArray(o.prizes) ? o.prizes.slice() : [];
  let disposed = false;
  const cleanups = [];
  const emit = (name, payload) => {
    if (disposed) return;
    try { o.onEvent?.(name, payload); } catch (e) { console.error('[claw-embed] onEvent handler threw', e); }
  };
  const checkAbort = () => { if (o.signal?.aborted || disposed) throw abortError(); };

  // ---------------------------------------------------------------- canvas / renderer
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none;touch-action:none;';
  canvas.setAttribute('aria-label', 'Claw machine');
  container.appendChild(canvas);
  const size = () => ({ w: Math.max(1, container.clientWidth || 300), h: Math.max(1, container.clientHeight || 200) });
  let { w: W, h: H } = size();

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: quality === 'low', powerPreference: interactive ? 'high-performance' : 'low-power', alpha: true }); // look v2: alpha (bg 'off' / 'void'); opaque looks write alpha 1
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, interactive ? 2 : 1.25));
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV_IDLE, W / H, 0.03, 80);
  // everything that belongs to the machine lives under `root`, which style.size scales
  const root = new THREE.Group();
  root.name = 'machine-root';
  scene.add(root);

  let env = null, cabinet = null, physics = null, claw = null, game = null, audio = null, textures = null, stage = null;
  let photo = null; // photoreal WP2: scene/photoLook.js (arcade environment only)
  let raf = 0, ro = null, io = null;

  function teardown() {
    disposed = true;
    cancelAnimationFrame(raf);
    for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } }
    try { ro?.disconnect(); io?.disconnect(); } catch { /* ignore */ }
    try { audio?.dispose?.(); } catch { /* ignore */ }
    try { photo?.dispose(); } catch (e) { console.warn('[claw-embed] photo look dispose', e); } // photoreal WP2
    try { stage?.dispose?.(); } catch (e) { console.warn('[claw-embed] studio dispose', e); }
    try { env?.dispose?.(); } catch (e) { console.warn('[claw-embed] env dispose', e); }
    try { cabinet?.dispose?.(); } catch (e) { console.warn('[claw-embed] cabinet dispose', e); }
    // everything else in the scene (claw, balls' per-instance materials, tints)
    const geos = new Set(), mats = new Set(), texs = new Set();
    scene.traverse((obj) => {
      if (obj.userData?.sharedVisual) return;
      if (obj.geometry) geos.add(obj.geometry);
      const ms = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const m of ms) {
        mats.add(m);
        for (const k of Object.keys(m)) { const v = m[k]; if (v && v.isTexture) texs.add(v); }
      }
    });
    for (const t of Object.values(textures || {})) if (t?.isTexture) texs.add(t);
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    texs.forEach((t) => t.dispose());
    scene.clear();
    try { physics?.dispose?.(); } catch { /* ignore */ }
    try { renderer.dispose(); renderer.forceContextLoss(); } catch { /* ignore */ }
    canvas.remove();
  }

  try {
    // ---------------------------------------------------------------- assets + modules
    // photoreal WP2: 'arcade' (default) is the photo hall (vendor/photo). 'arcade-classic' keeps the old
    // arcadeKit hall (DEPRECATED, for side-by-sides only); 'studio' and 'room' are unchanged.
    const envName = ['studio', 'room', 'arcade-classic'].includes(o.environment) ? o.environment : 'arcade';
    const studio = envName === 'studio';
    const classicArcade = envName === 'arcade-classic';
    const photoHall = envName === 'arcade';
    const arcade = photoHall || classicArcade;
    const texturesReady = loadTextures(renderer, {
      base: o.assetBase || '',
      // the marquee is drawn from the title; the studio has no hall (carpet / bokeh)
      procedural: ['marquee'],
      only: studio || arcade ? ['marquee', 'sideArt', 'backdrop'] : null,
    });
    const RAPIER = await loadRapier();
    textures = await texturesReady;
    checkAbort();
    // studio: the shared Lootcade studio kit builds the stage (haze, wet floor, stage lights,
    // HDRI env); the environment module keeps the machine's interior lights + post
    env = createEnvironment({ renderer, scene, camera, textures, quality, mode: studio || arcade ? 'kit' : 'room' });
    if (photoHall) {
      // photoreal WP2 (PLAN WP2.1): the photo hall replaces createArcade — bokeh hall, glossy floor with a blurred
      // planar reflection, key spot with shadow, rim, hemi (no fill spot, no carpet / apron / LED pool fakes)
      stage = await createPhotoHall({
        renderer, scene, camera, quality, assetBase: o.assetBase || '', floorY: 0,
        footprint: { w: CABINET.width, d: CABINET.depth }, colors: { led: style.led },
        background: look.bg, // look v2
        view: toneGlow(o.look?.tone) ? { glowColors: toneGlow(o.look.tone) } : {}, // look v4: tone → glow blooms
      });
      checkAbort();
      renderer.toneMapping = PHOTO_POST.toneMapping;
      renderer.toneMappingExposure = PHOTO_POST.exposure;
      env.setPost({
        bloomStrength: PHOTO_POST.bloom.strength, bloomRadius: PHOTO_POST.bloom.radius, bloomThreshold: PHOTO_POST.bloom.threshold,
        vignette: PHOTO_POST.vignette, grain: PHOTO_POST.grain,
      });
      // SMAA after the OutputPass (on only while pr < 1.75 at native density); the finish pass already dithers
      addSMAA(env.composer, renderer);
      // the interior coloured fill point lights were the "orbs" on the balls (PLAN §2): off in the photo hall
      // (hidden, so they also leave the shader's light count); the card env + interior probe light the balls
      for (const l of env.lights?.fills || []) l.visible = false;
      env.setTransparent?.(stage.transparent); // look v2: alpha output for bg 'off' / 'void'
      canvas.style.background = stage.transparent && look.bgColor ? look.bgColor : '';
    }
    if (classicArcade) {
      // the shared night arcade hall (src/scene/arcadeKit.js): bokeh hall, carpet, neon, env map
      const hall = await createArcade({
        renderer, scene, camera, quality, assetBase: o.assetBase || '',
        machineFootprint: { w: CABINET.width, d: CABINET.depth }, colors: { led: style.led },
      });
      stage = { ...hall, update: (dt) => hall.update(dt), setQuality() {}, resize() {} };
      checkAbort();
      renderer.toneMapping = ARCADE_POST.toneMapping;
      renderer.toneMappingExposure = ARCADE_POST.exposure;
      env.setPost({
        bloomStrength: ARCADE_POST.bloom.strength, bloomRadius: ARCADE_POST.bloom.radius, bloomThreshold: ARCADE_POST.bloom.threshold,
        vignette: ARCADE_POST.vignette, grain: ARCADE_POST.grain,
      });
    }
    if (studio) {
      let base = o.assetBase || '';
      if (base && !base.endsWith('/')) base += '/';
      stage = await createStudio({
        renderer, scene, camera, quality,
        podium: o.podium ? { width: CABINET.width + 0.2, depth: CABINET.depth + 0.2, height: 0.16, radius: 0.04, ...(typeof o.podium === 'object' ? o.podium : {}) } : false,
        hdrUrl: base + STUDIO_HDR,
        viewAzimuthDeg: THREE.MathUtils.radToDeg(IDLE_AZIMUTH),
        signal: o.signal,
      });
      checkAbort();
      // the kit's post values, tuned down for a cabinet full of neon tubes: higher bloom threshold
      // (only tubes / bulbs glow), a bit less exposure and env so dark lacquer stays dark
      renderer.toneMapping = STUDIO_POST.toneMapping;
      renderer.toneMappingExposure = 0.75;
      scene.environmentIntensity = 0.6;
      env.setPost({
        // photoreal WP0: bloom radius 0 for consistency with the arcade hall (wide mips = veil when close)
        bloomStrength: 0.35, bloomRadius: 0, bloomThreshold: 1.6,
        vignette: STUDIO_POST.vignette, grain: STUDIO_POST.grain,
      });
    }
    cabinet = createCabinet({ scene: root, textures, renderer, lang: 'en', title: o.title || DEFAULT_TITLE, style, look: photoHall ? 'photo' : 'classic' });
    let scaleNow = sizeScale(style.size);
    root.scale.setScalar(scaleNow);
    env.setMachineScale?.(scaleNow);
    stage?.setScale?.(scaleNow);
    if (arcade) calmMachine(cabinet.group, { photo: photoHall });
    const rawAudio = createAudio();
    rawAudio.setMuted(!!o.muted);
    // SFX only: the host page has its own soundtrack
    audio = { ...rawAudio, setMusic() {}, isMuted: rawAudio.isMuted, dispose: rawAudio.dispose };

    const seed = o.seed != null ? Number(o.seed) >>> 0 : randomSeed();
    const rng = createRng(seed);
    physics = createPhysics({ RAPIER, rng, audio, scene: root });
    claw = createClaw({ scene: root, physics, rng: rng.fork('claw') });
    physics.setAvoid(() => ({ x: claw.x, z: claw.z }));

    // ---------------------------------------------------------------- ball visuals
    // look v2: a grabbed ball keeps its look. The won ball used to be swapped for a prize-rarity tinted copy
    // (+ emissive) the moment the claw closed: a visible colour change in the claw. The ball palette is the
    // creator's decoration and encodes no prize tier, so any capsule can hold any prize; the reveal shows it.
    function buildBallVisuals() {
      const visRng = createRng(seed).fork('ball-visual');
      const pal = Array.isArray(style.palette) && style.palette.length ? style.palette.slice(0, 6) : null;
      for (const b of physics.balls) {
        const old = b.mesh;
        const m = createBallVisual(b.index, b.radius, visRng, { palette: pal, finish: ballFinish }); // look v3: + finish
        m.userData.sharedVisual = true; // module-cached geometry/materials: never disposed per instance
        if (old) { m.position.copy(old.position); m.quaternion.copy(old.quaternion); m.visible = old.visible; root.remove(old); }
        root.add(m);
        b.mesh = m;
      }
    }
    buildBallVisuals();

    for (let i = 0; i < 6; i++) {
      physics.presettle(Math.ceil(PRESETTLE_STEPS / 6));
      await nextFrame();
      checkAbort();
    }
    physics.syncVisuals(1);
    claw.syncVisual(1);
    physics.enableSounds(true);

    if (photoHall) {
      // photoreal WP2 (PLAN WP2.1-2.5): card env + interior probe (explicit per material), the material recipe,
      // glass bulbs / neon sheath, neon light on the floor. After the presettle, so the probe sees the ball pile.
      let base = o.assetBase || '';
      if (base && !base.endsWith('/')) base += '/';
      photo = await createClawPhotoLook({
        renderer, scene, root, cabinet, hall: stage, quality, scale: scaleNow,
        texBase: o.photoTexBase || (base ? base + '../shared/tex/' : '/machines/shared/tex/'),
        backTint: toneBack, // look v3 polish
      });
      checkAbort();
    }

    // ---------------------------------------------------------------- game (host-decided outcomes)
    game = createGame({
      physics, claw, cabinet, ui: {}, audio, camera: null, rng, lang: 'en',
      timeLimit: Math.max(3, Math.round(Number(o.roundSeconds) || 30)),
      external: {
        onDrop: ({ auto }) => emit('drop', { auto: !!auto }),
        onTimer: (secondsLeft) => emit('timer', { secondsLeft }),
        onGrab: ({ outcome }) => {
          emit('grab', { outcome: outcome === 'win' ? 'win' : outcome === 'abort' ? 'abort' : outcome === 'miss' ? 'miss' : 'lose' });
        },
        onResult: (p) => emit('result', p),
      },
    });
    let lastPhase = null;
    let pendingReady = false; // host asked for 'ready' while the last round was still finishing
    function startRound() {
      pendingReady = false;
      if (game.phase === 'result') game.toAttract();
      game.start();
      game.setLocked(false);
    }

    // ---------------------------------------------------------------- camera
    const cam = {
      pos: new THREE.Vector3(), target: new THREE.Vector3(), // current (eased)
      t: 0, orbit: 0, fov: FOV_IDLE,
    };
    const tmpPos = new THREE.Vector3(), tmpTgt = new THREE.Vector3();
    /** Camera pose that fits a box (half extents) around `center`, looking along `dir`. */
    function fitPose(center, halfW, halfH, dir, outPos, fov = camera.fov) {
      const vfov = THREE.MathUtils.degToRad(fov);
      const t = Math.tan(vfov / 2);
      const aspect = camera.aspect || 1;
      const d = Math.max(halfH / t, halfW / (t * aspect));
      outPos.copy(dir).normalize().multiplyScalar(d).add(center);
      return outPos;
    }
    const DIR_PLAY = new THREE.Vector3(0, 0.24, 1);
    const CENTER_PLAY = new THREE.Vector3(0, 1.3, 0);
    const CENTER_FULL = new THREE.Vector3(0, (CABINET.marqueeTopY - 0.02) / 2 + 0.02, 0.08);
    // look v2: frame 'close' (glass box + prizes + the desk). r2 (taste panel: "the marquee is sliced through MIDNIGHT
    // GRAB and the stage chip covers GRAB"): aimed lower and tighter, the frame top runs just under the marquee's bulb
    // row (marquee fully out, the lit roof bar in), so the idle shot reads like a 3/4 take of the play camera
    const CENTER_CLOSE = new THREE.Vector3(0, 1.34, 0.3);
    const CLOSE_HALF = { w: 0.53, h: 0.53 };
    const tmpC = new THREE.Vector3(), tmpDir = new THREE.Vector3();
    /** Target camera pose (+ fov) for the current phase. `still`: no idle sway (snapshots). */
    function desiredPose(dt, outPos, outTgt, still = false) {
      const ph = game.phase;
      const playing = game.state().roundActive || ph !== 'attract';
      const k = scaleNow;
      if (playing) {
        cam.fov = FOV_PLAY;
        tmpC.copy(CENTER_PLAY).multiplyScalar(k);
        outTgt.copy(tmpC);
        fitPose(tmpC, 0.56 * k, 0.52 * k, DIR_PLAY, outPos, FOV_PLAY);
        outPos.z += 0.12 * k; // a little room for the desk below
      } else if (look.frame === 'close' || look.frame === 'hero') {
        // look v2: 'close' fills the stage with the glass box and prizes (marquee partly visible), near the play
        // camera with a touch of 3/4; 'hero' is the 3/4 product view with the machine ~90 % of the frame height
        const close = look.frame === 'close';
        cam.fov = close ? FOV_CLOSE : FOV_IDLE;
        if (!still) cam.orbit += dt;
        const sway = still ? 0 : interactive ? Math.sin(cam.orbit * 0.25) * (close ? 0.06 : 0.08) : Math.sin(cam.orbit * 0.16) * (close ? 0.3 : 0.45);
        const a = (close ? 0.2 : IDLE_AZIMUTH) + sway;
        tmpDir.set(Math.sin(a), close ? 0.14 : 0.06, Math.cos(a));
        tmpC.copy(close ? CENTER_CLOSE : CENTER_FULL).multiplyScalar(k);
        outTgt.copy(tmpC);
        fitPose(tmpC, (close ? CLOSE_HALF.w : 0.72) * k, (close ? CLOSE_HALF.h : 1.27) * k, tmpDir, outPos, cam.fov);
      } else {
        // product shot: eye level, the front turned ~30 deg to the left, a long lens, the whole
        // cabinet with air around it. Passive previews orbit slowly, interactive ones sway a little.
        cam.fov = FOV_IDLE;
        if (!still) cam.orbit += dt;
        const a = IDLE_AZIMUTH + (still ? 0 : interactive ? Math.sin(cam.orbit * 0.25) * 0.08 : Math.sin(cam.orbit * 0.16) * 0.45);
        tmpDir.set(Math.sin(a), 0.06, Math.cos(a));
        tmpC.copy(CENTER_FULL).multiplyScalar(k);
        outTgt.copy(tmpC);
        // idleMargin > 1 leaves more room around the machine (host stage boxes)
        const m = Number(o.idleMargin) > 0 ? Number(o.idleMargin) : 1;
        // frame only part of the size change, so a mini reads small and a jumbo big on its card
        const f = 1 + (k - 1) * 0.45;
        // the 3/4 view shows the side too: a bit wider than the front
        fitPose(tmpC, 0.86 * m * f, 1.42 * m * f, tmpDir, outPos, FOV_IDLE);

      }
    }
    desiredPose(0, cam.pos, cam.target);
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
    camera.position.copy(cam.pos);
    camera.lookAt(cam.target);

    function resize() {
      if (disposed) return;
      ({ w: W, h: H } = size());
      env.resize(W, H);
      if (stage) { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); stage.resize(v.x, v.y); }
      if (!interactive) renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
    }
    resize();
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => resize());
      ro.observe(container);
    }
    let visible = true;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver((entries) => { visible = entries.some((e) => e.isIntersecting); });
      io.observe(container);
    }

    // ---------------------------------------------------------------- input
    const steerIn = { x: 0, z: 0 };
    const keys = new Set();
    const KEYMAP = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd' };
    const ignoreTarget = (t) => {
      const tag = t?.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!t?.isContentEditable;
    };
    const canSteer = () => interactive && PLAY_PHASES.has(game.phase) && !game.locked;
    // look v2: Space is the DROP button while steering, and does nothing visible anywhere else. It used to fall
    // through outside the steering phase (idle, the drop / pull in flight, after a round), so the browser scrolled
    // the page under the machine - and a held Space (key repeat after the drop) kept scrolling it. Now: while the
    // stage is in view, Space on the page itself is swallowed; a focused control (a button the player tabbed to)
    // keeps its own Space outside the steering phase; the Space that dropped is swallowed until it is released,
    // so its keyup can never click a focused button as well.
    let spaceDropped = false;
    const isControl = (t) => !!t?.closest?.('button, a[href], summary, [role="button"], [role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="slider"], [tabindex]:not([tabindex="-1"])');
    const stageInView = () => {
      const r = container.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      return r.height > 0 && Math.min(r.bottom, vh) - Math.max(r.top, 0) > r.height * 0.5;
    };
    function onKeyDown(e) {
      if (disposed || ignoreTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === 'Space') {
        if (canSteer()) {
          e.preventDefault();
          if (!e.repeat) { spaceDropped = true; api.drop(); }
        } else if (spaceDropped || (!isControl(e.target) && stageInView())) e.preventDefault();
        return;
      }
      if (!canSteer()) return;
      if (KEYMAP[e.code]) { keys.add(KEYMAP[e.code]); e.preventDefault(); audio.unlock(); }
    }
    function onKeyUp(e) {
      if (KEYMAP[e.code]) keys.delete(KEYMAP[e.code]);
      if (e.code === 'Space' && spaceDropped) { spaceDropped = false; e.preventDefault(); }
    }
    function onBlur() { keys.clear(); spaceDropped = false; }
    const unlockAudio = () => audio.unlock();
    if (interactive) {
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      container.addEventListener('pointerdown', unlockAudio);
      cleanups.push(() => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
        container.removeEventListener('pointerdown', unlockAudio);
      });
    }

    // ---------------------------------------------------------------- loop
    let acc = 0, last = performance.now(), t = 0, renderAcc = 0;
    const minFrame = interactive ? 0 : 1 / 30;
    let snapshotting = false;
    function frame(now) {
      if (disposed) return;
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (!visible || snapshotting) return;
      t += dt;
      // joystick: host steer + keys
      let jx = steerIn.x + (keys.has('r') ? 1 : 0) - (keys.has('l') ? 1 : 0);
      let jz = steerIn.z + (keys.has('d') ? 1 : 0) - (keys.has('u') ? 1 : 0);
      if (!canSteer()) { jx = 0; jz = 0; }
      const jl = Math.hypot(jx, jz);
      if (jl > 1) { jx /= jl; jz /= jl; }
      game.setJoystick(jx, jz);
      cabinet.setJoystick?.(jx, jz);

      acc += dt;
      let n = 0;
      while (acc >= PHYS.dt && n < PHYS.maxSubSteps) {
        game.fixedUpdate(PHYS.dt);
        claw.step(PHYS.dt);
        physics.step(PHYS.dt);
        claw.postStep();
        acc -= PHYS.dt;
        n++;
      }
      if (n >= PHYS.maxSubSteps) acc = Math.min(acc, PHYS.dt);
      if (pendingReady && (game.phase === 'attract' || game.phase === 'result')) startRound();
      const ph = game.phase;
      if (ph !== lastPhase) {
        lastPhase = ph;
        emit('phase', { phase: ph });
        // photoreal WP2: the ball pile moved (a drop settled / a new round): refresh the interior probe (≤ 1 per 2 s)
        if (photo && (ph === 'result' || ph === 'ready' || ph === 'attract')) photo.requestProbe(400);
      }

      renderAcc += dt;
      if (renderAcc < minFrame) return;
      const rdt = renderAcc;
      renderAcc = 0;
      physics.syncVisuals(acc / PHYS.dt);
      claw.syncVisual(acc / PHYS.dt);
      game.frameUpdate(rdt, t);
      cabinet.update?.(rdt, t);
      env.update?.(rdt, t);
      stage?.update(rdt);
      photo?.update(rdt); // photoreal WP2: neon floor light follows the chase; throttled probe re-capture
      desiredPose(rdt, tmpPos, tmpTgt);
      const k = 1 - Math.exp(-rdt * 2.2);
      cam.pos.lerp(tmpPos, k);
      cam.target.lerp(tmpTgt, k);
      if (Math.abs(camera.fov - cam.fov) > 0.01) { camera.fov += (cam.fov - camera.fov) * k; camera.updateProjectionMatrix(); }
      camera.position.copy(cam.pos);
      camera.lookAt(cam.target);
      env.render();
    }

    try { await renderer.compileAsync?.(scene, camera); } catch { /* optional */ }
    checkAbort();
    raf = requestAnimationFrame((now) => { last = now; frame(now); });

    // ---------------------------------------------------------------- API
    const api = {
      setStyle(next = {}) {
        const paletteChanged = 'palette' in next && JSON.stringify(next.palette || []) !== JSON.stringify(style.palette || []);
        style = { ...style, ...next };
        cabinet.setStyle?.(style);
        if (arcade) { calmMachine(cabinet.group, { photo: photoHall }); if ('led' in next) stage?.setLed?.(style.led); }
        const ns = sizeScale(style.size);
        if (ns !== scaleNow) { scaleNow = ns; root.scale.setScalar(ns); env.setMachineScale?.(ns); stage?.setScale?.(ns); photo?.setScale(ns); }
        if (paletteChanged) buildBallVisuals();
        if (photo) {
          // photoreal WP2: re-apply the recipe (setStyle resets trim roughness etc.), own the new ball materials,
          // and re-capture the interior probe (LED strips / body colour show in it). The card env sees only the
          // hall (machine hidden), so a colour change does not need a new one.
          photo.restyle();
          if (paletteChanged) photo.adoptBalls();
          if ('led' in next || 'body' in next || 'accent' in next || paletteChanged) photo.requestProbe();
        }
      },
      setTitle(title) { cabinet.setTitle?.(String(title || '').trim() || DEFAULT_TITLE); },
      // look v2: kept for the contract (labels / rarity); the scene no longer tints the won ball with them
      setPrizes(list) { prizes = Array.isArray(list) ? list.slice() : []; },
      /** 'idle' | 'ready' | 'busy' | 'playing' */
      setPhase(p) {
        const ph = game.phase;
        if (p === 'idle') {
          pendingReady = false;
          if (PLAY_PHASES.has(ph) || ph === 'result') game.toAttract();
          // mid-animation: it finishes the round and returns to attract by itself
        } else if (p === 'ready') {
          if (ph === 'attract' || ph === 'result') startRound();
          else if (PLAY_PHASES.has(ph)) game.setLocked(false);
          else pendingReady = true; // the claw is still delivering / going home: start right after
        } else if (p === 'busy') {
          if (PLAY_PHASES.has(ph)) game.setLocked(true);
        }
        // 'playing': informational - the scene is already animating the round
      },
      steer(x, z) {
        steerIn.x = clamp(Number(x) || 0, -1, 1);
        steerIn.z = clamp(Number(z) || 0, -1, 1);
      },
      drop() {
        audio.unlock();
        if (!canSteer()) return false;
        return game.drop();
      },
      resolve(res) {
        return game.resolve({ prizeIndex: res?.prizeIndex ?? null });
      },
      abort() { return game.abort(); },
      reset() {
        game.toAttract();
        if (claw.heldBall) claw.detachBall(0);
        physics.resetBalls();
      },
      setMuted(b) { audio.setMuted(!!b); },
      resize,
      /** A still frame (PNG blob) at the given size, e.g. for machine-card thumbnails. */
      /**
       * A still frame as a Blob. quality: 'ultra' renders at 2x (supersampled) with the high
       * pipeline and max shadow resolution, then downsamples; zoomOut > 1 leaves air around it.
       * (`quality` used to be the encoder quality for jpeg/webp; pass a number for that.)
       */
      async snapshot({ width = 640, height = 480, type = 'image/png', quality: q, zoomOut = 1, encoderQuality } = {}) {
        const ultra = q === 'ultra';
        const encQ = typeof q === 'number' ? q : encoderQuality;
        const pr = renderer.getPixelRatio();
        const fov0 = camera.fov;
        snapshotting = true;
        let restoreQ = null;
        try {
          if (ultra && quality !== 'high') { env.setQuality?.('high'); restoreQ = quality; }
          if (ultra) { env.setShadowBoost?.(true); stage?.setQuality('ultra'); }
          renderer.setPixelRatio(ultra ? 2 : 1);
          env.resize(width, height);
          if (stage) { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); stage.resize(v.x, v.y); }
          camera.aspect = width / height;
          desiredPose(0, tmpPos, tmpTgt, true);
          camera.fov = cam.fov;
          camera.updateProjectionMatrix();
          if (zoomOut > 1) tmpPos.sub(tmpTgt).multiplyScalar(zoomOut).add(tmpTgt); // air around it for card stills
          camera.position.copy(tmpPos);
          camera.lookAt(tmpTgt);
          stage?.update(0);
          physics.syncVisuals(1);
          claw.syncVisual(1);
          // a couple of frames so shadow maps / post targets are warm at the new size
          for (let i = 0; i < (ultra ? 3 : 1); i++) env.render();
          if (!ultra) return await new Promise((res) => canvas.toBlob(res, type, encQ));
          // downsample 2x -> 1x through a 2D canvas (high-quality smoothing)
          const out = document.createElement('canvas');
          out.width = width; out.height = height;
          const g = out.getContext('2d');
          g.imageSmoothingEnabled = true;
          g.imageSmoothingQuality = 'high';
          g.drawImage(canvas, 0, 0, width, height);
          return await new Promise((res) => out.toBlob(res, type, encQ));
        } finally {
          if (ultra) { env.setShadowBoost?.(false); stage?.setQuality(quality); }
          if (restoreQ) env.setQuality?.(restoreQ);
          renderer.setPixelRatio(pr);
          snapshotting = false;
          camera.fov = fov0;
          resize();
          camera.position.copy(cam.pos);
          camera.lookAt(cam.target);
        }
      },
      /** Current scene state (phase names: attract, ready, moving, dropping, grabbing, lifting, returning, releasing, result). */
      state() {
        const s = game.state();
        return { phase: s.phase, locked: game.locked, roundActive: s.roundActive, outcome: s.outcome, timer: s.timer, held: s.held };
      },
      get canvas() { return canvas; },
      /** look v2: switch { bg, frame, bgColor } at runtime (partial, see ../photo/look.js; the claw has no pedestal).
       *  A background change re-captures the card reflection env; the camera eases to a new frame. */
      setLook(next = {}) {
        const prev = look;
        look = normalizeLook(next, look);
        if (photoHall && look.bg !== prev.bg) {
          const r = stage.setBackground(look.bg);
          env.setTransparent?.(r.transparent);
          photo?.recaptureCard();
        }
        // look v3: a ball finish change rebuilds the ball visuals (same seed → same colours), the photo look owns them
        // look v4: a new look tone recolours the glow blooms and the back panel, then the card reflection env
        if ('tone' in next && photoHall) {
          const t = next.tone?.tonal ? next.tone : null;
          const nt = { key: toneGlow(t)?.pink || null, rim: toneGlow(t)?.blue || null, back: t && /^#[0-9a-f]{6}$/i.test(t.back || '') ? t.back : null };
          if (nt.key !== (tone?.key ?? null) || nt.rim !== (tone?.rim ?? null) || nt.back !== (tone?.back ?? null)) {
            tone = nt;
            stage.setGlowColors?.(toneGlow(t));
            photo?.setBackTint?.(nt.back);
            photo?.recaptureCard();
          }
        }
        const nf = 'finish' in next ? normalizeFinish(next.finish) : ballFinish;
        if (nf !== ballFinish) { ballFinish = nf; buildBallVisuals(); if (photo) { photo.adoptBalls(); photo.requestProbe(); } }
        canvas.style.background = photoHall && stage.transparent && look.bgColor ? look.bgColor : '';
        return { ...look, finish: ballFinish }; // look v3: + finish
      },
      get look() { return { ...look, finish: ballFinish }; }, // look v3: + finish
      /** photoreal WP2: resolves once the look is final (env captures + material maps are done before the
       *  factory resolves, so this is already settled; kept for hosts that wait before snapshot()).
       *  photoreal WP4: also runs a probe re-capture that setStyle queued (LED / body / palette change) right
       *  away; an off-screen host's loop is paused, so it would otherwise never run before snapshot(). */
      whenLookReady() { photo?.flushProbe?.(); return Promise.resolve(); },
      dispose() {
        if (disposed) return;
        teardown();
        if (window.__clawEmbed === api) delete window.__clawEmbed;
      },
    };
    // look v2: `window.__lcClawDebug = true` (set before mount, e.g. by a Playwright init script) exposes the
    // debug handle on pages whose host does not pass `debug` (the live machine page) for frame-exact checks
    if (o.debug || window.__lcClawDebug) {
      api.debug = { THREE, scene, camera, renderer, env, cabinet, physics, claw, game, audio, stage, photo }; // photoreal WP2: + stage, photo
      window.__clawEmbed = api;
    }
    emit('loaded', { quality });
    return api;
  } catch (err) {
    teardown();
    throw err;
  }
}
