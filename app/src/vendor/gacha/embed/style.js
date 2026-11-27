// Live styling of an embedded machine: body paint, accent parts, trim metal, LED, glass finish,
// size, capsule palette and the title plate. Everything here only touches material parameters /
// uniforms / small canvas textures, so it is cheap enough for colour pickers calling it every frame.
import * as THREE from 'three';
import { buildPedestal } from '../machine/classicBody.js';
import { deepShade, accentShade } from '../capsule/capsuleMesh.js';   // look v2 r2; look v3 polish: + accentShade

export const SIZES = [0.86, 1.0, 1.1, 1.2];          // mini, standard, large, pedestal (uniform scale of the machine)
// size 3 on the classic body = the tall pedestal model: machine (scale 1) on a column standing on the floor
export const PEDESTAL = { size: 3, scale: 1.0, height: 0.44 };
export const DEFAULT_STYLE = {
  body: '#d81e2c', accent: '#c9ccd2', led: '#ff3d9a', trim: 0, size: 1, palette: [], globe: 0,
};

// trim metals: chrome, brass, gold, pearl
const TRIMS = [
  { color: '#f4f4f6', metalness: 1, roughness: 0.11, satinColor: '#d9dadc', satinRough: 0.36, clearcoat: 0 },
  { color: '#d9b064', metalness: 1, roughness: 0.2, satinColor: '#c49d58', satinRough: 0.4, clearcoat: 0 },
  { color: '#ffcf5a', metalness: 1, roughness: 0.12, satinColor: '#e8b94e', satinRough: 0.34, clearcoat: 0 },
  { color: '#f2ece4', metalness: 0.12, roughness: 0.22, satinColor: '#e9e2d8', satinRough: 0.35, clearcoat: 1, iridescence: 0.55 },
];

const HEX = /^#?[0-9a-f]{6}$/i;
const hex = (v, d) => (typeof v === 'string' && HEX.test(v.trim()) ? (v.trim()[0] === '#' ? v.trim() : '#' + v.trim()).toLowerCase() : d);
const idx = (v, n, d) => (Number.isInteger(+v) && +v >= 0 && +v < n ? +v : d);

export function normalizeStyle(s = {}, base = DEFAULT_STYLE) {
  const o = { ...base };
  if ('body' in s) o.body = hex(s.body, base.body);
  if ('accent' in s) o.accent = hex(s.accent, base.accent);
  if ('led' in s) o.led = hex(s.led, base.led);
  if ('trim' in s) o.trim = idx(s.trim, TRIMS.length, base.trim);
  if ('size' in s) o.size = idx(s.size, SIZES.length, base.size);
  if ('globe' in s) o.globe = idx(s.globe, 3, base.globe);
  if ('palette' in s) o.palette = Array.isArray(s.palette) ? s.palette.map((c) => hex(c, null)).filter(Boolean).slice(0, 6) : [];
  return o;
}

/** Capsule colour picker for a physics entry (stable per capsule via its seed). */
// saturated candy default (design references: m1 / m5)
export const CANDY_PALETTE = ['#ff1f3d', '#ff8a00', '#ffd400', '#22c55e', '#1e90ff', '#8b3dff', '#ff3da8', '#00c8d6'];

