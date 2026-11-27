// Layered, NON-transmissive glass for the globe (see CONTRACT.md "Rendering decision for glass & capsules").
//
// Each glass wall is drawn as two transparent layers after everything inside it (depthWrite off):
//   1. tint/absorption layer  – NormalBlending, alpha rises towards grazing angles (Fresnel + longer path
//      through the 4 mm wall), slightly green-grey like soda-lime glass. Very faint in the centre.
//   2. reflection layer        – a black dielectric MeshPhysicalMaterial (ior 1.5) drawn with ADDITIVE
//      blending: its output is exactly the Fresnel-weighted env reflection + light highlights, which is
//      what a real glass surface adds on top of what you see through it.
// The far wall (inner shell, back faces, normals flipped by three for BackSide) is drawn first and
// weaker; the near wall (outer shell, front faces) last. Capsules depth-test against both.
import * as THREE from 'three';

const tintVertex = /* glsl */`
  varying vec3 vWN;
  varying vec3 vWP;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWP = wp.xyz;
    vWN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
    #include <logdepthbuf_vertex>
  }
`;
const tintFragment = /* glsl */`
  uniform vec3 uTint;
  uniform vec3 uEdgeTint;
  uniform float uMinAlpha;
  uniform float uMaxAlpha;
  uniform float uPower;
  uniform float uThicknessGain;
  uniform float uFlip;
  varying vec3 vWN;
  varying vec3 vWP;
  #include <logdepthbuf_pars_fragment>
  void main() {
    #include <logdepthbuf_fragment>
    vec3 n = normalize(vWN) * uFlip;
    vec3 v = normalize(cameraPosition - vWP);
    float c = clamp(abs(dot(n, v)), 0.0, 1.0);
    // Schlick-ish Fresnel loss of transmission + path length through a thin shell (1/cos θt)
    float fres = pow(1.0 - c, uPower);
    float ct = sqrt(1.0 - (1.0 - c * c) / 2.25);          // cos of refracted angle (n = 1.5)
    float path = 1.0 / max(ct, 0.08);
    float a = uMinAlpha * path * uThicknessGain + (uMaxAlpha - uMinAlpha) * fres;
    vec3 col = mix(uTint, uEdgeTint, clamp(fres * 1.4, 0.0, 1.0));
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function makeGlassTintMaterial({ back = false } = {}) {
  return new THREE.ShaderMaterial({
    name: back ? 'glassTintFar' : 'glassTintNear',
    uniforms: {
      // photoreal WP0: was #9fb3a8 / #24362d, a milky grey-green film over the capsules; near-black now, so the layer
      // only absorbs light (alpha ramps unchanged)
      uTint: { value: new THREE.Color('#0c110e') },
      uEdgeTint: { value: new THREE.Color('#020403') },
      uMinAlpha: { value: back ? 0.018 : 0.022 },
      uMaxAlpha: { value: back ? 0.30 : 0.42 },
      uPower: { value: 3.2 },
      uThicknessGain: { value: 1.0 },
      uFlip: { value: back ? -1 : 1 },
    },
    vertexShader: tintVertex,
    fragmentShader: tintFragment,
    transparent: true,
    depthWrite: false,
    side: back ? THREE.BackSide : THREE.FrontSide,
    toneMapped: true,
  });
}

export function makeGlassReflectionMaterial({ back = false, envMap = null, roughnessMap = null } = {}) {
  const m = new THREE.MeshPhysicalMaterial({
    name: back ? 'glassReflFar' : 'glassReflNear',
    color: 0x000000,
    metalness: 0,
    roughness: roughnessMap ? 0.11 : 0.035,     // map G ≈ 0.25 (clean) … 1 (smudged)
    roughnessMap,
    ior: 1.5,
    specularIntensity: 1,
    envMap,
    // photoreal WP3: WP0's interim ×3 (6.0 / 2.9) reverted to the authored 2.0 / 1.0; the arcade sets 1.0 / 1.0 with
    // the card env (render/photoProfile.js)
    envMapIntensity: back ? 1.0 : 2.0,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: back ? THREE.BackSide : THREE.FrontSide,
  });
  // Always write LINEAR radiance. With post-processing (render target) three already outputs linear,
  // without it (screen, quality 'low') the default sRGB encode + tone map before *additive* blending
  // would inflate faint reflections ~5× and turn the whole globe into a hazy, env-tinted ball.
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <tonemapping_fragment>', '')
      .replace('#include <colorspace_fragment>', '');
  };
  m.customProgramCacheKey = () => 'gachaGlassReflLinear';
  return m;
}

/**
 * Build the four glass layer meshes from the shared shell geometries.
 * Returns { group, materials: { tintNear, tintFar, reflNear, reflFar }, meshes }
 */
export function buildGlass({ outerGeometry, innerGeometry, envMap = null, roughnessMap = null, baseOrder = 20 }) {
  const group = new THREE.Group();
  group.name = 'globeGlass';
  const tintFar = makeGlassTintMaterial({ back: true });
  const reflFar = makeGlassReflectionMaterial({ back: true, envMap, roughnessMap });
  const tintNear = makeGlassTintMaterial({ back: false });
  const reflNear = makeGlassReflectionMaterial({ back: false, envMap, roughnessMap });
  const layers = [
    [innerGeometry, tintFar, 'glassFarTint'],
    [innerGeometry, reflFar, 'glassFarRefl'],
    [outerGeometry, tintNear, 'glassNearTint'],
    [outerGeometry, reflNear, 'glassNearRefl'],
  ];
  const meshes = layers.map(([g, m, name], i) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.name = name;
    mesh.renderOrder = baseOrder + i;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.raycast = () => {};            // glass never blocks picking of the crank/door etc.
    mesh.userData.noAO = true;          // Stage's GTAO / depth pre-pass skip it
    group.add(mesh);
    return mesh;
  });
  return { group, materials: { tintNear, tintFar, reflNear, reflFar }, meshes };
}
