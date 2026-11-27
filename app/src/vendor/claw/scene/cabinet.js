// Claw machine cabinet (visual only). Every dimension comes from config.js so the meshes line up
// with the physics colliders that core builds from the same numbers.
//
// Note on the roof: CABINET.glassTopY..roofTopY is built as a narrow lacquered frame (same 4 cm
// width as the corner posts) with an open top, so the overhead 'top' camera can see into the
// play field without a mirror glare from the overhead light; the marquee is a slim light-box standing on the front roof beam.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CABINET, PLAY, CHUTE, SHAFT, PRIZE, PANEL, CLAW, panelTopY } from '../config.js';
import { canvasTexture, coverTexture, roundRect, starPath, neonText, FONT_STACK, mulberry32 } from '../textures.js';

const C = CABINET;
const HW = C.width / 2;
const HD = C.depth / 2;
const BODY_BOTTOM = 0.035; // leveling feet below
const POST = C.postSize;
const GLASS_T = C.glassThickness;
const SLOPE = Math.atan2(PANEL.topBackY - PANEL.topFrontY, PANEL.frontZ - PANEL.backZ);
const MARQUEE_BACK_Z = 0.4;

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------
function mesh(geo, mat, { cast = true, receive = true, name } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  if (name) m.name = name;
  return m;
}

function boxFrom(x0, x1, y0, y1, z0, z1, mat, opts) {
  const m = mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat, opts);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return m;
}

function rboxFrom(x0, x1, y0, y1, z0, z1, r, mat, opts, seg = 3) {
  const m = mesh(new RoundedBoxGeometry(x1 - x0, y1 - y0, z1 - z0, seg, r), mat, opts);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return m;
}

const _up = new THREE.Vector3(0, 1, 0);
function rodBetween(a, b, r, mat, opts, radial = 12) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const m = mesh(new THREE.CylinderGeometry(r, r, len, radial, 1), mat, opts);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(_up, dir.normalize());
  return m;
}

function rectShape(x0, y0, x1, y1) {
  const s = new THREE.Shape();
  s.moveTo(x0, y0);
  s.lineTo(x1, y0);
  s.lineTo(x1, y1);
  s.lineTo(x0, y1);
  s.closePath();
  return s;
}

function rectPath(x0, y0, x1, y1) {
  const p = new THREE.Path();
  p.moveTo(x0, y0);
  p.lineTo(x0, y1);
  p.lineTo(x1, y1);
  p.lineTo(x1, y0);
  p.closePath();
  return p;
}

function roundedRectShape(x0, y0, x1, y1, r, ShapeCtor = THREE.Shape) {
  const s = new ShapeCtor();
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r);
  s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1);
  s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r);
  s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

/**
 * Physically-plausible thin glass: adds reflections on top of what is behind, dims it slightly.
 * Direct (punctual-light) specular is scaled down: our lights are ideal points, whose mirror
 * glints on perfectly smooth glass would bloom into distracting orbs; env reflections stay.
 */
// photoreal WP0: directSpecular default 0.12 -> 0 (point-light glints on the panes read as orbs; env reflections stay)
function makeGlassMaterial({ opacity = 0.06, envMapIntensity = 1.5, roughness = 0.03, tint = 0x000000, directSpecular = 0 } = {}) {
  const m = new THREE.MeshPhysicalMaterial({
    color: tint,
    metalness: 0,
    roughness,
    ior: 1.52,
    specularIntensity: 1,
    envMapIntensity,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  return scaleDirectSpecular(m, directSpecular);
}

/** Patch a lit material so punctual-light specular is multiplied by k (env reflections untouched). */
function scaleDirectSpecular(m, k) {
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>\n\treflectedLight.directSpecular *= ${k.toFixed(3)};`,
    );
  };
  m.customProgramCacheKey = () => `ds-${k.toFixed(3)}`;
  return m;
}

/**
 * photoreal WP0: the smoked back mirror ('backdrop-print') mirrored every interior point light as a white orb.
 * Zero its punctual-light specular, base and clearcoat lobes (env reflections untouched). Chains any previous patch.
 */
function noDirectSpecular(m) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>\n\treflectedLight.directSpecular *= 0.0;\n#ifdef USE_CLEARCOAT\n\tclearcoatSpecularDirect *= 0.0;\n#endif`,
    );
  };
  m.customProgramCacheKey = () => `${prevKey?.call(m) ?? ''}|wp0-nods`;
  return m;
}

