// Photo pipeline: reflection environments.
//
//   const env = captureCardEnv({ renderer, scene, hide: [machineRoot], preset: CARD_PRESETS.claw, size: 512 });
//   assignEnv(machineRoot, env, { intensity: 1, filter: (m, mesh) => … });
//   const probe = captureInteriorProbe({ renderer, scene, root: machineRoot });       // claw only
//   … later: disposeEnv(env)
//
// The "card env" is the hall itself captured sharp from the machine's centre (machine hidden, fog off),
// plus four off-camera "photographer cards" that exist only during the capture: a big warm overhead scrim,
// a magenta strip back-left, a cyan strip back-right and a dim front scrim. They give each glossy part one
// or two broad, shaped highlights (the "fewer highlights" brief) instead of many punctual pinpoints, and the
// reflections show the hall that is actually visible behind the machine.
//
// IMPORTANT (three r187, WebGLRenderer.js ~2747): a MeshStandard/Physical material with envMap === null
// that falls back to scene.environment gets envMapIntensity OVERWRITTEN by scene.environmentIntensity every
// draw. Per-material envMapIntensity only works with an explicit material.envMap — hence assignEnv().
// Plain ES module: three only.
import * as THREE from 'three';

/**
 * Cards in machine-root space (machine centred on the origin facing +Z). Positions use `cy` (capture /
 * look-at height) and `top` (machine top) of the preset: [x, ['cy'|'top', offset], z].
 * Claw: cy 1.2, top 2.15 (floor at y 0). Gacha: cy 0.35, top 0.66 (machine foot at y 0, floor at −0.8).
 */
export const CARD_PRESETS = {
  claw: {
    cy: 1.2, top: 2.15,
    cards: [
      { name: 'overhead-scrim', color: 0xfff0e2, k: 2.2, size: [2.4, 2.0], pos: [0.1, ['top', 1.6], 0] },
      { name: 'magenta-strip', color: 0xff3d9a, k: 7, size: [0.22, 2.6], pos: [-1.9, ['cy', 0.2], -0.9] },
      { name: 'cyan-strip', color: 0x2fb8ff, k: 7, size: [0.22, 2.6], pos: [1.9, ['cy', 0.2], -0.7] },
      { name: 'front-scrim', color: 0xffe9d6, k: 1.0, size: [2.2, 1.4], pos: [0.9, ['cy', 0.6], 3.2] },
    ],
  },
  gacha: {
    cy: 0.35, top: 0.66,
    cards: [
      { name: 'overhead-scrim', color: 0xfff0e2, k: 2.2, size: [2.4, 2.0], pos: [0.1, ['top', 1.6], 0] },
      { name: 'magenta-strip', color: 0xff3d9a, k: 7, size: [0.22, 1.6], pos: [-1.9, ['cy', 0.2], -0.9] },
      { name: 'cyan-strip', color: 0x2fb8ff, k: 7, size: [0.22, 1.6], pos: [1.9, ['cy', 0.2], -0.7] },
      { name: 'front-scrim', color: 0xffe9d6, k: 1.0, size: [2.2, 1.4], pos: [0.9, ['cy', 0.6], 3.2] },
    ],
  },
};

