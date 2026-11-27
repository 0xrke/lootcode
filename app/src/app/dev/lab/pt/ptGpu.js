// WebGPU backend for the PT lab: WebGPUPathTracer (three-gpu-pathtracer/webgpu, the maintained
// path; WebGLPathTracer is deprecated) + the OIDN denoiser (oidn-webgpu, weights fetched at runtime).
// Uses the same flattened scene as the WebGL backend (ptLab.buildPtScene).
import * as THREE from 'three/webgpu';
import { pass, texture as texNode, uniform, uv, vec2, vec4, smoothstep, length, float } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { WebGPUPathTracer, OIDNDenoiser } from 'three-gpu-pathtracer/webgpu';
import { PhysicalCamera, GradientEquirectTexture } from 'three-gpu-pathtracer';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { buildPtScene, labState, addHallPanelsTo, DEFAULT_CFG } from './ptLab.js';

const WEIGHTS = {
  aux: 'https://raw.githubusercontent.com/pissang/oidn-webgpu/main/weights/rt_hdr_alb_nrm.tza',
  auxSmall: 'https://raw.githubusercontent.com/pissang/oidn-webgpu/main/weights/rt_hdr_alb_nrm_small.tza',
  color: 'https://raw.githubusercontent.com/pissang/oidn-webgpu/main/weights/rt_hdr.tza',
};

const G = { renderer: null, pt: null, scene: null, camera: null, post: null, cfg: null, report: null, denoiser: null };
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export async function setupGpu(userCfg = {}) {
  const S = labState();
  const cfg = {
    ...DEFAULT_CFG,
    panels: 'on', panelGain: 1, fStop: 4, maxBounces: 12, filterGlossy: 1, clampIndirect: 10, clampDirect: 0,
    toneMapping: 'aces', exposure: 0.85, env: 'hemi', envIntensity: 1, hemiBoost: 1, glass: 'solid',
    denoise: 'off', weights: 'aux', megakernel: false, bloom: 0.25, bloomRadius: 0.35, bloomThreshold: 1.8, vignette: 0.25,
    lightRadius: 0.12, fakeLights: 'drop', merge: true, frameBudget: 0,
    ...userCfg,
  };
  disposeGpu();
  const { W, H } = S;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.style.cssText = `width:${W}px;height:${H}px;display:block;`;
  const host = document.getElementById('pt-out');
  host.innerHTML = '';
  host.appendChild(canvas);
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, trackTimestamp: true });
  await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping }[cfg.toneMapping] ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = cfg.exposure;
  G.renderer = renderer;

  const t0 = performance.now();
  const { scene, report } = buildPtScene(S.srcScene, S.srcCamera, cfg);
  const floorY = S.kind === 'gacha' ? -0.8 : 0;
  if (cfg.panels === 'on') addHallPanelsTo(scene, cfg, floorY);
  // extra photographic softboxes: [{ color, k, pos:[x,y,z], size:[w,h], look:[x,y,z] }] (y relative to the floor)
  for (const r of cfg.rects ?? []) {
    const l = new THREE.RectAreaLight(r.color ?? 0xffffff, r.k ?? 1, r.size?.[0] ?? 1, r.size?.[1] ?? 1);
    l.position.set(r.pos[0], r.pos[1] + floorY, r.pos[2]);
    l.lookAt(r.look[0], r.look[1] + floorY, r.look[2]);
    l.name = 'softbox';
    scene.add(l);
  }
  scene.background = new THREE.Color(0x050409);
  if (cfg.env === 'hdri') {
    const tex = await new HDRLoader().loadAsync('/machines/gacha/assets/env/studio_small_03_768.hdr');
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = tex;
    scene.environmentIntensity = cfg.envIntensity;
  } else if (cfg.env === 'hemi') {
    const g = new GradientEquirectTexture(64);
    const h = report.hemi ?? { sky: new THREE.Color(0x2a2440), ground: new THREE.Color(0x07060a), intensity: 0.35 };
    g.topColor.copy(h.sky).multiplyScalar(h.intensity * cfg.hemiBoost / Math.PI);
    g.bottomColor.copy(h.ground).multiplyScalar(h.intensity * cfg.hemiBoost / Math.PI);
    g.update();
    scene.environment = g;
    scene.environmentIntensity = cfg.envIntensity;
  }
  report.flattenMs = Math.round(performance.now() - t0);
  G.scene = scene;

  const p = S.pose;
  const cam = new PhysicalCamera(p.fov, W / H, p.near, p.far);
  cam.position.copy(p.position); cam.quaternion.copy(p.quaternion);
  cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  if (cfg.fStop > 0) {
    cam.fStop = cfg.fStop;
    const focusPt = S.kind === 'claw' ? new THREE.Vector3(0, 1.0, 0.35) : new THREE.Vector3(0, 0.3, 0.1);
    cam.focusDistance = typeof cfg.focus === 'number' ? cfg.focus : cam.position.distanceTo(focusPt);
    cam.apertureBlades = 7;
  } else cam.fStop = 1e6;
  G.camera = cam;

  const pt = new WebGPUPathTracer(renderer);
  if (cfg.megakernel) pt.useMegakernel(true);
  pt.maxBounces = cfg.maxBounces;
  pt.filterGlossyFactor = cfg.filterGlossy;
  pt.clampIndirect = cfg.clampIndirect;
  pt.clampDirect = cfg.clampDirect;
  pt.renderDelay = 0; pt.fadeDuration = 0; pt.minSamples = 1;
  pt.dynamicLowRes = false;
  pt.renderToCanvas = false;
  if (cfg.frameBudget) { pt.adaptiveFrameBudget = false; pt.frameBudget = cfg.frameBudget; }
  const t1 = performance.now();
  pt.setScene(scene, cam);
  report.setSceneMs = Math.round(performance.now() - t1);
  if (cfg.denoise !== 'off') {
    const { initUNetFromURL } = await import('oidn-webgpu');
    const d = new OIDNDenoiser({ initUNetFromURL, auxWeightsUrl: WEIGHTS[cfg.weights] ?? WEIGHTS.aux, colorWeightsUrl: WEIGHTS.color, useAuxiliaryBuffers: cfg.weights !== 'color' });
    d.addEventListener('error', (e) => console.error('[ptGpu] denoiser', e.error));
    pt.setDenoiser(d);
    G.denoiser = d;
  }
  G.pt = pt;

  // post: PT output (linear HDR) → bloom → tone map + sRGB (renderOutput) → vignette
  const post = new (THREE.RenderPipeline ?? THREE.PostProcessing)(renderer);
  const srcTex = new THREE.Texture();
  const src = texNode(srcTex);
  const bloomPass = bloom(src, cfg.bloom, cfg.bloomRadius, cfg.bloomThreshold);
  const uVig = uniform(cfg.vignette);
  const uBloomOn = uniform(cfg.bloom > 0 ? 1 : 0);
  const combined = src.add(bloomPass.mul(uBloomOn));
  const d = uv().sub(0.5).mul(vec2(W / H, 1));
  const vig = float(1).sub(uVig.mul(smoothstep(0.25, 0.95, length(d).mul(1.1))));
  post.outputNode = vec4(combined.rgb.mul(vig), 1);
  post.outputColorTransform = true;
  G.post = { post, srcTex, src, bloomPass, uVig, uBloomOn };
  G.cfg = cfg;
  report.ptMeshes = scene.children.filter((c) => c.isMesh).length;
  report.backend = 'webgpu';
  G.report = report;
  return report;
}

