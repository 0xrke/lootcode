// ─────────────────────────────────────────────────────────────────────────────
// photoreal WP3 (new file): the gacha's photoreal look in the night arcade, on top of the shared photo
// pipeline (src/vendor/photo). Spec: shots/photoreal/PLAN.md §3 WP3 steps 2–3.
//
//  - PHOTO_MATERIALS: every material change, keyed by MATERIAL NAME (not by part), so any body that reuses
//    the machine's material set (box body, classic lathed body, the size-3 pedestal model, a future cast body)
//    inherits it unchanged. `params` are plain material values (re-applied after every style change, the
//    styler resets trims / accents), `layer` is a photo/patch.js layerPatch (punctual-specular scale +
//    object-space imperfection maps), installed once per material.
//  - installPhotoLook(): captures the card reflection environment (machine hidden), assigns it explicitly
//    (three r187 only honours per-material envMapIntensity with an explicit envMap), sets the globe
//    reflection layers to 1.0, patches the materials, and re-captures (debounced) when the LED colour, the
//    machine size or the tier changes.
//
// Arcade environment only (the studio / room looks are untouched). Plain ES module: three + ../../photo.
// ─────────────────────────────────────────────────────────────────────────────
import { Color, DataTexture, Mesh, MeshBasicMaterial, RepeatWrapping, TorusGeometry } from 'three';   // look v2: cap light + LED ring
import { CARD_PRESETS, PHOTO_QUALITY, captureCardEnv, assignEnv, disposeEnv, loadImperfectionMaps, layerPatch } from '../../photo/index.js';

const LACQUER = { imp: 'paint', scale: 2.0, r: [0.85, 0.5], c: [0.55, 1.6], ds: 0.5, dsc: 0 };
// chrome: punctual specular 0 (PLAN says 0.1; at roughness .06 even 0.1 × the hall rim spot is a saturated
// pinpoint that blooms — WP1 finding). The card env gives chrome its broad highlights.
const SCRATCHED_CHROME = { imp: 'scratches', scale: 8, r: [1, 3], ds: 0, dsc: 0 };
const SATIN = { ds: 0.15, dsc: 0 };
// photoreal fix round 2: the new rim spots (behind the machine) left pinpoint glints on the plate / badge edges
const SATIN_PLATE = { ds: 0.05, dsc: 0 };
const PRINT = { ds: 0.25, dsc: 0 };   // fix round 2: 0.5 → 0.25 (same glints on the title badge)
const PLASTIC = { ds: 0.6, dsc: 0.6 };
const GLOBE = { imp: 'fingerprints', scale: 3.5, r: [1, 5], ds: 0, dsc: 0, imp2: 'smear', scale2: 1.6, o: 0.03 };
// photoreal fix round 2: punctual specular 0.35 → 0.05 — the hall key / rim spots put a sharp pinpoint on every
// capsule once the softbox twin bars were gone ("fewer highlights"); the glint env gives the broad highlight
// look v2: the ball map's roughness swing 0.7–1.5× → 0.85–1.2× (blotchy, half-lost glints read dull; the claw balls keep
// one crisp highlight each)
const CAPSULE = { imp: 'ball', scale: 2.5, r: [0.85, 0.35], c: [0.8, 0.5], ds: 0.05, dsc: 0 };

/**
 * Material name → { params?, chromeTrim?, envMapIntensity?, layer? }.
 *   params      values set on every style apply (after the styler)
 *   chromeTrim  params / colour that only apply while the trim metal is chrome (trim 0): brass / gold / pearl
 *               keep their authored colour and finish
 *   envMapIntensity  with the card env (default 1)
 */