function noiseTexture(size, seed, amp = 1) {
  const rnd = mulberry32(seed);
  const t = canvasTexture(
    size,
    size,
    (g, w, h) => {
      const img = g.createImageData(w, h);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = 128 + (rnd() - 0.5) * 255 * amp;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    },
    { srgb: false },
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function haloTexture() {
  return canvasTexture(
    64,
    64,
    (g, w, h) => {
      const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.3, 'rgba(255,255,255,0.4)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    },
    { srgb: false },
  );
}

/** Soft large-scale roughness variation (0.7..1.0) so env highlights break up like real paint. */
function paintRoughnessTexture() {
  const rnd = mulberry32(4242);
  const t = canvasTexture(
    256,
    256,
    (g, w, h) => {
      g.fillStyle = 'rgb(230,230,230)';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) {
        const x = rnd() * w, y = rnd() * h, r = 20 + rnd() * 70, v = Math.round(178 + rnd() * 77);
        for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
          gr.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
          gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
          g.fillStyle = gr;
          g.fillRect(x + ox - r, y + oy - r, 2 * r, 2 * r);
        }
      }
    },
    { srgb: false },
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Fine "orange peel" normal map for the lacquer clearcoat (smooth value noise -> normals). */
function orangePeelNormalTexture() {
  const N = 256, G = 48;
  const rnd = mulberry32(5150);
  const grid = new Float32Array(G * G).map(() => rnd());
  const hgt = new Float32Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const fx = (x / N) * G, fy = (y / N) * G;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const at = (i, j) => grid[((j + G) % G) * G + ((i + G) % G)];
      const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      hgt[y * N + x] = a + (b - a) * sy;
    }
  const t = canvasTexture(
    N,
    N,
    (g, w, h) => {
      const img = g.createImageData(w, h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const dx = hgt[y * N + ((x + 1) % N)] - hgt[y * N + ((x - 1 + N) % N)];
          const dy = hgt[((y + 1) % N) * N + x] - hgt[((y - 1 + N) % N) * N + x];
          const nx = -dx * 6, ny = -dy * 6, nz = 1;
          const l = Math.hypot(nx, ny, nz);
          const i = (y * w + x) * 4;
          img.data[i] = (nx / l * 0.5 + 0.5) * 255;
          img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255;
          img.data[i + 2] = (nz / l * 0.5 + 0.5) * 255;
          img.data[i + 3] = 255;
        }
      g.putImageData(img, 0, 0);
    },
    { srgb: false },
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Brushed-metal roughness streaks along V (vertical on posts): 0.65..1.0, multiplies .roughness. */
function brushedRoughnessTexture() {
  const rnd = mulberry32(808);
  const t = canvasTexture(
    256,
    64,
    (g, w, h) => {
      for (let x = 0; x < w; x++) {
        const v = Math.round(200 + rnd() * 55 - (rnd() < 0.08 ? 40 : 0));
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(x, 0, 1, h);
      }
    },
    { srgb: false },
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Soft diagonal reflection streaks for the front glass (additive overlay, 0..1 luminance). */
function glassStreakTexture() {
  return canvasTexture(
    256,
    512,
    (g, w, h) => {
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      const band = (x, width, a) => {
        g.save();
        g.translate(x, h / 2);
        g.transform(1, 0, -0.35, 1, 0, 0);
        const gr = g.createLinearGradient(-width / 2, 0, width / 2, 0);
        gr.addColorStop(0, 'rgba(255,255,255,0)');
        gr.addColorStop(0.5, `rgba(255,255,255,${a})`);
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.fillRect(-width / 2, -h, width, h * 2);
        g.restore();
      };
      band(w * 0.2, w * 0.2, 0.9);
      band(w * 0.33, w * 0.06, 0.7);
      band(w * 0.86, w * 0.14, 0.45);
      // fade the streaks out toward the bottom (balls stay clear) and the very top
      g.globalCompositeOperation = 'destination-in';
      const v = g.createLinearGradient(0, 0, 0, h);
      v.addColorStop(0, 'rgba(0,0,0,0.5)');
      v.addColorStop(0.18, 'rgba(0,0,0,1)');
      v.addColorStop(0.55, 'rgba(0,0,0,0.45)');
      v.addColorStop(1, 'rgba(0,0,0,0.1)');
      g.fillStyle = v;
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
    },
    { srgb: false },
  );
}

/**
 * Sign-box outline with an arched crown: flat bottom (y0), vertical sides up to ys, a circular arc
 * peaking at yp, all corners filleted (radius rc).
 */
function archShape(halfW, y0, ys, yp, rc, ShapeCtor = THREE.Shape) {
  const sag = yp - ys;
  const R = (halfW * halfW + sag * sag) / (2 * sag);
  const cy = yp - R;
  const a0 = Math.atan2(ys - cy, halfW);
  const a1 = Math.PI - a0;
  const d = (rc * 1.2) / R;
  const s = new ShapeCtor();
  s.moveTo(-halfW + rc, y0);
  s.lineTo(halfW - rc, y0);
  s.quadraticCurveTo(halfW, y0, halfW, y0 + rc);
  s.lineTo(halfW, ys - rc);
  s.quadraticCurveTo(halfW, ys, Math.cos(a0 + d) * R, cy + Math.sin(a0 + d) * R);
  s.absarc(0, cy, R, a0 + d, a1 - d, false);
  s.quadraticCurveTo(-halfW, ys, -halfW, ys - rc);
  s.lineTo(-halfW, y0 + rc);
  s.quadraticCurveTo(-halfW, y0, -halfW + rc, y0);
  return s;
}

/** Closed tube through 2D outline points (x, y) at depth z. */
function outlineTube(shape, z, r, divisions = 160, radial = 8) {
  const pts = shape.getSpacedPoints(divisions).slice(0, -1).map((p) => new THREE.Vector3(p.x, p.y, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  return new THREE.TubeGeometry(curve, divisions, r, radial, true);
}

/**
 * Merge static, opaque meshes under `root` that share a material (and shadow flags) into one
 * mesh each, to cut draw calls. Objects flagged `userData.keep` (and their subtrees) are left
 * alone: animated / interactive parts, transparent glass, instanced meshes.
 */
function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const victims = [];
  const visit = (o) => {
    if (o.userData.keep) return;
    if (o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material) && !o.material.transparent && o.children.length === 0) {
      const key = `${o.material.uuid}|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(o);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => {
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.clearGroups();
      const mtx = new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld);
      g.applyMatrix4(mtx);
      return g;
    });
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mm = new THREE.Mesh(merged, list[0].material);
    mm.castShadow = list[0].castShadow;
    mm.receiveShadow = list[0].receiveShadow;
    mm.name = `merged:${list[0].material.name || list[0].name || 'static'}`;
    root.add(mm);
    victims.push(...list);
  }
  for (const m of victims) {
    m.parent?.remove(m);
    m.geometry.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// canvas art for the desk, labels, display
// ---------------------------------------------------------------------------------------------
function deskGraphicTexture(en = false) {
  const W = 2048;
  const H = 512;
  const toPx = (x) => ((x + HW) / C.width) * W;
  const toPy = (z) => ((z - PANEL.backZ) / (PANEL.frontZ - PANEL.backZ)) * H;
  return canvasTexture(W, H, (g) => {
    // charcoal base with fine texture
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#16141c');
    bg.addColorStop(1, '#0d0c12');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.025)';
    g.lineWidth = 2;
    for (let i = -H; i < W; i += 14) {
      g.beginPath();
      g.moveTo(i, H);
      g.lineTo(i + H, 0);
      g.stroke();
    }
    // candy swoosh along the front edge
    const sw = g.createLinearGradient(0, 0, W, 0);
    sw.addColorStop(0, '#ff3d8e');
    sw.addColorStop(0.5, '#b44bff');
    sw.addColorStop(1, '#2fd3ff');
    g.fillStyle = sw;
    g.globalAlpha = 0.9;
    g.beginPath();
    g.moveTo(0, H * 0.9);
    g.bezierCurveTo(W * 0.3, H * 0.8, W * 0.6, H * 0.98, W, H * 0.86);
    g.lineTo(W, H);
    g.lineTo(0, H);
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillRect(0, H - 6, W, 6);

    // joystick zone
    const jx = toPx(PANEL.joystick.x);
    const jy = toPy(PANEL.joystick.z);
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(jx, jy, 112, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = 'rgba(255,61,142,0.65)';
    g.lineWidth = 3;
    g.setLineDash([10, 12]);
    g.beginPath();
    g.arc(jx, jy, 128, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#ffd23f';
    for (let k = 0; k < 4; k++) {
      g.save();
      g.translate(jx, jy);
      g.rotate((k * Math.PI) / 2);
      g.beginPath();
      g.moveTo(0, -176);
      g.lineTo(22, -146);
      g.lineTo(-22, -146);
      g.closePath();
      g.fill();
      g.restore();
    }
    g.font = `900 34px ${FONT_STACK}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillText(en ? 'CLAW' : 'КЛЕШНЯ', jx - 290, jy);

    const label = (text, x, y, size, color) => {
      g.font = `900 ${size}px ${FONT_STACK}`;
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 8;
      g.strokeText(text, x, y);
      g.fillStyle = color;
      g.fillText(text, x, y);
    };
    // start / drop zones
    const sx = toPx(PANEL.startButton.x);
    const sy = toPy(PANEL.startButton.z);
    g.fillStyle = 'rgba(60,255,140,0.12)';
    g.beginPath();
    g.arc(sx, sy, 78, 0, Math.PI * 2);
    g.fill();
    label(en ? 'START' : 'СТАРТ', sx, sy + 112, 40, '#6dff9e');
    const dx = toPx(PANEL.dropButton.x);
    const dy = toPy(PANEL.dropButton.z);
    g.fillStyle = 'rgba(255,60,80,0.14)';
    g.beginPath();
    g.arc(dx, dy, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,90,110,0.6)';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(dx, dy, 128, 0, Math.PI * 2);
    g.stroke();
    label(en ? 'DROP!' : 'ХВАТАЙ!', dx, dy + 168, 44, '#ff5d73');
    // stars on the right
    g.fillStyle = '#ffd23f';
    starPath(g, W - 150, H * 0.45, 46, 19);
    g.fill();
    g.fillStyle = '#ff3d8e';
    starPath(g, W - 250, H * 0.62, 26, 11);
    g.fill();
    g.fillStyle = '#2fd3ff';
    starPath(g, W - 80, H * 0.7, 20, 8);
    g.fill();
    // left hint
    g.font = `700 28px ${FONT_STACK}`;
    g.fillStyle = 'rgba(255,255,255,0.4)';
    g.fillText(en ? '1 COIN = 1 PLAY' : '1 МОНЕТА = 1 ИГРА', toPx(-0.38), H * 0.82);
  });
}

/** Clean control-panel top for the embed look: deep black lacquer with faint silk-screened rings. */
function deskPanelTexture() {
  const W = 2048;
  const H = 512;
  const toPx = (x) => ((x + HW) / C.width) * W;
  const toPy = (z) => ((z - PANEL.backZ) / (PANEL.frontZ - PANEL.backZ)) * H;
  return canvasTexture(W, H, (g) => {
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0c0b11');
    bg.addColorStop(1, '#07070a');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.14)';
    g.lineWidth = 3;
    const ring = (x, z, r) => {
      g.beginPath();
      g.arc(toPx(x), toPy(z), r, 0, Math.PI * 2);
      g.stroke();
    };
    ring(PANEL.joystick.x, PANEL.joystick.z, 120);
    ring(PANEL.startButton.x, PANEL.startButton.z, 72);
    ring(PANEL.dropButton.x, PANEL.dropButton.z, 112);
    g.font = `600 26px ${SIGN_FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.fillText('START', toPx(PANEL.startButton.x), toPy(PANEL.startButton.z) + 104);
    g.fillText('DROP', toPx(PANEL.dropButton.x), toPy(PANEL.dropButton.z) + 144);
    // thin pinstripe inset from the edges
    g.strokeStyle = 'rgba(255,255,255,0.08)';
    g.lineWidth = 2;
    roundRect(g, 18, 18, W - 36, H - 36, 14);
    g.stroke();
  });
}

function flapLabelTexture(aspect = 1, en = false) {
  const prize = en ? 'PRIZE' : 'ПРИЗ';
  const push = en ? '▲ PUSH ▲' : '▲ ТОЛКНИ ▲';
  // covers the whole flap; the text stays in the top and bottom strips because a won ball
  // rests at mid-height behind the flap and must stay visible
  return canvasTexture(512, Math.round(512 / aspect), (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.font = `900 100px ${FONT_STACK}`;
    g.strokeStyle = 'rgba(40,0,30,0.9)';
    g.lineWidth = 15;
    g.strokeText(prize, w / 2, h * 0.14);
    g.fillStyle = '#ffe14d';
    g.fillText(prize, w / 2, h * 0.14);
    g.font = `800 40px ${FONT_STACK}`;
    g.lineWidth = 8;
    g.strokeText(push, w / 2, h * 0.915);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.fillText(push, w / 2, h * 0.915);
  });
}

function coinPlateTexture(en = false) {
  return canvasTexture(256, 400, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, w, 0);
    bg.addColorStop(0, '#9a9ca6');
    bg.addColorStop(0.5, '#e6e7ee');
    bg.addColorStop(1, '#8d8f99');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // brushed lines
    const rnd = mulberry32(9);
    for (let y = 0; y < h; y += 2) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${rnd() * 0.08})`;
      g.fillRect(0, y, w, 1);
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 44px ${FONT_STACK}`;
    g.fillStyle = '#1a1a22';
    g.fillText(en ? 'COIN' : 'МОНЕТА', w / 2, 46);
    g.font = `700 26px ${FONT_STACK}`;
    g.fillStyle = '#33343c';
    g.fillText(en ? '1 PLAY' : '1 ИГРА', w / 2, h - 34);
  });
}

function instructionTexture(en = false) {
  return canvasTexture(600, 500, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#fff7fb');
    bg.addColorStop(1, '#ffe3f1');
    g.fillStyle = bg;
    roundRect(g, 0, 0, w, h, 34);
    g.fill();
    g.strokeStyle = '#ff3d8e';
    g.lineWidth = 10;
    roundRect(g, 12, 12, w - 24, h - 24, 26);
    g.stroke();
    g.fillStyle = '#ff3d8e';
    roundRect(g, 12, 12, w - 24, 92, 26);
    g.fill();
    g.fillRect(12, 70, w - 24, 34);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 52px ${FONT_STACK}`;
    g.fillStyle = '#ffffff';
    g.fillText(en ? 'HOW TO PLAY' : 'КАК ИГРАТЬ', w / 2, 60);
    const steps = en ? ['Insert a coin', 'Press START', 'Move the claw', 'Hit DROP!'] : ['Вставь монету', 'Нажми СТАРТ', 'Двигай клешню', 'Жми ХВАТАЙ!'];
    const cols = ['#ff9f1c', '#16c45a', '#3d8bff', '#f0101e'];
    g.textAlign = 'left';
    steps.forEach((t, i) => {
      const y = 158 + i * 84;
      g.fillStyle = cols[i];
      g.beginPath();
      g.arc(70, y, 30, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.font = `900 36px ${FONT_STACK}`;
      g.textAlign = 'center';
      g.fillText(String(i + 1), 70, y + 2);
      g.textAlign = 'left';
      g.fillStyle = '#3a1640';
      g.font = `800 40px ${FONT_STACK}`;
      g.fillText(t, 120, y + 2);
    });
  });
}

function speakerTexture() {
  // perforated metal grille: satin grey plate with dark holes
  return canvasTexture(256, 256, (g, w, h) => {
    const bg = g.createRadialGradient(w * 0.4, h * 0.35, 10, w / 2, h / 2, w * 0.6);
    bg.addColorStop(0, '#8a8c96');
    bg.addColorStop(1, '#4a4c55');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#050507';
    for (let y = 6; y < h; y += 11) {
      for (let x = 6 + ((y / 11) % 2) * 5.5; x < w; x += 11) {
        g.beginPath();
        g.arc(x, y, 3.6, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

function floorAOTexture() {
  // darker toward the glass walls and the chute guards (cheap ambient occlusion)
  return canvasTexture(
    512,
    512,
    (g, w, h) => {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      const edge = (x0, y0, x1, y1, a) => {
        const gr = g.createLinearGradient(x0, y0, x1, y1);
        gr.addColorStop(0, `rgba(0,0,0,${a})`);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) || w, Math.abs(y1 - y0) || h);
      };
      const d = 46;
      edge(0, 0, d, 0, 0.55);
      edge(w, 0, w - d, 0, 0.55);
      edge(0, 0, 0, d, 0.55);
      edge(0, h, 0, h - d, 0.55);
    },
    { srgb: false },
  );
}

// 7-segment geometry (unit box 0..1 x 0..2)
const SEGMENTS = {
  a: [[0.12, 0], [0.88, 0], [0.76, 0.12], [0.24, 0.12]],
  b: [[0.9, 0.04], [1, 0.14], [1, 0.9], [0.9, 0.98], [0.82, 0.92], [0.82, 0.14]],
  c: [[0.9, 1.02], [1, 1.1], [1, 1.86], [0.9, 1.96], [0.82, 1.86], [0.82, 1.08]],
  d: [[0.24, 1.88], [0.76, 1.88], [0.88, 2], [0.12, 2]],
  e: [[0.1, 1.02], [0.18, 1.08], [0.18, 1.86], [0.1, 1.96], [0, 1.86], [0, 1.1]],
  f: [[0.1, 0.04], [0.18, 0.14], [0.18, 0.92], [0.1, 0.98], [0, 0.9], [0, 0.14]],
  g: [[0.12, 1], [0.24, 0.93], [0.76, 0.93], [0.88, 1], [0.76, 1.07], [0.24, 1.07]],
};
const DIGIT_SEGS = {
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', ' ': '',
};

function drawSevenSeg(g, ch, x, y, w, h, on, off) {
  const lit = DIGIT_SEGS[ch] ?? '';
  g.save();
  g.translate(x, y);
  g.transform(1, 0, -0.09, 1, 0, 0);
  for (const [name, poly] of Object.entries(SEGMENTS)) {
    g.beginPath();
    poly.forEach(([px, py], i) => {
      const X = px * w + h * 0.09;
      const Y = (py / 2) * h;
      if (i === 0) g.moveTo(X, Y);
      else g.lineTo(X, Y);
    });
    g.closePath();
    const isOn = lit.includes(name);
    g.fillStyle = isOn ? on : off;
    g.shadowColor = isOn ? on : 'transparent';
    g.shadowBlur = isOn ? 14 : 0;
    g.fill();
  }
  g.restore();
}


// ---------------------------------------------------------------------------------------------
// procedural marquee title art (embed mode): neon/glossy title + sparkles, stars and balls,
// coloured from the current style
// ---------------------------------------------------------------------------------------------
const _WHITE = new THREE.Color(1, 1, 1);
const _BLACK = new THREE.Color(0, 0, 0);
const _tc = new THREE.Color();
const _hsl = { h: 0, s: 0, l: 0 };
function cssMix(c, to = null, k = 0) {
  _tc.copy(c);
  if (to) _tc.lerp(to, k);
  return _tc.getStyle();
}
/** Same hue, lightness clamped into [lo, hi] (keeps text / glow readable for very dark or pale picks). */
function vivid(c, lo, hi, out = new THREE.Color()) {
  c.getHSL(_hsl);
  return out.setHSL(_hsl.h, _hsl.s, THREE.MathUtils.clamp(_hsl.l, lo, hi));
}

function splitTitle(text) {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const d = Math.max(a.length, b.length);
    if (!best || d < best.d) best = { d, lines: [a, b] };
  }
  return best.lines;
}

function drawTitleArt(g, w, h, rawText, pal) {
  const text = String(rawText ?? '').trim();
  const body = pal.body;
  const accent = vivid(pal.accent, 0.5, 0.72);
  const led = vivid(pal.led, 0.48, 0.66);
  const rnd = mulberry32(1337);
  g.save();
  g.clearRect(0, 0, w, h);
  // background: lit body colour, darker toward the edges
  const bgc = vivid(body, 0.12, 0.5);
  const bg = g.createRadialGradient(w / 2, h * 0.55, h * 0.1, w / 2, h * 0.55, w * 0.6);
  bg.addColorStop(0, cssMix(bgc, _WHITE, 0.1));
  bg.addColorStop(0.55, cssMix(bgc, _BLACK, 0.4));
  bg.addColorStop(1, cssMix(bgc, _BLACK, 0.85));
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // sunburst
  const cx = w / 2, cy = h * 0.55;
  g.fillStyle = cssMix(accent);
  g.globalAlpha = 0.14;
  const N = 28;
  for (let i = 0; i < N; i += 2) {
    const a0 = (i / N) * Math.PI * 2, a1 = ((i + 1) / N) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a0) * w, cy + Math.sin(a0) * w);
    g.lineTo(cx + Math.cos(a1) * w, cy + Math.sin(a1) * w);
    g.closePath();
    g.fill();
  }
  g.globalAlpha = 1;
  // halftone dots along top and bottom
  g.fillStyle = cssMix(led);
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < w; x += 22) {
      const r = 4.2 - y * 1.3;
      g.globalAlpha = 0.35;
      g.beginPath();
      g.arc(x + (y % 2) * 11, 26 + y * 16, r, 0, Math.PI * 2);
      g.arc(x + (y % 2) * 11, h - 26 - y * 16, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;
  // glossy balls in the corners
  const ballCols = [accent, led, body.clone().lerp(_WHITE, 0.45), vivid(pal.accent, 0.5, 0.7).offsetHSL(0.12, 0, 0), led.clone().offsetHSL(-0.1, 0, 0.05)];
  const balls = [
    [0.055, 0.86, 0.2], [0.135, 1.0, 0.15], [0.03, 0.42, 0.1], [0.115, 0.6, 0.075],
    [0.945, 0.84, 0.19], [0.865, 1.0, 0.14], [0.975, 0.38, 0.1], [0.885, 0.58, 0.07],
  ];
  balls.forEach(([fx, fy, fr], i) => {
    const x = fx * w, y = fy * h, r = fr * h;
    const c = ballCols[i % ballCols.length];
    const gr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.05, x, y, r);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.25, cssMix(c, _WHITE, 0.25));
    gr.addColorStop(0.75, cssMix(c));
    gr.addColorStop(1, cssMix(c, _BLACK, 0.55));
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = r * 0.3;
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.beginPath();
    g.ellipse(x - r * 0.38, y - r * 0.45, r * 0.22, r * 0.12, -0.6, 0, Math.PI * 2);
    g.fill();
  });
  // stars
  const stars = [[0.2, 0.22, 26, accent], [0.8, 0.2, 30, led], [0.25, 0.8, 16, led], [0.76, 0.82, 18, accent], [0.17, 0.5, 12, _WHITE], [0.83, 0.52, 13, _WHITE]];
  for (const [fx, fy, r, c] of stars) {
    g.shadowColor = cssMix(c);
    g.shadowBlur = r * 0.8;
    g.fillStyle = cssMix(c, _WHITE, 0.2);
    starPath(g, fx * w, fy * h, r, r * 0.45);
    g.fill();
  }
  // twinkles
  g.shadowColor = '#ffffff';
  g.shadowBlur = 8;
  g.fillStyle = '#ffffff';
  for (let i = 0; i < 26; i++) {
    const x = rnd() * w, y = rnd() * h, r = 4 + rnd() * 9;
    g.globalAlpha = 0.5 + rnd() * 0.5;
    g.beginPath();
    g.moveTo(x, y - r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.quadraticCurveTo(x, y, x, y + r);
    g.quadraticCurveTo(x, y, x - r, y);
    g.quadraticCurveTo(x, y, x, y - r);
    g.fill();
  }
  g.globalAlpha = 1;
  g.shadowBlur = 0;
  // neon frame
  g.shadowColor = cssMix(led);
  g.shadowBlur = 18;
  g.strokeStyle = cssMix(led);
  g.lineWidth = 7;
  roundRect(g, 9, 9, w - 18, h - 18, 26);
  g.stroke();
  g.shadowBlur = 0;
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = 2;
  roundRect(g, 9, 9, w - 18, h - 18, 26);
  g.stroke();
  // title, auto-fitted (one line, or two when a long title would get too small)
  if (text) {
    const maxW = w * 0.74;
    const fit = (lines, maxH) => {
      g.font = `900 100px ${FONT_STACK}`;
      const mw = Math.max(...lines.map((l) => g.measureText(l).width)) * 1.08 + 30; // skew + outline
      return Math.min((100 * maxW) / mw, maxH);
    };
    let lines = [text];
    let size = fit(lines, h * 0.6);
    const two = splitTitle(text);
    if (two && size < h * 0.32) {
      const s2 = fit(two, h * 0.36);
      if (s2 > size) { lines = two; size = s2; }
    }
    const lh = size * 1.02;
    const y0 = h * 0.53 - ((lines.length - 1) * lh) / 2;
    const dark = cssMix(body, _BLACK, 0.82);
    lines.forEach((line, i) => {
      g.save();
      g.translate(w / 2, y0 + i * lh);
      g.transform(1, 0, -0.1, 1, 0, 0);
      g.font = `900 ${size}px ${FONT_STACK}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      // drop shadow + chunky dark outline
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.strokeStyle = 'rgba(0,0,0,0.55)';
      g.lineWidth = size * 0.24;
      g.strokeText(line, size * 0.04, size * 0.07);
      g.strokeStyle = dark;
      g.lineWidth = size * 0.24;
      g.strokeText(line, 0, 0);
      // neon tube in the LED colour
      neonText(g, line, 0, 0, size, cssMix(led), { core: cssMix(led, _WHITE, 0.6), glow: 1.1 });
      g.font = `900 ${size}px ${FONT_STACK}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      // glossy candy fill in the accent colour
      const fg = g.createLinearGradient(0, -size * 0.45, 0, size * 0.45);
      fg.addColorStop(0, '#ffffff');
      fg.addColorStop(0.42, cssMix(accent, _WHITE, 0.5));
      fg.addColorStop(0.5, cssMix(accent));
      fg.addColorStop(1, cssMix(accent, _BLACK, 0.4));
      g.fillStyle = fg;
      g.fillText(line, 0, 0);
      g.restore();
    });
  }
  g.restore();
}

// ---------------------------------------------------------------------------------------------
// realistic sign face (embed / 'en'): deep backlit diffuser + neon channel lettering
// ---------------------------------------------------------------------------------------------
const SIGN_FONT = '"Futura", "Avenir Next", "Century Gothic", "Montserrat", "Trebuchet MS", "Helvetica Neue", Arial, sans-serif';

function drawSignArt(g, w, h, rawText, pal) {
  const text = String(rawText ?? '').trim().toUpperCase();
  // tube colours with their luminance capped: white / yellow tubes would otherwise blow out to a
  // featureless white blob under the emissive gain + bloom
  const tube = (c) => {
    const o = vivid(c, 0.5, 0.62);
    const lum = 0.2126 * o.r + 0.7152 * o.g + 0.0722 * o.b;
    return o.multiplyScalar(Math.min(1, 0.4 / Math.max(lum, 1e-3)));
  };
  const cLed = tube(pal.led);
  const cAcc = tube(pal.accent);
  pal.body.getHSL(_hsl);
  const base = new THREE.Color().setHSL(_hsl.h, Math.min(_hsl.s, 0.7), 0.055);
  g.save();
  g.clearRect(0, 0, w, h);
  // diffuser backer: lit from inside (brighter in the middle, falling off toward the box walls)
  const bg = g.createRadialGradient(w / 2, h * 0.55, h * 0.05, w / 2, h * 0.55, w * 0.55);
  bg.addColorStop(0, cssMix(base, _WHITE, 0.07));
  bg.addColorStop(0.6, cssMix(base));
  bg.addColorStop(1, cssMix(base, _BLACK, 0.6));
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // a few faint pin-prick stars in the backer print
  const rnd = mulberry32(77);
  for (let i = 0; i < 40; i++) {
    const x = rnd() * w, y = rnd() * h, r = 0.6 + rnd() * 1.6;
    g.fillStyle = `rgba(255,255,255,${0.08 + rnd() * 0.22})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  if (text) {
    const maxW = w * 0.8;
    const font = (s) => `800 ${s}px ${SIGN_FONT}`;
    const fit = (lines, maxH) => {
      g.font = font(100);
      const mw = Math.max(...lines.map((l) => g.measureText(l).width)) + 40;
      return Math.min((100 * maxW) / mw, maxH);
    };
    let lines = [text];
    let size = fit(lines, h * 0.5);
    const two = splitTitle(text);
    // two lines whenever the name splits (a stacked sign like "MIDNIGHT / GRAB") unless that
    // would make the lettering much smaller
    if (two) {
      const s2 = fit(two, h * 0.43);
      if (s2 > size * 0.8) { lines = two; size = s2; }
    }
    const lh = size * (lines.length > 1 ? 1.0 : 1.08);
    const y0 = h * 0.54 - ((lines.length - 1) * lh) / 2;
    const cols = lines.length > 1 ? [cLed, cAcc] : [cAcc];
    lines.forEach((line, i) => {
      const c = cols[i];
      const y = y0 + i * lh;
      g.font = font(size);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      // soft light spill of the tube on the backer
      g.shadowColor = cssMix(c);
      g.shadowBlur = size * 0.6;
      g.globalAlpha = 0.45;
      g.fillStyle = cssMix(c);
      g.fillText(line, w / 2, y);
      g.shadowBlur = size * 0.22;
      g.globalAlpha = 0.7;
      g.fillText(line, w / 2, y);
      g.globalAlpha = 1;
      // standoff shadow of the channel letter
      g.shadowColor = 'rgba(0,0,0,0.8)';
      g.shadowBlur = size * 0.05;
      g.shadowOffsetX = size * 0.025;
      g.shadowOffsetY = size * 0.05;
      g.fillStyle = cssMix(c, _BLACK, 0.55);
      g.fillText(line, w / 2, y);
      g.shadowOffsetX = g.shadowOffsetY = 0;
      // lit acrylic face (saturated) ...
      const fg = g.createLinearGradient(0, y - size * 0.5, 0, y + size * 0.5);
      fg.addColorStop(0, cssMix(c, _WHITE, 0.12));
      fg.addColorStop(0.55, cssMix(c));
      fg.addColorStop(1, cssMix(c, _BLACK, 0.25));
      g.shadowColor = cssMix(c);
      g.shadowBlur = size * 0.06;
      g.fillStyle = fg;
      g.fillText(line, w / 2, y);
      // ... with a white-hot neon tube running round the letter edges
      g.shadowBlur = size * 0.04;
      g.strokeStyle = cssMix(c, _WHITE, 0.6);
      g.lineWidth = Math.max(2, size * 0.028);
      g.strokeText(line, w / 2, y);
    });
    g.shadowBlur = 0;
  }
  g.restore();
}

// ---------------------------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------------------------
export function createCabinet({ scene, textures, renderer, lang = 'ru', title = null, style = null, look = 'classic' }) {
  const EN = lang === 'en';
  // photoreal WP2: look 'photo' = the night-arcade photo hall (vendor/photo). It only changes scalar material
  // values and which decals are built; the shader-level lookdev (imperfection maps, punctual-spec scaling,
  // emissive falloff) is applied by scene/photoLook.js on top. Material names (below) let it find them.
  const PHOTO = look === 'photo';
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
  const group = new THREE.Group();
  group.name = 'cabinet';
  group.userData.ledColor = new THREE.Color(1, 1, 1);

  // ---- materials ---------------------------------------------------------------------------
  const M = {
    lacquer: new THREE.MeshPhysicalMaterial({
      color: 0xff4f9b,
      roughness: 0.36,
      roughnessMap: paintRoughnessTexture(),
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      sheen: 0.25,
      sheenColor: new THREE.Color(0xffb0d8),
      clearcoatNormalMap: orangePeelNormalTexture(),
      clearcoatNormalScale: new THREE.Vector2(0.06, 0.06),
    }),
    lacquerWhite: new THREE.MeshPhysicalMaterial({
      color: 0xf3eff6,
      roughness: 0.28,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
    }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xf4f4f8, metalness: 1, roughness: 0.14 }),
    // brushed stainless posts: vertical grain (anisotropic highlight + streaky roughness)
    post: new THREE.MeshPhysicalMaterial({ color: 0xe6e7ee, metalness: 1, roughness: 0.16, roughnessMap: brushedRoughnessTexture(), anisotropy: 0.55, anisotropyRotation: Math.PI / 2 }),
    satin: new THREE.MeshStandardMaterial({ color: 0xc9cbd3, metalness: 1, roughness: 0.28 }),
    blackPlastic: new THREE.MeshStandardMaterial({ color: 0x0e0e12, roughness: 0.5 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.82 }),
    shaft: new THREE.MeshStandardMaterial({ color: 0x2a2433, roughness: 0.6, side: THREE.DoubleSide }),
    pocket: new THREE.MeshStandardMaterial({ color: 0x2b2830, roughness: 0.85 }), // textured rubber mat
    // dark purple play-field vinyl (like real cranes): no glare from the overhead key, the claw shadow reads
    board: new THREE.MeshPhysicalMaterial({ color: 0x2a1f3d, roughness: 0.6, specularIntensity: 0.5 }),
  };
  M.lacquer.clearcoatNormalMap.repeat.set(5, 5);
  // photoreal WP2: names for scene/photoLook.js (material classes) — harmless for the other looks
  for (const [k, m] of Object.entries(M)) m.name = `cab-${k}`;
  if (PHOTO) {
    // photoreal WP2 (PLAN WP2.3): lacquer without sheen (navy read grey / dusty) and without the orange-peel
    // clearcoat normal (read as crumpled foil); clearcoat 0.55 / 0.09 comes from the embed's calmMachine
    M.lacquer.sheen = 0;
    M.lacquer.clearcoatNormalScale.set(0, 0);
    // chrome: a real mirror (the card env gives it broad, shaped highlights); the brushed posts follow it
    M.chrome.color.setRGB(0.93, 0.93, 0.94);
    M.chrome.roughness = 0.07;
    M.post.color.setRGB(0.93, 0.93, 0.94);
    M.post.roughness = 0.07;
  }
  const deskBump = noiseTexture(256, 77, 1);
  deskBump.repeat.set(18, 18);
  M.desk = new THREE.MeshStandardMaterial({
    color: 0x17161d,
    roughness: PHOTO ? 0.5 : 0.55, // photoreal WP2: no noise bump in the photo look (desk-plastic map instead)
    bumpMap: PHOTO ? null : deskBump,
    bumpScale: 0.6,
  });
  M.desk.name = 'cab-desk'; // photoreal WP2
  M.glass = makeGlassMaterial({ opacity: 0.055, envMapIntensity: 1.6 });
  M.glassSide = makeGlassMaterial({ opacity: 0.05, envMapIntensity: 0.45 });
  // photoreal WP2: the back pane gets its own material in the photo look (it takes the interior probe as env,
  // the side panes the card env); otherwise it is the side material as before
  M.glassBack = PHOTO ? scaleDirectSpecular(M.glassSide.clone(), 0) : M.glassSide; // clone() drops onBeforeCompile
  M.glassEdge = scaleDirectSpecular(
    new THREE.MeshPhysicalMaterial({
      color: 0x8fd6c0,
      roughness: 0.1,
      envMapIntensity: 0.5,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }),
    0.1,
  );
  M.acrylic = makeGlassMaterial({ opacity: 0.13, envMapIntensity: 1.8, tint: 0x2a4652, roughness: 0.08 }); // faintly blue-tinted guard
  M.acrylicEdge = scaleDirectSpecular(
    new THREE.MeshPhysicalMaterial({
      color: 0xd8f4ff,
      roughness: 0.05,
      envMapIntensity: 0.6,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      emissive: new THREE.Color(0x9fe8ff),
      emissiveIntensity: 0.25,
    }),
    0.15,
  );
  // trims that face straight up at the overhead key: keep their env sheen but tame the punctual
  // glint (otherwise every upward edge becomes a blooming white line in the top view)
  M.trim = scaleDirectSpecular(new THREE.MeshStandardMaterial({ color: 0xe6e7ee, metalness: 1, roughness: 0.2 }), 0.2);
  M.channel = scaleDirectSpecular(new THREE.MeshStandardMaterial({ color: 0xb9bcc4, metalness: 1, roughness: 0.32 }), 0.2);
  M.capRubber = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.6 });
  // secondary paint (roof frame, ledge): identical to the body lacquer unless style.accent is set
  M.accent = M.lacquer.clone();
  M.accent.name = 'cab-accent'; // photoreal WP2
  // refs for setStyle (filled in while building)
  const S = {};
  M.smoked = makeGlassMaterial({ opacity: EN ? 0.16 : 0.35, envMapIntensity: 2.2, tint: 0x060408, roughness: 0.04 });
  M.smoked.name = 'cab-smoked'; // photoreal WP2

  // ---- lower cabinet body ------------------------------------------------------------------
  const body = new THREE.Group();
  body.name = 'lower-body';
  group.add(body);
  const PANEL_T = 0.022;
  for (const s of [-1, 1]) {
    body.add(
      rboxFrom(s > 0 ? HW - PANEL_T : -HW, s > 0 ? HW : -HW + PANEL_T, BODY_BOTTOM, C.baseTopY, -HD, HD, 0.007, M.lacquer),
    );
  }
  body.add(rboxFrom(-HW + PANEL_T - 0.001, HW - PANEL_T + 0.001, BODY_BOTTOM, C.baseTopY, -HD, -HD + 0.02, 0.006, M.lacquer));
  // back of the cabinet: service door with lock, vent slots, serial plate, power cord to the floor
  {
    const zb = -HD - 0.0008;
    const groove = new THREE.MeshStandardMaterial({ color: 0x2a0a18, roughness: 0.7 });
    S.groove = groove;
    const dx0 = -0.25, dx1 = 0.25, dy0 = 0.14, dy1 = 0.7, gw = 0.003;
    body.add(boxFrom(dx0, dx1, dy1 - gw, dy1, zb - 0.0004, zb + 0.001, groove, { cast: false }));
    body.add(boxFrom(dx0, dx1, dy0, dy0 + gw, zb - 0.0004, zb + 0.001, groove, { cast: false }));
    body.add(boxFrom(dx0, dx0 + gw, dy0, dy1, zb - 0.0004, zb + 0.001, groove, { cast: false }));
    body.add(boxFrom(dx1 - gw, dx1, dy0, dy1, zb - 0.0004, zb + 0.001, groove, { cast: false }));
    const lock = mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.008, 24).rotateX(Math.PI / 2), M.chrome);
    lock.position.set(dx1 - 0.035, (dy0 + dy1) / 2, zb - 0.004);
    body.add(lock);
    const keyway = boxFrom(-0.0012, 0.0012, -0.005, 0.005, -0.0012, 0.0012, M.blackPlastic, { cast: false });
    keyway.position.add(lock.position).add(new THREE.Vector3(0, 0, -0.004));
    body.add(keyway);
    // vent slots above the door
    for (let i = 0; i < 6; i++) {
      const y = 0.76 + i * 0.022;
      body.add(rboxFrom(-0.2, 0.2, y, y + 0.008, zb - 0.0006, zb + 0.002, 0.003, M.blackPlastic, { cast: false }, 2));
    }
    // serial / rating plate
    const plate = mesh(new THREE.PlaneGeometry(0.075, 0.045), new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 0.8, roughness: 0.35 }), { cast: false });
    plate.rotation.y = Math.PI;
    plate.position.set(-0.32, 0.6, zb - 0.0005);
    body.add(plate);
    for (let i = 0; i < 4; i++) {
      const ln = boxFrom(-0.0, 0.05 - (i % 2) * 0.015, 0, 0.0025, 0, 0.0004, M.blackPlastic, { cast: false });
      ln.position.set(-0.345 + 0.0, 0.612 - i * 0.008, zb - 0.0009);
      body.add(ln);
    }
    // power cord: from a strain-relief grommet near the bottom, sagging down to the carpet
    const cx = 0.3, cy = 0.13;
    const grom = mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.012, 16).rotateX(Math.PI / 2), M.rubber);
    grom.position.set(cx, cy, zb - 0.006);
    body.add(grom);
    // photoreal r3: the cord used to run out 0.45 m to the right on the floor: at card size, past the cabinet's right
    // edge, it read as a stray black hairline on the glossy floor (judges). It now drops to the floor in a short loop
    // and runs back along the cabinet's back edge toward the middle (to a floor outlet), hidden by the cabinet from
    // the front / 3/4 views (the passive-preview orbit included); seen from behind it is a proper 9 mm cord.
    const cord = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cx, cy, zb - 0.01), new THREE.Vector3(cx + 0.005, cy - 0.04, zb - 0.035),
      new THREE.Vector3(cx - 0.01, 0.03, zb - 0.06), new THREE.Vector3(cx - 0.05, 0.0055, zb - 0.07),
      new THREE.Vector3(cx - 0.2, 0.0055, zb - 0.06), new THREE.Vector3(cx - 0.36, 0.0055, zb - 0.075),
    ]);
    body.add(mesh(new THREE.TubeGeometry(cord, 48, 0.0045, 8, false), M.rubber));
    // floor outlet box the cord plugs into
    const outlet = mesh(new THREE.BoxGeometry(0.06, 0.018, 0.04), M.blackPlastic);
    outlet.position.set(cx - 0.39, 0.009, zb - 0.075);
    body.add(outlet);
  }
  {
    // front panel with the prize door opening
    const s = rectShape(-HW + PANEL_T - 0.001, BODY_BOTTOM, HW - PANEL_T + 0.001, C.baseTopY);
    s.holes.push(rectPath(PRIZE.minX, PRIZE.doorBottomY, PRIZE.maxX, PRIZE.doorTopY));
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false, curveSegments: 4 });
    const front = mesh(geo, M.lacquer, { name: 'front-panel' });
    front.position.z = HD - 0.02;
    body.add(front);
  }
  // vinyl side art (standalone game only; the embed sign look keeps plain lacquer sides)
  if (!EN) {
    const zSpan = C.depth - 0.03;
    const ySpan = C.baseTopY - BODY_BOTTOM - 0.03;
    coverTexture(textures.sideArt, zSpan / ySpan, { biasY: 0.15 });
    textures.sideArt.anisotropy = maxAniso;
    const artMat = new THREE.MeshPhysicalMaterial({
      map: textures.sideArt,
      roughness: 0.38,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
    const geo = new THREE.PlaneGeometry(zSpan, ySpan);
    for (const s of [-1, 1]) {
      const p = mesh(geo, artMat, { cast: false, name: 'side-art' });
      p.rotation.y = (s * Math.PI) / 2;
      p.position.set(s * (HW + 0.0008), BODY_BOTTOM + 0.015 + ySpan / 2, 0);
      body.add(p);
    }
  }
  // chrome T-moulding on the body's vertical edges + top/bottom perimeter
  {
    const r = 0.0075;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        body.add(
          rodBetween(
            new THREE.Vector3(sx * HW, BODY_BOTTOM, sz * HD),
            new THREE.Vector3(sx * HW, C.baseTopY + 0.03, sz * HD),
            r,
            M.chrome,
          ),
        );
      }
    for (const y of [BODY_BOTTOM + 0.002, C.baseTopY + 0.028]) {
      body.add(rodBetween(new THREE.Vector3(-HW, y, HD), new THREE.Vector3(HW, y, HD), r * 0.85, M.chrome));
      body.add(rodBetween(new THREE.Vector3(-HW, y, -HD), new THREE.Vector3(HW, y, -HD), r * 0.85, M.chrome));
      for (const sx of [-1, 1])
        body.add(rodBetween(new THREE.Vector3(sx * HW, y, -HD), new THREE.Vector3(sx * HW, y, HD), r * 0.85, M.chrome));
    }
  }
  // brushed kick plate
  body.add(boxFrom(-HW + 0.01, HW - 0.01, BODY_BOTTOM + 0.006, BODY_BOTTOM + 0.075, HD, HD + 0.003, M.satin));
  // leveling feet
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * (HW - 0.06);
      const z = sz * (HD - 0.06);
      const pad = mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.012, 20), M.rubber);
      pad.position.set(x, 0.006, z);
      const stud = mesh(new THREE.CylinderGeometry(0.007, 0.007, BODY_BOTTOM - 0.012, 10), M.chrome);
      stud.position.set(x, 0.012 + (BODY_BOTTOM - 0.012) / 2, z);
      const nut = mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.007, 6), M.chrome);
      nut.position.set(x, 0.022, z);
      body.add(pad, stud, nut);
    }
  // recessed dark plinth between the feet
  body.add(boxFrom(-HW + 0.03, HW - 0.03, 0.012, BODY_BOTTOM, -HD + 0.03, HD - 0.03, M.blackPlastic, { cast: false }));

  // speaker grille + cash box door on the lower front
  {
    const spkX = (PRIZE.minX + PRIZE.maxX) / 2;
    const spkY = 0.63;
    // photoreal WP2 (PLAN WP2.6): the speaker and the "HOW TO PLAY" card come back in the photo look (English
    // copy) as scale cues — an empty lower front read as a CG box
    if (!EN || PHOTO) {
    const spk = mesh(new THREE.CircleGeometry(0.058, 40), new THREE.MeshStandardMaterial({ map: speakerTexture(), metalness: 0.8, roughness: 0.42 }), { cast: false });
    spk.position.set(spkX, spkY, HD + 0.0015);
    const ring = mesh(new THREE.TorusGeometry(0.06, 0.006, 12, 48), M.chrome);
    ring.position.set(spkX, spkY, HD + 0.002);
    body.add(spk, ring);
    // printed "how to play" sticker
    const card = mesh(
      new THREE.PlaneGeometry(0.3, 0.25),
      // photoreal fix round 2: laminated card in the photo look (roughness 0.25, full clearcoat), was a matte sticker
      new THREE.MeshPhysicalMaterial({ map: instructionTexture(EN), roughness: PHOTO ? 0.25 : 0.4, clearcoat: PHOTO ? 1 : 0.8, clearcoatRoughness: PHOTO ? 0.04 : 0.1 }),
      { cast: false, name: 'instruction-card' },
    );
    card.position.set(0.215, 0.615, HD + (PHOTO ? 0.0032 : 0.0012));
    body.add(card);
    if (PHOTO) {
      // photoreal fix round 2: a 3 mm raised, bevelled black frame behind the card (it had no thickness)
      body.add(rboxFrom(0.215 - 0.157, 0.215 + 0.157, 0.615 - 0.132, 0.615 + 0.132, HD - 0.001, HD + 0.003, 0.0012, M.blackPlastic, { cast: false, name: 'instruction-frame' }, 2));
    }
    }
    const doorShape = roundedRectShape(0.05, 0.14, 0.38, 0.42, 0.012);
    const doorHole = roundedRectShape(0.056, 0.146, 0.374, 0.414, 0.008, THREE.Path);
    doorShape.holes.push(doorHole);
    const frame = mesh(new THREE.ExtrudeGeometry(doorShape, { depth: 0.003, bevelEnabled: false }), M.chrome);
    frame.position.z = HD;
    body.add(frame);
    const lock = mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 20), M.chrome);
    lock.rotation.x = Math.PI / 2;
    lock.position.set(0.34, 0.28, HD + 0.004);
    const key = boxFrom(0.3392, 0.3408, 0.2755, 0.2845, HD + 0.0075, HD + 0.0085, M.blackPlastic, { cast: false });
    body.add(lock, key);
  }

  // ---- floor board, ledge, shaft, ramp, prize pocket ---------------------------------------
  {
    // white prize floor (L-shape around the chute hole), top at floorBoardTopY
    const s = new THREE.Shape();
    s.moveTo(PLAY.minX, PLAY.minZ);
    s.lineTo(PLAY.maxX, PLAY.minZ);
    s.lineTo(PLAY.maxX, PLAY.maxZ);
    s.lineTo(CHUTE.maxX, PLAY.maxZ);
    s.lineTo(CHUTE.maxX, CHUTE.minZ);
    s.lineTo(CHUTE.minX, CHUTE.minZ);
    s.closePath();
    const thick = C.floorBoardTopY - C.baseTopY;
    const geo = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
    geo.rotateX(Math.PI / 2);
    geo.translate(0, C.floorBoardTopY, 0);
    const ao = floorAOTexture();
    ao.repeat.set(1 / (PLAY.maxX - PLAY.minX), 1 / (PLAY.maxZ - PLAY.minZ));
    ao.offset.set(-PLAY.minX / (PLAY.maxX - PLAY.minX), -PLAY.minZ / (PLAY.maxZ - PLAY.minZ));
    const boardMat = M.board.clone();
    boardMat.aoMap = ao;
    boardMat.aoMapIntensity = 0.7;
    const board = mesh(geo, boardMat, { name: 'floor-board' });
    group.add(board);

    // lacquered ledge frame around the play area (under glass and posts)
    const fs = rectShape(-HW, -HD, HW, HD);
    fs.holes.push(rectPath(PLAY.minX, PLAY.minZ, PLAY.maxX, PLAY.maxZ));
    const fgeo = new THREE.ExtrudeGeometry(fs, { depth: thick, bevelEnabled: false });
    fgeo.rotateX(Math.PI / 2);
    fgeo.translate(0, C.floorBoardTopY, 0);
    // the ledge faces straight up at the overhead key: a softer clearcoat so its rim glint stays a sheen
    const ledgeMat = M.lacquer.clone();
    ledgeMat.clearcoatRoughness = 0.14;
    ledgeMat.roughnessMap = M.lacquer.roughnessMap;
    S.ledge = ledgeMat;
    group.add(mesh(fgeo, ledgeMat, { name: 'ledge' }));
  }
  {
    const sh = new THREE.Group();
    sh.name = 'shaft';
    group.add(sh);
    // side walls (x = SHAFT.minX / maxX): profile in (z, y)
    const prof = new THREE.Shape();
    prof.moveTo(PRIZE.rampBackZ, PRIZE.rampBackY - 0.012);
    prof.lineTo(C.frontZ, PRIZE.rampFrontY - 0.012);
    prof.lineTo(C.frontZ, PRIZE.doorTopY);
    prof.lineTo(SHAFT.maxZ, PRIZE.doorTopY);
    prof.lineTo(SHAFT.maxZ, SHAFT.topY - 0.001);
    prof.lineTo(SHAFT.minZ, SHAFT.topY - 0.001);
    prof.closePath();
    const pgeo = new THREE.ShapeGeometry(prof);
    // the shaft liner sits 1 mm inside the hole so its faces never coincide with the floor
    // board's / ledge's cut edges (z-fighting along the hole rim)
    const IN = 0.001;
    for (const x of [SHAFT.minX + IN, SHAFT.maxX - IN]) {
      const w = mesh(pgeo, M.shaft);
      w.rotation.y = -Math.PI / 2;
      w.position.x = x;
      sh.add(w);
    }
    // back wall, front wall (above the pocket), pocket ceiling
    sh.add(boxFrom(SHAFT.minX, SHAFT.maxX, PRIZE.rampBackY - 0.012, SHAFT.topY - 0.001, SHAFT.minZ - 0.004, SHAFT.minZ + IN, M.shaft));
    sh.add(boxFrom(SHAFT.minX, SHAFT.maxX, PRIZE.doorTopY, SHAFT.topY - 0.001, SHAFT.maxZ - IN, SHAFT.maxZ + 0.004, M.shaft));
    sh.add(boxFrom(SHAFT.minX, SHAFT.maxX, PRIZE.doorTopY, PRIZE.doorTopY + 0.006, SHAFT.maxZ, C.frontZ - 0.001, M.pocket));
    // ramp
    const dz = PRIZE.rampFrontZ - PRIZE.rampBackZ;
    const dy = PRIZE.rampBackY - PRIZE.rampFrontY;
    const L = Math.hypot(dz, dy);
    const phi = Math.asin(dy / L);
    const T = 0.012;
    const ramp = mesh(new THREE.BoxGeometry(PRIZE.maxX - PRIZE.minX, T, L), M.pocket, { name: 'ramp' });
    ramp.rotation.x = phi;
    const n = new THREE.Vector3(0, Math.cos(phi), Math.sin(phi));
    ramp.position
      .set((PRIZE.minX + PRIZE.maxX) / 2, (PRIZE.rampBackY + PRIZE.rampFrontY) / 2, (PRIZE.rampBackZ + PRIZE.rampFrontZ) / 2)
      .addScaledVector(n, -T / 2);
    sh.add(ramp);
    // rubber ribs on the ramp
    for (let i = 1; i < 6; i++) {
      const u = i / 6;
      const z = PRIZE.rampBackZ + dz * u;
      const y = PRIZE.rampBackY - dy * u + 0.0015;
      sh.add(boxFrom(PRIZE.minX + 0.01, PRIZE.maxX - 0.01, y - 0.0015, y - 0.0003, z - 0.002, z + 0.002, M.rubber, { cast: false }));
    }
    // a warm LED inside the pocket roof (visible through the flap)
    const pocketLed = mesh(
      new THREE.BoxGeometry(PRIZE.maxX - PRIZE.minX - 0.03, 0.004, 0.008),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.85, 0.6).multiplyScalar(2.2) }),
      { cast: false, receive: false },
    );
    pocketLed.position.set((PRIZE.minX + PRIZE.maxX) / 2, PRIZE.doorTopY - 0.003, C.frontZ - 0.012);
    sh.add(pocketLed);
  }

  // prize door: chrome bezel, smoked push-flap hinged at the top, printed label
  let flap;
  {
    const door = new THREE.Group();
    door.name = 'prize-door';
    group.add(door);
    const b = 0.012;
    const zf = C.frontZ;
    const x0 = PRIZE.minX;
    const x1 = PRIZE.maxX;
    const y0 = PRIZE.doorBottomY;
    const y1 = PRIZE.doorTopY;
    const outer = roundedRectShape(x0 - b, y0 - b, x1 + b, y1 + b, 0.01);
    outer.holes.push(rectPath(x0, y0, x1, y1));
    const bez = mesh(
      new THREE.ExtrudeGeometry(outer, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 }),
      M.chrome,
      { name: 'prize-bezel' },
    );
    bez.position.z = zf;
    door.add(bez);
    flap = new THREE.Group();
    flap.name = 'prize-flap';
    flap.userData.keep = true;
    flap.position.set((x0 + x1) / 2, y1, zf + 0.003);
    const fw = x1 - x0 - 0.004;
    const fh = y1 - y0 - 0.002;
    const pane = mesh(new THREE.BoxGeometry(fw, fh, 0.004), M.smoked, { cast: false, receive: false });
    pane.position.y = -fh / 2;
    pane.renderOrder = 5;
    flap.add(pane);
    if (!EN) {
    const lbl = mesh(
      new THREE.PlaneGeometry(fw, fh),
      new THREE.MeshStandardMaterial({
        map: flapLabelTexture(fw / fh, EN),
        transparent: true,
        depthWrite: false,
        roughness: 0.3,
        emissive: new THREE.Color(1, 1, 1),
        emissiveIntensity: 0.25,
      }),
      { cast: false, receive: false },
    );
    lbl.material.emissiveMap = lbl.material.map;
    lbl.position.set(0, -fh / 2, 0.0026);
    lbl.renderOrder = 6;
    flap.add(lbl);
    }
    // hinge rod
    flap.add(rodBetween(new THREE.Vector3(-fw / 2, 0, 0), new THREE.Vector3(fw / 2, 0, 0), 0.004, M.chrome));
    door.add(flap);
  }

  // ---- glass box ---------------------------------------------------------------------------
  const glassGroup = new THREE.Group();
  glassGroup.name = 'glass';
  glassGroup.userData.keep = true;
  group.add(glassGroup);
  {
    const gh = C.glassTopY - C.glassBottomY;
    const gy = (C.glassTopY + C.glassBottomY) / 2;
    const pane = (w, mat) => {
      const geo = new THREE.BoxGeometry(w, gh, GLASS_T);
      const m = new THREE.Mesh(geo, [M.glassEdge, M.glassEdge, M.glassEdge, M.glassEdge, mat, mat]);
      m.renderOrder = 10;
      return m;
    };
    const front = pane(PLAY.maxX - PLAY.minX, M.glass);
    front.position.set(0, gy, PLAY.maxZ + GLASS_T / 2);
    front.name = 'glass-front';
    const back = pane(PLAY.maxX - PLAY.minX, M.glassBack); // photoreal WP2: was M.glassSide
    back.position.set(0, gy, PLAY.minZ - GLASS_T / 2);
    back.name = 'glass-back';
    const left = pane(PLAY.maxZ - PLAY.minZ, M.glassSide);
    left.rotation.y = Math.PI / 2;
    left.position.set(PLAY.minX - GLASS_T / 2, gy, 0);
    left.name = 'glass-left';
    const right = pane(PLAY.maxZ - PLAY.minZ, M.glassSide);
    right.rotation.y = -Math.PI / 2;
    right.position.set(PLAY.maxX + GLASS_T / 2, gy, 0);
    right.name = 'glass-right';
    glassGroup.add(front, back, left, right);
  }
  // corner posts
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const cx = sx * (HW - POST / 2);
      const cz = sz * (HD - POST / 2);
      group.add(rboxFrom(cx - POST / 2, cx + POST / 2, C.baseTopY, C.roofTopY, cz - POST / 2, cz + POST / 2, 0.006, M.post, { name: 'post' }));
    }
  // chrome glazing channels outside the glass, bottom and top
  {
    const t = 0.009;
    for (const [y0, y1] of [[C.glassBottomY, C.glassBottomY + 0.016], [C.glassTopY - 0.016, C.glassTopY]]) {
      group.add(boxFrom(PLAY.minX, PLAY.maxX, y0, y1, PLAY.maxZ + GLASS_T, PLAY.maxZ + GLASS_T + t, M.trim));
      group.add(boxFrom(PLAY.minX, PLAY.maxX, y0, y1, PLAY.minZ - GLASS_T - t, PLAY.minZ - GLASS_T, M.trim));
      group.add(boxFrom(PLAY.maxX + GLASS_T, PLAY.maxX + GLASS_T + t, y0, y1, PLAY.minZ, PLAY.maxZ, M.trim));
      group.add(boxFrom(PLAY.minX - GLASS_T - t, PLAY.minX - GLASS_T, y0, y1, PLAY.minZ, PLAY.maxZ, M.trim));
    }
  }

  // interior back wall print, just outside PLAY.minZ (behind the back glass)
  {
    const w = PLAY.maxX - PLAY.minX;
    const h = C.glassTopY - C.glassBottomY;
    coverTexture(textures.backdrop, w / h, { biasY: 0.1 });
    textures.backdrop.anisotropy = maxAniso;
    // embed ('en'): a dark smoked-mirror back panel like real cranes, not the printed space art
    const print = mesh(
      new THREE.PlaneGeometry(w, h),
      EN
        // photoreal WP2: roughness 0.16 -> 0.3 in the photo look (with the interior probe as its env: a hard
        // grey card-env rectangle showed at the back right)
        ? noDirectSpecular(new THREE.MeshPhysicalMaterial({ color: 0x0b0a12, metalness: 0.85, roughness: PHOTO ? 0.3 : 0.16, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.9 }))
        : new THREE.MeshStandardMaterial({
          map: textures.backdrop,
          roughness: 0.85,
          emissive: new THREE.Color(1, 1, 1),
          emissiveMap: textures.backdrop,
          emissiveIntensity: 0.16,
        }),
      { cast: false, name: 'backdrop-print' },
    );
    print.position.set(0, (C.glassTopY + C.glassBottomY) / 2, PLAY.minZ - GLASS_T - 0.003);
    group.add(print);
    group.add(boxFrom(PLAY.minX, PLAY.maxX, C.glassBottomY, C.glassTopY, -HD + 0.004, PLAY.minZ - GLASS_T - 0.004, M.lacquer, { cast: true }));
  }

  // chute guard walls (clear acrylic with polished, slightly glowing edges)
  {
    const lift = 0.0008; // bottom face just above the floor board (no coplanar faces / z-fighting)
    const h = CHUTE.guardHeight - lift;
    const t = CHUTE.guardThickness;
    const y = PLAY.floorY + lift + h / 2;
    const mk = (w) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, t), [M.acrylicEdge, M.acrylicEdge, M.acrylicEdge, M.acrylicEdge, M.acrylic, M.acrylic]);
      m.renderOrder = 3;
      return m;
    };
    // 1 mm short of the glass so the end faces are not coplanar with the glass inner faces
    const G = 0.001;
    const a = mk(PLAY.maxZ - G - CHUTE.minZ);
    a.rotation.y = Math.PI / 2;
    a.position.set(CHUTE.maxX, y, (CHUTE.minZ + PLAY.maxZ - G) / 2);
    const b = mk(CHUTE.maxX - PLAY.minX - G);
    b.position.set((PLAY.minX + G + CHUTE.maxX) / 2, y, CHUTE.minZ);
    a.name = 'chute-guard-a';
    b.name = 'chute-guard-b';
    group.add(a, b);
    // black rubber U-channel along the top edges (clamps the acrylic; reads as attached, and does
    // not light up under the overhead key)
    const capMat = M.capRubber;
    const top = PLAY.floorY + CHUTE.guardHeight;
    group.add(boxFrom(CHUTE.maxX - 0.005, CHUTE.maxX + 0.005, top - 0.004, top + 0.004, CHUTE.minZ - 0.005, PLAY.maxZ - G / 2, capMat));
    group.add(boxFrom(PLAY.minX + G / 2, CHUTE.maxX - 0.005, top - 0.004, top + 0.004, CHUTE.minZ - 0.005, CHUTE.minZ + 0.005, capMat)); // stops at cap A (no overlapping coplanar faces)
    // dark rubber lip around the hole opening
    const lip = 0.006;
    group.add(boxFrom(CHUTE.minX + 0.0012, CHUTE.maxX - 0.0012, PLAY.floorY - 0.004, PLAY.floorY + 0.002, CHUTE.minZ + 0.0012, CHUTE.minZ + lip, M.rubber, { cast: false }));
    group.add(boxFrom(CHUTE.maxX - lip, CHUTE.maxX - 0.0012, PLAY.floorY - 0.004, PLAY.floorY + 0.002, CHUTE.minZ + 0.0012, PLAY.maxZ - 0.0012, M.rubber, { cast: false }));
  }

  // ---- roof frame + clear top + marquee ----------------------------------------------------
  {
    const y0 = C.glassTopY;
    const y1 = C.roofTopY;
    const roof = new THREE.Group();
    roof.name = 'roof';
    group.add(roof);
    roof.add(rboxFrom(-HW + POST, HW - POST, y0, y1, HD - POST, HD, 0.006, M.accent));
    roof.add(rboxFrom(-HW + POST, HW - POST, y0, y1, -HD, -HD + POST, 0.006, M.accent));
    roof.add(rboxFrom(HW - POST, HW, y0, y1, -HD + POST, HD - POST, 0.006, M.accent));
    roof.add(rboxFrom(-HW, -HW + POST, y0, y1, -HD + POST, HD - POST, 0.006, M.accent));
    // chrome trim around the roof top edge
    const r = 0.005;
    roof.add(rodBetween(new THREE.Vector3(-HW, y1, HD), new THREE.Vector3(HW, y1, HD), r, M.chrome));
    roof.add(rodBetween(new THREE.Vector3(-HW, y1, -HD), new THREE.Vector3(HW, y1, -HD), r, M.chrome));
    for (const sx of [-1, 1]) roof.add(rodBetween(new THREE.Vector3(sx * HW, y1, -HD), new THREE.Vector3(sx * HW, y1, HD), r, M.chrome));
    // printed header strip on the front fascia + a thin chrome trim along its bottom edge
    const hh = (y1 - y0) * 0.62;
    const hw = 2 * (HW - POST) - 0.04;
    // white text = tintable by style.accent (material colour); default keeps the original yellow print
    const drawHeader = (g, w, h, white) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = white ? '#141014' : '#1a0612';
      roundRect(g, 0, 0, w, h, h * 0.45);
      g.fill();
      g.font = `900 ${Math.round(h * 0.62)}px ${FONT_STACK}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = white ? '#ffffff' : '#ffd84a';
      g.fillText(EN ? '★  WIN A PRIZE!  ★' : '★  ВЫИГРАЙ ПРИЗ!  ★', w / 2, h * 0.54);
    };
    if (!EN) {
    const htex = canvasTexture(1024, Math.round((1024 * hh) / hw), (g, w, h) => drawHeader(g, w, h, false));
    S.header = { tex: htex, draw: drawHeader, white: false, mat: null };
    htex.anisotropy = maxAniso;
    const header = mesh(
      new THREE.PlaneGeometry(hw, hh),
      new THREE.MeshPhysicalMaterial({
        map: htex, transparent: true, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05,
        emissive: new THREE.Color(1, 1, 1), emissiveMap: htex, emissiveIntensity: 0.35,
      }),
      { cast: false, name: 'header-strip' },
    );
    S.header.mat = header.material;
    header.position.set(0, (y0 + y1) / 2 + 0.002, HD + 0.0009);
    roof.add(header);
    }
    roof.add(rodBetween(new THREE.Vector3(-HW + POST, y0 + 0.002, HD + 0.001), new THREE.Vector3(HW - POST, y0 + 0.002, HD + 0.001), 0.0025, M.chrome));
  }

  // marquee light-box
  let bulbs;
  let halos;
  let marqueeMat;
  const bulbPositions = [];
  {
    const mq = new THREE.Group();
    mq.name = 'marquee';
    group.add(mq);
    const y0 = C.marqueeBottomY;
    const y1 = C.marqueeTopY;
    const zf = C.marqueeFrontZ;
    // embed ('en'): a deeper sign box with an arched crown, an arched backlit diffuser face in a
    // chrome bezel and a ring of bulbs following the outline (like a real lit marquee sign)
    const ys = y1 - 0.075;
    const backZ = EN ? 0.3 : MARQUEE_BACK_Z;
    S.marqueeBackZ = backZ;
    S.marqueeSideTop = EN ? ys : y1;
    coverTexture(textures.marquee, 0.76 / 0.21);
    textures.marquee.anisotropy = maxAniso;
    marqueeMat = new THREE.MeshPhysicalMaterial({
      color: 0x050506,
      roughness: 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      emissive: new THREE.Color(1, 1, 1),
      emissiveMap: textures.marquee,
      emissiveIntensity: 1.25,
      envMapIntensity: EN ? 0.6 : 1,
    });
    S.marqueeArt = textures.marquee;
    if (EN) {
      const bv = 0.006;
      const boxGeo = new THREE.ExtrudeGeometry(archShape(HW - bv, y0 + bv, ys - bv, y1 - bv, 0.03), {
        depth: zf - backZ - 2 * bv, bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelSegments: 3, curveSegments: 40,
      });
      const box = mesh(boxGeo, M.lacquer, { name: 'marquee-box' });
      box.position.z = backZ + bv;
      mq.add(box);
      // diffuser face: UVs remapped to its bounding box so the title canvas covers it
      const faceShape = archShape(HW - 0.05, y0 + 0.05, ys - 0.046, y1 - 0.05, 0.02);
      const fgeo = new THREE.ShapeGeometry(faceShape, 48);
      fgeo.computeBoundingBox();
      const bb = fgeo.boundingBox;
      const uv = fgeo.attributes.uv;
      const pos = fgeo.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) - bb.min.x) / (bb.max.x - bb.min.x), (pos.getY(i) - bb.min.y) / (bb.max.y - bb.min.y));
      S.titleAspect = (bb.max.x - bb.min.x) / (bb.max.y - bb.min.y);
      const print = mesh(fgeo, marqueeMat, { cast: false, name: 'marquee-print' });
      print.position.z = zf + 0.0008;
      mq.add(print);
      mq.add(mesh(outlineTube(faceShape, zf + 0.002, 0.0045, 200), M.chrome, { cast: false, name: 'marquee-bezel' }));
      // bulbs along the outline band between the bezel and the box edge
      const ring = archShape(HW - 0.026, y0 + 0.025, ys - 0.024, y1 - 0.026, 0.026);
      const nb = Math.round(ring.getLength() / 0.042);
      ring.getSpacedPoints(nb).slice(0, nb).forEach((p) => bulbPositions.push(new THREE.Vector3(p.x, p.y, zf + 0.006)));
    } else {
    mq.add(rboxFrom(-HW, HW, y0, y1, MARQUEE_BACK_Z, zf, 0.012, M.lacquer, { name: 'marquee-box' }));
    // print area (backlit)
    const pw = 0.76;
    const ph = 0.21;
    const pcy = (y0 + y1) / 2;
    S.titleAspect = pw / ph;
    const print = mesh(new THREE.PlaneGeometry(pw, ph), marqueeMat, { cast: false, name: 'marquee-print' });
    print.position.set(0, pcy, zf + 0.0008);
    mq.add(print);
    // chrome frame around print
    const fr = roundedRectShape(-pw / 2 - 0.008, pcy - ph / 2 - 0.008, pw / 2 + 0.008, pcy + ph / 2 + 0.008, 0.008);
    fr.holes.push(rectPath(-pw / 2, pcy - ph / 2, pw / 2, pcy + ph / 2));
    const frame = mesh(new THREE.ExtrudeGeometry(fr, { depth: 0.004, bevelEnabled: false }), M.chrome, { cast: false });
    frame.position.z = zf;
    mq.add(frame);
    // chasing bulbs around the print
    const bx = 0.432;
    const byB = y0 + 0.016;
    const byT = y1 - 0.016;
    const step = 0.04;
    const pushLine = (ax, ay, bx2, by2) => {
      const len = Math.hypot(bx2 - ax, by2 - ay);
      const n = Math.max(1, Math.round(len / step));
      for (let i = 0; i < n; i++) {
        const u = i / n;
        bulbPositions.push(new THREE.Vector3(ax + (bx2 - ax) * u, ay + (by2 - ay) * u, zf + 0.006));
      }
    };
    // clockwise ring starting bottom-left
    pushLine(-bx, byB, -bx, byT);
    pushLine(-bx, byT, bx, byT);
    pushLine(bx, byT, bx, byB);
    pushLine(bx, byB, -bx, byB);
    }
    const n = bulbPositions.length;
    bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(EN ? 0.0105 : 0.0085, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
    bulbs.name = 'marquee-bulbs';
    const sockets = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.011, 0.012, 0.006, 16), M.chrome, n);
    const mtx = new THREE.Matrix4();
    const rotX = new THREE.Matrix4().makeRotationX(Math.PI / 2);
    bulbPositions.forEach((p, i) => {
      mtx.makeTranslation(p.x, p.y, p.z);
      bulbs.setMatrixAt(i, mtx);
      bulbs.setColorAt(i, new THREE.Color(1, 1, 1));
      mtx.makeTranslation(p.x, p.y, p.z - 0.004).multiply(rotX);
      sockets.setMatrixAt(i, mtx);
    });
    bulbs.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mq.add(sockets, bulbs);
    // cheap additive halos for the 'low' quality (no bloom there); environment toggles them
    halos = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.034, 0.034),
      new THREE.MeshBasicMaterial({ map: haloTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.35, toneMapped: false }),
      n,
    );
    halos.name = 'bulb-halos';
    halos.userData.keep = true;
    halos.visible = false;
    bulbPositions.forEach((p, i) => {
      mtx.makeTranslation(p.x, p.y, p.z + 0.004);
      halos.setMatrixAt(i, mtx);
      halos.setColorAt(i, new THREE.Color(0, 0, 0));
    });
    halos.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mq.add(halos);
    // side "lit edge" accents
    S.edgeMat = new THREE.MeshBasicMaterial({ color: hdr(0xff4fa0, 1.6) });
    for (const sx of [-1, 1]) {
      const strip = boxFrom(sx * HW - 0.002, sx * HW + 0.002, y0 + 0.03, S.marqueeSideTop - 0.03, S.marqueeBackZ + 0.012, zf - 0.012, S.edgeMat, { cast: false, receive: false });
      mq.add(strip);
    }
  }

  // ---- interior LED strips (vertex-coloured, animated) --------------------------------------
  let ledMesh;
  {
    // Horizontal strips live in the thin gap between core's gantry frame (top ~1.775) and the
    // roof (glassTopY); vertical strips stop just below the gantry rails.
    const yt = C.glassTopY - 0.0024;
    const yb = PLAY.floorY + 0.012;
    const yv = CLAW.gantryY - 0.004;
    const cx = PLAY.maxX - 0.007;
    const cz = PLAY.maxZ - 0.007;
    const corners = [
      [-cx, cz, 0.0], // front-left  (ring u = 0)
      [cx, cz, 0.25], // front-right
      [cx, -cz, 0.5], // back-right
      [-cx, -cz, 0.75], // back-left
    ];
    const defs = [];
    // corner posts: a 4 mm diffuser line peeking out of a satin aluminium LED profile (the camera
    // sees a channel with a lit edge, not a bare glowing tube)
    const PROF = 0.013;
    const profGeo = new THREE.BoxGeometry(PROF, yv - yb + 0.01, PROF);
    for (const [x, z, u] of corners) {
      const sx = Math.sign(x), sz = Math.sign(z);
      const px = sx * (PLAY.maxX - PROF / 2 - 0.0005), pz = sz * (PLAY.maxZ - PROF / 2 - 0.0005);
      const prof = new THREE.Mesh(profGeo, M.channel);
      prof.position.set(px, (yb + yv) / 2, pz);
      prof.receiveShadow = true;
      prof.name = 'led-profile';
      group.add(prof);
      // diffuser on the inner corner of the profile, facing the play field
      const ex = px - sx * (PROF / 2 - 0.0012), ez = pz - sz * (PROF / 2 - 0.0012);
      defs.push([new THREE.Vector3(ex, yb, ez), new THREE.Vector3(ex, yv, ez), u - 0.35, u, 0.004, 0.004]);
    }
    const hx = PLAY.maxX - 0.004;
    const hz = PLAY.maxZ - 0.004;
    defs.push([new THREE.Vector3(-hx, yt, hz), new THREE.Vector3(hx, yt, hz), 0.0, 0.25, 0.0042, 0.007]);
    defs.push([new THREE.Vector3(hx, yt, hz), new THREE.Vector3(hx, yt, -hz), 0.25, 0.5, 0.0042, 0.007]);
    defs.push([new THREE.Vector3(hx, yt, -hz), new THREE.Vector3(-hx, yt, -hz), 0.5, 0.75, 0.0042, 0.007]);
    defs.push([new THREE.Vector3(-hx, yt, -hz), new THREE.Vector3(-hx, yt, hz), 0.75, 1.0, 0.0042, 0.007]);
    const geos = defs.map(([a, b, u0, u1, th, tw]) => {
      const len = a.distanceTo(b);
      const segs = Math.max(2, Math.round(len / 0.02));
      const horizontal = Math.abs(b.y - a.y) < 1e-6;
      // ceiling strips: a down-facing emitter (like a real LED tape on the roof) so they glow into
      // the box but are not seen from above; corner strips: thin bars visible from all sides
      let g;
      if (horizontal) {
        g = new THREE.PlaneGeometry(len, tw, segs, 1);
        g.rotateX(Math.PI / 2);
        g.deleteAttribute('uv');
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      } else {
        g = new THREE.BoxGeometry(len, th, tw, segs, 1, 1);
      }
      const pos = g.attributes.position;
      const chase = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) chase[i] = u0 + (u1 - u0) * (pos.getX(i) / len + 0.5);
      g.setAttribute('chase', new THREE.BufferAttribute(chase, 1));
      // vertical posts are accents (dimmer); the roof tape lights the interior
      g.setAttribute('gain', new THREE.BufferAttribute(new Float32Array(pos.count).fill(horizontal ? 1 : 0.6), 1));
      if (horizontal) g.translate(0, -th / 2, 0);
      const dir = new THREE.Vector3().subVectors(b, a).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
      const m = new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), q, new THREE.Vector3(1, 1, 1));
      g.applyMatrix4(m);
      return g;
    });
    const merged = mergeGeometries(geos);
    geos.forEach((g) => g.dispose());
    merged.setAttribute('color', new THREE.BufferAttribute(new Float32Array(merged.attributes.position.count * 3).fill(1), 3));
    merged.attributes.color.setUsage(THREE.DynamicDrawUsage);
    ledMesh = new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ vertexColors: true }));
    ledMesh.name = 'led-strips';
    ledMesh.userData.keep = true;
    group.add(ledMesh);
  }

  // ---- control desk ------------------------------------------------------------------------
  const desk = new THREE.Group();
  desk.name = 'control-desk';
  group.add(desk);
  {
    const bs = 0.006;
    const prof = new THREE.Shape();
    prof.moveTo(PANEL.backZ + bs, PANEL.bottomY + bs);
    prof.lineTo(PANEL.frontZ - bs, PANEL.bottomY + bs);
    prof.lineTo(PANEL.frontZ - bs, PANEL.topFrontY - bs);
    prof.lineTo(PANEL.backZ + bs, PANEL.topBackY - bs);
    prof.closePath();
    const geo = new THREE.ExtrudeGeometry(prof, {
      depth: C.width - 2 * bs,
      bevelEnabled: true,
      bevelThickness: bs,
      bevelSize: bs,
      bevelSegments: 3,
      curveSegments: 4,
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate(HW - bs, 0, 0);
    const deskBody = mesh(geo, EN ? M.lacquer : M.desk, { name: 'desk-body' });
    desk.add(deskBody);
    // printed top graphic (laminated)
    const slopeLen = Math.hypot(PANEL.frontZ - PANEL.backZ, PANEL.topBackY - PANEL.topFrontY);
    const gtex = EN ? deskPanelTexture() : deskGraphicTexture(EN);
    gtex.anisotropy = maxAniso;
    const top = mesh(
      new THREE.PlaneGeometry(C.width - 0.016, slopeLen - 0.012),
      EN
        // photoreal WP2: no orange-peel clearcoat normal in the photo look
        ? new THREE.MeshPhysicalMaterial({ name: 'cab-deskGraphic', map: gtex, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06, clearcoatNormalMap: PHOTO ? null : M.lacquer.clearcoatNormalMap, clearcoatNormalScale: new THREE.Vector2(0.04, 0.04) })
        : new THREE.MeshPhysicalMaterial({ map: gtex, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
      { cast: false, name: 'desk-graphic' },
    );
    top.rotation.x = -Math.PI / 2 + SLOPE;
    top.position.set(0, (PANEL.topBackY + PANEL.topFrontY) / 2 + 0.0007, (PANEL.backZ + PANEL.frontZ) / 2);
    desk.add(top);
    // chrome trim along the front-top edge and the sloped side edges
    const r = 0.0065;
    desk.add(rodBetween(new THREE.Vector3(-HW, PANEL.topFrontY, PANEL.frontZ), new THREE.Vector3(HW, PANEL.topFrontY, PANEL.frontZ), r, M.chrome));
    for (const sx of [-1, 1])
      desk.add(
        rodBetween(new THREE.Vector3(sx * HW, PANEL.topBackY, PANEL.backZ), new THREE.Vector3(sx * HW, PANEL.topFrontY, PANEL.frontZ), r, M.chrome),
      );
    desk.add(rodBetween(new THREE.Vector3(-HW, PANEL.bottomY + 0.004, PANEL.frontZ), new THREE.Vector3(HW, PANEL.bottomY + 0.004, PANEL.frontZ), r * 0.7, M.chrome));
    // underglow LED strip beneath the desk lip
    const under = boxFrom(-HW + 0.03, HW - 0.03, PANEL.bottomY - 0.004, PANEL.bottomY, PANEL.frontZ - 0.03, PANEL.frontZ - 0.018, new THREE.MeshBasicMaterial({ color: hdr(0xff3d9a, 3) }), { cast: false, receive: false });
    S.underMat = under.material;
    under.name = 'desk-underglow';
    desk.add(under);
  }
  const onDesk = (x, z) => {
    const g = new THREE.Group();
    g.userData.keep = true; // controls animate / are raycast targets
    g.position.set(x, panelTopY(z) + 0.0008, z);
    g.rotation.x = SLOPE;
    desk.add(g);
    return g;
  };

  // joystick
  let joyStick;
  let joyBoot;
  {
    const base = onDesk(PANEL.joystick.x, PANEL.joystick.z);
    base.name = 'joystick-base';
    const washer = mesh(new THREE.CylinderGeometry(0.032, 0.033, 0.003, 40), M.chrome);
    washer.position.y = 0.0015;
    base.add(washer);
    const bootPts = [
      [0.021, 0], [0.0215, 0.004], [0.0175, 0.008], [0.0195, 0.0115], [0.0145, 0.016], [0.016, 0.0195],
      [0.0115, 0.0245], [0.009, 0.03], [0.0068, 0.0335], [0.0062, 0.036],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    joyBoot = mesh(new THREE.LatheGeometry(bootPts, 28), M.rubber);
    joyBoot.position.y = 0.003;
    base.add(joyBoot);
    joyStick = new THREE.Group();
    joyStick.name = 'joystick';
    joyStick.position.y = 0.003;
    base.add(joyStick);
    const shaft = mesh(new THREE.CylinderGeometry(0.0052, 0.0055, 0.07, 16), M.chrome);
    shaft.position.y = 0.035;
    joyStick.add(shaft);
    const ballMat = new THREE.MeshPhysicalMaterial({ color: 0xe01020, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.03 });
    S.knob = ballMat;
    const knob = mesh(new THREE.SphereGeometry(0.0185, 32, 24), ballMat, { name: 'joystick-knob' });
    knob.position.y = 0.078;
    joyStick.add(knob);
  }

  // arcade buttons
  const buttons = {};
  const makeButton = (name, cfg, color, domeH) => {
    const base = onDesk(cfg.x, cfg.z);
    base.name = `${name}-button-base`;
    const R = cfg.radius;
    const bezelPts = [
      [R - 0.0015, -0.004], [R - 0.0015, 0.004], [R + 0.001, 0.0062], [R + 0.0055, 0.0058], [R + 0.0085, 0.0038], [R + 0.0095, 0.001], [R + 0.0095, 0],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    base.add(mesh(new THREE.LatheGeometry(bezelPts, 40), M.chrome));
    // dark well under the cap
    const well = mesh(new THREE.CylinderGeometry(R - 0.0015, R - 0.0015, 0.004, 32), M.blackPlastic, { cast: false });
    well.position.y = 0.0;
    base.add(well);
    const cap = new THREE.Group();
    cap.name = `${name}-button`;
    base.add(cap);
    const capR = R - 0.0028;
    const pts = [new THREE.Vector2(capR, -0.002), new THREE.Vector2(capR, 0.0045)];
    for (let i = 0; i <= 10; i++) {
      const a = (Math.PI / 2) * (1 - i / 10);
      pts.push(new THREE.Vector2(capR * Math.sin(a) * 0.98 + 0.0001, 0.0045 + domeH * Math.cos(a)));
    }
    const col = new THREE.Color(color);
    const capMat = new THREE.MeshPhysicalMaterial({
      color: col,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      emissive: col.clone(),
      emissiveIntensity: 0.25,
      sheen: 0.6,
      sheenColor: col.clone().lerp(new THREE.Color(1, 1, 1), 0.5),
      sheenRoughness: 0.4,
    });
    const capGeo = new THREE.LatheGeometry(pts, 40);
    const capMesh = mesh(capGeo, capMat, { name: `${name}-button-cap` });
    cap.add(capMesh);
    // inner LED hotspot shining through the translucent cap (additive shell, brightest at the centre)
    const hot = mesh(
      capGeo,
      new THREE.MeshBasicMaterial({
        color: col.clone().lerp(new THREE.Color(1, 1, 1), 0.15).multiplyScalar(2.4),
        map: CAP_GLOW_TEX(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      { cast: false, receive: false },
    );
    hot.scale.setScalar(1.004);
    cap.add(hot);
    buttons[name] = { cap, capMat, hot, base: col.clone(), glow: 0, glowTarget: 0, press: 0, pressTarget: 0, travel: 0.0045 };
    return cap;
  };
  const startCap = makeButton('start', PANEL.startButton, 0x16e05a, 0.007);
  const dropCap = makeButton('drop', PANEL.dropButton, 0xf0101e, 0.013);

  // LED display (credits, timer, dot-matrix text)
  const display = { credits: 0, time: null, text: '', scroll: 0, scrollT: 0, needsScroll: false, dirty: true };
  let dispCanvas;
  let dispCtx;
  let dispTex;
  const DW = 1040;
  const DH = 200;
  {
    const d = PANEL.display;
    const g = onDesk(d.x, d.z);
    g.name = 'display';
    const tilt = new THREE.Group();
    tilt.rotation.x = -0.42 - SLOPE; // face leans back toward the player's eyes
    g.add(tilt);
    const housing = rboxFrom(-d.width / 2 - 0.006, d.width / 2 + 0.006, 0, d.height + 0.008, -0.02, 0.016, 0.005, M.blackPlastic, { name: 'display-housing' });
    tilt.add(housing);
    dispCanvas = document.createElement('canvas');
    dispCanvas.width = DW;
    dispCanvas.height = DH;
    dispCtx = dispCanvas.getContext('2d');
    dispTex = new THREE.CanvasTexture(dispCanvas);
    dispTex.colorSpace = THREE.SRGBColorSpace;
    dispTex.anisotropy = maxAniso;
    const face = mesh(
      new THREE.PlaneGeometry(d.width, d.height),
      new THREE.MeshBasicMaterial({ map: dispTex, color: new THREE.Color(1, 1, 1).multiplyScalar(2.2) }),
      { cast: false, receive: false, name: 'display-face' },
    );
    face.position.set(0, d.height / 2 + 0.004, 0.0162);
    tilt.add(face);
    // smoked cover glass over the LEDs
    const cover = new THREE.Mesh(new THREE.PlaneGeometry(d.width + 0.004, d.height + 0.004), makeGlassMaterial({ opacity: 0.12, envMapIntensity: 1.2 }));
    cover.position.set(0, d.height / 2 + 0.004, 0.0172);
    cover.renderOrder = 4;
    tilt.add(cover);
  }

  // 5x7 dot-matrix font (like a real LED sign controller): 6 columns per glyph incl. spacing
  const DOT_ROWS = 7;
  const FONT57 = {
    '0': '01110100011001110101110011000101110', '1': '00100011000010000100001000010001110',
    '2': '01110100010000100010001000100011111', '3': '11110000010000101110000010000111110',
    '4': '00010001100101010010111110001000010', '5': '11111100001111000001000011000101110',
    '6': '00110010001000011110100011000101110', '7': '11111000010001000100010000100001000',
    '8': '01110100011000101110100011000101110', '9': '01110100011000101111000010001001100',
    'А': '01110100011000111111100011000110001', 'Б': '11111100001000011110100011000111110',
    'В': '11110100011000111110100011000111110', 'Г': '11111100001000010000100001000010000',
    'Д': '00110010100101001010010101111110001', 'Е': '11111100001000011110100001000011111',
    'Ё': '01010111111000011110100001000011111', 'Ж': '10101101010111000100011101010110101',
    'З': '01110100010000100110000011000101110', 'И': '10001100011001110101110011000110001',
    'Й': '01010001001000110011101011100110001', 'К': '10001100101010011000101001001010001',
    'Л': '00111010010100101001010010100110001', 'М': '10001110111010110101100011000110001',
    'Н': '10001100011000111111100011000110001', 'О': '01110100011000110001100011000101110',
    'П': '11111100011000110001100011000110001', 'Р': '11110100011000111110100001000010000',
    'С': '01110100011000010000100001000101110', 'Т': '11111001000010000100001000010000100',
    'У': '10001100011000101111000011000101110', 'Ф': '00100011101010110101101010111000100',
    'Х': '10001100010101000100010101000110001', 'Ц': '10010100101001010010100101111100001',
    'Ч': '10001100011000101111000010000100001', 'Ш': '10101101011010110101101011010111111',
    'Щ': '10101101011010110101101011111100001', 'Ъ': '11000010000100001110010010100101110',
    'Ы': '10001100011000111101100111001111101', 'Ь': '10000100001000011110100011000111110',
    'Э': '01110100010000100111000011000101110', 'Ю': '10010101011010111101101011010110010',
    'Я': '01111100011000101111001010100110001',
    '!': '00100001000010000100001000000000100', '?': '01110100010000100010001000000000100',
    '+': '00000001000010011111001000010000000', '-': '00000000000000011111000000000000000',
    '.': '00000000000000000000000000000000100', ':': '00000001000000000000000000010000000',
    ' ': '000000000000000000000',
  };
  // proper Latin 5x7 glyphs (English mode; also a fallback for Latin letters without a Cyrillic twin)
  const FONT57_LAT = {
    'A': '01110100011000111111100011000110001', 'B': '11110100011000111110100011000111110',
    'C': '01110100011000010000100001000101110', 'D': '11100100101000110001100011001011100',
    'E': '11111100001000011110100001000011111', 'F': '11111100001000011110100001000010000',
    'G': '01110100011000010111100011000101111', 'H': '10001100011000111111100011000110001',
    'I': '01110001000010000100001000010001110', 'J': '00111000100001000010000101001001100',
    'K': '10001100101010011000101001001010001', 'L': '10000100001000010000100001000011111',
    'M': '10001110111010110101100011000110001', 'N': '10001100011100110101100111000110001',
    'O': '01110100011000110001100011000101110', 'P': '11110100011000111110100001000010000',
    'Q': '01110100011000110001101011001001101', 'R': '11110100011000111110101001001010001',
    'S': '01111100001000001110000010000111110', 'T': '11111001000010000100001000010000100',
    'U': '10001100011000110001100011000101110', 'V': '10001100011000110001100010101000100',
    'W': '10001100011000110101101011010101010', 'X': '10001100010101000100010101000110001',
    'Y': '10001100010101000100001000010000100', 'Z': '11111000010001000100010001000011111',
    ',': '000000000000000010100', "'": '010010100000000000000',
    '/': '00001000100001000100010000100010000', '*': '00000101010111011111011101010100000',
    '=': '00000000001111100000111110000000000',
  };
  const LATIN = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У' };
  function glyphBits(raw) {
    if (EN) return FONT57_LAT[raw] ?? FONT57[raw] ?? FONT57['?'];
    const ch = FONT57[raw] ? raw : FONT57[LATIN[raw]] ? LATIN[raw] : null;
    return ch ? FONT57[ch] : FONT57_LAT[raw] ?? FONT57['?'];
  }
  function rasterText(text) {
    const cols = [];
    for (const raw of text) {
      const bits = glyphBits(raw);
      const w = bits.length / DOT_ROWS;
      for (let x = 0; x < w; x++) {
        const col = [];
        for (let y = 0; y < DOT_ROWS; y++) col.push(bits[y * w + x] === '1');
        cols.push(col);
      }
      cols.push(new Array(DOT_ROWS).fill(false));
    }
    cols.pop();
    return cols;
  }
  let rasterCache = { text: null, cols: [] };

  function drawDisplay() {
    const g = dispCtx;
    g.fillStyle = '#070203';
    g.fillRect(0, 0, DW, DH);
    const ON = '#ff2a1a';
    const OFF = 'rgba(255,40,20,0.07)';
    const AMBER = '#ffb020';
    g.font = `800 22px ${FONT_STACK}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // credits block
    g.fillStyle = 'rgba(255,176,32,0.8)';
    g.fillText(EN ? 'CREDIT' : 'КРЕДИТ', 84, 24);
    const cr = String(Math.max(0, Math.min(99, display.credits | 0))).padStart(2, '0');
    drawSevenSeg(g, cr[0], 26, 46, 52, 136, ON, OFF);
    drawSevenSeg(g, cr[1], 90, 46, 52, 136, ON, OFF);
    // timer block
    g.fillStyle = 'rgba(255,176,32,0.8)';
    g.fillText(EN ? 'TIME' : 'ВРЕМЯ', DW - 84, 24);
    const tm = display.time == null ? '--' : String(Math.max(0, Math.min(99, Math.ceil(display.time)))).padStart(2, '0');
    drawSevenSeg(g, tm[0], DW - 142, 46, 52, 136, ON, OFF);
    drawSevenSeg(g, tm[1], DW - 78, 46, 52, 136, ON, OFF);
    // dot matrix: ~75 columns = 12 characters, every status word fits without scrolling
    const x0 = 160;
    const x1 = DW - 160;
    const pitch = 9.6; // horizontal dot pitch
    const pitchY = 15; // rows are taller than wide: fills the display height
    const rows = DOT_ROWS;
    const y0 = (DH - rows * pitchY) / 2 + 6;
    const ncols = Math.floor((x1 - x0) / pitch);
    const text = (display.text || '').toUpperCase();
    if (rasterCache.text !== text) rasterCache = { text, cols: rasterText(text) };
    const cols = rasterCache.cols;
    display.over = Math.max(0, cols.length - ncols);
    display.needsScroll = display.over > 0;
    const start = display.needsScroll ? display.scroll : -Math.floor((ncols - cols.length) / 2);
    for (let c = 0; c < ncols; c++) {
      const src = start + c;
      const col = src >= 0 && src < cols.length ? cols[src] : null;
      for (let r = 0; r < rows; r++) {
        const on = col ? col[r] : false;
        const x = x0 + c * pitch + pitch / 2;
        const y = y0 + r * pitchY + pitchY / 2;
        g.beginPath();
        g.ellipse(x, y, pitch * 0.4, pitchY * 0.36, 0, 0, Math.PI * 2);
        if (on) {
          g.fillStyle = AMBER;
          g.shadowColor = AMBER;
          g.shadowBlur = 8;
        } else {
          g.fillStyle = 'rgba(255,176,32,0.07)';
          g.shadowBlur = 0;
        }
        g.fill();
      }
    }
    g.shadowBlur = 0;
    dispTex.needsUpdate = true;
    display.dirty = false;
  }

  // coin acceptor on the desk front face
  let coinGlowMat;
  let coinGroup;
  {
    const pw = 0.062;
    const ph = 0.104;
    coinGroup = new THREE.Group();
    coinGroup.name = 'coin-slot';
    coinGroup.userData.keep = true;
    coinGroup.position.set(PANEL.coinSlot.x, PANEL.coinSlot.y, PANEL.frontZ);
    desk.add(coinGroup);
    const plate = rboxFrom(-pw / 2, pw / 2, -ph / 2, ph / 2, 0, 0.007, 0.004, M.satin);
    coinGroup.add(plate);
    const face = mesh(new THREE.PlaneGeometry(pw - 0.006, ph - 0.006), new THREE.MeshStandardMaterial({ map: coinPlateTexture(EN), metalness: 0.85, roughness: 0.32 }), { cast: false });
    S.coinFace = face.material;
    face.position.z = 0.0072;
    coinGroup.add(face);
    // glowing bezel around the slot
    const sw = 0.007;
    const sh = 0.034;
    const sy = 0.006;
    const outer = roundedRectShape(-sw / 2 - 0.0035, sy - sh / 2 - 0.0035, sw / 2 + 0.0035, sy + sh / 2 + 0.0035, 0.004);
    outer.holes.push(roundedRectShape(-sw / 2, sy - sh / 2, sw / 2, sy + sh / 2, 0.002, THREE.Path));
    coinGlowMat = new THREE.MeshBasicMaterial({ color: hdr(0xff7a1a, 2.5) });
    const bez = mesh(new THREE.ExtrudeGeometry(outer, { depth: 0.003, bevelEnabled: false }), coinGlowMat, { cast: false, receive: false });
    bez.position.z = 0.0072;
    coinGroup.add(bez);
    const slot = boxFrom(-sw / 2, sw / 2, sy - sh / 2, sy + sh / 2, 0.003, 0.0095, new THREE.MeshBasicMaterial({ color: 0x000000 }), { cast: false, receive: false });
    coinGroup.add(slot);
    // coin-return button
    const ret = mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.006, 24), M.chrome);
    ret.rotation.x = Math.PI / 2;
    ret.position.set(0, -0.03, 0.009);
    const retC = mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 20), M.blackPlastic, { cast: false });
    retC.rotation.x = Math.PI / 2;
    retC.position.set(0, -0.03, 0.0125);
    coinGroup.add(ret, retC);
  }

  // underglow spill on the carpet in front of the machine (fake light)
  {
    const tex = canvasTexture(
      128,
      128,
      (g, w, h) => {
        const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        rg.addColorStop(0, 'rgba(255,255,255,1)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rg;
        g.fillRect(0, 0, w, h);
      },
      { srgb: false },
    );
    const spill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.9),
      new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0xff3d9a).multiplyScalar(0.28), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(0, 0.004, HD + 0.25);
    spill.name = 'underglow-spill';
    spill.visible = !PHOTO; // photoreal WP2: fake light decal; the photo floor gets real neon light instead
    S.spillMat = spill.material;
    group.add(spill);
  }

  // ---- embed look: neon edge tubes, their coloured spill lights, glass reflection streaks -----
  let neon = null;
  const neonLights = [];
  if (EN) {
    // photoreal fix round 2: 6.8 mm tubes in the photo look (9.6 mm read as lightsabers in close-ups)
    const R = PHOTO ? 0.0034 : 0.0048;
    const xs = HW - 0.008;
    const zt = HD + 0.0045;
    const geos = [];
    const tube = (a, b) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      const g = new THREE.CylinderGeometry(R, R, len, 10, Math.max(1, Math.round(len / 0.04)), false);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize()));
      const c = a.clone().lerp(b, 0.5);
      g.translate(c.x, c.y, c.z);
      geos.push(g);
    };
    for (const sx of [-1, 1]) {
      // front corners: lower body (stops under the desk) + glass posts up to the roof
      tube(new THREE.Vector3(sx * xs, BODY_BOTTOM + 0.05, zt), new THREE.Vector3(sx * xs, PANEL.bottomY - 0.012, zt));
      tube(new THREE.Vector3(sx * xs, PANEL.topBackY + 0.012, zt), new THREE.Vector3(sx * xs, C.roofTopY - 0.004, zt));
      // back corner of each side panel (reads in 3/4 views)
      tube(new THREE.Vector3(sx * (HW + 0.0045), BODY_BOTTOM + 0.05, -HD + 0.01), new THREE.Vector3(sx * (HW + 0.0045), C.roofTopY - 0.004, -HD + 0.01));
    }
    // across the top of the glass window, under the roof fascia
    tube(new THREE.Vector3(-xs, C.glassTopY + 0.007, zt), new THREE.Vector3(xs, C.glassTopY + 0.007, zt));
    // glowing frame round the prize door
    const db = 0.006;
    geos.push(outlineTube(roundedRectShape(PRIZE.minX - db, PRIZE.doorBottomY - db, PRIZE.maxX + db, PRIZE.doorTopY + db, 0.014), C.frontZ + 0.011, R * 0.9, 140));
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (PHOTO) {
      // photoreal fix round 2: the front-post tubes sit in a dark anodised aluminium channel (the bare tubes read
      // as lightsabers / UI strokes next to the chrome posts, ref m2 has the LED set into the post)
      const chan = new THREE.MeshStandardMaterial({ name: 'cab-channel-dark', color: 0x1b1c22, metalness: 0.85, roughness: 0.38 });
      for (const sx of [-1, 1]) {
        const x0 = sx * xs - 0.0075, x1 = sx * xs + 0.0075;
        group.add(rboxFrom(x0, x1, PANEL.topBackY + 0.006, C.roofTopY - 0.001, HD - 0.0005, HD + 0.0068, 0.0015, chan, { cast: false, name: 'neon-channel' }, 2));
        group.add(rboxFrom(x0, x1, BODY_BOTTOM + 0.044, PANEL.bottomY - 0.006, HD - 0.0005, HD + 0.0068, 0.0015, chan, { cast: false, name: 'neon-channel' }, 2));
      }
    }
    const n = merged.attributes.position.count;
    merged.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    neon = mesh(merged, new THREE.MeshBasicMaterial({ vertexColors: true }), { cast: false, receive: false, name: 'neon-tubes' });
    neon.userData.keep = true;
    group.add(neon);
    // coloured spill from the tubes onto the panels / desk (two cheap point lights, no shadows)
    for (const sx of [-1, 1]) {
      const l = new THREE.PointLight(0xffffff, 0, 2.4, 2);
      l.position.set(sx * (HW + 0.3), 0.75, HD + 0.35);
      l.name = 'neon-spill';
      neonLights.push(l);
      group.add(l);
    }
    // faint diagonal reflection streaks on the front glass (additive, fades out over the balls)
    const streak = new THREE.Mesh(
      new THREE.PlaneGeometry(PLAY.maxX - PLAY.minX, C.glassTopY - C.glassBottomY),
      new THREE.MeshBasicMaterial({ map: glassStreakTexture(), color: new THREE.Color(0.07, 0.075, 0.08), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    streak.position.set(0, (C.glassTopY + C.glassBottomY) / 2, PLAY.maxZ + GLASS_T + 0.0104);
    streak.renderOrder = 11;
    streak.name = 'glass-streaks';
    group.add(streak);
  }
  const NEON_A = new THREE.Color();
  const NEON_B = new THREE.Color();
  function paintNeon() {
    if (!neon) return;
    vivid(parseCol(st.accent, NEON_A) ? NEON_A : NEON_A.set('#ff3d9a'), 0.5, 0.6, NEON_A);
    vivid(parseCol(st.led, NEON_B) ? NEON_B : NEON_B.set('#22c7ff'), 0.5, 0.6, NEON_B);
    // equalise perceived brightness: a yellow tube at the same gain blooms far wider than a pink one
    for (const c of [NEON_A, NEON_B]) {
      const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      c.multiplyScalar(THREE.MathUtils.clamp(0.38 / Math.max(lum, 1e-3), 0.7, 1.4));
    }
    const pos = neon.geometry.attributes.position;
    const col = neon.geometry.attributes.color;
    for (let i = 0; i < pos.count; i++) {
      const k = THREE.MathUtils.smoothstep(pos.getX(i), -0.32, 0.32);
      _tc.copy(NEON_A).lerp(NEON_B, k);
      col.setXYZ(i, _tc.r, _tc.g, _tc.b);
    }
    col.needsUpdate = true;
    neonLights[0].color.copy(NEON_A);
    neonLights[1].color.copy(NEON_B);
  }

  mergeStatic(group);
  scene.add(group);

  // ---- animation state ---------------------------------------------------------------------
  let mode = 'attract';
  let modeT = 0;
  const joy = { x: 0, z: 0, tx: 0, tz: 0 };
  const MAX_TILT = THREE.MathUtils.degToRad(17);
  const tmpC = new THREE.Color();
  const tmpC2 = new THREE.Color();
  const WARM = new THREE.Color(1.0, 0.78, 0.5);
  const GOLD = new THREE.Color(1.0, 0.68, 0.12);
  const RED = new THREE.Color(1.0, 0.06, 0.04);
  const PLAYLED = new THREE.Color(1.0, 0.86, 0.95);
  const nBulbs = bulbPositions.length;
  const BULB_OFF = new THREE.Color(0.12, 0.09, 0.06);
  const bulbCur = Array.from({ length: nBulbs }, () => new THREE.Color(0, 0, 0));
  let bulbT = null;

  // style.led: every light mode is built from this hue instead of the rainbow / warm white
  let ledBase = null; // THREE.Color (vivid) or null
  const ledHsl = { h: 0, s: 0, l: 0 };
  const LEDPLAY = new THREE.Color();
  function bulbColorLed(i, t, out) {
    switch (mode) {
      case 'play': {
        const tw = 0.9 + 0.1 * Math.sin(t * 3 + i * 1.3);
        return out.copy(LEDPLAY).multiplyScalar(2.6 * tw);
      }
      case 'win': {
        const on = (i + Math.floor(t * 14)) % 2 === 0;
        return on ? out.copy(GOLD).multiplyScalar(3.0) : out.copy(ledBase).multiplyScalar(2.4);
      }
      case 'lose': {
        if (modeT < 1.8) {
          const p = 0.55 + 0.45 * Math.cos(modeT * 9);
          return out.copy(RED).multiplyScalar(0.25 + 1.6 * p);
        }
        return out.copy(LEDPLAY).multiplyScalar(1.6);
      }
      default: {
        // attract: chase in shades of the LED hue (lightness rolls around the ring)
        const phase = Math.floor(t * 9);
        const on = (i + phase) % 6 < 3;
        if (!on) return out.copy(BULB_OFF);
        const k = Math.sin((i / nBulbs) * Math.PI * 4 - t * 1.6);
        out.setHSL((ledHsl.h + 0.03 * k + 1) % 1, ledHsl.s, THREE.MathUtils.clamp(ledHsl.l + 0.12 * k, 0.35, 0.8));
        return out.multiplyScalar(2.8);
      }
    }
  }
  function ledColorLed(u, t, out) {
    switch (mode) {
      case 'play':
        return out.copy(LEDPLAY).multiplyScalar(2.4);
      case 'win': {
        const on = Math.floor(t * 8) % 2 === 0;
        return on ? out.copy(GOLD).multiplyScalar(3.2) : out.copy(ledBase).multiplyScalar(1.6);
      }
      case 'lose': {
        if (modeT < 1.8) return out.copy(RED).multiplyScalar(0.5 + 1.3 * (0.5 + 0.5 * Math.cos(modeT * 9)));
        return out.copy(LEDPLAY).multiplyScalar(1.6);
      }
      default: {
        // attract: a slow breathing chase in shades of the LED hue
        const k = 0.5 + 0.5 * Math.sin(u * Math.PI * 6 - t * 2.4);
        out.setHSL((ledHsl.h + 0.025 * (k - 0.5) + 1) % 1, ledHsl.s, THREE.MathUtils.clamp(ledHsl.l + 0.14 * (k - 0.5), 0.3, 0.8));
        return out.multiplyScalar(1.2 + 1.2 * k);
      }
    }
  }

  function bulbColor(i, t, out) {
    if (ledBase) return bulbColorLed(i, t, out);
    switch (mode) {
      case 'play': {
        const tw = 0.9 + 0.1 * Math.sin(t * 3 + i * 1.3);
        return out.copy(WARM).multiplyScalar(2.6 * tw);
      }
      case 'win': {
        const on = (i + Math.floor(t * 14)) % 2 === 0;
        return on ? out.copy(GOLD).multiplyScalar(3.0) : out.copy(BULB_OFF);
      }
      case 'lose': {
        if (modeT < 1.8) {
          const p = 0.55 + 0.45 * Math.cos(modeT * 9);
          return out.copy(RED).multiplyScalar(0.25 + 1.6 * p);
        }
        return out.copy(WARM).multiplyScalar(1.6);
      }
      default: {
        // attract: rainbow chase, groups of 3 lit / 3 dark, hue rolling around the ring
        const phase = Math.floor(t * 9);
        const on = (i + phase) % 6 < 3;
        if (!on) return out.copy(BULB_OFF); // a dark bulb is a dim warm filament, not a dead coloured disc
        out.setHSL((i / nBulbs + t * 0.07) % 1, 1, 0.55);
        return out.multiplyScalar(2.8);
      }
    }
  }

  function ledColor(u, t, out) {
    if (ledBase) return ledColorLed(u, t, out);
    switch (mode) {
      case 'play':
        return out.copy(PLAYLED).multiplyScalar(2.4);
      case 'win': {
        const on = Math.floor(t * 8) % 2 === 0;
        return out.copy(GOLD).multiplyScalar(on ? 3.2 : 0.4);
      }
      case 'lose': {
        if (modeT < 1.8) return out.copy(RED).multiplyScalar(0.5 + 1.3 * (0.5 + 0.5 * Math.cos(modeT * 9)));
        return out.copy(PLAYLED).multiplyScalar(1.6);
      }
      default: {
        out.setHSL((((u * 1.5 - t * 0.22) % 1) + 1) % 1, 0.95, 0.56);
        return out.multiplyScalar(2.2);
      }
    }
  }

  function updateLights(t) {
    // incandescent bulbs: ~0.08 s exponential warm-up / cool-down between states
    const dt = bulbT == null ? 1 : Math.max(0, Math.min(0.1, t - bulbT));
    bulbT = t;
    const kb = 1 - Math.exp(-dt / 0.08);
    for (let i = 0; i < nBulbs; i++) {
      bulbColor(i, t, tmpC);
      bulbCur[i].lerp(tmpC, kb);
      bulbs.setColorAt(i, bulbCur[i]);
      if (halos.visible) halos.setColorAt(i, tmpC2.copy(bulbCur[i]).multiplyScalar(0.25));
    }
    if (halos.visible) halos.instanceColor.needsUpdate = true;
    bulbs.instanceColor.needsUpdate = true;
    const chase = ledMesh.geometry.attributes.chase.array;
    const gain = ledMesh.geometry.attributes.gain.array;
    const col = ledMesh.geometry.attributes.color;
    const arr = col.array;
    let lastU = NaN;
    for (let i = 0; i < chase.length; i++) {
      const u = chase[i];
      if (u !== lastU) {
        ledColor(u, t, tmpC);
        lastU = u;
      }
      const k = gain[i];
      arr[i * 3] = tmpC.r * k;
      arr[i * 3 + 1] = tmpC.g * k;
      arr[i * 3 + 2] = tmpC.b * k;
    }
    col.needsUpdate = true;
    // publish an average LED colour for the environment's interior fill lights
    ledColor(0.1, t, tmpC);
    ledColor(0.6, t, tmpC2);
    tmpC.add(tmpC2).multiplyScalar(0.5);
    const mx = Math.max(tmpC.r, tmpC.g, tmpC.b, 1e-3);
    group.userData.ledColor.copy(tmpC).multiplyScalar(1 / mx);
    // marquee print brightness by mode
    let mi = 1.25;
    if (mode === 'win') mi = 1.25 + 0.6 * (Math.floor(t * 8) % 2);
    else if (mode === 'lose' && modeT < 1.8) mi = 0.8;
    marqueeMat.emissiveIntensity = mi * (titleTex && marqueeMat.emissiveMap === titleTex ? TITLE_GAIN : 1);
    // coin bezel: pulse when idle to invite a coin
    const cg = mode === 'attract' ? 1.2 + 1.8 * (0.5 + 0.5 * Math.sin(t * 4.5)) : 1.4;
    coinGlowMat.color.setRGB(1.0, 0.48, 0.1).multiplyScalar(cg);
    if (neon) {
      let k = 0.96 + 0.04 * Math.sin(t * 1.7);
      if (mode === 'win') k = Math.floor(t * 8) % 2 ? 1.5 : 0.55;
      else if (mode === 'lose' && modeT < 1.8) k = 0.35 + 0.3 * (0.5 + 0.5 * Math.cos(modeT * 9));
      else if (mode === 'play') k = 1.05;
      neon.material.color.setScalar(NEON_GAIN * k);
      for (const l of neonLights) l.intensity = NEON_LIGHT * k * neonSpillK; // photoreal WP2: × setNeonSpill
    }
  }

  function update(dt, t) {
    if (disposed) return;
    if (titleDirty) redrawTitle();
    dt = Math.min(dt, 0.1);
    modeT += dt;
    // joystick: critically-damped follow
    const kj = 1 - Math.exp(-dt * 22);
    joy.x += (joy.tx - joy.x) * kj;
    joy.z += (joy.tz - joy.z) * kj;
    joyStick.rotation.set(joy.z * MAX_TILT, 0, -joy.x * MAX_TILT);
    joyBoot.rotation.set(joy.z * MAX_TILT * 0.45, 0, -joy.x * MAX_TILT * 0.45);
    // buttons
    for (const b of Object.values(buttons)) {
      const kp = 1 - Math.exp(-dt * (b.pressTarget > b.press ? 45 : 20));
      b.press += (b.pressTarget - b.press) * kp;
      b.cap.position.y = -b.press * b.travel;
      const kg = 1 - Math.exp(-dt * 18);
      b.glow += (b.glowTarget - b.glow) * kg;
      b.capMat.emissiveIntensity = (EN ? 0.9 : 0.15) + b.glow * 1.5 + b.press * 0.4;
      b.hot.material.opacity = Math.min(1, b.glow * 0.75 + b.press * 0.25);
    }
    updateLights(t);
    // dot-matrix scroll
    // (only for text longer than the matrix: hold 1 s at the start, crawl, hold 1 s at the end)
    if (display.needsScroll) {
      display.scrollT += dt;
      const period = 2 + display.over * 0.11;
      const u = display.scrollT % period;
      const off = u < 1 ? 0 : Math.min(display.over, Math.floor((u - 1) / 0.11));
      if (off !== display.scroll) { display.scroll = off; display.dirty = true; }
    }
    if (display.dirty) drawDisplay();
  }


  // ---- restyling (embed) -------------------------------------------------------------------
  // setStyle only mutates material colours / uniforms / blend state (no geometry, no new materials)
  const TITLE_GAIN = EN ? 2.4 : 0.85;
  const NEON_GAIN = 4.5;
  const NEON_LIGHT = 0.9;
  let neonSpillK = 1; // photoreal WP2: setNeonSpill(k) (0 when the photo hall's neon light replaces the spill points)
  let disposed = false;
  let titleTex = null;
  let titleText = '';
  let titleDirty = false;
  const st = { body: null, accent: null, led: null, trim: 0, globe: 0 };
  const TRIM_MATS = [M.chrome, M.post, M.satin, M.trim, M.channel];
  const D = {
    lacquer: M.lacquer.color.clone(), sheen: M.lacquer.sheenColor.clone(),
    accent: M.accent.color.clone(), accentSheen: M.accent.sheenColor.clone(),
    ledge: S.ledge.color.clone(), ledgeSheen: S.ledge.sheenColor.clone(),
    groove: S.groove.color.clone(), knob: S.knob.color.clone(),
    headerColor: S.header?.mat.color.clone(), headerEmissive: S.header?.mat.emissive.clone(),
    edge: S.edgeMat.color.clone(), under: S.underMat.color.clone(), spill: S.spillMat.color.clone(),
    coinFace: S.coinFace.color.clone(),
    trim: TRIM_MATS.map((m) => ({ color: m.color.clone(), metalness: m.metalness, roughness: m.roughness })),
    glass: [M.glass, M.glassSide].map((m) => ({ color: m.color.clone(), opacity: m.opacity, roughness: m.roughness })),
  };
  // trims: tint (sRGB), metalness, roughness offset / minimum
  const TRIMS = [
    null, // chrome (as built)
    { tint: new THREE.Color('#d9b47a'), metalness: 1, dr: 0.12, minR: 0 }, // brass: muted, brushed
    { tint: new THREE.Color('#ffcf57'), metalness: 1, dr: 0.02, minR: 0 }, // gold: rich, polished
    { tint: new THREE.Color('#f4eee8'), metalness: 0.2, dr: 0.2, minR: 0.38 }, // pearl: pale satin
  ];
  const DEF_TITLE_ACCENT = new THREE.Color('#ffd84a');
  const DEF_TITLE_LED = new THREE.Color('#29e7ff');
  const cBody = new THREE.Color();
  const cAccent = new THREE.Color();
  const cLed = new THREE.Color();
  const cTmp = new THREE.Color();
  const HEADER_YELLOW = new THREE.Color('#ffd84a');

  function parseCol(v, out) {
    if (typeof v === 'number' && Number.isFinite(v)) return out.setHex(v);
    if (typeof v === 'string' && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim())) {
      let h = v.trim().replace('#', '');
      if (h.length === 3) h = h.replace(/./g, '$&$&');
      return out.setHex(parseInt(h, 16));
    }
    return null;
  }
  const _probe = new THREE.Color();
  function mergeStyle(s) {
    if (!s || typeof s !== 'object') return;
    for (const k of ['body', 'accent', 'led']) {
      if (!(k in s)) continue;
      if (s[k] == null || s[k] === '') st[k] = null;
      else if (parseCol(s[k], _probe)) st[k] = s[k];
    }
    if ('trim' in s) {
      const v = Number(s.trim);
      if (Number.isInteger(v) && v >= 0 && v <= 3) st.trim = v;
    }
    if ('globe' in s) {
      const v = Number(s.globe);
      if (Number.isInteger(v) && v >= 0 && v <= 2) st.globe = v;
    }
  }

  function applyStyle() {
    // body lacquer (+ marquee box, which shares it)
    if (st.body) {
      parseCol(st.body, cBody);
      M.lacquer.color.copy(cBody);
      M.lacquer.sheenColor.copy(cBody).lerp(_WHITE, 0.55);
      S.groove.color.copy(cBody).multiplyScalar(0.12);
    } else {
      cBody.copy(D.lacquer);
      M.lacquer.color.copy(D.lacquer);
      M.lacquer.sheenColor.copy(D.sheen);
      S.groove.color.copy(D.groove);
    }
    // accent: roof frame band, ledge around the play field, header lettering, joystick ball
    if (st.accent) {
      parseCol(st.accent, cAccent);
      for (const m of [M.accent, S.ledge]) {
        m.color.copy(cAccent);
        m.sheenColor.copy(cAccent).lerp(_WHITE, 0.55);
      }
      S.knob.color.copy(cAccent);
      if (S.header && !S.header.white) {
        S.header.white = true;
        S.header.draw(S.header.tex.image.getContext('2d'), S.header.tex.image.width, S.header.tex.image.height, true);
        S.header.tex.needsUpdate = true;
      }
      vivid(cAccent, 0.5, 0.8, cTmp);
      if (S.header) {
        S.header.mat.color.copy(cTmp);
        S.header.mat.emissive.copy(cTmp);
      }
    } else {
      cAccent.copy(st.body ? cBody : D.accent);
      if (st.body) {
        for (const m of [M.accent, S.ledge]) {
          m.color.copy(cBody);
          m.sheenColor.copy(M.lacquer.sheenColor);
        }
      } else {
        M.accent.color.copy(D.accent);
        M.accent.sheenColor.copy(D.accentSheen);
        S.ledge.color.copy(D.ledge);
        S.ledge.sheenColor.copy(D.ledgeSheen);
      }
      S.knob.color.copy(D.knob);
      if (S.header?.white) {
        S.header.white = false;
        S.header.draw(S.header.tex.image.getContext('2d'), S.header.tex.image.width, S.header.tex.image.height, false);
        S.header.tex.needsUpdate = true;
      }
      if (S.header) {
        S.header.mat.color.copy(D.headerColor);
        S.header.mat.emissive.copy(D.headerEmissive);
      }
    }
    // LEDs
    if (st.led) {
      parseCol(st.led, cLed);
      ledBase = vivid(cLed, 0.45, 0.62, ledBase || new THREE.Color());
      ledBase.getHSL(ledHsl);
      LEDPLAY.copy(ledBase).lerp(_WHITE, 0.6);
      S.edgeMat.color.copy(ledBase).multiplyScalar(1.6);
      S.underMat.color.copy(ledBase).multiplyScalar(3);
      S.spillMat.color.copy(ledBase).multiplyScalar(0.28);
    } else {
      ledBase = null;
      S.edgeMat.color.copy(D.edge);
      S.underMat.color.copy(D.under);
      S.spillMat.color.copy(D.spill);
    }
    // trim metal
    const tr = TRIMS[st.trim];
    TRIM_MATS.forEach((m, i) => {
      const d = D.trim[i];
      if (!tr) {
        m.color.copy(d.color);
        m.metalness = d.metalness;
        m.roughness = d.roughness;
      } else {
        m.color.copy(tr.tint).multiplyScalar(d.color.g / D.trim[0].color.g);
        m.metalness = tr.metalness;
        m.roughness = Math.min(1, Math.max(tr.minR, d.roughness + tr.dr));
      }
    });
    if (tr) S.coinFace.color.copy(tr.tint);
    else S.coinFace.color.copy(D.coinFace);
    // glass globe
    // photoreal WP2: + M.glassBack (=== M.glassSide outside the photo look: the second pass is a no-op)
    [M.glass, M.glassSide, M.glassBack].forEach((m, i) => {
      const d = D.glass[Math.min(i, 1)];
      i = Math.min(i, 1);
      if (st.globe === 0) {
        m.color.copy(d.color);
        m.opacity = d.opacity;
        m.roughness = d.roughness;
        m.blendDst = THREE.OneMinusSrcAlphaFactor;
        m.blendSrcAlpha = null;
        m.blendDstAlpha = null;
      } else {
        // behind * blendColor + reflections/haze: real coloured / milky glass, alpha untouched
        m.blendDst = THREE.ConstantColorFactor;
        m.blendSrcAlpha = THREE.ZeroFactor;
        m.blendDstAlpha = THREE.OneFactor;
        m.opacity = d.opacity;
        if (st.globe === 1) {
          vivid(cAccent, 0.45, 0.6, cTmp);
          m.blendColor.copy(_WHITE).lerp(cTmp, i === 0 ? 0.5 : 0.6);
          // photoreal WP2: no diffuse "body colour" on tinted glass in the photo look — the tint is the
          // multiplicative blendColor (absorption) only; the 2 % albedo lit by the hall key laid a brown/amber
          // veil over the whole box (interior median 24 → 0 luma, impl/wp2/_probe/candy-*.png)
          m.color.copy(cTmp).multiplyScalar(PHOTO ? 0 : 0.02);
          m.roughness = d.roughness;
        } else {
          m.blendColor.setScalar(i === 0 ? 0.74 : 0.68);
          m.color.setScalar(i === 0 ? 0.09 : 0.07);
          m.roughness = 0.5;
        }
      }
    });
    if (EN) {
      paintNeon();
      // arcade buttons in the sign colours (start = LED, drop = accent), pocket lit in the LED hue
      const bcol = [['start', NEON_B], ['drop', NEON_A]];
      for (const [name, c] of bcol) {
        const b = buttons[name];
        b.base.copy(c);
        b.capMat.color.copy(c);
        b.capMat.emissive.copy(c);
        b.capMat.sheenColor.copy(c).lerp(_WHITE, 0.5);
        b.hot.material.color.copy(c).lerp(_WHITE, 0.15).multiplyScalar(2.4);
      }
      // photoreal WP2: half the glow in the photo look (the slats read as a flat teal decal at 0.3 under ACES 1.35)
      M.pocket.emissive.copy(NEON_B).multiplyScalar(PHOTO ? 0.15 : 0.3);
    }
    if (titleTex) titleDirty = true;
  }

  function titlePalette() {
    return {
      body: st.body ? cBody : D.lacquer,
      accent: st.accent ? cAccent : DEF_TITLE_ACCENT,
      led: st.led ? cLed : DEF_TITLE_LED,
    };
  }
  function redrawTitle() {
    titleDirty = false;
    if (!titleTex) return;
    const c = titleTex.image;
    (EN ? drawSignArt : drawTitleArt)(c.getContext('2d'), c.width, c.height, titleText, titlePalette());
    titleTex.needsUpdate = true;
  }
  function setTitle(text) {
    if (disposed) return;
    titleText = typeof text === 'string' ? text.trim() : text == null ? '' : String(text).trim();
    if (titleText) {
      if (!titleTex) {
        const H = EN ? 512 : 384;
        titleTex = canvasTexture(Math.round(H * S.titleAspect), H, () => {});
        titleTex.anisotropy = maxAniso;
      }
      redrawTitle();
      marqueeMat.emissiveMap = titleTex;
    } else {
      marqueeMat.emissiveMap = S.marqueeArt;
    }
    marqueeMat.needsUpdate = true; // map swap (same program if both are set)
  }
  function setStyle(s) {
    if (disposed) return;
    mergeStyle(s);
    applyStyle();
  }
  function getStyle() {
    return { ...st };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    group.parent?.remove(group);
    for (const l of neonLights) l.dispose();
    const keep = new Set(Object.values(textures || {}).filter((t) => t && t.isTexture));
    if (_capGlowTex) keep.add(_capGlowTex);
    const geos = new Set();
    const mats = new Set(Object.values(M));
    const texs = new Set([dispTex]);
    if (S.header) texs.add(S.header.tex);
    if (titleTex) texs.add(titleTex);
    group.traverse((o) => {
      if (o.geometry) geos.add(o.geometry);
      const m = o.material;
      if (Array.isArray(m)) m.forEach((x) => mats.add(x));
      else if (m) mats.add(m);
      if (o.isInstancedMesh) o.dispose();
    });
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && v.isTexture) texs.add(v);
      m.dispose();
    }
    for (const t of texs) if (!keep.has(t)) t.dispose();
    for (const g of geos) g.dispose();
  }

  if (style) mergeStyle(style);
  if (style || EN) applyStyle();
  if (typeof title === 'string' && title.trim()) setTitle(title);

  // ---- API ---------------------------------------------------------------------------------
  function setJoystick(x, z) {
    joy.tx = THREE.MathUtils.clamp(x || 0, -1, 1);
    joy.tz = THREE.MathUtils.clamp(z || 0, -1, 1);
  }
  function pressButton(name, pressed) {
    const b = buttons[name];
    if (b) b.pressTarget = pressed ? 1 : 0;
  }
  function setButtonGlow(name, level) {
    const b = buttons[name];
    if (b) b.glowTarget = THREE.MathUtils.clamp(level || 0, 0, 1);
  }
  function setDisplay({ credits, time, text } = {}) {
    let changed = false;
    if (credits !== undefined && credits !== display.credits) {
      display.credits = credits;
      changed = true;
    }
    if (time !== undefined) {
      const tv = time == null ? null : Math.ceil(time);
      if (tv !== display.time) {
        display.time = tv;
        changed = true;
      }
    }
    if (text !== undefined && (text || '') !== display.text) {
      display.text = text || '';
      display.scroll = 0;
      display.scrollT = 0;
      changed = true;
    }
    if (changed) display.dirty = true;
  }
  function setLightMode(m) {
    const nm = ['attract', 'play', 'win', 'lose'].includes(m) ? m : 'attract';
    if (nm !== mode) {
      mode = nm;
      modeT = 0;
    }
  }

  setDisplay({ credits: 0, time: null, text: EN ? 'INSERT COIN' : 'БРОСЬ МОНЕТУ' });
  drawDisplay();
  updateLights(0);

  return {
    group,
    interactive: {
      startButton: startCap,
      dropButton: dropCap,
      coinSlot: coinGroup,
      joystick: joyStick,
    },
    setJoystick,
    pressButton,
    setButtonGlow,
    setDisplay,
    setLightMode,
    update,
    /** photoreal WP2: scale of the two 'neon-spill' point lights (1 = authored, 0 = off). */
    setNeonSpill(k) { neonSpillK = Math.max(0, Number(k) || 0); for (const l of neonLights) l.visible = neonSpillK > 0; },
    /** photoreal WP2: the neon tubes' current emissive gain (NEON_GAIN · chase / flash), 0 when there are none. */
    get neonGain() { return neon ? neon.material.color.r : 0; },
    // embed / restyling
    setStyle,
    setTitle,
    dispose,
    // extras (not in the contract)
    getStyle,
    prizeFlap: flap,
  };
}

function hdr(hex, k) {
  return new THREE.Color(hex).multiplyScalar(k);
}

let _capGlowTex = null;
/** Vertical gradient for lathe UVs (v = 1 at the dome centre). */
function CAP_GLOW_TEX() {
  if (_capGlowTex) return _capGlowTex;
  _capGlowTex = canvasTexture(
    4,
    128,
    (g, w, h) => {
      const gr = g.createLinearGradient(0, h, 0, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0.0)');
      gr.addColorStop(0.45, 'rgba(255,255,255,0.15)');
      gr.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    },
    { srgb: false },
  );
  return _capGlowTex;
}
