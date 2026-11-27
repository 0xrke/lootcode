// Path-traced stills (photoreal plan WP5): one card still, end to end.
//
//   const r = await renderPtStill({ kind: 'gacha', style, title, zoomOut, applyRig });
//   r.ptBlob / r.rasterBlob (webp 600×800), r.stats, r.timings, r.report
//
// 1. Mounts the production embed factory (debug handles on) in a visible holder, exactly like the card
//    renderer (lib/thumbs): environment 'arcade', quality 'high', seed 7, interactive false.
// 2. Photo rig: when the embed already builds the shared photo hall (vendor/photo, WP2/WP3) it is used as is;
//    otherwise `applyRig(ctx)` (the dev page passes WP1's runtime integration) puts it on first. Re-runnable:
//    whatever the machines look like today is what gets traced.
// 3. Takes the raster card still with the embed's own snapshot() ('ultra' = 2× supersampled) and, on the very
//    frame it renders, captures the camera pose and flattens the scene (lib/pt/flatten.js) — so PT and raster
//    see the same ball / capsule layout, neon phase and camera.
// 4. Traces at 2× (1200×1600, 64 spp, OIDN) with the raster's own exposure / bloom / vignette and downsamples
//    to the card size.
import * as THREE from 'three';
import { flattenScene, addCardLights } from './flatten.js';
import { createTracer } from './tracer.js';
import { CARD_PRESETS } from '@/vendor/photo/index.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * PT-only calibration (PLAN WP5: card stills and live raster within 10% subject meanL at the card pose).
 * The raster lights its glossy parts from a PMREM card env captured at the machine's centre, i.e. with the
 * cards at infinity: every point of the body sees the same broad scrim highlight. The tracer has real cards
 * (pushed out by `cardDistance` to cut the parallax, see flatten.js addCardLights) and real GGX lobes, so the
 * glossy, mostly env-lit gacha body / stand gathers less of them; `cardGain` gives that back. The claw is
 * mostly lit by its own neon / LEDs / key spot and needs none. Re-check with
 * `node scripts/gen-thumbs-pt.mjs --compare` whenever the machines' look changes (WP2 / WP3).
 *   colorOverrides: [{ match(material, mesh) → bool, color?, roughness?, clearcoat? }] on the PT copy only.
 */
export const PT_CALIBRATION = {
  claw: { cardGain: 1, cardDistance: 2.6, exposureTrim: 1, colorOverrides: [] },
  gacha: { cardGain: 1.4, cardDistance: 2.6, exposureTrim: 1, colorOverrides: [] },
};

const ROOT_NAME = { claw: 'machine-root', gacha: 'gachaRig' };
const ASSETS = { claw: '/machines/claw/', gacha: '/machines/gacha/' };

/** Luma / chroma stats of an sRGB canvas (whole frame + subject crop). */
export function imageStats(canvas, crop = [0.15, 0.05, 0.85, 0.95]) {
  const g = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const d = g.getImageData(0, 0, W, H).data;
  const run = (x0, y0, x1, y1) => {
    const hist = new Uint32Array(256);
    let sum = 0, chroma = 0, n = 0, clipped = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const L = Math.round(0.2126 * r + 0.7152 * gg + 0.0722 * b);
      hist[L]++; sum += L; n++;
      chroma += Math.max(r, gg, b) - Math.min(r, gg, b);
      if (L > 250) clipped++;
    }
    const pct = (p) => { let acc = 0; for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= p * n) return i; } return 255; };
    return { meanL: +(sum / n).toFixed(1), median: pct(0.5), p90: pct(0.9), chroma: +(chroma / n).toFixed(1), clippedPct: +((100 * clipped) / n).toFixed(2) };
  };
  return {
    frame: run(0, 0, W, H),
    subject: run(Math.round(crop[0] * W), Math.round(crop[1] * H), Math.round(crop[2] * W), Math.round(crop[3] * H)),
  };
}

