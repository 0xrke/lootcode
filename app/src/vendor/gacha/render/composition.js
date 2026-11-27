// look v3: the gacha COMPOSITION VARIANT gv 2 (embed option look.gv, dev URL ?gv=2). New file, three only.
// Why (shots/look3/gacha/DIAGNOSIS.md): next to the claw page the owner likes, the globe reads as a wall of small,
// glinting confetti — 296 capsules of 0.020 m (52 visible at 139 px vs. the claw's 19 at 161 px), each with its own
// glint, no light direction inside the globe, a busy glass shell over all of it and black behind the pile (backdrop
// L 0.02–0.09 vs. the claw's lit back panel 0.22). gv 2 answers each point; production (gv 1) never calls this module.
//   - capsules: config.js CAPSULE_V2 (fewer, bigger: 128 × 0.025 m; setCapsuleVariant, applied by the embed),
//   - light: the globe's cap light (game/capsuleView.js setCapLight) ≈ 3× brighter, a little lower and tighter, so the
//     pile is lit from above like the claw's top LED bar: a bright top, the lower capsules recede,
//   - glass: calmer shell — the additive reflection layers at ~half strength, a lighter grazing tint (still clear),
//   - backing: a soft, warm-violet halo on a plane behind the globe (the claw's calm lit back panel), so the air above
//     the pile and the glass silhouette sit on a mid-tone instead of the black sweep; hidden on transparent looks.
//
//   const comp = installComposition({ stage, machine, capsules, rig, style });   // → { restyle(style), apply(), dispose() }
import * as THREE from 'three';

export const GV2 = {
  // rig-local; gain / (d² + soft²) on the capsules (production CAP_LIGHT in render/photoProfile.js: gain .16, soft .13, y .7)
  capLight: { pos: [0, 0.66, 0.03], gain: 0.5, soft: 0.11 },
  // opacity of the additive reflection layers (AdditiveBlending: SrcAlpha·One, so opacity scales the reflection) and
  // the tint layers' grazing alpha (machine/glass.js: near .42 / far .30)
  glass: { reflNear: 0.5, reflFar: 0.35, tintNearMax: 0.3, tintFarMax: 0.2 },
  // halo plane behind the globe, turned to the close-up lens (azimuth 14°); colour = mix(base, LED, ledMix)
  backing: { dist: 0.42, y: 0.47, size: 0.9, base: '#6b4f9c', ledMix: 0.25, gain: 0.3, azimuthDeg: 14 },
};

/** Soft round halo (alpha in the texture's luminance; additive use). */
function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  rg.addColorStop(0, '#ffffff');
  rg.addColorStop(0.35, '#b8b8b8');
  rg.addColorStop(0.7, '#3a3a3a');
  rg.addColorStop(1, '#000000');
  g.fillStyle = rg;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/**
 * @param {object} o
 * @param {object} o.stage     createStage() result
 * @param {object} o.machine   createMachine() result (glassMaterials)
 * @param {object} o.capsules  createCapsuleView() result (setCapLight)
 * @param {THREE.Object3D} o.rig  machine + capsules group (the halo is added to it, so it follows size / floor)
 * @param {object} [o.style]   embed style (LED colour tints the halo)
 */
export function installComposition({ stage, machine, capsules, rig, style }) {
  const C = GV2;
  capsules.setCapLight({ pos: C.capLight.pos, gain: C.capLight.gain, soft: C.capLight.soft });

  const G = machine.glassMaterials;
  const saved = {
    reflNear: G.reflNear.opacity, reflFar: G.reflFar.opacity,
    tintNear: G.tintNear.uniforms.uMaxAlpha.value, tintFar: G.tintFar.uniforms.uMaxAlpha.value,
  };
  G.reflNear.opacity = C.glass.reflNear;
  G.reflFar.opacity = C.glass.reflFar;

  const B = C.backing;
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(B.size, B.size), new THREE.MeshBasicMaterial({
    map: haloTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  halo.name = 'gv2Backing';
  halo.renderOrder = -0.5;
  halo.raycast = () => {};
  halo.userData.noAO = true;
  const az = THREE.MathUtils.degToRad(B.azimuthDeg);
  halo.position.set(-Math.sin(az) * B.dist, B.y, -Math.cos(az) * B.dist);
  halo.rotation.y = az;
  rig.add(halo);

  // after every styler apply (it restores the tint layers to the globe finish): the clear globe (finish 0) gets the
  // lighter grazing tint; tinted / frosted globes keep their own
  let last = style;
  function restyle(s = last) {
    last = s;
    const col = new THREE.Color(B.base).lerp(new THREE.Color(s?.led || '#ffffff'), B.ledMix);
    halo.material.color.copy(col).multiplyScalar(B.gain);
    halo.visible = !stage.studio?.transparent;   // look bg 'off' / 'void': the host page is the backdrop
    if (!s?.globe) { G.tintNear.uniforms.uMaxAlpha.value = C.glass.tintNearMax; G.tintFar.uniforms.uMaxAlpha.value = C.glass.tintFarMax; }
  }
  restyle(style);

  return {
    halo,
    params: C,   // lab handle: edit, then apply(style)
    restyle,
    /** lab: re-apply GV2 after editing it (window.__gachaEmbed._debug.comp) */
    apply(s) {
      capsules.setCapLight({ pos: C.capLight.pos, gain: C.capLight.gain, soft: C.capLight.soft });
      G.reflNear.opacity = C.glass.reflNear; G.reflFar.opacity = C.glass.reflFar;
      const a = THREE.MathUtils.degToRad(B.azimuthDeg);
      halo.position.set(-Math.sin(a) * B.dist, B.y, -Math.cos(a) * B.dist); halo.rotation.y = a;
      halo.scale.setScalar(B.size / halo.geometry.parameters.width);
      restyle(s);
    },
    dispose() {
      G.reflNear.opacity = saved.reflNear; G.reflFar.opacity = saved.reflFar;
      G.tintNear.uniforms.uMaxAlpha.value = saved.tintNear; G.tintFar.uniforms.uMaxAlpha.value = saved.tintFar;
      halo.removeFromParent(); halo.geometry.dispose(); halo.material.map.dispose(); halo.material.dispose();
    },
  };
}
