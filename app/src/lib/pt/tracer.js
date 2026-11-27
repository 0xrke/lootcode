// Path-traced stills (photoreal plan WP5): the offline tracer.
//
// WebGPUPathTracer (wavefront — never the megakernel, never the WebGL backend) + OIDN (self-hosted weights in
// /oidn/, aux albedo + normal buffers) + the raster's own photo post: bloom (UnrealBloom-equivalent, on the
// linear HDR image), ACES Filmic at the raster's exposure, sRGB, then the finish vignette (display-referred,
// same curve as the raster finish passes). Port of the PT spike's ptGpu.js.
//
//   const t = await createTracer({ width: 1200, height: 1600 });
//   await t.setScene(scene, camera, { exposure, bloom, vignette, env });
//   const res = await t.render({ spp: 64 });       // → { canvas (full res, sRGB), timings }
//   t.dispose();
//
// Browser only (WebGPU). Plain ES module: three, three-gpu-pathtracer, oidn-webgpu.
import * as THREE from 'three/webgpu';
import { texture as texNode, uniform, uv, vec2, vec4, smoothstep, length, float, mix, renderOutput } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { WebGPUPathTracer, OIDNDenoiser } from 'three-gpu-pathtracer/webgpu';
import { GradientEquirectTexture } from 'three-gpu-pathtracer';

/** Self-hosted OIDN weights (app/public/oidn, see README there). */
export const OIDN_WEIGHTS = {
  aux: '/oidn/rt_hdr_alb_nrm.tza',
  color: '/oidn/rt_hdr.tza',
};

export const TRACER_DEFAULTS = {
  maxBounces: 10,          // PLAN WP5: 8–12
  filterGlossy: 1,         // filterGlossyFactor
  clampIndirect: 10,
  clampDirect: 0,
  denoise: true,
  frameBudget: 8e6,        // GPU work per renderSample() (wavefront pixel-bounces); fixed, not adaptive
};

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

export function webgpuAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

/**
 * @param {{width:number, height:number, canvas?:HTMLCanvasElement} & Partial<typeof TRACER_DEFAULTS>} o
 */