export const PHOTO_MATERIALS = {
  // body lacquer: classic roughness .5 / specular .3, clear coat × .55, coat roughness .07
  // photoreal r3 (judges: "darker key from the front"): card env × 0.6 on the body paint — the front-facing body was lit
  // flat by the front fill / softboxes; with less of it the coloured rims read against a darker red
  paint: { params: { clearcoat: 0.55, clearcoatRoughness: 0.07 }, envMapIntensity: 0.6, layer: LACQUER },
  paintPlain: { params: { roughness: 0.5, specularIntensity: 0.3, clearcoat: 0.55, clearcoatRoughness: 0.07 }, envMapIntensity: 0.6, layer: LACQUER },
  // mirror chrome (lid ring, collar lip, crank plate, badge frame …): no calm roughness floor any more
  chrome: { chromeTrim: { roughness: 0.06, color: 0.93 }, layer: SCRATCHED_CHROME },
  chromeCoin: { chromeTrim: { roughness: 0.06, color: 0.93 }, layer: SCRATCHED_CHROME },
  // fix round 2: roughness 0.07 → 0.11 (with the glint env's one round softbox: a smooth falloff across the knob wings)
  chromeHandle: { params: { roughness: 0.11, metalness: 1 }, layer: SCRATCHED_CHROME },   // metalness 0.7 read as grey plastic
  embedAccent: { params: { metalness: 1 }, layer: SCRATCHED_CHROME },           // lid / cap (accent colour)
  // coin-mech plate, door bezel, plate face: bright nickel instead of the dark-navy satin
  // (stipple normal 0.55 → 0.3: at .14 roughness the full-strength stipple read as hammered metal)
  // photoreal fix round 1 (judges: "hammertone reads as sandpaper — uniform, oversized, bump too strong"): stipple
  // cells halved (texture repeat 11 → 22 tiles / m) and the normal halved again (0.3 → 0.15)
  // photoreal fix round 2 (judges: "stipple still uniform and too coarse, like sandpaper"): cells ≈ 3× finer (22 → 60
  // tiles / m), normal 0.15 → 0.1
  chromeSatin: { chromeTrim: { roughness: 0.24, color: 0.9 }, params: { normalScale: 0.1, mapRepeat: 60 }, envMapIntensity: 0.7, layer: SATIN_PLATE },   // fix round 2: SATIN → SATIN_PLATE
  zinc: { layer: SATIN }, steelDark: { layer: SATIN }, chromeDoor: { layer: SATIN }, cavityMetal: { layer: SATIN }, brass: { layer: SATIN },
  embedBadge: { layer: PRINT },
  // price label: coat 0.8 → 0.35 (it mirrored the front softbox as a white glare over the "100")
  priceLabel: { params: { clearcoat: 0.35, roughness: 0.4 }, layer: PRINT }, sticker: { layer: PRINT }, embedTitlePlate: { layer: PRINT },
  rubber: { layer: PLASTIC }, rubberMat: { layer: PLASTIC },
  // globe reflection layers: 1.0 with the card env (drops WP0's interim ×3 and the old calm ×0.55)
  // photoreal fix round 1: 1 → 0.75 (judges: the overhead card read as an opaque grey cap hiding the capsules)
  glassReflNear: { envMapIntensity: 0.75, layer: GLOBE },
  glassReflFar: { envMapIntensity: 0.75, layer: GLOBE },
  // capsules (shared material cache: patched once, env through scene.environment, see below)
  // photoreal fix round 1 (judges: "the pile reads as instanced CG: identical gloss, opaque saturated plastic"):
  // the coloured top half is see-through candy plastic (transmission 0.5 → 0.8, as in m1 / hero.jpg) with a thinner
  // clear coat; roughness / coat roughness are jittered per colour material (capsuleJitter below), so neighbours
  // no longer carry the same glint
  // fix round 2: jitter ranges per judges (roughness 0.06–0.22, coat roughness 0.05–0.15), now per gloss variant too
  // look v2: capsule FINISHES (capsule/capsuleMesh.js) replace the transmissive top / glossy bottom pair; their gloss is
  // authored there and varies per capsule (data texture), so the profile only adds the imperfection layer
  capsuleGloss: { layer: CAPSULE }, capsuleMetal: { layer: CAPSULE }, capsuleGlitter: { layer: CAPSULE },
  capsulePearl: { layer: CAPSULE }, capsuleShell: { layer: CAPSULE },
  // display pedestal (machine/stand.js)
  // photoreal fix round 1: card env × 0.45 — at some attract-sway angles the plinth's front face mirrored a whole
  // front softbox and read as a flat grey panel (live Cherry Pop); the references keep that face near black
  pedestalLacquer: { envMapIntensity: 0.3, layer: LACQUER },
};

