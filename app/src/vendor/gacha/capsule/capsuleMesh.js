// Photoreal two-half plastic gacha capsule.
//
//  • top half    – tinted translucent plastic (MeshPhysicalMaterial transmission). Its rim carries a
//                  slightly proud bead (CAPSULE.seamWidth tall) that overlaps the bottom half's lip.
//  • bottom half – opaque glossy plastic (usually white/cream) with an inner lip that slides up inside
//                  the top half, so through the tinted plastic you see a lighter band at the seam and the
//                  white inner bowl, exactly like real capsules.
//  • insert      – optional folded paper slip inside (visible faintly through the top).
//
// Local space: capsule centre at the origin, seam (equator) on y = 0, top half towards +Y.
// The physics ball (radius CAPSULE.radius) matches the outer sphere; the bead is only +0.45 mm proud.
// 2 draw calls per capsule (3 with the paper insert); geometries shared per (radius, detail), materials
// cached per colour. Machine capsules use 'medium' (no inner top wall, no insert, ~4.5k tris); the reveal
// switches its capsule to 'high' (inner walls + insert) via setDetail().
//
// look v2 (owner: "the claw balls look beautiful up close, the gacha capsules are dull"): every capsule has a FINISH,
// ported from the claw's prize balls (claw/scene/balls-visual.js + photoLook.js patchBallMaterial):
//   gloss   one glossy colour, both halves         metal    mirror metal in a palette colour ("black mirror")
//   twoTone two glossy colours                       glitter  metallic flakes (Voronoi flake normal map)
//   clear   clear premultiplied shell over a coloured bottom with a toy inside (+1 draw)   pearl  iridescent pearl
// No transmission any more (it cost ≈ 4 ms at DSF 2 and made the tops milky); the colour picker stays the host's
// palette picker (embed/style.js paletteColorsFor), the finish comes from the capsule seed (game/capsuleView.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CAPSULE, CAPSULE_PALETTE } from '../config.js';
import { chainPatch } from '../../photo/index.js';   // photoreal r3: chain-safe shader patch
// look v3: soft LOOK finishes (?finish=satin|pastel|jelly) over the per-capsule finishes below (photo/finish.js)
import { SoftFinishMaterial, SOFT_FINISH, finishColor, softParams, isSoftFinish, chromaWeight } from '../../photo/finish.js';

// ── tunables (local to this module) ─────────────────────────────────────────
// Profile dimensions are relative to the reference radius 0.025 m and scale with `radius`.
const REF_R = 0.025;
const P = {
  topWall: 0.0009,        // top shell wall thickness
  bead: 0.00045,          // how far the rim bead stands proud of the sphere
  rimY: -0.0007,          // bottom face of the top half's rim (slightly below the equator)
  lipOuter: 0.0239,       // bottom half lip: outer sphere radius (fits inside the top's 0.0241 inner radius)
  bottomInner: 0.0231,    // bottom half inner bowl radius (wall 1.9 mm)
  lipTop: 0.0035,         // lip rises this far above the equator (hidden inside the top half)
};
// `inner`: model the top half's inner wall. Only visible once a capsule is opened (the reveal switches
// to 'high'); while closed, three's transmission never sees it, so machine capsules skip it.
const DETAIL = {
  low:    { radial: 24, dome: 8,  lip: 2, tab: [8, 6],  inner: false },
  medium: { radial: 40, dome: 12, lip: 2, tab: [8, 6],  inner: false },
  high:   { radial: 72, dome: 24, lip: 4, tab: [12, 8], inner: true },
};

// ── geometry ────────────────────────────────────────────────────────────────

/**
 * Lathe a list of profile strips around +Y. Each strip is an array of { r, y, nr?, ny? } points;
 * strips are disconnected (hard edges between them). Missing normals are derived from the polyline.
 * Traverse a strip so that the visible side lies on the (-dy, dr) side of the direction of travel.
 * Convention as three's LatheGeometry: x = r·sinφ, z = r·cosφ.
 */
function latheStrips(strips, segments) {
  const pos = [], nor = [], uv = [], idx = [];
  const S1 = segments + 1;
  let base = 0;
  for (const pts of strips) {
    const n = pts.length;
    const acc = [0];
    for (let j = 1; j < n; j++) acc.push(acc[j - 1] + Math.hypot(pts[j].r - pts[j - 1].r, pts[j].y - pts[j - 1].y));
    const total = acc[n - 1] || 1;
    for (let j = 0; j < n; j++) {
      let { nr, ny } = pts[j];
      if (nr === undefined) {
        let ar = 0, ay = 0;
        const addSeg = (a, b) => { const dr = b.r - a.r, dy = b.y - a.y, l = Math.hypot(dr, dy) || 1; ar += -dy / l; ay += dr / l; };
        if (j > 0) addSeg(pts[j - 1], pts[j]);
        if (j < n - 1) addSeg(pts[j], pts[j + 1]);
        const l = Math.hypot(ar, ay) || 1; nr = ar / l; ny = ay / l;
      }
      for (let i = 0; i <= segments; i++) {
        const phi = (i / segments) * Math.PI * 2, s = Math.sin(phi), c = Math.cos(phi);
        pos.push(pts[j].r * s, pts[j].y, pts[j].r * c);
        nor.push(nr * s, ny, nr * c);
        uv.push(i / segments, acc[j] / total);
      }
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < segments; i++) {
      const a = base + j * S1 + i, b = a + S1, c = a + 1, d = b + 1;
      idx.push(a, b, c, c, b, d);
    }
    base += n * S1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Points on a sphere of radius rad (centred at origin) for polar angles a0→a1 (0 = +Y pole). */
function sphereArc(rad, a0, a1, steps, inward = false) {
  const out = [];
  for (let k = 0; k <= steps; k++) {
    const a = a0 + (a1 - a0) * (k / steps);
    const s = Math.sin(a), c = Math.cos(a);
    out.push({ r: Math.max(0, rad * s), y: rad * c, nr: inward ? -s : s, ny: inward ? -c : c });
  }
  return out;
}

/** Small ellipsoid "grip tab" merged into a half so the twist is readable (capsules are otherwise symmetric). */
function tabGeometry(radial, vertical, tangential, centerR, centerY, phi, [ws, hs] = [12, 8]) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(centerR * Math.sin(phi), centerY, centerR * Math.cos(phi)),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), phi),
    new THREE.Vector3(tangential, vertical, radial),
  );
  g.applyMatrix4(m);
  return g;
}

