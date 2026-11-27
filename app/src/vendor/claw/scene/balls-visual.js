// Prize-ball visuals: glossy plastic balls, two-tone gacha capsules with a toy inside,
// glitter / pearlescent balls and striped beach-ball style balls.
// Geometries and materials are shared (per variant + colour); every ball is a Group of
// unit-radius meshes scaled to `radius`, centred on the ball centre.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTexture, mulberry32 } from '../textures.js';
// look v3: soft finishes (?finish=satin|pastel|jelly) — shared with the gacha capsules
import { SoftFinishMaterial, SOFT_FINISH, finishColor, softParams, isSoftFinish } from '../../photo/finish.js';

const PALETTE = [
  '#ff3d7f', // hot pink
  '#ff6b4a', // coral
  '#ff9f1c', // tangerine
  '#ffd23f', // lemon
  '#8bd346', // lime
  '#2ec4b6', // mint
  '#3ea8ff', // sky
  '#3d5afe', // cobalt
  '#8e5cff', // violet
  '#f5f4f8', // pearl white
];
const PASTEL = ['#ffb3d1', '#ffd9a8', '#fff2a6', '#c4f2c0', '#b6ecff', '#d7c4ff', '#f8f8ff'];

const STRIPE_SETS = [
  ['#ff3b4f', '#ffffff', '#2f7bff', '#ffd23f', '#3ccf6a', '#ffffff'],
  ['#ff6ec7', '#ffffff', '#8e5cff', '#ffffff', '#2ec4b6', '#ffffff'],
  ['#ff9f1c', '#3ea8ff', '#ffffff', '#ff3d7f', '#ffd23f', '#ffffff'],
];

let G = null; // shared geometries
const VISUAL_INSET = 0.0012; // photoreal r3: metres the drawn ball is smaller than its collider (createBallVisual)
const MATS = new Map();
const TEX = {};