function present(useDenoised = true) {
  const { pt, post } = G;
  const tex = (useDenoised && G.denoiser?.texture) || pt.target;
  post.src.value = tex;
  post.post.render();
}

async function grab() {
  // read back through a render target (a WebGPU canvas is not preserved after presentation)
  const { renderer, post } = G;
  const W = renderer.domElement.width, H = renderer.domElement.height;
  if (!G.grabRT || G.grabRT.width !== W) {
    G.grabRT = new THREE.RenderTarget(W, H, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace });
  }
  renderer.setRenderTarget(G.grabRT);
  post.post.render();
  renderer.setRenderTarget(null);
  const px = await renderer.readRenderTargetPixelsAsync(G.grabRT, 0, 0, W, H);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  // WebGPU render targets are top-down already
  img.data.set(px.subarray(0, W * H * 4));
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

export async function renderGpu({ spp = 256, maxMs = 180000, checkpoints = [], waitDenoise = true, perFrame = 1 } = {}) {
  const { pt } = G;
  const shots = {};
  const cps = [...new Set(checkpoints)].sort((a, b) => a - b);
  pt.maxSamples = spp;
  let compileMs = 0;
  const tc = performance.now();
  while (pt.compiling) { pt.renderSample(); await nextFrame(); }
  compileMs = performance.now() - tc;
  const t0 = performance.now();
  const marks = [];
  let counts = { min: 0, avg: 0 };
  let frames = 0;
  while (performance.now() - t0 < maxMs) {
    for (let k = 0; k < perFrame; k++) pt.renderSample();
    frames++;
    await nextFrame();
    if (frames % 4 === 0 || cps.length) {
      counts = await pt.getSampleCountsAsync();
      if (cps.length && counts.min >= cps[0]) {
        const at = cps.shift();
        marks.push({ spp: at, ms: Math.round(performance.now() - t0) });
        present(false);
        shots[`raw_${at}`] = await grab();
      }
      if (counts.min >= spp) break;
    }
  }
  const renderMs = performance.now() - t0;
  let denoiseMs = 0;
  if (G.denoiser && waitDenoise) {
    const td = performance.now();
    while (!G.denoiser.complete && performance.now() - td < 60000) { pt.renderSample(); await nextFrame(); }
    denoiseMs = performance.now() - td;
    present(true);
    shots[`oidn_${spp}`] = await grab();
  }
  present(false);
  shots.final = await grab();
  return { compileMs: Math.round(compileMs), samples: counts, renderMs: Math.round(renderMs), msPerSample: +(renderMs / Math.max(1e-6, counts.avg || spp)).toFixed(2), denoiseMs: Math.round(denoiseMs), frames, frameTime: pt.frameTime, marks, shots };
}

export async function captureGpu({ denoised = true } = {}) {
  present(denoised);
  return grab();
}

export function setPostGpu(p = {}) {
  const { renderer, post } = G;
  if (p.exposure != null) renderer.toneMappingExposure = p.exposure;
  if (p.toneMapping) renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping }[p.toneMapping];
  if (p.bloom != null) { post.bloomPass.strength.value = p.bloom; post.uBloomOn.value = p.bloom > 0 ? 1 : 0; }
  if (p.bloomThreshold != null) post.bloomPass.threshold.value = p.bloomThreshold;
  if (p.bloomRadius != null) post.bloomPass.radius.value = p.bloomRadius;
  if (p.vignette != null) post.uVig.value = p.vignette;
  post.post.needsUpdate = true;
}

export function gpuReport() { return G.report; }

export function disposeGpu() {
  try { G.pt?.dispose(); } catch { /* */ }
  try { G.post?.post.dispose(); } catch { /* */ }
  try { G.renderer?.dispose(); } catch { /* */ }
  G.pt = null; G.post = null; G.renderer = null; G.denoiser = null;
}
