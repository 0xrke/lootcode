// ─────────────────────────────────────────────────────────────────────────────
// Post-processing chain (EffectComposer):
//   RenderPass (HalfFloat, MSAA×4)
//   → GTAO (contact occlusion; transparent glass excluded from its G-buffer)
//   → Bokeh (depth of field; only while setFocus({enabled:true}))
//   → UnrealBloom (high threshold: only real highlights glow)
//   → OutputPass (tone mapping + sRGB)
//   → Finish (subtle lens vignette + dithering against banding in the blurred backdrop)
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { ALPHA_OUT_GLSL } from '../../photo/post.js';   // look v2: transparent-canvas output

export const BLOOM_DEFAULTS = { strength: 0.12, radius: 0.4, threshold: 2.2 };
export const FOCUS_DEFAULTS = { aperture: 0.012, maxblur: 0.008 };

const AO_PARAMS = {
  radius: 0.07,           // metres — capsule radius is 0.025
  distanceExponent: 1.6,
  thickness: 0.05,
  distanceFallOff: 1.0,
  scale: 1.15,
  samples: 16,
  screenSpaceRadius: false,
};
const PD_PARAMS = { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1, rings: 2, samples: 16 };

/**
 * GTAO that ignores transparent surfaces (the glass globe is transparent + depthWrite:false
 * and must not hide the capsules behind it) and anything flagged `userData.noAO`.
 * AO may run at a reduced resolution (aoScale) — it is a soft, low-frequency effect.
 */
class StageGTAOPass extends GTAOPass {
  constructor(scene, camera, w, h, aoScale) {
    super(scene, camera, Math.max(1, Math.round(w * aoScale)), Math.max(1, Math.round(h * aoScale)), undefined, AO_PARAMS, PD_PARAMS);
    this.aoScale = aoScale;
  }
  setSize(w, h) {
    super.setSize(Math.max(1, Math.round(w * this.aoScale)), Math.max(1, Math.round(h * this.aoScale)));
  }
  _overrideVisibility() {
    super._overrideVisibility();
    const cache = this._visibilityCache;
    this.scene.traverseVisible((o) => {
      if (!o.isMesh && !o.isSprite) return;
      const m = o.material;
      const skip = o.userData.noAO || o.isSprite || (Array.isArray(m) ? m.every(isTransparent) : isTransparent(m));
      if (skip) { o.visible = false; cache.push(o); }
    });
  }
}
const isTransparent = (m) => !m || (m.transparent && !m.depthWrite) || (m.transparent && m.opacity < 0.5) || m.visible === false;

/**
 * Bokeh whose depth pre-pass sees only opaque geometry: glass (transparent, depthWrite:false),
 * `userData.noAO` set dressing (the backdrop → stays at the cleared "far" depth = max blur) and
 * the scene background (it would write colour into the packed-depth target) are left out.
 */
class StageBokehPass extends BokehPass {
  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    const scene = this.scene;
    const hidden = [];
    scene.traverseVisible((o) => {
      if (!o.isMesh && !o.isSprite && !o.isPoints) return;
      const m = o.material;
      if (o.userData.noAO || o.isSprite || o.isPoints || (Array.isArray(m) ? m.every(isTransparent) : isTransparent(m))) hidden.push(o);
    });
    for (const o of hidden) o.visible = false;
    const bg = scene.background;
    scene.background = null;
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      scene.background = bg;
      for (const o of hidden) o.visible = true;
    }
  }
}