function geos() {
  if (G) return G;
  const sphere = new THREE.SphereGeometry(1, 36, 24);
  // capsule halves (y > 0 top, y < 0 bottom)
  const top = new THREE.SphereGeometry(1, 36, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  const bottom = new THREE.SphereGeometry(0.985, 36, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  // rim of the bottom half (overlap band of the lid)
  const seam = new THREE.TorusGeometry(0.992, 0.03, 6, 40);
  seam.rotateX(Math.PI / 2);
  // inner floor disc of the capsule (the toy stands on it)
  const disc = new THREE.CircleGeometry(0.97, 36);
  disc.rotateX(-Math.PI / 2);
  // toys
  const bearParts = [];
  const head = new THREE.SphereGeometry(0.34, 20, 14);
  bearParts.push(head);
  for (const s of [-1, 1]) {
    const ear = new THREE.SphereGeometry(0.13, 12, 8);
    ear.translate(s * 0.25, 0.25, 0);
    bearParts.push(ear);
  }
  const snout = new THREE.SphereGeometry(0.12, 12, 8);
  snout.scale(1, 0.8, 0.7);
  snout.translate(0, -0.08, 0.28);
  bearParts.push(snout);
  const bear = mergeGeometries(bearParts.map((g) => g.toNonIndexed()));
  bear.translate(0, 0.38, 0);
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 0.42 : 0.19;
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const star = new THREE.ExtrudeGeometry(starShape, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
  star.center();
  star.translate(0, 0.42, 0);
  const duckParts = [];
  const dBody = new THREE.SphereGeometry(0.3, 18, 12);
  dBody.scale(1.15, 0.85, 1);
  duckParts.push(dBody);
  const dHead = new THREE.SphereGeometry(0.19, 16, 12);
  dHead.translate(0.18, 0.3, 0);
  duckParts.push(dHead);
  const beak = new THREE.ConeGeometry(0.07, 0.16, 10);
  beak.rotateZ(-Math.PI / 2);
  beak.translate(0.42, 0.28, 0);
  duckParts.push(beak);
  const duck = mergeGeometries(duckParts.map((g) => g.toNonIndexed()));
  duck.translate(0, 0.3, 0);
  G = { sphere, top, bottom, seam, disc, toys: [bear, star, duck] };
  return G;
}

function glitterNormalTexture() {
  if (TEX.glitter) return TEX.glitter;
  const rnd = mulberry32(1234);
  const t = canvasTexture(
    256,
    256,
    (g, w, h) => {
      const img = g.createImageData(w, h);
      const cell = 3;
      for (let cy = 0; cy < h; cy += cell) {
        for (let cx = 0; cx < w; cx += cell) {
          // random flake normal, biased toward the surface normal
          const nx = (rnd() - 0.5) * 1.4;
          const ny = (rnd() - 0.5) * 1.4;
          const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
          for (let y = cy; y < Math.min(h, cy + cell); y++)
            for (let x = cx; x < Math.min(w, cx + cell); x++) {
              const i = (y * w + x) * 4;
              img.data[i] = (nx * 0.5 + 0.5) * 255;
              img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
              img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
              img.data[i + 3] = 255;
            }
        }
      }
      g.putImageData(img, 0, 0);
    },
    { srgb: false },
  );
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  TEX.glitter = t;
  return t;
}

function stripeTexture(set) {
  const key = `stripe${set}`;
  if (TEX[key]) return TEX[key];
  const cols = STRIPE_SETS[set];
  const t = canvasTexture(512, 256, (g, w, h) => {
    const n = cols.length;
    for (let i = 0; i < n; i++) {
      g.fillStyle = cols[i];
      g.fillRect((i / n) * w, 0, w / n + 1, h);
    }
    // thin seam lines between gores
    g.fillStyle = 'rgba(0,0,0,0.12)';
    for (let i = 0; i < n; i++) g.fillRect((i / n) * w - 1, 0, 2, h);
    // white polar caps
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h * 0.09);
    g.fillRect(0, h * 0.91, w, h * 0.09);
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.fillRect(0, h * 0.09, w, 2);
    g.fillRect(0, h * 0.91 - 2, w, 2);
  });
  t.anisotropy = 8;
  TEX[key] = t;
  return t;
}

const CAPSULE_GEOS = new Map();
/** Bottom half + inner floor + white seam ring merged into one vertex-coloured geometry. */
function capsuleBaseGeometry(base) {
  let geo = CAPSULE_GEOS.get(base);
  if (geo) return geo;
  const g = geos();
  const paint = (src, hex) => {
    const out = src.index ? src.toNonIndexed() : src.clone();
    const c = new THREE.Color(hex);
    const arr = new Float32Array(out.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) {
      arr[i] = c.r;
      arr[i + 1] = c.g;
      arr[i + 2] = c.b;
    }
    out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return out;
  };
  const parts = [paint(g.bottom, base), paint(g.disc, base), paint(g.seam, '#f5f4f8')];
  geo = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  CAPSULE_GEOS.set(base, geo);
  return geo;
}

function capsuleBaseMaterial() {
  return mat('capsuleBase', () =>
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.3,
      clearcoat: 0.6,
      clearcoatRoughness: 0.12,
      envMapIntensity: 0.75,
    }),
  );
}

function mat(key, make) {
  let m = MATS.get(key);
  if (!m) {
    m = make();
    tameDirectSpecular(m, key.startsWith('glitter') ? 0.7 : 0.4);
    MATS.set(key, m);
  }
  return m;
}

/**
 * Scale the punctual-light specular (the overhead key, the interior fills) by k; env reflections
 * stay. One soft softbox highlight per ball instead of a constellation of hot pinpoints, which
 * also kept the bloom pass from veiling the whole pile.
 */
function tameDirectSpecular(m, k) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (shader, r) => {
    prev?.call(m, shader, r);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>\n\treflectedLight.directSpecular *= ${k.toFixed(2)};\n#ifdef USE_CLEARCOAT\n\tclearcoatSpecularDirect *= ${k.toFixed(2)};\n#endif`,
    );
  };
  const prevKey = m.customProgramCacheKey?.bind(m);
  m.customProgramCacheKey = () => `${prevKey ? prevKey() : ''}|ballspec-${k.toFixed(2)}`;
}

function glossy(color) {
  return mat(`glossy:${color}`, () =>
    new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.3,
      metalness: 0,
      clearcoat: 0.6,
      clearcoatRoughness: 0.12,
      envMapIntensity: 0.75,
    }),
  );
}