export function paletteColorsFor(palette, { tonal = false } = {}) {   // look v3 polish: + tonal
  const pal = palette && palette.length ? palette : CANDY_PALETTE;
  const n = pal.length;
  // look v3 polish: a tonal ladder (dev ?theme= / ?mono=) has its own pale steps: the cream halves take the second
  // palest (blush: a neutral cream read putty-grey under the pink / blue rims, the pearl step on top of the pearl solids
  // made a third of the pile white)
  const byL = tonal && palette?.length ? pal.slice().sort((a, b) => lightness(b) - lightness(a)) : null;
  const cream = byL ? byL[Math.min(1, byL.length - 1)] : '#f4f1ea';
  // … and its soft-look dark accent is the black-cherry shade of the deepest step (game/capsuleView.js finishOf)
  const accent = byL ? accentShade(byL[byL.length - 1]) : null;
  // … and the deep half of a two-tone is the step three darker on the ladder, at most the deepest step (deepShade turned a
  // pale pink into a pure red; the black-cherry accent there made a quarter of the pile wine-dark)
  // look v4: a host palette of 2–3 hue ladders (lib/style/derive.ts) keeps every capsule inside one hue family: the deep
  // half and the two-tone partner come from the same ladder (sorted by lightness, step three darker), so the accent
  // colours stay whole capsules instead of confetti halves. One ladder (?mono=, ?theme=) behaves as in look v3.
  const fam = byL ? familyOf(pal) : null;
  const deepOf = (c) => {
    if (!byL) return deepShade(c);
    const g = fam ? byL.filter((x) => fam.get(x) === fam.get(c)) : byL;   // look v4: + same family
    return g[Math.min(g.length - 1, g.indexOf(c) + 3)];
  };
  const nextOf = (i, r) => {
    if (fam) {   // look v4: the partner of a two-tone is another shade of the same ladder (itself when it is alone)
      const g = pal.filter((x) => fam.get(x) === fam.get(pal[i]) && x !== pal[i]);
      return g.length ? g[r % g.length] : deepOf(pal[i]);
    }
    return pal[(i + 1 + (r % Math.max(1, n - 1))) % n];
  };
  return (e) => {
    const i = e.seed % n;
    // ≈45 % solid colour, ≈10 % coloured top + cream bottom, ≈25 % top + its deep shade, ≈20 % two-tone.
    // look v2 r2 (taste panel: the cream share was 35 % → the globe read white / pastel): the claw pile's light / dark split
    const r = (e.seed >>> 7) % 20;
    const top = pal[i];
    const deep = r >= 11 && r < 16 ? deepOf(top) : null;   // look v3 polish: deepOf
    const bottom = r < 9 ? top : r < 11 ? cream : r < 16 ? deep || (n > 1 ? nextOf(i, r) : '#2a2a30') : nextOf(i, r);   // look v3 polish: cream
    return { top, bottom: n === 1 && r >= 16 ? deepOf(top) || cream : bottom, ...(byL ? { accent, shade: deepOf(top) } : {}) };   // look v3 polish: + accent / shade (tonal), deepOf
  };
}
/**
 * look v4: hue families of a tonal palette (Map hex → family id), or null for a one-ladder palette. Neutrals (black /
 * white / grey steps: HSL saturation × chroma tiny) form their own family; the rest are grouped by hue (≤ 40° apart).
 */
function familyOf(pal) {
  const hsl = pal.map((c) => new THREE.Color(c).getHSL({}, THREE.SRGBColorSpace));
  const fam = new Map();
  const heads = [];   // [hue, id]
  pal.forEach((c, i) => {
    const { h, s, l } = hsl[i];
    const chroma = s * (1 - Math.abs(2 * l - 1));
    if (chroma < 0.06) { fam.set(c, 'n'); return; }
    const hit = heads.find(([hh]) => Math.min(Math.abs(hh - h), 1 - Math.abs(hh - h)) < 40 / 360);
    if (hit) fam.set(c, hit[1]); else { heads.push([h, heads.length]); fam.set(c, heads.length - 1); }
  });
  return new Set(fam.values()).size > 1 ? fam : null;
}
/** look v3 polish: sRGB HSL lightness of a hex colour. */
function lightness(hexStr) { return new THREE.Color(hexStr).getHSL({}, THREE.SRGBColorSpace).l; }

// ── title plate / sticker textures ──────────────────────────────────────────
function luminance(hexStr) { const c = new THREE.Color(hexStr); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }

function fitFont(ctx, text, weight, family, maxW, maxH) {
  let size = maxH;
  ctx.font = `${weight} ${size}px ${family}`;
  const w = ctx.measureText(text).width;
  if (w > maxW) size = Math.max(10, Math.floor(size * (maxW / w)));
  ctx.font = `${weight} ${size}px ${family}`;
  return size;
}
const FONT = '"Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif';

