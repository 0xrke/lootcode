// Texture loading for the claw machine (visuals).
// Every texture listed in TEXTURE_FILES is loaded from public/; when the file is missing or
// fails to decode, a procedural CanvasTexture of decent quality is used instead, so the
// returned object never contains null.
import * as THREE from 'three';
import { TEXTURE_FILES } from './config.js';

// ---------------------------------------------------------------------------------------------
// small helpers (also used by cabinet / balls for their own canvas textures)
// ---------------------------------------------------------------------------------------------

/** Deterministic PRNG so procedural art looks the same on every load. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Build a CanvasTexture from a draw callback. */
export function canvasTexture(w, h, draw, { srgb = true } = {}) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.userData.procedural = true;
  return t;
}

export function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

export function starPath(g, cx, cy, rOuter, rInner, points = 5, rot = -Math.PI / 2) {
  g.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = rot + (i * Math.PI) / points;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
}

export const FONT_STACK = '"Arial Black", "Arial Rounded MT Bold", "Helvetica Neue", Arial, sans-serif';

/** Neon-tube text: stacked glowing strokes from wide/saturated to a thin white-hot core. */
export function neonText(g, text, x, y, size, color, { core = '#fff6fb', glow = 1 } = {}) {
  g.save();
  g.font = `900 ${size}px ${FONT_STACK}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  const passes = [
    { w: size * 0.16, a: 0.25 * glow, blur: size * 0.45 },
    { w: size * 0.1, a: 0.55 * glow, blur: size * 0.22 },
    { w: size * 0.06, a: 0.95, blur: size * 0.08 },
  ];
  for (const p of passes) {
    g.globalAlpha = p.a;
    g.shadowColor = color;
    g.shadowBlur = p.blur;
    g.strokeStyle = color;
    g.lineWidth = p.w;
    g.strokeText(text, x, y);
  }
  g.globalAlpha = 1;
  g.shadowBlur = size * 0.05;
  g.shadowColor = color;
  g.strokeStyle = core;
  g.lineWidth = Math.max(1.5, size * 0.022);
  g.strokeText(text, x, y);
  g.restore();
}

const NEON = ['#ff2d95', '#29e7ff', '#ffe23a', '#a35bff', '#4dff8a', '#ff8a2a'];

// ---------------------------------------------------------------------------------------------
// procedural fallbacks
// ---------------------------------------------------------------------------------------------

function fallbackMarquee() {
  return canvasTexture(1536, 512, (g, w, h) => {
    const rnd = mulberry32(7);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2a0a4a');
    bg.addColorStop(0.55, '#140426');
    bg.addColorStop(1, '#0a0218');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // sunburst behind the title
    g.save();
    g.translate(w / 2, h * 0.52);
    for (let i = 0; i < 28; i++) {
      g.rotate((Math.PI * 2) / 28);
      g.fillStyle = i % 2 ? 'rgba(255,60,170,0.10)' : 'rgba(120,60,255,0.08)';
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(w, -60);
      g.lineTo(w, 60);
      g.closePath();
      g.fill();
    }
    g.restore();
    const rg = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w * 0.5);
    rg.addColorStop(0, 'rgba(255,70,180,0.45)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
    // twinkles
    for (let i = 0; i < 90; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 1 + rnd() * 2.5;
      g.fillStyle = `rgba(255,255,255,${0.3 + rnd() * 0.6})`;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    // neon frame
    g.save();
    g.lineJoin = 'round';
    for (const [lw, a, blur] of [[18, 0.25, 30], [9, 0.6, 14], [4, 1, 4]]) {
      g.globalAlpha = a;
      g.shadowBlur = blur;
      g.shadowColor = '#29e7ff';
      g.strokeStyle = '#29e7ff';
      g.lineWidth = lw;
      roundRect(g, 36, 30, w - 72, h - 60, 60);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.strokeStyle = '#e9fdff';
    g.lineWidth = 2;
    roundRect(g, 36, 30, w - 72, h - 60, 60);
    g.stroke();
    g.restore();
    // stars left / right
    for (const sx of [170, w - 170]) {
      g.save();
      g.shadowColor = '#ffe23a';
      g.shadowBlur = 30;
      g.fillStyle = '#ffe23a';
      starPath(g, sx, h * 0.5, 62, 26);
      g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#fffbe0';
      starPath(g, sx, h * 0.5, 34, 14);
      g.fill();
      g.restore();
    }
    neonText(g, 'ХВАТАЙКА', w / 2, h * 0.47, 205, '#ff2d95');
    neonText(g, 'ИГРОВОЙ АВТОМАТ  •  ПРИЗ ЗА ЛОВКОСТЬ', w / 2, h * 0.82, 44, '#29e7ff', { glow: 0.7 });
  });
}

function fallbackSideArt() {
  return canvasTexture(1024, 1536, (g, w, h) => {
    const rnd = mulberry32(11);
    const bg = g.createLinearGradient(0, 0, w * 0.3, h);
    bg.addColorStop(0, '#ff5fb0');
    bg.addColorStop(0.5, '#d93cff');
    bg.addColorStop(1, '#5b2bff');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // candy stripes
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(-0.5);
    for (let i = -20; i < 20; i++) {
      g.fillStyle = 'rgba(255,255,255,0.09)';
      g.fillRect(i * 110, -h, 50, h * 2);
    }
    g.restore();
    // radiating burst in the middle
    const rg = g.createRadialGradient(w / 2, h * 0.5, 0, w / 2, h * 0.5, w * 0.7);
    rg.addColorStop(0, 'rgba(255,240,120,0.55)');
    rg.addColorStop(1, 'rgba(255,240,120,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
    // prize balls
    const cols = ['#ff3b6b', '#2fd3ff', '#ffd83a', '#7cff6b', '#ff8a2a', '#b46bff', '#ffffff'];
    for (let i = 0; i < 26; i++) {
      const r = 40 + rnd() * 90;
      const x = rnd() * w;
      const y = h * 0.12 + rnd() * h * 0.8;
      const c = cols[i % cols.length];
      g.save();
      g.shadowColor = 'rgba(40,0,60,0.45)';
      g.shadowBlur = 24;
      g.shadowOffsetY = 10;
      const bgr = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
      bgr.addColorStop(0, '#ffffff');
      bgr.addColorStop(0.25, c);
      bgr.addColorStop(1, shade(c, -0.45));
      g.fillStyle = bgr;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    // stars
    for (let i = 0; i < 30; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const r = 10 + rnd() * 26;
      g.fillStyle = rnd() < 0.5 ? '#fff6a8' : '#ffffff';
      starPath(g, x, y, r, r * 0.42, 5, rnd() * 3);
      g.fill();
    }
    // vertical title
    g.save();
    g.translate(w * 0.5, h * 0.5);
    g.rotate(-Math.PI / 2);
    g.font = `900 230px ${FONT_STACK}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.shadowColor = 'rgba(60,0,80,0.6)';
    g.shadowBlur = 30;
    g.shadowOffsetY = 14;
    g.strokeStyle = '#5a0f8a';
    g.lineWidth = 38;
    g.strokeText('ХВАТАЙКА', 0, 0);
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 14;
    g.strokeText('ХВАТАЙКА', 0, 0);
    const tg = g.createLinearGradient(0, -110, 0, 110);
    tg.addColorStop(0, '#fff27a');
    tg.addColorStop(1, '#ff8a2a');
    g.fillStyle = tg;
    g.fillText('ХВАТАЙКА', 0, 0);
    g.restore();
  });
}

