// /dev/lab/photo runtime integration: applies the shared photo pipeline (src/vendor/photo) to an UNMODIFIED
// claw or gacha embed mounted with debug: true. This is the reference for the WP2 (claw) / WP3 (gacha)
// integrations: every step below maps to one integration step in src/vendor/photo/README.md.
//
//   const report = await applyPhoto({ kind, api, scene, camera, renderer }, { quality, neon, materials });
//
// Lab only (dev page, not shipped): it reaches into the embeds' debug handles instead of editing them.
import * as THREE from 'three';
import {
  PHOTO_POST, PHOTO_POST_GACHA, DITHER_GLSL, CARD_PRESETS, PHOTO_QUALITY, createPhotoHall, captureCardEnv,
  captureInteriorProbe, assignEnv, loadImperfectionMaps, layerPatch, emissiveFalloff, createNeonAreaLights,
  createFloorLineLights, addSMAA,
} from '@/vendor/photo/index.js';

const matsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []);
const RIG = /^claw-(rig|trolley|bridge|cable)$/;
const underRig = (o) => { for (let p = o; p; p = p.parent) if (RIG.test(p.name || '')) return true; return false; };
const isBallMesh = (o) => { for (let p = o; p; p = p.parent) if (/^ball-|capsule/i.test(p.name || '')) return true; return false; };

/** Material classes (same rules as the materials spike's E.classify). */
function classify(root) {
  const out = { lacquer: new Set(), chrome: new Set(), satin: new Set(), glass: new Set(), plastic: new Set(), balls: new Set(), badge: new Set() };
  root.traverse((o) => {
    for (const m of matsOf(o)) {
      if (!m.isMeshStandardMaterial) continue;
      const n = (m.name || '').toLowerCase();
      if (isBallMesh(o) || /capsule/.test(n)) { out.balls.add(m); continue; }
      // the claw's glass panes are boxes with a material per face: the thin edge faces (opacity .55) are glass
      // too (as plastic they kept 0.6 punctual specular → pinpoint glints on the pane edges)
      if (/^glass-/.test(o.name || '') && m.transparent) { out.glass.add(m); continue; }
      if (/glassrefl/.test(n) || (m.transparent && m.opacity < 0.5)) { out.glass.add(m); continue; }
      if (/badge|pricelabel|sticker/.test(n)) { out.badge.add(m); continue; }
      if (/^paint/.test(n)) { out.lacquer.add(m); continue; }
      if (/^chrome$|chromehandle|chromecoin|embedaccent|claw-chrome/.test(n)) { out.chrome.add(m); continue; }
      if (/satin|zinc|steel|door|cavity|rail|motor|claw-satin/.test(n)) { out.satin.add(m); continue; }
      if (m.metalness >= 0.75) { (m.roughness <= 0.16 && m.color.getHSL({}).l > 0.2 ? out.chrome : out.satin).add(m); continue; }
      if ((m.clearcoat ?? 0) > 0.2 && m.metalness < 0.3 && !m.transparent) { out.lacquer.add(m); continue; }
      out.plastic.add(m);
    }
  });
  return out;
}

/** The claw's neon posts, clustered from the merged 'neon-tubes' geometry (cabinet-group space). */
function clawNeonPosts(neon) {
  const pos = neon.geometry.attributes.position, col = neon.geometry.attributes.color;
  const v = new THREE.Vector3();
  const vert = new Map();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = `${Math.round(v.x * 10)}|${Math.round(v.z * 10)}`;
    let c = vert.get(key);
    if (!c) vert.set(key, (c = { x: 0, z: 0, n: 0, y0: 1e9, y1: -1e9, r: 0, g: 0, b: 0 }));
    c.x += v.x; c.z += v.z; c.n++; c.y0 = Math.min(c.y0, v.y); c.y1 = Math.max(c.y1, v.y);
    if (col) { c.r += col.getX(i); c.g += col.getY(i); c.b += col.getZ(i); }
  }
  const best = new Map();
  for (const c of vert.values()) {
    const x = c.x / c.n, z = c.z / c.n;
    if (c.n < 40 || c.y1 - c.y0 < 0.25 || Math.abs(x) < 0.4) continue;
    const k2 = `${Math.sign(x)}|${Math.sign(z)}`;
    if (!best.has(k2) || best.get(k2).n < c.n) best.set(k2, { ...c, x, z });
  }
  return [...best.values()].map((c) => ({ x: c.x, z: c.z, y0: c.y0, y1: c.y1, color: new THREE.Color(c.r / c.n, c.g / c.n, c.b / c.n) }));
}