const geoCache = new Map();

function buildGeometries(R, detail) {
  const k = R / REF_R;
  const { radial, dome, lip, tab, inner: withInner } = DETAIL[detail] || DETAIL.medium;
  const sw = CAPSULE.seamWidth * k;
  const tw = P.topWall * k, bead = P.bead * k, rimY = P.rimY * k;
  const Rb = R + bead, Ri = R - tw;
  const RL = P.lipOuter * k, Rbi = P.bottomInner * k, lipTop = P.lipTop * k;
  const rr = 0.00025 * k;                       // rim corner fillet
  const beadTop = rimY + sw;                    // bead spans exactly seamWidth

  // ---- top half ----
  const ys = beadTop + 0.0005 * k;              // where the sphere hands over to the bead
  const aS = Math.acos(ys / R);
  const outer = sphereArc(R, 0, aS, dome);
  outer.push(
    { r: R + 0.25 * bead, y: beadTop + 0.00022 * k },
    { r: R + 0.75 * bead, y: beadTop + 0.00004 * k },
    { r: Rb, y: beadTop - 0.00012 * k },
    { r: Rb, y: rimY + rr },
  );
  for (const a of [0.35, 0.75]) outer.push({ r: Rb - rr + rr * Math.cos(a * Math.PI / 2), y: rimY + rr - rr * Math.sin(a * Math.PI / 2) });
  outer.push({ r: Rb - rr, y: rimY, nr: 0.2, ny: -0.98 });
  const rimFace = [{ r: Rb - rr, y: rimY, nr: 0, ny: -1 }, { r: Ri, y: rimY, nr: 0, ny: -1 }];
  const inner = [{ r: Ri, y: rimY, nr: -1, ny: 0 }, ...sphereArc(Ri, Math.PI / 2, 0, dome, true)];
  const topParts = [latheStrips(withInner ? [outer, rimFace, inner] : [outer, rimFace], radial)];

  // ---- bottom half ----
  const yB0 = rimY - 0.00005 * k;               // shoulder hides just under the top's rim face
  const lipInnerR = Math.sqrt(Rbi * Rbi - lipTop * lipTop);
  const lipOuterR = Math.sqrt(RL * RL - lipTop * lipTop);
  const lt = lipOuterR - lipInnerR;
  const bowl = sphereArc(Rbi, Math.PI, Math.acos(lipTop / Rbi), dome, true);
  bowl.push(
    { r: lipInnerR + 0.15 * lt, y: lipTop + 0.00025 * k },
    { r: lipInnerR + 0.5 * lt, y: lipTop + 0.00036 * k },
    { r: lipInnerR + 0.85 * lt, y: lipTop + 0.00025 * k },
  );
  const aL0 = Math.acos(lipTop / RL), aL1 = Math.acos(yB0 / RL);
  bowl.push(...sphereArc(RL, aL0, aL1, lip));
  const rsB = Math.sqrt(R * R - yB0 * yB0);
  const shoulder = [{ r: Math.sqrt(RL * RL - yB0 * yB0), y: yB0, nr: 0, ny: 1 }, { r: rsB, y: yB0, nr: 0, ny: 1 }];
  const outerB = sphereArc(R, Math.acos(yB0 / R), Math.PI, dome);
  const bottomParts = [latheStrips([bowl, shoulder, outerB], radial)];

  // ---- grip tabs (two per half, at ±X; aligned when the capsule is closed) ----
  for (const phi of [Math.PI / 2, -Math.PI / 2]) {
    topParts.push(tabGeometry(0.0009 * k, (sw * 0.5) * 0.92, 0.003 * k, Rb - 0.0003 * k, (beadTop + rimY) / 2, phi, tab));
    bottomParts.push(tabGeometry(0.0007 * k, 0.0011 * k, 0.0027 * k, R - 0.0002 * k, yB0 - 0.0019 * k, phi, tab));
  }
  const top = mergeGeometries(topParts);
  const bottom = mergeGeometries(bottomParts);
  for (const g of [...topParts, ...bottomParts]) g.dispose();
  top.computeBoundingSphere(); bottom.computeBoundingSphere();
  // photoreal r3: one all-zero relative morph target. It moves nothing; its per-object influence is the only
  // per-draw channel three uploads for objects that share a material, and carries the capsule's row in the
  // per-capsule data texture (capsuleR3Patch / game/capsuleView.js). Influence 0 = no row (reveal, thumbnails).
  for (const g of [top, bottom]) {
    g.morphAttributes.position = [new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3)];
    g.morphTargetsRelative = true;
  }
  // look v2: both halves in one geometry, for the one-material finishes (gloss, metal, glitter, pearl ≈ 2/3 of the pile):
  // one draw call instead of two while the capsule is closed (createCapsuleMesh → split() before it opens)
  const whole = mergeGeometries([top, bottom]);
  whole.computeBoundingSphere();

  // ---- folded paper insert (a V-folded slip resting in the bowl) ----
  const W = 0.030 * k, H = 0.018 * k, fold = THREE.MathUtils.degToRad(28);
  const paper = new THREE.PlaneGeometry(W, H, 6, 1);
  const pp = paper.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i);
    pp.setXYZ(i, x * Math.cos(fold), Math.abs(x) * Math.sin(fold), pp.getY(i)); // lie flat (XZ), V-fold along Z
  }
  paper.computeVertexNormals();
  paper.translate(0, -0.0058 * k, 0);
  paper.rotateY(0.6);

  return { top, bottom, whole, paper, toys: toyGeometries(R) };   // look v2: + whole, toys (clear finish)
}

