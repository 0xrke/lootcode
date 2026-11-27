// ─────────────────────────────────────────────────────────────────────────────
// Display pedestal for a counter-top gumball machine in the night arcade.
// The machine stands on its top at y = 0; the pedestal reaches down to y = -STAND.height (the floor).
//
// photoreal WP3 step 4: the plain matte laminate cabinet (satin slab, alu trim band, kick plate, door panel)
// is replaced by the glossy pedestal of the design references (design/pages/img/hero.jpg, m1.jpg):
//  - one rounded box (3 cm radius), black lacquer #060608, roughness 0.25, clearcoat 1 / 0.05;
//  - a 6 mm neon strip running round the top edge in the LED colour (unlit, HDR gain ≈ 3 so the bloom pass
//    catches it), with a brighter core / darker rim falloff like a frosted tube;
//  - stripSegments(): the strip's four straight runs (machine/world space) for the floor line lights and the
//    area light the arcade set adds on the high tier (render/arcadeSet.js).
// Same export names / footprint as before (STAND, buildStand), so the set and the size-3 floor-standing
// pedestal model (classicBody.buildPedestal, style.size 3) are unchanged.
//
// photoreal fix round 1 (judges: "a tall matte grey box running out of frame, the machine floats in black; a white
// fluorescent tube on its edge"; refs m1 / hero.jpg): the 0.80 m column is now a SHORT, WIDE plinth (0.26 m ≈ 0.4 ×
// the machine height, 0.60 × 0.48 m) standing on the hall's glossy floor, which the arcade set raises to the plinth
// foot (render/arcadeSet.js), so the floor, the contact shadow and the reflections are in frame. Lacquer #0b0b10,
// roughness 0.12, clear coat 1 / 0.05. The strip is a 4 mm tube at a gain that stays saturated under ACES (it was
// gain 3 on a 6 mm tube, which tone-mapped to a white bar on the live pages) and only blooms softly.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { emissiveFalloff, chainPatch } from '../../photo/index.js';   // photoreal WP3: shared photo pipeline (three only); r3: + chainPatch

export const STAND = { width: 0.60, depth: 0.48, height: 0.26, top: 0.034 };   // photoreal fix round 1: was 0.46 × 0.42 × 0.80

// photoreal WP3: pedestal look (PLAN §3 WP3 step 4)
export const PEDESTAL_LOOK = {
  radius: 0.04,                 // box edge radius (m) (fix round 1: 0.03 → 0.035, softer catch-light on the edges; fix round 2: 0.04)
  // specularIntensity .25: the base layer's broad (roughness .25) sheen mirrored the front softboxes as a big grey panel
  // on the side faces; the clear coat keeps the crisp reflections
  // fix round 1: #060608 / roughness .25 → #0b0b10 / .12 (glossy black lacquer that picks up the pink / blue rims)
  // fix round 2 (judges: "blotchy grey-black faces"): #08080c, roughness 0.08, coat roughness 0.03 (a cleaner mirror)
  lacquer: { color: '#08080c', roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 0.25 },
  neon: {
    tubeRadius: 0.0028,         // 4 mm strip (fix round 1: was 6 mm); fix round 2: 5.6 mm — at 4 mm it read as a hairline
    drop: 0.041,                // centre line below the top face: just under the edge round-over (fix round 2: 0.036 → 0.041, radius 4 cm)
    gain: 2.0,                  // HDR multiplier on the LED colour (fix round 1: 3 → 1.6; at 3 ACES rolled it to white)
                                // fix round 2: 1.6 → 2.0 (pale LEDs now fall back to magenta, which stays saturated)
    falloff: { rim: 0.35, core: 1.0, pow: 1.6 },
  },
};

/**
 * photoreal fix round 1: LED brightness normalisation. The strip gain and the light it casts were tuned on the pink
 * default (#ff3d9a, linear luminance ≈ 0.27); a white or pale LED is ~3.7× brighter at the same gain and read as a
 * clipped fluorescent tube that blew out the coin plate and greyed the plinth face (live Cherry Pop, LED #ffffff).
 *   strip: √(0.27 / L) (a white tube still reads brighter than a pink one), light: 0.27 / L; both clamped.
 */
/**
 * photoreal r3 (judges: "the plinth edge light is a clipped white line, not a diffused LED strip; flat-banded sides"):
 * the strip now lights the lacquer it is set into. A real LED channel under a frosted diffuser throws a soft glow onto
 * the faces next to it, strongest right at the strip and dying off over a few centimetres; the top face catches it
 * towards the edge. Emulated on the lacquer as emission in the LED colour from the distance d to the strip line
 * (object space: rounded-rectangle outline in xz × height): near · e^(−d/nearW) + far · e^(−d/farW), times a gentle
 * fall towards the plinth foot so the faces are not flat bands. No lights, no extra pass, every tier.
 */
