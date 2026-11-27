// Arcade hall environment: renderer setup, image-based lighting, the room (carpet, curved bokeh
// backdrop, neon signs), the lights on / inside the machine, and post-processing.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { CABINET, PLAY } from '../config.js';
import { canvasTexture } from '../textures.js';
import { ALPHA_OUT_GLSL } from '../../photo/post.js'; // look v2: transparent-canvas output of the finish pass

const SETTINGS = {
  // photoreal WP0: high pixelRatioCap 1.5 -> 2 (pr 1.5 upscaled reads soft on Retina)
  high: { pixelRatioCap: 2,interiorShadow: 2048, roomShadow: 1024, roomShadows: true, post: true, shadowRadius: 2 },
  // photoreal WP2: a middle tier for the photo hall (vendor/photo quality.js 'medium': pr 1.5, post on,
  // half-size interior shadow). The room / studio paths never ask for it.
  medium: { pixelRatioCap: 1.5, interiorShadow: 1024, roomShadow: 512, roomShadows: true, post: true, shadowRadius: 2 },
  low: { pixelRatioCap: 1.25, interiorShadow: 1024, roomShadow: 512, roomShadows: false, post: false, shadowRadius: 2 },
};

/** HDR colour (values may exceed 1 so bloom picks them up). */
function hdr(hex, k) {
  return new THREE.Color(hex).multiplyScalar(k);
}

// ---------------------------------------------------------------------------------------------
// environment map: a small synthetic "arcade" scene rendered into a PMREM
// ---------------------------------------------------------------------------------------------
function buildEnvScene(textures) {
  const env = new THREE.Scene();
  const bokeh = textures.arcadeBokeh.clone();
  bokeh.wrapS = THREE.MirroredRepeatWrapping;
  bokeh.wrapT = THREE.ClampToEdgeWrapping;
  bokeh.repeat.set(2, 1);
  bokeh.needsUpdate = true;
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(20, 64, 32),
    new THREE.MeshBasicMaterial({ map: bokeh, side: THREE.BackSide, color: new THREE.Color(0.75, 0.75, 0.8) }),
  );
  env.add(dome);
  // dark floor so reflections of the lower hemisphere read as carpet, not sky
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(19, 48),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.02, 0.015, 0.03) }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.6;
  env.add(floor);

  const box = new THREE.BoxGeometry(1, 1, 1);
  const panel = (color, k, pos, scale, rotY = 0) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: hdr(color, k) }));
    m.position.set(...pos);
    m.scale.set(...scale);
    m.rotation.y = rotY;
    env.add(m);
  };
  // overhead softboxes (crisp white highlights on lacquer / chrome / glass)
  panel(0xfff0e0, 9, [0, 8, 1.5], [7, 0.1, 1.2]);
  panel(0xfff0e0, 6, [0, 8, -3.5], [6, 0.1, 0.9]);
  panel(0xffe6cc, 4.5, [3.5, 6, 5], [3, 2.4, 0.1], -1.1); // key softbox front-right, high (turned so it misses the side glass)
  panel(0xdde8ff, 1.4, [-6, 4, 3], [0.1, 2.5, 3.5]); // cool side card
  panel(0xfff4ea, 4, [-2.6, 2.6, 7.5], [0.35, 4, 0.1], 0.3); // narrow strip box behind the viewer (crisp glass streak)
  panel(0xffe8f4, 4, [7, 2.2, -1.5], [0.1, 4.5, 0.8]); // vertical strips left/right: highlights on chrome posts
  panel(0xe8f0ff, 2.6, [-7, 2.2, -1.0], [0.1, 4.5, 0.5]);
  // neon tubes around the hall (coloured streaks in reflections)
  panel(0xff2d95, 7, [-9, 2.4, -6], [6, 0.12, 0.12], 0.5);
  panel(0x29e7ff, 7, [9, 2.0, -5], [6, 0.12, 0.12], -0.5);
  panel(0xa35bff, 6, [0, 3.2, -11], [9, 0.15, 0.15]);
  panel(0xffd23a, 8, [-10, 1.2, 4], [0.12, 0.12, 5]);
  panel(0x4dff8a, 7, [10, 1.4, 4], [0.12, 0.12, 4]);
  return { env, dispose: () => bokeh.dispose() };
}

/** Studio env map: a dark dome, a few softboxes and magenta / cyan strips (no arcade bokeh). */
function buildStudioEnvScene() {
  const env = new THREE.Scene();
  env.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(20, 32, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.012, 0.009, 0.02), side: THREE.BackSide }),
    ),
  );
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(19, 48),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.006, 0.005, 0.01) }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.6;
  env.add(floor);

  const box = new THREE.BoxGeometry(1, 1, 1);
  const panel = (color, k, pos, scale, rotY = 0) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: hdr(color, k) }));
    m.position.set(...pos);
    m.scale.set(...scale);
    m.rotation.y = rotY;
    env.add(m);
  };
  // neutral softboxes: crisp white highlights on lacquer, chrome and glass
  panel(0xfff4ea, 8, [0, 8, 1.5], [6, 0.1, 1.0]);
  panel(0xfff0e6, 4.5, [3.5, 6, 5], [3, 2.4, 0.1], -1.1);
  panel(0xf4f6ff, 3.5, [-2.6, 2.6, 7.5], [0.35, 4, 0.1], 0.3);
  // magenta (left / back-left) and cyan (right / back-right) light strips
  panel(0xff3d9a, 6, [-7, 2.2, -1.5], [0.1, 4.5, 0.8]);
  panel(0xff3d9a, 7, [-6, 1.0, -6], [5, 0.15, 0.15], 0.6);
  panel(0xff3d9a, 5, [-8, 3.5, 3], [0.1, 3, 0.4]);
  panel(0x22c7ff, 6, [7, 2.2, -1.0], [0.1, 4.5, 0.8]);
  panel(0x22c7ff, 7, [6, 1.2, -6], [5, 0.15, 0.15], -0.6);
  panel(0x22c7ff, 5, [8, 3.2, 3.5], [0.1, 3, 0.4]);
  return { env, dispose: () => {} };
}

