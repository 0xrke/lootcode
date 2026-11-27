// ─────────────────────────────────────────────────────────────────────────────
// PCSS (percentage-closer soft shadows) for three r187.
//
// Real window / lamp light is an AREA light: shadows are crisp where an object touches
// the receiver (capsule on capsule, machine foot on the counter) and get softer with
// distance from the occluder. Plain PCF gives one fixed blur everywhere, so we patch
// the BasicShadowMap branch of `shadowmap_pars_fragment` (raw depth via sampler2D)
// into a PCSS filter:
//   1. blocker search (Vogel disk, IGN-rotated)  → average blocker depth
//   2. penumbra = (receiverDepth - blockerDepth) · lightSize
//   3. PCF with that radius (bilinear 2×2 taps), using a ONE-SIDED receiver-plane depth
//      bias (from screen-space derivatives): toward the light the reference depth follows the
//      receiver plane so wide kernels on the flat counter do not self-shadow; away from the
//      light it is not raised, otherwise objects behind a silhouette would count as blockers.
//
// Convention: for a light rendered with BasicShadowMap, `light.shadow.radius` carries
// the light size as "penumbra width in shadow-map UV per unit of normalized light-space
// depth" (see pcssRadiusFor()). radius <= 0 → hard single-tap shadows.
// The PCF / VSM branches are untouched, so switching renderer.shadowMap.type to
// PCFShadowMap gives stock three.js behaviour (used by the cheaper quality presets).
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';

export const PCSS_DEFAULTS = {
  blockerSamples: 24,
  filterSamples: 24,      // each filter tap is a bilinear 2×2 comparison (≈ hardware PCF)
  maxPenumbraUV: 0.075,   // cap on the filter radius (fraction of the shadow frustum width)
  minPenumbraTexels: 2.5, // floor of the filter radius (keeps contact shadows anti-aliased)
  // Receiver-plane extrapolation cap (normalized depth). 0 = off: three renders BACK faces of
  // closed casters into the shadow map and the counter does not cast, so receivers do not
  // self-shadow; on curved receivers the derivative-based plane only produced sparkle noise.
  // Raise (e.g. 0.04) only for wide penumbrae on front-face/double-sided casters.
  maxPlaneBias: 0.0,
  maxSlope: 1.5,          // cap on |dz/duv|: beyond it (near the light terminator of curved
                          // surfaces) the plane approximation is unreliable and causes stipple
  slopeBiasTexels: 1.5,   // slope-scaled bias: depth change across this many texels
};

let installed = false;

/**
 * Patch the shadow chunk once (must run before any lit material is compiled).
 * Returns true when the patch is active (BasicShadowMap ⇒ PCSS).
 */
