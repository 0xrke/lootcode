// Short, non-modal reveal used by the embed: the dispensed capsule flies out of the tray to a
// "present" point between the machine and the camera, waits for the outcome (and an optional click),
// pops open, and either a prize (image card, or a 3D figure when one matches) rises with a rarity glow,
// or an "empty capsule" puff appears. Several reveals can run at once (multi-pull) using slots.
import * as THREE from 'three';

export const RARITY_COLORS = ['#c9d3e0', '#4aa8ff', '#b45cff', '#ffc23d'];
export const RARITY_IDS = ['common', 'rare', 'epic', 'legendary'];

const TIMING = {
  normal: { fly: 0.42, autoOpen: 0.45, twist: 0.16, rise: 0.42, hold: 1.25, fade: 0.32, puff: 0.95 },
  fast:   { fly: 0.3,  autoOpen: 0.06, twist: 0.1,  rise: 0.3,  hold: 0.55, fade: 0.25, puff: 0.6 },
};
const CARD = 0.13;
const MODEL_H = 0.13;          // figure height, metres
const GLOW_ALPHA = [0.28, 0.5, 0.6, 0.5];           // card edge, metres (at the present point ~0.6 m from the camera)
// look v2: the largest on-screen size of a reveal, as a share of the frame's short side (the card's edge; a figure is
// as tall). The present point is halfway to the lens, so a close camera (the gacha's dispense shot) blew a prize up to
// ~70 % of the stage and pushed a multi-pull's side slots off the frame; past this share the reveal (and the capsule
// flying to it) scales down and the slots spread by card widths instead of by the lens distance. Far cameras: as before.
const REVEAL_FRAC = { single: 0.34, multi: 0.24 };

const easeOut = (k) => 1 - Math.pow(1 - k, 3);
const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const backOut = (k) => { const c = 1.7; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };

// ── shared textures (per FX instance) ─────────────────────────────────────────
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const softDot = () => canvasTex(64, 64, (x, w) => {
  const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, w, w);
});
const raysTex = () => canvasTex(512, 512, (x, w) => {
  x.translate(w / 2, w / 2);
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, wd = (i % 2 ? 0.07 : 0.12);
    const g = x.createLinearGradient(0, 0, Math.cos(a) * w / 2, Math.sin(a) * w / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.moveTo(0, 0);
    x.arc(0, 0, w / 2, a - wd, a + wd); x.closePath(); x.fill();
  }
  const c = x.createRadialGradient(0, 0, 0, 0, 0, w / 2);
  c.addColorStop(0, 'rgba(255,255,255,0)'); c.addColorStop(0.15, 'rgba(255,255,255,0)'); c.addColorStop(1, 'rgba(0,0,0,0)');
});
const maskTex = () => {
  const t = canvasTex(256, 256, (x, w) => { x.fillStyle = '#000'; x.fillRect(0, 0, w, w); x.fillStyle = '#fff'; x.beginPath(); x.roundRect(6, 6, w - 12, w - 12, 34); x.fill(); });
  t.colorSpace = THREE.NoColorSpace;
  return t;
};
const smokeTex = () => canvasTex(128, 128, (x, w) => {
  for (let i = 0; i < 7; i++) {
    const cx = w / 2 + (Math.sin(i * 2.1) * w) / 6, cy = w / 2 + (Math.cos(i * 1.7) * w) / 6, r = w * (0.22 + (i % 3) * 0.06);
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(235,232,245,0.55)'); g.addColorStop(1, 'rgba(235,232,245,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, w);
  }
});
function placeholderCard(label, color) {
  return canvasTex(256, 256, (x, w) => {
    const g = x.createLinearGradient(0, 0, w, w);
    g.addColorStop(0, color); g.addColorStop(1, '#1a1426');
    x.fillStyle = g; x.fillRect(0, 0, w, w);
    x.fillStyle = 'rgba(255,255,255,0.92)'; x.textAlign = 'center'; x.textBaseline = 'middle';
    const t = (label || '?').slice(0, 18);
    let size = 44; x.font = `800 ${size}px "Helvetica Neue", Arial, sans-serif`;
    while (x.measureText(t).width > w - 30 && size > 14) { size -= 2; x.font = `800 ${size}px "Helvetica Neue", Arial, sans-serif`; }
    x.fillText(t, w / 2, w / 2);
  });
}

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.Camera} o.camera
 * @param {object} o.stage          (setBloom)
 * @param {object} o.bus            emits capsule:picked / capsule:opened / prize:revealed (sfx)
 * @param {(prize) => Promise<THREE.Object3D|null>|null} [o.getModel]  optional 3D figure lookup (already loaded → instant)
 */