function downscale(src, w, h) {
  // progressive halving (box-like) keeps fine glints instead of aliasing them
  let c = src;
  while (c.width / 2 >= w) {
    const n = document.createElement('canvas'); n.width = Math.round(c.width / 2); n.height = Math.round(c.height / 2);
    const g = n.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(c, 0, 0, n.width, n.height);
    c = n;
  }
  if (c.width === w && c.height === h) return c;
  const o = document.createElement('canvas'); o.width = w; o.height = h;
  const g = o.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(c, 0, 0, w, h);
  return o;
}

const toBlob = (c, type = 'image/webp', q = 0.9) => new Promise((res) => c.toBlob(res, type, q));
async function blobToCanvas(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close?.();
  return c;
}

/** The live embed's post settings (so the PT still goes through the same look). */
function readLook(kind, api, renderer) {
  const composer = kind === 'claw' ? api.debug.env.composer : api._debug.stage.post?.composer;
  const passes = composer?.passes ?? [];
  const b = passes.find((p) => p.enabled !== false && 'strength' in p && 'threshold' in p && 'radius' in p);
  const fin = passes.find((p) => p.uniforms?.uVignette || p.uniforms?.vignette);
  const vig = fin ? (fin.uniforms.uVignette ?? fin.uniforms.vignette).value : 0;
  return {
    exposure: renderer.toneMappingExposure,
    toneMapping: renderer.toneMapping,
    bloom: b && b.strength > 0 && b.threshold < 10 ? { strength: b.strength, radius: b.radius, threshold: b.threshold } : null,
    vignette: vig,
  };
}

/**
 * @param {{kind:'claw'|'gacha', style:object, title:string, width?:number, height?:number, ss?:number, spp?:number,
 *   zoomOut?:number, seed?:number, settleMs?:number, applyRig?:(ctx:any)=>Promise<any>, rig?:'auto'|'none',
 *   flatten?:object, tracer?:object, exposureTrim?:number, cardGain?:number, cardDistance?:number, fStop?:number, debugFlat?:boolean,
 *   holder?:HTMLElement, onStage?:(s:string)=>void}} o
 */