/** Enamel plate for the door flap: accent background, bevelled frame, title text. */
function drawPlate(canvas, title, accent) {
  const W = canvas.width, H = canvas.height, x = canvas.getContext('2d');
  x.clearRect(0, 0, W, H);
  const light = luminance(accent) > 0.45;
  const bg = x.createLinearGradient(0, 0, 0, H);
  const c0 = new THREE.Color(accent), c1 = c0.clone().multiplyScalar(0.62);
  bg.addColorStop(0, '#' + c0.getHexString()); bg.addColorStop(1, '#' + c1.getHexString());
  x.fillStyle = bg; x.beginPath(); x.roundRect(4, 4, W - 8, H - 8, H * 0.22); x.fill();
  x.strokeStyle = light ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.55)'; x.lineWidth = 6;
  x.beginPath(); x.roundRect(16, 16, W - 32, H - 32, H * 0.16); x.stroke();
  const text = (title || '').toUpperCase();
  if (text) {
    x.textAlign = 'center'; x.textBaseline = 'middle';
    fitFont(x, text, 900, FONT, W - 70, H * 0.5);
    x.fillStyle = light ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.45)';
    x.fillText(text, W / 2 + 2, H / 2 + 5);
    x.fillStyle = light ? '#16131c' : '#fff8ec';
    x.fillText(text, W / 2, H / 2 + 2);
  }
}

const SERIF = '"Georgia", "Times New Roman", "DejaVu Serif", serif';

/** Classic name badge: dark enamel, metal (trim-coloured) serif lettering, pinstripe. */
function drawBadge(canvas, title, metal) {
  const W = canvas.width, H = canvas.height, x = canvas.getContext('2d');
  const m = new THREE.Color(metal);
  const hi = '#' + m.clone().lerp(new THREE.Color('#ffffff'), 0.35).getHexString();
  const lo = '#' + m.clone().multiplyScalar(0.55).getHexString();
  const bg = x.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#221c29'); bg.addColorStop(0.5, '#120f17'); bg.addColorStop(1, '#0a080d');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.strokeStyle = lo; x.lineWidth = 4; x.strokeRect(12, 12, W - 24, H - 24);
  const text = (title || '').toUpperCase();
  if (!text) return;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  fitFont(x, text, 'bold', SERIF, W - 80, H * 0.78);
  x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillText(text, W / 2 + 2, H / 2 + 5);   // engraved shadow
  const g = x.createLinearGradient(0, H * 0.2, 0, H * 0.8);
  g.addColorStop(0, hi); g.addColorStop(0.55, '#' + m.getHexString()); g.addColorStop(1, lo);
  x.fillStyle = g; x.fillText(text, W / 2, H / 2 + 2);
}

