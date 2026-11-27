// Procedural, photoreal capsule-toy machine (the hero asset). See CONTRACT.md → "Machine".
//
//   const machine = createMachine({ envTexture, quality });
//   scene.add(machine.group);
//   machine.setCrankAngle(rad); machine.setWheelAngle(rad); machine.setDoorOpen(t); machine.update(dt);
//
// Everything is built from src/config.js + src/shared/mechanism.js so visuals line up with the physics
// colliders. Glass is NON-transmissive layered glass (glass.js) so transmissive capsules inside stay visible.
import * as THREE from 'three';
import { GLOBE, CRANK, COIN_SLOT, TRAY, DOOR, WHEEL } from '../config.js';
import { makeGlobeShellGeometry } from '../shared/mechanism.js';
import { buildBodyGeometry, buildBodyBottom, FOOT_H, SHAPE, hw0 } from './bodyGeometry.js';
import { createMaterials, setEnvMap } from './materials.js';
import { buildGlass } from './glass.js';
import { FRONT_DECOR } from './textures.js';
import { buildClassicBody } from './classicBody.js';
import {
  buildCollar, buildMechanism, buildTray, buildDoor, buildCrank, buildCoinSlot, buildLid, makeScrewFactory, DOOR_PIVOT,
} from './parts.js';

const QUALITY = {
  high: { lathe: 96, disc: 96, hole: 40, bevel: 4, globeW: 96, globeH: 64 },
  medium: { lathe: 72, disc: 72, hole: 32, bevel: 3, globeW: 72, globeH: 48 },
  low: { lathe: 48, disc: 48, hole: 24, bevel: 2, globeW: 56, globeH: 36 },
};

/**
 * @param {object} [opts]
 * @param {THREE.Texture|null} [opts.envTexture]  PMREM env map; optional (scene.environment works too)
 * @param {'high'|'medium'|'low'} [opts.quality]  tessellation + procedural texture resolution
 * @param {boolean} [opts.fins=true]             show WHEEL.fins (keep in sync with physics `finsEnabled`)
 * @param {'box'|'classic'} [opts.bodyStyle='box']  'classic' = lathed cast body + chrome mech plate + name badge
 *   (visual only; same mechanism/colliders). No coin slot / side sticker in this style.
 * @param {number[]} [opts.paintBase]          sRGB [r,g,b] albedo baked into the paint map (default candy red);
 *   pass a light neutral (e.g. [242,242,242]) and tint with materials.paint.color for recolourable bodies
 */
