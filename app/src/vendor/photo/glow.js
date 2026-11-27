// look v2: the 'glow' background — a dark seamless studio sweep with a soft pink haze on the left and a blue haze on
// the right (design refs design/pages/img/m1.jpg, m2.jpg, hero.jpg). New file. Plain ES module: three only.
//
//   const glow = createGlowSweep({ scale, yaw, quality });   // → { group, setView({ yaw, scale }), setGain(k, mirrorK), dispose() }
//   hall.group.add(glow.group)                                // hall-local: the hall floor is at local y = 0
//
// One painted backplate on a cylinder segment centred behind the machine (as seen from the default lens): a
// near-black violet vertical gradient, two big smoke-textured colour blooms (pink screen-left, blue screen-right)
// that are brightest just above the floor line, and a faint warm-violet glow in the middle so the subject separates.
// The glossy hall floor mirrors it (planar reflection), which gives the coloured floor streaks of hero.jpg. fog: false
// (the plate is its own atmosphere); tone-mapped with the scene (ACES), so the HDR gain sets how hot the haze reads.
import * as THREE from 'three';

/** Tunables (scale 1 = the claw: lens ≈ 5 m from the machine; the gacha passes ≈ 0.6). */
export const GLOW = {
  radius: 4.6,          // sweep radius (m, × scale)
  height: 4.2,          // sweep height above the floor (m, × scale)
  arc: 2.5,             // cylinder segment (rad) centred behind the machine
  gain: 1.15,           // HDR gain of the plate (sRGB texture × gain)
  mirrorGain: 3.6,      // extra gain while the floor's planar reflection renders (a wet studio floor: the haze is
                        // mirrored right under the horizon as in hero.jpg; the machine's own reflection stays as is).
                        // Kept so the floor right under the horizon stays a touch darker than the wall above it (no step)
  pink: '#ff36c0',      // hot pink (ACES pulls #ff2d8a towards red; a bluer pink lands on the refs' magenta)
  blue: '#1f86ff',
  // look v2 r2 (taste panel: "the blue bloom floods the right half of the close frame — top-right (1,18,142), pure royal
  // blue — while the pink barely enters (14,2,15); hero.jpg: left (160,6,78), right (2,36,81)"): the pink bloom is
  // stronger than the blue one, and the blue leans cyan so ACES does not saturate it to royal blue
  pinkK: 1.15,
  blueK: 0.95,
  blueTint: '#1aa6ff',
  mid: '#3a1a5c',       // faint violet behind the subject
  base: [8, 5, 14],     // floor-line colour of the dark sweep (sRGB 0-255)
  top: [3, 2, 6],
};

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The backplate: u runs along the arc (u = 0 → screen RIGHT, the cylinder's theta grows to screen left), v up.
 *  `du`: offset of the two colour blooms from the plate centre (fraction of the arc). */
function plateTexture(lowRes, du, widthK = 1, colors = null) {   // look v2 r2: + widthK (bloom width); look v3 polish: + colors { pink, blue }
  const W = lowRes ? 1024 : 2048, H = lowRes ? 512 : 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  // dark sweep: vertical gradient, darkest at the top
  const vg = g.createLinearGradient(0, 0, 0, H);
  vg.addColorStop(0, `rgb(${GLOW.top})`);
  vg.addColorStop(0.55, `rgb(${GLOW.top.map((v, i) => Math.round((v + GLOW.base[i]) / 2))})`);
  vg.addColorStop(1, `rgb(${GLOW.base})`);
  g.fillStyle = vg;
  g.fillRect(0, 0, W, H);
  const r = rng(29);
  g.globalCompositeOperation = 'lighter';
  // a colour bloom: big soft ellipse (brightest low, just above the floor line) broken up by smoke puffs
  const bloom = (cx, color, k, spread) => {   // spread: horizontal stretch of the bloom
    const col = new THREE.Color(color);
    const rgb = `${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)}`;
    const cy = H * 0.86;
    g.save();
    g.translate(cx, cy);
    g.scale(spread, 1);
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, H * 0.62);
    rg.addColorStop(0, `rgba(${rgb},${0.55 * k})`);
    rg.addColorStop(0.3, `rgba(${rgb},${0.3 * k})`);
    rg.addColorStop(0.65, `rgba(${rgb},${0.08 * k})`);
    rg.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = rg;
    g.fillRect(-W, -H, 2 * W, 2 * H);
    g.restore();
    // smoke: soft blurred puffs inside the bloom (low frequency only — no grain at DSF 2)
    g.save();
    g.filter = `blur(${Math.round(H * 0.035)}px)`;
    for (let i = 0; i < 22; i++) {
      const x = cx + (r() - 0.5) * W * 0.32 * spread, y = cy - r() * H * 0.62, rad = H * (0.05 + r() * 0.1);
      const fall = Math.max(0, 1 - Math.hypot((x - cx) / (W * 0.22 * spread), (y - cy) / (H * 0.7)));
      g.fillStyle = `rgba(${rgb},${(0.05 + r() * 0.09) * k * fall})`;
      g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  };
  bloom(W * (0.5 + du), colors?.pink || GLOW.pink, GLOW.pinkK, 0.8 * widthK);         // screen left (look v2 r2: k 1 → pinkK; look v3 polish: colors)
  bloom(W * (0.5 - du), colors?.blue || GLOW.blueTint, GLOW.blueK, 0.8 * widthK);     // screen right (look v2 r2: blue → blueTint, k 1 → blueK)
  // faint violet behind the subject, kept low so the machine's silhouette reads against it
  {
    // look v4: with custom bloom colours the middle haze is their blend at the stock haze's brightness (the fixed violet
    // turned a green / gold machine's backdrop mauve)
    const col = new THREE.Color(GLOW.mid);
    if (colors?.pink && colors?.blue) {
      const lum = (c) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722, l0 = lum(col);
      col.copy(new THREE.Color(colors.pink)).lerp(new THREE.Color(colors.blue), 0.5);
      col.multiplyScalar(l0 / Math.max(1e-4, lum(col)));
    }
    const rgb = `${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)}`;
    g.save();
    g.translate(W / 2, H * 0.78);
    g.scale(2.2, 1);
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, H * 0.55);
    rg.addColorStop(0, `rgba(${rgb},0.35)`);
    rg.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = rg;
    g.fillRect(-W, -H, 2 * W, 2 * H);
    g.restore();
  }
  g.globalCompositeOperation = 'source-over';
  // the plate's top fades to black (no visible upper edge when the lens looks up at the claw marquee)
  const tg = g.createLinearGradient(0, 0, 0, H * 0.45);
  tg.addColorStop(0, 'rgba(2,1,4,1)');
  tg.addColorStop(1, 'rgba(2,1,4,0)');
  g.fillStyle = tg;
  g.fillRect(0, 0, W, H * 0.45);
  // the foot darkens towards the floor line (cove occlusion): the wall / floor crease stays dark-on-dark, so neither
  // the mirrored floor (high / medium) nor the unreflective low-tier floor shows a step at the horizon
  const bg = g.createLinearGradient(0, H * 0.8, 0, H);
  bg.addColorStop(0, `rgba(${GLOW.base},0)`);
  bg.addColorStop(1, `rgba(${GLOW.base},0.7)`);
  g.fillStyle = bg;
  g.fillRect(0, H * 0.8, W, H * 0.2);
  // and its two ends fade to the sweep colour (the env capture sees the whole arc; no seam where it stops)
  for (const [x0, x1] of [[0, W * 0.06], [W, W * 0.94]]) {
    const eg = g.createLinearGradient(x0, 0, x1, 0);
    eg.addColorStop(0, `rgba(${GLOW.top},1)`);
    eg.addColorStop(1, `rgba(${GLOW.top},0)`);
    g.fillStyle = eg;
    g.fillRect(Math.min(x0, x1), 0, Math.abs(x1 - x0), H);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * @param {object} [o]
 * @param {number} [o.scale=1]  layout scale (sweep radius / height); the claw 1, the gacha ≈ 0.6
 * @param {number} [o.yaw=0.3]  view azimuth (rad) the plate is centred for (camera at (sin yaw, ·, cos yaw))
 * @param {number} [o.spreadDeg=28]  angle (seen from the machine) between the plate centre and each colour bloom: the
 *                                   blooms should sit near the frame edges of the default lens
 * @param {number} [o.widthK=1]  look v2 r2: width of the colour blooms (1 ≈ ±36° of arc; a long lens close-up wants
 *                                 narrower ones, or they wash over the whole frame)
 * @param {'high'|'medium'|'low'} [o.quality]
 * @param {THREE.Camera} [o.camera]  the main camera: any other camera except cube captures (= the floor reflection's
 *                                   virtual camera) sees the plate × GLOW.mirrorGain
 */
export function createGlowSweep({ scale = 1, yaw = 0.3, spreadDeg = 28, widthK = 1, quality = 'high', camera = null, colors = null } = {}) {   // look v3 polish: + colors (tonal theme: the two blooms in its hue)
  const group = new THREE.Group();
  group.name = 'photo-glow';
  const duOf = (deg) => Math.min(0.42, (deg * Math.PI / 180) / GLOW.arc);
  let tex = plateTexture(quality === 'low', duOf(spreadDeg), widthK, colors);
  // opaque, depth-writing: the hall floor plane runs on past the sweep and must not draw over its foot
  const mat = new THREE.MeshBasicMaterial({
    name: 'photo-glow-sweep', map: tex, side: THREE.BackSide, fog: false,
    color: new THREE.Color(1, 1, 1).multiplyScalar(GLOW.gain),
  });
  let gainK = 1, mirrorK = 1;
  let geo = null;
  const mesh = new THREE.Mesh(undefined, mat);
  mesh.name = 'photo-glow-sweep';
  mesh.renderOrder = -3;
  mesh.raycast = () => {};
  mesh.userData.noAO = true;
  // the reflector's oblique-near-plane projection skews the far plane: frustum culling dropped the sweep from the
  // floor reflection
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (_r, _s, cam) => {
    const mirror = camera && cam !== camera && cam.parent?.type !== 'CubeCamera';
    mat.color.setScalar(GLOW.gain * gainK * (mirror ? GLOW.mirrorGain * mirrorK : 1));
  };
  group.add(mesh);

  function build(k, y) {
    geo?.dispose();
    const R = GLOW.radius * k, H = GLOW.height * k;
    // theta = 0 → +z (front); behind the machine for a lens at azimuth `y` is theta = y + π
    geo = new THREE.CylinderGeometry(R, R, H + 0.1, quality === 'low' ? 48 : 96, 1, true, y + Math.PI - GLOW.arc / 2, GLOW.arc);
    geo.translate(0, H / 2 - 0.05, 0);   // foot 5 cm below the floor line (the floor hides the cut)
    mesh.geometry = geo;
  }
  let cur = { scale, yaw, spreadDeg, widthK };
  build(scale, yaw);

  return {
    group, mesh, material: mat,
    /** Re-centre / re-size the sweep (e.g. another default lens azimuth) or move the colour blooms. */
    setView({ yaw: y = cur.yaw, scale: k = cur.scale, spreadDeg: sp = cur.spreadDeg, widthK: wk = cur.widthK } = {}) {
      if (sp !== cur.spreadDeg || wk !== cur.widthK) { tex.dispose(); tex = plateTexture(quality === 'low', duOf(sp), wk, colors); mat.map = tex; }
      if (y !== cur.yaw || k !== cur.scale) build(k, y);
      cur = { yaw: y, scale: k, spreadDeg: sp, widthK: wk };
    },
    /** Plate brightness multiplier (1 = GLOW.gain) and of its extra mirror gain (1 = GLOW.mirrorGain): a lens close
     *  to the floor sees a stronger (grazing) reflection, so the gacha passes < 1 to keep the horizon free of a step. */
    setGain(k, mirror = mirrorK) { gainK = k; mirrorK = mirror; mat.color.setScalar(GLOW.gain * k); },
    /** look v4: recolour the two blooms at runtime ({ pink, blue } hex, null = the stock pink / blue): the plate is
     *  re-painted (one small canvas texture), nothing else changes. */
    setColors(c = null) {   // look v4
      if ((c?.pink || null) === (colors?.pink || null) && (c?.blue || null) === (colors?.blue || null)) return;
      colors = c;
      tex.dispose(); tex = plateTexture(quality === 'low', duOf(cur.spreadDeg), cur.widthK, colors); mat.map = tex;
    },
    dispose() { group.removeFromParent(); geo?.dispose(); mat.dispose(); tex.dispose(); },
  };
}
