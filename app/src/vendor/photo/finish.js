// look v3 (new file): soft ball / capsule FINISHES shared by both machines — the owner: "balls with a softer glow
// instead of everything reflecting in them". Dev switch ?finish=current|satin|pastel|jelly (components/machines/embed.ts
// lookParams → each embed's `look.finish` / setLook({ finish })). 'current' is the shipped look and never touches this
// module (the claw's balls-visual.js and the gacha's capsuleMesh.js keep their own code paths for it).
//
//   satin   candy-satin plastic: roughness ≈ .4, weak blurred reflections (specularIntensity .5, env × .5), no clear coat,
//           a slight white sheen at grazing angles; the balls read by colour + one broad soft highlight
//   pastel  chalky soft candy: rough (.66), almost no reflection, velvet sheen, EON diffuse (diffuseRoughness), wrapped
//           diffuse light (the terminator rolls off gently), colours lifted / softened a little
//   jelly   translucent gummy candy: soft highlight (.3), deep saturated colour, a cheap fake subsurface — wrapped,
//           colour-tinted diffuse at the terminator plus an "inner glow": the env light arriving at the far side of the
//           ball (irradiance at −N) shows through its near side, so the lower half of a ball lit from above glows
//
// SoftFinishMaterial is a MeshPhysicalMaterial subclass that installs its shader patch in the constructor: the claw's
// photo look (claw/scene/photoLook.js) gives every ball its own material.clone(), and clone() keeps the class (→ the
// patch) but would drop an onBeforeCompile set on the instance. The patch is chain-safe (photo/patch.js chainPatch), its
// numbers live in per-material uniforms; the program key only says soft / jelly.
// Plain ES module: three only.
import * as THREE from 'three';
import { chainPatch } from './patch.js';

export const BALL_FINISHES = Object.freeze(['current', 'satin', 'pastel', 'jelly']);
/** A valid finish name or 'current' (unknown values never break a mount). */
export const normalizeFinish = (f) => (typeof f === 'string' && BALL_FINISHES.includes(f) ? f : 'current');
export const isSoftFinish = (f) => f === 'satin' || f === 'pastel' || f === 'jelly';

/**
 * Tunables per finish.
 *   roughness / spec (specularIntensity: F0 × spec, base layer) / sheen (weight) / sheenRough / sheenWhite (sheen colour:
 *   the ball colour → white) / diffuseRoughness (EON) / wrap (diffuse wrap of punctual lights, 0 = Lambert) / scatter
 *   (how much the wrapped band takes the ball's hue) / env (× indirect specular, after the lighting) / trans + core
 *   graze (glaze: punctual diffuse × (1 − graze · (1 − N·V)³)) / sheenMax (ceiling of the sheen terms: bright grazing rims bloomed) / diffuse (× surface diffuse: a jelly scatters inside)
 *   trans + core (jelly inner glow: light from the far side, light at the core) / glowMax (radiance ceiling of the glow,
 *   under the bloom threshold)
 *   colour: sat (× sRGB saturation), lift (sRGB lightness → 1 by this share), deepen (× lightness)
 *   shell: the clear half of a capsule (premultiplied): opacity, whiten (tint → white), roughness, spec
 */
export const SOFT_FINISH = {
  satin: {
    roughness: 0.3, spec: 0.9, sheen: 0.2, sheenRough: 0.5, sheenWhite: 0.5, diffuseRoughness: 0,
    wrap: 0.2, scatter: 0.25, env: 0.6, graze: 0.85, sheenMax: 0.25, diffuse: 1, trans: 0, core: 0, glowMax: 0,
    color: { sat: 1, lift: 0, deepen: 1 },
    shell: { opacity: 0.6, whiten: 0.3, roughness: 0.4, spec: 0.7 },
  },
  pastel: {
    roughness: 0.55, spec: 0.45, sheen: 0.6, sheenRough: 0.7, sheenWhite: 0.45, diffuseRoughness: 0.5,
    wrap: 0.5, scatter: 0.2, env: 0.35, graze: 0.85, sheenMax: 0.22, diffuse: 1, trans: 0, core: 0, glowMax: 0,
    color: { sat: 0.9, lift: 0.1, deepen: 1 },
    shell: { opacity: 0.68, whiten: 0.4, roughness: 0.55, spec: 0.45 },
  },
  jelly: {
    roughness: 0.2, spec: 0.8, sheen: 0.25, sheenRough: 0.45, sheenWhite: 0, diffuseRoughness: 0,
    wrap: 0.7, scatter: 0.85, env: 0.55, graze: 0.85, sheenMax: 0.3, diffuse: 0.55, trans: 1.7, core: 0.6, glowMax: 1.2,
    // look v3 polish (judges: "jelly shifts pink to crimson and violet to ultramarine, +.12–.17 saturation"): sat 1.15 → 1,
    // deepen .85 → .95 (the inner glow below keeps the hue too)
    color: { sat: 1, lift: 0, deepen: 0.95 },
    shell: { opacity: 0.5, whiten: 0.06, roughness: 0.25, spec: 0.8 },
  },
};

