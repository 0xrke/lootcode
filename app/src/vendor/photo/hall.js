// Photo pipeline: the night arcade hall (a fork of the machines' shared arcadeKit.js `createArcade`).
//
//   const hall = await createPhotoHall({ renderer, scene, camera, quality, assetBase, floorY,
//                                        footprint: { w, d }, colors: { led, accent } });
//   per frame: hall.update(dt)    resize: hall.resize(w, h)    teardown: hall.dispose()
//   after the card env capture:   hall.setEnvironment(cardEnv)   (glossy floor reflections)
//
// Changes vs arcadeKit (photoreal plan, WP1):
//  - KEPT: the bokeh cylinder backdrop, the blurred cabinet silhouettes, the distant neon signs, the far
//    coloured floor pools, FogExp2(0x06050a, 0.07), the contact shadow, the blurred PMREM of the hall (only as
//    the `envTexture` / scene.environment fallback until the card env is captured).
//  - REMOVED: the carpet, the vinyl apron ('hall-apron') and the LED "under" pool (fake light decals).
//  - NEW FLOOR: dark glossy vinyl + blurred planar reflection (floor.js), named 'hall-floor'.
//  - LIGHTS: key spot 0xffd9b4 × 26 now casts the shadow (mapSize by tier, radius 2, bias −0.0004,
//    normalBias 0.01, near 1, far 8); the front-left fill spot is gone (it was the glare over the marquee);
//    rim spot 0x9b6bff × 22.4 (14 × 1.6); hemi 0.35.
//  - HORIZON: the backdrop's foot no longer fades to black (the dark band between the floor and the bokeh
//    wall); it eases to 0.12 at the floor line over 1.6 m, the floor reflection keeps 0.8 of its strength out to the wall
//    and the floor's (local) card-env reflection fades with distance (floor.js), so there is no step.
//  - floorY: the hall (floor) can sit below the machine (gacha: −0.8); lights aim at the machine.
//
// Same small interface as arcadeKit (setScale, setLed, update, resize, dispose), so an embed swaps one call.
// Units: metres, machine centred on the origin facing +Z. Assets (under assetBase): textures/arcade_bokeh.webp
// (optional; a procedural bokeh is used if it fails to load).
// Plain ES module: three + three/addons only.
import * as THREE from 'three';
import { createPhotoFloor } from './floor.js';
import { PHOTO_QUALITY } from './quality.js';
import { createGlowSweep } from './glow.js';   // look v2

const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

function canvasTex(w, h, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Seeded PRNG so the hall looks the same on every mount. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Radial falloff (alpha), used for glows and pools. */
function radialTexture(stops = [[0, 1], [0.4, 0.35], [1, 0]]) {
  return canvasTex(128, 128, (g, w, h) => {
    const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    for (const [p, a] of stops) rg.addColorStop(p, `rgba(255,255,255,${a})`);
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
  }, { srgb: false });
}

/** Out-of-focus neon sign: the tube shape blurred as a lens would render it far behind focus. */
function neonSignTexture(shape, blurPx) {
  return canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.translate(w / 2, h / 2);
    g.lineCap = g.lineJoin = 'round';
    const pass = (blur, width, alpha) => {
      g.filter = `blur(${blur}px)`;
      g.strokeStyle = `rgba(255,255,255,${alpha})`;
      g.lineWidth = width;
      shape(g, w * 0.34);
      g.stroke();
    };
    pass(blurPx * 3.2, 22, 0.35); // halo
    pass(blurPx, 9, 1.0); // soft core
    g.filter = 'none';
  }, { srgb: false });
}

const SHAPES = {
  heart(g, s) {
    g.beginPath();
    for (let i = 0; i <= 60; i++) {
      const t = (i / 60) * Math.PI * 2;
      const x = 16 * Math.pow(Math.sin(t), 3);
      const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      if (i) g.lineTo((x / 17) * s, (-y / 17) * s); else g.moveTo((x / 17) * s, (-y / 17) * s);
    }
    g.closePath();
  },
  ring(g, s) {
    g.beginPath();
    g.arc(0, 0, s * 0.8, 0, Math.PI * 2);
  },
  bolt(g, s) {
    const p = [[0.15, -1], [-0.45, -0.05], [0, -0.05], [-0.25, 1], [0.5, -0.15], [0.05, -0.15], [0.42, -1]];
    g.beginPath();
    p.forEach(([x, y], i) => (i ? g.lineTo(x * s, y * s) : g.moveTo(x * s, y * s)));
    g.closePath();
  },
  bar(g, s) {
    g.beginPath();
    g.moveTo(-s * 1.1, 0);
    g.lineTo(s * 1.1, 0);
  },
};