/**
 * Card env preset for the gacha: CARD_PRESETS.gacha with the one dim front scrim (front-right, 2.2 × 1.4) replaced
 * by two front softboxes either side of the lens axis, with a dark gap between them. The front-facing satin
 * nickel (coin-mech plate) then integrates bright cards from any embed azimuth (± the attract sway) and reads like
 * m1 / hero.jpg instead of reflecting the dark hall, while mirror chrome (crank handle, lid) shows two shaped
 * highlights with a dark break instead of one flat grey card. Other cards unchanged.
 *
 * photoreal fix round 1 (judges: "grey sticker quarter-disc on the globe", "same '| |' bars on every capsule",
 * "flat white crank wings"): every card is now FEATHERED (photo/env.js `soft`: bright centre falling to 0 at the
 * edges) so mirror surfaces show a light falloff instead of a hard-edged grey plate, and the overhead scrim is a
 * tall thin strip (≈ 1:4.5, was a 2.4 × 2.0 m sheet) that the globe turns into one curved streak, as in m1.
 * The front softboxes are feathered (0.75 m wide, k 2.3: the same integrated energy as the old hard 0.45 m × 2.4 cards, a
 * lower peak), so the capsules' twin highlights become two soft glints and the nickel plate no longer clips at the
 * attract-sway angles where it mirrors a box (live Cherry Pop).
 */
export const GACHA_CARDS = {
  ...CARD_PRESETS.gacha,
  cards: [
    ...CARD_PRESETS.gacha.cards.filter((c) => c.name !== 'front-scrim' && c.name !== 'overhead-scrim'),
    { name: 'overhead-strip', color: 0xfff0e2, k: 3.4, size: [0.55, 2.5], pos: [-0.35, ['top', 1.6], 0.2], soft: 0.85 },
    // the old overhead sheet kept as a dim, fully feathered glow (lid / collar chrome need a broad top light; at 2.2
    // with hard edges it was the globe's grey quarter-disc)
    { name: 'overhead-scrim', color: 0xfff0e2, k: 1.8, size: [2.4, 2.0], pos: [0.1, ['top', 1.6], 0], soft: 0.3 },
    // broad feathered front fill on the lens axis: lifts the satin nickel plate when the lens looks into the gap
    // between the two front boxes (coinMech pose) without a peak that clips at the sway angles
    { name: 'front-fill', color: 0xffe9d6, k: 1.4, size: [2.2, 1.6], pos: [0.05, ['cy', 0.3], 3.3], soft: 0.6 },
    { name: 'front-box-left', color: 0xffe9d6, k: 1.7, size: [0.6, 2.4], pos: [-0.9, ['cy', 0.1], 2.9], soft: 0.5 },
    { name: 'front-box-right', color: 0xffe9d6, k: 1.7, size: [0.6, 2.4], pos: [0.75, ['cy', 0.1], 3.0], soft: 0.5 },
  ],
};

/**
 * photoreal fix round 2 — "glint" env for the small mirror-like parts: capsules, mirror chrome (lid, crank handle /
 * knob, collar lip) and, with one extra strip, the globe (GLOBE_CARDS).
 * Judges: "every capsule carries the same '| |' pair of highlights — the two front softboxes mirrored ~50×, the
 * strongest instancing tell; the chrome knob shows the same hard twin rectangle", "the grey crescent under the cap
 * (overhead sheet) still reads as a sticker". The main env (GACHA_CARDS) keeps the front softboxes for the satin nickel
 * coin plate and the lacquer; these parts get, instead, ONE large round feathered softbox up-left (a soft blob with
 * a falloff: the knob wings get a gradient, not black / white), a thin magenta strip at the back-left and a thin
 * blue strip at the back-right (coloured rims), and nothing overhead (no crescent). The hall itself is in the
 * capture too (bokeh wall, haze).
 */
