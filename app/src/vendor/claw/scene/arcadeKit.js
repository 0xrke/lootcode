// Night arcade hall — a shared, self-contained stage for 3D arcade machines (claw, gacha, ...).
//
//   const hall = await createArcade({ renderer, scene, camera, quality, assetBase,
//                                     machineFootprint: { w, d }, colors: { led } });
//   per frame: hall.update(dt, t)      on resize: hall.resize(w, h)      teardown: hall.dispose()
//   hall.envTexture  — PMREM of the hall itself (also set as scene.environment)
//
// Look: a photograph taken at night in a dim arcade. The background is out of focus (a bokeh
// photo on a far curved backdrop + soft, blurred silhouettes of other machines in between), the
// floor is a dark low-pile carpet with a slightly polished patch around the machine, and a few
// distant, soft neon signs glow (only they and the machine's own bulbs reach the bloom threshold).
// The env map is the hall itself, blurred: one large soft ceiling panel and a dim warm side light
// give one or two calm highlights on glass and paint — no coloured strip reflections.
//
// Imports only `three`. Assets (under assetBase): textures/arcade_bokeh.webp (optional — a
// procedural bokeh is used if it fails to load). The carpet is procedural.
// Units: metres, floor at y = 0, the machine centred on the origin facing +Z.
import * as THREE from 'three';

const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

function canvasTex(w, h, draw, { srgb = true, repeat = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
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

// ------------------------------------------------------------------------------------------
// procedural textures
// ------------------------------------------------------------------------------------------
/** Dark low-pile commercial carpet: fibre noise + a faint, low-contrast geometric weave. */
function carpetTexture(size) {
  const r = rng(7);
  return canvasTex(size, size, (g, w, h) => {
    g.fillStyle = '#100e16';
    g.fillRect(0, 0, w, h);
    // faint large diamond weave (barely visible, like a real hall carpet in low light)
    g.strokeStyle = 'rgba(70,52,96,0.22)';
    g.lineWidth = w / 140;
    const n = 4;
    for (let i = -n; i <= n * 2; i++) {
      g.beginPath();
      g.moveTo((i / n) * w, 0);
      g.lineTo((i / n) * w + h, h);
      g.stroke();
      g.beginPath();
      g.moveTo((i / n) * w, 0);
      g.lineTo((i / n) * w - h, h);
      g.stroke();
    }
    // sparse small dots in muted colours (the classic arcade carpet, but toned way down)
    const dots = ['rgba(120,60,110,0.35)', 'rgba(50,90,120,0.32)', 'rgba(110,95,60,0.28)'];
    for (let i = 0; i < 90; i++) {
      g.fillStyle = dots[i % 3];
      g.beginPath();
      g.arc(r() * w, r() * h, (0.6 + r() * 0.8) * (w / 512), 0, Math.PI * 2);
      g.fill();
    }
    // fibre noise
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const k = 0.78 + r() * 0.44;
      d[i] *= k;
      d[i + 1] *= k;
      d[i + 2] *= k;
    }
    g.putImageData(img, 0, 0);
  }, { repeat: true });
}

/** Radial falloff (alpha), used for glows, pools and the polished patch fade. */
function radialTexture(stops = [[0, 1], [0.4, 0.35], [1, 0]]) {
  return canvasTex(128, 128, (g, w, h) => {
    const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    for (const [p, a] of stops) rg.addColorStop(p, `rgba(255,255,255,${a})`);
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
  }, { srgb: false });
}

/** Rounded-rect fade mask for the floor patches (1 inside, soft edge to 0). */
function softRectTexture(inner = 0.62, blur = 26) {
  return canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.filter = `blur(${blur}px)`;
    g.fillStyle = '#fff';
    const m = (1 - inner) / 2;
    g.fillRect(w * m, h * m, w * inner, h * inner);
    g.filter = 'none';
  }, { srgb: false });
}