/** Mirror-polished metallic ball (chrome / gold / anodised colours), like disco prize balls. */
function metal(color) {
  return mat(`metal:${color}`, () => {
    const c = new THREE.Color(color);
    // keep metals bright: a metal's colour is its reflectance
    const hsl = {}; c.getHSL(hsl);
    c.setHSL(hsl.h, Math.min(1, hsl.s * 0.85), Math.max(0.45, hsl.l));
    return new THREE.MeshPhysicalMaterial({
      color: c,
      roughness: 0.14,
      metalness: 1,
      clearcoat: 0.4,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.15,
    });
  });
}

function capsuleShell(color) {
  // tinted clear plastic: premultiplied-style blending keeps full-strength reflections
  const opacity = 0.42;
  return mat(`shell:${color}`, () => {
    const c = new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.25).multiplyScalar(opacity);
    return new THREE.MeshPhysicalMaterial({
      color: c,
      roughness: 0.06,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.3,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  });
}

function capsuleShellInner(color) {
  const opacity = 0.22;
  return mat(`shellIn:${color}`, () => {
    const c = new THREE.Color(color).multiplyScalar(opacity);
    return new THREE.MeshPhysicalMaterial({
      color: c,
      roughness: 0.1,
      envMapIntensity: 0.6,
      transparent: true,
      opacity,
      side: THREE.BackSide,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  });
}

function toyMat(color) {
  return mat(`toy:${color}`, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.55, sheen: 0.5, sheenColor: new THREE.Color(1, 1, 1) }));
}

function glitter(color) {
  return mat(`glitter:${color}`, () =>
    new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.65,
      roughness: 0.3,
      normalMap: glitterNormalTexture(),
      normalScale: new THREE.Vector2(0.9, 0.9),
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      iridescence: 0.55,
      iridescenceIOR: 1.6,
      iridescenceThicknessMinimum: 250,
      iridescenceThicknessMaximum: 650,
    }),
  );
}

function pearl(color) {
  return mat(`pearl:${color}`, () =>
    new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.15,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      iridescence: 1,
      iridescenceIOR: 1.35,
      iridescenceThicknessMinimum: 180,
      iridescenceThicknessMaximum: 520,
      sheen: 1,
      sheenColor: new THREE.Color(1, 0.9, 1),
      sheenRoughness: 0.35,
    }),
  );
}

function striped(set) {
  return mat(`stripe:${set}`, () =>
    new THREE.MeshPhysicalMaterial({
      map: stripeTexture(set),
      roughness: 0.28,
      clearcoat: 0.6,
      clearcoatRoughness: 0.12,
      envMapIntensity: 0.75,
    }),
  );
}

function add(group, geo, material, cast = true) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = cast;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];

/**
 * @param {number} index ball index (used only for variety)
 * @param {number} radius ball radius in metres
 * @param {() => number} rng returns [0,1)
 * @returns {THREE.Object3D}
 */