export const GLINT_CARDS = {
  cy: CARD_PRESETS.gacha.cy, top: CARD_PRESETS.gacha.top,
  cards: [
    // front-up-left (not overhead): the knob wings / capsule fronts mirror it as one soft blob with a gradient
    { name: 'key-softbox', color: 0xfff0e2, k: 4.0, size: [3.0, 2.6], pos: [-1.3, ['cy', 0.8], 2.3], soft: 1, round: true },
    { name: 'magenta-strip', color: 0xff3d9a, k: 2.0, size: [0.14, 1.6], pos: [-1.7, ['cy', 0.15], -0.9], soft: 0.5 },
    { name: 'blue-strip', color: 0x3d7bff, k: 2.0, size: [0.14, 1.6], pos: [1.7, ['cy', 0.15], -0.8], soft: 0.5 },
  ],
};
/**
 * photoreal fix round 2: the globe = GLINT_CARDS + one tall, thin feathered strip (1:6) at ≈ 60° camera-left of the
 * default view (azimuth +20° → strip at −40°): one crisp vertical specular streak on the glass flank, as in m1.
 */
export const GLOBE_CARDS = {
  ...GLINT_CARDS,
  cards: [
    ...GLINT_CARDS.cards,
    { name: 'globe-strip', color: 0xfff4ea, k: 3.2, size: [0.3, 1.8], pos: [-1.45, ['cy', 0.35], 1.75], soft: 0.45 },
    // coloured rims: the glass silhouette mirrors what is almost straight behind the globe, so two tall feathered
    // panels behind-left (magenta) / behind-right (blue) of the default lens make the glass edge glow (m1 / hero.jpg)
    { name: 'globe-rim-pink', color: 0xff2d8a, k: 4.5, size: [0.9, 2.6], pos: [-1.25, ['cy', 0.1], -1.6], soft: 0.6 },
    { name: 'globe-rim-blue', color: 0x2d7bff, k: 5, size: [0.9, 2.6], pos: [0.75, ['cy', 0.1], -1.9], soft: 0.6 },
  ],
};
/**
 * look v2 — the CAPSULE env (scene.environment: the capsules and the reveal's prize models). Owner: "the claw balls up close
 * are beautiful, the gacha capsules dull". The claw balls mirror a bright ceiling LED panel over a dark box: one crisp,
 * bright highlight on top of every ball, coloured rims, deep blacks. Here: a crisp cool-white LED panel above / in front
 * of the globe (the cap light, see CAP_LIGHT), a smaller up-left window, magenta / blue rim strips, the dark hall.
 */
export const CAPSULE_CARDS = {
  cy: CARD_PRESETS.gacha.cy, top: CARD_PRESETS.gacha.top,
  cards: [
    // (look v2 r2 tried a bigger, brighter, crisper card — k 18, 1.4 × 0.55, soft .12: the env diffuse washed the pile
    // milky, white / pastel 22 → 34 %, dark 24 → 10 %; reverted. The crisp glint comes from the cap light, CAPSULE_R3)
    { name: 'cap-led', color: 0xf2f5ff, k: 14, size: [1.1, 0.4], pos: [0, ['top', 0.5], 0.3], soft: 0.25 },
    { name: 'key-window', color: 0xfff0e2, k: 4, size: [1.4, 1.2], pos: [-1.3, ['cy', 0.8], 2.3], soft: 0.6, round: true },
    { name: 'magenta-strip', color: 0xff3d9a, k: 4, size: [0.3, 1.8], pos: [-1.6, ['cy', 0.15], -0.7], soft: 0.5 },
    { name: 'blue-strip', color: 0x3d7bff, k: 4, size: [0.3, 1.8], pos: [1.6, ['cy', 0.15], -0.6], soft: 0.5 },
  ],
};
/**
 * look v2: the globe's cap light (game/capsuleView.js setCapLight): a soft point light under the lid, capsules only —
 * the top of the pile glows, the bottom recedes (rig-local position; gain / (d² + soft²)). Colour: white with a touch
 * of the LED colour.
 */
