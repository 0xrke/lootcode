// photoreal fix round 2 (claw): detail builders for the photo look (scene/photoLook.js wires them in).
// New file. Plain ES module: three + the claw's own textures.js helpers only.
//
// The judges' tells after fix round 1, and what each builder answers:
//  - "no visible light source at the cabinet ceiling":  createRoofLedPanel()  (an emissive LED light box under the
//    roof, where the overhead RectAreaLight sits, so the balls / claw chrome / probe reflect a real fixture);
//  - "no LED dot strips down the front inner corners / along the top front rail" (ref m2): createLedDots();
//  - "the glass is invisible, no neon reflections, no Fresnel, no smudges": createGlassSheen() (a view-dependent
//    reflection layer: 2-4 vertical neon strips of the hall reflected by the pane, Schlick Fresnel, broken up by
//    the fingerprint map);
//  - "the pink fascia band reads as a UI rectangle": createFasciaPanel() (a printed, back-lit acrylic panel with a
//    centre-bright gradient, ends 40 % darker, a faint star print and chrome pinstripes, clearcoated);
//  - "the back panel is a flat purple plane": backPanelTexture() (a dark printed graphic, 10 % contrast);
//  - "the glitter reads as per-pixel RGB TV static": flakeNormalTexture() (Voronoi flakes, ~1.8 mm, mipmapped);
//  - "every neon strip at the same intensity / lightsabers": neonVariation() (per-strip gain 0.7-1, a 20 % fade
//    toward the bottom).
import * as THREE from 'three';
import { canvasTexture, mulberry32, starPath } from '../textures.js';
import { CABINET, PLAY } from '../config.js';

const TEX = {};

/**
 * Glitter flake normal map: Voronoi cells, one random (surface-biased) normal per cell, mipmapped.
 * 512² repeated (4, 2) on the unit ball sphere: a cell is ~10 px ≈ 1.8 mm on a 6 cm ball. Mipmaps average
 * the flakes toward the surface normal at distance (sparkle in clusters, not per-pixel noise).
 */
export function flakeNormalTexture(renderer) {
  if (TEX.flake) return TEX.flake;
  const N = 512, CELL = 10, G = Math.ceil(N / CELL);
  const rnd = mulberry32(9157);
  // jittered grid seeds (wrapping) + one normal per seed
  const sx = new Float32Array(G * G), sy = new Float32Array(G * G), nx = new Float32Array(G * G), ny = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    sx[i] = ((i % G) + 0.15 + rnd() * 0.7) * CELL;
    sy[i] = (Math.floor(i / G) + 0.15 + rnd() * 0.7) * CELL;
    // tilt: most flakes near the surface normal, a few steep ones (those catch the light at odd angles)
    const a = rnd() * Math.PI * 2, t = Math.pow(rnd(), 1.6) * 0.75;
    nx[i] = Math.cos(a) * t;
    ny[i] = Math.sin(a) * t;
  }
  const t = canvasTexture(N, N, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const gy = Math.floor(y / CELL);
      for (let x = 0; x < w; x++) {
        const gx = Math.floor(x / CELL);
        let best = 1e9, bi = 0;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const cx = (gx + ox + G) % G, cy = (gy + oy + G) % G;
          const i = cy * G + cx;
          // wrapped distance
          let dx = sx[i] - x, dy = sy[i] - y;
          if (dx > w / 2) dx -= w; else if (dx < -w / 2) dx += w;
          if (dy > h / 2) dy -= h; else if (dy < -h / 2) dy += h;
          const d = dx * dx + dy * dy;
          if (d < best) { best = d; bi = i; }
        }
        const nz = Math.sqrt(Math.max(0.05, 1 - nx[bi] * nx[bi] - ny[bi] * ny[bi]));
        const o = (y * w + x) * 4;
        img.data[o] = (nx[bi] * 0.5 + 0.5) * 255;
        img.data[o + 1] = (ny[bi] * 0.5 + 0.5) * 255;
        img.data[o + 2] = (nz * 0.5 + 0.5) * 255;
        img.data[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = Math.min(16, renderer?.capabilities?.getMaxAnisotropy?.() || 8);
  TEX.flake = t;
  return t;
}

/** Dark printed back panel: a vertical falloff and a faint star / diamond print (≈ 10 % contrast). Linear. */
export function backPanelTexture(renderer) {
  if (TEX.back) return TEX.back;
  const t = canvasTexture(512, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(1, '#d9d9d9');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    // diagonal lattice of small stars (the operator's "printed" back wall), 8-12 % darker / lighter
    const rnd = mulberry32(311);
    const step = 64;
    for (let y = -step; y < h + step; y += step) {
      for (let x = -step; x < w + step; x += step) {
        const ox = (Math.floor(y / step) % 2) * step * 0.5;
        starPath(g, x + ox, y, 9 + rnd() * 4, 4, 5, rnd() * 0.5);
        g.fillStyle = 'rgba(0,0,0,0.11)';
        g.fill();
      }
    }
    // thin diamond lines
    g.strokeStyle = 'rgba(0,0,0,0.07)';
    g.lineWidth = 2;
    for (let i = -h; i < w + h; i += step) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke();
      g.beginPath(); g.moveTo(i, h); g.lineTo(i + h, 0); g.stroke();
    }
  }, { srgb: true });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);
  TEX.back = t;
  return t;
}