/** sRGB colour → the finish's albedo (linear THREE.Color). Greys / white keep their hue-less lightness. */
export function finishColor(hex, finish) {
  const c = new THREE.Color(hex);
  const F = SOFT_FINISH[finish];
  if (!F) return c;
  const hsl = c.getHSL({}, THREE.SRGBColorSpace);
  const { sat, lift, deepen } = F.color;
  // near-neutral colours (white, cream, grey) keep their tone: deepening / saturating a cream turned it tan
  const w = chromaWeight(hex);
  let l = hsl.l * (1 + (deepen - 1) * w);
  l += (1 - l) * lift;
  c.setHSL(hsl.h, Math.min(1, hsl.s * (1 + (sat - 1) * w)), Math.min(1, l), THREE.SRGBColorSpace);
  return c;
}

/** 0 for a near-neutral sRGB colour (max − min channel ≤ 0.05) → 1 for a chromatic one (≥ 0.16). */
export function chromaWeight(hex) {
  const c = new THREE.Color(hex).convertLinearToSRGB();
  const k = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  const t = Math.min(1, Math.max(0, (k - 0.05) / 0.11));
  return t * t * (3 - 2 * t);
}

/** Sheen colour of a finish for an albedo (linear): the colour itself (jelly) → white (satin / pastel). */
export function finishSheenColor(albedo, finish) {
  const F = SOFT_FINISH[finish] || SOFT_FINISH.satin;
  return albedo.clone().lerp(new THREE.Color(1, 1, 1), F.sheenWhite);
}

/**
 * MeshPhysicalMaterial params of an opaque soft solid (no clear coat: the claw's photo look leaves a sheen-without-coat
 * material's roughness alone, see claw/scene/photoLook.js patchBallMaterial).
 * @param {string} finish  'satin' | 'pastel' | 'jelly'
 * @param {THREE.Color} albedo  linear (finishColor())
 */
export function softParams(finish, albedo) {
  const F = SOFT_FINISH[finish] || SOFT_FINISH.satin;
  return {
    color: albedo, metalness: 0, roughness: F.roughness, specularIntensity: F.spec, clearcoat: 0,
    sheen: F.sheen, sheenRoughness: F.sheenRough, sheenColor: finishSheenColor(albedo, finish),
    diffuseRoughness: F.diffuseRoughness, envMapIntensity: 1,
  };
}

// RE_Direct_Physical (punctual lights only — incl. the gacha's cap light, which goes through RE_Direct; the claw's ceiling
// panel is a RectAreaLight):
//  - a glaze: the diffuse fades at grazing view angles, (1 − bfGraze · (1 − N·V)³), as under the shipped balls' clear
//    coat, and one light's diffuse radiance is capped at 0.9. Without it the hall's rim spots (behind the machine, intensity ≈ 22) lit the ball tops' silhouettes and the
//    bloom pass turned them into white halos;
//  - the wrapped diffuse band (wrap − Lambert ≥ 0), tinted towards the hue by bfScatter.
const DIRECT_LINE = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
const PARS = () => THREE.ShaderChunk.lights_physical_pars_fragment.replace(DIRECT_LINE, `{
		float bfNV = saturate( dot( geometryNormal, geometryViewDir ) );
		float bfG = 1.0 - bfGraze * pow( 1.0 - bfNV, 3.0 );
		reflectedLight.directDiffuse += min( irradiance * diffuseBRDF * ( 1.0 - F ) * bfG, vec3( 0.9 ) );
		float bfNL = dot( geometryNormal, directLight.direction );
		float bfW = max( saturate( ( bfNL + bfWrap ) / ( 1.0 + bfWrap ) ) - saturate( bfNL ), 0.0 );
		vec3 bfA = material.diffuseContribution;
		vec3 bfTint = mix( vec3( 1.0 ), bfA / max( max3( bfA ), 1e-4 ), bfScatter );
		reflectedLight.directDiffuse += bfW * bfG * directLight.color * BRDF_Lambert( bfA ) * bfTint;
	}`);

/**
 * Install the finish patch on a material (chain-safe; idempotent per material). Uniform values: m.softU.
 * @param {THREE.MeshPhysicalMaterial & {softU?: any, softFinish?: string}} m
 */