export const CAP_LIGHT = { pos: [0, 0.7, 0.05], gain: 0.16, soft: 0.13, ledMix: 0.2,
  // the fixture you see: a thin LED ring hanging under the lid, inside the glass (rig-local, radius / y / tube / gain)
  ring: { r: 0.054, y: 0.609, tube: 0.0017, gain: 1.3, dots: 36 } };
/** look v2: a row of soft LED dots along u (the ring's circumference), 8 texels per dot. */
function ledDotsTexture(n) {
  const W = 8, data = new Uint8Array(W * 4);
  for (let x = 0; x < W; x++) { const d = Math.abs((x + 0.5) / W - 0.5) * 2, v = Math.round(255 * Math.max(0, 1 - d * d * 1.6)); data.set([v, v, v, 255], x * 4); }
  const t = new DataTexture(data, W, 1);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(n, 1);
  t.needsUpdate = true;
  return t;
}

/**
 * look v3 polish: a card preset with its coloured cards in a tonal theme's hue (embed look.tone, dev ?theme= / ?mono=):
 * magenta / pink cards → tone.key, cyan / blue cards → tone.rim. The gold trims mirrored the magenta / cyan strips as
 * red / green ("Christmas lights"); with one hue they read as warm gold, and the globe rims follow the theme.
 */
export function tonedCards(preset, tone) {
  if (!tone?.key || !tone?.rim) return preset;
  const key = new Color(tone.key).getHex(), rim = new Color(tone.rim).getHex();
  return { ...preset, cards: preset.cards.map((c) => (/magenta|pink/.test(c.name) ? { ...c, color: key } : /cyan|blue/.test(c.name) ? { ...c, color: rim } : c)) };
}

/** Materials that take the glint env (by name; capsules get it through scene.environment, see capture()). */
// (the lid ring / collar lip ('chrome', 'embedAccent') keep the main env: with the glint env they mirrored the dark hall
// and read as dark blue metal)
const GLINT_MATS = new Set(['chromeHandle']);

const matsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []);

/** Set the profile's scalar params on one material (idempotent; called after every styler apply). */
export function applyPhotoParams(m, { trim = 0 } = {}) {
  const p = m && PHOTO_MATERIALS[m.name];
  if (!p) return;
  const set = (vals) => {
    for (const [k, v] of Object.entries(vals)) {
      if (k === 'color') m.color.setRGB(v, v, v * 1.01);
      else if (k === 'normalScale') m.normalScale?.set(v, v);
      // photoreal fix round 1: tiling of the material's normal / roughness maps (shared textures, idempotent)
      else if (k === 'mapRepeat') for (const t of [m.normalMap, m.roughnessMap]) t?.repeat.set(v, v);
      else if (k in m) m[k] = v;
    }
  };
  if (p.params) set(p.params);
  if (p.chromeTrim && trim === 0) set(p.chromeTrim);
  if (p.jitter) capsuleJitter(m, p.jitter);
}

/**
 * photoreal fix round 1: stable per-material jitter (capsule materials are cached per colour, so this varies the
 * gloss between colours / tops / bottoms). Hash of the material colour → value in each [min, max] range.
 */
function capsuleJitter(m, ranges) {
  let h = (Math.round(m.color.r * 255) * 73856093) ^ (Math.round(m.color.g * 255) * 19349663) ^ (Math.round(m.color.b * 255) * 83492791) ^ (m.name.length * 2654435761);
  h ^= Math.imul((m.userData.glossVariant | 0) + 1, 0x9e3779b1);   // fix round 2: per gloss variant (capsuleMesh GLOSS_VARIANTS)
  for (const [k, [a, b]] of Object.entries(ranges)) {
    h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13;
    if (k in m) m[k] = a + ((h >>> 0) / 4294967296) * (b - a);
  }
}