function fallbackBackdrop() {
  return canvasTexture(1536, 1024, (g, w, h) => {
    const rnd = mulberry32(23);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#3fc2ff');
    bg.addColorStop(0.55, '#a98bff');
    bg.addColorStop(1, '#ff8fd0');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    // sunburst
    g.save();
    g.translate(w / 2, h * 0.62);
    for (let i = 0; i < 36; i++) {
      g.rotate((Math.PI * 2) / 36);
      g.fillStyle = i % 2 ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.0)';
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(w * 1.2, -90);
      g.lineTo(w * 1.2, 90);
      g.closePath();
      g.fill();
    }
    g.restore();
    // rainbow arc
    const bands = ['#ff4d6d', '#ff9f1c', '#ffe45e', '#5ee67b', '#3ea8ff', '#8e5cff'];
    g.lineWidth = 34;
    bands.forEach((c, i) => {
      g.strokeStyle = c;
      g.beginPath();
      g.arc(w / 2, h * 0.95, w * 0.42 - i * 34, Math.PI, 0);
      g.stroke();
    });
    // clouds
    const cloud = (x, y, s) => {
      g.save();
      g.shadowColor = 'rgba(80,60,160,0.25)';
      g.shadowBlur = 20;
      g.shadowOffsetY = 8;
      g.fillStyle = '#ffffff';
      for (const [dx, dy, r] of [[-1.1, 0.2, 0.7], [-0.4, -0.25, 0.95], [0.45, -0.1, 0.85], [1.15, 0.25, 0.62], [0, 0.35, 0.8]]) {
        g.beginPath();
        g.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    };
    cloud(w * 0.18, h * 0.2, 70);
    cloud(w * 0.8, h * 0.16, 60);
    cloud(w * 0.12, h * 0.78, 80);
    cloud(w * 0.88, h * 0.8, 84);
    cloud(w * 0.5, h * 0.92, 95);
    // stars + confetti
    for (let i = 0; i < 40; i++) {
      const x = rnd() * w;
      const y = rnd() * h * 0.8;
      const r = 12 + rnd() * 26;
      g.fillStyle = ['#fff27a', '#ffffff', '#ffd1f0'][i % 3];
      starPath(g, x, y, r, r * 0.45, 5, rnd() * 3);
      g.fill();
    }
    for (let i = 0; i < 160; i++) {
      g.save();
      g.translate(rnd() * w, rnd() * h);
      g.rotate(rnd() * Math.PI);
      g.fillStyle = NEON[i % NEON.length];
      g.fillRect(-7, -3, 14, 6);
      g.restore();
    }
    // headline
    g.save();
    g.font = `900 150px ${FONT_STACK}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.strokeStyle = '#5a1aa8';
    g.lineWidth = 26;
    g.strokeText('ПРИЗЫ!', w / 2, h * 0.42);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 9;
    g.strokeText('ПРИЗЫ!', w / 2, h * 0.42);
    g.fillStyle = '#ffde3b';
    g.fillText('ПРИЗЫ!', w / 2, h * 0.42);
    g.restore();
  });
}

function fallbackCarpet() {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const rnd = mulberry32(5);
    g.fillStyle = '#0c0816';
    g.fillRect(0, 0, w, h);
    const shapes = [];
    for (let i = 0; i < 70; i++) {
      shapes.push({
        type: Math.floor(rnd() * 6),
        x: rnd() * w,
        y: rnd() * h,
        s: 18 + rnd() * 40,
        rot: rnd() * Math.PI * 2,
        c: NEON[Math.floor(rnd() * NEON.length)],
      });
    }
    const drawShape = (sh, ox, oy) => {
      g.save();
      g.translate(sh.x + ox, sh.y + oy);
      g.rotate(sh.rot);
      g.strokeStyle = sh.c;
      g.fillStyle = sh.c;
      g.lineWidth = 7;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const s = sh.s;
      switch (sh.type) {
        case 0: // ring
          g.beginPath();
          g.arc(0, 0, s * 0.6, 0, Math.PI * 2);
          g.stroke();
          break;
        case 1: // triangle
          g.beginPath();
          g.moveTo(0, -s * 0.7);
          g.lineTo(s * 0.62, s * 0.45);
          g.lineTo(-s * 0.62, s * 0.45);
          g.closePath();
          g.stroke();
          break;
        case 2: // squiggle
          g.beginPath();
          for (let k = 0; k <= 24; k++) {
            const x = -s * 1.2 + (k / 24) * s * 2.4;
            const y = Math.sin(k * 0.8) * s * 0.3;
            if (k === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          break;
        case 3: // zigzag
          g.beginPath();
          for (let k = 0; k <= 5; k++) {
            const x = -s + (k / 5) * s * 2;
            const y = k % 2 ? -s * 0.3 : s * 0.3;
            if (k === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          g.stroke();
          break;
        case 4: // star
          starPath(g, 0, 0, s * 0.6, s * 0.26);
          g.stroke();
          break;
        default: // dot cluster
          for (let k = 0; k < 4; k++) {
            g.beginPath();
            g.arc(Math.cos(k * 1.7) * s * 0.4, Math.sin(k * 2.3) * s * 0.4, 5, 0, Math.PI * 2);
            g.fill();
          }
      }
      g.restore();
    };
    for (const sh of shapes) for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) drawShape(sh, ox, oy);
    // fabric noise (pile)
    const img = g.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() - 0.5) * 34;
      d[i] = clamp255(d[i] * 0.85 + n);
      d[i + 1] = clamp255(d[i + 1] * 0.85 + n);
      d[i + 2] = clamp255(d[i + 2] * 0.85 + n);
    }
    g.putImageData(img, 0, 0);
  });
}

function fallbackBokeh() {
  return canvasTexture(1920, 1080, (g, w, h) => {
    const rnd = mulberry32(3);
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#07040f');
    bg.addColorStop(0.45, '#1a0b2e');
    bg.addColorStop(0.62, '#140a24');
    bg.addColorStop(1, '#06040b');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    // soft machine glows along the horizon
    for (let i = 0; i < 16; i++) {
      const x = rnd() * w;
      const y = h * (0.38 + rnd() * 0.25);
      const r = 120 + rnd() * 220;
      const c = NEON[Math.floor(rnd() * NEON.length)];
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, hexA(c, 0.22));
      rg.addColorStop(1, hexA(c, 0));
      g.fillStyle = rg;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // bokeh discs
    for (let i = 0; i < 260; i++) {
      const x = rnd() * w;
      const y = h * (0.12 + Math.pow(rnd(), 0.9) * 0.62);
      const r = 8 + Math.pow(rnd(), 2.2) * 70;
      const warm = rnd() < 0.25;
      const c = warm ? '#ffd9a0' : NEON[Math.floor(rnd() * NEON.length)];
      const a = 0.12 + rnd() * 0.32;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, hexA(c, a * 0.7));
      rg.addColorStop(0.82, hexA(c, a));
      rg.addColorStop(0.93, hexA(c, a * 1.1));
      rg.addColorStop(1, hexA(c, 0));
      g.fillStyle = rg;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
    // floor reflections
    const fg = g.createLinearGradient(0, h * 0.72, 0, h);
    fg.addColorStop(0, 'rgba(80,30,120,0.18)');
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fg;
    g.fillRect(0, h * 0.72, w, h * 0.28);
    g.globalCompositeOperation = 'source-over';
  });
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

const FALLBACKS = {
  marquee: fallbackMarquee,
  sideArt: fallbackSideArt,
  backdrop: fallbackBackdrop,
  carpet: fallbackCarpet,
  arcadeBokeh: fallbackBokeh,
};

// Wrapping per texture: carpet tiles, the bokeh hall wraps around a curved backdrop.
const WRAP = {
  carpet: THREE.RepeatWrapping,
  arcadeBokeh: THREE.MirroredRepeatWrapping,
};

// ---------------------------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------------------------

function loadImageTexture(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @returns {Promise<{marquee:THREE.Texture, sideArt:THREE.Texture, backdrop:THREE.Texture, carpet:THREE.Texture, arcadeBokeh:THREE.Texture}>}
 */
export async function loadTextures(renderer, { base = '', only = null, procedural = [] } = {}) {
  // base: URL prefix the public/ files are served from ('' = relative to the page)
  // only: load just these names; procedural: names that always use the drawn fallback
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
  const loader = new THREE.TextureLoader();
  const names = Object.keys(FALLBACKS).filter((n) => !only || only.includes(n));
  if (base && !base.endsWith('/')) base += '/';
  const out = {};
  await Promise.all(
    names.map(async (name) => {
      let tex = null;
      const url = procedural.includes(name) ? null : TEXTURE_FILES[name] && base + TEXTURE_FILES[name];
      if (url) {
        try {
          tex = await loadImageTexture(loader, url);
          if (!tex?.image || !(tex.image.width > 1)) throw new Error('empty image');
          tex.userData.procedural = false;
        } catch (e) {
          console.warn(`[textures] ${name}: "${url}" unavailable, using procedural fallback`);
          tex = null;
        }
      }
      if (!tex) tex = FALLBACKS[name]();
      tex.name = name;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = maxAniso;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      const wrap = WRAP[name] ?? THREE.ClampToEdgeWrapping;
      tex.wrapS = tex.wrapT = wrap;
      tex.needsUpdate = true;
      out[name] = tex;
    }),
  );
  return out;
}

/** Aspect ratio (w/h) of a texture's image, or a default. */
export function textureAspect(tex, fallback = 1) {
  const img = tex?.image;
  if (img && img.width > 0 && img.height > 0) return img.width / img.height;
  return fallback;
}

/**
 * Configure `tex` (in place) so it "covers" a surface of aspect `surfaceAspect` (w/h) without
 * distortion, cropping the overflow symmetrically (like CSS background-size: cover).
 * `biasY` in -1..1 shifts the vertical crop window (+1 keeps the top).
 */
export function coverTexture(tex, surfaceAspect, { biasY = 0, biasX = 0 } = {}) {
  const ia = textureAspect(tex, surfaceAspect);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  if (ia > surfaceAspect) {
    const sx = surfaceAspect / ia;
    tex.repeat.set(sx, 1);
    tex.offset.set(((1 - sx) / 2) * (1 + biasX), 0);
  } else {
    const sy = ia / surfaceAspect;
    tex.repeat.set(1, sy);
    tex.offset.set(0, ((1 - sy) / 2) * (1 + biasY));
  }
  tex.needsUpdate = true;
  return tex;
}
