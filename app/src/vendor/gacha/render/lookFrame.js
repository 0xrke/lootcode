// look v2: framing variants of the gacha camera (embed option look.frame, see ../../photo/look.js). New file, three-free.
//
//   const box = gachaFrameBox(frame, { set: stage.studio, rig, machineH });   // → { halfH, halfW, cy } | null ('current')
//   const view = gachaFrameView(frame);                                       // → { theta, phi } | null ('current')
//
// The embed's fitCamera keeps its own fit (distance = max(halfH / tan(fov/2), halfW / (tan · aspect)) × 1.08) and
// only takes the box from here; the view direction is applied once when the frame changes (a drag-rotate survives
// resizes).
//  - 'close': the GLOBE close-up, the gacha's answer to the claw's play camera (owner: "the gacha is very far away,
//    needs a close-up like the claw"): the globe fills ~80 % of a square stage, lid on top, the name badge and the
//    collar at the bottom, the long lens ~12° above so the top of the pile shows; capsules ≈ 130–150 px at DSF 2
//    (the claw's play balls ≈ 160 px). The crank is out of frame here: the embed dollies to 'play' for a pull.
//  - 'play': the dispense shot while a pull runs (paid, turning, dropping, presenting): crank, chute / door and the
//    lower globe with the wheel, so the player sees the crank turn and the capsule fall; back to 'close' after.
//  - 'hero': a wider 3/4 view, the whole machine (with its plinth, if any) ≈ 90 % of the frame height.
// Machine-local coordinates: foot at the rig origin, lid top at machineH × rig scale.

export const GACHA_FRAMES = {
  // look v2 r2: tightened from the whole machine (lid … foot, halfW 0.25, elevation 7°: globe ≈ 43 % of the stage
  // width, capsules ≈ 75 px) to the globe; y0 / y1 in machine-local metres (badge 0.26–0.30, globe 0.29–0.63, lid 0.655)
  close: { azimuthDeg: 14, elevationDeg: 12, y0: 0.222, y1: 0.672, halfW: 0.2 },
  play: { azimuthDeg: 10, elevationDeg: 6, y0: 0.012, y1: 0.47, halfW: 0.2 },
  // r2: halfW .42 → .27, so a 3:4 card still is height-limited too (the machine fills ~90 % of the card height; at .42
  // the width bound won and the machine filled ~57 %)
  hero: { azimuthDeg: 30, elevationDeg: 6, fill: 0.9, halfW: 0.27 },
};

const D2R = Math.PI / 180;

/**
 * @param {'current'|'close'|'play'|'hero'} frame
 * @param {{ set: any, rig: { position: { y: number }, scale: { x: number, y: number } }, machineH: number }} o
 * @returns {{ halfH: number, halfW: number, cy: number } | null}
 */
export function gachaFrameBox(frame, { set, rig, machineH }) {
  const F = GACHA_FRAMES[frame];
  if (!F) return null;
  const foot = rig.position.y;
  const top = foot + machineH * rig.scale.y;
  if (F.y1 !== undefined) {
    const k = rig.scale.y;
    const bottom = foot + F.y0 * k, t = foot + F.y1 * k;
    return { halfH: (t - bottom) / 2, halfW: F.halfW * rig.scale.x, cy: (t + bottom) / 2 };
  }
  // hero: the whole set piece (plinth / column foot on the floor … lid), the fit's 1.08 margin included in `fill`
  const bottom = (set ? set.floorY : foot) - 0.02;
  const t = top + 0.02;
  return { halfH: (t - bottom) / 2 / (F.fill * 1.08), halfW: F.halfW, cy: (t + bottom) / 2 };
}

/**
 * Spherical direction of the lens for a frame (OrbitControls convention: theta = azimuth from +z towards +x,
 * phi = polar angle from +y). null for 'current' (the embed's own camera presets).
 * @param {'current'|'close'|'play'|'hero'} frame
 */
export function gachaFrameView(frame) {
  const F = GACHA_FRAMES[frame];
  return F ? { theta: F.azimuthDeg * D2R, phi: (90 - F.elevationDeg) * D2R } : null;
}