/** Blurred silhouette of another arcade cabinet (dark body, lit marquee / screen glow). */
function cabinetSilhouetteTexture(hue, r) {
  return canvasTex(128, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.filter = 'blur(7px)';
    g.fillStyle = 'rgba(8,6,12,0.92)';
    g.fillRect(w * 0.18, h * 0.12, w * 0.64, h * 0.86);
    g.fillStyle = `hsla(${hue},85%,62%,0.95)`;
    g.fillRect(w * 0.2, h * 0.12, w * 0.6, h * 0.1); // marquee
    g.fillStyle = `hsla(${(hue + 30 + r() * 40) % 360},70%,45%,0.55)`;
    g.fillRect(w * 0.24, h * 0.27, w * 0.52, h * 0.33); // window / screen
    g.fillStyle = `hsla(${hue},80%,55%,0.35)`;
    g.fillRect(w * 0.2, h * 0.93, w * 0.6, h * 0.05); // underglow
    g.filter = 'none';
  });
}

/** Fallback bokeh if the photo does not load. */
function proceduralBokeh() {
  const r = rng(11);
  return canvasTex(1024, 576, (g, w, h) => {
    g.fillStyle = '#07050c';
    g.fillRect(0, 0, w, h);
    const hues = [300, 200, 40, 330, 260, 180];
    for (let i = 0; i < 70; i++) {
      const x = r() * w;
      const y = h * (0.15 + r() * 0.55);
      const rad = 8 + r() * 26;
      const rg = g.createRadialGradient(x, y, 0, x, y, rad);
      const c = `hsla(${hues[i % hues.length]},80%,60%,`;
      rg.addColorStop(0, c + '0.5)');
      rg.addColorStop(0.8, c + '0.35)');
      rg.addColorStop(1, c + '0)');
      g.fillStyle = rg;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  });
}

function loadTexture(url) {
  return new Promise((res) => {
    new THREE.TextureLoader().load(
      url,
      (t) => { t.colorSpace = THREE.SRGBColorSpace; res(t); },
      undefined,
      () => { console.warn(`[photo/hall] ${url} failed to load, using a procedural bokeh`); res(null); },
    );
  });
}

const NEON = [
  // shape, colour, angle (deg, 0 = straight behind, + = screen right in the front view), radius, height, size, intensity
  ['heart', 0xff3a86, -34, 7.2, 2.5, 0.75, 2.6],
  ['ring', 0x37d6ff, 30, 7.6, 2.75, 0.6, 2.3],
  ['bolt', 0xffc54a, -70, 6.8, 2.2, 0.55, 2.0],
  ['bar', 0xb06bff, 62, 7.0, 3.1, 0.7, 2.0],
];

const SILHOUETTES = [
  // angle, radius, height (m), hue
  [-50, 4.6, 1.85, 300],
  [-24, 5.4, 1.9, 200],
  [22, 5.1, 1.8, 275],
  [46, 4.4, 1.95, 185],
  [-82, 4.2, 1.8, 40],
  [80, 4.3, 1.85, 330],
];

/** Light rig (hall-local positions; the hall's floor is at its local y = 0). */
export const HALL_LIGHTS = Object.freeze({
  key: { color: 0xffd9b4, intensity: 26, pos: [0.9, 3.6, 2.2], target: [0, 0.9, 0.2], angle: 24, penumbra: 0.9 },
  rim: { color: 0x9b6bff, intensity: 14 * 1.6, pos: [-1.6, 3.0, -2.4], target: [0, 1.1, 0], angle: 28, penumbra: 1 },
  hemi: { sky: 0x2a2440, ground: 0x07060a, intensity: 0.35 },
  keyShadow: { radius: 2, bias: -0.0004, normalBias: 0.01, near: 1, far: 8 },
});

/**
 * @param {object} o
 * @param {THREE.WebGLRenderer} o.renderer
 * @param {THREE.Scene} o.scene
 * @param {THREE.Camera} [o.camera]  the main camera (the floor reflection renders only for it; recommended)
 * @param {'high'|'medium'|'low'} [o.quality='high']
 * @param {string} [o.assetBase]     folder holding textures/arcade_bokeh.webp
 * @param {number} [o.floorY=0]      world y of the hall floor (machine foot / origin stays at y 0)
 * @param {{w:number,d:number}} [o.footprint]  machine footprint (contact shadow size)
 * @param {{led?:any, accent?:any}} [o.colors]
 * @returns {Promise<{group:THREE.Group, lights:{key:THREE.SpotLight, rim:THREE.SpotLight, hemi:THREE.HemisphereLight, all:THREE.Light[]}, envTexture:THREE.Texture, floor:ReturnType<typeof createPhotoFloor>, floorY:number, setEnvironment(env:THREE.Texture):void, setLed(c:any):void, setScale(k:number):void, setQuality(q:string):void, update(dt:number):void, resize(w:number,h:number):void, dispose():void}>}
 */
export async function createPhotoHall({
  renderer, scene, camera = null, quality = 'high', assetBase = '', floorY = 0, footprint = { w: 0.92, d: 0.86 }, colors = {},
  background = 'hall', view = {},   // look v2: initial background variant (see setBackground) + { yaw, scale } of the glow sweep
} = {}) {
  let q = PHOTO_QUALITY[quality] ? quality : 'high';
  let base = assetBase || '';
  if (base && !base.endsWith('/')) base += '/';
  const owned = { tex: [], geo: [] };
  const own = (t) => (owned.tex.push(t), t);

  const prev = { background: scene.background, fog: scene.fog, environment: scene.environment, environmentIntensity: scene.environmentIntensity };
  const group = new THREE.Group();
  group.name = 'photo-hall';
  group.position.y = floorY;
  const lift = -floorY; // machine origin height above the hall floor
  const fw = footprint?.w ?? 0.92;
  const fd = footprint?.d ?? 0.86;
  const ledColor = new THREE.Color(colors.led ?? 0x9a6bff);

  const bokehTex = own((await loadTexture(base + 'textures/arcade_bokeh.webp')) || proceduralBokeh());
  const glow = own(radialTexture());

  // background + depth haze ------------------------------------------------------------------
  scene.background = new THREE.Color(0x050409);
  scene.fog = new THREE.FogExp2(0x06050a, 0.07);

  // contact shadow (soft dark footprint under the machine) --------------------------------------
  const shadowTex = own(canvasTex(256, 256, (g, w, h) => {
    g.filter = 'blur(22px)';
    g.fillStyle = '#000';
    g.fillRect(w * 0.22, h * 0.22, w * 0.56, h * 0.56);
    g.filter = 'none';
  }, { srgb: false }));
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: 0, alphaMap: shadowTex, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = 0.002;
  contact.renderOrder = -1;
  contact.name = 'hall-contact';
  group.add(contact);

  // far backdrop: the bokeh photo on a large curved wall --------------------------------------
  const R = 9;
  const H = 7.2;
  const Y0 = -0.6; // wall foot (below the floor)
  const cyl = new THREE.CylinderGeometry(R, R, H, q === 'low' ? 64 : 128, 24, true, Math.PI / 4, Math.PI * 2);
  {
    // vertex brightness (photo change, horizon fix): the old foot ramp went to BLACK over the bottom 0.86 m
    // (a dark band above the floor). Now the wall eases down only to FOOT_MIN at the floor line, over FOOT_H
    // metres: that matches the soft, blurred floor reflection of the wall just in front of it (floor.js `far`),
    // so wall and floor meet without a line. Fades out towards the top as before.
    const pos = cyl.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const FOOT_H = 1.6, FOOT_MIN = 0.12;
    for (let i = 0; i < pos.count; i++) {
      const v = (pos.getY(i) + H / 2) / H;
      const above = pos.getY(i) + H / 2 + Y0;   // metres above the hall floor
      const foot = above < -0.05 ? 0 : FOOT_MIN + (1 - FOOT_MIN) * THREE.MathUtils.smoothstep(above, 0, FOOT_H);
      const f = foot * (1 - THREE.MathUtils.smoothstep(v, 0.62, 0.95));
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = f;
    }
    cyl.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const bokeh = bokehTex;
  bokeh.wrapS = THREE.MirroredRepeatWrapping;
  bokeh.wrapT = THREE.ClampToEdgeWrapping;
  bokeh.repeat.set(-4, 1);
  bokeh.needsUpdate = true;
  const backdropMat = new THREE.MeshBasicMaterial({
    map: bokeh, vertexColors: true, side: THREE.BackSide, fog: false,
    color: new THREE.Color(0.42, 0.4, 0.46), // night exposure: the hall is dimmer than the machine
  });
  const backdrop = new THREE.Mesh(cyl, backdropMat);
  backdrop.position.set(0, H / 2 + Y0, 0.8);
  backdrop.name = 'hall-backdrop';
  group.add(backdrop);

  // mid-distance: blurred silhouettes of other machines ---------------------------------------
  const rs = rng(3);
  const silGeo = new THREE.PlaneGeometry(1, 2);
  owned.geo.push(silGeo);
  const silhouettes = [];
  for (const [ang, r, hgt, hue] of SILHOUETTES) {
    const tex = own(cabinetSilhouetteTexture(hue, rs));
    const m = new THREE.Mesh(silGeo, new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, fog: true, color: new THREE.Color(0.55, 0.53, 0.6),
    }));
    const a = THREE.MathUtils.degToRad(ang);
    m.position.set(Math.sin(a) * r, hgt / 2, -Math.cos(a) * r + 0.3);
    m.scale.set(hgt * 0.5 * 1.15, hgt / 2, 1);
    m.lookAt(0, hgt / 2, 0.8);
    m.renderOrder = -2;
    m.name = 'hall-silhouette';
    group.add(m);
    silhouettes.push(m);
  }
  const applySilhouettes = () => silhouettes.forEach((m, i) => { m.visible = i < PHOTO_QUALITY[q].silhouettes; });
  applySilhouettes();

  // distant soft neon signs -------------------------------------------------------------------
  const signs = [];
  for (const [shape, color, ang, r, y, size, k] of NEON) {
    const tex = own(neonSignTexture(SHAPES[shape], q === 'low' ? 4 : 5));
    const mat = new THREE.MeshBasicMaterial({
      map: tex, color: hdr(color, k), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size * 2), mat);
    owned.geo.push(m.geometry);
    const a = THREE.MathUtils.degToRad(ang);
    m.position.set(Math.sin(a) * r, y, -Math.cos(a) * r + 0.8);
    m.lookAt(0, y, 0.8);
    m.userData = { base: hdr(color, k), phase: rs() * 10 };
    m.name = 'hall-sign';
    const spill = new THREE.Mesh(new THREE.PlaneGeometry(size * 5, size * 5), new THREE.MeshBasicMaterial({
      map: glow, color: hdr(color, 0.12), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    owned.geo.push(spill.geometry);
    spill.position.z = -0.1;
    m.add(spill);
    group.add(m);
    signs.push(m);
  }

  // dim coloured light pools on the floor far from the machine (flat decals: hidden in the reflection)
  const flats = [contact];
  const pools = [];   // look v2
  for (const [x, z, s, c, a] of [[-2.6, -2.2, 2.8, 0xff5ab4, 0.07], [2.8, -2.0, 2.6, 0x48c8ff, 0.07], [-3.2, 1.6, 2.2, 0xffb070, 0.05]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({
      map: glow, color: hdr(c, a), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    owned.geo.push(p.geometry);
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, 0.003, z);
    p.name = 'hall-pool';
    group.add(p);
    flats.push(p);
    pools.push(p);   // look v2
  }

  // floor: dark glossy vinyl + blurred planar reflection ---------------------------------------
  const floor = createPhotoFloor({ renderer, scene, camera, parent: group, quality: q, center: [0, 0.25], hideInReflection: flats });

  scene.add(group);

  // lights ------------------------------------------------------------------------------------
  const spots = [];
  const spot = (d) => {
    const l = new THREE.SpotLight(d.color, d.intensity, 0, THREE.MathUtils.degToRad(d.angle), d.penumbra, 2);
    // aim at the machine: the gacha sits ~0.8 m above the hall floor, so lift the target with it
    const tgt = [d.target[0], Math.max(d.target[1], lift + 0.25), d.target[2]];
    l.userData.pos = new THREE.Vector3(...d.pos);
    l.userData.target = new THREE.Vector3(...tgt);
    l.userData.intensity = d.intensity;
    group.add(l, l.target);
    spots.push(l);
    return l;
  };
  const key = spot(HALL_LIGHTS.key);
  key.name = 'hall-key';
  const rim = spot(HALL_LIGHTS.rim);
  rim.name = 'hall-rim';
  const hemi = new THREE.HemisphereLight(HALL_LIGHTS.hemi.sky, HALL_LIGHTS.hemi.ground, HALL_LIGHTS.hemi.intensity);
  hemi.name = 'hall-hemi';
  group.add(hemi);

  function applyKeyShadow() {
    const size = PHOTO_QUALITY[q].keyShadow;
    const S = HALL_LIGHTS.keyShadow;
    key.castShadow = size > 0;
    if (!(size > 0)) return;
    if (key.shadow.mapSize.x !== size) {
      key.shadow.mapSize.set(size, size);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    }
    key.shadow.radius = S.radius;
    key.shadow.bias = S.bias;
    key.shadow.normalBias = S.normalBias;
    key.shadow.camera.near = S.near;
    key.shadow.camera.far = S.far;
    key.shadow.camera.updateProjectionMatrix();
  }
  applyKeyShadow();
  if (renderer.shadowMap) renderer.shadowMap.enabled = true;

  // env map fallback: the hall itself, heavily blurred (until the card env is captured) --------
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x040307);
  {
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R, H, 64, 1, true, Math.PI / 4, Math.PI * 2),
      new THREE.MeshBasicMaterial({ map: bokeh, side: THREE.BackSide, color: new THREE.Color(0.22, 0.21, 0.25) }),
    );
    wall.position.set(0, H / 2 + Y0, 0.8);
    envScene.add(wall);
    const ef = new THREE.Mesh(new THREE.CircleGeometry(R, 32), new THREE.MeshBasicMaterial({ color: 0x050409 }));
    ef.rotation.x = -Math.PI / 2;
    envScene.add(ef);
    const panel = (color, k, pos, size, lookAt) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: hdr(color, k), side: THREE.DoubleSide }));
      p.position.set(...pos);
      p.lookAt(...lookAt);
      envScene.add(p);
    };
    panel(0xfff0e0, 2.0, [0.3, 4.6, 0.6], [3.0, 1.4], [0, 0, 0.2]);
    panel(0xffd8b0, 0.8, [4.5, 2.2, -0.4], [1.4, 1.6], [0, 1, 0]);
    for (const s of signs) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), new THREE.MeshBasicMaterial({ color: s.userData.base.clone().multiplyScalar(0.18) }));
      p.position.copy(s.position);
      p.lookAt(0, s.position.y, 0.8);
      envScene.add(p);
    }
    envScene.position.y = floorY;
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.06, 0.1, 40);
  pmrem.dispose();
  envScene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.55;
  floor.setEnv(envRT.texture);

  // scale with the machine (visual size variants) ---------------------------------------------
  let scale = 1;
  function setScale(k) {
    scale = k;
    contact.scale.set(fw * 1.7 * k, (fd + 0.3) * 1.7 * k, 1);
    contact.position.z = 0.08 * k;
    // scale about the machine origin (hall-local (0, lift, 0)), so a bigger machine keeps its lighting
    const about = (out, p) => out.set(p.x * k, (p.y - lift) * k + lift, p.z * k);
    for (const l of spots) {
      about(l.position, l.userData.pos);
      about(l.target.position, l.userData.target);
      l.intensity = l.userData.intensity * k * k;
    }
    floor.setScale(k);
  }
  setScale(1);

  // look v2: background variants ------------------------------------------------------------
  //  'hall'      the night arcade bokeh hall (default, as above)
  //  'hall-dim'  the same hall much darker and more blurred (the subject pops)
  //  'glow'      dark seamless studio sweep, pink haze left / blue haze right (glow.js), glossy floor
  //  'off'       no background: transparent clear (the host page shows through), no floor mesh; only the contact
  //              shadows, a soft key-light shadow catcher and a subtle floor reflection
  //  'void'      'off' without any floor (no reflection, no shadow catcher): just the contact shadows
  // Transparent variants need an alpha canvas and an alpha-preserving finish pass (the embeds do that).
  const BG = ['hall', 'hall-dim', 'glow', 'off', 'void'];
  const bgState = { name: 'hall', yaw: view.yaw ?? 0.4, scale: view.scale ?? THREE.MathUtils.clamp(fw / 0.92, 0.5, 1), spreadDeg: view.spreadDeg ?? 30, widthK: view.widthK ?? 1, gain: view.gain ?? 1, mirror: view.mirror ?? 1 };   // defaults: the claw lens (look v2 r2: + widthK)
  const bgBase = {
    backdrop: backdropMat.color.clone(), map: backdropMat.map,
    sil: silhouettes.map((m) => m.material.color.clone()),
    pools: pools.map((m) => m.material.color.clone()),
    fog: scene.fog, background: scene.background,
  };
  let dimMap = null, sweep = null, catcher = null;   // look v2
  /** The bokeh plate, pre-blurred on a canvas for 'hall-dim' (made once, on first use). */
  function dimPlate() {
    if (dimMap) return dimMap;
    const img = bgBase.map.image;
    const w = 768, h = Math.max(1, Math.round(w * ((img?.height || 576) / (img?.width || 1024))));
    dimMap = own(canvasTex(w, h, (g) => {
      g.filter = 'blur(9px)';
      try { g.drawImage(img, -24, -24, w + 48, h + 48); } catch { /* procedural fallback canvas is drawable too */ }
      g.filter = 'none';
    }));
    dimMap.wrapS = bgBase.map.wrapS; dimMap.wrapT = bgBase.map.wrapT;
    dimMap.repeat.copy(bgBase.map.repeat);
    dimMap.needsUpdate = true;
    return dimMap;
  }
  function shadowCatcher() {
    if (catcher) return catcher;
    // ShadowMaterial: transparent, only the key spot's cast shadow (normal blending → also valid on an alpha canvas)
    catcher = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.32, depthWrite: false }));
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.y = 0.001;
    catcher.receiveShadow = true;
    catcher.renderOrder = -0.7;
    catcher.name = 'hall-shadow-catcher';
    owned.geo.push(catcher.geometry);
    group.add(catcher);
    return catcher;
  }
  function setBackground(name, { yaw = bgState.yaw, scale: gs = bgState.scale, spreadDeg = bgState.spreadDeg, widthK = bgState.widthK, gain = bgState.gain, mirror = bgState.mirror } = {}) {
    const bg = BG.includes(name) ? name : 'hall';
    Object.assign(bgState, { name: bg, yaw, scale: gs, spreadDeg, widthK, gain, mirror });
    const isHall = bg === 'hall' || bg === 'hall-dim';
    const dim = bg === 'hall-dim';
    const bare = bg === 'off' || bg === 'void';
    backdrop.visible = isHall;
    backdropMat.map = dim ? dimPlate() : bgBase.map;
    backdropMat.color.copy(bgBase.backdrop).multiplyScalar(dim ? 0.36 : 1);
    silhouettes.forEach((m, i) => m.material.color.copy(bgBase.sil[i]).multiplyScalar(dim ? 0.3 : 1));
    applySilhouettes();
    if (!isHall) silhouettes.forEach((m) => { m.visible = false; });
    signs.forEach((s) => { s.visible = isHall; s.userData.dim = dim ? 0.32 : 1; });
    pools.forEach((p, i) => { p.visible = isHall; p.material.color.copy(bgBase.pools[i]).multiplyScalar(dim ? 0.4 : 1); });
    if (bg === 'glow') {
      if (!sweep) { sweep = createGlowSweep({ scale: gs, yaw, spreadDeg, widthK, quality: q, camera, colors: view.glowColors || null }); group.add(sweep.group); }   // look v3 polish: + colors (view.glowColors)
      sweep.setView({ yaw, scale: gs, spreadDeg, widthK });
      sweep.setGain(gain, mirror);
    }
    if (sweep) sweep.group.visible = bg === 'glow';
    floor.mesh.visible = !bare;
    // the glow sweep wants a wet floor: the haze mirrored right under the horizon (hero.jpg), no distance fade
    floor.setReflection({ visible: bg !== 'void', strength: bg === 'off' ? 0.7 : bg === 'glow' ? 1.5 : 1, far: bg === 'glow' ? 1 : undefined });
    if (bg === 'off' && PHOTO_QUALITY[q].keyShadow > 0) shadowCatcher().visible = true;
    else if (catcher) catcher.visible = false;
    scene.background = bare ? null : bgBase.background;
    scene.fog = bare ? null : bgBase.fog;
    if (bare && renderer.setClearColor) renderer.setClearColor(0x000000, 0);
    return { name: bg, transparent: bare };
  }
  setBackground(background);

  let t0 = 0;
  let disposed = false;
  return {
    group,
    lights: { key, rim, hemi, all: [key, rim, hemi] },
    envTexture: envRT.texture,
    floor,
    floorY,
    /** Card env (captureCardEnv) for the floor's own reflections (× 0.35). */
    setEnvironment(env) { floor.setEnv(env || envRT.texture); },
    /** No LED-tinted fakes left in the photo hall; kept for interface parity (stores the colour). */
    setLed(c) { ledColor.set(c); },
    get ledColor() { return ledColor; },
    setScale,
    get scale() { return scale; },
    /** look v4: the glow sweep's two bloom colours ({ pink, blue } hex or null), also before the sweep exists. */
    setGlowColors(c = null) { view.glowColors = c; sweep?.setColors(c); },   // look v4
    setQuality(name) {
      if (!PHOTO_QUALITY[name] || name === q) return;
      q = name;
      applyKeyShadow();
      applySilhouettes();
      floor.setQuality(name);
      setBackground(bgState.name);   // look v2: silhouettes / catcher / reflection follow the variant
    },
    get quality() { return q; },
    /** look v2: background variant 'hall' | 'hall-dim' | 'glow' | 'off' | 'void' → { name, transparent }.
     *  opts { yaw, scale, spreadDeg, widthK, gain, mirror }: centre / size / bloom spread / bloom width (look v2 r2) / brightness / reflection gain of the
     *  'glow' sweep (defaults for the claw lens: yaw 0.4 rad, scale from the footprint, spread 30°, gain 1, mirror 1). */
    setBackground,
    get background() { return bgState.name; },
    /** look v2: true while the variant has no backdrop (alpha canvas wanted) */
    get transparent() { return bgState.name === 'off' || bgState.name === 'void'; },
    /** look v2: lab handle (the glow sweep, created on first use) */
    get glow() { return sweep; },
    update(dt = 1 / 60) {
      t0 += dt;
      floor.tick();
      // slow, barely visible breathing of the distant neon
      for (const s of signs) {
        const k = (0.94 + 0.06 * Math.sin(t0 * 0.7 + s.userData.phase)) * (s.userData.dim ?? 1);   // look v2: × dim
        s.material.color.copy(s.userData.base).multiplyScalar(k);
      }
    },
    resize() { /* the floor reflector follows the drawing buffer by itself */ },
    dispose() {
      if (disposed) return;
      disposed = true;
      floor.dispose();
      sweep?.dispose();   // look v2
      key.shadow.map?.dispose();
      for (const l of [key, rim, hemi]) l.dispose();
      scene.remove(group);
      group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      owned.geo.forEach((g) => g.dispose());
      owned.tex.forEach((t) => t.dispose());
      envRT.dispose();
      if (scene.environment === envRT.texture) {
        scene.environment = prev.environment;
        scene.environmentIntensity = prev.environmentIntensity ?? 1;
      }
      scene.background = prev.background;
      scene.fog = prev.fog;
    },
  };
}