/** Claw FinishShader with the grain replaced by the 1-LSB dither (WP2 edits the real shader source). */
function patchClawFinish(composer) {
  const fin = composer?.passes.find((p) => p.uniforms?.uGrain && p.uniforms?.uVignette);
  if (!fin || fin.material.userData.photoDither) return !!fin;
  fin.material.fragmentShader = /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette, uGrain, uTime, uAspect;
    varying vec2 vUv;
    ${DITHER_GLSL}
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
      float v = smoothstep(0.95, 0.25, length(d) * 1.25);
      c.rgb *= mix(1.0 - uVignette, 1.0, v);
      c.rgb = photoDither(c.rgb, uTime);
      gl_FragColor = c;
    }`;
  fin.material.userData.photoDither = true;
  fin.material.needsUpdate = true;
  return true;
}

/**
 * @param {{kind:'claw'|'gacha', api:any, scene:THREE.Scene, camera:THREE.PerspectiveCamera, renderer:THREE.WebGLRenderer}} ctx
 * @param {{quality?:'high'|'medium'|'low', neon?:'rect10'|'rect4'|'lines'|'off'|'auto', neonK?:number, materials?:boolean, texBase?:string}} [opts]
 */
export async function applyPhoto(ctx, opts = {}) {
  const { kind, api, scene, camera, renderer } = ctx;
  const claw = kind === 'claw';
  const quality = PHOTO_QUALITY[opts.quality] ? opts.quality : 'high';
  const Q = PHOTO_QUALITY[quality];
  const report = { kind, quality };
  const root = scene.getObjectByName(claw ? 'machine-root' : 'gachaRig');
  if (!root) throw new Error('machine root not found');

  // 1. hall: hide the embed's arcadeKit hall (its lights go dark with it), build the photo hall ----------
  const oldHall = scene.getObjectByName('arcade-hall');
  const floorY = oldHall ? oldHall.getWorldPosition(new THREE.Vector3()).y : claw ? 0 : -0.8;
  if (oldHall) oldHall.visible = false;
  const hall = await createPhotoHall({
    renderer, scene, camera, quality, floorY,
    assetBase: claw ? '/machines/claw/' : '/machines/gacha/assets/',
    footprint: claw ? { w: 0.92, d: 0.86 } : { w: 0.46, d: 0.42 },
    colors: {},
  });
  report.floorY = floorY;

  // 2. post ---------------------------------------------------------------------------------------------
  const post = claw ? PHOTO_POST : PHOTO_POST_GACHA;
  renderer.toneMapping = post.toneMapping;
  renderer.toneMappingExposure = post.exposure;
  const env = claw ? api.debug.env : null;
  const stage = claw ? null : api._debug.stage;
  let smaa = null;
  const dom = renderer.domElement;
  const prFor = () => Math.min(window.devicePixelRatio || 1, Q.prCap);
  if (claw) {
    env.setPost({ bloomStrength: post.bloom.strength, bloomRadius: post.bloom.radius, bloomThreshold: post.bloom.threshold, vignette: post.vignette, grain: post.grain });
    report.dither = patchClawFinish(env.composer);
    // pixel-ratio cap per tier (the claw's environment caps high at 1.5; WP0/WP2 raise it to 2)
    const origResize = env.resize.bind(env);
    env.resize = (w, h) => {
      origResize(w, h);
      const pr = prFor();
      renderer.setPixelRatio(pr);
      renderer.setSize(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)), false);
      if (env.composer) { env.composer.setPixelRatio(pr); env.composer.setSize(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h))); }
    };
    env.resize(dom.clientWidth || window.innerWidth, dom.clientHeight || window.innerHeight);
    smaa = addSMAA(env.composer, renderer);
  } else {
    stage.setAdaptiveResolution?.(false);   // deterministic acceptance shots / perf
    stage.setExposure(post.exposure);
    stage.setBloom({ ...post.bloom });
    if (stage.shadowLight) { stage.shadowLight.intensity = 0; stage.shadowLight.castShadow = false; }  // weak dir light → 0
  }
  let lastPost = null;
  const gachaPost = () => {
    const p = stage.post;
    if (!p || p === lastPost) return;
    lastPost = p;
    if (p.gtao) p.gtao.enabled = false;               // GTAO off (halos around the capsules)
    p.finish.uniforms.vignette.value = post.vignette;
    p.finish.uniforms.grain.value = post.grain;        // the gacha finish already dithers
    stage.setBloom({ ...post.bloom });
    smaa = addSMAA(p.composer, renderer);
  };
  if (!claw) gachaPost();

  // 3. rig: interior fills off, fake light decals off ----------------------------------------------------
  let spillK = Q.neonSpill > 0 ? 1 : 0;   // medium/low: the cabinet's own neon-spill points (0.9 × chase) come back
  if (claw) {
    for (const l of env.lights.fills) { l.intensity = 0; l.userData.baseIntensity = 0; }
    root.traverse((o) => { if (o.name === 'underglow-spill' || o.name === 'glass-streaks') o.visible = false; });
  } else {
    root.traverse((o) => matsOf(o).forEach((m) => {
      if (m.uniforms?.uTint) { m.uniforms.uTint.value.set('#0c110e'); m.uniforms.uEdgeTint.value.set('#020403'); }
    }));
  }

  // 4. reflection env: card env (machine hidden) assigned explicitly; claw interior probe ------------------
  const cardEnv = captureCardEnv({ renderer, scene, hide: [root], preset: claw ? CARD_PRESETS.claw : CARD_PRESETS.gacha, size: Q.env });
  hall.setEnvironment(cardEnv);
  const backPrint = (o) => o.name === 'backdrop-print';
  report.cardEnv = assignEnv(root, cardEnv, {
    intensity: 1,
    filter: (m, mesh) => !(claw && (underRig(mesh) || isBallMesh(mesh) || backPrint(mesh))),
  });
  if (!claw) api._debug.machine?.setEnvironment?.(cardEnv);   // the globe's reflection layers (near/far, × 1)
  let probe = null;
  if (claw) {
    probe = captureInteriorProbe({ renderer, scene, root, size: Q.probe });
    report.probe = assignEnv(root, probe, { intensity: 1, filter: (m, mesh) => underRig(mesh) || isBallMesh(mesh) || backPrint(mesh) });
  }

  // 5. materials (the r3 lookdev recipe; WP2/WP3 move this into the machines) ------------------------------
  if (opts.materials !== false) {
    const T = await loadImperfectionMaps(opts.texBase || '/machines/shared/tex/');
    const C = classify(root);
    if (claw) {
      // lacquer: no sheen (navy read grey/dusty), no orange-peel clearcoat normal (read as crumpled foil)
      root.traverse((o) => matsOf(o).forEach((m) => {
        if (!m.isMeshPhysicalMaterial || isBallMesh(o)) return;
        if (m.sheen > 0) m.sheen = 0;
        if (m.clearcoatNormalMap) m.clearcoatNormalScale.set(0, 0);
      }));
    }
    for (const m of C.chrome) { m.metalness = 1; m.color.setRGB(0.93, 0.93, 0.94); m.roughness = Math.max(Math.min(m.roughness, 0.07), 0.05); }
    for (const m of C.lacquer) layerPatch(m, { imp: T.paint, scale: 2.0, r: [0.85, 0.5], c: [0.55, 1.6], ds: 0.5, dsc: 0 });
    for (const m of C.glass) layerPatch(m, { imp: T.fingerprints, scale: 3.5, r: [1, 5], ds: 0, dsc: 0, imp2: T.smear, scale2: 1.6, o: 0.03 });
    // chrome ds 0 (PLAN says 0.1): at roughness 0.07 even 0.1 × the hall rim spot (22.4) is a saturated pinpoint
    // that bloom turns into an orb on the claw's front-right post (impl/wp1 glint probe). The card env alone
    // gives chrome its broad highlights. Recommended for WP2/WP3.
    for (const m of C.chrome) layerPatch(m, { imp: T.scratches, scale: claw ? 6 : 8, r: [1, 3], ds: 0, dsc: 0 });
    for (const m of C.satin) layerPatch(m, { ds: 0.15, dsc: 0 });
    for (const m of C.badge) layerPatch(m, { ds: 0.5, dsc: 0 });
    for (const m of C.plastic) {
      const desk = claw && m.color?.getHexString() === '17161d';
      if (desk) { m.bumpMap = null; m.roughness = 0.5; layerPatch(m, { imp: T.desk, scale: 3, r: [0.75, 0.5], ds: 0.6, dsc: 0.6 }); }
      else layerPatch(m, { ds: 0.6, dsc: 0.6 });
    }
    for (const m of C.balls) {
      if (claw && !m.transparent && !(m.metalness > 0.5)) {
        m.roughness = 0.22;
        if (m.clearcoat) { m.clearcoat = 0.6; m.clearcoatRoughness = 0.06; }
      }
      layerPatch(m, { imp: T.ball, scale: claw ? 0.15 : 2.5, r: [0.7, 0.8], c: [0.6, 1.2], ds: 0.35, dsc: 0 });
    }
    if (claw) {
      // marquee bulbs: glass bulbs with a hot core (were flat unlit discs)
      const bulbs = root.getObjectByName('marquee-bulbs');
      if (bulbs) {
        const bm = new THREE.MeshPhysicalMaterial({ color: 0x080808, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, emissive: 0xffffff, emissiveIntensity: 1, envMap: cardEnv });
        emissiveFalloff(bm, { rim: 0.12, core: 1.25, pow: 2.2, vertexColor: true });
        bulbs.material = bm;
        bulbs.geometry = new THREE.SphereGeometry(0.0105, 24, 16);
      }
      const neon = root.getObjectByName('neon-tubes');
      if (neon) emissiveFalloff(neon.material, { rim: 0.35, core: 1.0, pow: 1.6 });
    }
    report.classes = Object.fromEntries(Object.entries(C).map(([k, v]) => [k, v.size]));
  }

  // 6. neon as light (claw, high tier): RectAreaLights or floor-only line lights ---------------------------
  let neonLights = null, lineLights = null;
  const neonMesh = claw ? root.getObjectByName('neon-tubes') : null;
  // high tier → floor-only line lights: 4 RectAreaLights measured +1.48…1.65 ms at pr 2 (M4 Max), at/over the
  // +1.5 ms budget, while the line lights cost ≈ +0.1…0.5 ms and give the m2 floor streaks (PLAN WP1.7 fallback)
  const neonMode = opts.neon && opts.neon !== 'auto' ? opts.neon : Q.areaLights ? 'lines' : 'off';
  if (claw && neonMesh && neonMode !== 'off') {
    const cab = root.getObjectByName('cabinet') || neonMesh.parent;
    const posts = clawNeonPosts(neonMesh);
    const seg = (t) => ({ a: [t.x, t.y0, t.z], b: [t.x, t.y1, t.z], color: t.color });
    if (neonMode === 'rect10' || neonMode === 'rect4') {
      const segs = neonMode === 'rect10'
        ? posts.map((t) => ({ ...seg(t), sides: ['in', 'front'] }))
        // ≤ 4 rects: one per post, front posts face the camera side (floor streaks), back posts face in
        : posts.map((t) => ({ ...seg(t), sides: [t.z > 0 ? 'front' : 'in'] }));
      const fr = posts.filter((t) => t.z > 0);
      if (neonMode === 'rect10' && fr.length === 2) {
        const xs = Math.abs(fr[0].x), yT = fr[0].y1 - 0.075, z = fr[0].z;
        const c = fr[0].color.clone().lerp(fr[1].color, 0.5);
        segs.push({ a: [-xs, yT, z], b: [xs, yT, z], color: c, sides: ['front', 'down'] });
      }
      neonLights = createNeonAreaLights(cab, segs, { width: 0.012 });
      report.neon = { mode: neonMode, rects: neonLights.lights.length };
    } else if (neonMode === 'lines') {
      cab.updateWorldMatrix(true, false);
      const w = (p) => new THREE.Vector3(...p).applyMatrix4(cab.matrixWorld);
      const segs = posts.map((t) => ({ a: w([t.x, t.y0, t.z]), b: w([t.x, t.y1, t.z]), color: t.color }));
      lineLights = createFloorLineLights(hall.floor.material, segs, { max: 4 });
      report.neon = { mode: 'lines', segments: segs.length };
    }
    if (Q.neonSpill === 0 || neonLights || lineLights) spillK = 0;
  }
  const neonK = opts.neonK ?? 2;

  // 7. per frame: hall tick (one floor reflection per frame), neon gain follows the cabinet's chase --------
  let last = performance.now();
  const perFrame = () => {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)) || 1 / 60;
    last = now;
    hall.update(dt);
    if (neonMesh) {
      const g = neonMesh.material.color.r * neonK;      // NEON_GAIN · chase k, × neonK (r3: 2)
      neonLights?.setGain(g);
      lineLights?.setGain(g);
      if (spillK !== 1) root.traverse((o) => { if (o.name === 'neon-spill') o.intensity *= spillK; });
    }
    if (!claw) gachaPost();
  };
  if (claw) {
    const orig = env.render.bind(env);
    env.render = () => { perFrame(); orig(); };
  } else {
    const orig = stage.render.bind(stage);
    stage.render = (dt) => { perFrame(); orig(dt); };
  }
  scene.traverse((o) => matsOf(o).forEach((m) => { m.needsUpdate = true; }));
  report.smaa = !!smaa;
  report.pr = renderer.getPixelRatio();
  return { report, hall, cardEnv, probe, neonLights, lineLights };
}