// ---------------------------------------------------------------------------------------------
// room
// ---------------------------------------------------------------------------------------------
function contactShadowTexture() {
  return canvasTexture(
    256,
    256,
    (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = 'rgba(0,0,0,1)';
      g.shadowColor = 'rgba(0,0,0,1)';
      g.shadowBlur = 38;
      g.fillRect(w * 0.2, h * 0.2, w * 0.6, h * 0.6);
      g.shadowBlur = 18;
      g.fillRect(w * 0.23, h * 0.23, w * 0.54, h * 0.54);
    },
    { srgb: false },
  );
}

function glowTexture() {
  return canvasTexture(
    128,
    128,
    (g, w, h) => {
      const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      rg.addColorStop(0, 'rgba(255,255,255,1)');
      rg.addColorStop(0.35, 'rgba(255,255,255,0.35)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    },
    { srgb: false },
  );
}

/** Closed or open polyline neon tube. */
function neonTube(points, closed, radius, color, k, glowTex) {
  const group = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3(points, closed, 'catmullrom', 0.05);
  const geo = new THREE.TubeGeometry(curve, Math.max(64, points.length * 24), radius, 8, closed);
  const mat = new THREE.MeshBasicMaterial({ color: hdr(color, k) });
  const tube = new THREE.Mesh(geo, mat);
  group.add(tube);
  // back plate (dark acrylic) + soft light spill on the wall behind it
  const box = new THREE.Box3().setFromBufferAttribute(geo.attributes.position);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const spill = new THREE.Mesh(
    new THREE.PlaneGeometry(size.x * 2.2 + 0.6, size.y * 2.2 + 0.6),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: new THREE.Color(color).multiplyScalar(0.55),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  spill.position.set(center.x, center.y, center.z - 0.05);
  group.add(spill);
  group.userData = { mat, base: hdr(color, k), spill };
  return group;
}

function heartPoints(s) {
  const pts = [];
  for (let i = 0; i < 40; i++) {
    const t = (i / 40) * Math.PI * 2;
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push(new THREE.Vector3((x / 17) * s, (y / 17) * s, 0));
  }
  return pts;
}

function starPoints(s, n = 5) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? s : s * 0.45;
    const a = Math.PI / 2 + (i * Math.PI) / n;
    pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
  }
  // densify straight edges so catmull-rom keeps them straight and corners sharp
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    for (let k = 0; k < 4; k++) out.push(a.clone().lerp(b, k / 4));
  }
  return out;
}

function boltPoints(s) {
  const raw = [
    [0.15, 1], [-0.45, 0.05], [0.0, 0.05], [-0.25, -1], [0.5, 0.15], [0.05, 0.15], [0.42, 1],
  ];
  const pts = raw.map(([x, y]) => new THREE.Vector3(x * s, y * s, 0));
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    for (let k = 0; k < 5; k++) out.push(a.clone().lerp(b, k / 5));
  }
  return out;
}

function wavePoints(len, amp, waves) {
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const u = i / 60;
    pts.push(new THREE.Vector3((u - 0.5) * len, Math.sin(u * Math.PI * 2 * waves) * amp, 0));
  }
  return pts;
}

function ringPoints(r) {
  const pts = [];
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
  }
  return pts;
}

/** Place an object on a circle around `c` (facing the centre). angle 0 = -Z, positive = toward +X. */
function placeOnCircle(obj, c, r, angleDeg, y) {
  const a = THREE.MathUtils.degToRad(angleDeg);
  obj.position.set(c.x + Math.sin(a) * r, y, c.z - Math.cos(a) * r);
  obj.lookAt(c.x, y, c.z);
}