const FinishShader = {
  name: 'StageFinishShader',
  uniforms: {
    tDiffuse: { value: null },
    vignette: { value: 0.22 },
    grain: { value: 0 },
    // photoreal fix round 1: lifted black (display-referred), e.g. #06040a: c = lift + c·(1 − lift). The night
    // references never sit at true #000; a slightly violet floor reads like a real sensor's toe. Default 0 = off.
    lift: { value: new THREE.Color(0, 0, 0) },
    aspect: { value: 1.5 },
    time: { value: 0 },
    alphaOut: { value: 0 },   // look v2: 1 = transparent canvas (bg 'off' / 'void')
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float vignette;
    uniform float grain;
    uniform vec3 lift;
    uniform float aspect;
    uniform float time;
    uniform float alphaOut;
    varying vec2 vUv;
    float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
    ${ALPHA_OUT_GLSL}
    void main() {
      vec4 c = texture2D( tDiffuse, vUv );
      // natural (cos^4-like) lens fall-off, elliptical to the frame
      vec2 d = ( vUv - 0.5 ) * vec2( aspect, 1.0 ) / sqrt( aspect * aspect + 1.0 ) * 2.0;
      float r2 = dot( d, d );
      // look v2: no vignette on a transparent canvas; the black lift is premultiplied (only where something was drawn)
      c.rgb *= 1.0 - vignette * ( 1.0 - alphaOut ) * smoothstep( 0.15, 1.0, r2 );
      c.rgb = lift * mix( 1.0, clamp( c.a, 0.0, 1.0 ), alphaOut ) + c.rgb * ( 1.0 - lift );
      // triangular dither, ±1 LSB of an 8-bit display
      vec2 p = gl_FragCoord.xy + fract( time ) * 61.0;
      float n = hash( p ) + hash( p + 17.13 ) - 1.0;
      c.rgb += n / 255.0;
      // optional film grain (luma-weighted, strongest in the mid-tones)
      if ( grain > 0.0 ) { float g = hash( p * 0.731 + 3.1 ) - 0.5; float l = dot( c.rgb, vec3( 0.299, 0.587, 0.114 ) ); c.rgb += g * grain * ( 0.35 + l * ( 1.0 - l ) * 2.6 ); }
      gl_FragColor = photoAlphaOut( c, alphaOut );   // look v2: opaque (alpha 1) or premultiplied transparent
    }`,
};

export function createPost(renderer, scene, camera, { msaa = 4, ao = true, aoScale = 0.5, vignette, grain, lift, transparent = false } = {}) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: msaa });
  rt.texture.name = 'stage.composer.rt';
  const composer = new EffectComposer(renderer, rt);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  let gtao = null;
  if (ao) {
    gtao = new StageGTAOPass(scene, camera, size.x, size.y, aoScale);
    gtao.blendIntensity = 1.0;
    // only the machine/counter area gets AO (keeps the backdrop & far geometry clean)
    gtao.setSceneClipBox(new THREE.Box3(new THREE.Vector3(-1.3, -0.2, -0.9), new THREE.Vector3(1.3, 1.2, 0.9)));
    composer.addPass(gtao);
  }

  const bokeh = new StageBokehPass(scene, camera, { focus: 1.0, ...FOCUS_DEFAULTS });
  bokeh.enabled = false;
  composer.addPass(bokeh);

  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), BLOOM_DEFAULTS.strength, BLOOM_DEFAULTS.radius, BLOOM_DEFAULTS.threshold);
  composer.addPass(bloom);

  const output = new OutputPass();
  composer.addPass(output);

  const finish = new ShaderPass(FinishShader);
  if (vignette !== undefined) finish.uniforms.vignette.value = vignette;
  if (grain !== undefined) finish.uniforms.grain.value = grain;
  if (lift !== undefined) finish.uniforms.lift.value.set(lift);   // photoreal fix round 1 (hex / Color)
  finish.uniforms.alphaOut.value = transparent ? 1 : 0;   // look v2
  composer.addPass(finish);

  return {
    composer, renderPass, gtao, bokeh, bloom, output, finish,
    setSize(w, h, pixelRatio) {
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      finish.uniforms.aspect.value = w / Math.max(1, h);
    },
    // photoreal WP3: optional `knee` = the bright-pass soft knee (UnrealBloom smoothWidth, default 0.01). A wide knee
    // lets a thin neon line bloom in proportion to its pixel coverage; with the hard knee the 1–2 px pedestal strip
    // bloomed only where it covered whole pixels → a row of glowing beads (impl/wp3/probe/_bead*.png)
    setBloom({ strength, radius, threshold, knee = 0.01 }) {
      bloom.strength = strength; bloom.radius = radius; bloom.threshold = threshold;
      bloom.highPassUniforms.smoothWidth.value = knee;
      bloom.enabled = strength > 0;
    },
    setFocus({ enabled, distance, aperture = FOCUS_DEFAULTS.aperture, maxblur = FOCUS_DEFAULTS.maxblur }) {
      bokeh.enabled = !!enabled;
      const u = bokeh.uniforms;
      if (distance !== undefined) u.focus.value = distance;
      u.aperture.value = aperture;
      u.maxblur.value = maxblur;
    },
    /** look v2: transparent canvas output (bg 'off' / 'void'). */
    setTransparent(on) { finish.uniforms.alphaOut.value = on ? 1 : 0; },
    render(dt) {
      finish.uniforms.time.value += dt;
      composer.render(dt);
    },
    dispose() {
      for (const p of composer.passes) p.dispose?.();
      composer.dispose();          // disposes renderTarget1/2 (rt included)
    },
  };
}