export function createBallVisual(index, radius, rng = Math.random, { palette = null, finish = 'current' } = {}) {   // look v3: + finish
  const g = geos();
  const ball = new THREE.Group();
  ball.name = `ball-${index}`;
  // photoreal r3: drawn 1.2 mm smaller than the collider. Rapier lets resting contacts sink ~1 mm into each other
  // (its allowed linear error) and the capsule seam ring sticks out 2 %: in close-ups touching balls read as
  // intersecting. Touching balls now meet at a point, like real ones (the claw / physics are unchanged).
  ball.scale.setScalar(Math.max(radius * 0.9, radius - VISUAL_INSET));
  if (isSoftFinish(finish)) return softBall(ball, finish, rng, palette);   // look v3
  const r = rng();
  if (palette && palette.length) {
    // host palette: the same finishes, every colour from the palette
    const c = () => '#' + new THREE.Color(pick(palette, rng)).getHexString();
    if (r < 0.34) { add(ball, g.sphere, glossy(c())); ball.userData.variant = 'glossy'; }
    else if (r < 0.6) { add(ball, g.sphere, metal(rng() < 0.2 ? '#d8dbe2' : c())); ball.userData.variant = 'metal'; }
    else if (r < 0.72) {
      const base = c();
      let tint = c();
      if (tint === base) tint = '#f5f4f8';
      add(ball, capsuleBaseGeometry(base), capsuleBaseMaterial());
      const toy = add(ball, pick(g.toys, rng), toyMat(c()));
      toy.scale.setScalar(0.85 + rng() * 0.2);
      toy.rotation.y = rng() * Math.PI * 2;
      const inner = add(ball, g.top, capsuleShellInner(tint), false);
      const shell = add(ball, g.top, capsuleShell(tint), false);
      inner.renderOrder = 1;
      shell.renderOrder = 2;
      ball.userData.variant = 'capsule';
    } else if (r < 0.88) { add(ball, g.sphere, glitter(c())); ball.userData.variant = 'glitter'; }
    else { add(ball, g.sphere, pearl(c())); ball.userData.variant = 'pearl'; }
    ball.rotation.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
    return ball;
  }
  if (r < 0.34) {
    // glossy solid plastic
    add(ball, g.sphere, glossy(pick(PALETTE, rng)));
    ball.userData.variant = 'glossy';
  } else if (r < 0.6) {
    // two-tone gacha capsule with a toy inside
    const base = pick(PALETTE.slice(0, 9), rng);
    let tint = pick(PALETTE, rng);
    if (tint === base) tint = '#f5f4f8';
    add(ball, capsuleBaseGeometry(base), capsuleBaseMaterial());
    const toy = add(ball, pick(g.toys, rng), toyMat(pick(PASTEL.concat(['#ffd23f', '#ff6b4a']), rng)));
    toy.scale.setScalar(0.85 + rng() * 0.2);
    toy.rotation.y = rng() * Math.PI * 2;
    const inner = add(ball, g.top, capsuleShellInner(tint), false);
    const shell = add(ball, g.top, capsuleShell(tint), false);
    inner.renderOrder = 1;
    shell.renderOrder = 2;
    ball.userData.variant = 'capsule';
  } else if (r < 0.8) {
    if (rng() < 0.55) {
      add(ball, g.sphere, glitter(pick(['#ff3d7f', '#ffd23f', '#3ea8ff', '#8e5cff', '#2ec4b6', '#c0c4d0', '#ff9f1c'], rng)));
      ball.userData.variant = 'glitter';
    } else {
      add(ball, g.sphere, pearl(pick(PASTEL, rng)));
      ball.userData.variant = 'pearl';
    }
  } else {
    add(ball, g.sphere, striped(Math.floor(rng() * STRIPE_SETS.length) % STRIPE_SETS.length));
    ball.userData.variant = 'striped';
  }
  // random initial orientation so stripes / capsules don't all line up
  ball.rotation.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
  return ball;
}

// ── look v3: soft finishes (?finish=satin|pastel|jelly, photo/finish.js) ─────────────────────────────────────────────
// Owner: "balls with a softer glow instead of everything reflecting in them". No metal / glitter / pearl / clear-coat
// mirror balls: soft solids in the palette colours, the toy capsules with a frosted (satin / pastel) or jelly tinted
// half instead of a glassy one, and (without a host palette) soft striped balls. SoftFinishMaterial keeps its patch
// through the photo look's per-ball clone(); no clear coat + a sheen → photoLook keeps the finish's roughness.
const SOFT_WHITE = new THREE.Color(1, 1, 1);
const softHex = (color, finish) => '#' + finishColor(color, finish).getHexString();

function softSolid(finish, color) {
  return mat(`soft:${finish}:${color}`, () => new SoftFinishMaterial(softParams(finish, finishColor(color, finish)), finish));
}
function softCapsuleBase(finish) {
  return mat(`softBase:${finish}`, () => new SoftFinishMaterial({ ...softParams(finish, SOFT_WHITE.clone()), vertexColors: true }, finish));
}
/** The capsule's clear half as frosted (satin / pastel) or jelly tinted plastic: premultiplied like capsuleShell(). */
function softShell(finish, color, inner = false) {
  const S = SOFT_FINISH[finish].shell;
  const opacity = inner ? Math.min(0.85, S.opacity * 0.6) : S.opacity;
  return mat(`softShell${inner ? 'In' : ''}:${finish}:${color}`, () => new SoftFinishMaterial({
    color: finishColor(color, finish).lerp(SOFT_WHITE, S.whiten).multiplyScalar(opacity),
    roughness: S.roughness, metalness: 0, specularIntensity: S.spec, envMapIntensity: inner ? 0.6 : 1,
    transparent: true, opacity, depthWrite: false, side: inner ? THREE.BackSide : THREE.FrontSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }, finish));
}
/**
 * look v3 polish: the black-cherry tone of a colour for the soft accents (same hue, HSL lightness ≤ .22, saturation ≤ .85;
 * deepening every palette colour turned the pale pinks into pure reds); greys / white (no hue) → a warm charcoal, the
 * soft twin of the black-mirror ball.
 */
