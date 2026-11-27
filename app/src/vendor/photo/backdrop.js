// Photo pipeline: soften the hall's bokeh backplate (photoreal fix round 2, claw; new file, additive export).
//
//   softenBackdrop(scene, { radius = 3 })   // after createPhotoHall(); finds 'hall-backdrop', chain-safe patch
//
// Why: the judges saw a coarse RGB grain / block dither in the blurred hall (the 2048-px webp plate is spread over
// 90° of a 9 m wall, so DSF 2 shows its compression blocks and the photo's own chroma noise, up to 2× magnified).
// A real f/1.8 background is smooth. A 16-tap golden-angle disc average (radius in plate texels) over the map
// removes the blocks and the chroma noise; the bokeh shapes (tens of texels) are unchanged. Costs only the
// backdrop's pixels. Opt-in: the gacha can call it too.
// Plain ES module: three only.
import * as THREE from 'three';
import { chainPatch } from './patch.js';

/**
 * @param {THREE.Object3D} root   the scene (or the hall group)
 * @param {{radius?: number}} [o] disc radius in plate texels
 * @returns {{value:number}|null} the radius uniform (live-editable), or null when there is no backdrop
 */
export function softenBackdrop(root, { radius = 3 } = {}) {
  const mesh = root.getObjectByName('hall-backdrop');
  const m = mesh?.material;
  if (!m || !m.map) return null;
  const U = { phSoftR: { value: radius } };
  chainPatch(m, 'photo-backdrop-soften', () => '1', (sh) => {
    Object.assign(sh.uniforms, U);
    const disc = `vec4 sampledDiffuseColor = vec4( 0.0 );
	{
		vec2 phTx = phSoftR / vec2( textureSize( map, 0 ) );
		for ( int i = 0; i < 16; i ++ ) {
			float fi = float( i ) + 0.5;
			float r = sqrt( fi / 16.0 );
			float a = fi * 2.39996323;
			sampledDiffuseColor += texture2D( map, vMapUv + vec2( cos( a ), sin( a ) ) * r * phTx );
		}
		sampledDiffuseColor /= 16.0;
	}`;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float phSoftR;')
      .replace('#include <map_fragment>', THREE.ShaderChunk.map_fragment.replace('vec4 sampledDiffuseColor = texture2D( map, vMapUv );', disc));
  });
  return U.phSoftR;
}
