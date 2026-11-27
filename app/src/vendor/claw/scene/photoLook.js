// photoreal WP2: the claw's lookdev on top of the shared photo pipeline (src/vendor/photo, PLAN.md §3 WP2).
// New file. Plain ES module: three + the photo pipeline (itself three + three/addons only).
//
//   const look = await createClawPhotoLook({ renderer, scene, root, cabinet, hall, quality, texBase });
//   per frame (before rendering): look.update(dt)
//   look.adoptBalls()          after (re)building the ball visuals
//   look.cloneMaterial(m)      instead of material.clone() for a ball tint (keeps the patches, see below)
//   look.requestProbe()        re-capture the interior probe soon (throttled to once every 2 s)
//   look.setScale(k)           machine size variant changed (re-captures the env, moves the neon line lights)
//   look.restyle()             after cabinet.setStyle (re-applies the scalar material recipe)
//   look.dispose()
//
// What it does (PLAN WP2 steps 1-5):
//  - card reflection env (machine hidden) assigned EXPLICITLY to every cabinet material (three r187 ignores
//    envMapIntensity for materials that fall back to scene.environment) and to the floor; an interior probe
//    (inside the glass box) for the claw rig, the balls and the smoked back mirror;
//  - per-class material recipe (materials spike §3, verified in lead r3 and /dev/lab/photo): punctual-specular
//    scaling (no pinpoint constellations), imperfection maps (roughness breakup), mirror chrome, glass with
//    fingerprints and a faint smear, balls with 1-2 broad highlights;
//  - marquee bulbs become glass bulbs with a hot core; the neon tubes get a saturated rim / hot core;
//  - neon as light: on the high tier, floor-only GGX line lights for the 4 corner posts (the m2 floor
//    streaks); medium / low keep the cabinet's two cheap 'neon-spill' point lights.
// photoreal fix round 1 (judges' tells, claw):
//  - contact occlusion in the ball pile: analytic sphere AO (photo/contactAO.js) on every ball, the prize
//    floor and the back panel (screen-space GTAO left halos, PLAN §1 #4);
//  - the box interior was a black void: one soft overhead RectAreaLight (the roof LED tape as a light: long
//    soft highlights on the balls, a light pool on the prize floor, a top-to-bottom gradient on the back
//    panel). It is masked to the interior materials (the hall floor / lower cabinet never see it: no shadows
//    would stop it there). High + medium tiers;
//  - the smoked back mirror read as a hole: a dark printed back panel that catches the overhead light;
//  - the cabinet floated on the glossy floor: a soft contact-shadow decal under the cabinet foot (multiplies
//    the floor base before the additive floor reflection, so the reflection stays anchored);
//  - marquee bulbs: ±20 % per-bulb brightness jitter and a faint warm filament in the dark bulbs (they read
//    as dead grey spheres).
// photoreal fix round 2 (judges' tells, claw; evidence shots/photoreal/impl/fix2-claw/):
//  - the overhead light is now an LED BAR (RectAreaLight 10 cm deep, near the front) plus a visible emissive LED
//    light box at the same spot (seen from below, and in the probe → long highlights on balls / claw chrome);
//    the box interior takes the hall key at 65 % and no point lights (the hall key from the front was the flat
//    "studio" fill; the neon-spill points lit the pile from below), so the pile falls off top → bottom;
//  - LED dot strips down the two front inner corners and along the gantry's front cross member (ref m2);
//  - a view-dependent reflection layer on the front / side glass (reflected hall neon strips, Fresnel, smudges);
//  - printed back-lit acrylic over the roof fascia band; a dark printed back panel; neon strip variation;
//  - stronger sphere contact AO; glitter = Voronoi flake normal map (no per-pixel RGB static); per-ball
//    roughness jitter 0.1-0.35 and 10 % less saturation on the solid colours; bulb halos on.
// The ball materials are module-level shared caches in balls-visual.js (shared by every claw embed on the
// page, each with its own WebGL context): the photo look never patches them, it gives each ball its OWN
// clones (which also carries the ±10 % per-ball value / saturation variation).
import * as THREE from 'three';
import {
  PHOTO_QUALITY, CARD_PRESETS, captureCardEnv, captureInteriorProbe, assignEnv, disposeEnv,
  loadImperfectionMaps, layerPatch, emissiveFalloff, createFloorLineLights,
  createSphereAO, chainPatch, initAreaLights,
  softenBackdrop, // photoreal fix round 2
} from '../../photo/index.js';
import { CABINET, PLAY } from '../config.js';
// photoreal fix round 2: detail builders (ceiling LED box, LED dots, glass reflection layer, fascia print, flakes)
import {
  flakeNormalTexture, backPanelTexture, createRoofLedPanel, createLedDots, createGlassSheen, createFasciaPanel, neonVariation,
} from './photoDetail.js';

const matsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []);
const RIG = /^claw-(rig|trolley|bridge|cable)$/;
const under = (o, re) => { for (let p = o; p; p = p.parent) if (re.test(p.name || '')) return true; return false; };
const inRig = (o) => under(o, RIG);
const BALL = /^ball-\d+$/;
const isBall = (o) => under(o, BALL);
const isBackPrint = (o) => o.name === 'backdrop-print';
/** photoreal r3: hidden during the interior probe capture (photo/env.js INTERIOR_HIDE + the balls). */
const PROBE_HIDE = /^(claw-(rig|trolley|bridge|cable)|glass-.*|ball-\d+)$/;
/** Interior-probe consumers: the rig, the balls, the smoked back mirror and the back glass pane (they live
 *  inside the glass box). The back pane with the card env mirrored the front scrim as a hard grey plate over
 *  the dark box (the "back-right rectangle", PLAN WP2.3 — it was the glass, not the mirror: hiding the back pane
 *  took that region from 69 to 0 luma). */
const wantsProbe = (o) => inRig(o) || isBall(o) || isBackPrint(o) || o.name === 'glass-back';
/** Claw card preset: the front scrim feathered (photo env `soft`), so the front glass shows a light falloff,
 *  not a grey plate with hard edges, in close-ups. */
const CLAW_CARDS = {
  ...CARD_PRESETS.claw,
  cards: CARD_PRESETS.claw.cards.map((c) => (c.name === 'front-scrim' ? { ...c, soft: 0.6 } : c)),
};

/** Material classes (names from cabinet.js / claw.js, then the materials spike's rules for the rest). */
function classify(root) {
  const C = { lacquer: new Set(), chrome: new Set(), satin: new Set(), glass: new Set(), plastic: new Set(), badge: new Set() };
  root.traverse((o) => {
    if (isBall(o)) return; // balls: adoptBalls()
    for (const m of matsOf(o)) {
      if (!m.isMeshStandardMaterial || m.userData.photoBulb) continue;
      const n = m.name || '';
      // the glass panes are boxes with a material per face: the thin edge faces (opacity .55) are glass too
      if ((/^glass-/.test(o.name || '') && m.transparent) || (m.transparent && m.opacity < 0.5)) { C.glass.add(m); continue; }
      if (/^cab-(lacquer|lacquerWhite|accent)$/.test(n)) { C.lacquer.add(m); continue; }
      if (/^cab-(chrome|post)$|^claw-chrome$/.test(n)) { C.chrome.add(m); continue; }
      if (/^cab-(satin|trim|channel)$|^claw-(satin|rail|motor-can|dark-metal)$/.test(n)) { C.satin.add(m); continue; }
      if (m.metalness >= 0.75) { (m.roughness <= 0.16 && m.color.getHSL({}).l > 0.2 ? C.chrome : C.satin).add(m); continue; }
      if ((m.clearcoat ?? 0) > 0.2 && m.metalness < 0.3 && !m.transparent && !m.map) { C.lacquer.add(m); continue; }
      if (m.map && (m.clearcoat ?? 0) > 0.2) { C.badge.add(m); continue; } // printed stickers / desk graphic
      C.plastic.add(m);
    }
  });
  return C;
}