/**
 * look v2: the claw's capsule toys (claw/scene/balls-visual.js: bear, star, duck), scaled into a capsule of radius R:
 * standing just below the seam so they sit in the clear top half, like the claw's.
 */
function toyGeometries(R) {
  const bearParts = [new THREE.SphereGeometry(0.34, 14, 10)];
  for (const s of [-1, 1]) { const ear = new THREE.SphereGeometry(0.13, 8, 6); ear.translate(s * 0.25, 0.25, 0); bearParts.push(ear); }
  const snout = new THREE.SphereGeometry(0.12, 8, 6); snout.scale(1, 0.8, 0.7); snout.translate(0, -0.08, 0.28); bearParts.push(snout);
  const bear = mergeGeometries(bearParts.map((g) => g.toNonIndexed()));
  bear.translate(0, 0.38, 0);
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 0.42 : 0.19, a = Math.PI / 2 + (i * Math.PI) / 5;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r); else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const star = new THREE.ExtrudeGeometry(starShape, { depth: 0.14, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 2 });
  star.center(); star.translate(0, 0.42, 0);
  const dBody = new THREE.SphereGeometry(0.3, 12, 8); dBody.scale(1.15, 0.85, 1);
  const dHead = new THREE.SphereGeometry(0.19, 10, 8); dHead.translate(0.18, 0.3, 0);
  const beak = new THREE.ConeGeometry(0.07, 0.16, 8); beak.rotateZ(-Math.PI / 2); beak.translate(0.42, 0.28, 0);
  const duck = mergeGeometries([dBody, dHead, beak].map((g) => g.toNonIndexed()));
  duck.translate(0, 0.3, 0);
  const out = [bear, star, duck];
  for (const g of out) {
    for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
    g.scale(R * 0.85, R * 0.85, R * 0.85);
    g.translate(0, -0.15 * R, 0);
    g.computeBoundingSphere();
  }
  return out;
}

function getGeometries(radius, detail) {
  const key = `${radius.toFixed(5)}|${detail}`;
  let g = geoCache.get(key);
  if (!g) { g = buildGeometries(radius, detail); geoCache.set(key, g); }
  return g;
}

// ── materials ───────────────────────────────────────────────────────────────
const matCache = new Map();

/**
 * photoreal r3 (judges: "identical '| |' highlight on every capsule", "no darkening where capsules touch"): per-capsule
 * data texture (CAPSULE_DATA_W texels per row, one row per capsule, written by game/capsuleView.js):
 *   texel 0–3  neighbour spheres (world centre xyz, world radius; w = 0 unused)
 *   texel 4    look v2: the globe's cap light — world position xyz, w gain (0 = off)
 *   texel 5    look v2: cap light colour rgb, w softening radius² (world)
 *   texel 6    rgb colour multiplier (per-capsule hue / value jitter), a specular (reflection) multiplier
 *   texel 7    x roughness offset, y clear-coat roughness offset, z world y of the wheel floor, w world radius
 * The shader then, per capsule:
 *   - analytic sphere occlusion from its neighbours (cos-weighted solid angle, as photo/contactAO.js) on the indirect
 *     light and, half strength, on the direct light → dark contact crevices between capsules;
 *   - SPECULAR occlusion: a neighbour that sits in the reflection direction blocks the env reflection there, so the
 *     softbox glint survives only on capsules whose up-left front is free → highlights differ by position in the pile;
 *   - occlusion from the wheel floor under the bottom row;
 *   - roughness / coat roughness offsets and the colour multiplier;
 *   - look v2: the CAP LIGHT, a soft point light under the globe's lid (1 / (d² + r²) falloff): the top of the pile
 *     glows, the bottom recedes, each capsule gets a lit top and a dark underside — the claw's ceiling-LED look.
 *     Evaluated with three's own RE_Direct (diffuse, sheen, clear coat), its specular × capLightSpec.
 * The row index arrives through the capsule's morph influence (see buildGeometries). Shared uniforms: every capsule
 * mesh sets capData to its own view's texture in onBeforeRender (several embeds on a page share the materials).
 */
