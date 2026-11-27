// ─────────────────────────────────────────────────────────────────────────────
// Embeddable gacha machine (for host apps such as Lootcade).
//
//   import { createGachaMachine } from './embed.js';
//   const m = await createGachaMachine(containerEl, { environment: 'studio', interactive: true, onEvent });
//   m.setPhase('ready');                       // player may turn the crank
//   // onEvent('turnStart') → host fires the on-chain pull → m.resolve({ prizeIndex })
//   // onEvent('result', { prizeIndex })      → host shows its own prize card
//   m.dispose();
//
// The scene NEVER rolls its own prize: it animates the outcome the host passes to resolve()/playMany().
// Only imports three, three/addons and @dimforge/rapier3d-compat (no bundler-specific features), adds a
// single <canvas> inside the container and nothing else to the DOM, no globals unless opts.debug.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { createStage } from './render/stage.js';
import { createMachine } from './machine/machine.js';
import { createPhysics, PHYS_TUNE, PHYS_TUNE_GV2 } from './physics/physics.js';   // look v3: + PHYS_TUNE_GV2
import { createCapsuleView } from './game/capsuleView.js';
import { disposeCapsuleCache, warmCapsuleMaterials, setCapsuleLook } from './capsule/capsuleMesh.js';
import { loadPrizes, disposeFigureCache } from './prize/prizes.js';
import { createSfx } from './audio/sfx.js';
import { createBus } from './shared/events.js';
import { CAPSULE, CRANK, WHEEL, PHYSICS, deg, setCapsuleVariant } from './config.js';   // look v3: + setCapsuleVariant
import { installStyler, normalizeStyle, DEFAULT_STYLE } from './embed/style.js';
import { createRevealFx, RARITY_IDS } from './embed/revealFx.js';
import { installPhotoLook, photoMaps } from './render/photoProfile.js';   // photoreal WP3: arcade photo look
import { normalizeLook, productLook } from '../photo/look.js';             // look v2: bg / pedestal / frame switches
import { normalizeFinish } from '../photo/finish.js';                      // look v3: capsule finish switch (look.finish)
import { gachaFrameBox, gachaFrameView } from './render/lookFrame.js';    // look v2
import { installComposition } from './render/composition.js';            // look v3: composition variant gv 2

export const EMBED_VERSION = '1.2.0';

// ── tunables ────────────────────────────────────────────────────────────────
const E = {
  turnSeconds: 1.3,           // turn() / auto-finish speed
  fastTurnSeconds: 0.55,      // playMany
  startDeg: 6,                // crank travel that counts as "turn started" (→ turnStart)
  followRate: 26,
  maxCrankDegPerSec: 720,
  autoFinishDegPerSec: 300,   // after the player lets go mid-turn, the crank finishes by itself
  assistAfter: 1.6,           // s after a turn with no capsule dropping → hidden chute assist
  landTimeout: 4.0,           // s after a drop without landing → assist again
  doorOpen: 0.32, doorClose: 0.45,
  takeDelay: 0.12,
  idleSwayDeg: 7, idleSwayPeriod: 11,      // interactive attract sway
  orbitDeg: 24, orbitPeriod: 16,           // non-interactive slow orbit
  idleTouchPause: 4,          // s without input before the attract sway resumes
  modelsMaxConcurrent: 1,
};
// product-shot framing: ~50 mm-ish lens, near eye level, front turned ~20° (3/4 view)
const STUDIO_CAM = { fov: 27, azimuthDeg: 20, position: [Math.sin(20 * Math.PI / 180) * 1.95, 0.27, Math.cos(20 * Math.PI / 180) * 1.95], target: [0, 0.2, 0], minPolarDeg: 62, maxPolarDeg: 92, azimuthRangeDeg: 32 };
// photoreal fix round 1 (judges: "wide FOV from a high off-axis angle skews the pedestal into a trapezoid, toy-model
// look"; product photographers shoot these on an 85–135 mm lens at globe / coin-mech height): the arcade uses a long
// lens (fov 20°, the fit pulls the camera back to keep the framing) about 4° above level, aimed at the coin mech.
const ARCADE_CAM = { ...STUDIO_CAM, fov: 20, position: [Math.sin(20 * Math.PI / 180) * 1.95, 0.20 + 1.95 * Math.tan(4 * Math.PI / 180), Math.cos(20 * Math.PI / 180) * 1.95], target: [0, 0.2, 0] };
const ROOM_CAM = { fov: 30, position: [0.3, 0.55, 1.45], target: [0, 0.3, 0], minPolarDeg: 50, maxPolarDeg: 90, azimuthRangeDeg: 40 };

let liveInstances = 0;           // shared caches (capsule materials, prize figures) are freed with the last instance

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const isCoarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
// look v3 polish: the host's look.tone ({ tonal, key, rim } hex colours) or null
const TONE_HEX = /^#[0-9a-f]{6}$/i;
const normalizeTone = (t) => (t && typeof t === 'object' && t.tonal ? { tonal: true, key: TONE_HEX.test(t.key) ? t.key : null, rim: TONE_HEX.test(t.rim) ? t.rim : null } : null);

/**
 * @param {HTMLElement} container
 * @param {object} [opts]  see EMBED.md
 * @returns {Promise<object>} embed API
 */
