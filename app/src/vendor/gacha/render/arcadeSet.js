// ─────────────────────────────────────────────────────────────────────────────
// Gacha "arcade" set: the shared night arcade hall + a display pedestal for the counter-top machine.
//
// photoreal WP3 step 1: the hall is now the shared photo pipeline's createPhotoHall (src/vendor/photo, a
// fork of arcadeKit with a glossy reflective floor, the shadow-casting key spot and no fake light decals)
// instead of arcadeKit.createArcade. The weak 0.4 DirectionalLight shadow caster is gone: the hall key spot
// casts the shadow (its map size follows the photo tier). Post = PHOTO_POST (ACES 1.35, bloom .3 / radius 0 /
// threshold 1.2 + soft knee 1.5 now that the pedestal has a neon edge, vignette .3, grain 0).
// photoreal WP3 step 4: the pedestal (machine/stand.js) has a neon strip round its top edge; on the high tier
// it also lights the scene: one RectAreaLight along the front run facing up (the machine foot / body flare
// catch the LED colour) and floor-only line lights for the four runs (glossy streaks on the floor).
//
// photoreal fix round 1 (judges, refs m1 / hero.jpg):
//  - the pedestal is a short plinth (machine/stand.js, 0.26 m) and the hall FLOOR FOLLOWS IT: floor at −STAND.height
//    while the plinth shows, at −COLUMN_HEIGHT (0.80 m, as before) for the size-3 floor-standing column model. The
//    hall group moves; its key / rim spots are re-aimed at the machine (setFloor).
//  - coloured haze behind the machine: two large additive soft-noise planes, magenta back-left and blue back-right
//    (HAZE). They sit behind the subject (the machine occludes them, so no veil in close-ups), reflect in the floor
//    and are in the card-env capture, so the globe / lacquer pick up matching rims.
//  - a soft contact-shadow disc under the machine foot on the plinth top (machine/stand.js `foot`).
//  - post: GACHA_ARCADE_POST.lift — black floor lifted to #06040a (display-referred, finish pass).
//
// Coordinates: our machine foot is at y = 0 (top of the pedestal); the hall's floor is at y = -STAND.height.
// Exposes the same small interface stage/styler use for the studio set:
//   { group, envTexture, shadowLight, rimLight, lights, floorY, pedestalHeight, setLed, setPodiumVisible, update,
//     resize, setQuality, dispose, post, hall }
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { createPhotoHall, PHOTO_POST, PHOTO_QUALITY, createNeonAreaLights, createFloorLineLights, normalizeLook } from '../../photo/index.js';   // look v2: + normalizeLook
import { buildStand, STAND, ledGain } from '../machine/stand.js';

// photoreal WP3: the photo post (was GACHA_ARCADE_POST = ARCADE_POST + exposure 1.15 / bloom threshold 12).
// Bloom is back on (strength .3, radius 0) because the pedestal neon is a real emitter; mirror chrome no longer
// produces HDR pinpoints (punctual specular 0 on chrome, render/photoProfile.js). Threshold 1.2 with a wide soft knee
// (1.5) instead of the claw's hard 1.8: the 6 mm strip is only 1–2 px wide in the hero and beaded with a hard knee.
// photoreal fix round 1: threshold 1.2 → 1.5, knee 1.5 → 1.0 — at 1.2 the satin nickel plate (a lit non-emitter at
// ~1.3–2 linear when it mirrors a front softbox) bloomed and read as a glowing panel on the live page; the strip
// (gain 1.6) still blooms softly. + lift (finish pass).
export const GACHA_ARCADE_POST = { ...PHOTO_POST, bloom: { ...PHOTO_POST.bloom, threshold: 1.5, knee: 1.0 }, lift: 0x06040a };

// photoreal fix round 1: the size-3 column model keeps its 0.80 m height (floor drops to −0.80 while it shows)
export const COLUMN_HEIGHT = 0.8;