export function installPCSS(opts = {}) {
  if (installed) return true;
  const o = { ...PCSS_DEFAULTS, ...opts };
  const src = THREE.ShaderChunk.shadowmap_pars_fragment;
  // The BASIC branch is the `#else` that follows the VSM branch (the bundled build strips the
  // `// SHADOWMAP_TYPE_BASIC` comment, so anchor on the VSM define instead).
  const re = /(defined\( SHADOWMAP_TYPE_VSM \)[\s\S]*?\n\t)#else[^\n]*\n[\s\S]*?\n\t#endif/;
  if (!re.test(src)) return false; // unexpected three.js version → caller falls back to PCF
  const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

  const pcss = /* glsl */`#else // SHADOWMAP_TYPE_BASIC → PCSS (patched by src/render/pcss.js)

		#define PCSS_BLOCKER_SAMPLES ${o.blockerSamples}
		#define PCSS_FILTER_SAMPLES ${o.filterSamples}
		#define PCSS_MAX_PENUMBRA_UV ${f(o.maxPenumbraUV)}
		#define PCSS_MAX_PLANE_BIAS ${f(o.maxPlaneBias)}
		#define PCSS_MIN_PENUMBRA_TEXELS ${f(o.minPenumbraTexels)}
		#define PCSS_MAX_SLOPE ${f(o.maxSlope)}
		#define PCSS_SLOPE_BIAS_TEXELS ${f(o.slopeBiasTexels)}

		float pcssIGN( vec2 p ) {
			return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
		}

		// one bilinearly-weighted 2×2 depth comparison (what sampler2DShadow + LinearFilter does
		// in hardware) — removes the dithered look of nearest-texel taps in wide penumbrae
		float pcssTap( sampler2D shadowMap, vec2 size, vec2 uv, float zRef ) {
			vec2 f = uv * size - 0.5;
			vec2 i = floor( f );
			vec2 w = f - i;
			ivec2 p = ivec2( i );
			ivec2 m = ivec2( size ) - 1;
			vec4 d = vec4(
				texelFetch( shadowMap, clamp( p, ivec2( 0 ), m ), 0 ).r,
				texelFetch( shadowMap, clamp( p + ivec2( 1, 0 ), ivec2( 0 ), m ), 0 ).r,
				texelFetch( shadowMap, clamp( p + ivec2( 0, 1 ), ivec2( 0 ), m ), 0 ).r,
				texelFetch( shadowMap, clamp( p + ivec2( 1, 1 ), ivec2( 0 ), m ), 0 ).r );
			vec4 c = step( vec4( zRef ), d );
			return mix( mix( c.x, c.y, w.x ), mix( c.z, c.w, w.x ), w.y );
		}

		vec2 pcssVogel( int i, int n, float phi ) {
			float r = sqrt( ( float( i ) + 0.5 ) / float( n ) );
			float t = float( i ) * 2.399963229728653 + phi;
			return vec2( cos( t ), sin( t ) ) * r;
		}

		float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {

			float shadow = 1.0;
			shadowCoord.xyz /= shadowCoord.w;

			#ifdef USE_REVERSED_DEPTH_BUFFER

				// (reversed depth is not used by the stage; keep a correct hard-shadow path)
				shadowCoord.z -= shadowBias;
				bool inFrustumR = all( greaterThanEqual( shadowCoord.xy, vec2( 0.0 ) ) ) && all( lessThanEqual( shadowCoord.xy, vec2( 1.0 ) ) );
				if ( inFrustumR && shadowCoord.z <= 1.0 ) shadow = step( texture2D( shadowMap, shadowCoord.xy ).r, shadowCoord.z );
				return mix( 1.0, shadow, shadowIntensity );

			#else

				shadowCoord.z += shadowBias;

				// Receiver-plane depth gradient d(z)/d(uv). Computed before any branch so the
				// screen-space derivatives are well defined.
				vec3 sdx = dFdx( shadowCoord.xyz );
				vec3 sdy = dFdy( shadowCoord.xyz );
				float det = sdx.x * sdy.y - sdx.y * sdy.x;
				vec2 dzduv = abs( det ) > 1e-16
					? vec2( sdy.y * sdx.z - sdx.y * sdy.z, sdx.x * sdy.z - sdy.x * sdx.z ) / det
					: vec2( 0.0 );
				vec2 texel = 1.0 / shadowMapSize;
				float slope = length( dzduv );
				// slope-scaled bias against nearest-texel stair-stepping, then limit the plane slope
				shadowCoord.z -= min( slope, 4.0 * PCSS_MAX_SLOPE ) * texel.x * PCSS_SLOPE_BIAS_TEXELS;
				dzduv *= min( 1.0, PCSS_MAX_SLOPE / max( slope, 1e-6 ) );

				bool inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
				if ( ! inFrustum || shadowCoord.z > 1.0 ) return 1.0;

				if ( shadowRadius <= 0.0 ) {
					shadow = step( shadowCoord.z, texture2D( shadowMap, shadowCoord.xy ).r );
					return mix( 1.0, shadow, shadowIntensity );
				}

				float phi = pcssIGN( gl_FragCoord.xy ) * PI2;

				// 1) blocker search
				float searchR = clamp( shadowCoord.z * shadowRadius, 2.0 * texel.x, PCSS_MAX_PENUMBRA_UV );
				float blockerSum = 0.0;
				float blockers = 0.0;
				for ( int i = 0; i < PCSS_BLOCKER_SAMPLES; i ++ ) {
					vec2 o = pcssVogel( i, PCSS_BLOCKER_SAMPLES, phi ) * searchR;
					float zRef = shadowCoord.z + clamp( dot( dzduv, o ), - PCSS_MAX_PLANE_BIAS, 0.0 );
					float d = texture2D( shadowMap, shadowCoord.xy + o ).r;
					if ( d < zRef ) { blockerSum += d; blockers += 1.0; }
				}
				if ( blockers < 0.5 ) return 1.0;

				// 2) penumbra from blocker / receiver distance
				float avgBlocker = blockerSum / blockers;
				float penumbra = clamp( ( shadowCoord.z - avgBlocker ) * shadowRadius, PCSS_MIN_PENUMBRA_TEXELS * texel.x, PCSS_MAX_PENUMBRA_UV );

				// 3) filtering
				float lit = 0.0;
				for ( int i = 0; i < PCSS_FILTER_SAMPLES; i ++ ) {
					vec2 o = pcssVogel( i, PCSS_FILTER_SAMPLES, phi + 1.7 ) * penumbra;
					float zRef = shadowCoord.z + clamp( dot( dzduv, o ), - PCSS_MAX_PLANE_BIAS, 0.0 );
					lit += pcssTap( shadowMap, shadowMapSize, shadowCoord.xy + o, zRef );
				}
				shadow = lit / float( PCSS_FILTER_SAMPLES );

				return mix( 1.0, shadow, shadowIntensity );

			#endif

		}

	#endif`;

  THREE.ShaderChunk.shadowmap_pars_fragment = src.replace(re, (m, head) => head + pcss);
  installed = true;
  return true;
}

/**
 * Light-size parameter for an orthographic (DirectionalLight) shadow camera.
 * @param {THREE.OrthographicCamera} cam  light.shadow.camera
 * @param {number} angularRadiusRad      apparent angular radius of the light source
 */
export function pcssRadiusFor(cam, angularRadiusRad) {
  const frustumWidth = Math.max(cam.right - cam.left, cam.top - cam.bottom);
  const depthRange = cam.far - cam.near;
  return (Math.tan(angularRadiusRad) * depthRange) / frustumWidth;
}