let mapsP = null;
/** Imperfection maps, loaded once per page and shared by every instance (never disposed: 564 KB). */
export function photoMaps(base) {
  if (!mapsP) mapsP = loadImperfectionMaps(base).catch((e) => { console.warn('[gacha] photo maps unavailable', e); mapsP = null; return null; });
  return mapsP;
}

/** Install the profile's layer patch on a material once (no recompile on later calls). */
function patchOnce(m, maps) {
  const p = PHOTO_MATERIALS[m.name];
  if (!p?.layer || m.userData.gachaPhotoLayer) return false;
  const L = p.layer;
  layerPatch(m, { ...L, imp: (L.imp && maps?.[L.imp]) || null, imp2: (L.imp2 && maps?.[L.imp2]) || null });
  m.userData.gachaPhotoLayer = true;
  return true;
}

/**
 * @param {object} o
 * @param {object} o.stage     createStage() result (environment 'arcade')
 * @param {object} o.machine   createMachine() result
 * @param {import('three').Object3D} o.rig   machine + capsules group (scaled / raised for style.size)
 * @param {'high'|'medium'|'low'} o.quality
 * @param {string} [o.texBase] imperfection maps folder (default /machines/shared/tex/)
 * @returns {Promise<{ update(dt:number):void, restyle(style:any):void, invalidate():void, capture():void, readonly env:any, dispose():void }>}
 */