export function createRevealFx({ scene, camera, stage, bus, getModel = null }) {
  const tex = { dot: softDot(), rays: raysTex(), mask: maskTex(), smoke: smokeTex() };
  // low-threshold (studio) bloom already lifts additive fx a lot → tone the glow/rays/light down
  const softFx = (stage?.bloomBase && stage.bloomBase.threshold < 1.5) || stage?.envSource === 'arcade';   // set-based looks: no extra bloom, toned-down fx
  const FXG = softFx ? 0.5 : 1;
  const imageCache = new Map();   // url → { tex, ok } | Promise
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin('anonymous');
  const active = new Set();
  let bloomRefs = 0;
  // Fixed pool of point lights (intensity 0 when unused). Adding/removing lights at runtime would change
  // the light count and recompile every lit material → a multi-second hitch on the first reveal.
  const lightPool = Array.from({ length: 3 }, () => { const l = new THREE.PointLight('#ffffff', 0, 0.6, 2); l.userData.free = true; scene.add(l); return l; });
  const takeLight = () => { const l = lightPool.find((x) => x.userData.free); if (l) l.userData.free = false; return l || null; };
  const giveLight = (l) => { if (l) { l.intensity = 0; l.userData.free = true; l.userData.i0 = undefined; } };

  function loadImage(url) {
    if (!url) return Promise.resolve(null);
    const c = imageCache.get(url);
    if (c) return c.then ? c : Promise.resolve(c.tex);
    const p = loader.loadAsync(url).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      imageCache.set(url, { tex: t });
      return t;
    }).catch(() => { imageCache.set(url, { tex: null }); return null; });
    imageCache.set(url, p);
    return p;
  }
  const cachedImage = (url) => { const c = url && imageCache.get(url); return c && !c.then ? c.tex : null; };

  /** look v2: scale of a reveal at `at` that keeps its card ≤ REVEAL_FRAC of the frame's short side (1 = as built). */
  function revealFit(at, multi) {
    const d = at.distanceTo(camera.position);
    const vis = 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov || 50) / 2) * Math.min(1, camera.aspect || 1);
    return Math.min(1, ((multi ? REVEAL_FRAC.multi : REVEAL_FRAC.single) * vis) / CARD);
  }

  /** World-space present point for a slot (0 = centre; ±1, ±2 … spread sideways); `fit` from revealFit. */
  function presentPoint(target, slot = 0, out = new THREE.Vector3(), fit = 1) {
    const camPos = camera.position;
    out.copy(target).lerp(camPos, 0.5);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const dist = out.distanceTo(camPos);
    const spread = fit < 1 ? CARD * fit * 1.15 : dist * 0.16;   // look v2: card widths when scaled down
    out.addScaledVector(right, slot * spread).addScaledVector(up, -dist * 0.02);
    return out;
  }

  /**
   * Start a reveal for a capsule mesh (already detached from the physics view, world space).
   * @returns {{ setResult(r), requestOpen(), skip(), abort(), done: Promise<{aborted:boolean}>, state }}
   */
  function start(view, { target, slot = 0, fast = false } = {}) {
    const T = fast ? TIMING.fast : TIMING.normal;
    const g = view.group;
    const root = new THREE.Group(); root.name = 'revealFx';
    scene.add(root);
    const from = g.position.clone();
    const fromQ = g.quaternion.clone();
    // look v2: playMany reveals run fast in slots 0 / −1 / 1, so they get the smaller share
    const fit = revealFit(presentPoint(target, 0), fast || slot !== 0);
    const to = presentPoint(target, slot, undefined, fit);
    root.scale.setScalar(fit);
    const baseScale = g.scale.x;
    const upright = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, 0, 0));
    const objs = [];   // disposable materials/geometries created for this reveal

    let phase = 'fly', t = 0, spin = 0;
    let result;          // undefined = pending; null = empty; prize object = win
    let openWanted = false, held = 0;
    let resolveDone;
    const done = new Promise((r) => { resolveDone = r; });
    let finished = false;
    bus?.emit('capsule:picked', { id: g.userData.capsuleId });

    // prize visuals (built at pop)
    let winRarity = 0;
    let card = null, glow = null, rays = null, sparks = null, light = null, model = null, puff = null;
    const color = new THREE.Color();

    function buildWin(prize) {
      const rarity = Math.max(0, Math.min(3, prize.rarity | 0));
      winRarity = rarity;
      color.set(prize.color || RARITY_COLORS[rarity]);
      const m = getModel ? getModel(prize) : null;      // only already-loaded models (sync)
      if (m) {
        model = m;
        model.scale.setScalar(MODEL_H);
        model.position.set(0, -MODEL_H / 2, 0);
        root.add(model);
      } else {
        const img = cachedImage(prize.image);
        const map = img || placeholderCard(prize.label, '#' + color.getHexString());
        if (!img) objs.push(map);
        const cg = new THREE.PlaneGeometry(CARD, CARD);
        const cm = new THREE.MeshBasicMaterial({ map, alphaMap: tex.mask, transparent: true, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
        card = new THREE.Mesh(cg, cm);
        // frame: slightly larger rarity-coloured rounded plate behind the image
        const fg = new THREE.PlaneGeometry(CARD * 1.07, CARD * 1.07);
        const fm = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.4), alphaMap: tex.mask, transparent: true, toneMapped: false, depthWrite: false });
        const frame = new THREE.Mesh(fg, fm); frame.position.z = -0.001;
        card.add(frame);
        card.renderOrder = 60; frame.renderOrder = 59;
        objs.push(cg, cm, fg, fm);
        root.add(card);
      }
      // glow + rays + sparks (additive, behind the prize)
      const glm = new THREE.SpriteMaterial({ map: tex.dot, color: color.clone().multiplyScalar(rarity >= 2 ? 1.2 : 1.0), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      glow = new THREE.Sprite(glm); glow.renderOrder = 55; glow.userData.a = GLOW_ALPHA[rarity] * FXG; objs.push(glm); root.add(glow);
      if (rarity >= 1) {
        const rg = new THREE.PlaneGeometry(1, 1);
        const rm = new THREE.MeshBasicMaterial({ map: tex.rays, color: color.clone().multiplyScalar(rarity === 3 ? 1.1 : 0.9), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 });
        rays = new THREE.Mesh(rg, rm); rays.renderOrder = 54; rays.position.z = -0.01; objs.push(rg, rm); root.add(rays);
      }
      const n = [14, 28, 48, 90][rarity];
      const pos = new Float32Array(n * 3), vel = [];
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * 1.2, sp = 0.06 + Math.random() * 0.16 * (1 + rarity * 0.4);
        vel.push(new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e) + 0.4, Math.sin(a) * Math.cos(e) * 0.5).multiplyScalar(sp));
      }
      const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const smat = new THREE.PointsMaterial({ map: tex.dot, color: rarity === 3 ? new THREE.Color('#ffe08a') : color, size: rarity === 3 ? 0.012 : 0.009, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      sparks = new THREE.Points(sgeo, smat); sparks.userData.vel = vel; sparks.renderOrder = 61; sparks.frustumCulled = false;
      objs.push(sgeo, smat); root.add(sparks);
      light = takeLight();
      if (light) { light.color.copy(color); light.intensity = [0.12, 0.18, 0.25, 0.3][rarity] * FXG; light.userData.i0 = light.intensity; light.position.copy(root.position).add(new THREE.Vector3(0, 0.06, 0.25)); }
      if (rarity >= 2 && !softFx) { bloomRefs++; stage.setBloom?.({ strength: rarity === 3 ? 0.2 : 0.16, threshold: 1.6, radius: 0.45 }); }
      root.userData.bloom = rarity >= 2 && !softFx;
      bus?.emit('prize:revealed', { rarity: RARITY_IDS[rarity], prize });
    }

    function buildPuff() {
      const n = 16;
      const sm = [];
      puff = new THREE.Group(); root.add(puff);
      for (let i = 0; i < n; i++) {
        const m = new THREE.SpriteMaterial({ map: tex.smoke, transparent: true, depthWrite: false, opacity: 0.8, toneMapped: true, color: '#cfc8dc' });
        const s = new THREE.Sprite(m);
        const a = (i / n) * Math.PI * 2;
        s.userData.v = new THREE.Vector3(Math.cos(a) * 0.08, 0.03 + Math.random() * 0.06, Math.sin(a) * 0.04);
        s.userData.r = 0.015 + Math.random() * 0.01;
        puff.add(s); sm.push(m);
      }
      objs.push(...sm);
    }

    function finish(aborted) {
      if (finished) return;
      finished = true;
      active.delete(api);
      if (root.userData.bloom && --bloomRefs <= 0) { bloomRefs = 0; stage.setBloom?.(); }
      view.dispose();
      if (model) { model.removeFromParent(); model.userData.release?.(); }
      root.removeFromParent();
      giveLight(light); light = null;
      for (const o of objs) o.dispose();
      resolveDone({ aborted });
    }

    function update(dt) {
      t += dt;
      spin += dt;
      switch (phase) {
        case 'fly': {
          const k = Math.min(1, t / T.fly), e = easeInOut(k);
          g.position.lerpVectors(from, to, e);
          g.position.y += Math.sin(Math.PI * k) * 0.07;
          g.quaternion.slerpQuaternions(fromQ, upright, e);
          g.scale.setScalar(baseScale * (1 + 0.15 * e) * (1 + (fit - 1) * e));   // look v2: shrinks by `fit` on the way
          if (k >= 1) { phase = 'hold'; t = 0; }
          break;
        }
        case 'hold': {
          held += dt;
          g.position.y = to.y + Math.sin(held * 3.2) * 0.004;
          g.rotation.y += dt * 0.9;
          const canOpen = result !== undefined;
          if (canOpen && (openWanted || held >= T.autoOpen)) { phase = 'twist'; t = 0; }
          break;
        }
        case 'twist': {
          const k = Math.min(1, t / T.twist);
          view.topHalf.rotation.y = easeOut(k) * Math.PI / 2;
          g.position.x = to.x + Math.sin(k * 40) * 0.0015 * (1 - k);
          if (k >= 1) {
            phase = 'pop'; t = 0;
            bus?.emit('capsule:opened', { prize: result || null });
            root.position.copy(g.position);
            if (result) buildWin(result); else buildPuff();
          }
          break;
        }
        case 'pop': {
          // halves fly apart and shrink away
          const k = Math.min(1, t / 0.45);
          view.topHalf.position.set(k * 0.02, k * 0.05 + k * k * 0.02, 0);
          view.topHalf.rotation.z = -k * 1.4;
          view.bottomHalf.position.set(-k * 0.01, -k * k * 0.06, 0);
          view.bottomHalf.rotation.z = k * 0.8;
          g.scale.setScalar(baseScale * 1.15 * fit * (1 - easeInOut(k)));   // look v2: × fit
          if (result) updateWin(Math.min(1, t / T.rise), 0);
          else updatePuff(t);
          if (k >= 1) { g.visible = false; }
          if (result ? t >= T.rise : t >= T.puff) { phase = result ? 'show' : 'end'; t = 0; }
          break;
        }
        case 'show': {
          updateWin(1, t);
          if (t >= T.hold) { phase = 'fade'; t = 0; }
          break;
        }
        case 'fade': {
          const k = Math.min(1, t / T.fade);
          updateWin(1, T.hold + t, 1 - k);
          if (k >= 1) { phase = 'end'; t = 0; }
          break;
        }
        case 'end': finish(false); break;
        default: break;
      }
    }

    function updateWin(kRise, tShow, alpha = 1) {
      const e = backOut(kRise);
      const lift = 0.05 * easeOut(kRise);
      const face = new THREE.Quaternion().copy(camera.quaternion);
      if (card) {
        card.position.set(0, lift, 0);
        card.quaternion.copy(face);
        card.scale.setScalar(Math.max(0.001, e));
        card.material.opacity = alpha; card.children[0].material.opacity = alpha;
      }
      if (model) {
        model.position.y = lift - MODEL_H / 2;
        model.scale.setScalar(MODEL_H * Math.max(0.001, e) * (alpha < 1 ? alpha : 1));
        model.rotation.y = tShow * 1.2;
      }
      if (glow) {
        glow.position.set(0, lift, -0.01);
        const pulse = 1 + 0.06 * Math.sin(tShow * 5);
        glow.scale.setScalar(CARD * 1.7 * e * pulse);
        glow.material.opacity = glow.userData.a * alpha;
      }
      if (rays) {
        rays.position.set(0, lift, -0.015);
        rays.quaternion.copy(face);
        rays.rotateZ(tShow * 0.5);
        rays.scale.setScalar(CARD * 2.5 * e);
        rays.material.opacity = (winRarity === 3 ? 0.32 : 0.45) * FXG * alpha * Math.min(1, kRise * 2);
      }
      if (sparks) {
        const p = sparks.geometry.attributes.position, v = sparks.userData.vel;
        const tt = tShow + kRise * 0.3;
        for (let i = 0; i < v.length; i++) p.setXYZ(i, v[i].x * tt, lift + v[i].y * tt - 0.15 * tt * tt, v[i].z * tt);
        p.needsUpdate = true;
        sparks.material.opacity = alpha * Math.max(0, 1 - tt / 1.6);
      }
      if (light) light.intensity = (light.userData.i0 || 0) * alpha;
    }

    function updatePuff(tt) {
      const k = Math.min(1, tt / T.puff);
      for (const s of puff.children) {
        s.position.copy(s.userData.v).multiplyScalar(easeOut(k));
        s.scale.setScalar(s.userData.r * (1 + 2.5 * k));
        s.material.opacity = 0.75 * (1 - k);
      }
    }

    const api = {
      update,
      get state() { return phase; },
      get pending() { return result === undefined; },
      setResult(r) { if (result === undefined) result = r; },
      requestOpen() { openWanted = true; },
      /** fast-forward: jump straight to the end (no further visuals) */
      skip() { finish(false); },
      abort() {
        if (finished) return;
        // calm exit: shrink whatever is showing
        phase = 'abort'; t = 0;
        const s0 = g.scale.x;
        api.update = (dt) => {
          t += dt;
          const k = Math.min(1, t / 0.35);
          g.scale.setScalar(s0 * (1 - easeInOut(k)));
          if (card) card.scale.setScalar(1 - k);
          if (glow) glow.material.opacity = 0.85 * (1 - k);
          if (k >= 1) finish(true);
        };
      },
      done,
      object: g,
    };
    active.add(api);
    return api;
  }

  /** Throw-away objects using every reveal material variant, for renderer.compileAsync() during loading. */
  function warmupObjects() {
    const g = new THREE.Group();
    const geo = new THREE.PlaneGeometry(0.01, 0.01);
    const mats = [
      new THREE.MeshBasicMaterial({ map: tex.dot, alphaMap: tex.mask, transparent: true, toneMapped: false, depthWrite: false, side: THREE.DoubleSide }),
      new THREE.MeshBasicMaterial({ color: '#ffffff', alphaMap: tex.mask, transparent: true, toneMapped: false, depthWrite: false }),
      new THREE.MeshBasicMaterial({ map: tex.rays, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    ];
    for (const m of mats) { const x = new THREE.Mesh(geo, m); x.frustumCulled = false; g.add(x); }
    const sm = [new THREE.SpriteMaterial({ map: tex.dot, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
      new THREE.SpriteMaterial({ map: tex.smoke, transparent: true, depthWrite: false })];
    for (const m of sm) { const x = new THREE.Sprite(m); x.scale.setScalar(0.001); x.frustumCulled = false; g.add(x); }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const pm = new THREE.PointsMaterial({ map: tex.dot, size: 0.001, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const pts = new THREE.Points(pg, pm); pts.frustumCulled = false; g.add(pts);
    g.position.set(0, -5, 0);
    g.userData.dispose = () => { g.removeFromParent(); geo.dispose(); pg.dispose(); for (const m of [...mats, ...sm, pm]) m.dispose(); };
    return g;
  }

  return {
    start,
    loadImage,
    warmupObjects,
    presentPoint,
    get activeCount() { return active.size; },
    update(dt) { for (const a of [...active]) a.update(dt); },
    abortAll() { for (const a of [...active]) a.abort(); },
    skipAll() { for (const a of [...active]) a.skip(); },
    dispose() {
      for (const a of [...active]) a.skip();
      for (const v of imageCache.values()) if (v && !v.then) v.tex?.dispose();
      imageCache.clear();
      for (const t of Object.values(tex)) t.dispose();
      for (const l of lightPool) { l.removeFromParent(); l.dispose(); }
    },
  };
}