export async function renderPtStill(o) {
  const kind = o.kind === 'claw' ? 'claw' : 'gacha';
  const W = o.width ?? 600, H = o.height ?? 800, ss = o.ss ?? 2;
  const stage = (s) => o.onStage?.(s);
  const T = { start: performance.now() };
  const holder = o.holder ?? document.createElement('div');
  if (!o.holder) document.body.appendChild(holder);
  // visible (the embeds pause their loop off-screen) at the card's 3:4 aspect
  holder.style.cssText = `position:fixed;left:0;top:0;width:${W / 2}px;height:${H / 2}px;z-index:-1;pointer-events:none;overflow:hidden;`;
  let api = null, tracer = null;
  try {
    stage('mount');
    const opts = {
      style: { ...o.style }, title: o.title, prizes: [], assetBase: ASSETS[kind], quality: 'high', environment: 'arcade',
      interactive: false, muted: true, debug: true, seed: o.seed ?? 7,
    };
    if (kind === 'claw') {
      const { createClawMachine } = await import('@/vendor/claw/embed.js');
      api = await createClawMachine(holder, opts);
    } else {
      const { createGachaMachine } = await import('@/vendor/gacha/embed.js');
      api = await createGachaMachine(holder, opts);
    }
    const scene = kind === 'claw' ? api.debug.scene : api._debug.stage.scene;
    const camera = kind === 'claw' ? api.debug.camera : api._debug.stage.camera;
    const renderer = kind === 'claw' ? api.debug.renderer : api._debug.stage.renderer;
    T.mount = performance.now();

    // photo rig ---------------------------------------------------------------------------------
    let rig = 'legacy';
    if (scene.getObjectByName('photo-hall')) rig = 'production';
    else if (o.rig !== 'none' && o.applyRig) {
      stage('rig');
      await o.applyRig({ kind, api, scene, camera, renderer });
      rig = 'lab-runtime';
    }
    await sleep(o.settleMs ?? 1200);
    T.settle = performance.now();

    // raster still + pose + flatten on the snapshot's own frame -------------------------------------
    stage('raster');
    const target = kind === 'claw' ? api.debug.env : api._debug.stage;
    const orig = target.render;
    const C = { ...PT_CALIBRATION[kind], ...Object.fromEntries(['cardGain', 'cardDistance', 'exposureTrim'].filter((k) => o[k] != null).map((k) => [k, o[k]])) };
    const calib = [...(C.colorOverrides ?? []), ...(o.flatten?.colorOverrides ?? [])];
    let flat = null, pose = null;
    // snapshot() renders its frames synchronously, then awaits the encoder; the embed's own loop may render again
    // meanwhile (at the live, swaying pose — the background parallax then no longer matches). Only the
    // snapshot's synchronous burst counts: the first call closes the window at its first microtask checkpoint
    // (a timer is too late: the browser may run a rAF frame before it).
    let burst = 'idle';
    let drawn = null;
    const origDraw = renderer.render;
    renderer.render = function (sc, cam) {
      if (sc === scene && cam === camera && burst !== 'closed') {
        drawn = cam.clone();           // snapshot of fov / matrices at draw time
        drawn.matrixWorld.copy(cam.matrixWorld);
      }
      return origDraw.call(this, sc, cam);
    };
    target.render = function (...a) {
      const r = orig.apply(this, a);
      if (burst === 'closed') return r;
      if (burst === 'idle') { burst = 'open'; queueMicrotask(() => { burst = 'closed'; }); }
      if (flat) flat.scene.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
      // the pose the frame was drawn with: the camera of the last main-scene renderer.render() of this frame
      const used = drawn ?? camera;
      const position = new THREE.Vector3(), quaternion = new THREE.Quaternion();
      used.matrixWorld.decompose(position, quaternion, new THREE.Vector3());
      pose = { position, quaternion, fov: used.fov, near: used.near, far: used.far, aspect: used.aspect, localPos: camera.position.clone(), parent: used === camera ? 'embed-camera' : used.name || used.type };
      drawn = null;
      flat = flattenScene(scene, camera, { ...(o.flatten ?? {}), colorOverrides: calib.length ? calib : null });
      return r;
    };
    let rasterBlob;
    try {
      rasterBlob = await api.snapshot({ width: W, height: H, type: 'image/webp', quality: 'ultra', encoderQuality: 0.9, zoomOut: o.zoomOut ?? 1 });
    } finally { target.render = orig; renderer.render = origDraw; }
    const look = readLook(kind, api, renderer);
    // freeze the embed (off-screen → its loop stops) while we trace
    holder.style.left = '-40000px';
    T.raster = performance.now();
    if (!flat) throw new Error('snapshot did not render');

    // photo cards as area lights (same preset the raster card env is captured with) ----------------------
    const root = scene.getObjectByName(ROOT_NAME[kind]);
    if (rig !== 'legacy') {
      addCardLights(flat.scene, CARD_PRESETS[kind], { gain: C.cardGain, distance: C.cardDistance });
      flat.report.cards = CARD_PRESETS[kind].cards.length;
    }
    flat.report.rig = rig;
    flat.report.pose = { parent: pose.parent, localPos: pose.localPos.toArray().map((v) => +v.toFixed(4)), pos: pose.position.toArray().map((v) => +v.toFixed(4)), quat: pose.quaternion.toArray().map((v) => +v.toFixed(5)), fov: pose.fov, near: pose.near, far: pose.far };
    let flatPreview = null;
    if (o.debugFlat) flatPreview = [previewFlat(renderer, flat.scene, pose, W, H), previewFlat(renderer, scene, pose, W, H)];
    flat.report.root = root ? root.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)) : null;

    // trace --------------------------------------------------------------------------------------
    stage('trace');
    tracer = await createTracer({ width: W * ss, height: H * ss, ...(o.tracer ?? {}) });
    const cam = new THREE.PerspectiveCamera(pose.fov, (W * ss) / (H * ss), pose.near, pose.far);
    cam.position.copy(pose.position); cam.quaternion.copy(pose.quaternion);
    if (o.fStop) {
      // optional photographic depth of field (PhysicalCamera fields the tracer reads)
      Object.assign(cam, { fStop: o.fStop, apertureBlades: 7, focusDistance: cam.position.distanceTo(root ? root.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, kind === 'claw' ? 1 : 0.3, 0.3)) : new THREE.Vector3()) });
    }
    cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const exposure = look.exposure * C.exposureTrim;
    const set = await tracer.setScene(flat.scene, cam, { exposure, bloom: look.bloom, vignette: look.vignette, hemi: flat.report.hemi });
    // the embed's materials were copied into the tracer's buffers — the embed can go now
    try { api.dispose(); } catch { /* ignore */ }
    api = null;
    T.setScene = performance.now();
    const res = await tracer.render({ spp: o.spp ?? 64 });
    T.trace = performance.now();
    const outCanvas = downscale(res.canvas, W, H);
    const ptBlob = await toBlob(outCanvas);
    const rasterCanvas = await blobToCanvas(rasterBlob);
    const stats = { pt: imageStats(outCanvas), raster: imageStats(rasterCanvas) };
    stats.subjectMeanLDiffPct = +((100 * (stats.pt.subject.meanL - stats.raster.subject.meanL)) / Math.max(1, stats.raster.subject.meanL)).toFixed(1);
    const { skipped, lights, kinds, ...rep } = flat.report;
    return {
      kind, rig, ptBlob, rasterBlob, ptCanvas: outCanvas, rasterCanvas, stats, flatPreview,
      look: { ...look, exposure, exposureTrim: C.exposureTrim, cardGain: C.cardGain, cardDistance: C.cardDistance },
      timings: {
        mountMs: Math.round(T.mount - T.start), rasterMs: Math.round(T.raster - T.settle), setSceneMs: set.setSceneMs,
        ...res.stats, traceTotalMs: Math.round(T.trace - T.setScene), totalMs: Math.round(T.trace - T.start), size: `${W * ss}x${H * ss}`,
      },
      report: { ...rep, kinds, lights, skippedCount: skipped.length, ptBytes: ptBlob.size },
    };
  } finally {
    try { api?.dispose(); } catch { /* ignore */ }
    tracer?.dispose();
    if (!o.holder) holder.remove();
  }
}