/** Side sticker (replaces the Russian one): dark card, LED-coloured frame, title + "CAPSULE TOYS". */
function drawSticker(canvas, title, accent, led) {
  const W = canvas.width, H = canvas.height, x = canvas.getContext('2d');
  x.clearRect(0, 0, W, H);
  x.fillStyle = '#121019'; x.beginPath(); x.roundRect(6, 6, W - 12, H - 12, 46); x.fill();
  x.strokeStyle = led; x.lineWidth = 14; x.beginPath(); x.roundRect(28, 28, W - 56, H - 56, 30); x.stroke();
  // capsule icon
  const cx = 170, cy = H / 2, cr = 96;
  x.save(); x.beginPath(); x.arc(cx, cy, cr, Math.PI, 0); x.closePath(); x.fillStyle = accent; x.fill(); x.restore();
  x.save(); x.beginPath(); x.arc(cx, cy, cr, 0, Math.PI); x.closePath(); x.fillStyle = '#f4f1ea'; x.fill(); x.restore();
  x.lineWidth = 8; x.strokeStyle = '#08070c'; x.beginPath(); x.arc(cx, cy, cr, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.moveTo(cx - cr, cy); x.lineTo(cx + cr, cy); x.stroke();
  x.textAlign = 'left'; x.textBaseline = 'middle';
  const text = (title || 'CAPSULE TOYS').toUpperCase();
  fitFont(x, text, 900, FONT, W - 340, 120);
  x.fillStyle = '#fff8ec'; x.fillText(text, 300, H / 2 - 40);
  x.font = `700 54px ${FONT}`; x.fillStyle = led; x.fillText('CAPSULE TOYS', 304, H / 2 + 70);
}

/**
 * Install the embed styling on a machine. Returns { apply(style), setTitle(t), dispose() }.
 * @param {object} o
 * @param {ReturnType<import('../machine/machine.js').createMachine>} o.machine
 * @param {THREE.Object3D} o.rig        group holding machine + capsules (scaled for `size`)
 * @param {object} o.stage
 * @param {object} o.capsules           capsule view (recolor)
 */
export function installStyler({ machine, rig, stage, capsules, tonal = false }) {   // look v3 polish: + tonal (paletteColorsFor)
  const M = machine.materials;
  const G = machine.glassMaterials;
  const disposables = [];

  // accent material for the lid / cap (the machine shares `chrome` with lots of trim, so the lid gets its own)
  const accentMetal = new THREE.MeshPhysicalMaterial({ name: 'embedAccent', color: '#ffffff', metalness: 0.55, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05 });
  disposables.push(accentMetal);
  machine.parts.lid.traverse((o) => { if (o.isMesh && (o.material === M.chrome)) o.material = accentMetal; });

  // title plate on the door flap's embossed panel (follows the flap)
  const plateCanvas = document.createElement('canvas'); plateCanvas.width = 512; plateCanvas.height = 192;
  const plateTex = new THREE.CanvasTexture(plateCanvas); plateTex.colorSpace = THREE.SRGBColorSpace; plateTex.anisotropy = 8;
  const plateMat = new THREE.MeshPhysicalMaterial({ name: 'embedTitlePlate', map: plateTex, roughness: 0.28, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const plateGeo = new THREE.PlaneGeometry(0.074, 0.0262);
  plateGeo.translate(0, -0.0235, 0.0031);
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.name = 'titlePlate'; plate.receiveShadow = true; plate.raycast = () => {};
  const badge = machine.parts.badge;                 // classic body: the title lives on the name badge instead
  if (!badge) machine.parts.doorPivot.add(plate);
  disposables.push(plateTex, plateMat, plateGeo);
  let badgeCanvas = null, badgeTex = null;
  if (badge) {
    const bs = machine.badgeSize || { w: 0.14, h: 0.022 };
    badgeCanvas = document.createElement('canvas'); badgeCanvas.width = 1024; badgeCanvas.height = Math.max(64, Math.round(1024 * bs.h / bs.w));
    badgeTex = new THREE.CanvasTexture(badgeCanvas); badgeTex.colorSpace = THREE.SRGBColorSpace; badgeTex.anisotropy = 8;
    const badgeMat = new THREE.MeshPhysicalMaterial({ name: 'embedBadge', map: badgeTex, roughness: 0.3, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.05,
      metalnessMap: null, specularIntensity: 0.7 });
    badge.material = badgeMat; badge.raycast = () => {};
    disposables.push(badgeTex, badgeMat);
  }

  // side sticker: English title sticker
  const stCanvas = document.createElement('canvas'); stCanvas.width = 1024; stCanvas.height = 576;
  const stTex = new THREE.CanvasTexture(stCanvas); stTex.colorSpace = THREE.SRGBColorSpace; stTex.anisotropy = 8;
  M.sticker.map = stTex; M.sticker.needsUpdate = true;
  disposables.push(stTex);

  // remember glass defaults
  const glassDefaults = {
    tintNear: snapshotTint(G.tintNear), tintFar: snapshotTint(G.tintFar),
    reflRough: G.reflNear.roughness,
  };

  let style = null;
  let pedestal = null;
  const pedH = () => stage.studio?.pedestalHeight ?? PEDESTAL.height;   // arcade: replaces the stand → same machine height

  // night arcade: calm, photographic reflections
  // photoreal WP3: the env multipliers (paint 0.6, globe × 0.55) and the clear coat × 0.55 are gone from here:
  // the arcade look lives in render/photoProfile.js (card env assigned explicitly, values keyed by material name,
  // re-applied by the embed after every apply())
  const calm = stage.envSource === 'arcade';
  let title = '';
  let paletteKey = null;

  function redrawTexts() {
    drawPlate(plateCanvas, title, style.accent);
    plateTex.needsUpdate = true;
    drawSticker(stCanvas, title, style.accent, style.led);
    stTex.needsUpdate = true;
    if (badgeCanvas) { drawBadge(badgeCanvas, title, TRIMS[style.trim].color); badgeTex.needsUpdate = true; }
  }

  function apply(next) {
    const prev = style;
    style = next;
    M.paint.color.set(style.body);
    M.paintPlain.color.set(style.body);
    if (machine.bodyStyle === 'classic') { M.paintPlain.roughness = 0.5; M.paintPlain.specularIntensity = 0.3; M.paintPlain.clearcoatRoughness = calm ? 0.07 : 0.035; }

    // trim metal (handle wings keep accent below)
    const T = TRIMS[style.trim];
    for (const m of [M.chrome, M.chromeCoin]) {
      m.color.set(T.color); m.metalness = T.metalness; m.roughness = T.roughness;   // photoreal WP3: no calm roughness floor (was max(0.22, r × 1.9)); arcade chrome: photoProfile
      m.clearcoat = T.clearcoat; m.iridescence = T.iridescence || 0;
    }
    M.chromeSatin.color.set(T.satinColor); M.chromeSatin.metalness = T.metalness; M.chromeSatin.roughness = T.satinRough;

    // accent parts: lid/cap, door flap, crank handle
    accentMetal.color.set(style.accent);
    M.chromeDoor.color.set(style.accent); M.chromeDoor.metalness = 0.6; M.chromeDoor.roughness = 0.28;
    M.chromeHandle.color.set(style.accent); M.chromeHandle.metalness = 0.7; M.chromeHandle.roughness = 0.16;   // photoreal WP3: calm 0.3 dropped (arcade: 0.07 in photoProfile)

    stage.studio?.setLed(style.led);
    applyGlass(style.globe, style.accent);
    // size → scale; classic size 3 → pedestal model standing on the floor (no podium)
    const pedOn = style.size === PEDESTAL.size && machine.bodyStyle === 'classic' && !!stage.studio;
    if (pedOn && !pedestal) {
      pedestal = buildPedestal(machine.materials, { lathe: 96 }, pedH() / PEDESTAL.scale);
      rig.add(pedestal.group);
      pedestal.group.traverse((o) => { o.raycast = () => {}; });
    }
    if (pedestal) pedestal.group.visible = pedOn;
    // photoreal fix round 1: podium visibility first — the arcade set moves its floor with it (short plinth vs the
    // size-3 column), and the column stands on that floor
    stage.studio?.setPodiumVisible?.(!pedOn);
    rig.scale.setScalar(pedOn ? PEDESTAL.scale : SIZES[style.size]);
    rig.position.y = pedOn ? (stage.studio.floorY ?? 0) + pedH() : 0;
    stage.studio?.setMachineScale?.(rig.scale.y);   // photoreal fix round 1: foot contact shadow

    const key = JSON.stringify(style.palette);
    if (key !== paletteKey) { paletteKey = key; capsules.recolor(paletteColorsFor(style.palette, { tonal })); }
    if (!prev || prev.accent !== style.accent || prev.led !== style.led || prev.trim !== style.trim) redrawTexts();
  }

  function applyGlass(finish, accent) {
    const restore = (mat, snap) => { for (const k of Object.keys(snap)) { const u = mat.uniforms[k]; if (u.value?.isColor) u.value.copy(snap[k]); else u.value = snap[k]; } };
    restore(G.tintNear, glassDefaults.tintNear); restore(G.tintFar, glassDefaults.tintFar);
    G.reflNear.roughness = G.reflFar.roughness = glassDefaults.reflRough;
    if (finish === 1) {            // tinted with the accent colour
      const c = new THREE.Color(accent);
      for (const [m, a0, a1] of [[G.tintNear, 0.09, 0.5], [G.tintFar, 0.06, 0.34]]) {
        m.uniforms.uTint.value.copy(c); m.uniforms.uEdgeTint.value.copy(c).multiplyScalar(0.35);
        m.uniforms.uMinAlpha.value = a0; m.uniforms.uMaxAlpha.value = a1;
      }
    } else if (finish === 2) {     // frosted
      for (const [m, a0, a1] of [[G.tintNear, 0.2, 0.6], [G.tintFar, 0.08, 0.35]]) {
        m.uniforms.uTint.value.set('#eef2f8'); m.uniforms.uEdgeTint.value.set('#a9b3c4');
        m.uniforms.uMinAlpha.value = a0; m.uniforms.uMaxAlpha.value = a1;
      }
      G.reflNear.roughness = G.reflFar.roughness = 0.42;
    }
  }

  return {
    get style() { return style || DEFAULT_STYLE; },
    apply,
    setTitle(t) { title = String(t ?? '').slice(0, 24); redrawTexts(); },
    dispose() { for (const d of disposables) d.dispose(); plate.removeFromParent(); if (pedestal) { pedestal.geos.forEach((g) => g.dispose()); pedestal.group.removeFromParent(); } },
  };
}

function snapshotTint(mat) {
  const out = {};
  for (const k of ['uTint', 'uEdgeTint', 'uMinAlpha', 'uMaxAlpha']) { const v = mat.uniforms[k].value; out[k] = v?.isColor ? v.clone() : v; }
  return out;
}