function buildRoom(textures, glowTex) {
  const room = new THREE.Group();
  room.name = 'arcade-room';

  // carpet
  const carpet = textures.carpet;
  carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping;
  const FLOOR = 26;
  carpet.repeat.set(FLOOR / 1.1, FLOOR / 1.1);
  carpet.needsUpdate = true;
  const floorMat = new THREE.MeshStandardMaterial({
    map: carpet,
    color: new THREE.Color(0.5, 0.48, 0.55),
    roughness: 0.96,
    metalness: 0,
    emissive: new THREE.Color(1, 1, 1),
    emissiveMap: carpet,
    emissiveIntensity: 0.03, // blacklight-reactive arcade carpet
    envMapIntensity: 0.35,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR, FLOOR), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.name = 'floor';
  room.add(floor);

  // soft contact shadow under the machine (cheap ambient occlusion)
  const cs = new THREE.Mesh(
    new THREE.PlaneGeometry(CABINET.width * 1.75, (CABINET.depth + 0.25) * 1.7),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      alphaMap: contactShadowTexture(),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    }),
  );
  cs.rotation.x = -Math.PI / 2;
  cs.position.set(0, 0.0015, 0.08);
  cs.renderOrder = -1;
  room.add(cs);

  // curved out-of-focus hall backdrop
  const center = new THREE.Vector3(0, 0, 0.6);
  const R = 4.9;
  const H = 4.6;
  // full 360° wrap (core's free camera can look anywhere); CylinderGeometry theta 0 -> +Z.
  // 4 mirrored repeats are seamless; the start offset keeps a mirror seam from sitting right
  // behind the machine in the front view.
  const cyl = new THREE.CylinderGeometry(R, R, H, 160, 16, true, Math.PI / 4, Math.PI * 2);
  {
    const pos = cyl.attributes.position;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const v = (pos.getY(i) + H / 2) / H; // 0 bottom .. 1 top
      const fade = THREE.MathUtils.smoothstep(v, 0.0, 0.16) * (1 - THREE.MathUtils.smoothstep(v, 0.62, 1.0));
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = fade;
    }
    cyl.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const bokeh = textures.arcadeBokeh.clone();
  bokeh.wrapS = THREE.MirroredRepeatWrapping;
  bokeh.wrapT = THREE.ClampToEdgeWrapping;
  bokeh.repeat.set(-4, 1); // negative: un-mirror (we look at the inside of the cylinder)
  bokeh.needsUpdate = true;
  const backdrop = new THREE.Mesh(
    cyl,
    new THREE.MeshBasicMaterial({
      map: bokeh,
      vertexColors: true,
      side: THREE.BackSide,
      color: new THREE.Color(0.62, 0.6, 0.68),
    }),
  );
  backdrop.position.set(center.x, H / 2 - 0.05, center.z);
  backdrop.name = 'hall-backdrop';
  room.add(backdrop);

  // neon signs on the hall walls (generic shapes, no brands)
  const signs = [];
  const addSign = (pts, closed, color, k, angleDeg, y, r = 4.35, scale = 1) => {
    const s = neonTube(pts, closed, 0.017, color, k, glowTex);
    placeOnCircle(s, center, r, angleDeg, y);
    s.scale.setScalar(scale);
    room.add(s);
    signs.push(s);
    return s;
  };
  addSign(heartPoints(0.36), true, 0xff2d78, 14.7, -27, 1.95);
  addSign(starPoints(0.36), true, 0x29e7ff, 12.6, 26, 2.0);
  addSign(boltPoints(0.34), true, 0xffd23a, 10.5, -62, 1.75);
  addSign(ringPoints(0.3), true, 0xa35bff, 14.7, 62, 1.85);
  addSign(wavePoints(1.4, 0.08, 3), false, 0x4dff8a, 10.5, -100, 1.6);
  addSign(wavePoints(1.2, 0.07, 2.5), false, 0xff2d95, 14.7, 100, 2.1);
  addSign(starPoints(0.22), true, 0xffd23a, 10.5, -8, 2.55, 4.4);
  addSign(ringPoints(0.18), true, 0x29e7ff, 12.6, 12, 2.6, 4.4);
  // behind the player (seen from the free camera)
  addSign(heartPoints(0.3), true, 0xa35bff, 13, 150, 1.9);
  addSign(boltPoints(0.3), true, 0x29e7ff, 11, -150, 1.8);
  addSign(wavePoints(1.3, 0.07, 3), false, 0xffd23a, 10, 180, 2.2);

  // a few warm light pools on the carpet from ceiling cans elsewhere in the hall
  const poolMat = (color, a) =>
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: new THREE.Color(color).multiplyScalar(a),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  const pools = [
    [-2.2, -1.6, 2.4, 0xffb070, 0.22],
    [2.4, -1.2, 2.2, 0xff70c8, 0.18],
    [-2.8, 1.6, 2.0, 0x70c8ff, 0.14],
    [2.6, 1.9, 2.0, 0xffb070, 0.14],
  ];
  for (const [x, z, s, c, a] of pools) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(s, s), poolMat(c, a));
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, 0.003, z);
    room.add(p);
  }

  return { room, signs, floorMat, owned: [cs.material.alphaMap, bokeh] };
}

// ---------------------------------------------------------------------------------------------
// studio (embed) look: dark violet void, glossy podium with a neon edge, magenta / cyan rims
// ---------------------------------------------------------------------------------------------
export const STUDIO_BG = 0x0b0912;
const MAGENTA = 0xff3d9a;
const CYAN = 0x22c7ff;

const PODIUM = {
  halfX: CABINET.width / 2 + 0.17,
  minZ: -CABINET.depth / 2 - 0.15,
  maxZ: 0.66 + 0.14, // control desk front (PANEL.frontZ) + margin
  radius: 0.16,
  height: 0.17, // top is flush with the floor the cabinet stands on (y = 0)
};

function roundedRectShape(x0, y0, x1, y1, r) {
  const s = new THREE.Shape();
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.quadraticCurveTo(x1, y0, x1, y0 + r);
  s.lineTo(x1, y1 - r);
  s.quadraticCurveTo(x1, y1, x1 - r, y1);
  s.lineTo(x0 + r, y1);
  s.quadraticCurveTo(x0, y1, x0, y1 - r);
  s.lineTo(x0, y0 + r);
  s.quadraticCurveTo(x0, y0, x0 + r, y0);
  return s;
}