export const CAPSULE_DATA_W = 8;
const blankData = new THREE.DataTexture(new Float32Array(CAPSULE_DATA_W * 4), CAPSULE_DATA_W, 1, THREE.RGBAFormat, THREE.FloatType);
blankData.needsUpdate = true;
export const CAPSULE_R3 = {
  capData: { value: blankData },
  capAoK: { value: 3.8 },        // neighbour occlusion strength (look v2: 2.0 → 2.5, deeper crevices as in the claw pile;
                                 //   look v2 r2: → 3.8, taste panel: the claw pile is 34–39 % near-black, the gacha 12–15 %)
  capEnvDiffuse: { value: 0.48 }, // look v2: env (ambient) diffuse on the capsules — the cap light shapes them, the
                                  //   undersides fall off into the dark like the claw balls under their ceiling LED (r2: .75 → .48)
  capSpecK: { value: 0.8 },     // look v2: 0.9 → 0.6 — how much a neighbour in the reflection direction blocks the env reflection
                                //   (r2: → 0.8, the buried rows lose their glints: dark gaps between the lit tops)
  capFloorK: { value: 0.55 },   // wheel-floor occlusion under the bottom row
  capLightSpec: { value: 0.85 }, // look v2: specular (base + clear coat) of the cap light (its diffuse is always 1) …
  capLightRough: { value: 0.2 },  // … evaluated at roughness ≥ this (r2: .5 / .45 → .85 / .2, taste panel: "crisp claw-style
                                  //   highlights, today capped into a soft sheen": one tight glint per capsule top; the
                                  //   window-shaped one is the cap-LED card in the env, render/photoProfile.js CAPSULE_CARDS)
  capLightMax: { value: 3.0 },  // look v2: irradiance ceiling of the cap light — the capsule right under it blew out to a
                                //   blooming white disc (live Cherry Pop: the pile top sits ~5 cm from the light)
  capSpecMax: { value: 1.15 },  // look v2: per-term ceiling on the capsule reflections — under the bloom threshold
                                //   (arcade 1.5): metal capsules mirroring the cap LED grew halos (r2: .85 → 1.15, still < 1.5)
};
function capsuleR3Patch(m) {
  chainPatch(m, 'capsule-r3', () => '2', (sh) => {   // look v2: key 1 → 2 (cap light)
    Object.assign(sh.uniforms, CAPSULE_R3);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nflat varying float vCapIdx;\nvarying vec3 vCapW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
	vCapW = (modelMatrix * vec4(transformed, 1.0)).xyz;
#ifdef USE_MORPHTARGETS
	vCapIdx = morphTargetInfluences[0];
#else
	vCapIdx = 0.0;
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
flat varying float vCapIdx; varying vec3 vCapW;
uniform highp sampler2D capData; uniform float capAoK; uniform float capSpecK; uniform float capFloorK;
uniform float capLightSpec; uniform float capLightRough; uniform float capLightMax; uniform float capSpecMax; uniform float capEnvDiffuse;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
int capRow = int(vCapIdx + 0.5) - 1;
vec4 capM = vec4(0.0), capT = vec4(1.0);
if (capRow >= 0) {
  capM = texelFetch(capData, ivec2(7, capRow), 0);
  capT = texelFetch(capData, ivec2(6, capRow), 0);
  diffuseColor.rgb *= capT.rgb;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + capM.x, 0.03, 1.0);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
material.clearcoatRoughness = clamp(material.clearcoatRoughness + capM.y, 0.0525, 1.0);
#endif`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
if (capRow >= 0) {
  vec3 cN = inverseTransformDirection(normal, viewMatrix);
  vec3 cR = reflect(-normalize(cameraPosition - vCapW), cN);
  float cAo = 1.0, cSo = 1.0;
  for (int i = 0; i < 4; i++) {
    vec4 s = texelFetch(capData, ivec2(i, capRow), 0);
    if (s.w <= 0.0) continue;
    vec3 d = s.xyz - vCapW;
    float l2 = dot(d, d);
    float l = sqrt(l2);
    vec3 dn = d / l;
    cAo *= 1.0 - clamp(clamp(dot(cN, dn), 0.0, 1.0) * (s.w * s.w) / l2 * capAoK, 0.0, 0.92);
    float sA = clamp(s.w / l, 0.0, 1.0);
    float cA = sqrt(1.0 - sA * sA);
    cSo *= 1.0 - capSpecK * smoothstep(cA - 0.10, cA + 0.06, dot(cR, dn));
  }
  cAo *= 1.0 - capFloorK * clamp(-cN.y, 0.0, 1.0) * (1.0 - smoothstep(0.0, capM.w * 1.3, vCapW.y - capM.z));
#ifdef CAP_AO_OUT
  capAoOut = cAo; // look v3: exported for the soft finishes' jelly glow (photo/finish.js), only when it declares it
#endif
  vec4 cL0 = texelFetch(capData, ivec2(4, capRow), 0);
  if (cL0.w > 0.0) {
    vec4 cL1 = texelFetch(capData, ivec2(5, capRow), 0);
    vec3 cLv = (viewMatrix * vec4(cL0.xyz, 1.0)).xyz - geometryPosition;
    float cL2 = max(dot(cLv, cLv), 1e-6);
    IncidentLight cLi;
    cLi.direction = cLv * inversesqrt(cL2);
    cLi.color = cL1.rgb * min(cL0.w / (cL2 + cL1.w), capLightMax);
    cLi.visible = true;
    ReflectedLight cLr = ReflectedLight(vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));
    PhysicalMaterial cLm = material;
    cLm.roughness = max(cLm.roughness, capLightRough);
#ifdef USE_CLEARCOAT
    cLm.clearcoatRoughness = max(cLm.clearcoatRoughness, capLightRough);
    vec3 cCc0 = clearcoatSpecularDirect;
#endif
    RE_Direct(cLi, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, cLm, cLr);
    reflectedLight.directDiffuse += cLr.directDiffuse;
    reflectedLight.directSpecular += min(cLr.directSpecular * capLightSpec, vec3(capSpecMax * 0.5));
#ifdef USE_CLEARCOAT
    clearcoatSpecularDirect = cCc0 + min((clearcoatSpecularDirect - cCc0) * capLightSpec, vec3(capSpecMax * 0.5));
#endif
  }
  reflectedLight.indirectDiffuse *= cAo * capEnvDiffuse;
  cSo *= capT.a;
  reflectedLight.indirectSpecular = min(reflectedLight.indirectSpecular * cSo * mix(1.0, cAo, 0.5), vec3(capSpecMax));
  reflectedLight.directDiffuse *= mix(1.0, cAo, 0.8);
  reflectedLight.directSpecular *= mix(1.0, cSo, 0.6);
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect = min(clearcoatSpecularIndirect * cSo * mix(1.0, cAo, 0.5), vec3(capSpecMax));
  clearcoatSpecularDirect *= mix(1.0, cSo, 0.6);
#endif
}`);
  });
  return m;
}

// Look preset ('candy' in the embed). look v2: kept for the API; the finishes below replace both presets.
let LOOK = 'clear';
export function setCapsuleLook(name) { LOOK = name === 'candy' ? 'candy' : 'clear'; }
export function getCapsuleLook() { return LOOK; }

/**
 * photoreal fix round 2 had 3 material copies per colour with jittered gloss. look v2: 1 — the per-capsule roughness /
 * coat roughness offsets of the data texture (texel 7) vary the gloss per capsule, without extra materials.
 */
export const GLOSS_VARIANTS = 1;

// ── look v2: finishes ───────────────────────────────────────────────────────
export const FINISHES = ['gloss', 'twoTone', 'clear', 'metal', 'glitter', 'pearl'];
/** look v2 tunables (claw/scene/balls-visual.js values, then tuned on the gacha close-ups). */
export const LOOK2 = {
  sat: 1.2,           // saturation gain on the palette, sRGB HSL (the claw cut it 10 %; ACES already rolls saturated brights
                      // off; r2: 1.12 linear-HSL → 1.2 sRGB-HSL)
  lumMax: 0.72,       // linear luminance cap of opaque plastic (white plastic ≈ 0.6: whiter tops clip under the cap light)
  // look v2 r2 (owner: "the gacha balls are all dull and unremarkable"; taste panel: Cherry Pop is 31 % white / pastel
  // pixels, the claw refs 15–19 %): pastels become candy — sRGB lightness above candyL is compressed by candyK (baby blue
  // #8ecae6 → sky blue, mint → jade, lilac → violet); greys / white (saturation < 0.12) keep their lightness
  candyL: 0.6, candyK: 0.4,
  gloss: { roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03 },
  metal: { roughness: 0.12, clearcoat: 0.4, clearcoatRoughness: 0.05, minL: 0.45 },
  glitter: { roughness: 0.25, metalness: 0.9, normal: 0.5, iridescence: 0.12 },   // r2: normal .6 → .5 (finer flakes)
  pearl: { roughness: 0.22, metalness: 0.15, iridescence: 1, sheen: 1 },
  shell: { opacity: 0.34, whiten: 0.25, roughness: 0.06 },
  toy: { roughness: 0.45 },
};
const WHITE = new THREE.Color(1, 1, 1);

/** Palette colour → juicy plastic albedo: + saturation, pastels → candy (look v2 r2), luminance capped. */
function juicy(hex, lumMax = LOOK2.lumMax) {
  const c = new THREE.Color(hex);
  const hsl = c.getHSL({}, THREE.SRGBColorSpace);
  const l = hsl.s >= 0.12 && hsl.l > LOOK2.candyL ? LOOK2.candyL + (hsl.l - LOOK2.candyL) * LOOK2.candyK : hsl.l;
  c.setHSL(hsl.h, Math.min(1, hsl.s * LOOK2.sat), l, THREE.SRGBColorSpace);
  const lum = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  if (lum > lumMax) c.multiplyScalar(lumMax / lum);
  return c;
}

/**
 * look v3 polish: a TONAL palette (dev ?theme= / ?mono=: a shade ladder of one hue, pearl → deep) keeps its steps as
 * they are — juicy() squeezed every pale step into lightness .6–.76, so a bubblegum pile read as one hot pink with grey
 * whites. Only the luminance cap (white plastic under the cap light), a little higher for the pale steps.
 */
function tonalColor(hex, lumMax = LOOK2.lumMax) {
  const c = new THREE.Color(hex);
  const lum = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  if (lum > lumMax) c.multiplyScalar(lumMax / lum);
  return c;
}

function cached(key, make, r3 = true) {
  let m = matCache.get(key);
  if (!m) {
    m = make();
    if (r3) capsuleR3Patch(m);   // photoreal r3 data (+ look v2 cap light)
    matCache.set(key, m);
  }
  return m;
}

let flakeTex = null;
/**
 * look v2: glitter flakes — the claw's flake normal map (claw/scene/photoDetail.js flakeNormalTexture: Voronoi flakes,
 * one tilted normal per cell, most near the surface normal), built as a 256² DataTexture (no canvas).
 */
function flakeNormalTexture() {
  if (flakeTex) return flakeTex;
  const N = 256, CELL = 5, G = Math.ceil(N / CELL);
  let s = 9157;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sx = new Float32Array(G * G), sy = new Float32Array(G * G), nx = new Float32Array(G * G), ny = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) {
    sx[i] = ((i % G) + 0.15 + rnd() * 0.7) * CELL;
    sy[i] = (Math.floor(i / G) + 0.15 + rnd() * 0.7) * CELL;
    const a = rnd() * Math.PI * 2, t = Math.pow(rnd(), 1.6) * 0.75;
    nx[i] = Math.cos(a) * t; ny[i] = Math.sin(a) * t;
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    const gy = Math.floor(y / CELL);
    for (let x = 0; x < N; x++) {
      const gx = Math.floor(x / CELL);
      let best = 1e9, bi = 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const i = ((gy + oy + G) % G) * G + ((gx + ox + G) % G);
        let dx = sx[i] - x, dy = sy[i] - y;
        if (dx > N / 2) dx -= N; else if (dx < -N / 2) dx += N;
        if (dy > N / 2) dy -= N; else if (dy < -N / 2) dy += N;
        const d = dx * dx + dy * dy;
        if (d < best) { best = d; bi = i; }
      }
      const o = (y * N + x) * 4;
      data[o] = (nx[bi] * 0.5 + 0.5) * 255;
      data[o + 1] = (ny[bi] * 0.5 + 0.5) * 255;
      data[o + 2] = (Math.sqrt(Math.max(0.05, 1 - nx[bi] * nx[bi] - ny[bi] * ny[bi])) * 0.5 + 0.5) * 255;
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 5);  // claw: (4, 2) on a sphere UV; the lathed halves map v per strip → finer here (look v2 r2: 6×3 →
                        // 10×5: in the globe close-up the capsules are 2× bigger on screen and the flakes read as crumpled foil)
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  flakeTex = t;
  return t;
}

/** Glossy solid plastic (gloss / twoTone halves, the clear capsule's bottom). */
export function glossMaterial(hex, tonal = false) {   // look v3 polish: + tonal
  const G = LOOK2.gloss;
  return cached((tonal ? 'glossT|' : 'gloss|') + hex, () => new THREE.MeshPhysicalMaterial({
    name: 'capsuleGloss', color: tonal ? tonalColor(hex) : juicy(hex), roughness: G.roughness, clearcoat: G.clearcoat, clearcoatRoughness: G.clearcoatRoughness, envMapIntensity: 1,
  }));
}
/** Mirror metal in the palette colour (claw metal(): a metal's colour is its reflectance → lightness ≥ minL). */
function metalMaterial(hex) {
  const M = LOOK2.metal;
  return cached('metal|' + hex, () => {
    const c = new THREE.Color(hex), hsl = c.getHSL({});
    c.setHSL(hsl.h, Math.min(1, hsl.s * 0.9), Math.max(M.minL, hsl.l));
    return new THREE.MeshPhysicalMaterial({ name: 'capsuleMetal', color: c, metalness: 1, roughness: M.roughness, clearcoat: M.clearcoat, clearcoatRoughness: M.clearcoatRoughness, envMapIntensity: 1 });
  });
}
/** Metallic flakes under a clear coat (claw glitter, photoreal fix round 2 version). */
function glitterMaterial(hex) {
  const L = LOOK2.glitter;
  return cached('glitter|' + hex, () => new THREE.MeshPhysicalMaterial({
    name: 'capsuleGlitter', color: juicy(hex, 0.8), metalness: L.metalness, roughness: L.roughness,
    normalMap: flakeNormalTexture(), normalScale: new THREE.Vector2(L.normal, L.normal),
    clearcoat: 1, clearcoatRoughness: 0.03, iridescence: L.iridescence, iridescenceIOR: 1.6, iridescenceThicknessMinimum: 250, iridescenceThicknessMaximum: 650,   // look v2 r2: r187 names (the Range alias warned)
  }));
}
/** Pearlescent plastic (claw pearl()). */
function pearlMaterial(hex) {
  const P = LOOK2.pearl;
  return cached('pearl|' + hex, () => new THREE.MeshPhysicalMaterial({
    name: 'capsulePearl', color: juicy(hex), metalness: P.metalness, roughness: P.roughness, clearcoat: 1, clearcoatRoughness: 0.05,
    iridescence: P.iridescence, iridescenceIOR: 1.35, iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 520,
    sheen: P.sheen, sheenColor: new THREE.Color(1, 0.9, 1), sheenRoughness: 0.35,
  }));
}
/**
 * Clear tinted shell (claw capsuleShell): premultiplied blending — the diffuse tint is × opacity, the reflections stay
 * full strength. DoubleSide: three draws the inner wall first, then the outer one.
 */
function shellMaterial(hex) {
  const S = LOOK2.shell;
  return cached('shell|' + hex, () => {
    const m = new THREE.MeshPhysicalMaterial({
      name: 'capsuleShell', color: new THREE.Color(hex).lerp(WHITE, S.whiten).multiplyScalar(S.opacity),
      roughness: S.roughness, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.3,
      transparent: true, opacity: S.opacity, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    // linear output, as the globe's reflection layer (machine/glass.js): on the low tier (no post, straight to the sRGB
    // screen) the encode before the premultiplied blend lifted the faint tint ~3× and the shells glowed milky white.
    // With post (a linear render target) three applies neither chunk anyway.
    chainPatch(m, 'capsule-shell-linear', () => '1', (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', '').replace('#include <colorspace_fragment>', '');
    });
    return m;
  });
}
/** The toy inside a clear capsule (no capsule data: it has no morph row). */
function toyMaterial(hex) {
  return cached('toy|' + hex, () => new THREE.MeshStandardMaterial({ name: 'capsuleToy', color: juicy(hex), roughness: LOOK2.toy.roughness }), false);
}

/**
 * look v2 r2: the deep shade of a palette colour (same hue, sRGB lightness × 0.45, a touch more saturation) for the
 * bottom half of a two-tone capsule — the claw pile's light / dark split instead of a cream half. null for greys / white
 * (no hue to deepen).
 */
export function deepShade(hex) {
  const c = new THREE.Color(hex), hsl = c.getHSL({}, THREE.SRGBColorSpace);
  if (hsl.s < 0.12) return null;
  c.setHSL(hsl.h, Math.min(1, hsl.s * 1.1), hsl.l * 0.45, THREE.SRGBColorSpace);
  return '#' + c.getHexString(THREE.SRGBColorSpace);
}

/** look v2: top / bottom materials of a finish (colours from the host palette picker). */
export function finishMaterials(finish, top, bottom, tonal = false) {   // look v3 polish: + tonal (gloss halves)
  switch (finish) {
    case 'gloss': { const m = glossMaterial(top, tonal); return { top: m, bottom: m }; }
    case 'clear': return { top: shellMaterial(top), bottom: glossMaterial(bottom, tonal) };   // top = the shell's tint
    case 'metal': { const m = metalMaterial(top); return { top: m, bottom: m }; }
    case 'glitter': { const m = glitterMaterial(top); return { top: m, bottom: m }; }
    case 'pearl': { const m = pearlMaterial(top); return { top: m, bottom: m }; }
    default: return { top: glossMaterial(top, tonal), bottom: glossMaterial(bottom, tonal) };   // twoTone
  }
}

/**
 * look v3 polish: the DARK ACCENT of a soft look (judges: "the soft finishes have no darks, the pile reads flat next to
 * the claw refs, whose black-mirror balls make the depth"): the soft capsules that were mirror metal take the black-cherry
 * shade of their colour — same hue, HSL lightness .2, a touch more saturation (bubblegum raspberry #b8185e → #5c0c2f);
 * a tonal palette passes its deepest step for every capsule (embed/style.js paletteColorsFor → colors.accent).
 * Greys / white (no hue) → a warm charcoal.
 */
export function accentShade(hex) {
  const c = new THREE.Color(hex), hsl = c.getHSL({}, THREE.SRGBColorSpace);
  if (hsl.s < 0.12) return '#2b2630';
  c.setHSL(hsl.h, Math.min(0.85, hsl.s * 1.1), Math.min(hsl.l, 0.2), THREE.SRGBColorSpace);   // s ≤ .85: a full-saturation dark pink reads pure red
  return '#' + c.getHexString(THREE.SRGBColorSpace);
}
// ── look v3: soft look finishes ──────────────────────────────────────────────
// Owner: "balls with a softer glow instead of everything reflecting in them". With a soft look every capsule is soft
// plastic in its palette colour(s): gloss / twoTone keep their colours, metal / glitter / pearl become one-colour soft
// capsules (game/capsuleView.js finishOf remaps them), the clear half becomes frosted (satin / pastel) or jelly tinted
// translucent plastic (a white "clear" shell takes a light tint of its bottom). Same material names as the gloss / shell
// materials, so render/photoProfile.js gives them the same imperfection layer.
/** look v3: per-finish overrides of photo/finish.js SOFT_FINISH for the capsules (jelly: the capsule env's cap-LED card is
 *  much brighter than the claw's probe, the full glow read as LED balls). */
// look v3 polish (judges: "the lower half of every satin capsule goes dull maroon / grey: the only light is the cap light
// above"): satin wraps the cap light further round (wrap .2 → .35), the grazing glaze is lighter (.85 → .7) and a weak
// bounce from the pile below fills the undersides in the capsule's own colour (photo/finish.js bfBounce). (graze .5 /
// wrap .4 / bounce .22 lifted them too far: flat, chalky capsules)
export const SOFT_TUNE = { satin: { wrap: 0.35, graze: 0.7, bounce: 0.18 }, pastel: { bounce: 0.12 }, jelly: { trans: 1.0, core: 0.4, glowMax: 0.8 } };
/** look v3 polish: luminance cap of the pale soft halves (white / pearl read putty-grey at .72: white plastic is ≈ .8). */
const SOFT_LUM_MAX = 0.8;
/** look v3: palette colour → soft albedo: satin / jelly start from the juicy plastic colour, pastel from the raw one. */
function softColor(hex, look, tonal = false) {   // look v3 polish: + tonal (the raw shade ladder, see tonalColor)
  const base = tonal || look === 'pastel' || chromaWeight(hex) < 0.5 ? new THREE.Color(hex) : juicy(hex);   // neutrals (cream) stay neutral
  const c = finishColor('#' + base.getHexString(), look);
  const lum = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
  const max = tonal || chromaWeight(hex) < 0.5 ? SOFT_LUM_MAX : LOOK2.lumMax;   // look v3 polish: pale / white halves
  if (lum > max) c.multiplyScalar(max / lum);
  return c;
}
/** look v3: soft solid half (both halves of gloss / twoTone, the bottom of a clear capsule). */
export function softMaterial(look, hex, tonal = false) {   // look v3 polish: + tonal
  return cached(`soft|${look}|${tonal ? 't' : ''}|${hex}`, () => new SoftFinishMaterial({ name: 'capsuleGloss', ...softParams(look, softColor(hex, look, tonal)) }, look, SOFT_TUNE[look]));
}
/** look v3: the clear half as soft translucent plastic (premultiplied + linear output, as shellMaterial). */
function softShellMaterial(look, hex) {
  const S = SOFT_FINISH[look].shell;
  return cached(`softShell|${look}|${hex}`, () => {
    const m = new SoftFinishMaterial({
      name: 'capsuleShell', color: finishColor(hex, look).lerp(WHITE, S.whiten).multiplyScalar(S.opacity),
      roughness: S.roughness, metalness: 0, specularIntensity: S.spec, transparent: true, opacity: S.opacity, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }, look, SOFT_TUNE[look]);
    chainPatch(m, 'capsule-shell-linear', () => '1', (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', '').replace('#include <colorspace_fragment>', '');
    });
    return m;
  });
}
/** look v3: top / bottom materials of a capsule finish under a soft look. */
export function softFinishMaterials(look, finish, top, bottom, tonal = false) {   // look v3 polish: + tonal
  switch (finish) {
    case 'clear': {
      // a white (clear) shell takes a light tint of its bottom colour: frosted, not grey
      const tint = /^#?f{6}$/i.test(top) ? '#' + new THREE.Color(bottom).lerp(WHITE, 0.55).getHexString() : top;
      return { top: softShellMaterial(look, tint), bottom: softMaterial(look, bottom, tonal) };
    }
    case 'twoTone': return { top: softMaterial(look, top, tonal), bottom: softMaterial(look, bottom, tonal) };
    default: { const m = softMaterial(look, top, tonal); return { top: m, bottom: m }; }
  }
}

/** Backwards-compatible getters (two-tone halves). */
export function getTopMaterial(hex) { return glossMaterial(hex); }
export function getBottomMaterial(hex) { return glossMaterial(hex); }

let paperTex = null;
function makePaperTexture() {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 160;
  const g = cv.getContext('2d');
  // soft pastel print: reads as "a folded leaflet" through tinted plastic without dark blotches
  g.fillStyle = '#f7f2e7'; g.fillRect(0, 0, 256, 160);
  g.fillStyle = '#f6b3a8'; g.fillRect(0, 0, 256, 26);
  g.fillStyle = '#fbe39a'; g.fillRect(0, 26, 256, 5);
  g.fillStyle = '#d9d2c6';
  for (let y = 46; y < 150; y += 12) g.fillRect(14, y, 110 + ((y * 37) % 80), 4);
  g.fillStyle = '#b9dcf5'; g.beginPath(); g.arc(205, 98, 28, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fbe39a'; g.beginPath(); g.arc(205, 98, 12, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
export function getPaperMaterial() {
  let m = matCache.get('paper');
  if (!m) {
    paperTex ??= makePaperTexture();
    m = new THREE.MeshStandardMaterial({ name: 'capsulePaper', map: paperTex, roughness: 0.85, side: THREE.DoubleSide });
    matCache.set('paper', m);
  }
  return m;
}

// ── public API ──────────────────────────────────────────────────────────────

/**
 * Build one capsule. Geometry/materials are shared — never dispose them per capsule
 * (use disposeCapsuleCache() on teardown).
 * @param {{top:string, bottom:string, finish?:string, toy?:string|null, toyShape?:number, radius?:number, detail?:'low'|'medium'|'high', insert?:boolean, castShadow?:boolean}} opts
 *   insert defaults to true only for detail 'high' (the slip is invisible at machine scale).
 *   look v2: finish (FINISHES, default 'twoTone'); toy = toy colour for the 'clear' finish (null: none), toyShape 0–2.
 */
export function createCapsuleMesh({ top, bottom, finish = 'twoTone', toy = null, toyShape = 0, radius = CAPSULE.radius, detail = 'medium', insert = detail === 'high', castShadow = true, lookFinish = 'current', tonal = false } = {}) {   // look v2: + finish, toy; look v3: + lookFinish; look v3 polish: + tonal
  top ??= CAPSULE_PALETTE[0].top; bottom ??= CAPSULE_PALETTE[0].bottom;
  if (!FINISHES.includes(finish)) finish = 'twoTone';
  const geos = getGeometries(radius, detail);
  const group = new THREE.Group();
  group.name = 'capsule';

  const mats = isSoftFinish(lookFinish) ? softFinishMaterials(lookFinish, finish, top, bottom, tonal) : finishMaterials(finish, top, bottom, tonal);   // look v2; look v3: soft look (+ tonal)
  const topHalf = new THREE.Mesh(geos.top, mats.top);
  topHalf.name = 'capsuleTop';
  const bottomHalf = new THREE.Mesh(geos.bottom, mats.bottom);
  bottomHalf.name = 'capsuleBottom';
  for (const m of [topHalf, bottomHalf]) { m.castShadow = castShadow; m.receiveShadow = true; }
  topHalf.castShadow = castShadow && finish !== 'clear';   // look v2: the clear shell lets the light through
  // look v2: one-material finishes draw both halves as ONE mesh until something needs the halves (split())
  let whole = null;
  if (mats.top === mats.bottom) {
    whole = new THREE.Mesh(geos.whole, mats.top);
    whole.name = 'capsuleWhole';
    whole.castShadow = castShadow; whole.receiveShadow = true;
    whole.userData.capsuleRoot = group;
    group.add(whole);
  } else group.add(bottomHalf, topHalf);
  const split = () => {
    if (!whole) return;
    whole.removeFromParent();
    whole = null;
    group.add(bottomHalf, topHalf);
  };
  // look v2: the toy rides in the bottom half (it leaves with it when the reveal pops the capsule open)
  let toyMesh = null;
  if (finish === 'clear' && toy) {
    toyMesh = new THREE.Mesh(geos.toys[Math.abs(toyShape | 0) % geos.toys.length], toyMaterial(toy));
    toyMesh.name = 'capsuleToy';
    toyMesh.rotation.y = (toyShape * 2.39996) % (Math.PI * 2);
    toyMesh.castShadow = false; toyMesh.receiveShadow = true;
    bottomHalf.add(toyMesh);
  }

  let paper = null;
  const setInsert = (on) => {
    if (on) split();   // look v2: the slip lives in the bottom half
    if (on && !paper) {
      paper = new THREE.Mesh(getGeometries(radius, 'high').paper, getPaperMaterial());
      paper.name = 'capsulePaper';
      bottomHalf.add(paper);                     // the slip stays in the bottom half when opened
    } else if (!on && paper) { paper.removeFromParent(); paper = null; }
  };
  setInsert(insert && !toyMesh);

  const api = {
    group, topHalf, bottomHalf,
    get insert() { return paper; },
    get toy() { return toyMesh; },
    /** look v2: every mesh that may draw this capsule (the merged one while closed, then the halves). */
    meshes: whole ? [whole, topHalf, bottomHalf] : [topHalf, bottomHalf],
    /** look v2: show the two halves instead of the merged closed capsule (before animating them; idempotent). */
    split,
    colors: { top, bottom }, finish, radius, detail,
    /** Swap to another tessellation (shared, cached). The reveal upgrades its capsule to 'high'. */
    setDetail(d, { insert: ins = d === 'high' } = {}) {
      if (!DETAIL[d]) return;
      const g = getGeometries(radius, d);
      topHalf.geometry = g.top; bottomHalf.geometry = g.bottom;
      if (whole) whole.geometry = g.whole;   // look v2
      api.detail = d;
      setInsert(ins && !toyMesh);
    },
    /**
     * t: 0 closed → 0.4 top twisted 90° → 1 top lifted off (pivot at the seam, local Y).
     * Purely visual; the reveal animates the halves itself.
     */
    setOpen(t) {
      split();   // look v2
      t = THREE.MathUtils.clamp(t, 0, 1);
      const tw = Math.min(1, t / 0.4);
      const lift = t <= 0.4 ? 0 : (t - 0.4) / 0.6;
      const e = lift * lift * (3 - 2 * lift);
      topHalf.position.set(e * radius * 0.45, e * radius * 1.35, 0);
      topHalf.rotation.set(0, (tw * tw * (3 - 2 * tw)) * Math.PI / 2 + e * 0.5, -e * 0.45);
    },
    /** Detach from the parent (shared resources are kept). */
    dispose() { group.removeFromParent(); },
  };
  group.userData.capsule = api;
  topHalf.userData.capsuleRoot = group;
  bottomHalf.userData.capsuleRoot = group;
  return api;
}

/** Random palette entry. rng: () → [0,1) (e.g. makeRng(seed)); defaults to Math.random. */
export function capsuleColors(rng = Math.random) {
  const i = Math.min(CAPSULE_PALETTE.length - 1, Math.floor(rng() * CAPSULE_PALETTE.length));
  return { top: CAPSULE_PALETTE[i].top, bottom: CAPSULE_PALETTE[i].bottom, index: i };
}

/** Pre-create every palette material (so the first frame with capsules doesn't stall on shader compile). */
export function warmCapsuleMaterials(lookFinish = 'current') {   // look v3: + lookFinish
  if (isSoftFinish(lookFinish)) for (const p of CAPSULE_PALETTE) for (const f of FINISHES) softFinishMaterials(lookFinish, f, p.top, p.bottom);   // look v3
  else for (const p of CAPSULE_PALETTE) for (const f of FINISHES) finishMaterials(f, p.top, p.bottom);   // look v2: × finishes
  toyMaterial(CAPSULE_PALETTE[0].bottom);
  getPaperMaterial();
  return [...matCache.values()];
}

/** Free all shared capsule geometries, materials and the paper texture. */
export function disposeCapsuleCache() {
  for (const g of geoCache.values()) { g.top.dispose(); g.bottom.dispose(); g.whole.dispose(); g.paper.dispose(); for (const t of g.toys) t.dispose(); }   // look v2: + whole, toys
  geoCache.clear();
  for (const m of matCache.values()) m.dispose();
  matCache.clear();
  paperTex?.dispose(); paperTex = null;
  flakeTex?.dispose(); flakeTex = null;   // look v2
}