/**
 * The LED light box under the roof (where the overhead RectAreaLight sits): a thin satin housing with a
 * down-facing diffuser. Unlit emitter (MeshBasic, tone-mapped), so it shows in the interior probe (long
 * highlights on the balls / claw chrome) and is seen from below through the front glass, like ref m2.
 * @returns {{group:THREE.Group, diffuser:THREE.MeshBasicMaterial, setGain(k:number):void, dispose():void}}
 */
export function createRoofLedPanel({ width, depth, z, gain = 3, housingMat, strips = false }) {
  const group = new THREE.Group();
  group.name = 'photo-roof-led';
  const y = CABINET.glassTopY - 0.001;
  const hGeo = new THREE.BoxGeometry(width + 0.016, 0.006, depth + 0.016);
  const housing = new THREE.Mesh(hGeo, housingMat);
  housing.position.set(0, y - 0.003, z);
  housing.name = 'photo-roof-led-housing';
  const dGeo = new THREE.PlaneGeometry(width, depth);
  dGeo.rotateX(Math.PI / 2); // faces down
  const diffuser = new THREE.MeshBasicMaterial({ name: 'photo-roof-led-diffuser', color: new THREE.Color(0.93, 0.95, 1).multiplyScalar(gain) });
  // photoreal r3: a ceiling LED panel, not a flat white card: LED strips (dotted, ±8 % per LED) on a dimmer frosted
  // diffuser, so the fixture reads as a real light source from below and in the probe (balls / claw chrome)
  if (strips) diffuser.map = ledPanelTexture(width, depth);
  const dif = new THREE.Mesh(dGeo, diffuser);
  dif.position.set(0, y - 0.0062, z);
  dif.name = 'photo-roof-led-diffuser';
  group.add(housing, dif);
  return {
    group,
    diffuser,
    setGain(k) { diffuser.color.setRGB(0.93, 0.95, 1).multiplyScalar(k); },
    dispose() { hGeo.dispose(); dGeo.dispose(); diffuser.dispose(); group.removeFromParent(); },
  };
}