function studioBackdropTexture() {
  return canvasTexture(2048, 512, (g, w, h) => {
    g.fillStyle = '#0b0912';
    g.fillRect(0, 0, w, h);
    const blob = (u, v, rx, ry, color, a) => {
      g.save();
      g.translate(u * w, v * h);
      g.scale(rx * w, ry * h);
      const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      rg.addColorStop(0, `rgba(${color},${a})`);
      rg.addColorStop(0.45, `rgba(${color},${a * 0.4})`);
      rg.addColorStop(1, `rgba(${color},0)`);
      g.fillStyle = rg;
      g.beginPath();
      g.arc(0, 0, 1, 0, Math.PI * 2);
      g.fill();
      g.restore();
    };
    // mapped on a sphere: u = 0.75 is straight behind the machine, u > 0.75 is screen-left in
    // the front view; v = 0.5 is the horizon at the sphere's centre height
    blob(0.84, 0.44, 0.045, 0.2, '255,61,154', 0.34); // magenta haze back-left
    blob(0.66, 0.44, 0.045, 0.2, '34,199,255', 0.32); // cyan haze back-right
    blob(0.9, 0.5, 0.05, 0.1, '255,61,154', 0.12);
    blob(0.6, 0.5, 0.05, 0.1, '34,199,255', 0.12);
    // keep the top / bottom of the dome pure background colour
    const vg = g.createLinearGradient(0, 0, 0, h);
    vg.addColorStop(0, 'rgba(11,9,18,1)');
    vg.addColorStop(0.3, 'rgba(11,9,18,0)');
    vg.addColorStop(0.58, 'rgba(11,9,18,0)');
    vg.addColorStop(0.72, 'rgba(11,9,18,1)');
    g.fillStyle = vg;
    g.fillRect(0, 0, w, h);
  });
}

function floorFadeTexture() {
  return canvasTexture(
    256,
    256,
    (g, w, h) => {
      // opaque greyscale (alphaMap reads the green channel)
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      rg.addColorStop(0, 'rgb(255,255,255)');
      rg.addColorStop(0.2, 'rgb(200,200,200)');
      rg.addColorStop(0.45, 'rgb(64,64,64)');
      rg.addColorStop(0.75, 'rgb(10,10,10)');
      rg.addColorStop(0.97, 'rgb(0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
    },
    { srgb: false },
  );
}

/** Soft horizontal streak (glow under / reflection of the neon edge). */
function streakTexture() {
  return canvasTexture(
    256,
    64,
    (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, w, 0);
      lg.addColorStop(0, 'rgba(255,255,255,0)');
      lg.addColorStop(0.2, 'rgba(255,255,255,1)');
      lg.addColorStop(0.8, 'rgba(255,255,255,1)');
      lg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = lg;
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'destination-in';
      const vg = g.createLinearGradient(0, 0, 0, h);
      vg.addColorStop(0, 'rgba(255,255,255,0)');
      vg.addColorStop(0.5, 'rgba(255,255,255,1)');
      vg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = vg;
      g.fillRect(0, 0, w, h);
    },
    { srgb: false },
  );
}

/** Vertex colours along x: magenta on the left blending to cyan on the right. */
function paintNeonGradient(geo) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const m = new THREE.Color(MAGENTA);
  const c = new THREE.Color(CYAN);
  const t = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    t.copy(m).lerp(c, THREE.MathUtils.smoothstep(pos.getX(i), -0.25, 0.55));
    col[i * 3] = t.r;
    col[i * 3 + 1] = t.g;
    col[i * 3 + 2] = t.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

