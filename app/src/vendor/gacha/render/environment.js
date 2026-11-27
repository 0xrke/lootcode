// ─────────────────────────────────────────────────────────────────────────────
// Composite image-based lighting.
//
// The HDRI (a real shop interior) provides the light and the crisp window reflections the
// glass globe needs, but the visible background is the toy-shop plate. Reflections that look
// *behind* the machine (the varnished counter at grazing angles, the far side of chrome parts)
// should show that toy shop, not the HDRI's white walls. So the environment is rendered from a
// small scene into a PMREM:
//   • a sphere with the equirect HDRI (rotation baked in, slight warm grade),
//   • the backdrop plate on an arc behind the machine, its highlights expanded to HDR
//     (inverse-Reinhard) so lamp bokeh/windows still produce visible reflections,
//     edges faded so there is no seam in sharp reflections.
// The result needs no scene.environmentRotation (it is baked).
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { backdropLayout } from './backdrop.js';

export const ENV = {
  size: 512,                 // PMREM cube size (≥ the 2k HDRI's equirect/4)
  capture: [0, 0.4, 0],      // capture point ≈ globe centre
  tint: [1.0, 0.95, 0.89],   // warm grade of the HDRI (its walls are white-ish; the shop is warm)
  plate: {
    spanDeg: 150,            // arc of the plate inside the env (centred behind the machine)
    fadeDeg: 28,             // soft fade at both ends
    gain: 2.2,               // brightness match to the HDRI (plate is an LDR photo)
    maxExpand: 0.94,         // inverse-Reinhard clamp (L ≤ 0.94/(1−0.94) ≈ 16)
  },
};

const sphereVS = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }`;
const sphereFS = /* glsl */`
  uniform sampler2D map;
  uniform mat3 rot;
  uniform vec3 tint;
  varying vec3 vDir;
  #define RECIPROCAL_PI 0.3183098861837907
  #define RECIPROCAL_PI2 0.15915494309189535
  void main() {
    vec3 d = normalize( rot * vDir );
    vec2 uv = vec2( atan( d.z, d.x ) * RECIPROCAL_PI2 + 0.5, asin( clamp( d.y, -1.0, 1.0 ) ) * RECIPROCAL_PI + 0.5 );
    gl_FragColor = vec4( texture2D( map, uv ).rgb * tint, 1.0 );
  }`;

const plateVS = /* glsl */`
  varying vec2 vUv;
  varying float vPhi;
  void main() {
    vUv = uv;
    vPhi = atan( position.x, - position.z );   // angle from −Z towards +X
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }`;
const plateFS = /* glsl */`
  uniform sampler2D map;
  uniform float gain;
  uniform float maxExpand;
  uniform float halfSpan;
  uniform float fade;
  varying vec2 vUv;
  varying float vPhi;
  void main() {
    vec3 c = texture2D( map, vUv ).rgb;                 // sRGB texture → linear by the sampler
    float l = max( max( c.r, c.g ), c.b );
    float L = min( l, maxExpand );
    float k = ( L / ( 1.0 - L ) ) / max( L, 1e-4 );     // inverse Reinhard on the max channel
    vec3 hdr = c * k * gain;
    float a = smoothstep( halfSpan, halfSpan - fade, abs( vPhi ) );
    gl_FragColor = vec4( hdr, a );
  }`;

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {{hdr:THREE.Texture|null, plate:THREE.Texture|null, rotationDeg:number}} src
 * @returns {THREE.WebGLRenderTarget} PMREM render target (texture = envTexture)
 */
export function buildEnvironment(renderer, { hdr, plate, rotationDeg = 0 }) {
  const scene = new THREE.Scene();
  const disposables = [];
  const capture = new THREE.Vector3().fromArray(ENV.capture);

  if (hdr) {
    // world dir → HDRI dir: content at azimuth α appears at α − rotation (three's convention)
    // (same as three's envMapRotation: lookup = Rᵀ · worldDir)
    const rot = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(rotationDeg))).transpose();
    const geo = new THREE.SphereGeometry(40, 64, 32);
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: hdr }, rot: { value: rot }, tint: { value: new THREE.Vector3().fromArray(ENV.tint) } },
      vertexShader: sphereVS, fragmentShader: sphereFS, side: THREE.BackSide, depthWrite: false,
    });
    const sphere = new THREE.Mesh(geo, mat);
    sphere.position.copy(capture);
    sphere.renderOrder = -2;
    scene.add(sphere);
    disposables.push(geo, mat);
  } else {
    // HDRI failed to load → procedural studio room (three's RoomEnvironment), blurred a bit
    const room = new RoomEnvironment();
    room.position.copy(capture);
    scene.add(room);
    disposables.push(room);
  }

  if (plate) {
    const P = ENV.plate;
    const L = backdropLayout();
    const span = THREE.MathUtils.degToRad(P.spanDeg);
    const N = 96, pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const phi = -span / 2 + (span * i) / N;
      const x = L.radius * Math.sin(phi), z = -L.radius * Math.cos(phi);
      const u = phi / L.span + 0.5;
      pos.push(x, L.y0, z, x, L.y0 + L.height, z);
      uv.push(u, 0, u, 1);
    }
    for (let i = 0; i < N; i++) { const a = 2 * i; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: plate }, gain: { value: P.gain }, maxExpand: { value: P.maxExpand },
        halfSpan: { value: span / 2 }, fade: { value: THREE.MathUtils.degToRad(P.fadeDeg) },
      },
      vertexShader: plateVS, fragmentShader: plateFS,
      side: THREE.DoubleSide, transparent: true, depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 1;
    scene.add(mesh);
    disposables.push(geo, mat);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, hdr ? 0 : 0.04, 0.05, 100, { size: ENV.size, position: capture });
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  target.texture.name = 'stage.env';
  return target;
}