/** The 4 corner neon posts, clustered from the merged 'neon-tubes' geometry (cabinet-group space). */
function neonPosts(neon) {
  const pos = neon.geometry.attributes.position, col = neon.geometry.attributes.color;
  const v = new THREE.Vector3();
  const cells = new Map();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const key = `${Math.round(v.x * 10)}|${Math.round(v.z * 10)}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { x: 0, z: 0, n: 0, y0: 1e9, y1: -1e9, r: 0, g: 0, b: 0 }));
    c.x += v.x; c.z += v.z; c.n++; c.y0 = Math.min(c.y0, v.y); c.y1 = Math.max(c.y1, v.y);
    if (col) { c.r += col.getX(i); c.g += col.getY(i); c.b += col.getZ(i); }
  }
  const best = new Map();
  for (const c of cells.values()) {
    const x = c.x / c.n, z = c.z / c.n;
    if (c.n < 40 || c.y1 - c.y0 < 0.25 || Math.abs(x) < 0.4) continue;
    const k = `${Math.sign(x)}|${Math.sign(z)}`;
    if (!best.has(k) || best.get(k).n < c.n) best.set(k, { ...c, x, z });
  }
  return [...best.values()].map((c) => ({ x: c.x, z: c.z, y0: c.y0, y1: c.y1, color: new THREE.Color(c.r / c.n, c.g / c.n, c.b / c.n) }));
}

/**
 * photoreal r3 (judges: "a dim purple void", "tiny dot speculars", "balls intersect"): the interior is lit by a
 * ceiling LED panel like a real night-arcade claw (ref m2: the brightest thing in the hall). Tunables in one place.
 */
const R3 = {
  // RectAreaLight under the roof: nearly the whole ceiling (a soft panel, not the round-2 10 cm bar)
  roof: { w: (PLAY.maxX - PLAY.minX) * 0.84, d: 0.5, z: -0.02, intensity: 12 },
  keyK: 0.35,        // the hall key through the front glass, inside the box (was 0.65)
  keyKLow: 0.35,     // ... on the low tier (0.65 when it has no ceiling light, see roofOnLow)
  roofOnLow: true,   // the ceiling RectAreaLight on the low tier too
  rectSpecK: 1,      // the LED panel's specular on the balls (see interiorLit; other interior materials: their ds)
  rectSpecMax: 0.8,  // ... clamped under the bloom threshold: grazing Fresnel on glossy ball rims made white orbs
  backRectK: 1,      // ... on the printed back panel
  ledGain: 2.4,      // visible LED strips (MeshBasic, tone-mapped)
  ballDS: 0,         // punctual (hall spot) specular on the balls
  ballLumMax: 0.6,   // ball albedo (linear luminance) cap, see adoptBalls
};

/** Seeded hash → [0, 1) (stable per-ball variation). */
const hash01 = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/**
 * @param {object} o
 * @param {THREE.WebGLRenderer} o.renderer
 * @param {THREE.Scene} o.scene
 * @param {THREE.Object3D} o.root          'machine-root' (scaled by style.size)
 * @param {any} o.cabinet                  createCabinet() result (look 'photo')
 * @param {any} o.hall                     createPhotoHall() result
 * @param {'high'|'medium'|'low'} o.quality
 * @param {string} o.texBase               folder with the shared imperfection maps
 * @param {number} [o.scale=1]
 * @param {number} [o.neonK=2]             line-light gain over the tube gain (lead r3: 2)
 */
/** look v3 polish: share of the theme's body colour (linear) in the back panel colour (0 = the shipped indigo). */
const BACK_TINT = 0.22;

export async function createClawPhotoLook({ renderer, scene, root, cabinet, hall, quality, texBase, scale = 1, neonK = 2, backTint = null }) {   // look v3 polish: + backTint
  const Q = PHOTO_QUALITY[quality] || PHOTO_QUALITY.high;
  const T = await loadImperfectionMaps(texBase);
  let k = scale;
  let disposed = false;

  // ---- photoreal fix round 1: contact AO, interior light mask ---------------------------------------
  // photoreal fix round 2: strength 1.6 → 3 (the judges could not see the crevices; no halos: analytic)
  const AO_K = 3;
  const sphereAO = createSphereAO({ max: 64, strength: AO_K });
  // photoreal fix round 2: the hall key (front-right, through the glass) is scaled for the box interior and point
  // lights are dropped there. The spot is identified by its colour × intensity uniform (updated every frame).
  // 0.65: 0.45 lost 5 levels of hero p90 (116 < the §6 floor 120); 0.65 + the bar at 26 → 41 / 121 (frozen pose)
  // photoreal r3: phKeyK 0.65 → R3.keyK (the ceiling LED panel is now the interior's main light), + phRectK
  const IL = { phKeyCol: { value: new THREE.Vector3() }, phKeyK: { value: quality === 'low' ? (R3.roofOnLow ? R3.keyKLow : 0.65) : R3.keyK }, phPointK: { value: 0 }, phRectMax: { value: R3.rectSpecMax } };
  if (hall.lights?.key) { const hk = hall.lights.key; IL.phKeyCol.value.set(hk.color.r, hk.color.g, hk.color.b).multiplyScalar(hk.intensity); }
  /** Interior-light mask: materials outside the glass box drop the RectArea term (no shadow map would stop
   *  the overhead light at the prize floor, so the lower cabinet and the hall floor would get a light pool). */
  function interiorLit(m, on, rectK = null) {
    if (!m || !m.isMeshStandardMaterial) return;
    // photoreal r3: per-material gain of the LED panel's specular. Balls / back panel / prize floor pass theirs;
    // every other interior material keeps what it had (the rect specular scaled by its recipe's `ds`)
    const rk = (m.userData.photoRectK ??= { value: 1 });
    rk.value = rectK ?? (m.userData.photoOwned ? R3.rectSpecK : m.userData.photoLayer?.phDS?.value ?? 1);
    if (m.userData.photoInterior === on) return;
    m.userData.photoInterior = on;
    chainPatch(m, 'photo-interior-mask', () => (on ? 'in3' : 'out'), (sh) => {
      if (on) {
        // photoreal fix round 2: interior = the cabinet's own light dominates (see IL above)
        Object.assign(sh.uniforms, IL, { phRectK: rk });
        // (#include chunks are expanded after onBeforeCompile: patch an expanded copy of lights_fragment_begin)
        // photoreal r3: the ceiling LED's (RectAreaLight) specular is kept apart from the punctual specular: the
        // recipe's `ds` (0 on balls: no pinpoint dots from the hall spots) and the back panel's spec kill must not
        // kill the one broad, soft highlight a real overhead LED panel gives. It is added back after the lighting
        // × phRectK, occluded by the pile's contact AO (phAoOut, written by photo/contactAO.js when present).
        const lfb = THREE.ShaderChunk.lights_fragment_begin
          .replace('getPointLightInfo( pointLight, geometryPosition, directLight );', 'getPointLightInfo( pointLight, geometryPosition, directLight );\n\t\tdirectLight.color *= phPointK;')
          .replace('getSpotLightInfo( spotLight, geometryPosition, directLight );', `getSpotLightInfo( spotLight, geometryPosition, directLight );
		if ( distance( spotLight.color, phKeyCol ) < 1e-3 * ( 1.0 + length( phKeyCol ) ) ) directLight.color *= phKeyK;`)
          .replace('RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );',
            `{ vec3 phS0 = reflectedLight.directSpecular;
		RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		phRectSpec += reflectedLight.directSpecular - phS0; reflectedLight.directSpecular = phS0; }`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
uniform vec3 phKeyCol; uniform float phKeyK; uniform float phPointK; uniform float phRectK; uniform float phRectMax;
#define PH_AO_OUT
float phAoOut = 1.0;
vec3 phRectSpec = vec3( 0.0 );`)
          .replace('#include <lights_fragment_begin>', lfb)
          .replace('#include <aomap_fragment>', `reflectedLight.directSpecular += min( phRectSpec * phRectK, vec3( phRectMax ) ) * mix( 1.0, phAoOut, 0.85 );
#include <aomap_fragment>`);
        return;
      }
      sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_begin>', '#undef RE_Direct_RectArea\n#include <lights_fragment_begin>');
    });
  }
  const _bb = new THREE.Box3(), _c = new THREE.Vector3();
  /** Is the mesh (root-local bounding-box centre) inside the glass box? */
  function insideBox(mesh) {
    _bb.setFromObject(mesh);
    if (_bb.isEmpty()) return false;
    _bb.getCenter(_c);
    root.worldToLocal(_c);
    return Math.abs(_c.x) <= PLAY.maxX + 0.02 && Math.abs(_c.z) <= PLAY.maxZ + 0.02 && _c.y >= PLAY.floorY - 0.04 && _c.y <= CABINET.glassTopY + 0.02;
  }
  /** Mask every lit material in the scene: interior iff every mesh that uses it is inside the box. */
  function maskInterior() {
    root.updateWorldMatrix(true, true);
    const vote = new Map();
    scene.traverse((o) => {
      if (!o.isMesh) return;
      const inside = isBall(o) || o.name === 'backdrop-print' || o.name === 'floor-board' || (o.name !== 'neon-tubes' && !/^glass-/.test(o.name || '') && under(o, /^machine-root$/) && insideBox(o));
      for (const m of matsOf(o)) vote.set(m, (vote.get(m) ?? true) && inside);
    });
    for (const [m, inside] of vote) interiorLit(m, inside, m === backPanel?.material ? R3.backRectK : m === board?.material ? 1 : null);
  }
  // the overhead interior light: one RectAreaLight facing down.
  // photoreal fix round 2: an LED BAR (10 cm deep, 12 cm in front of the centre) instead of a soft panel the size
  // of the play field — the panel lit the balls' fronts as much as their tops (flat fill); a bar gives a long
  // highlight line and a top → bottom falloff. 6500 K-ish. Intensity 26: a bar this thin stays under the bloom
  // threshold on white ball tops (the broad panel crossed it at 4, impl/fix1-claw/ab/crop-close-*.png; a broad
  // panel at 10 did too, impl/fix2-claw/exp-diag2/play-nospillr10.png).
  let roofLight = null;
  // photoreal r3: the bar became a ceiling panel again, now with the separate rect specular (interiorLit) and the
  // visible LED strips over its whole area (createRoofLedPanel), so it reads as the fixture lighting the pile
  const ROOF = { color: 0xf3f6ff, intensity: R3.roof.intensity, w: R3.roof.w, d: R3.roof.d, z: R3.roof.z };
  // photoreal r3: on every tier (was high + medium). Low is what passive card previews render with, and without it
  // the box was the dim void the judges flagged; the term is only evaluated by the interior materials (≈ +0.1 ms
  // at low: 1.70 → 1.70 ms in the lab, impl/r3/claw/interior/low-*.png)
  if (R3.roofOnLow || quality !== 'low') {
    initAreaLights();
    roofLight = new THREE.RectAreaLight(ROOF.color, ROOF.intensity, ROOF.w * scale, ROOF.d * scale);
    roofLight.name = 'photo-roof-light';
    roofLight.position.set(0, CABINET.glassTopY - 0.012, ROOF.z);
    cabinet.group.add(roofLight);
    roofLight.lookAt(roofLight.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -1, 0)));
  }

  // the dark printed back panel (was a smoked mirror: a black hole behind the pile at night). Diffuse enough to
  // catch the overhead light as a top-to-bottom falloff, a light clearcoat for the probe reflection of the pile.
  const backPanel = root.getObjectByName('backdrop-print');
  let setBackTint = () => {};   // look v4: runtime back tint (look.tone.back), set below
  if (backPanel?.material?.isMeshStandardMaterial) {
    const bm = backPanel.material;
    bm.color.set(0x3a3456);
    bm.metalness = 0.15;
    bm.roughness = 0.55;
    if (bm.isMeshPhysicalMaterial) { bm.clearcoat = 0.5; bm.clearcoatRoughness = 0.12; }
    sphereAO.patch(bm, { indirect: 0.8, direct: 0.5 });
    // photoreal fix round 2: a printed graphic (faint stars / diamonds, 10 % contrast), not a flat purple plane
    bm.map = backPanelTexture(renderer);
    bm.map.repeat.set(1.6, 1.6);
    bm.color.set(0x4a4268);
    // photoreal r3: a smoked, printed mirror (ref m2) instead of a matte lilac board: it takes the ceiling LED as a
    // bright reflected band at the top (its rect specular is kept, R3.backRectK) and stays dark behind the pile, so
    // the balls read against it instead of against flat wallpaper (impl/r3/claw/interior)
    // (metalness < 0.75: it stays in the 'badge' class of applyMaterials, the chrome recipe's scratch map blurred it)
    bm.color.set(0x5c5484);
    // look v3 polish: a tonal theme (dev ?theme=, judges: "only the roof and the balls are pink in the play camera") warms
    // the indigo print a little towards its body colour (bubblegum → plum); not more: pink balls on a cool wall pop
    const backBase = bm.color.clone();   // look v4: the untinted print (runtime re-tint starts from it)
    setBackTint = (tint) => {   // look v4: was inline (mount time only)
      bm.color.copy(backBase);
      if (!tint) return;
      const lum = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722, l0 = lum(bm.color);
      bm.color.lerp(new THREE.Color(tint), BACK_TINT);
      bm.color.multiplyScalar(l0 / Math.max(1e-4, lum(bm.color)));   // same brightness, only the hue moves
    };
    setBackTint(backTint);
    bm.roughness = 0.2;
    bm.metalness = 0.55;
    if (bm.isMeshPhysicalMaterial) { bm.clearcoat = 0.6; bm.clearcoatRoughness = 0.05; }
    bm.needsUpdate = true;
  }

  // ---- photoreal fix round 2: cabinet detail (see photoDetail.js) ---------------------------------------
  const accentMat = (() => { let m = null; cabinet.group.traverse((o) => { if (!m && o.material?.name === 'cab-accent') m = o.material; }); return m; })();
  const ledHousing = new THREE.MeshStandardMaterial({ name: 'photo-led-housing', color: 0x2a2a30, metalness: 0.8, roughness: 0.35 });
  // photoreal r3: the LED fixture covers the panel light's area (strips on a frosted diffuser), was a 5 cm box
  const roofLed = createRoofLedPanel({ width: ROOF.w, depth: ROOF.d, z: ROOF.z, gain: R3.ledGain, housingMat: ledHousing, strips: true });
  cabinet.group.add(roofLed.group);
  const ledTint = () => new THREE.Color(1, 1, 1).lerp(cabinet.group.userData.ledColor || new THREE.Color(1, 1, 1), 0.3);
  const ledDots = createLedDots({ gain: 2, color: ledTint() });
  cabinet.group.add(ledDots.mesh);
  const sheen = createGlassSheen({ fingerprints: T.fingerprints });
  cabinet.group.add(sheen.group);
  const fascia = accentMat ? createFasciaPanel({ renderer, color: accentMat.color }) : null;
  if (fascia) cabinet.group.add(fascia.mesh);
  // the hall's bokeh plate showed its compression blocks / chroma noise at DSF 2: a small disc average
  const backdropSoft = softenBackdrop(scene, { radius: 5 });
  // bulb halos (the cabinet's additive sprites, low-tier only before): a faint glow round each lit bulb
  const halos = root.getObjectByName('bulb-halos');
  if (halos) { halos.visible = true; halos.material.opacity = 0.6; }
  const board = root.getObjectByName('floor-board');
  if (board) sphereAO.patch(board.material, { indirect: 1, direct: 0.85 });

  // contact shadow under the cabinet foot on the glossy hall floor
  let foot = null;
  {
    const pad = 0.16;
    const g = new THREE.PlaneGeometry(CABINET.width + 2 * pad, CABINET.depth + 2 * pad);
    g.rotateX(-Math.PI / 2);
    const fm = new THREE.ShaderMaterial({
      name: 'photo-foot-shadow',
      uniforms: { uHalf: { value: new THREE.Vector2(CABINET.width / 2, CABINET.depth / 2) }, uPad: { value: pad }, uDark: { value: 0.82 } },
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // rounded-box SDF: full darkness under the footprint edge, soft falloff outside (≈ AO decal 1.15-1.3×)
      fragmentShader: `varying vec2 vP; uniform vec2 uHalf; uniform float uPad; uniform float uDark;
        void main(){ vec2 q = abs(vP) - uHalf + 0.04; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.04;
          float s = 1.0 - smoothstep(-0.05, uPad, d); s = s * s * (3.0 - 2.0 * s);
          gl_FragColor = vec4(vec3(1.0 - uDark * s), uDark * s); }`,
      transparent: true, depthWrite: false, fog: false, toneMapped: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
      // look v2: alpha += shadow, so on a transparent canvas (bg 'off' / 'void', no floor) it still darkens the page
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    foot = new THREE.Mesh(g, fm);
    foot.name = 'photo-foot-shadow';
    foot.position.y = 0.0006;
    foot.renderOrder = -0.6; // after the opaque floor, before the additive floor reflection (−0.5)
    foot.frustumCulled = false;
    root.add(foot);
  }

  // ---- emitters (before the env assignment: the bulbs get the card env too) ---------------------------
  // marquee bulbs: glass bulbs with a hot core facing the camera (were flat unlit discs). Same instance
  // colours (the cabinet's chase writes instanceColor), now as emission × N·V falloff.
  const bulbs = root.getObjectByName('marquee-bulbs');
  let bulbMat = null, bulbGeo = null;
  if (bulbs) {
    bulbMat = new THREE.MeshPhysicalMaterial({
      name: 'photo-bulb', color: 0x080808, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, emissive: 0xffffff, emissiveIntensity: 1,
    });
    bulbMat.userData.photoBulb = true;
    // photoreal fix round 2: hotter, tighter core (rim .12 → .06, core 1.25 → 1.6, pow 2.2 → 4): lit bulbs read as flat discs
    emissiveFalloff(bulbMat, { rim: 0.06, core: 1.6, pow: 4, vertexColor: true });
    // photoreal fix round 1: per-bulb ±20 % brightness (real incandescent bulbs never match) and a faint warm
    // filament in the dark bulbs (the off state read as dead grey spheres)
    chainPatch(bulbMat, 'claw-bulb-jitter', () => '1', (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vBulbJ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvBulbJ = fract(sin(float(gl_InstanceID) * 12.9898 + 4.1) * 43758.5453);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vBulbJ;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
totalEmissiveRadiance *= 0.8 + 0.4 * vBulbJ;
{ float phFil = pow(clamp(abs(dot(normalize(normal), vec3(0.0, 0.0, 1.0))), 0.0, 1.0), 24.0);
  totalEmissiveRadiance = max(totalEmissiveRadiance, vec3(1.0, 0.55, 0.22) * 0.9 * phFil); }`);
    });
    bulbGeo = new THREE.SphereGeometry(0.0105, 24, 16);
    bulbs.material.dispose();
    bulbs.geometry.dispose();
    bulbs.material = bulbMat;
    bulbs.geometry = bulbGeo;
  }
  const neon = root.getObjectByName('neon-tubes');
  if (neon) emissiveFalloff(neon.material, { rim: 0.35, core: 1.0, pow: 1.6 }); // frosted sheath: saturated rim
  if (neon) neonVariation(neon.material, chainPatch); // photoreal fix round 2: per-strip gain, fade to the bottom

  // ---- material recipe (idempotent: re-run after setStyle) ---------------------------------------------
  function applyMaterials() {
    const C = classify(root);
    for (const m of C.lacquer) layerPatch(m, { imp: T.paint, scale: 2.0, r: [0.85, 0.5], c: [0.7, 1.0], ds: 0.5, dsc: 0 });
    for (const m of C.glass) {
      m.roughness = Math.min(m.roughness, 0.03);
      layerPatch(m, { imp: T.fingerprints, scale: 3.5, r: [1, 5], ds: 0, dsc: 0, imp2: T.smear, scale2: 1.6, o: 0.03 });
    }
    // chrome ds 0 (PLAN: 0.1): at roughness .07 even 0.1 × the hall rim spot is a saturated pinpoint that bloom
    // turns into an orb on the front-right post (WP1 glint probe). The card env alone gives the broad highlights.
    for (const m of C.chrome) layerPatch(m, { imp: T.scratches, scale: 6, r: [1, 3], ds: 0, dsc: 0 });
    for (const m of C.satin) layerPatch(m, { ds: 0.15, dsc: 0 });
    for (const m of C.badge) layerPatch(m, { ds: 0.5, dsc: 0 });
    for (const m of C.plastic) {
      if (m.name === 'cab-desk') layerPatch(m, { imp: T.desk, scale: 3, r: [0.75, 0.5], ds: 0.6, dsc: 0.6 });
      else layerPatch(m, { ds: 0.6, dsc: 0.6 });
    }
    return Object.fromEntries(Object.entries(C).map(([n, s]) => [n, s.size]));
  }

  // ---- balls: own clones per ball (see the header) ------------------------------------------------------
  const owned = new Set();
  /** Clone without serialising the photo patch state (Material.copy JSON-clones userData; the patch uniforms
   *  hold textures) — the clone gets fresh patches instead. */
  function bareClone(m) {
    const ud = m.userData;
    m.userData = {};
    try { return m.clone(); } finally { m.userData = ud; }
  }
  function patchBallMaterial(m, variant, idx = 0) {
    // the shared cache's tameDirectSpecular (×0.4, glitter ×0.7) is an onBeforeCompile, which clone() drops:
    // fold it into ds (0.35 × 0.4 — the product the verified lab look rendered with)
    const tame = variant === 'glitter' ? 0.7 : 0.4;
    if (variant === 'glitter') {
      // photoreal fix round 2: Voronoi flakes (~1.8 mm, mipmapped, anisotropic) instead of 3-px random cells with
      // iridescence (per-pixel RGB static that crawled); flakes catch the light in clusters, none on the dark side
      m.normalMap = flakeNormalTexture(renderer);
      m.normalScale.set(0.6, 0.6);
      m.metalness = 0.9;
      m.roughness = 0.25;
      m.iridescence = 0.12;
    } else if (!m.transparent && !(m.metalness > 0.5) && !(m.sheen > 0 && !(m.clearcoat > 0))) {
      // photoreal fix round 2: per-ball gloss 0.1-0.35 (was 0.22 on every ball: identical gloss read CG)
      m.roughness = 0.1 + 0.25 * hash01(idx * 3 + 7);
      // photoreal r3: the clearcoat gloss varies per ball too (0.04-0.11; one value on all of them read as CG)
      if (m.clearcoat) { m.clearcoat = 0.6; m.clearcoatRoughness = 0.04 + 0.07 * hash01(idx * 5 + 3); }
    }
    // photoreal r3: ds 0.35 × tame → R3.ballDS (0): the hall spots' punctual highlights were the tiny hard dots on
    // the balls (a soft LED panel never makes those); the broad highlight now comes from the ceiling LED's own
    // specular (interiorLit, unaffected by ds) and its strips in the probe
    layerPatch(m, { imp: T.ball, scale: 0.15, r: [0.7, 0.8], c: [0.6, 1.2], ds: R3.ballDS * tame, dsc: 0 });
    sphereAO.patch(m, { indirect: 1, direct: 0.7 }); // photoreal fix round 1: contact occlusion in the pile
    interiorLit(m, true, R3.rectSpecK); // photoreal fix round 1: the balls take the overhead interior light
    m.userData.photoOwned = true;
    m.userData.photoVariant = variant;
    owned.add(m);
    return m;
  }
  function adoptBalls() {
    const live = new Set();
    for (const ball of root.children) {
      if (!BALL.test(ball.name || '')) continue;
      const idx = Number(ball.name.slice(5)) || 0;
      ball.traverse((mesh) => {
        if (!mesh.isMesh) return;
        let m = mesh.material;
        if (!m.userData.photoOwned) {
          m = bareClone(m);
          // ±10 % value / saturation per ball (opaque solid colours only; capsule shells are premultiplied)
          if (!m.transparent && !m.vertexColors && !m.map) {
            const hsl = m.color.getHSL({});
            const ds = (hash01(idx * 2 + 1) * 2 - 1) * 0.1, dl = (hash01(idx * 2 + 2) * 2 - 1) * 0.1;
            // photoreal fix round 2: and 10 % less saturation overall (the pastel mix read candy-CG)
            m.color.setHSL(hsl.h, THREE.MathUtils.clamp(hsl.s * (0.9 + ds), 0, 1), THREE.MathUtils.clamp(hsl.l * (1 + dl), 0, 1));
          }
          // photoreal r3: real white plastic is ~0.6-0.7 albedo, not 0.9: under the ceiling LED panel the near-white
          // ball tops crossed the bloom threshold and grew soft white haloes (impl/r3/claw/interior). Linear
          // luminance capped (dielectric opaque only; printed maps: × 0.75)
          if (!m.transparent && !(m.metalness > 0.5)) {
            const lum = m.map ? 0.8 : m.color.r * 0.2126 + m.color.g * 0.7152 + m.color.b * 0.0722;
            if (lum > R3.ballLumMax) m.color.multiplyScalar(R3.ballLumMax / lum);
          }
          patchBallMaterial(m, ball.userData.variant, idx);
          m.envMap = probe;
          m.envMapIntensity = 1;
          mesh.material = m;
        }
        live.add(m);
      });
    }
    // clones of balls that are gone (palette rebuild) are freed
    for (const m of owned) if (!live.has(m) && !m.userData.photoTint) { m.dispose(); owned.delete(m); }
  }
  /** A clone for a won ball's tint (embed tintBall): the photo recipe and the probe env, own material. */
  function cloneMaterial(m, variant = m.userData.photoVariant) {
    const c = bareClone(m);
    patchBallMaterial(c, variant);
    c.envMap = probe;
    c.envMapIntensity = 1;
    c.userData.photoTint = true;
    owned.delete(c); // the embed disposes tint materials itself (disposeTint)
    return c;
  }

  // ---- reflection environments ----------------------------------------------------------------------
  let cardEnv = null, probe = null;
  function captureCard() {
    const prev = cardEnv;
    cardEnv = captureCardEnv({ renderer, scene, hide: [root], preset: CLAW_CARDS, size: Q.env, scale: k });
    hall.setEnvironment(cardEnv);
    assignEnv(root, cardEnv, { intensity: 1, filter: (m, mesh) => !wantsProbe(mesh) });
    disposeEnv(prev);
  }
  let probeAt = -1e9, probeDue = Infinity;
  function captureProbe() {
    const prev = probe;
    // photoreal r3: the balls are hidden from the probe too. Captured from one point above the pile, every ball
    // reflected the pile at the wrong parallax: blurred "ghost balls" in each ball's lower half that read as balls
    // intersecting (judges, close view). Without them the lower halves reflect the dark floor board and the
    // contact AO gives the crevices; the upper halves reflect the ceiling LED panel.
    const hide = [];
    root.traverse((o) => { if (PROBE_HIDE.test(o.name || '')) hide.push(o); });
    probe = captureInteriorProbe({ renderer, scene, root, hide, size: Q.probe, scale: k });
    assignEnv(root, probe, { intensity: 1, filter: (m, mesh) => wantsProbe(mesh) });
    disposeEnv(prev);
    probeAt = performance.now();
    probeDue = Infinity;
  }

  // ---- neon as light --------------------------------------------------------------------------------
  let lines = null;
  function postSegments() {
    const cab = cabinet.group;
    cab.updateWorldMatrix(true, false);
    const w = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(cab.matrixWorld);
    return posts.map((t) => ({ a: w(t.x, t.y0, t.z), b: w(t.x, t.y1, t.z), color: t.color }));
  }
  let posts = neon ? neonPosts(neon) : []; // photoreal WP4: let — re-read on restyle (colours follow accent / LED)
  if (Q.areaLights && posts.length && hall.floor?.material) {
    // floor-only GGX line lights (≈ +0.1-0.5 ms); 4 RectAreaLights cost +1.5 ms at pr 2 (WP1 measurement)
    lines = createFloorLineLights(hall.floor.material, postSegments(), { max: 4 });
  }
  // the cabinet's two 'neon-spill' point lights stay at their authored 0.9 on EVERY tier. PLAN: 0 on high, where
  // the RectAreaLights' 'in' sides washed the cabinet faces with neon; the floor-only line lights (the shipped
  // high-tier neon, WP1) do not light the cabinet, and without the spill the lower body went flat black
  // (hero subject meanL 38.8 → 41.9 with it, lead r3 42.3; impl/wp2/_probe/hero-spill*.png)
  cabinet.setNeonSpill?.(1);

  const report = { quality, classes: applyMaterials() };
  maskInterior(); // photoreal fix round 1
  captureCard();
  captureProbe();
  adoptBalls();
  scene.traverse((o) => matsOf(o).forEach((m) => { m.needsUpdate = true; }));
  report.lines = lines ? posts.length : 0;

  return {
    report,
    /** photoreal fix round 1: lab handles (A/B toggles in the acceptance harness) */
    fix1: { get roofLight() { return roofLight; }, sphereAO, get foot() { return foot; }, backPanel },
    /** photoreal fix round 2: lab handles */
    fix2: { roofLed, ledDots, sheen, fascia, interior: IL, halos, backdropSoft },
    /** photoreal r3: lab handles */
    r3: { R3, captureProbe: () => { if (!disposed) captureProbe(); } },
    get cardEnv() { return cardEnv; },
    get probe() { return probe; },
    adoptBalls,
    cloneMaterial,
    /** Re-capture the interior probe soon (balls moved / LED colour changed); at most once every 2 s. */
    requestProbe(delayMs = 0) { probeDue = Math.min(probeDue, performance.now() + delayMs); },
    recaptureCard() { if (!disposed) captureCard(); },
    /** look v4: re-tint the quilted back panel towards a colour (null = the stock indigo print). */
    setBackTint(tint = null) { if (!disposed) setBackTint(tint); },
    /** photoreal WP4: run a pending probe re-capture right now, ignoring the 2 s throttle. For snapshot hosts
     *  whose frame loop is paused (off-screen card renderer), so a still never shows the previous style's probe. */
    flushProbe() { if (!disposed && probeDue !== Infinity) captureProbe(); },
    restyle() {
      if (disposed) return;
      applyMaterials();
      maskInterior(); // photoreal fix round 1: new materials from setStyle
      // photoreal WP4: setStyle repaints the tube vertex colours (accent / LED); the floor line lights took their
      // colours at creation, so the floor streaks kept the previous style's colours (seen in card stills rendered
      // in sequence on one host, and in the create wizard's live preview)
      if (lines && neon) { posts = neonPosts(neon); lines.setSegments(postSegments()); }
      // photoreal fix round 2: the fascia print follows the accent, the LED dots the LED colour
      if (fascia && accentMat) fascia.setColor(accentMat.color);
      ledDots.setColor(ledTint());
    },
    setScale(nk) {
      if (disposed || nk === k) return;
      k = nk;
      // photoreal fix round 1: RectAreaLight size ignores the world scale
      roofLight?.scale.set(1, 1, 1);
      if (roofLight) { roofLight.width = ROOF.w * k; roofLight.height = ROOF.d * k; } // photoreal fix round 2: bar
      captureCard();
      captureProbe();
      lines?.setSegments(postSegments());
    },
    update() {
      if (disposed) return;
      // photoreal fix round 1: contact AO spheres follow the balls (world space; hidden / gone balls drop out)
      let n = 0;
      for (const ball of root.children) {
        if (!ball.visible || !BALL.test(ball.name || '')) continue;
        _c.copy(ball.position).applyMatrix4(root.matrixWorld);
        sphereAO.set(n++, _c, ball.scale.x * k);
      }
      sphereAO.count = n;
      // photoreal fix round 2: the interior's hall-key match (colour × intensity, as three uploads it)
      const hk = hall.lights?.key;
      if (hk) IL.phKeyCol.value.set(hk.color.r, hk.color.g, hk.color.b).multiplyScalar(hk.intensity);
      // NEON_GAIN · chase / flash k, × neonK (lead r3: 2) — follows the cabinet's neon animation
      lines?.setGain((cabinet.neonGain ?? 0) * neonK);
      const now = performance.now();
      if (now >= probeDue && now - probeAt >= 2000) captureProbe();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      lines?.dispose();
      // photoreal fix round 1
      roofLight?.removeFromParent();
      roofLight?.dispose();
      if (foot) { foot.removeFromParent(); foot.geometry.dispose(); foot.material.dispose(); }
      // photoreal fix round 2
      roofLed.dispose(); ledHousing.dispose(); ledDots.dispose(); sheen.dispose(); fascia?.dispose();
      disposeEnv(cardEnv);
      disposeEnv(probe);
      cardEnv = probe = null;
      for (const m of owned) m.dispose();
      owned.clear();
      bulbMat?.dispose();
      bulbGeo?.dispose();
      T.dispose?.();
    },
  };
}