function buildStudio(glowTex) {
  const room = new THREE.Group();
  room.name = 'studio-room';
  const owned = [];
  const P = PODIUM;
  const floorY = -P.height;
  const cz = (P.minZ + P.maxZ) / 2;

  // backdrop: dark violet wrap with magenta / cyan haze behind the machine
  const backTex = studioBackdropTexture();
  owned.push(backTex);
  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(7, 96, 48),
    new THREE.MeshBasicMaterial({ map: backTex, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }),
  );
  backdrop.position.set(0, 0.9, 0);
  backdrop.renderOrder = -10;
  backdrop.name = 'studio-backdrop';
  room.add(backdrop);

  // glossy dark floor fading into the background (the podium sits in a pool of light)
  const fadeTex = floorFadeTexture();
  owned.push(fadeTex);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(4.2, 64),
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x0d0a16),
      roughness: 0.32,
      metalness: 0.0,
      clearcoat: 0.6,
      clearcoatRoughness: 0.18,
      alphaMap: fadeTex,
      transparent: true,
      depthWrite: false,
      envMapIntensity: 0.6,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, floorY, cz);
  floor.receiveShadow = true;
  floor.renderOrder = -2;
  floor.name = 'studio-floor';
  room.add(floor);

  // podium: rounded slab whose top is the floor level the cabinet stands on
  const bevel = 0.018;
  const shape = roundedRectShape(-P.halfX + bevel, P.minZ + bevel, P.halfX - bevel, P.maxZ - bevel, P.radius - bevel);
  const podGeo = new THREE.ExtrudeGeometry(shape, {
    depth: P.height - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 16,
  });
  // shape lies in XY (y = z of the world); extrude along +Z -> rotate so it extrudes downward
  podGeo.rotateX(Math.PI / 2);
  podGeo.translate(0, -bevel, 0); // top bevel ends at y = 0
  podGeo.computeVertexNormals();
  const podMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x0a0810),
    roughness: 0.16,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.2,
  });
  const podium = new THREE.Mesh(podGeo, podMat);
  podium.castShadow = false;
  podium.receiveShadow = true;
  podium.name = 'studio-podium';
  room.add(podium);

  // neon edge: thin tube around the top rim, magenta (front-left) blending to cyan (right)
  const rimShape = roundedRectShape(-P.halfX + 0.004, P.minZ + 0.004, P.halfX - 0.004, P.maxZ - 0.004, P.radius - 0.004);
  const pts = rimShape.getSpacedPoints(240).map((p) => new THREE.Vector3(p.x, -0.012, p.y));
  pts.pop();
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.1);
  const neonGeo = new THREE.TubeGeometry(curve, 480, 0.0055, 8, true);
  paintNeonGradient(neonGeo);
  const neonBase = new THREE.Color(1, 1, 1).multiplyScalar(6);
  const neonMat = new THREE.MeshBasicMaterial({ color: neonBase.clone(), vertexColors: true, toneMapped: true });
  const neon = new THREE.Mesh(neonGeo, neonMat);
  neon.name = 'studio-neon-edge';
  room.add(neon);

  // soft additive glow around the neon line (works without bloom, too)
  const glowGeo = new THREE.TubeGeometry(curve, 240, 0.02, 6, true);
  paintNeonGradient(glowGeo);
  const neonGlow = new THREE.Mesh(
    glowGeo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  neonGlow.name = 'studio-neon-glow';
  room.add(neonGlow);

  // contact shadow on the podium top under the cabinet
  const csTex = contactShadowTexture();
  owned.push(csTex);
  const cs = new THREE.Mesh(
    new THREE.PlaneGeometry(CABINET.width * 1.3, (CABINET.depth + 0.25) * 1.15),
    new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: csTex, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  cs.rotation.x = -Math.PI / 2;
  cs.position.set(0, 0.0015, 0.08);
  cs.renderOrder = -1;
  room.add(cs);

  // coloured spill on the floor around the podium base + streak "reflections" of the neon edge
  const streakTex = streakTexture();
  owned.push(streakTex);
  const addGlow = (tex, color, a, w, d, x, z, y = floorY + 0.002) => {
    const p = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color(color).multiplyScalar(a),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    p.rotation.x = -Math.PI / 2;
    p.position.set(x, y, z);
    room.add(p);
    return p;
  };
  addGlow(glowTex, 0xfff0f8, 0.14, 3.4, 3.0, 0, cz + 0.2); // pool of light
  addGlow(glowTex, MAGENTA, 0.32, 2.0, 1.6, -P.halfX - 0.1, cz + 0.1);
  addGlow(glowTex, CYAN, 0.32, 2.0, 1.6, P.halfX + 0.1, cz + 0.1);
  // the neon edge mirrored in the glossy floor (front of the podium)
  addGlow(streakTex, MAGENTA, 0.55, P.halfX * 1.3, 0.09, -P.halfX * 0.35, P.maxZ + 0.06);
  addGlow(streakTex, CYAN, 0.5, P.halfX * 1.3, 0.09, P.halfX * 0.35, P.maxZ + 0.06);

  return { room, signs: [], owned, neonMat, neonBase };
}

// ---------------------------------------------------------------------------------------------
// post-processing helpers
// ---------------------------------------------------------------------------------------------
const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.018 },
    uTime: { value: 0 },
    uAspect: { value: 1.6 },
    uAlphaOut: { value: 0 },   // look v2: 1 = transparent canvas (bg 'off' / 'void'), see photo ALPHA_OUT_GLSL
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette, uGrain, uTime, uAspect, uAlphaOut;
    varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    ${ALPHA_OUT_GLSL}
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0) / max(uAspect, 1.0);
      float v = smoothstep(0.95, 0.25, length(d) * 1.25);
      // look v2: no vignette on a transparent canvas (it would darken the machine but not the page behind it)
      c.rgb *= mix(1.0 - uVignette * (1.0 - uAlphaOut), 1.0, v);
      // photoreal WP0: triangular ±1 LSB dither against banding replaces display-space film grain by default;
      // grain is only added when a caller sets uGrain > 0 (arcade/studio now pass 0)
      float s = fract(uTime * 7.31);
      float n = hash(vUv * 1024.0 + s) + hash(vUv * 1024.0 + s + 17.0) - 1.0;
      c.rgb += n / 255.0;
      if (uGrain > 0.0) c.rgb += (hash(vUv * 1024.0 + s + 3.1) - 0.5) * uGrain;
      gl_FragColor = photoAlphaOut(c, uAlphaOut);   // look v2: opaque (alpha 1) or premultiplied transparent
    }
  `,
};

// ---------------------------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------------------------
export function createEnvironment({ renderer, scene, camera, textures, quality = 'high', mode = 'room' }) {
  // photoreal WP2: 'medium' is a valid tier now (see SETTINGS)
  const tierOf = (v) => (SETTINGS[v] ? v : 'high');
  let q = tierOf(quality);
  const studio = mode === 'studio';
  // 'kit': the stage (backdrop, floor, stage lights, env map) comes from an external studio kit
  // (src/render/studioKit.js); this module keeps only the machine's interior lights + post
  const kit = mode === 'kit';
  let lowPower = false;

  // renderer --------------------------------------------------------------------------------
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // background, fog, IBL --------------------------------------------------------------------
  const background = kit ? null : new THREE.Color(studio ? STUDIO_BG : 0x050409);
  const fog = studio || kit ? null : new THREE.FogExp2(0x07050d, 0.055);
  let envRT = null;
  if (!kit) {
    scene.background = background;
    scene.fog = fog;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const { env: envScene, dispose: disposeEnvScene } = studio ? buildStudioEnvScene() : buildEnvScene(textures);
    envRT = pmrem.fromScene(envScene, 0.015, 0.1, 50);
    scene.environment = envRT.texture;
    scene.environmentIntensity = studio ? 0.9 : 0.85;
    disposeEnvScene();
    envScene.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    pmrem.dispose();
  }

  // room ------------------------------------------------------------------------------------
  const glowTex = glowTexture();
  const built = kit ? { room: new THREE.Group(), signs: [], owned: [] } : studio ? buildStudio(glowTex) : buildRoom(textures, glowTex);
  const { room, signs } = built;
  const ownedTextures = [glowTex, ...built.owned];
  scene.add(room);

  // lights ----------------------------------------------------------------------------------
  const lights = new THREE.Group();
  const machineLit = []; // lights tied to the machine's interior: follow setMachineScale()
  lights.name = 'lights';
  scene.add(lights);

  // Main interior light: a narrow spot high above the machine shining down through the clear
  // roof panel — almost parallel rays, so the claw throws a true-size shadow onto the balls.
  const playCx = (PLAY.minX + PLAY.maxX) / 2;
  const playCz = (PLAY.minZ + PLAY.maxZ) / 2;
  // Placed slightly forward (over the front roof beam) so that, seen from the overhead camera,
  // its mirror glint on horizontal metal falls on the roof beam rather than inside the box.
  const key = new THREE.SpotLight(0xfff3e6, 15, 0, THREE.MathUtils.degToRad(16), 0.6, 2);
  key.position.set(playCx + 0.02, 3.3, PLAY.maxZ - 0.06);
  key.target.position.set(playCx, PLAY.floorY, playCz - 0.05);
  key.castShadow = true;
  key.shadow.camera.near = 1.0;
  key.shadow.camera.far = 3.0;
  key.shadow.bias = -0.00025;
  key.shadow.normalBias = 0.006;
  key.shadow.focus = 0.95;
  key.name = 'interior-key';
  lights.add(key, key.target);
  // Shadow-only occluder (on a private layer that only the key's shadow camera renders): stops
  // the overhead spot from painting a bright disc on the carpet around the cabinet.
  const OCCLUDER_LAYER = 7;
  key.shadow.camera.layers.enable(OCCLUDER_LAYER);
  {
    const s = new THREE.Shape();
    s.moveTo(-1.6, -1.6);
    s.lineTo(1.6, -1.6);
    s.lineTo(1.6, 1.6);
    s.lineTo(-1.6, 1.6);
    s.closePath();
    const occ = new THREE.Mesh(
      new THREE.ShapeGeometry(s),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    occ.rotation.x = -Math.PI / 2;
    occ.position.set(0, CABINET.baseTopY - 0.025, 0);
    occ.castShadow = true;
    occ.receiveShadow = false;
    occ.layers.set(OCCLUDER_LAYER);
    occ.name = 'key-light-occluder';
    lights.add(occ);
    machineLit.push(occ);
  }

  machineLit.push(key, key.target);
  // coloured fills inside the glass box (no shadows): make the balls glow and pop
  const fills = [
    { c: 0xff5ab4, i: 0.2, p: [PLAY.minX + 0.12, PLAY.ceilingY - 0.14, 0.02] },
    { c: 0x48d8ff, i: 0.2, p: [PLAY.maxX - 0.12, PLAY.ceilingY - 0.14, 0.06] },
    { c: 0xfff0e2, i: 0.14, p: [0, PLAY.ceilingY - 0.22, PLAY.maxZ - 0.06] },
  ].map(({ c, i, p }) => {
    const l = new THREE.PointLight(c, i, 1.5, 2);
    l.position.set(...p);
    l.userData.base = new THREE.Color(c);
    l.userData.baseIntensity = i;
    lights.add(l);
    machineLit.push(l);
    return l;
  });

  // warm overhead spot on the cabinet front (the hall's ceiling can)
  const roomKey = new THREE.SpotLight(0xffc690, 34, 0, THREE.MathUtils.degToRad(24), 0.85, 2);
  roomKey.position.set(1.0, 3.5, 2.3);
  roomKey.target.position.set(0, 0.95, 0.25);
  roomKey.shadow.camera.near = 1.5;
  roomKey.shadow.camera.far = 6;
  roomKey.shadow.bias = -0.0004;
  roomKey.shadow.normalBias = 0.01;
  roomKey.name = 'room-key';
  if (!kit) lights.add(roomKey, roomKey.target);

  // cool magenta rim light from back-left (outlines the cabinet against the dark hall)
  const rim = new THREE.SpotLight(0xb46bff, 26, 0, THREE.MathUtils.degToRad(28), 1.0, 2);
  rim.position.set(-2.2, 3.0, -1.8);
  rim.target.position.set(0, 1.1, 0);
  rim.name = 'room-rim';
  if (!kit) lights.add(rim, rim.target);

  // second warm spot from the front-left, lower, for the control desk & prize door
  const deskLight = new THREE.SpotLight(0xffd2a8, 10, 0, THREE.MathUtils.degToRad(30), 1.0, 2);
  deskLight.position.set(-1.3, 2.6, 2.4);
  deskLight.target.position.set(0, 0.6, 0.45);
  deskLight.name = 'room-fill';
  if (!kit) lights.add(deskLight, deskLight.target);

  // studio: neutral key, magenta / cyan rims and side kickers outlining the cabinet
  const studioRims = [];
  if (studio) {
    roomKey.color.set(0xfff1ea);
    roomKey.intensity = 30;
    roomKey.angle = THREE.MathUtils.degToRad(27);
    roomKey.penumbra = 0.9;
    roomKey.position.set(0.5, 3.6, 2.3);
    roomKey.target.position.set(0, 0.75, 0.2);
    deskLight.color.set(0xffe6dc);
    deskLight.intensity = 7;
    rim.color.set(MAGENTA);
    rim.intensity = 34;
    rim.angle = THREE.MathUtils.degToRad(30);
    rim.position.set(-1.9, 3.0, -2.4);
    rim.target.position.set(0, 1.0, 0);
    const spot = (color, i, pos, target, angleDeg, name) => {
      const l = new THREE.SpotLight(color, i, 0, THREE.MathUtils.degToRad(angleDeg), 1.0, 2);
      l.position.set(...pos);
      l.target.position.set(...target);
      l.name = name;
      lights.add(l, l.target);
      studioRims.push(l);
      return l;
    };
    spot(CYAN, 34, [1.9, 2.8, -2.4], [0, 1.0, 0], 30, 'studio-rim-cyan');
    spot(MAGENTA, 16, [-2.4, 0.5, -0.2], [0, 0.4, 0.1], 34, 'studio-kick-magenta');
    spot(CYAN, 16, [2.4, 0.5, -0.2], [0, 0.4, 0.1], 34, 'studio-kick-cyan');
  }

  // post-processing -------------------------------------------------------------------------
  let composer = null;
  let bloom = null;
  let finish = null;
  // prefer the canvas' own size (embedded in a container); the window is only a fallback
  const dom = renderer.domElement;
  const pr0 = renderer.getPixelRatio() || 1;
  let width = Math.max(1, dom.clientWidth || Math.round(dom.width / pr0) || window.innerWidth);
  let height = Math.max(1, dom.clientHeight || Math.round(dom.height / pr0) || window.innerHeight);

  function ensureComposer() {
    if (composer) return;
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    rt.texture.name = 'composer.rt';
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    // threshold 1.5: the input is linear HDR before tone mapping, so only real emitters (LEDs,
    // bulbs, neon) and hot glints bloom; lit surfaces (the key-lit tops of the balls reach ~1.3)
    // stay crisp instead of veiling the frame
    // radius ~0: use bloomFactors as given (the pass mirrors them toward the wide mips as the
    // radius grows, which is what veiled the whole box before)
    bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.45, 0.05, 1.5);
    // tight glow: keep the small mips, suppress the wide halos that would haze the glass box
    bloom.compositeMaterial.uniforms.bloomFactors.value = [1.0, 0.6, 0.28, 0.1, 0.04];
    // clamp the bloom input: pin-point specular glints of punctual lights on chrome can reach
    // radiances of 50+ and would smear into huge flares; emissive LEDs (3..15) still glow.
    // A soft knee avoids popping as highlights cross the threshold.
    bloom.highPassUniforms.smoothWidth.value = 0.3;
    bloom.materialHighPassFilter.fragmentShader = bloom.materialHighPassFilter.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 texel = texture2D( tDiffuse, vUv ); texel.rgb = min( texel.rgb, vec3( 3.0 ) );',
    );
    bloom.materialHighPassFilter.needsUpdate = true;
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    finish = new ShaderPass(FinishShader);
    if (studio) finish.uniforms.uVignette.value = 0.45;
    finish.uniforms.uAspect.value = width / height;
    finish.uniforms.uAlphaOut.value = transparent ? 1 : 0;   // look v2
    composer.addPass(finish);
    applyPost();
  }

  function applyShadowSettings() {
    const s = SETTINGS[q];
    const setMap = (light, size) => {
      if (light.shadow.mapSize.x !== size) {
        light.shadow.mapSize.set(size, size);
        if (light.shadow.map) {
          light.shadow.map.dispose();
          light.shadow.map = null;
        }
      }
    };
    setMap(key, s.interiorShadow);
    key.shadow.radius = s.shadowRadius;
    roomKey.castShadow = s.roomShadows;
    setMap(roomKey, s.roomShadow);
    roomKey.shadow.radius = s.shadowRadius;
  }

  function resize(w, h) {
    width = Math.max(1, Math.floor(w));
    height = Math.max(1, Math.floor(h));
    const pr = Math.min(window.devicePixelRatio || 1, lowPower ? 1 : SETTINGS[q].pixelRatioCap);
    renderer.setPixelRatio(pr);
    renderer.setSize(width, height, false);
    if (composer) {
      composer.setPixelRatio(pr);
      composer.setSize(width, height);
    }
    if (finish) finish.uniforms.uAspect.value = width / height;
    if (camera?.isPerspectiveCamera) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  let halosRef = null;
  function setQuality(nq) {
    q = tierOf(nq); // photoreal WP2: was low | high
    if (SETTINGS[q].post) ensureComposer();
    // without bloom the marquee bulbs get cheap additive halos (built by the cabinet)
    halosRef = halosRef || scene.getObjectByName('bulb-halos');
    if (halosRef) halosRef.visible = !SETTINGS[q].post;
    applyShadowSettings();
    resize(width, height);
  }

  // cabinet LED colour feeds the interior fill tint (cabinet publishes it on its group)
  let cabinetRef = null;
  const tint = new THREE.Color();

  function update(dt, t) {
    // neon sign life: slow breathing + an occasional flicker on one sign
    for (let i = 0; i < signs.length; i++) {
      const s = signs[i];
      const { mat, base, spill } = s.userData;
      let k = 0.92 + 0.08 * Math.sin(t * (0.7 + i * 0.13) + i * 1.7);
      if (i === 2) {
        const f = Math.sin(t * 23.0) * Math.sin(t * 3.1 + 1.3);
        if (f > 0.93) k *= 0.25;
      }
      mat.color.copy(base).multiplyScalar(k);
      spill.material.opacity = 0.6 + 0.4 * k;
    }
    if (!cabinetRef) cabinetRef = scene.getObjectByName('cabinet') || null;
    if (!halosRef) {
      halosRef = scene.getObjectByName('bulb-halos') || null;
      if (halosRef) halosRef.visible = !SETTINGS[q].post;
    }
    const led = cabinetRef?.userData?.ledColor;
    if (led) {
      for (const l of fills) {
        tint.copy(l.userData.base).lerp(led, 0.45);
        l.color.copy(tint);
      }
    }
    if (built.neonMat) built.neonMat.color.copy(built.neonBase).multiplyScalar(0.94 + 0.06 * Math.sin(t * 1.3));
    if (finish) finish.uniforms.uTime.value = t;
  }

  let disposed = false;
  function render() {
    if (disposed) return;
    if (SETTINGS[q].post) {
      ensureComposer();
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  /**
   * The machine is drawn scaled by k about the origin (embed style.size): move the interior
   * lights with it (positions x k; decay-2 lights x k^2 intensity, ranges x k) and size the
   * studio podium to the new footprint.
   */
  let machineScale = 1;
  function setMachineScale(k) {
    k = Number(k) > 0 ? Number(k) : 1;
    machineScale = k;
    for (const o of machineLit) {
      const u = o.userData;
      if (!u.basePos) {
        u.basePos = o.position.clone();
        if (o.isLight) { u.baseI = o.intensity; u.baseD = o.distance; }
      }
      o.position.copy(u.basePos).multiplyScalar(k);
      if (o.isMesh) o.scale.setScalar(k);
      if (o.isLight) {
        o.intensity = u.baseI * k * k;
        if (u.baseD) o.distance = u.baseD * k;
        if (o.userData.baseIntensity != null) o.userData.baseIntensity = u.baseI * k * k;
      }
    }
    if (studio) {
      const pod = room.getObjectByName('studio-podium-group') || room.getObjectByName('studio-podium');
      if (pod) pod.scale.set(k, 1, k);
    }
  }
  /** Post look overrides (studio kit values): { bloomStrength, bloomRadius, bloomThreshold, vignette, grain }. */
  const postOverride = {};
  function setPost(p = {}) {
    Object.assign(postOverride, p);
    applyPost();
  }
  function applyPost() {
    if (bloom) {
      if (postOverride.bloomStrength != null) bloom.strength = postOverride.bloomStrength;
      if (postOverride.bloomRadius != null) bloom.radius = postOverride.bloomRadius;
      if (postOverride.bloomThreshold != null) bloom.threshold = postOverride.bloomThreshold;
    }
    if (finish) {
      if (postOverride.vignette != null) finish.uniforms.uVignette.value = postOverride.vignette;
      if (postOverride.grain != null) finish.uniforms.uGrain.value = postOverride.grain;
    }
  }
  /** look v2: transparent canvas output (look bg 'off' / 'void'; the renderer needs alpha: true). The finish pass
   *  writes premultiplied alpha (photo ALPHA_OUT_GLSL); without post (low tier) the scene's own alpha goes out. */
  let transparent = false;
  function setTransparent(on) {
    transparent = !!on;
    if (finish) finish.uniforms.uAlphaOut.value = transparent ? 1 : 0;
  }
  /** Max-resolution interior shadows (stills). */
  function setShadowBoost(on) {
    const size = on ? 4096 : SETTINGS[q].interiorShadow;
    if (key.shadow.mapSize.x !== size) {
      key.shadow.mapSize.set(size, size);
      key.shadow.map?.dispose();
      key.shadow.map = null;
    }
  }

  /** Cheap power saving for embeds: render at 1x pixel ratio. */
  function setLowPower(on) {
    lowPower = !!on;
    resize(width, height);
  }

  /** Free everything this environment created (not the caller's textures, not the renderer). */
  function dispose() {
    if (disposed) return;
    disposed = true;
    const geos = new Set();
    const mats = new Set();
    for (const root of [room, lights]) {
      root.traverse((o) => {
        if (o.geometry) geos.add(o.geometry);
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.add(m));
        if (o.isLight) o.dispose(); // frees the shadow map render target
      });
      root.removeFromParent();
    }
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of ownedTextures) t.dispose();
    envRT?.dispose();
    if (composer) {
      for (const p of composer.passes) p.dispose?.();
      composer.dispose(); // both ping-pong render targets
      composer = null;
      bloom = null;
      finish = null;
    }
    if (envRT && scene.environment === envRT.texture) scene.environment = null;
    if (background && scene.background === background) scene.background = null;
    if (fog && scene.fog === fog) scene.fog = null;
    halosRef = null;
    cabinetRef = null;
  }

  setQuality(q);

  return {
    render,
    resize,
    setQuality,
    update,
    dispose,
    setLowPower,
    setMachineScale,
    setShadowBoost,
    setPost,
    setTransparent, // look v2
    get machineScale() { return machineScale; },
    mode: studio ? 'studio' : 'room',
    // extras (not part of the contract, handy for tuning / debugging)
    lights: { key, fills, roomKey, rim, deskLight, studioRims },
    get composer() {
      return composer;
    },
    get bloom() {
      return bloom;
    },
    room,
  };
}