export const LED_SPILL = { near: 0.35, nearW: 0.006, far: 0.03, farW: 0.04, foot: 0.5 };

function ledSpillPatch(material, { hw, hd, r, y, h }) {
  const U = {
    pdLed: { value: new THREE.Color() }, pdHalf: { value: new THREE.Vector2(hw, hd) }, pdR: { value: r }, pdY: { value: y }, pdH: { value: h },
    pdNear: { value: LED_SPILL.near }, pdNearW: { value: LED_SPILL.nearW }, pdFar: { value: LED_SPILL.far }, pdFarW: { value: LED_SPILL.farW }, pdFoot: { value: LED_SPILL.foot },
  };
  chainPatch(material, 'pedestal-led-r3', () => '1', (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPdP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvPdP = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vPdP;
uniform vec3 pdLed; uniform vec2 pdHalf; uniform float pdR, pdY, pdH, pdNear, pdNearW, pdFar, pdFarW, pdFoot;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  vec2 q = abs(vPdP.xz) - pdHalf + pdR;
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - pdR;   // 0 on the side faces, < 0 on the top
  float d = length(vec2(min(sd, 0.0), vPdP.y - pdY));
  float k = pdNear * exp(-d / pdNearW) + pdFar * exp(-d / pdFarW);
  k *= mix(1.0 - pdFoot, 1.0, clamp((vPdP.y + pdH) / max(pdH + pdY, 1e-3), 0.0, 1.0));
  totalEmissiveRadiance += pdLed * k;
}`);
  });
  return U;
}

export function ledGain(color) {
  const c = new THREE.Color(color);
  const lum = Math.max(1e-3, 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
  const r = 0.27 / lum;
  return { strip: Math.min(1.4, Math.max(0.45, Math.sqrt(r))), light: Math.min(1.5, Math.max(0.25, r)) };
}

/**
 * photoreal fix round 2 (judges: "the plinth edge is a thin white line instead of a pink glow"; live Cherry Pop has a
 * white LED): the plinth strip is the HALL's neon, not the machine's LED panel. A saturated LED colour is kept; a pale
 * or white LED (HSL saturation < 0.35 or lightness > 0.85) falls back to the hall magenta #ff3d9a.
 */
export const PLINTH_NEON_FALLBACK = '#ff3d9a';
export function plinthNeonColor(led) {
  const c = new THREE.Color(led), hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return hsl.s < 0.35 || hsl.l > 0.85 ? PLINTH_NEON_FALLBACK : '#' + c.getHexString();
}

/** Closed rounded-rectangle path in the xz-plane (corner radius r), as a CurvePath. */
function roundedRectPath(hw, hd, r, y) {
  const p = new THREE.CurvePath();
  const v = (x, z) => new THREE.Vector3(x, y, z);
  // quarter arc from angle a0 to a0 − 90° (x = cx + r·cos a, z = cz + r·sin a)
  const arc = (cx, cz, a0) => {
    const pts = [];
    for (let i = 0; i <= 8; i++) { const a = a0 - (i / 8) * (Math.PI / 2); pts.push(v(cx + r * Math.cos(a), cz + r * Math.sin(a))); }
    return new THREE.CatmullRomCurve3(pts);
  };
  // one continuous loop starting on the front edge (+z): front → right → back → left
  p.add(new THREE.LineCurve3(v(-hw + r, hd), v(hw - r, hd)));
  p.add(arc(hw - r, hd - r, Math.PI / 2));            // front-right corner
  p.add(new THREE.LineCurve3(v(hw, hd - r), v(hw, -hd + r)));
  p.add(arc(hw - r, -hd + r, 0));                     // back-right
  p.add(new THREE.LineCurve3(v(hw - r, -hd), v(-hw + r, -hd)));
  p.add(arc(-hw + r, -hd + r, -Math.PI / 2));         // back-left
  p.add(new THREE.LineCurve3(v(-hw, -hd + r), v(-hw, hd - r)));
  p.add(arc(-hw + r, hd - r, Math.PI));               // front-left
  return p;
}

export function buildStand({ led: ledIn = '#ff3d9a', quality = 'high' } = {}) {
  const led = plinthNeonColor(ledIn);   // fix round 2
  const group = new THREE.Group(); group.name = 'displayStand';
  const geos = [], mats = [];
  const S = STAND, L = PEDESTAL_LOOK;

  // ── glossy lacquer box ──
  const body = new THREE.MeshPhysicalMaterial({ name: 'pedestalLacquer', ...L.lacquer, color: new THREE.Color(L.lacquer.color), metalness: 0 });
  mats.push(body);
  const spill = ledSpillPatch(body, { hw: S.width / 2, hd: S.depth / 2, r: L.radius, y: -L.neon.drop, h: S.height });   // photoreal r3
  const boxG = new RoundedBoxGeometry(S.width, S.height, S.depth, quality === 'low' ? 3 : 6, L.radius);   // fix round 2: 5 → 6 segments
  boxG.translate(0, -S.height / 2, 0);
  geos.push(boxG);
  const box = new THREE.Mesh(boxG, body);
  box.name = 'pedestalBox'; box.castShadow = true; box.receiveShadow = true;
  group.add(box);

  // ── neon strip round the top edge (half sunk into the side faces) ──
  const y = -L.neon.drop, hw = S.width / 2, hd = S.depth / 2;
  const path = roundedRectPath(hw, hd, L.radius, y);
  const tubeG = new THREE.TubeGeometry(path, quality === 'low' ? 96 : 192, L.neon.tubeRadius, 8, true);
  geos.push(tubeG);
  const neonMat = new THREE.MeshBasicMaterial({ name: 'pedestalNeon', color: new THREE.Color(led).multiplyScalar(L.neon.gain * ledGain(led).strip), fog: false });   // fix round 1: × ledGain
  emissiveFalloff(neonMat, L.neon.falloff);
  mats.push(neonMat);
  const neon = new THREE.Mesh(tubeG, neonMat);
  neon.name = 'pedestalNeon'; neon.castShadow = false; neon.receiveShadow = false;
  neon.userData.noAO = true;
  group.add(neon);

  // ── photoreal fix round 1: soft contact shadow / occlusion under the machine foot (foot ring radius ≈ 0.166 m) ──
  // the key spot's shadow alone left the foot looking pasted on (judges); this is the ambient occlusion a real
  // cast-metal foot leaves on gloss lacquer: dark right at the ring, gone ~4 cm out
  const footTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d');
    const rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, 'rgba(255,255,255,0.9)'); rg.addColorStop(0.74, 'rgba(255,255,255,0.85)');
    rg.addColorStop(0.82, 'rgba(255,255,255,0.45)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
  })();
  const footMat = new THREE.MeshBasicMaterial({ name: 'pedestalFootAO', color: 0x000000, alphaMap: footTex, transparent: true, opacity: 0.8, depthWrite: false, fog: false });
  mats.push(footMat);
  const footG = new THREE.PlaneGeometry(0.46, 0.46); footG.rotateX(-Math.PI / 2);
  geos.push(footG);
  const foot = new THREE.Mesh(footG, footMat);
  foot.name = 'pedestalFootAO'; foot.position.y = 0.0006; foot.renderOrder = 1;
  group.add(foot);

  group.traverse((o) => { o.raycast = () => {}; });
  const ledColor = new THREE.Color(led);
  const setSpill = () => spill.pdLed.value.copy(ledColor).multiplyScalar(ledGain(ledColor).light);   // photoreal r3
  setSpill();
  return {
    group, height: S.height, neon, neonMaterial: neonMat, radius: L.radius,   // r3: + radius (floor contact shadow)
    /** The strip's four straight runs (group space): [{a, b}] front, right, back, left. */
    stripSegments() {
      const r = L.radius, out = L.neon.tubeRadius;
      return [
        { a: [-hw + r, y, hd + out], b: [hw - r, y, hd + out], side: 'front' },
        { a: [hw + out, y, hd - r], b: [hw + out, y, -hd + r], side: 'right' },
        { a: [hw - r, y, -hd - out], b: [-hw + r, y, -hd - out], side: 'back' },
        { a: [-hw - out, y, -hd + r], b: [-hw - out, y, hd - r], side: 'left' },
      ];
    },
    get ledColor() { return ledColor; },
    setLed(hexIn) { const hex = plinthNeonColor(hexIn); ledColor.set(hex); neonMat.color.copy(ledColor).multiplyScalar(L.neon.gain * ledGain(hex).strip); setSpill(); },   // r3: + setSpill   // fix round 1: × ledGain; fix round 2: plinthNeonColor
    /** photoreal fix round 1: follow the machine size (rig scale) with the foot contact shadow */
    setFootScale(k) { foot.scale.setScalar(k); },
    dispose() { geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); footTex.dispose(); group.removeFromParent(); },
  };
}