/** Debug: the flattened PT scene drawn by the plain WebGL rasteriser (checks the conversion, not the tracer). */
function previewFlat(renderer, scene, pose, W, H) {
  const cam = new THREE.PerspectiveCamera(pose.fov, W / H, pose.near, pose.far);
  cam.position.copy(pose.position); cam.quaternion.copy(pose.quaternion); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const rt = new THREE.WebGLRenderTarget(W, H, { colorSpace: THREE.SRGBColorSpace });
  const prev = renderer.getRenderTarget();
  const bg = scene.background;
  scene.background = new THREE.Color(0x050409);
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  const px = new Uint8Array(W * H * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, W, H, px);
  renderer.setRenderTarget(prev);
  scene.background = bg;
  rt.dispose();
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) img.data.set(px.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

/** [raster | path traced] side by side with labels and the subject stats (PNG data URL). */
export function sideBySide(left, right, { labels = ['Raster (live)', 'Path traced'], title = '', notes = [] } = {}) {
  const gap = 8, head = 44, foot = notes.length ? 26 * notes.length + 12 : 0;
  const c = document.createElement('canvas');
  c.width = left.width + right.width + gap; c.height = Math.max(left.height, right.height) + head + foot;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(left, 0, head); g.drawImage(right, left.width + gap, head);
  g.font = '600 20px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.9)';
  g.fillText(`${labels[0]}${title ? ` · ${title}` : ''}`, 12, 29); g.fillText(labels[1], left.width + gap + 12, 29);
  g.font = '15px ui-monospace, monospace'; g.fillStyle = 'rgba(255,255,255,0.75)';
  notes.forEach((n, i) => g.fillText(n, 12, head + Math.max(left.height, right.height) + 24 + 26 * i));
  return c.toDataURL('image/png');
}