/** Feathered card (WP2): 1 in the middle, smooth falloff to 0 over `soft` (fraction of each half-size) at the edges. */
function softCardTexture(soft) {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  const f = Math.min(Math.max(soft, 0.01), 1);
  const ramp = (u) => { const d = 1 - Math.abs(u * 2 - 1); const t = Math.min(1, d / f); return t * t * (3 - 2 * t); };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = Math.round(255 * ramp((x + 0.5) / N) * ramp((y + 0.5) / N));
    const i = (y * N + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Round feathered card (gacha fix round 2, additive): elliptical radial falloff, 1 in the middle → 0 at the ellipse
 * inscribed in the card, smoothstep over `soft` (fraction of the radius). A rounded softbox / "radial falloff"
 * lightformer: mirror surfaces show a soft blob with no corners instead of a rectangle.
 */
function roundCardTexture(soft) {
  const N = 64;
  const data = new Uint8Array(N * N * 4);
  const f = Math.min(Math.max(soft, 0.01), 1);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = ((x + 0.5) / N) * 2 - 1, w = ((y + 0.5) / N) * 2 - 1;
    const d = 1 - Math.min(1, Math.hypot(u, w));
    const t = Math.min(1, d / f);
    const v = Math.round(255 * t * t * (3 - 2 * t));
    const i = (y * N + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Build the card meshes for a preset (MeshBasic, toneMapped false, fog false, DoubleSide, facing (0, cy, 0)). */
function buildCards(preset, { scale = 1, origin = [0, 0, 0], gain = 1 } = {}) {
  const g = new THREE.Group();
  g.name = 'photo-cards';
  const cy = preset.cy * scale;
  const resolve = (p) => {
    const y = Array.isArray(p[1]) ? preset[p[1][0]] + p[1][1] : p[1];
    return new THREE.Vector3(p[0] * scale + origin[0], y * scale + origin[1], p[2] * scale + origin[2]);
  };
  for (const c of preset.cards) {
    if (!(c.k > 0)) continue;
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(c.color).multiplyScalar(c.k * gain), side: THREE.DoubleSide, fog: false, toneMapped: false });
    // optional `soft` (WP2, additive; default 0 = the hard-edged card as before): feathered edges, the card ADDS
    // light over what is behind it. Near-mirror surfaces (claw front glass, roughness .03) showed the hard
    // card as a grey plate over the dark box; a feathered scrim reads as a light falloff instead.
    // optional `round` (gacha fix round 2, additive): elliptical radial falloff instead of the rectangular feather
    if (c.soft > 0) {
      mat.map = c.round ? roundCardTexture(c.soft) : softCardTexture(c.soft);
      mat.transparent = true;
      mat.blending = THREE.AdditiveBlending;
      mat.depthWrite = false;
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(c.size[0] * scale, c.size[1] * scale), mat);
    m.name = `photo-card-${c.name}`;
    m.position.copy(resolve(c.pos));
    m.lookAt(origin[0], cy + origin[1], origin[2]);
    g.add(m);
  }
  return g;
}

/**
 * Sharp cube capture of `scene` from `center` → PMREM texture. Objects in `hide` are hidden and the fog is
 * off during the capture; `extra` (an Object3D) is added for the capture only.
 * @returns {THREE.Texture}
 */
function capture({ renderer, scene, center, hide = [], extra = null, size = 512, near = 0.05, far = 60 }) {
  const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  const cam = new THREE.CubeCamera(near, far, rt);
  cam.name = 'photo-capture';
  cam.position.set(center[0], center[1], center[2]);
  const vis = hide.map((o) => o.visible);
  hide.forEach((o) => { o.visible = false; });
  const fog = scene.fog;
  scene.fog = null;
  if (extra) scene.add(extra);
  scene.add(cam);
  const prevTarget = renderer.getRenderTarget();
  try {
    cam.updateMatrixWorld(true);
    cam.update(renderer, scene);
  } finally {
    scene.remove(cam);
    if (extra) scene.remove(extra);
    scene.fog = fog;
    hide.forEach((o, i) => { o.visible = vis[i]; });
    renderer.setRenderTarget(prevTarget);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const pmRT = pm.fromCubemap(rt.texture);
  pm.dispose();
  rt.dispose();
  const tex = pmRT.texture;
  tex.name = 'photo-env';
  tex.userData.photoRT = pmRT;
  return tex;
}

/**
 * The card reflection environment.
 * @param {{renderer:THREE.WebGLRenderer, scene:THREE.Scene, center?:number[], hide?:THREE.Object3D[], preset?:any,
 *          size?:number, scale?:number, origin?:number[], gain?:number}} o
 *   center   capture point (default [origin.x, preset.cy * scale + origin.y, origin.z])
 *   hide     objects hidden during the capture (the machine root!)
 *   preset   CARD_PRESETS.claw | .gacha (or a custom { cy, top, cards })
 *   size     cube size: 512 high, 256 medium, 128 low
 *   scale    machine size variant (cards move / grow with the machine)
 * @returns {THREE.Texture} PMREM texture (free it with disposeEnv)
 */
export function captureCardEnv({ renderer, scene, center, hide = [], preset = CARD_PRESETS.claw, size = 512, scale = 1, origin = [0, 0, 0], gain = 1 } = {}) {
  const cards = buildCards(preset, { scale, origin, gain });
  const c = center || [origin[0], preset.cy * scale + origin[1], origin[2]];
  try {
    return capture({ renderer, scene, center: c, hide, extra: cards, size });
  } finally {
    cards.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
  }
}

const INTERIOR_HIDE = /^(claw-(rig|trolley|bridge|cable)|glass-.*)$/;

/**
 * Claw only: a probe inside the glass box (balls, LED strips, back print) for the claw rig, the balls and
 * the smoked back print. The rig and the glass panes are hidden so the probe sees the box, not itself.
 * @param {{renderer:THREE.WebGLRenderer, scene:THREE.Scene, root?:THREE.Object3D, center?:number[], hide?:THREE.Object3D[], size?:number, near?:number, scale?:number}} o
 * @returns {THREE.Texture}
 */
export function captureInteriorProbe({ renderer, scene, root, center, hide, size = 256, near = 0.02, scale = 1 } = {}) {
  let h = hide;
  if (!h) {
    h = [];
    (root || scene).traverse((o) => { if (INTERIOR_HIDE.test(o.name || '')) h.push(o); });
  }
  const c = center || [0, 1.3 * scale, 0.05 * scale];
  return capture({ renderer, scene, center: c, hide: h, size, near: near * scale });
}

/**
 * Assign `env` explicitly to every MeshStandard/Physical material under `root` (see the r187 note above).
 * @param {THREE.Object3D} root
 * @param {THREE.Texture|null} env
 * @param {{intensity?: number|null|((m:THREE.Material, mesh:THREE.Object3D)=>number|null), filter?:(m:THREE.Material, mesh:THREE.Object3D)=>boolean}} [o]
 *   intensity  number → envMapIntensity; null → keep the material's own; function → per material
 *   filter     return false to skip a material
 * @returns {number} materials assigned
 */
export function assignEnv(root, env, { intensity = 1, filter } = {}) {
  const seen = new Set();
  root.traverse((mesh) => {
    const ms = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of ms) {
      if (seen.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue;
      if (filter && filter(m, mesh) === false) continue;
      seen.add(m);
      const k = typeof intensity === 'function' ? intensity(m, mesh) : intensity;
      if (m.envMap !== env) { m.envMap = env; m.needsUpdate = true; }
      if (k != null && 'envMapIntensity' in m) m.envMapIntensity = k;
    }
  });
  return seen.size;
}

/** Free a texture returned by captureCardEnv / captureInteriorProbe. */
export function disposeEnv(tex) {
  if (!tex) return;
  const rt = tex.userData?.photoRT;
  if (rt) rt.dispose();
  else tex.dispose();
}