/** Out-of-focus neon sign: the tube shape blurred as a lens would render it far behind focus. */
function neonSignTexture(shape, color, blurPx) {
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
      i ? g.lineTo((x / 17) * s, (-y / 17) * s) : g.moveTo((x / 17) * s, (-y / 17) * s);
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
      () => { console.warn(`[arcadeKit] ${url} failed to load, using a procedural bokeh`); res(null); },
    );
  });
}

// ------------------------------------------------------------------------------------------
// hall
// ------------------------------------------------------------------------------------------
const NEON = [
  // shape, colour, angle (deg, 0 = straight behind, + = screen right in the front view),
  // radius, height, size, intensity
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

/** @returns {Promise<{update(dt:number,t:number):void, resize(w:number,h:number):void, dispose():void, envTexture:THREE.Texture, group:THREE.Group, lights:THREE.Light[], setScale(k:number):void, setLed(c:any):void}>} */
export async function createArcade({
  renderer,
  scene,
  camera, // eslint-disable-line no-unused-vars -- reserved (billboards face the origin, not the camera)
  quality = 'high',
  assetBase = '',
  machineFootprint = { w: 0.92, d: 0.86 },
  colors = {},
} = {}) {
  const low = quality === 'low';
  let base = assetBase || '';
  if (base && !base.endsWith('/')) base += '/';
  const owned = { tex: [], geo: [], mat: [] };
  const own = (t) => (owned.tex.push(t), t);

  const prev = { background: scene.background, fog: scene.fog, environment: scene.environment, environmentIntensity: scene.environmentIntensity };
  const group = new THREE.Group();
  group.name = 'arcade-hall';
  const fw = machineFootprint.w ?? 0.92;
  const fd = machineFootprint.d ?? 0.86;

  const bokehTex = own((await loadTexture(base + 'textures/arcade_bokeh.webp')) || proceduralBokeh());
  const glow = own(radialTexture());
  const soft = own(softRectTexture());

  // background + depth haze ------------------------------------------------------------------
  const BG = new THREE.Color(0x050409);
  scene.background = BG;
  scene.fog = new THREE.FogExp2(0x06050a, 0.07);

  // floor: dark carpet ------------------------------------------------------------------------
  const FLOOR = 30;
  const carpet = own(carpetTexture(low ? 512 : 1024));
  carpet.repeat.set(FLOOR / 1.6, FLOOR / 1.6);
  const floorMat = new THREE.MeshStandardMaterial({ map: carpet, color: 0x8a8494, roughness: 0.97, metalness: 0, envMapIntensity: 0.25 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR, FLOOR), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.name = 'hall-floor';
  group.add(floor);

  // a slightly polished vinyl apron around the machine: a calm, blurred sheen of the hall
  // (rough reflections from the env map), never a mirror
  const apronMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a090e, roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.5,
    envMapIntensity: 0.55, alphaMap: soft, transparent: true, depthWrite: false,
  });
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(0, 0.001, 0.25);
  apron.receiveShadow = true;
  apron.name = 'hall-apron';
  group.add(apron);

  // contact shadow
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
  group.add(contact);

  // far backdrop: the bokeh photo on a large curved wall --------------------------------------
  const R = 9;
  const H = 7.2;
  const cyl = new THREE.CylinderGeometry(R, R, H, low ? 64 : 128, 12, true, Math.PI / 4, Math.PI * 2);
  {
    const pos = cyl.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const v = (pos.getY(i) + H / 2) / H;
      const f = THREE.MathUtils.smoothstep(v, 0.0, 0.12) * (1 - THREE.MathUtils.smoothstep(v, 0.62, 0.95));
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
  backdrop.position.set(0, H / 2 - 0.6, 0.8); // horizon a bit below eye level, like the photo
  backdrop.name = 'hall-backdrop';
  group.add(backdrop);

  // mid-distance: blurred silhouettes of other machines (depth between the machine and the wall)
  const billboards = [];
  const rs = rng(3);
  const silGeo = new THREE.PlaneGeometry(1, 2);
  owned.geo.push(silGeo);
  for (const [ang, r, hgt, hue] of low ? SILHOUETTES.slice(0, 4) : SILHOUETTES) {
    const tex = own(cabinetSilhouetteTexture(hue, rs));
    const m = new THREE.Mesh(silGeo, new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false, fog: true,
      color: new THREE.Color(0.55, 0.53, 0.6),
    }));
    const a = THREE.MathUtils.degToRad(ang);
    m.position.set(Math.sin(a) * r, hgt / 2, -Math.cos(a) * r + 0.3);
    m.scale.set(hgt * 0.5 * 1.15, hgt / 2, 1);
    m.lookAt(0, hgt / 2, 0.8);
    m.renderOrder = -2;
    group.add(m);
    billboards.push(m);
  }

  // distant soft neon signs (only these, and the machine's own lights, bloom) -----------------
  const signs = [];
  for (const [shape, color, ang, r, y, size, k] of NEON) {
    const tex = own(neonSignTexture(SHAPES[shape], color, low ? 4 : 5));
    const mat = new THREE.MeshBasicMaterial({
      map: tex, color: hdr(color, k), transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, toneMapped: true,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size * 2), mat);
    owned.geo.push(m.geometry);
    const a = THREE.MathUtils.degToRad(ang);
    m.position.set(Math.sin(a) * r, y, -Math.cos(a) * r + 0.8);
    m.lookAt(0, y, 0.8);
    m.userData = { base: hdr(color, k), phase: rs() * 10 };
    // faint wall spill
    const spill = new THREE.Mesh(new THREE.PlaneGeometry(size * 5, size * 5), new THREE.MeshBasicMaterial({
      map: glow, color: hdr(color, 0.12), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    owned.geo.push(spill.geometry);
    spill.position.z = -0.1;
    m.add(spill);
    group.add(m);
    signs.push(m);
  }

  // a couple of dim, coloured light pools on the carpet far from the machine
  const pools = [
    [-2.6, -2.2, 2.8, 0xff5ab4, 0.07],
    [2.8, -2.0, 2.6, 0x48c8ff, 0.07],
    [-3.2, 1.6, 2.2, 0xffb070, 0.05],
  ];
  for (const [x, z, s, c, a] of pools) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({
      map: glow, color: hdr(c, a), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    owned.geo.push(p.geometry);
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, 0.003, z);
    group.add(p);
  }

  // LED-coloured underglow pool right under the machine (follows colors.led)
  const under = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: glow, color: hdr(colors.led ?? 0x9a6bff, 0.1), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  under.rotation.x = -Math.PI / 2;
  under.position.y = 0.0025;
  group.add(under);

  scene.add(group);

  // lights: a night hall — one warm ceiling can, a weak cool fill, a faint violet rim ----------
  const lights = [];
  const spot = (color, intensity, pos, target, angleDeg, penumbra) => {
    const l = new THREE.SpotLight(color, intensity, 0, THREE.MathUtils.degToRad(angleDeg), penumbra, 2);
    l.userData.pos = new THREE.Vector3(...pos);
    l.userData.target = new THREE.Vector3(...target);
    l.userData.intensity = intensity;
    group.add(l, l.target);
    lights.push(l);
    return l;
  };
  const key = spot(0xffd9b4, 26, [0.9, 3.6, 2.2], [0, 0.9, 0.2], 24, 0.9);
  const fill = spot(0xcfd8ff, 6, [-1.6, 2.4, 2.6], [0, 0.7, 0.3], 32, 1);
  const rim = spot(0x9b6bff, 14, [-1.6, 3.0, -2.4], [0, 1.1, 0], 28, 1);
  const hemi = new THREE.HemisphereLight(0x2a2440, 0x07060a, 0.35);
  group.add(hemi);
  lights.push(hemi);
  void key; void fill; void rim;

  // env map: the hall itself, heavily blurred ------------------------------------------------
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x040307);
  {
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R, H, 64, 1, true, Math.PI / 4, Math.PI * 2),
      new THREE.MeshBasicMaterial({ map: bokeh, side: THREE.BackSide, color: new THREE.Color(0.22, 0.21, 0.25) }),
    );
    wall.position.set(0, H / 2 - 0.6, 0.8);
    envScene.add(wall);
    const ef = new THREE.Mesh(new THREE.CircleGeometry(R, 32), new THREE.MeshBasicMaterial({ color: 0x050409 }));
    ef.rotation.x = -Math.PI / 2;
    envScene.add(ef);
    // one large soft ceiling panel (main calm highlight) and a dim warm one front-right
    const panel = (color, k, pos, size, lookAt) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: hdr(color, k), side: THREE.DoubleSide }));
      p.position.set(...pos);
      p.lookAt(...lookAt);
      envScene.add(p);
    };
    panel(0xfff0e0, 2.0, [0.3, 4.6, 0.6], [3.0, 1.4], [0, 0, 0.2]);
    panel(0xffd8b0, 0.8, [4.5, 2.2, -0.4], [1.4, 1.6], [0, 1, 0]); // side light: a soft edge on the cabinet sides, never seen in the front glass
    // the neon signs, dim, so they only tint the glass faintly
    for (const s of signs) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), new THREE.MeshBasicMaterial({ color: s.userData.base.clone().multiplyScalar(0.18) }));
      p.position.copy(s.position);
      p.lookAt(0, s.position.y, 0.8);
      envScene.add(p);
    }
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(envScene, 0.06, 0.1, 40);
  pmrem.dispose();
  envScene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); // (material.dispose keeps the shared bokeh map)
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.55;

  // scale with the machine (visual size variants) ------------------------------------------------
  let scale = 1;
  function setScale(k) {
    scale = k;
    apron.scale.set((fw + 1.3) * k, (fd + 1.5) * k, 1);
    apron.position.z = 0.22 * k;
    contact.scale.set(fw * 1.7 * k, (fd + 0.3) * 1.7 * k, 1);
    contact.position.z = 0.08 * k;
    under.scale.set(fw * 2.2 * k, fd * 2.2 * k, 1);
    for (const l of lights) {
      if (!l.isSpotLight) continue;
      l.position.copy(l.userData.pos).multiplyScalar(k);
      l.target.position.copy(l.userData.target).multiplyScalar(k);
      l.intensity = l.userData.intensity * k * k;
    }
  }
  setScale(1);

  let t0 = 0;
  return {
    group,
    lights,
    envTexture: envRT.texture,
    setScale,
    setLed(c) { under.material.color.set(c).multiplyScalar(0.1); },
    update(dt, t = (t0 += dt)) {
      // slow, barely visible breathing of the neon (real tubes are steady; this is the haze)
      for (const s of signs) {
        const k = 0.94 + 0.06 * Math.sin(t * 0.7 + s.userData.phase);
        s.material.color.copy(s.userData.base).multiplyScalar(k);
      }
    },
    resize() {},
    get scale() { return scale; },
    dispose() {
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

/** Suggested renderer / post values for the hall (a night photo: low exposure, bloom on lights only). */
// photoreal WP0 (haze hotfix): bloom radius 0.35 -> 0 (the wide mips laid a grey veil over close-ups), grain 0.025 -> 0
// (speckle on dark lacquer / glass; the finish passes dither instead), vignette 0.55 -> 0.3, exposure 0.85 -> 1.15
// (interim: the frame is darker without the veil).
export const ARCADE_POST = {
  toneMapping: THREE.ACESFilmicToneMapping,
  exposure: 1.15, // photoreal WP0: was 0.85
  bloom: { strength: 0.3, radius: 0, threshold: 1.8 }, // photoreal WP0: radius was 0.35 — never raise it again
  vignette: 0.3, // photoreal WP0: was 0.55
  grain: 0, // photoreal WP0: was 0.025
};