export async function createTracer(o) {
  if (!webgpuAvailable()) throw new Error('WebGPU not available (path-traced stills need it)');
  const cfg = { ...TRACER_DEFAULTS, ...o };
  const W = cfg.width, H = cfg.height;
  const canvas = cfg.canvas ?? document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, trackTimestamp: true });
  await renderer.init();
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  let pt = null, denoiser = null, post = null, grabRT = null, scene = null, envTex = null;

  function buildPost({ bloom: b, vignette }) {
    const srcTex = new THREE.Texture();
    const src = texNode(srcTex);
    const bloomPass = bloom(src, b?.strength ?? 0, b?.radius ?? 0, b?.threshold ?? 1);
    const uBloomOn = uniform(b && b.strength > 0 ? 1 : 0);
    const uVig = uniform(vignette ?? 0);
    const hdr = src.add(bloomPass.mul(uBloomOn));
    // display-referred, like the raster finish pass: c *= mix(1 - vignette, 1, smoothstep(.95, .25, |d| * 1.25))
    const aspect = W / H;
    const d = uv().sub(0.5).mul(vec2(aspect, 1)).div(Math.max(aspect, 1));
    const v = smoothstep(0.95, 0.25, length(d).mul(1.25));
    const out = renderOutput(hdr, THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace);
    const pipe = new (THREE.RenderPipeline ?? THREE.PostProcessing)(renderer);
    pipe.outputNode = vec4(out.rgb.mul(mix(float(1).sub(uVig), float(1), v)), 1);
    pipe.outputColorTransform = false;
    return { pipe, src, srcTex, bloomPass, uBloomOn, uVig };
  }

  function present(useDenoised) {
    const tex = (useDenoised && denoiser?.texture) || pt.target;
    post.src.value = tex;
    post.pipe.render();
  }

  async function grab(useDenoised) {
    // a WebGPU canvas is not preserved after presentation → render the post into an 8-bit target and read it
    if (!grabRT) grabRT = new THREE.RenderTarget(W, H, { type: THREE.UnsignedByteType });
    renderer.setRenderTarget(grabRT);
    present(useDenoised);
    renderer.setRenderTarget(null);
    const px = await renderer.readRenderTargetPixelsAsync(grabRT, 0, 0, W, H);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const img = g.createImageData(W, H);
    img.data.set(px.subarray(0, W * H * 4)); // WebGPU targets are top-down
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    g.putImageData(img, 0, 0);
    return c;
  }

  function disposeScene() {
    try { pt?.dispose(); } catch { /* ignore */ }
    try { post?.pipe.dispose(); } catch { /* ignore */ }
    try { envTex?.dispose(); } catch { /* ignore */ }
    pt = null; post = null; denoiser = null; envTex = null;
    if (scene) {
      scene.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
      scene = null;
    }
  }

  return {
    renderer,
    canvas,
    width: W,
    height: H,
    /**
     * @param {THREE.Scene} s  flattened scene (lib/pt/flatten.js)
     * @param {THREE.Camera} camera  a PerspectiveCamera (or PhysicalCamera) at the still pose, aspect W/H
     * @param {{exposure:number, bloom?:{strength:number,radius:number,threshold:number}|null, vignette?:number,
     *          hemi?:{sky:THREE.Color, ground:THREE.Color, intensity:number}|null, background?:number}} look
     */
    async setScene(s, camera, look) {
      disposeScene();
      scene = s;
      renderer.toneMappingExposure = look.exposure;
      scene.background = new THREE.Color(look.background ?? 0x050409);
      if (look.hemi) {
        // three's HemisphereLight: diffuse = albedo · colour · I / π; a uniform env of radiance L gives albedo · L
        const g = new GradientEquirectTexture(64);
        g.topColor.copy(look.hemi.sky).multiplyScalar(look.hemi.intensity / Math.PI);
        g.bottomColor.copy(look.hemi.ground).multiplyScalar(look.hemi.intensity / Math.PI);
        g.exponent = 1;
        g.update();
        scene.environment = g;
        envTex = g;
      }
      pt = new WebGPUPathTracer(renderer);
      pt.maxBounces = cfg.maxBounces;
      pt.filterGlossyFactor = cfg.filterGlossy;
      pt.clampIndirect = cfg.clampIndirect;
      pt.clampDirect = cfg.clampDirect;
      pt.renderDelay = 0; pt.fadeDuration = 0; pt.minSamples = 1;
      pt.dynamicLowRes = false;
      pt.renderToCanvas = false;
      if (cfg.frameBudget) { pt.adaptiveFrameBudget = false; pt.frameBudget = cfg.frameBudget; }
      const t0 = performance.now();
      pt.setScene(scene, camera);
      const setSceneMs = performance.now() - t0;
      if (cfg.denoise) {
        const { initUNetFromURL } = await import('oidn-webgpu');
        denoiser = new OIDNDenoiser({ initUNetFromURL, auxWeightsUrl: OIDN_WEIGHTS.aux, colorWeightsUrl: OIDN_WEIGHTS.color, useAuxiliaryBuffers: true });
        denoiser.addEventListener('error', (e) => console.error('[pt] denoiser', e.error));
        pt.setDenoiser(denoiser);
      }
      post = buildPost(look);
      return { setSceneMs: Math.round(setSceneMs) };
    },

    /**
     * Accumulate `spp` samples per pixel, then denoise. Returns the final sRGB canvas (W×H) and timings.
     * @param {{spp?:number, maxMs?:number, raw?:boolean, onProgress?:(p:{samples:number})=>void}} [o]
     */
    async render({ spp = 64, maxMs = 120000, raw = false, onProgress } = {}) {
      pt.maxSamples = spp;
      const tc = performance.now();
      while (pt.compiling) { pt.renderSample(); await nextFrame(); }
      const compileMs = performance.now() - tc;
      const t0 = performance.now();
      let counts = { min: 0, avg: 0 };
      let frames = 0;
      while (performance.now() - t0 < maxMs) {
        pt.renderSample();
        frames++;
        await nextFrame();
        if (frames % 4 === 0) {
          counts = await pt.getSampleCountsAsync();
          onProgress?.({ samples: counts.avg });
          if (counts.min >= spp) break;
        }
      }
      const renderMs = performance.now() - t0;
      let denoiseMs = 0;
      const rawCanvas = raw || !denoiser ? await grab(false) : null;
      if (denoiser) {
        const td = performance.now();
        while (!denoiser.complete && performance.now() - td < 60000) { pt.renderSample(); await nextFrame(); }
        denoiseMs = performance.now() - td;
      }
      const out = denoiser ? await grab(true) : rawCanvas;
      return {
        canvas: out, rawCanvas,
        stats: { compileMs: Math.round(compileMs), samples: +(counts.avg || 0).toFixed(1), minSamples: counts.min, renderMs: Math.round(renderMs), denoiseMs: Math.round(denoiseMs), frames },
      };
    },

    dispose() {
      disposeScene();
      try { grabRT?.dispose(); } catch { /* ignore */ }
      try { renderer.dispose(); } catch { /* ignore */ }
    },
  };
}