export async function installPhotoLook({ stage, machine, rig, quality, texBase, tone = null }) {   // look v3 polish: + tone
  const { renderer, scene } = stage;
  const set = stage.studio;
  const maps = await photoMaps(texBase);
  const tier = () => (PHOTO_QUALITY[stage.quality] ? stage.quality : PHOTO_QUALITY[quality] ? quality : 'high');
  let env = null, dirty = 0, disposed = false, trim = 0;
  let glintEnv = null, globeEnv = null;   // photoreal fix round 2
  let capsEnv = null;                     // look v2
  // look v2: the cap light on the capsule view (game/capsuleView.js), colour follows the LED
  const capView = () => rig.getObjectByName('capsules')?.userData.capsuleView || null;
  const capLightColor = (led) => new Color(1, 1, 1).lerp(new Color(led || '#ffffff'), CAP_LIGHT.ledMix);
  capView()?.setCapLight({ pos: CAP_LIGHT.pos, gain: CAP_LIGHT.gain, soft: CAP_LIGHT.soft, color: capLightColor(null) });   // colour: restyle()
  const R = CAP_LIGHT.ring;
  const capRing = new Mesh(new TorusGeometry(R.r, R.tube, 6, R.dots * 6), new MeshBasicMaterial({ name: 'capLedRing', color: capLightColor(null).multiplyScalar(R.gain), map: ledDotsTexture(R.dots), fog: false }));
  capRing.name = 'capLedRing';
  capRing.rotation.x = Math.PI / 2;
  capRing.position.y = R.y;
  capRing.raycast = () => {};
  capRing.userData.noAO = true;
  rig.add(capRing);

  function patchAll() {
    const roots = [rig, set.group];
    for (const r of roots) r.traverse((o) => matsOf(o).forEach((m) => patchOnce(m, maps)));
    for (const m of Object.values(machine.glassMaterials)) patchOnce(m, maps);
  }

  function capture() {
    if (disposed) return;
    rig.updateWorldMatrix(true, true);
    const k = rig.scale.x;
    const next = captureCardEnv({
      renderer, scene, hide: [rig], preset: tonedCards(GACHA_CARDS, tone), size: PHOTO_QUALITY[tier()].env,   // look v3 polish: tonedCards
      scale: k, origin: [rig.position.x, rig.position.y, rig.position.z],
    });
    // photoreal fix round 2: glint env (capsules, mirror chrome) and globe env (glint + a tall strip), see GLINT_CARDS
    const capOpts = { renderer, scene, hide: [rig], size: PHOTO_QUALITY[tier()].env, scale: k, origin: [rig.position.x, rig.position.y, rig.position.z] };
    const nextGlint = captureCardEnv({ ...capOpts, preset: tonedCards(GLINT_CARDS, tone) });   // look v3 polish: tonedCards
    const nextGlobe = captureCardEnv({ ...capOpts, preset: tonedCards(GLOBE_CARDS, tone) });
    const nextCaps = captureCardEnv({ ...capOpts, preset: tonedCards(CAPSULE_CARDS, tone) });   // look v2: the capsules' env
    // machine materials (incl. ones not in the scene yet, e.g. the size-3 pedestal) + the globe layers
    machine.setEnvironment(next);
    const intensity = (m) => PHOTO_MATERIALS[m.name]?.envMapIntensity ?? 1;
    // capsules use a material cache shared by every instance on the page (and every WebGL context): a
    // render-target texture of this renderer must not be stored on them → they get the env through
    // scene.environment (environmentIntensity 1 = the same as an explicit envMap at intensity 1)
    assignEnv(rig, next, { intensity, filter: (m) => !/^capsule/.test(m.name || '') && !GLINT_MATS.has(m.name) });
    assignEnv(rig, nextGlint, { intensity, filter: (m) => GLINT_MATS.has(m.name) });   // fix round 2
    // fix round 2: the plinth lacquer takes the glint env — its rounded corner mirrored the main env's k 7 cyan strip
    // as a hard cyan vertical line (live Cherry Pop); the glint strips are thin, feathered and k 2
    assignEnv(set.group, next, { intensity, filter: (m) => m.name !== 'pedestalLacquer' });
    assignEnv(set.group, nextGlint, { intensity, filter: (m) => m.name === 'pedestalLacquer' });
    for (const m of [machine.glassMaterials.reflNear, machine.glassMaterials.reflFar]) {
      m.envMap = nextGlobe; m.envMapIntensity = intensity(m); m.needsUpdate = true;   // fix round 2: globe env
    }
    scene.environment = nextCaps;   // look v2: capsule env (fix round 2: glint env; before: the main card env)
    scene.environmentIntensity = 1;
    set.hall.setEnvironment(next);
    disposeEnv(env); disposeEnv(glintEnv); disposeEnv(globeEnv); disposeEnv(capsEnv);   // look v2: + capsEnv
    env = next; glintEnv = nextGlint; globeEnv = nextGlobe; capsEnv = nextCaps;
    dirty = 0;
  }

  patchAll();
  capture();

  return {
    get env() { return env; },
    capture,
    /** look v4: a new look tone for the card envs (toned cards); the caller asks for the re-capture (invalidate). */
    setTone(t = null) { tone = t?.key && t?.rim ? t : null; },   // look v4
    /** Ask for a re-capture (debounced: 0.25 s after the last request, e.g. while a colour picker drags). */
    invalidate() { dirty = 0.25; },
    /** After every styler apply: profile params, patches for new materials (palette → new capsule materials). */
    restyle(style) {
      trim = style?.trim ?? trim;
      if (style?.led) {   // look v2
        capView()?.setCapLight({ color: capLightColor(style.led) });
        capRing.material.color.copy(capLightColor(style.led)).multiplyScalar(R.gain);
      }
      for (const r of [rig, set.group]) r.traverse((o) => matsOf(o).forEach((m) => applyPhotoParams(m, { trim })));
      patchAll();
    },
    update(dt) {
      if (dirty > 0 && (dirty -= dt) <= 0) capture();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (scene.environment === glintEnv || scene.environment === env || scene.environment === capsEnv) scene.environment = set.hall.envTexture;   // fix round 2: + glintEnv; look v2: + capsEnv
      set.hall.setEnvironment(null);
      disposeEnv(env); disposeEnv(glintEnv); disposeEnv(globeEnv); disposeEnv(capsEnv);   // fix round 2: + glint / globe env; look v2: + capsEnv
      env = null; glintEnv = null; globeEnv = null; capsEnv = null;
      capView()?.setCapLight({ gain: 0 });   // look v2
      capRing.removeFromParent(); capRing.geometry.dispose(); capRing.material.map.dispose(); capRing.material.dispose();
    },
  };
}