// photoreal fix round 1: coloured haze behind the machine (world space, machine foot at the origin)
export const HAZE = [
  // centred high enough that the plane's (faded) lower edge meets the floor at alpha ≈ 0: a plane cutting the floor
  // where it is still visible draws a hard line (y is above the PLINTH floor; the column floor is lower still)
  // fix round 2: 0.11 → 0.16 and lower (pink lower-left / blue lower-right, as in hero.jpg), so the rims read as lit haze
  { color: '#ff2d8a', opacity: 0.16, pos: [-1.55, 0.8, -1.9], size: [3.6, 2.6], seed: 11 },
  { color: '#2a7bff', opacity: 0.16, pos: [1.65, 0.8, -1.7], size: [3.6, 2.6], seed: 23 },
];

/** Soft, low-frequency smoke texture: blurred random puffs inside a radial falloff (alpha in RGB, additive use). */
function hazeTexture(seed) {
  let st = seed >>> 0;
  const rnd = () => { st = (st + 0x6d2b79f5) >>> 0; let t = Math.imul(st ^ (st >>> 15), st | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
  g.filter = 'blur(18px)';
  for (let i = 0; i < 26; i++) {
    const x = 128 + (rnd() - 0.5) * 170, y = 128 + (rnd() - 0.5) * 150, r = 26 + rnd() * 52;
    g.fillStyle = `rgba(255,255,255,${0.10 + rnd() * 0.16})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  g.filter = 'none';
  // radial falloff so the plane has no visible edge
  g.globalCompositeOperation = 'multiply';
  const rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  rg.addColorStop(0, '#fff'); rg.addColorStop(0.55, '#9a9a9a'); rg.addColorStop(1, '#000');
  g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// photoreal fix round 2 (judges: "the references get their look from a dark key, a strong saturated pink rim from the
// left, a blue rim from the right and coloured haze behind; ours is lit from the front with a neutral key, the red body
// is flat"): two coloured spots BEHIND the machine, one each side (machine space, machine foot at the origin, front +Z;
// both ≈ 135° from the default lens azimuth), aimed at the globe / body edges. No shadows (they only reach surfaces that
// face back / sideways: the body and globe silhouettes, the plinth sides, the floor behind). The hall key is cut by 40 %.
// Intensities are candela with physical decay 2 at ≈ 1.3 m (the judges' "40" was set by eye against the frames).
export const RIM_LIGHTS = [
  // photoreal r3 (judges: "toward the references: a stronger saturated pink rim from the left, blue from the right, a
  // darker front key"): pink 9 → 20, blue 11 → 24 (at 40 / 48 they put a pink pinpoint on the plinth's back corner and still barely reach the front-facing body), key × 0.6 → × 0.45
  { name: 'rim-pink', color: '#ff2d8a', intensity: 20, pos: [-1.05, 0.85, -0.85], target: [0, 0.42, 0], angle: 0.5, penumbra: 1, distance: 1.9 },
  { name: 'rim-blue', color: '#2d7bff', intensity: 24, pos: [1.05, 0.85, -0.85], target: [0, 0.42, 0], angle: 0.5, penumbra: 1, distance: 1.9 },
];
// (`distance`: range cut-off — past the machine the cones reached the glossy floor in front of the plinth and left a
// bright pink glare puddle there (pedestal pose))
export const KEY_GAIN = 0.45;   // fix round 2: hall key × 0.6 (front key −40 %); photoreal r3: × 0.45

// photoreal WP3: pedestal neon as light (high tier). Gains tuned against impl/wp3 shots.
export const PEDESTAL_LIGHT = {
  // RectAreaLight along the front run, facing up (× LED colour): a pink uplight on the foot / door.
  // photoreal fix round 1: 10 → 5 (the strip itself is 1.6 instead of 3) and × ledGain(led).light; it now sits on the
  // plinth TOP 4 cm behind the front edge (was just outside the front face, which it lit at grazing angle: a grey
  // sheen over the whole lacquer face)
  rect: { intensity: 5, width: 0.012, inset: 0.04 },
  // createFloorLineLights gain (same k convention as the claw neon). photoreal fix round 1: 8 → 0.8 — the strip now
  // runs 0.26 m above the floor instead of 0.80 m (≈ 9× the irradiance), at 8 it painted a bright pink puddle
  floorLines: 0.8,
};

// photoreal WP3 step 5: yaw of the hall's bokeh wall (rad). At 0 a bright magenta bar sat right behind the lid in the
// hero pose and a blue bokeh band showed through the upper globe in the close pose; at −0.4 the area behind the globe
// is dark in both (impl/wp3/probe/_bd-*.png, _bd2.png; +0.25 put a blue blob inside the globe).
export const BACKDROP_YAW = -0.4;

/**
 * photoreal r3 (judges: "the pedestal floats — no contact shadow where it meets the floor, worst on the phone, which
 * has no reflector and no key shadow"): an analytic contact shadow on the hall floor around the visible base, on every
 * tier. A floor-level quad whose shader takes the signed distance d to the base outline (the plinth's rounded
 * rectangle, or the size-3 column's round foot) and darkens by contact · e^(−d/contactW) + soft · e^(−d/softW): a tight
 * dark line right at the joint plus a wide ambient-occlusion skirt. Drawn after the floor reflection, so it grounds
 * that too. On the tiers without floor line lights (medium / low) a second quad adds the LED strip's light on the
 * floor round the plinth (additive, LED colour, same distance law).
 */
export const FLOOR_CONTACT = {
  plinth: { contact: 0.85, contactW: 0.010, soft: 0.6, softW: 0.10 },
  column: { contact: 0.85, contactW: 0.008, soft: 0.55, softW: 0.08 },
  // look v2: pedestal 'none' — the machine's own cast foot (ring r ≈ 0.166 m) right on the floor / on nothing
  foot: { contact: 0.9, contactW: 0.008, soft: 0.62, softW: 0.07, r: 0.166 },
  glow: { k: 0.22, w: 0.16, high: 0 },   // floor glow of the LED strip (× LED colour × ledGain.light); 0 on high (floor line lights)
};
const contactVS = /* glsl */`varying vec2 vP;
void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vP = wp.xz - modelMatrix[3].xz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const contactFS = /* glsl */`uniform vec2 uHalf; uniform float uR, uA, uAW, uB, uBW, uExt; uniform vec3 uColor; varying vec2 vP;
void main() {
  vec2 q = abs(vP) - uHalf + uR;
  float d = max(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uR, 0.0);
  float a = uA * exp(-d / uAW) + uB * exp(-d / uBW);
  a *= 1.0 - smoothstep(uExt * 0.7, uExt, d);
  gl_FragColor = vec4(uColor * a, a);
}`;
function contactQuad({ additive = false } = {}) {
  const ext = 0.6;
  const m = new THREE.ShaderMaterial({
    name: additive ? 'floorLedGlow' : 'floorContactShadow',
    uniforms: { uHalf: { value: new THREE.Vector2(0.3, 0.24) }, uR: { value: 0.04 }, uA: { value: 0 }, uAW: { value: 0.01 }, uB: { value: 0 }, uBW: { value: 0.1 }, uExt: { value: ext }, uColor: { value: new THREE.Color(0, 0, 0) } },
    vertexShader: contactVS, fragmentShader: contactFS,
    transparent: true, depthWrite: false, fog: false, toneMapped: false,
    // shadow: dst · (1 − a) (premultiplied black); glow: dst + colour · a
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: additive ? THREE.OneFactor : THREE.ZeroFactor, blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    // look v2: alpha a + dstA·(1 − a) (was dstA·(1 − a): it punched holes into an alpha canvas, and a transparent
    // canvas (look bg 'off' / 'void') needs the shadow in the alpha channel)
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
  });
  const g = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.Mesh(g, m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = additive ? 0.6 : 0.5;    // after the floor reflection (−0.5)
  mesh.name = m.name; mesh.raycast = () => {};
  mesh.userData.noAO = true;
  mesh.castShadow = false; mesh.receiveShadow = false;
  return mesh;
}

const toTier = (q) => (PHOTO_QUALITY[q] ? q : 'high');

// look v2 r2: the 'glow' sweep per frame (render/lookFrame.js): centre azimuth (the lens' azimuth; the live page's
// close-up sways ±7° around 14° and dips to 10° for a pull), the colour blooms' spread from the centre (≈ the frame's
// half-angle at the sweep, so pink and blue sit at the frame edges as in hero.jpg) and the plate gain (the close-up
// looks straight into the blooms' bright foot)
const GLOW_FRAME = {
  close: { yawDeg: 19, spreadDeg: 17, widthK: 0.42, gain: 0.55 },
  hero: { yawDeg: 34, spreadDeg: 17, widthK: 0.5, gain: 0.66 },
};

// photoreal WP3: on the high tier the hall's rim spot (behind-left) also casts a shadow. Without it the glossy
// floor keeps the rim spot's violet specular hotspot right in front of the pedestal foot — light that the pedestal
// should block — and the pedestal reads as floating (impl/wp3/probe/_ped*.png). Soft PCF, 1024.
const RIM_SHADOW = { mapSize: 1024, radius: 4, bias: -0.0004, normalBias: 0.01, near: 1, far: 9 };

export async function createArcadeSet({ renderer, scene, camera, quality = 'high', assetBase = '/assets/', led, look: lookIn = null, viewAzimuthDeg = 20 } = {}) {
  // look v2: background variant + pedestal ('plinth' | 'none'); the floor sits at the plinth foot, or at the machine
  // foot (y 0) without a plinth
  let look = normalizeLook(lookIn);
  // look v3 polish: a tonal theme (embed look.tone, dev ?theme= / ?mono=) keys the coloured rims and the glow sweep's two
  // blooms in its own hue (pink-left / blue-right otherwise; the gold trims mirrored them as red / green)
  const tone = lookIn?.tone?.tonal && lookIn.tone.key && lookIn.tone.rim ? lookIn.tone : null;
  let floorY = look.pedestal === 'none' ? 0 : -STAND.height;
  let tier = toTier(quality);
  // look v2: the 'glow' sweep for the gacha lens. r2: centred on the lens of the look's frame and the colour blooms
  // spread to its frame edges (the long lens of the globe close-up sees only ±15° of the sweep: at the old 25° the
  // blooms sat outside the frame and only the blue one's tail showed; the hero's 3/4 lens sat off-centre on the pink)
  const GLOW_VIEW = { yaw: THREE.MathUtils.degToRad(viewAzimuthDeg), scale: 0.62, spreadDeg: 25, gain: 0.7, mirror: 0.45 };   // r2: mirror .65 → .45 (the dispense shot looks at the crease)
  const glowView = (frame) => {
    const f = GLOW_FRAME[frame];
    if (f) Object.assign(GLOW_VIEW, { yaw: THREE.MathUtils.degToRad(f.yawDeg), spreadDeg: f.spreadDeg, widthK: f.widthK, gain: f.gain });
    else Object.assign(GLOW_VIEW, { yaw: THREE.MathUtils.degToRad(viewAzimuthDeg), spreadDeg: 25, widthK: 1, gain: 0.7 });
    return GLOW_VIEW;
  };
  glowView(look.frame);
  if (tone) GLOW_VIEW.glowColors = { pink: tone.key, blue: tone.rim };   // look v3 polish
  const hall = await createPhotoHall({
    renderer, scene, camera, quality: tier, assetBase, floorY,
    footprint: { w: STAND.width, d: STAND.depth }, colors: led ? { led } : {},
    background: look.bg, view: GLOW_VIEW,   // look v2
  });

  const wall = hall.group.getObjectByName('hall-backdrop');
  if (wall) wall.rotation.y = BACKDROP_YAW;   // the card env is captured later, so reflections follow

  const group = new THREE.Group(); group.name = 'arcadeSet';
  const stand = buildStand({ led: led || '#ff3d9a', quality: tier });
  stand.group.visible = look.pedestal === 'plinth';   // look v2
  group.add(stand.group);
  scene.add(group);

  // photoreal fix round 1: haze planes (see HAZE)
  const haze = HAZE.map((h) => {
    const tex = hazeTexture(h.seed);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(h.size[0], h.size[1]), new THREE.MeshBasicMaterial({
      map: tex, color: new THREE.Color(h.color), transparent: true, opacity: h.opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    m.name = 'arcade-haze'; m.position.fromArray(h.pos); m.renderOrder = -1; m.raycast = () => {};
    m.userData.baseY = h.pos[1]; m.userData.opacity = h.opacity;   // look v2
    group.add(m);
    return m;
  });
  // look v2: the haze is the 'hall' look's (dimmer in 'hall-dim'; the 'glow' sweep has its own; none without a
  // background); it follows the floor (its faded lower edge was placed for the plinth floor, −0.26)
  function placeHaze() {
    const on = look.bg === 'hall' || look.bg === 'hall-dim';
    for (const m of haze) {
      m.visible = on;
      m.material.opacity = m.userData.opacity * (look.bg === 'hall-dim' ? 0.45 : 1);
      m.position.y = m.userData.baseY + (floorY + STAND.height);
    }
  }

  // photoreal r3: floor contact shadow + LED floor glow (see FLOOR_CONTACT)
  const contact = contactQuad();
  const glow = contactQuad({ additive: true });
  group.add(contact, glow);
  let machineK = 1;
  let columnOn = false;   // look v2: the size-3 floor-standing column model is showing (styler → setPodiumVisible(false))
  function placeContact() {
    const plinth = stand.group.visible;
    const bare = !plinth && !columnOn;   // look v2: pedestal 'none' (the machine's own foot on the floor)
    const C = plinth ? FLOOR_CONTACT.plinth : bare ? FLOOR_CONTACT.foot : FLOOR_CONTACT.column;
    const ext = contact.material.uniforms.uExt.value;
    // plinth: 0.60 × 0.48 rounded box (edge radius); column foot: the stepped base disc, r 0.209 × machine size
    const fr = (bare ? FLOOR_CONTACT.foot.r : 0.209) * machineK;
    const hx = plinth ? STAND.width / 2 : fr, hz = plinth ? STAND.depth / 2 : fr;
    const r = plinth ? stand.radius : hx;
    for (const q of [contact, glow]) {
      const u = q.material.uniforms;
      u.uHalf.value.set(hx, hz); u.uR.value = r;
      q.scale.set(2 * (hx + ext), 2 * (hz + ext), 1);
      q.position.set(0, floorY + 0.0025, 0);
    }
    const u = contact.material.uniforms;
    u.uA.value = C.contact; u.uAW.value = C.contactW; u.uB.value = C.soft; u.uBW.value = C.softW;
    const G = FLOOR_CONTACT.glow, gu = glow.material.uniforms;
    const gk = plinth ? (PHOTO_QUALITY[tier].areaLights ? G.high : G.k) * ledGain(stand.ledColor).light : 0;
    glow.visible = gk > 0;
    gu.uA.value = 0; gu.uB.value = 1; gu.uBW.value = G.w;
    gu.uColor.value.copy(stand.ledColor).multiplyScalar(gk);
  }

  // photoreal fix round 1: the floor follows the visible pedestal. The spots keep the WORLD position / aim they had
  // with the WP3 hall (floor at −0.80: key aimed at y 0.25, rim at 0.30), so the lighting tuned on the machine does
  // not change when the floor moves; only floor, backdrop and shadows follow.
  const spotWorld = new Map(hall.lights.all.filter((l) => l.isSpotLight).map((l) => [l, {
    pos: l.userData.pos.y - COLUMN_HEIGHT,
    aim: l.name === 'hall-key' ? 0.25 : 0.3,
  }]));
  function setFloor(y) {
    floorY = y;
    hall.group.position.y = y;
    for (const [l, w] of spotWorld) { l.userData.pos.y = w.pos - y; l.userData.target.y = w.aim - y; }   // hall-local
    hall.setScale(hall.scale);
    hall.group.updateMatrixWorld(true);
    placeContact();   // photoreal r3
    placeHaze();      // look v2
  }

  // pedestal neon as light (high tier only, PHOTO_QUALITY.areaLights)
  const segs = stand.stripSegments();
  const ledC = () => stand.ledColor;
  let rect = null, lines = null;
  function applyNeonLights() {
    const on = PHOTO_QUALITY[tier].areaLights && stand.group.visible;
    if (on && !rect) {
      const f = segs[0], zi = STAND.depth / 2 - PEDESTAL_LIGHT.rect.inset;   // fix round 1: on the top face, inset
      rect = createNeonAreaLights(group, [{ a: [f.a[0], 0.002, zi], b: [f.b[0], 0.002, zi], color: ledC(), sides: ['up'] }], { width: PEDESTAL_LIGHT.rect.width });
      lines = createFloorLineLights(hall.floor.material, segs.map((s) => ({ a: s.a, b: s.b, color: ledC() })), { max: 4 });
    }
    const k = ledGain(stand.ledColor).light;   // fix round 1: pale LEDs cast proportionally less
    if (rect) { rect.setVisible(on); rect.setGain(on ? PEDESTAL_LIGHT.rect.intensity * k : 0); }
    if (lines) lines.setGain(on ? PEDESTAL_LIGHT.floorLines * k : 0);
  }
  applyNeonLights();
  // photoreal fix round 2: front key −40 % (setFloor → hall.setScale re-applies userData.intensity)
  hall.lights.key.userData.intensity *= KEY_GAIN;
  setFloor(floorY);   // photoreal fix round 1: world-fixed spot rig (see setFloor)

  // photoreal fix round 2: coloured rim spots behind the machine (see RIM_LIGHTS); follow the machine size
  const rims = RIM_LIGHTS.map((d) => {
    const l = new THREE.SpotLight(tone ? (d.name === 'rim-pink' ? tone.key : tone.rim) : d.color, d.intensity, d.distance, d.angle, d.penumbra, 2);   // look v3 polish: + tone
    l.name = d.name; l.castShadow = false;
    group.add(l, l.target);
    return l;
  });
  function placeRims(k) {
    RIM_LIGHTS.forEach((d, i) => {
      const l = rims[i];
      l.position.set(d.pos[0] * k, d.pos[1] * k, d.pos[2] * k);
      l.target.position.set(d.target[0] * k, d.target[1] * k, d.target[2] * k);
      l.intensity = d.intensity * k * k;
      l.distance = d.distance * k;
    });
  }
  placeRims(1);

  const key = hall.lights.key;
  const rimSpot = hall.lights.rim;
  function applyRimShadow() {
    const on = tier === 'high';
    rimSpot.castShadow = on;
    if (!on) return;
    const S = RIM_SHADOW;
    if (rimSpot.shadow.mapSize.x !== S.mapSize) { rimSpot.shadow.mapSize.set(S.mapSize, S.mapSize); rimSpot.shadow.map?.dispose(); rimSpot.shadow.map = null; }
    rimSpot.shadow.radius = S.radius; rimSpot.shadow.bias = S.bias; rimSpot.shadow.normalBias = S.normalBias;
    rimSpot.shadow.camera.near = S.near; rimSpot.shadow.camera.far = S.far; rimSpot.shadow.camera.updateProjectionMatrix();
  }
  applyRimShadow();
  // look v2: `on` = no size-3 column model (styler); the plinth shows only with look.pedestal 'plinth'
  function setPodiumVisible(on) {
    columnOn = !on;
    const plinth = !!on && look.pedestal === 'plinth';
    stand.group.visible = plinth;
    setFloor(columnOn ? -COLUMN_HEIGHT : plinth ? -STAND.height : 0);   // photoreal fix round 1; look v2: 0 without a plinth
    applyNeonLights();
  }
  let disposed = false;
  return {
    kind: 'arcade',
    group, hall, stand,
    envTexture: hall.envTexture, shadowLight: key, rimLight: hall.lights.rim,
    lights: [...hall.lights.all, ...rims],   // fix round 2: + rim spots
    get floorY() { return floorY; },     // photoreal fix round 1: follows the visible pedestal (setPodiumVisible)
    podiumTopY: 0, podiumHeight: STAND.height,
    pedestalHeight: COLUMN_HEIGHT,       // the size-3 pedestal model replaces the stand; the floor drops to −0.80 for it
    post: GACHA_ARCADE_POST,
    get quality() { return tier; },
    setLed(hex) {
      hall.setLed(hex);
      stand.setLed(hex);
      if (rect) for (const l of rect.lights) l.color.copy(stand.ledColor);
      if (lines) lines.setSegments(segs.map((s) => ({ a: s.a, b: s.b, color: stand.ledColor })));
      applyNeonLights();   // fix round 1: gains follow the LED brightness (ledGain)
      placeContact();      // r3: LED floor glow colour
    },
    setColors() {},
    /** look v4: the look tone at runtime ({ key, rim } hex or null = the stock pink / blue): rim spots + glow blooms.
     *  The caller re-captures the reflection env (photo profile setTone). */
    setTone(t = null) {   // look v4
      const tn = t?.key && t?.rim ? t : null;
      rims.forEach((l, i) => l.color.set(tn ? (RIM_LIGHTS[i].name === 'rim-pink' ? tn.key : tn.rim) : RIM_LIGHTS[i].color));
      const gc = tn ? { pink: tn.key, blue: tn.rim } : null;
      if (gc) GLOW_VIEW.glowColors = gc; else delete GLOW_VIEW.glowColors;
      hall.setGlowColors?.(gc);
    },
    setPodiumVisible,
    /** look v2: { bg, pedestal } (partial) → { transparent }. The caller re-captures the reflection env (photo
     *  profile) and re-frames the camera (the floor moves with the pedestal). */
    setLook(next = {}) {
      look = normalizeLook(next, look);
      const r = hall.setBackground(look.bg, glowView(look.frame));   // look v2 r2: the sweep follows the frame
      setPodiumVisible(!columnOn);
      return { transparent: r.transparent };
    },
    get look() { return { ...look }; },
    get transparent() { return hall.transparent; },
    /** photoreal fix round 1: machine size (rig scale) → contact-shadow disc under the foot */
    setMachineScale(k) { stand.setFootScale(k); placeRims(k); machineK = k; placeContact(); },   // fix round 2: + rim spots; r3: + contact
    get podiumVisible() { return stand.group.visible; },
    /** pedestal neon lights (high tier; null otherwise) — look-dev / debug handle */
    get neonLights() { return { rect, lines }; },
    setQuality(name) {
      if (!PHOTO_QUALITY[name]) return;          // e.g. the snapshot's 'ultra' request: keep the tier
      tier = name;
      hall.setQuality(name);
      applyNeonLights();
      applyRimShadow();
      placeContact();   // r3: LED floor glow only where there are no floor line lights
    },
    update(dt) { hall.update(dt); },
    resize(w, h) { hall.resize(w, h); },
    dispose() {
      if (disposed) return; disposed = true;
      rect?.dispose(); lines?.dispose(); rimSpot.shadow.map?.dispose();
      for (const m of haze) { m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); }
      for (const q of [contact, glow]) { q.geometry.dispose(); q.material.dispose(); }   // r3
      stand.dispose(); group.removeFromParent();
      hall.dispose();
    },
  };
}