function softDeep(color) {
  const c = new THREE.Color(color), hsl = c.getHSL({}, THREE.SRGBColorSpace);
  if (hsl.s < 0.12) return '#2b2630';
  c.setHSL(hsl.h, Math.min(0.85, hsl.s), Math.min(0.22, hsl.l), THREE.SRGBColorSpace);
  return '#' + c.getHexString(THREE.SRGBColorSpace);
}
const hslL = (c) => new THREE.Color(c).getHSL({}, THREE.SRGBColorSpace).l;
/** look v3 polish: the soft glitter — a candy ball with fine sugar crystals (the flake normal, tamed). */
function softSugar(finish, color) {
  return mat(`softSugar:${finish}:${color}`, () => new SoftFinishMaterial({
    ...softParams(finish, finishColor(color, finish)), roughness: SUGAR.roughness, normalMap: glitterNormalTexture(), normalScale: new THREE.Vector2(SUGAR.normal, SUGAR.normal),
  }, finish));
}
const SUGAR = { normal: 0.22, roughness: 0.2 };   // fine crystals that catch the LED panel (.35 / .3 read as rough fuzz)
function softStriped(finish, set) {
  return mat(`softStripe:${finish}:${set}`, () => new SoftFinishMaterial({ ...softParams(finish, SOFT_WHITE.clone()), map: stripeTexture(set) }, finish));
}

/** A soft-finish ball (same Group / scale / naming as createBallVisual). */
function softBall(ball, finish, rng, palette) {
  const g = geos();
  const pal = palette && palette.length ? palette.map((c) => '#' + new THREE.Color(c).getHexString()) : null;
  const pickC = () => (pal ? pick(pal, rng) : pick(PALETTE, rng));
  const byL = pal ? pal.slice().sort((a, b) => hslL(a) - hslL(b)) : null;   // look v3 polish: deepest first
  const r = rng();
  // look v3 polish (judges: "the soft piles lost their darks: the black-mirror and glitter balls are the depth of the
  // owner's refs"): with a palette, the soft pile keeps the shipped mix — the old metal share (26 %) is a soft ball in
  // the deepest palette step, nearly half of them in its black-cherry tone (all black cherry read as a wine pile), the
  // old glitter share (16 %) the deepest step with sugar crystals
  if (pal && r >= 0.34 && r < 0.6) {
    add(ball, g.sphere, softSolid(finish, rng() < 0.45 ? softDeep(byL[0]) : byL[0]));
    ball.userData.variant = 'soft';
  } else if (pal && r >= 0.72 && r < 0.88) {
    add(ball, g.sphere, softSugar(finish, byL[0]));
    ball.userData.variant = 'sugar';
  } else if (pal ? r < 0.6 || r >= 0.88 : r < 0.6) {
    add(ball, g.sphere, softSolid(finish, pickC()));
    ball.userData.variant = 'soft';
  } else if (r < (pal ? 0.72 : 0.8)) {
    const base = pal ? pickC() : pick(PALETTE.slice(0, 9), rng);
    let tint = pickC();
    if (tint === base) tint = '#f5f4f8';
    add(ball, capsuleBaseGeometry(softHex(base, finish)), softCapsuleBase(finish));
    const toy = add(ball, pick(g.toys, rng), toyMat(pal ? pickC() : pick(PASTEL.concat(['#ffd23f', '#ff6b4a']), rng)));
    toy.scale.setScalar(0.85 + rng() * 0.2);
    toy.rotation.y = rng() * Math.PI * 2;
    const inner = add(ball, g.top, softShell(finish, tint, true), false);
    const shell = add(ball, g.top, softShell(finish, tint), false);
    inner.renderOrder = 1;
    shell.renderOrder = 2;
    ball.userData.variant = 'capsule';
  } else {
    add(ball, g.sphere, softStriped(finish, Math.floor(rng() * STRIPE_SETS.length) % STRIPE_SETS.length));
    ball.userData.variant = 'striped';
  }
  ball.userData.finish = finish;
  ball.rotation.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2);
  return ball;
}