export async function createGachaMachine(container, opts = {}) {
  if (!container) throw new Error('createGachaMachine: container element required');
  const {
    title = '', prizes: prizeList = [], assetBase = '/', quality: qOpt = 'auto', environment: envOpt = 'arcade',
    interactive = true, muted = false, onEvent = null, debug = false, models = true, seed, signal,
  } = opts;
  // framing: shift the subject inside the frame, fractions of the canvas size (+x → right, +y → up)
  const framing = { x: +opts.framing?.x || 0, y: +opts.framing?.y || 0 };
  // photoreal WP4: passive-preview orbit amplitude (deg) and period (s); defaults unchanged (E.orbitDeg / E.orbitPeriod)
  const orbitDeg = Number.isFinite(+opts.orbit?.deg) ? +opts.orbit.deg : E.orbitDeg;
  const orbitPeriod = +opts.orbit?.period > 0 ? +opts.orbit.period : E.orbitPeriod;
  // look v2: { bg, pedestal, frame, bgColor } (../photo/look.js); production default (productLook): glow sweep, no
  // pedestal, the globe close-up on a live page ('close'), the whole machine ('hero') on previews and stills
  let look = normalizeLook(opts.look, productLook('gacha', interactive));
  // look v3: composition variant (look.gv, dev URL ?gv=2; render/composition.js), mount time only. Every mount sets the
  // capsule size / count (gv 1 = production), so the shared CAPSULE never keeps a previous page's variant
  const gv = +opts.look?.gv === 2 ? 2 : 1;
  setCapsuleVariant(gv);
  let capFinish = normalizeFinish(opts.look?.finish);   // look v3: capsule finish 'current' (default) | 'satin' | 'pastel' | 'jelly'
  // look v3 polish: look.tone (host dev ?theme= / ?mono= only, mount time): { tonal, key, rim } — the palette is a shade
  // ladder (kept as is, capsule/capsuleMesh.js tonalColor) and the hall's coloured lights take its hue
  let tone = normalizeTone(opts.look?.tone);   // look v4: let (setLook({ tone }) recolours the lights at runtime)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  setCapsuleLook('candy');            // saturated capsule plastic for the studio look (shared material cache)
  const environment = ['arcade', 'studio', 'room'].includes(envOpt) ? envOpt : 'arcade';
  const base = assetBase.endsWith('/') ? assetBase : assetBase + '/';
  const bus = createBus();
  const emit = (name, payload) => { try { onEvent?.(name, payload); } catch (e) { console.error('[gacha] onEvent handler threw', e); } };
  let disposed = false;
  const cancelled = () => disposed || !!signal?.aborted;

  // ── canvas (the only DOM we add) ──
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none;';
  canvas.setAttribute('aria-label', 'Gacha machine');
  container.appendChild(canvas);

  const quality = qOpt === 'auto' ? (interactive ? (isCoarse() ? 'medium' : 'high') : 'medium') : (['high', 'medium', 'low'].includes(qOpt) ? qOpt : 'high');
  let style = normalizeStyle(opts.style || {}, DEFAULT_STYLE);

  liveInstances++;
  let stage, machine, phys, capsules, styler, fx, sfx = null, photo = null;
  let comp = null;   // look v3: gv 2 composition
  let lookDirty = false;   // photoreal WP4: an env re-capture is queued (see whenLookReady)
  // photoreal WP3: imperfection maps of the shared photo pipeline (host path; default: <assetBase>/../shared/tex/),
  // fetched in parallel with the stage
  const photoTexBase = opts.photoTexBase || base + '../shared/tex/';
  if (environment === 'arcade') photoMaps(photoTexBase);
  try {
    stage = await createStage(canvas, {
      quality, environment, usePCSS: false, baseUrl: base, led: style.led,
      hdri: environment === 'room' ? 'witsand_woolshop_1k.hdr' : undefined,
      adaptiveResolution: true, viewAzimuthDeg: environment === 'room' ? undefined : STUDIO_CAM.azimuthDeg,
      look: tone ? { ...look, tone } : look,   // look v2; look v3 polish: + tone (hall rims / glow blooms)
    });
    if (cancelled()) throw new DOMException('Aborted', 'AbortError');
    const { scene, camera, controls } = stage;

    // camera framing
    const C = environment === 'room' ? ROOM_CAM : environment === 'arcade' ? ARCADE_CAM : STUDIO_CAM;   // photoreal fix round 1: + ARCADE_CAM
    camera.fov = C.fov; camera.updateProjectionMatrix();
    camera.position.fromArray(C.position); controls.target.fromArray(C.target);
    controls.enableZoom = false; controls.enablePan = false;
    controls.minPolarAngle = deg(C.minPolarDeg); controls.maxPolarAngle = deg(C.maxPolarDeg);
    const az0 = deg(C.azimuthDeg || 0);
    controls.minAzimuthAngle = az0 - deg(C.azimuthRangeDeg); controls.maxAzimuthAngle = az0 + deg(C.azimuthRangeDeg);
    controls.minDistance = 0.5; controls.maxDistance = 4;
    controls.update();
    if (!interactive) { controls.enabled = false; controls.disconnect?.(); canvas.style.touchAction = 'auto'; }

    // machine + capsules live in a rig group (uniformly scaled for style.size)
    const rig = new THREE.Group(); rig.name = 'gachaRig';
    scene.add(rig);
    machine = createMachine({ envTexture: stage.envTexture, quality, fins: PHYS_TUNE.finsEnabled, paintBase: [242, 242, 242], bodyStyle: opts.bodyStyle === 'box' ? 'box' : 'classic' });
    rig.add(machine.group);

    phys = await createPhysics({ seed: seed ?? ((Math.random() * 2 ** 32) >>> 0), bus, tune: gv === 2 ? PHYS_TUNE_GV2 : null });   // look v3: + tune
    if (cancelled()) throw new DOMException('Aborted', 'AbortError');
    phys.addCapsules(CAPSULE.count);
    phys.settle();
    warmCapsuleMaterials();
    // photoreal fix round 2: the pile is ~2× the capsules at 0.8× the size (config.js CAPSULE) → 'low' tessellation
    // on every tier (same silhouette at the smaller size; the reveal still upgrades its capsule to 'high')
    capsules = createCapsuleView({ scene, phys, detail: 'low', parent: rig, lookFinish: capFinish, tonal: !!tone });   // look v3: + lookFinish; polish: + tonal
    capsules.attachFloorAO([machine.materials.zinc]);   // photoreal r3: contact occlusion under the pile
    // photoreal fix round 2: the capsule tops are the only transmissive parts; their (rough, thin-shell) transmission
    // buffer at half resolution is visually identical and saves ≈ 2 ms at DSF 2 with the larger pile
    stage.renderer.transmissionResolutionScale = 0.5;

    styler = installStyler({ machine, rig, stage, capsules, tonal: !!tone });   // look v3 polish: + tonal
    styler.apply(style);
    styler.setTitle(title);
    capsules.sync();
    // photoreal WP3: card reflection env + material profile (render/photoProfile.js), arcade only
    if (stage.envSource === 'arcade') {
      photo = await installPhotoLook({ stage, machine, rig, quality, texBase: photoTexBase, tone });   // look v3 polish: + tone
      if (cancelled()) throw new DOMException('Aborted', 'AbortError');
      photo.restyle(style);
    }
    if (gv === 2) comp = installComposition({ stage, machine, capsules, rig, style });   // look v3
  } catch (e) {
    liveInstances--;
    try { photo?.dispose(); capsules?.dispose(); machine?.dispose(); phys?.dispose(); stage?.dispose(); } catch { /* best effort */ }
    canvas.remove();
    throw e;
  }
  const { scene, camera, controls, renderer } = stage;
  const rig = machine.group.parent;

  // ── prizes (host list) + optional 3D figures matched by image file name ──
  let prizes = [];
  const modelTemplates = new Map();   // catalog id → Object3D template (normalised, height 1)
  const modelInUse = new Set();
  let catalogP = null;
  const baseName = (url) => { if (!url) return ''; const f = String(url).split(/[?#]/)[0].split('/').pop() || ''; return f.replace(/\.[a-z0-9]+$/i, '').replace(/-thumb$/i, ''); };
  function setPrizes(list) {
    prizes = (Array.isArray(list) ? list : []).map((p, i) => ({
      index: Number.isInteger(p?.index) ? p.index : i,
      label: String(p?.label ?? `Prize ${i + 1}`),
      rarity: clamp(p?.rarity | 0, 0, 3),
      image: p?.image || null,
      color: p?.color || null,
    }));
    for (const p of prizes) if (p.image) fx.loadImage(p.image);
    if (models && interactive) prefetchModels();
  }
  function prefetchModels() {
    if (!catalogP) catalogP = loadPrizes(ASSET_MANIFEST(base), { thumbnails: false, base }).catch(() => null);
    const wanted = prizes.map((p) => baseName(p.image)).filter(Boolean);
    catalogP.then(async (cat) => {
      if (!cat || disposed) return;
      for (const id of wanted) {
        if (disposed || modelTemplates.has(id)) continue;
        const item = cat.list.find((c) => c.id === id && c.model);
        if (!item) continue;
        try { const o = await cat.getModel(item); if (!disposed) modelTemplates.set(id, o); } catch { /* card fallback */ }
      }
    });
  }
  function modelFor(prize) {
    const id = baseName(prize.image);
    const t = modelTemplates.get(id);
    if (!t || modelInUse.has(id)) return null;
    modelInUse.add(id);
    const o = t.clone();
    o.userData.release = () => modelInUse.delete(id);
    return o;
  }
  const prizeForIndex = (i) => {
    if (i === null || i === undefined) return null;
    return prizes.find((p) => p.index === i) || prizes[i] || { index: i, label: `#${i}`, rarity: 0, image: null, color: null };
  };

  fx = createRevealFx({ scene, camera, stage, bus, getModel: models ? modelFor : null });
  setPrizes(prizeList);

  // ── sound (lazy AudioContext, unlocked by a gesture inside the container or a host call) ──
  let isMuted = !!muted;
  sfx = createSfx({ bus, autoUnlock: false, storageKey: 'gacha-embed:sfx' });
  sfx.setEnabled(!isMuted);
  const unlockAudio = () => { if (!isMuted) sfx.unlock(); };

  // ── state ────────────────────────────────────────────────────────────────
  let hostPhase = 'idle';
  let pull = null;            // current single pull
  let multi = null;           // current playMany run
  let lastInputT = -1e9, clock = 0;
  const TURN = 2 * Math.PI, DETENT = deg(CRANK.detentDeg), WIGGLE = deg(CRANK.lockedWiggleDeg);
  const crank = { base: 0, angle: 0, target: 0, wiggle: 0, wiggleVel: 0, raw: 0, detents: 0, script: null, auto: false, started: false, lockedSignalled: false };
  let doorT = 0, doorAnim = null, doorHolds = 0;

  const effectivePhase = () => (pull || multi ? 'playing' : hostPhase);
  let reportedPhase = 'idle';
  function reportPhase() { const p = effectivePhase(); if (p !== reportedPhase) { reportedPhase = p; emit('phase', { phase: p }); } }

  // ── door ──
  function animateDoor(to, seconds) { if ((doorAnim ? doorAnim.to : doorT) === to) return; doorAnim = { from: doorT, to, t: 0, dur: seconds }; bus.emit(to > 0 ? 'door:open' : 'door:close'); }
  function updateDoor(dt) {
    if (!doorAnim) return;
    doorAnim.t += dt;
    const k = Math.min(1, doorAnim.t / doorAnim.dur);
    const e = doorAnim.to > doorAnim.from ? 1 - Math.pow(1 - k, 3) : k * k * (1 + 0.2 * Math.sin(k * 9) * (1 - k));
    doorT = doorAnim.from + (doorAnim.to - doorAnim.from) * clamp(e, 0, 1.05);
    if (k >= 1) { doorT = doorAnim.to; doorAnim = null; }
  }
  const holdDoor = () => { doorHolds++; animateDoor(1, E.doorOpen); };
  const releaseDoor = () => { doorHolds = Math.max(0, doorHolds - 1); if (!doorHolds) animateDoor(0, E.doorClose); };

  // ── crank ──
  const unlockedForTurn = () => interactive && !multi && ((pull && !pull.turnDone) || (!pull && hostPhase === 'ready'));
  function spring(obj, key, velKey, target, omega, zeta, dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / n;
    for (let i = 0; i < n; i++) { obj[velKey] += (omega * omega * (target - obj[key]) - 2 * zeta * omega * obj[velKey]) * h; obj[key] += obj[velKey] * h; }
  }
  function crankInput(d) {
    lastInputT = clock;
    if (unlockedForTurn()) { if (d > 0) crank.target = Math.min(TURN, crank.target + d); }
    else crank.raw = clamp(crank.raw + d, -3 * WIGGLE, 3 * WIGGLE);
  }
  /** Scripted turn to completion (turn(), playMany, auto-finish). */
  function scriptTurn(seconds) {
    return new Promise((resolve) => { crank.script = { t: 0, dur: seconds, from: crank.target, delta: TURN - crank.target, resolve }; });
  }
  function updateCrank(dt, dragging) {
    const canTurn = (pull && !pull.turnDone) || (multi && multi.turning) || (!pull && !multi && hostPhase === 'ready' && interactive);
    if (canTurn) {
      if (crank.script) {
        const s = crank.script; s.t += dt;
        const k = Math.min(1, s.t / s.dur), e = (1 - Math.cos(Math.PI * k)) / 2;
        crank.target = Math.max(crank.target, s.from + s.delta * e);
      } else if (crank.auto) {
        crank.target = Math.min(TURN, crank.target + deg(E.autoFinishDegPerSec) * dt);
      }
      const err = crank.target - crank.angle;
      if (err > 0) crank.angle += Math.min(err, err * (1 - Math.exp(-E.followRate * dt)) + 0.5 * dt, deg(E.maxCrankDegPerSec) * dt);
      const n = Math.floor((crank.angle + 1e-7) / DETENT);
      while (crank.detents < n && crank.detents < Math.round(TURN / DETENT) - 1) { crank.detents++; bus.emit('crank:detent', {}); }
      if (!pull && !multi && crank.angle > deg(E.startDeg)) beginSinglePull();
      if (crank.angle >= TURN - 1e-3) completeTurn();
      crank.raw = 0; crank.lockedSignalled = false;
      spring(crank, 'wiggle', 'wiggleVel', 0, 24, 0.7, dt);
    } else {
      const pressing = dragging || !!crank.lockedScript;
      let raw = pressing ? crank.raw : 0;
      if (crank.lockedScript) {
        const s = crank.lockedScript; s.t += dt;
        const k = Math.min(1, s.t / 0.45);
        raw = WIGGLE * 1.6 * Math.sin(Math.PI * Math.min(1, k * 1.25));
        if (k >= 1) crank.lockedScript = null;
      }
      if (!pressing) { crank.raw = 0; crank.lockedSignalled = false; }
      const target = WIGGLE * Math.tanh(raw / WIGGLE);
      if (pressing) spring(crank, 'wiggle', 'wiggleVel', target, 44, 0.9, dt);
      else spring(crank, 'wiggle', 'wiggleVel', 0, 24, 0.3, dt);
      if (pressing && Math.abs(raw) > WIGGLE * 0.8 && !crank.lockedSignalled) {
        crank.lockedSignalled = true; bus.emit('crank:locked'); emit('crankLocked', { phase: effectivePhase() });
      }
    }
  }
  function completeTurn() {
    crank.base += TURN; crank.angle = 0; crank.target = 0; crank.detents = 0; crank.auto = false;
    const s = crank.script; crank.script = null;
    bus.emit('crank:turnComplete');
    if (pull && !pull.turnDone) { pull.turnDone = true; if (pull.stage === 'turning') { pull.stage = 'dispensing'; pull.t = 0; } emit('turnComplete', {}); }
    if (multi && multi.turning) { multi.turning = false; multi.cur.turnDone = true; if (multi.cur.stage === 'turning') { multi.cur.stage = 'dispensing'; multi.cur.t = 0; } }
    s?.resolve(true);
  }

  // ── single pull ──
  function newPullRecord(extra) { return { stage: 'turning', t: 0, result: undefined, capsuleId: null, dropped: false, assists: 0, fx: null, skipped: false, ...extra }; }
  function beginSinglePull() {
    pull = newPullRecord({});
    unlockAudio();
    emit('turnStart', {});
    reportPhase();
  }
  function endSinglePull(emitResult) {
    const p = pull; if (!p) return;
    pull = null;
    if (emitResult && p.result !== undefined) emit('result', { prizeIndex: p.result === null ? null : p.result.prizeIndex });
    reportPhase();
    maybeRefill();
  }

  // landing / dropping (physics events on our own bus)
  bus.on('capsule:dropped', () => {
    const rec = waitingRecord();
    if (rec && rec.capsuleId === null) rec.dropped = true;
  });
  // A landing capsule goes to the record waiting for one; anything else (the capsule of a skipped/aborted
  // pull, an assist that turned out unnecessary) is a stray and is removed unseen behind the closed door.
  bus.on('capsule:landed', ({ id }) => {
    const rec = waitingRecord();
    if (rec && rec.capsuleId === null) { rec.capsuleId = id; rec.stage = 'landed'; rec.t = 0; }
    else vanish(id);        // stray (e.g. an assist that was not needed) — quietly removed behind the door
  });
  function waitingRecord() {
    // the capsule usually drops mid-turn (a pocket passes the exit at crank 180°), so a record that is
    // still turning is already waiting for its capsule
    const waiting = (r) => r && r.capsuleId === null && (r.stage === 'turning' || r.stage === 'dispensing');
    if (waiting(pull)) return pull;
    if (multi) { const r = multi.items.find(waiting); if (r) return r; }
    return null;
  }
  function vanish(id) { const v = capsules.get(id); phys.removeCapsule(id); if (v) v.dispose(); }

  function updateRecord(rec, dt, { fast = false, slot = 0, onTaken } = {}) {
    rec.t += dt;
    if (rec.stage === 'dispensing') {
      const limit = rec.dropped ? E.landTimeout : E.assistAfter;
      if (rec.t > limit && rec.assists < 2) { rec.assists++; rec.t = 0; rec.dropped = true; phys.spawnInChute(); }
    } else if (rec.stage === 'landed') {
      if (!rec.doorHeld) { rec.doorHeld = true; holdDoor(); }
      if (rec.t > E.takeDelay && doorT > 0.55) takeCapsule(rec, { fast, slot, onTaken });
    }
  }
  function presentTarget() { return rig.localToWorld(new THREE.Vector3(0, 0.2, 0.12)); }
  function takeCapsule(rec, { fast, slot, onTaken }) {
    const id = rec.capsuleId;
    const view = capsules.detach(id);
    phys.removeCapsule(id);
    rec.stage = 'revealing';
    if (!view) { rec.fx = null; finishRecord(rec, false); return; }
    rec.fx = fx.start(view, { target: presentTarget(), slot, fast });
    if (rec.result !== undefined) rec.fx.setResult(rec.result === null ? null : prizeForIndex(rec.result.prizeIndex));
    setTimeout(() => { if (!disposed && rec.doorHeld) { rec.doorHeld = false; releaseDoor(); } }, fast ? 250 : 500);
    rec.fx.done.then(({ aborted }) => finishRecord(rec, !aborted));
    onTaken?.(rec);
  }
  function finishRecord(rec, ok) {
    if (rec.finished) return;
    rec.finished = true;
    if (rec.doorHeld) { rec.doorHeld = false; releaseDoor(); }
    if (rec === pull) endSinglePull(ok);
    else if (multi && multi.items.includes(rec)) {
      if (ok && rec.result !== undefined) emit('result', { prizeIndex: rec.result === null ? null : rec.result.prizeIndex, multiIndex: rec.i });
      multi.left--;
      if (multi.left <= 0 && multi.next >= multi.items.length) endMulti(false);
    }
  }

  // ── multi pull ──
  function startNextMulti() {
    const m = multi;
    if (!m || m.turning || m.next >= m.items.length) return;
    const rec = m.items[m.next++];
    rec.stage = 'turning';
    m.cur = rec; m.turning = true;
    emit('turnStart', { multi: true, index: rec.i });
    scriptTurn(E.fastTurnSeconds);
  }
  function endMulti(aborted) {
    const m = multi; if (!m) return;
    multi = null;
    if (doorHolds) { doorHolds = 0; animateDoor(0, E.doorClose); }
    reportPhase();
    maybeRefill();
    m.resolve({ aborted, count: m.items.length });
  }

  function maybeRefill() {
    const s = phys.stats();
    const live = s.inGlobe + s.pending;
    if (live < PHYSICS.refillBelow) phys.refill(CAPSULE.count - live);
  }

  // ── pointer input (inside the container only) ──
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const offs = [];
  const listen = (t, type, fn, o) => { t.addEventListener(type, fn, o); offs.push(() => t.removeEventListener(type, fn, o)); };
  let drag = null;
  function toNdc(e) { const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); return r; }
  function hitCrank(e) { toNdc(e); raycaster.setFromCamera(ndc, camera); return raycaster.intersectObject(machine.pick.crank, false).length > 0; }
  function crankScreen() {
    const r = canvas.getBoundingClientRect();
    const p = machine.anchors.crankCenter.clone(); rig.localToWorld(p); p.project(camera);
    return { x: r.left + (p.x * 0.5 + 0.5) * r.width, y: r.top + (-p.y * 0.5 + 0.5) * r.height };
  }
  if (interactive) {
    listen(container, 'pointerdown', (e) => {
      unlockAudio();
      lastInputT = clock;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (hitCrank(e)) {
        controls.enabled = false;                 // capture phase: runs before OrbitControls on the canvas
        const c = crankScreen();
        drag = { id: e.pointerId, a: Math.atan2(e.clientY - c.y, e.clientX - c.x), x0: e.clientX, y0: e.clientY, t0: performance.now() };
        try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      } else drag = { id: e.pointerId, orbit: true, x0: e.clientX, y0: e.clientY, t0: performance.now() };
    }, true);
    listen(container, 'pointermove', (e) => {
      if (drag && !drag.orbit && e.pointerId === drag.id) {
        const c = crankScreen();
        if (Math.hypot(e.clientX - c.x, e.clientY - c.y) < 10) return;
        const a = Math.atan2(e.clientY - c.y, e.clientX - c.x);
        crankInput(wrapPi(a - drag.a));
        drag.a = a;
        return;
      }
      if (!drag) canvas.style.cursor = hitCrank(e) && (unlockedForTurn()) ? 'grab' : '';
    }, true);
    const up = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const click = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8 && performance.now() - drag.t0 < 600;
      if (!drag.orbit) {
        controls.enabled = true;
        // let go mid-turn after it already started → the crank finishes the turn by itself
        if (pull && !pull.turnDone && !crank.script) crank.auto = true;
        if (click && !pull && !multi) { if (hostPhase === 'ready') api.turn(); else crank.lockedScript = { t: 0 }; }
      } else if (click) {
        // click anywhere opens a presented capsule
        for (const r of [pull, ...(multi ? multi.items : [])]) if (r?.fx && r.fx.state === 'hold') r.fx.requestOpen();
      }
      drag = null;
    };
    listen(container, 'pointerup', up, true);
    listen(container, 'pointercancel', up, true);
  }

  // ── visibility / resize ──
  let onScreen = true;
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((en) => { onScreen = en.some((x) => x.isIntersecting); }) : null;
  io?.observe(container);
  // look v2: the lens direction of the frame ('current' → the environment's camera preset)
  const C0 = environment === 'room' ? ROOM_CAM : environment === 'arcade' ? ARCADE_CAM : STUDIO_CAM;
  // look v2 r2: the camera SHOT is look.frame, except that the live globe close-up ('close') dollies down to 'play'
  // (crank + chute + lower globe) once a pull is paid / running, and back up when the machine is idle again
  // (the gacha counterpart of the claw's play camera; owner: "needs a close-up like the claw")
  let shot = look.frame;
  // look v4: the whole-machine 'hero' frame (the live page's idle shot since look v4) dollies to 'play' the same way
  const wantShot = () => (interactive && environment === 'arcade' && (look.frame === 'close' || look.frame === 'hero')
    && (pull || multi || hostPhase === 'ready' || hostPhase === 'busy') ? 'play' : look.frame);
  function frameDirection(f = shot) {
    const v = environment === 'arcade' ? gachaFrameView(f) : null;
    if (v) return new THREE.Spherical(1, v.phi, v.theta);
    return new THREE.Spherical().setFromVector3(new THREE.Vector3().fromArray(C0.position).sub(new THREE.Vector3().fromArray(C0.target)));
  }
  { const d = frameDirection(); camera.position.setFromSphericalCoords(1, d.phi, d.theta).add(controls.target); }
  canvas.style.background = stage.studio?.transparent && look.bgColor ? look.bgColor : '';   // look v2
  const camBase = { sph: new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)) };
  // fit the framing to the container's aspect: whole machine (any size) + podium, with a little margin
  // span = half of the standard extent (bottom … lid top at scale 1); halfH = span + margins
  const MACHINE_H = 0.655;
  const FIT = environment === 'room' ? { halfH: 0.4, halfW: 0.34, cy: 0.3, bottom: 0, span: MACHINE_H / 2 } : { halfH: environment === 'arcade' ? 0.54 : 0.58, halfW: 0.42, cy: 0.2, bottom: -0.2, span: (MACHINE_H + 0.2) / 2 };   // photoreal fix round 1: arcade margin 0.58 → 0.54 (plinth + floor now in frame)   // studio + arcade (the arcade crops the stand like a product photo)
  let camTween = null;   // look v2 r2: shot change in flight (updateShot)
  function fitCamera(snap = true) {
    const t = Math.tan(deg(camera.fov) / 2);
    // frame the machine's actual vertical extent (size / pedestal raise it): top of the lid … floor/podium foot
    // floor-standing pedestal model (stand/podium hidden) → show it down to the floor
    const set = stage.studio;
    // photoreal fix round 1: the arcade frames its short plinth down to the floor plus a strip of glossy floor
    // (the reflections ground the machine), like m1 / hero.jpg
    const bottom = set && set.podiumVisible === false ? set.floorY : set?.kind === 'arcade' ? set.floorY - 0.07 : FIT.bottom;
    const top = rig.position.y + MACHINE_H * rig.scale.y;
    const grow = Math.max(0, (top - bottom) / 2 - FIT.span);
    // look v2: 'close' / 'hero' frames take their box from render/lookFrame.js (arcade only)
    const box = environment === 'arcade' ? gachaFrameBox(shot, { set, rig, machineH: MACHINE_H }) : null;   // look v2 r2: shot
    const halfH = box ? box.halfH : FIT.halfH + grow;
    const halfW = (box ? box.halfW : FIT.halfW) / Math.max(0.3, 1 - 2 * Math.abs(framing.x));
    const dist = Math.max(halfH / Math.max(0.3, 1 - 2 * Math.abs(framing.y)) / t, halfW / (t * Math.max(0.2, camera.aspect))) * 1.08;
    const cw = Math.max(1, canvas.clientWidth), ch = Math.max(1, canvas.clientHeight);
    if (framing.x || framing.y) camera.setViewOffset(cw, ch, -framing.x * cw, framing.y * ch, cw, ch);
    else if (camera.view?.enabled) camera.clearViewOffset();
    camBase.sph.radius = dist;
    const cy = box ? box.cy : FIT.cy + ((top + bottom) / 2 - (FIT.span + FIT.bottom));   // look v2: + box
    if (!snap) return { cy, dist };   // look v2 r2: the shot tween eases there (updateShot)
    camTween = null;
    const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    sph.radius = dist;
    controls.target.y = cy;
    camera.position.setFromSpherical(sph).add(controls.target);
    controls.minDistance = controls.maxDistance = dist;
    controls.update();
    return { cy, dist };
  }
  // look v2 r2: the shot change tween (~1 s, ease in-out): target height, distance and lens direction together
  const SHOT_SECONDS = 1.05;
  function updateShot(dt) {
    const w = wantShot();
    if (w !== shot) {
      shot = w;
      const d = frameDirection();
      camBase.sph.phi = d.phi; camBase.sph.theta = d.theta;
      const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      const to = fitCamera(false);
      camTween = { t: 0, from, cy0: controls.target.y, to, phi: d.phi, theta: d.theta };
    }
    const tw = camTween;
    if (!tw) return;
    tw.t = Math.min(1, tw.t + dt / SHOT_SECONDS);
    const k = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2;
    const sph = new THREE.Spherical(
      tw.from.radius + (tw.to.dist - tw.from.radius) * k,
      tw.from.phi + (tw.phi - tw.from.phi) * k,
      tw.from.theta + wrapPi(tw.theta - tw.from.theta) * k,
    );
    controls.target.y = tw.cy0 + (tw.to.cy - tw.cy0) * k;
    camera.position.setFromSpherical(sph).add(controls.target);
    controls.minDistance = controls.maxDistance = sph.radius;
    if (tw.t >= 1) camTween = null;
  }
  const onResize = () => { stage.resize(); fitCamera(); };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  ro?.observe(container);

  // ── attract camera motion ──
  // look v2 r2: the 'glow' sweep turns with the passive orbit (a turntable shot: the backdrop stays put behind the
  // machine). Fixed, the ±24° orbit swept the pink bloom over half of a 3:4 preview (create page, home hero) and then
  // the blue one; the stills (orbit 0) did not show it. Orbit axis = the sweep's axis (x = z = 0).
  function glowTurn(a) { const sw = stage.studio?.hall?.glow; if (sw) sw.group.rotation.y = a; }
  function attract(dt) {
    if (!interactive) {
      // photoreal WP4: optional host override opts.orbit = { deg, period } (peak speed = deg·2π/period °/s;
      // the default 24°/16 s peaks at 9.4°/s, which shows the remaining aliasing on a big hero canvas)
      const a = deg(orbitDeg) * Math.sin((clock / orbitPeriod) * Math.PI * 2);
      const s = camBase.sph;
      camera.position.setFromSphericalCoords(s.radius, s.phi, s.theta + a).add(controls.target);
      camera.lookAt(controls.target);
      glowTurn(a);   // look v2 r2
      return;
    }
    if (camTween || effectivePhase() !== 'idle' || drag || clock - lastInputT < E.idleTouchPause) return;   // look v2 r2: + shot tween
    const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const want = camBase.sph.theta + deg(E.idleSwayDeg) * Math.sin((clock / E.idleSwayPeriod) * Math.PI * 2);
    sph.theta += (want - sph.theta) * (1 - Math.exp(-dt * 0.8));
    sph.phi += (camBase.sph.phi - sph.phi) * (1 - Math.exp(-dt * 0.8));
    camera.position.setFromSpherical(sph).add(controls.target);
  }

  // ── loop ──
  let raf = 0, last = performance.now(), acc30 = 0;
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (disposed) return;
    let dt = Math.min(Math.max((now - last) / 1000, 0), 1 / 15);
    last = now;
    if (!onScreen || (typeof document !== 'undefined' && document.hidden)) return;
    if (!interactive) { acc30 += dt; if (acc30 < 1 / 31) return; dt = acc30; acc30 = 0; }
    tick(dt);
  }
  function tick(dt) {
    clock += dt;
    updateCrank(dt, !!(drag && !drag.orbit));
    updateDoor(dt);
    if (pull && pull.stage !== 'turning' && pull.stage !== 'revealing' && pull.stage !== 'skipped') updateRecord(pull, dt);
    if (multi) {
      for (const r of multi.items) if (r.stage === 'dispensing' || r.stage === 'landed') {
        updateRecord(r, dt, { fast: true, slot: [0, -1, 1][r.i % 3] });
      }
      // next turn as soon as the previous capsule has left the tray (reveals overlap)
      if (multi && !multi.turning && !multi.items.some((r) => ['turning', 'dispensing', 'landed'].includes(r.stage))) startNextMulti();
    }
    phys.setWheelAngle((crank.base + crank.angle) * WHEEL.gearRatio);
    phys.setDoorOpen(doorT);
    phys.step(dt);
    capsules.sync();
    machine.setCrankAngle(crank.base + crank.angle + crank.wiggle);
    machine.setWheelAngle(phys.wheelAngle());
    machine.setDoorOpen(doorT);
    machine.update(dt);
    fx.update(dt);
    updateShot(dt);             // look v2 r2: globe close-up ⇄ dispense shot
    attract(dt);
    photo?.update(dt);          // photoreal WP3: debounced env re-capture after LED / size changes
    stage.render(dt);
    reportPhase();
  }


  // ── public API ──
  const api = {
    version: EMBED_VERSION,
    get phase() { return effectivePhase(); },
    get canvas() { return canvas; },

    setStyle(s) {
      const podium = () => stage.studio?.podiumVisible;   // photoreal fix round 1: the floor moves with the podium → re-fit
      const prev = rig.scale.y + ':' + rig.position.y + ':' + podium(), prevStyle = style;
      style = normalizeStyle(s || {}, style); styler.apply(style);
      // photoreal WP3: re-apply the photo profile (the styler resets trims); the env shows the pedestal neon
      // and scales with the machine → re-capture when the LED colour or the size changes
      if (photo) { photo.restyle(style); if (prevStyle.led !== style.led || prevStyle.size !== style.size) { photo.invalidate(); lookDirty = true; } }
      comp?.restyle(style);   // look v3
      if (rig.scale.y + ':' + rig.position.y + ':' + podium() !== prev) fitCamera();
    },
    setTitle(t) { styler.setTitle(t); },

    /** look v2: switch { bg, pedestal, frame, bgColor } at runtime (partial; see ../photo/look.js). A background or
     *  pedestal change re-captures the reflection env (debounced) and re-frames; a frame change turns the lens to
     *  the frame's view. */
    setLook(next = {}) {
      const prev = look;
      look = normalizeLook(next, look);
      if (look.bg !== prev.bg || look.pedestal !== prev.pedestal || look.frame !== prev.frame) {   // look v2 r2: + frame (glow sweep)
        stage.setLook({ bg: look.bg, pedestal: look.pedestal, frame: look.frame });
        styler.apply(style);   // the size-3 column / rig height follow the new floor
        if (photo) { photo.restyle(style); photo.invalidate(); lookDirty = true; }
        comp?.restyle(style);   // look v3: glass tint after the styler, no backing halo on a transparent bg
      }
      canvas.style.background = stage.studio?.transparent && look.bgColor ? look.bgColor : '';
      if (look.frame !== prev.frame) {
        shot = wantShot();   // look v2 r2
        const d = frameDirection();
        camBase.sph.phi = d.phi; camBase.sph.theta = d.theta;
        camera.position.setFromSphericalCoords(1, d.phi, d.theta).add(controls.target);
      }
      // look v3: a capsule finish change rebuilds the machine's capsules (same seeds → same colours) and patches the new materials
      const nf = 'finish' in next ? normalizeFinish(next.finish) : capFinish;
      if (nf !== capFinish) { capFinish = nf; capsules.setLookFinish(nf); photo?.restyle(style); }
      // look v4: a new look tone (the host derives it from the machine's colours) recolours the rim spots, the glow
      // blooms and the toned card envs; the capsules keep the tonal treatment they were mounted with
      if ('tone' in next) {
        const nt = normalizeTone(next.tone);
        if ((nt?.key || null) !== (tone?.key || null) || (nt?.rim || null) !== (tone?.rim || null)) {
          tone = nt;
          stage.studio?.setTone?.(tone);
          if (photo) { photo.setTone?.(tone); photo.invalidate(); lookDirty = true; }
        }
      }
      fitCamera();
      return { ...look, finish: capFinish, tone };   // look v3: + finish; look v4: + tone
    },
    get look() { return { ...look, finish: capFinish }; },   // look v3: + finish

    /** photoreal WP4: resolves once the look is final. The card env is captured before the factory resolves;
     *  an env re-capture that setStyle queued (debounced in update(), which an off-screen host never runs)
     *  is done right now, so snapshot() never shows the previous LED colour / size in the reflections. */
    whenLookReady() {
      if (photo && lookDirty) photo.capture();
      lookDirty = false;
      return Promise.resolve();
    },
    setPrizes(list) { setPrizes(list); },

    setPhase(p) {
      if (!['idle', 'ready', 'busy', 'playing'].includes(p)) return;
      hostPhase = p === 'playing' ? hostPhase : p;
      if (p !== 'playing') reportPhase();
    },

    /** Start a turn programmatically (host "Pull" button). Resolves true when the turn completes. */
    turn() {
      unlockAudio();
      if (multi || (pull && pull.turnDone)) return Promise.resolve(false);
      if (!pull) {
        if (hostPhase !== 'ready') { crank.lockedScript = { t: 0 }; return Promise.resolve(false); }
        beginSinglePull();
      }
      if (crank.script) return Promise.resolve(true);
      return scriptTurn(E.turnSeconds * (1 - crank.target / TURN) + 0.15);
    },

    /** Outcome from the chain: { prizeIndex: number|null }. May arrive before or after the capsule lands. */
    resolve(r) {
      const rec = pull;
      if (!rec) return false;
      if (rec.result !== undefined) return false;
      rec.result = { prizeIndex: r && r.prizeIndex !== undefined ? r.prizeIndex : null };
      if (rec.result.prizeIndex === null) rec.result = null;
      const prize = rec.result === null ? null : prizeForIndex(rec.result.prizeIndex);
      if (prize?.image) fx.loadImage(prize.image);
      if (rec.fx) { rec.fx.setResult(prize); if (rec.skipped) rec.fx.skip(); }
      else if (rec.skipped) finishRecord(rec, true);
      return true;
    },

    /** Animate up to 10 already-resolved results quickly. */
    playMany(results) {
      unlockAudio();
      const list = (Array.isArray(results) ? results : []).slice(0, 10);
      if (!list.length || multi || pull) return Promise.resolve({ aborted: true, count: 0 });
      return new Promise((resolve) => {
        multi = {
          items: list.map((r, i) => ({ ...newPullRecord({ i }), stage: 'queued', result: r && r.prizeIndex !== undefined && r.prizeIndex !== null ? { prizeIndex: r.prizeIndex } : null })),
          next: 0, left: list.length, turning: false, cur: null, resolve,
        };
        reportPhase();
        startNextMulti();
      });
    },

    /** Fast-forward the current animation (single or multi) to its results. */
    skip() {
      if (pull) {
        const rec = pull;
        rec.skipped = true;
        if (!rec.turnDone) { const sc = crank.script; crank.script = null; crank.target = crank.angle = TURN; completeTurn(); sc?.resolve(true); }
        if (rec.fx) {
          // result known → jump to the end; otherwise open as soon as the result arrives
          if (rec.result !== undefined) rec.fx.skip(); else rec.fx.requestOpen();
        } else {
          if (rec.capsuleId !== null) vanish(rec.capsuleId);
          rec.stage = 'skipped';               // a capsule still falling lands as a stray and is removed unseen
          if (rec.result !== undefined) finishRecord(rec, true);
        }
      }
      if (multi) {
        const m = multi;
        for (const r of m.items) {
          if (r.finished) continue;
          if (r.fx) { r.fx.skip(); continue; }
          if (r.capsuleId !== null) vanish(r.capsuleId);
          r.stage = 'skipped';
          if (!r.finished) { r.finished = true; emit('result', { prizeIndex: r.result === null ? null : r.result.prizeIndex, multiIndex: r.i }); }
        }
        if (crank.script) { crank.script = null; crank.target = crank.angle = 0; }
        m.next = m.items.length; m.turning = false;
        endMulti(false);
      }
    },

    /** The on-chain pull failed: calm idle, no prize. */
    abort() {
      crank.script?.resolve(false); crank.script = null; crank.auto = false;
      crank.target = crank.angle;
      const recs = [pull, ...(multi ? multi.items : [])].filter(Boolean);
      for (const r of recs) {
        if (r.fx) r.fx.abort();
        else if (r.capsuleId !== null) vanish(r.capsuleId);
        r.stage = 'skipped';
        r.finished = true;
      }
      if (crank.angle > 0) { crank.base += crank.angle; crank.angle = 0; crank.target = 0; crank.detents = 0; }
      pull = null;
      if (multi) endMulti(true);
      if (doorHolds) { doorHolds = 0; animateDoor(0, E.doorClose); }
      hostPhase = 'idle';
      reportPhase();
      emit('aborted', {});
    },

    /** Back to a fresh idle machine (aborts anything running, refills the globe). */
    reset() {
      api.abort();
      fx.skipAll();
      for (const id of phys.capsulesInTray()) vanish(id);
      maybeRefill();
    },

    setMuted(b) { isMuted = !!b; sfx.setEnabled(!isMuted); if (!isMuted) unlockAudio(); },
    resize() { onResize(); },

    /** Still frame as a PNG Blob (e.g. machine-card thumbnails). */
    /**
     * Still frame as an image Blob (machine-card thumbnails).
     * quality: 'ultra' → 2× supersampled, max shadow / reflection / AO settings, a few settle frames (≤ ~1–3 s);
     * 'fast' (default) → one frame at the target size. A number is taken as the encoder quality (back-compat).
     */
    async snapshot({ width = 512, height = 512, type = 'image/png', quality: mode = 'fast', encoderQuality } = {}) {
      if (typeof mode === 'number') { encoderQuality = mode; mode = 'fast'; }
      const encQ = encoderQuality ?? 0.92;
      const ultra = mode === 'ultra';
      const ss = ultra ? Math.max(1, Math.min(2, 4096 / Math.max(width, height))) : 1;
      const W = Math.round(width * ss), H = Math.round(height * ss);
      const pr = renderer.getPixelRatio();
      const prevQ = stage.quality, prevStudioQ = stage.studio?.quality;
      const prevPos = camera.position.clone(), prevTarget = controls.target.clone();
      const prevAdaptive = stage.perf.adaptive;
      stage.setAdaptiveResolution(false);
      if (ultra) { stage.setQuality('high'); stage.studio?.setQuality('ultra'); }
      renderer.setPixelRatio(1);
      renderer.setSize(W, H, false);
      camera.aspect = W / H; camera.updateProjectionMatrix();
      // reframe for the still's aspect from the resting pose (no attract sway)
      const sph = camBase.sph.clone(); camera.position.setFromSpherical(sph).add(controls.target);
      glowTurn(0);   // look v2 r2: and the sweep in its resting pose (the next orbit frame turns it back)
      fitCamera(); camera.aspect = W / H; camera.updateProjectionMatrix();
      stage.post?.setSize(W, H, 1);
      stage.studio?.resize(W, H);
      const frames = ultra ? 3 : 1;
      for (let i = 0; i < frames; i++) stage.render(i ? 1 / 60 : 0);
      let blob;
      if (ss > 1) {
        const c2 = document.createElement('canvas'); c2.width = width; c2.height = height;
        const g = c2.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
        g.drawImage(canvas, 0, 0, W, H, 0, 0, width, height);
        blob = await new Promise((res) => c2.toBlob(res, type, encQ));
      } else blob = await new Promise((res) => canvas.toBlob(res, type, encQ));
      // restore
      if (ultra) { stage.studio?.setQuality(prevStudioQ); stage.setQuality(prevQ); }
      renderer.setPixelRatio(pr);
      camera.position.copy(prevPos); controls.target.copy(prevTarget);
      stage.setAdaptiveResolution(prevAdaptive);
      onResize();
      return blob;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      for (const off of offs) off();
      io?.disconnect(); ro?.disconnect();
      crank.script?.resolve(false);
      if (multi) { const m = multi; multi = null; m.resolve({ aborted: true, count: 0 }); }
      pull = null;
      try { fx.dispose(); } catch (e) { console.warn(e); }
      try { comp?.dispose(); } catch (e) { console.warn(e); }   // look v3
      try { styler.dispose(); } catch (e) { console.warn(e); }
      try { photo?.dispose(); } catch (e) { console.warn(e); }
      try { capsules.dispose(); } catch (e) { console.warn(e); }
      try { machine.dispose(); } catch (e) { console.warn(e); }
      try { phys.dispose(); } catch (e) { console.warn(e); }
      try { sfx.dispose(); } catch (e) { console.warn(e); }
      for (const t of modelTemplates.values()) t.removeFromParent();
      modelTemplates.clear();
      try { stage.dispose(); } catch (e) { console.warn(e); }
      bus.clear();
      canvas.remove();
      if (--liveInstances <= 0) { liveInstances = 0; disposeCapsuleCache(); disposeFigureCache(); }
      if (typeof window !== 'undefined' && window.__gachaEmbed === api) delete window.__gachaEmbed;
    },
  };

  // look v2 r2: `window.__lcGachaDebug = true` (set before mount, e.g. by a Playwright init script) exposes the debug
  // handle on the live machine page too (its host does not pass `debug`), as the claw's __lcClawDebug
  if ((debug || (typeof window !== 'undefined' && window.__lcGachaDebug)) && typeof window !== 'undefined') {
    window.__gachaEmbed = api;
    api._debug = { stage, machine, get photo() { return photo; }, phys, capsules, fx, bus, get pull() { return pull; }, get multi() { return multi; }, crank, get doorT() { return doorT; }, gv, get comp() { return comp; } };   // look v3: + gv, comp
  }
  onResize();
  // warm up shaders, first frame, then start the loop
  const warm = fx.warmupObjects(); scene.add(warm);
  try { await renderer.compileAsync(scene, camera); } catch { /* optional */ }
  stage.render(1 / 60);
  warm.userData.dispose();
  if (cancelled()) { api.dispose(); throw new DOMException('Aborted', 'AbortError'); }
  stage.render(1 / 60);
  raf = requestAnimationFrame((t) => { last = t; frame(t); });
  emit('ready', { version: EMBED_VERSION });
  return api;
}

const ASSET_MANIFEST = (base) => base + 'assets/prizes/manifest.json';
export { RARITY_IDS };