export function installSoftPatch(m) {
  chainPatch(m, 'look3-soft-finish', () => (m.softFinish === 'jelly' ? 'j2' : 's2'), (sh) => {
    Object.assign(sh.uniforms, m.softU);
    const jelly = m.softFinish === 'jelly';
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float bfWrap; uniform float bfScatter; uniform float bfEnvK; uniform float bfTrans; uniform float bfCore; uniform float bfGlowMax;
uniform float bfSheenMax; uniform float bfDiff; uniform float bfGraze; uniform float bfKnee; uniform float bfBounce;
#define CAP_AO_OUT
float capAoOut = 1.0; // the gacha capsules' neighbour occlusion (capsule/capsuleMesh.js capsuleR3Patch writes it)`)
      .replace('#include <lights_physical_pars_fragment>', PARS())
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
reflectedLight.indirectSpecular *= bfEnvK;
{
	// soft shoulder on the summed direct diffuse (an area light at close range, e.g. a held ball under the claw's
	// ceiling LED panel, would blow a soft ball out into a bloom halo): linear up to the knee, then → knee + 0.4
	float bfM = max3( reflectedLight.directDiffuse );
	float bfX = max( bfM - bfKnee, 0.0 );
	reflectedLight.directDiffuse *= ( bfM - bfX + bfX / ( 1.0 + bfX * 2.5 ) ) / max( bfM, 1e-4 );
}
if ( bfBounce > 0.0 ) {
	// look v3 polish: bounce light from below (the pile / floor under the ball) in the ball's own colour, so a ball lit
	// only from above keeps a coloured underside instead of going maroon / grey; dimmed by the pile occlusion
	float bfDown = smoothstep( -0.3, 0.9, -inverseTransformDirection( normal, viewMatrix ).y );
	reflectedLight.indirectDiffuse += diffuseColor.rgb * bfBounce * bfDown * mix( 1.0, capAoOut, 0.5 );
}
reflectedLight.directDiffuse *= bfDiff;
reflectedLight.indirectDiffuse *= bfDiff;
#ifdef USE_CLEARCOAT
clearcoatSpecularIndirect *= bfEnvK;
#endif
#ifdef USE_SHEEN
sheenSpecularDirect = min( sheenSpecularDirect, vec3( bfSheenMax ) );
sheenSpecularIndirect = min( sheenSpecularIndirect, vec3( bfSheenMax ) );
#endif
${jelly ? `#ifdef USE_ENVMAP
{
	// look v3 jelly: light entering the far side of the ball (env irradiance at −N) and the light at its core show
	// through the near side, in the deep (squared) hue; centre-weighted (the path through the body)
	vec3 bfA = diffuseColor.rgb;
	// look v3 polish: only a third of the squared hue (A² / max pushed pink to red and violet to blue)
	vec3 bfDeep = mix( bfA, bfA * bfA / max( max3( bfA ), 1e-4 ), 0.35 );
	float bfNV = saturate( dot( normal, geometryViewDir ) );
	vec3 bfBack = getIBLIrradiance( -normal );
	vec3 bfFront = getIBLIrradiance( normal );
	vec3 bfGlow = bfDeep * RECIPROCAL_PI * ( bfTrans * bfBack * mix( 0.35, 1.0, bfNV ) + bfCore * 0.5 * ( bfBack + bfFront ) * bfNV * bfNV );
	// the pile's contact occlusion dims it too (buried balls do not glow): the claw's sphere AO, the gacha's neighbour AO
	float bfAo = capAoOut;
#ifdef PH_AO_OUT
	bfAo *= phAoOut;
#endif
	reflectedLight.indirectDiffuse += min( bfGlow, vec3( bfGlowMax ) ) * mix( 1.0, bfAo, 0.85 );
}
#endif` : ''}`);
  });
}

/** Per-material uniforms of a finish (tune: per-machine overrides of SOFT_FINISH values). */
export function softUniforms(finish, tune = {}) {
  const F = { ...(SOFT_FINISH[finish] || SOFT_FINISH.satin), ...tune };
  return {
    bfWrap: { value: F.wrap }, bfScatter: { value: F.scatter }, bfEnvK: { value: F.env },
    bfTrans: { value: F.trans }, bfCore: { value: F.core }, bfGlowMax: { value: F.glowMax },
    bfSheenMax: { value: F.sheenMax }, bfDiff: { value: F.diffuse }, bfGraze: { value: F.graze }, bfKnee: { value: F.knee ?? 0.9 },
    bfBounce: { value: F.bounce ?? 0 },   // look v3 polish: bounce fill from below (0 = off; the gacha capsules' SOFT_TUNE)
  };
}

/**
 * MeshPhysicalMaterial with a soft finish patch that survives clone() (the claw photo look clones every ball material).
 *   new SoftFinishMaterial(params, 'jelly', { trans: 0.8 })
 */
export class SoftFinishMaterial extends THREE.MeshPhysicalMaterial {
  constructor(params, finish = 'satin', tune = {}) {
    super(params);
    this.softFinish = isSoftFinish(finish) ? finish : 'satin';
    this.softU = softUniforms(this.softFinish, tune);
    installSoftPatch(this);
  }

  copy(source) {
    super.copy(source);
    if (source.softU) {
      this.softFinish = source.softFinish;
      for (const k of Object.keys(source.softU)) (this.softU[k] ??= { value: 0 }).value = source.softU[k].value;
    }
    return this;
  }
}
