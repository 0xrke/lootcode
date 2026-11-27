// ─────────────────────────────────────────────────────────────────────────────
// Out-of-focus toy-shop backdrop: a photographic background plate (generated, already
// optically blurred) mapped onto a large vertical cylinder around the machine.
// The image covers `spanDeg` of arc centred behind the machine (−Z); beyond that it is
// mirror-repeated (MirroredRepeatWrapping) so orbiting to the sides never shows an edge —
// with the heavy blur the mirroring is not noticeable.
// Unlit (MeshBasicMaterial); it is tone-mapped with the rest of the frame, so the stage
// uses a near-identity tone curve (Neutral) for mid-tones.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three';

export const BACKDROP = {
  file: 'toyshop_backdrop.jpg',
  radius: 3.2,
  spanDeg: 112,         // arc covered by one copy of the image
  centerDeg: 0,         // 0 = centred on −Z (behind the machine); + rotates towards +X
  floorY: -0.9,         // shop floor (counter top is y = 0, a counter is ~0.9 m high)…
  floorLineV: 0.227,    // …and the image row (v, from the bottom) where the shelves meet the floor
  aspect: 2048 / 1152,
  intensity: 0.92,
  segments: 160,
};

/** Geometry of the plate on its cylinder (shared with the environment capture). */
export function backdropLayout(opts = {}) {
  const B = { ...BACKDROP, ...opts };
  const span = THREE.MathUtils.degToRad(B.spanDeg);
  const height = (span * B.radius) / B.aspect;     // keep the image's aspect on the arc
  const y0 = B.floorY - B.floorLineV * height;     // the plate's floor line at the real floor height
  return { radius: B.radius, span, height, y0 };
}

export async function loadBackdropTexture(baseUrl) {
  try {
    const t = await new THREE.TextureLoader().loadAsync(baseUrl + BACKDROP.file);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.MirroredRepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.anisotropy = 4;
    return t;
  } catch {
    return null;
  }
}

export function createBackdrop(texture, opts = {}) {
  const B = { ...BACKDROP, ...opts };
  const c0 = THREE.MathUtils.degToRad(B.centerDeg);
  const { span, height: H, y0 } = backdropLayout(opts);
  const N = B.segments;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= N; i++) {
    // φ: angle from −Z towards +X, full circle
    const phi = -Math.PI + (2 * Math.PI * i) / N;
    const x = B.radius * Math.sin(phi + c0), z = -B.radius * Math.cos(phi + c0);
    const u = phi / span + 0.5;            // left (−X) → right (+X) as seen from inside
    pos.push(x, y0, z, x, y0 + H, z);
    uv.push(u, 0, u, 1);
  }
  for (let i = 0; i < N; i++) {
    const a = 2 * i, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, c, b, b, c, d);   // wound to face the centre
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  const material = new THREE.MeshBasicMaterial({
    name: 'backdrop',
    map: texture,
    color: new THREE.Color().setScalar(B.intensity),
    side: THREE.DoubleSide,
    fog: false,
  });
  if (!texture) material.color.set('#3a2618');
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'backdrop';
  mesh.userData.noAO = true;     // excluded from GTAO's G-buffer
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;

  // Shop floor at floorY, only seen from high camera angles behind the counter. It re-uses
  // the plate's own floor band (v ∈ [0, floorLineV]) mapped radially — v = floorLineV at the
  // wall (continuous with the cylinder), v → 0 towards the centre (under the counter).
  const RINGS = 12;
  const fpos = [], fuv = [], fidx = [];
  for (let j = 0; j <= RINGS; j++) {
    const t = j / RINGS;                    // 0 = centre, 1 = wall
    const rho = B.radius * t;
    for (let i = 0; i <= N; i++) {
      const phi = -Math.PI + (2 * Math.PI * i) / N;
      fpos.push(rho * Math.sin(phi + c0), B.floorY, -rho * Math.cos(phi + c0));
      fuv.push(phi / span + 0.5, B.floorLineV * Math.pow(t, 0.6));
    }
  }
  for (let j = 0; j < RINGS; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
      fidx.push(a, c, b, b, c, d);
    }
  }
  const floorGeo = new THREE.BufferGeometry();
  floorGeo.setAttribute('position', new THREE.Float32BufferAttribute(fpos, 3));
  floorGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fuv, 2));
  floorGeo.setIndex(fidx);
  floorGeo.computeBoundingSphere();
  // The floor band of the plate stretched radially turns into streaks; sample it from a low mip
  // (heavily blurred, as the out-of-focus floor would be), sharpening only next to the wall.
  const floorMaterial = material.clone();
  floorMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', THREE.ShaderChunk.map_fragment).replace(
      'vec4 sampledDiffuseColor = texture2D( map, vMapUv );',
      `float floorBias = mix( 8.0, 0.0, smoothstep( 0.85, 1.0, vMapUv.y / ${B.floorLineV.toFixed(4)} ) );
      vec4 sampledDiffuseColor = texture2D( map, vMapUv, floorBias );`);
  };
  const floor = new THREE.Mesh(floorGeo, floorMaterial);
  floor.name = 'backdropFloor';
  floor.userData.noAO = true;
  floor.renderOrder = -10;
  floor.frustumCulled = false;

  const group = new THREE.Group();
  group.name = 'backdrop';
  group.add(mesh, floor);

  return {
    group,
    mesh,
    floor,
    material,
    setIntensity(v) { material.color.setScalar(v); floorMaterial.color.setScalar(v); },
    dispose() { geo.dispose(); floorGeo.dispose(); material.dispose(); floorMaterial.dispose(); texture?.dispose(); },
  };
}