export function createMachine({ envTexture = null, quality = 'high', fins = true, paintBase, bodyStyle = 'box' } = {}) {
  const classic = bodyStyle === 'classic';
  const qName = QUALITY[quality] ? quality : 'high';
  const q = QUALITY[qName];
  const group = new THREE.Group();
  group.name = 'gachaMachine';
  const geos = [];

  // ── body ────────────────────────────────────────────────────────────────────────────────
  const { geometry: bodyG, uvInfo } = buildBodyGeometry(qName);
  const mats = createMaterials({ uvInfo, quality: qName, envMap: envTexture, paintBase });
  const screws = makeScrewFactory(mats);
  geos.push(bodyG, ...screws.geos);
  let body = new THREE.Mesh(bodyG, mats.paint);
  body.name = 'body'; body.castShadow = true; body.receiveShadow = true;
  const classicBody = classic ? buildClassicBody(mats, q) : null;
  if (classicBody) { geos.push(...classicBody.geos); group.add(classicBody.group); body = classicBody.group.getObjectByName('bodyShell'); }
  else group.add(body);
  const bottomG = buildBodyBottom();
  geos.push(bottomG);
  const bottom = new THREE.Mesh(bottomG, mats.rubber);
  bottom.name = 'bodyBottom';
  if (!classic) group.add(bottom);
  // rubber feet
  const footG = new THREE.CylinderGeometry(0.0115, 0.0125, FOOT_H, 24);
  footG.translate(0, FOOT_H / 2, 0);
  geos.push(footG);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const f = new THREE.Mesh(footG, mats.rubber);
    f.position.set(x * 0.128, 0, z * 0.119); f.castShadow = false; f.receiveShadow = true; f.name = 'foot';
    if (!classic) group.add(f);
  }

  // ── collar / interior mechanism / tray ─────────────────────────────────────────────────
  const collar = buildCollar(mats, q); geos.push(...collar.geos); group.add(collar.group);
  const mech = buildMechanism(mats, q, screws, { fins }); geos.push(...mech.geos); group.add(mech.fixed, mech.wheel);
  const tray = buildTray(mats); geos.push(...tray.geos); group.add(tray.group);

  // ── front hardware ──────────────────────────────────────────────────────────────────────
  const door = buildDoor(mats, q, screws); geos.push(...door.geos); group.add(door.fixed, door.pivot);
  const crank = buildCrank(mats, q); geos.push(...crank.geos); group.add(crank.plate, crank.handle);
  const coin = buildCoinSlot(mats); geos.push(...coin.geos); if (!classic) group.add(coin.group);

  // ── side details: sticker «КАПСУЛЫ · 100» and the coin-box lock (right side face) ─────────
  const taper = Math.atan((SHAPE.hwBottom - SHAPE.hwTop) / (SHAPE.yTaper1 - SHAPE.yTaper0));
  const sideMount = (obj, y, z, lift) => {
    obj.position.set(hw0(y) + lift, y, z);
    obj.rotation.set(0, Math.PI / 2, 0);
    obj.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), taper);   // follow the inward lean of the side
    return obj;
  };
  const st = FRONT_DECOR.sticker;
  const stickerG = new THREE.PlaneGeometry(st.w, st.h);
  geos.push(stickerG);
  const sticker = new THREE.Mesh(stickerG, mats.sticker);
  sticker.name = 'sticker'; sticker.receiveShadow = true;
  if (!classic) group.add(sideMount(sticker, st.y, st.z, 0.0002));
  const lock = new THREE.Group(); lock.name = 'sideLock';
  {
    const lk = FRONT_DECOR.lock;
    const escG = new THREE.CylinderGeometry(lk.r, lk.r + 0.0008, 0.0026, 40);
    escG.rotateX(Math.PI / 2); escG.translate(0, 0, 0.0011);
    const plugG = new THREE.CylinderGeometry(0.0062, 0.0062, 0.0016, 32);
    plugG.rotateX(Math.PI / 2); plugG.translate(0, 0, 0.0027);
    const keyG = new THREE.PlaneGeometry(0.0011, 0.0068); keyG.translate(0, 0, 0.00356);
    const keyTopG = new THREE.CircleGeometry(0.0013, 16); keyTopG.translate(0, 0.0026, 0.00356);
    geos.push(escG, plugG, keyG, keyTopG);
    const esc = new THREE.Mesh(escG, mats.chrome); esc.castShadow = true; esc.receiveShadow = true;
    const plug = new THREE.Mesh(plugG, mats.brass); plug.receiveShadow = true;
    lock.add(esc, plug, new THREE.Mesh(keyG, mats.blackSlot), new THREE.Mesh(keyTopG, mats.blackSlot));
    if (!classic) group.add(sideMount(lock, lk.y, lk.z, -0.0004));
  }

  // ── lid & glass ─────────────────────────────────────────────────────────────────────────
  const lid = buildLid(mats, q); geos.push(...lid.geos); group.add(lid.group);
  const outerG = makeGlobeShellGeometry(GLOBE.radiusOuter, { widthSegments: q.globeW, heightSegments: q.globeH });
  const innerG = makeGlobeShellGeometry(GLOBE.radiusInner, { widthSegments: q.globeW, heightSegments: q.globeH });
  geos.push(outerG, innerG);
  const glass = buildGlass({ outerGeometry: outerG, innerGeometry: innerG, envMap: envTexture, roughnessMap: mats.glassSmudge });
  group.add(glass.group);

  // ── pick proxies (invisible but raycastable) ───────────────────────────────────────────
  const proxyCrankG = new THREE.CylinderGeometry(CRANK.plateRadius + 0.004, CRANK.plateRadius + 0.004, CRANK.handleDepth + 0.012, 32);
  proxyCrankG.rotateX(Math.PI / 2);
  proxyCrankG.translate(CRANK.center[0], CRANK.center[1], CRANK.center[2] + (CRANK.handleDepth + 0.012) / 2);
  const proxyDoorG = new THREE.BoxGeometry(2 * DOOR.halfWidth + 0.012, DOOR.hingeY - DOOR.bottomY + 0.01, 0.018);
  proxyDoorG.translate(0, -(DOOR.hingeY - DOOR.bottomY) / 2 - 0.002, 0.004);
  const proxyCoinG = new THREE.BoxGeometry(COIN_SLOT.plateWidth + 0.012, COIN_SLOT.plateHeight + 0.010, 0.02);
  proxyCoinG.translate(COIN_SLOT.center[0], COIN_SLOT.center[1], COIN_SLOT.center[2] + 0.008);
  geos.push(proxyCrankG, proxyDoorG, proxyCoinG);
  const mkProxy = (g, part) => {
    const m = new THREE.Mesh(g, mats.pickProxy);
    m.name = `pick:${part}`; m.userData.pickPart = part; m.renderOrder = -1;
    m.castShadow = false; m.receiveShadow = false;
    m.userData.noAO = true;
    return m;
  };
  const pick = { crank: mkProxy(proxyCrankG, 'crank'), door: mkProxy(proxyDoorG, 'door'), coinSlot: mkProxy(proxyCoinG, 'coinSlot') };
  group.add(pick.crank);
  if (!classic) group.add(pick.coinSlot);
  door.pivot.add(pick.door);            // follows the flap when it swings open

  // ── anchors (machine-local = world when the group sits at the origin) ─────────────────
  const anchors = {
    crankCenter: new THREE.Vector3(...CRANK.center),
    coinSlot: new THREE.Vector3(COIN_SLOT.center[0], COIN_SLOT.center[1], COIN_SLOT.center[2] + 0.004),
    trayCenter: new THREE.Vector3(...TRAY.restPosition),
    doorHinge: new THREE.Vector3(0, DOOR.hingeY, DOOR.z),
  };

  // ── state & API ───────────────────────────────────────────────────────────────────────
  const hoverMats = { crank: [mats.chromeHandle], door: [mats.chromeDoor], coinSlot: [mats.chromeCoin] };
  const hoverLevel = { crank: 0, door: 0, coinSlot: 0 };
  // emissive lift per part (mirror chrome needs more than satin to read as "highlighted")
  const hoverGain = { crank: 0.22, door: 0.10, coinSlot: 0.14 };
  let hovered = null;
  let coinInserted = false, coinGlint = 0, coinShow = 0;
  const maxOpen = THREE.MathUtils.degToRad(DOOR.maxOpenDeg);

  function setCrankAngle(rad) { crank.handle.rotation.z = -rad; }
  function setWheelAngle(rad) { mech.wheel.rotation.y = rad; }
  function setDoorOpen(t) { door.pivot.rotation.x = -THREE.MathUtils.clamp(t, 0, 1) * maxOpen; }
  function setCoinInserted(on) {
    on = !!on;
    if (on && !coinInserted) coinGlint = 1;
    coinInserted = on;
  }
  function setHover(part) { hovered = part && hoverMats[part] ? part : null; }

  function update(dt = 1 / 60) {
    const k = 1 - Math.exp(-dt * 14);
    for (const part of Object.keys(hoverLevel)) {
      const target = hovered === part ? 1 : 0;
      hoverLevel[part] += (target - hoverLevel[part]) * k;
      if (Math.abs(target - hoverLevel[part]) < 1e-3) hoverLevel[part] = target;
      const extra = part === 'coinSlot' ? coinGlint * 0.35 : 0;
      for (const m of hoverMats[part]) m.emissiveIntensity = hoverLevel[part] * hoverGain[part] + extra;
    }
    coinGlint = Math.max(0, coinGlint - dt * 1.6);
    coinShow += ((coinInserted ? 1 : 0) - coinShow) * (1 - Math.exp(-dt * 10));
    coin.coin.visible = coinShow > 0.02;
    coin.coin.position.z = (1 - coinShow) * -0.004;      // slides out of the slot when consumed
    mats.brass.emissiveIntensity = coinGlint * 0.25;
  }

  function setEnvironment(tex) {
    setEnvMap(mats, tex);
    for (const m of [glass.materials.reflNear, glass.materials.reflFar]) { m.envMap = tex; m.needsUpdate = true; }
  }

  function dispose() {
    for (const g of new Set(geos)) g.dispose();
    for (const m of Object.values(mats)) if (m && m.isMaterial) m.dispose();
    for (const m of Object.values(glass.materials)) m.dispose();
    for (const t of mats._textures) t.dispose();
    group.removeFromParent();
  }

  update(0);
  return {
    group,
    setCrankAngle, setWheelAngle, setDoorOpen, setCoinInserted, setHover,
    pick, anchors,
    materials: {
      glass: glass.materials.reflNear, glassTint: glass.materials.tintNear,
      glassFar: glass.materials.reflFar, glassTintFar: glass.materials.tintFar,
      paint: mats.paint, paintPlain: mats.paintPlain, chrome: mats.chrome, chromeSatin: mats.chromeSatin,
      chromeHandle: mats.chromeHandle, chromeDoor: mats.chromeDoor, chromeCoin: mats.chromeCoin,
      zinc: mats.zinc, steelDark: mats.steelDark, cavity: mats.cavityMetal, rubber: mats.rubber, brass: mats.brass,
      priceLabel: mats.priceLabel, sticker: mats.sticker,
    },
    parts: { body, wheel: mech.wheel, handle: crank.handle, doorPivot: door.pivot, lid: lid.group, glass: glass.group, coin: coin.coin, collar: collar.group, sticker, badge: classicBody?.badge || null },
    badgeSize: classicBody?.badgeUV || null,
    bodyStyle: classic ? 'classic' : 'box',
    glassMaterials: glass.materials,
    update, setEnvironment, dispose,
    doorPivot: DOOR_PIVOT.clone(),
    wheelBottom: WHEEL.bottom,
  };
}