/** photoreal r3: the ceiling LED panel's emission map (linear): N strips along x, dotted, on a 30 % diffuser. */
function ledPanelTexture(width, depth) {
  const key = `led${width.toFixed(3)}x${depth.toFixed(3)}`;
  if (TEX[key]) return TEX[key];
  const W = 512, H = Math.max(64, Math.round((512 * depth) / width / 4) * 4);
  const t = canvasTexture(W, H, (g, w, h) => {
    const img = g.createImageData(w, h);
    const rnd = mulberry32(4242);
    const N = 5, pitch = w / Math.round(width / 0.0166); // ~60 LEDs / m
    const jit = Array.from({ length: N * 64 }, () => 0.92 + rnd() * 0.16);
    for (let y = 0; y < h; y++) {
      // strip profile: gaussian rows, plus the frosted diffuser glow between them
      const v = (y + 0.5) / h * N - 0.5;
      const row = Math.round(v), dv = (v - row) * (h / N);
      const core = row >= 0 && row < N ? Math.exp(-(dv * dv) / (2 * (h / N * 0.09) ** 2)) : 0;
      const edge = Math.min(1, Math.min(y, h - 1 - y) / (h * 0.06));
      for (let x = 0; x < w; x++) {
        const li = Math.floor(x / pitch), dx = (x / pitch - li - 0.5);
        const dot = 0.55 + 0.45 * Math.exp(-(dx * dx) / 0.05);
        const val = (0.3 + 0.7 * core * dot * jit[(row * 64 + li) % jit.length]) * (0.55 + 0.45 * edge);
        const o = (y * w + x) * 4;
        const c = Math.round(Math.min(1, val) * 255);
        img.data[o] = c; img.data[o + 1] = c; img.data[o + 2] = c; img.data[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  TEX[key] = t;
  return t;
}

/**
 * LED dot strips (ref m2): instanced 7 mm emitters, 2.5 cm apart, down the two front inner corners (on the LED
 * profiles) and along the gantry's front cross member. Unlit, tone-mapped; ±12 % per-dot brightness.
 */
export function createLedDots({ gain = 2, color = new THREE.Color(1, 1, 1) } = {}) {
  const pts = [];
  const PROF = 0.013;
  const yb = PLAY.floorY + 0.03, yt = CABINET.glassTopY - 0.07;
  const step = 0.025;
  for (const sx of [-1, 1]) {
    const x = sx * (PLAY.maxX - PROF + 0.0005), z = PLAY.maxZ - PROF + 0.0005;
    for (let y = yb; y <= yt; y += step) pts.push([x, y, z, 1 - 0.2 * (1 - (y - yb) / (yt - yb))]); // 20 % darker at the bottom
  }
  // top front rail: on the front face of the gantry's front cross member (claw.js: y gantryY + 0.026, z maxZ - 0.012)
  const yr = 1.74 + 0.026, zr = PLAY.maxZ - 0.012 + 0.0105;
  for (let x = -PLAY.maxX + 0.04; x <= PLAY.maxX - 0.04 + 1e-6; x += step) pts.push([x, yr, zr, 1]);
  const geo = new THREE.SphereGeometry(0.0035, 10, 6);
  const mat = new THREE.MeshBasicMaterial({ name: 'photo-led-dots', color: 0xffffff });
  const mesh = new THREE.InstancedMesh(geo, mat, pts.length);
  mesh.name = 'photo-led-dots';
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  const rnd = mulberry32(77);
  const base = pts.map((p) => p[3] * (0.88 + rnd() * 0.24));
  pts.forEach((p, i) => { m4.makeTranslation(p[0], p[1], p[2]); mesh.setMatrixAt(i, m4); });
  function paint(col, k) {
    pts.forEach((p, i) => mesh.setColorAt(i, c.copy(col).multiplyScalar(k * base[i])));
    mesh.instanceColor.needsUpdate = true;
  }
  let col = color.clone(), k = gain;
  paint(col, k);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return {
    mesh,
    setColor(cc) { col.copy(cc); paint(col, k); },
    setGain(nk) { k = nk; paint(col, k); },
    dispose() { geo.dispose(); mat.dispose(); mesh.removeFromParent(); },
  };
}

const PINK = new THREE.Color(1.0, 0.24, 0.6), CYAN = new THREE.Color(0.16, 0.85, 1.0);

/**
 * View-dependent reflection layer for the glass panes (front + sides): the hall's vertical neon strips
 * reflected by the pane (reflect(V, N) → azimuth → soft vertical bands), a Schlick Fresnel sheen that
 * brightens at grazing angles, both broken up by the fingerprint / smear map. Additive, tone-mapped, no depth
 * write; rendered after the glass. Names start with 'glass-' so the interior probe hides them.
 * @param {{fingerprints?:THREE.Texture, strength?:number}} o
 */
export function createGlassSheen({ fingerprints = null, strength = 2 } = {}) {
  const U = {
    uK: { value: strength },
    uFp: { value: fingerprints },
    uHasFp: { value: fingerprints ? 1 : 0 },
    // world azimuths (atan(R.x, R.z)) + colours of the reflected hall neon: pink left / cyan right behind the
    // camera for the front pane, one more each side for the side panes
    // (6 strips round the hall: about one falls on any pane from the usual poses)
    uAz: { value: [-0.5, 0.42, -1.0, 1.05, -1.75, 1.8] },
    uCol: { value: [PINK, CYAN, CYAN, PINK, PINK, CYAN].map((c) => c.clone()) },
    uSheen: { value: new THREE.Color(0.55, 0.5, 0.75) },
  };
  const mat = new THREE.ShaderMaterial({
    name: 'photo-glass-sheen',
    uniforms: U,
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uK; uniform sampler2D uFp; uniform float uHasFp;
      uniform float uAz[6]; uniform vec3 uCol[6]; uniform vec3 uSheen;
      varying vec3 vW; varying vec3 vN; varying vec2 vUv;
      void main() {
        vec3 V = normalize(vW - cameraPosition);
        vec3 N = normalize(vN);
        if (dot(N, V) > 0.0) N = -N;
        float cosT = clamp(dot(-V, N), 0.0, 1.0);
        float F = 0.04 + 0.96 * pow(1.0 - cosT, 5.0);
        vec3 R = reflect(V, N);
        float az = atan(R.x, R.z);
        // reflected strips: soft vertical bands, only for reflected rays near the horizon (the tubes stand
        // 0.3-2 m high in the hall), fading toward the pane's top and bottom edges
        float band = smoothstep(-0.35, -0.05, R.y) * (1.0 - smoothstep(0.35, 0.75, R.y));
        vec3 c = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          float d = az - uAz[i];
          d = mod(d + 3.14159265, 6.2831853) - 3.14159265;
          // no wide halo term: at oblique poses it spread into a teal veil over the hall (impl/fix2-claw/sbs-glassCorner)
          c += uCol[i] * exp(-d * d / 0.0022);
        }
        float fp = uHasFp > 0.5 ? texture2D(uFp, vUv * vec2(3.5, 3.0)).r : 0.5;
        float smudge = 0.85 + 0.3 * fp;              // streaks break up over fingerprints (subtle: a strong
                                                     // modulation read as a dirty veil at grazing angles)
        float edge = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
        // a few % at normal incidence (× strength 2 ≈ the judges' 8 %), stronger at grazing angles
        vec3 col = c * band * (0.06 + 0.3 * F) * smudge + uSheen * F * 0.025 * (0.85 + 0.3 * fp);
        gl_FragColor = vec4(col * uK * edge, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: true,
  });
  const group = new THREE.Group();
  group.name = 'glass-sheen';
  const GT = CABINET.glassThickness;
  const gh = CABINET.glassTopY - CABINET.glassBottomY, gy = (CABINET.glassTopY + CABINET.glassBottomY) / 2;
  const w = PLAY.maxX - PLAY.minX, d = PLAY.maxZ - PLAY.minZ;
  const geoF = new THREE.PlaneGeometry(w, gh), geoS = new THREE.PlaneGeometry(d, gh);
  const front = new THREE.Mesh(geoF, mat);
  front.position.set(0, gy, PLAY.maxZ + GT + 0.0006);
  front.name = 'glass-sheen-front';
  const left = new THREE.Mesh(geoS, mat);
  left.rotation.y = -Math.PI / 2;
  left.position.set(PLAY.minX - GT - 0.0006, gy, 0);
  left.name = 'glass-sheen-left';
  const right = new THREE.Mesh(geoS, mat);
  right.rotation.y = Math.PI / 2;
  right.position.set(PLAY.maxX + GT + 0.0006, gy, 0);
  right.name = 'glass-sheen-right';
  for (const m of [front, left, right]) { m.renderOrder = 12; m.castShadow = m.receiveShadow = false; group.add(m); }
  return {
    group,
    uniforms: U,
    dispose() { geoF.dispose(); geoS.dispose(); mat.dispose(); group.removeFromParent(); },
  };
}

/**
 * Printed back-lit acrylic panel over the roof's front fascia beam (was a flat pink box face): accent colour ×
 * a print (centre-bright, ends 40 % darker, faint stars, chrome pinstripes), clearcoated, faintly back-lit.
 * Sits between the top-of-glass neon tube and the marquee box.
 */
export function createFasciaPanel({ renderer, color }) {
  const HW = CABINET.width / 2, HD = CABINET.depth / 2, POST = CABINET.postSize;
  const y0 = CABINET.glassTopY + 0.0125, y1 = CABINET.roofTopY - 0.004;
  const w = 2 * (HW - POST) - 0.012, h = y1 - y0;
  const tex = canvasTexture(1024, Math.max(32, Math.round((1024 * h) / w) * 2), (g, W, H) => {
    // horizontal falloff: 1 at the centre, 0.6 at the ends; vertical: brighter middle band
    const gx = g.createLinearGradient(0, 0, W, 0);
    gx.addColorStop(0, '#999999'); gx.addColorStop(0.5, '#ffffff'); gx.addColorStop(1, '#999999');
    g.fillStyle = gx;
    g.fillRect(0, 0, W, H);
    const gy = g.createLinearGradient(0, 0, 0, H);
    gy.addColorStop(0, 'rgba(0,0,0,0.28)'); gy.addColorStop(0.45, 'rgba(0,0,0,0)'); gy.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = gy;
    g.fillRect(0, 0, W, H);
    // faint star print (10 % contrast)
    const rnd = mulberry32(5);
    for (let i = 0; i < 46; i++) {
      starPath(g, rnd() * W, H * (0.25 + rnd() * 0.5), H * (0.06 + rnd() * 0.07), H * 0.03, 5, rnd());
      g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)';
      g.fill();
    }
    // pinstripes top / bottom (lighter print)
    g.fillStyle = 'rgba(255,255,255,0.45)';
    g.fillRect(0, H * 0.1, W, Math.max(1, H * 0.035));
    g.fillRect(0, H * 0.865, W, Math.max(1, H * 0.035));
  }, { srgb: true });
  tex.anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);
  const mat = new THREE.MeshPhysicalMaterial({
    name: 'photo-fascia', map: tex, color: color.clone().multiplyScalar(0.78), roughness: 0.25, metalness: 0,
    clearcoat: 1, clearcoatRoughness: 0.05, emissive: color.clone(), emissiveMap: tex, emissiveIntensity: 0.22,
  });
  const geo = new THREE.PlaneGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'photo-fascia';
  mesh.position.set(0, (y0 + y1) / 2, HD + 0.0007);
  mesh.receiveShadow = true;
  return {
    mesh,
    material: mat,
    setColor(c) { mat.color.copy(c).multiplyScalar(0.78); mat.emissive.copy(c); },
    dispose() { geo.dispose(); mat.dispose(); tex.dispose(); mesh.removeFromParent(); },
  };
}

/**
 * Neon tube variation (MeshBasic 'neon-tubes', cabinet-group space): left strips 15 % dimmer than right, back
 * corners 25 % dimmer than front, and a 20 % fade toward the bottom of each run, so the tubes stop reading as
 * identical full-intensity UI strokes. Chain-safe patch via the photo pipeline's chainPatch.
 */
export function neonVariation(material, chainPatch) {
  chainPatch(material, 'claw-neon-variation', () => '1', (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vNeonK;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	vNeonK = (0.85 + 0.15 * smoothstep(-0.3, 0.3, position.x)) * (position.z < 0.0 ? 0.75 : 1.0)
	       * mix(0.8, 1.0, smoothstep(0.1, 1.8, position.y));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vNeonK;')
      .replace('#include <opaque_fragment>', 'outgoingLight *= vNeonK;\n#include <opaque_fragment>');
  });
}
