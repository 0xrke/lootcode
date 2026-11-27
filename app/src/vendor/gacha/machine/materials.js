// PBR materials for the machine. One set per createMachine() call; geometries/materials are shared
// between all meshes of that machine and released by dispose().
import * as THREE from 'three';
import { makePaintMaps, makeSpunMetalMaps, makeStippleMaps, makeMicroRoughness, makePriceLabel, makeSticker, makeGlassSmudgeMap } from './textures.js';

export function createMaterials({ uvInfo, quality = 'high', envMap = null, paintBase } = {}) {
  const texSize = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512;
  const textures = [];
  const keep = (t) => { if (t) textures.push(t); return t; };

  const paintMaps = makePaintMaps(uvInfo, { size: texSize, ...(paintBase ? { base: paintBase } : {}) });
  Object.values(paintMaps).forEach(keep);
  const spun = makeSpunMetalMaps({ size: quality === 'low' ? 512 : 1024 });
  Object.values(spun).forEach(keep);
  const stipple = makeStippleMaps({ size: quality === 'low' ? 256 : 512 });
  Object.values(stipple).forEach(keep);
  const micro = keep(makeMicroRoughness({ size: quality === 'low' ? 256 : 512 }));
  const priceTex = keep(makePriceLabel('100'));
  const stickerTex = keep(makeSticker());
  const glassSmudge = keep(makeGlassSmudgeMap({ size: quality === 'low' ? 256 : 512 }));

  // Body paint: candy-red enamel under a glossy clear coat.
  const paint = new THREE.MeshPhysicalMaterial({
    name: 'paint',
    color: 0xffffff,
    map: paintMaps.map,
    roughness: 1.0, roughnessMap: paintMaps.ormMap,         // G channel holds absolute roughness
    aoMap: paintMaps.ormMap, aoMapIntensity: 1.0,            // R channel = baked crevice AO
    normalMap: paintMaps.normalMap, normalScale: new THREE.Vector2(1, 1),
    metalness: 0.0,
    clearcoat: 1.0, clearcoatMap: paintMaps.clearcoatMap,
    clearcoatRoughness: 0.22, clearcoatRoughnessMap: paintMaps.ormMap,   // 0.22 × G (≈0.3 → 0.066; grooves/dirt rougher)
    // a thick clear coat partly levels the small flutes; full-strength grooves in the coat alias into
    // "dashes" when they reflect a high-contrast HDRI at grazing angles
    clearcoatNormalMap: paintMaps.normalMap, clearcoatNormalScale: new THREE.Vector2(0.3, 0.3),
    specularIntensity: 0.6,
    sheen: 0.0,
  });
  // Same paint for lathed parts (collar) which have their own UVs: no body-specific maps.
  const paintPlain = new THREE.MeshPhysicalMaterial({
    name: 'paintPlain',
    color: new THREE.Color('#ac1018'),
    roughness: 0.42, roughnessMap: micro,
    clearcoat: 1.0, clearcoatRoughness: 0.07,
    specularIntensity: 0.6,
  });

  // Polished chrome (lid, lip ring, handle, door…).
  const chromeParams = {
    color: new THREE.Color('#f4f4f6'), metalness: 1.0, roughness: 0.11, roughnessMap: micro,
  };
  const chrome = new THREE.MeshPhysicalMaterial({ name: 'chrome', ...chromeParams });
  // Satin (bead-blasted / stippled) chrome for the coin-mech plate face.
  const chromeSatin = new THREE.MeshPhysicalMaterial({
    name: 'chromeSatin', color: new THREE.Color('#d9dadc'), metalness: 1.0, roughness: 0.36,
    roughnessMap: stipple.roughnessMap, normalMap: stipple.normalMap, normalScale: new THREE.Vector2(0.55, 0.55),
  });
  // UVs of all satin parts are in metres → 14 tiles per metre ≈ 0.14 mm per texel.
  stipple.normalMap.repeat.set(11, 11); stipple.roughnessMap.repeat.set(11, 11);
  // Separate instances for hoverable parts so their highlight doesn't leak to other chrome.
  const hoverGlow = { emissive: new THREE.Color('#fff4e6'), emissiveIntensity: 0 };
  const chromeHandle = new THREE.MeshPhysicalMaterial({ name: 'chromeHandle', ...chromeParams, ...hoverGlow });
  const chromeCoin = new THREE.MeshPhysicalMaterial({ name: 'chromeCoin', ...chromeParams, ...hoverGlow });
  const chromeDoor = chromeSatin.clone(); chromeDoor.name = 'chromeDoor';
  Object.assign(chromeDoor, { roughness: 0.30, emissive: new THREE.Color('#fff4e6'), emissiveIntensity: 0 });

  // Turned zinc die-cast (wheel, cover) and darker steel (base plate, floor ring).
  const zinc = new THREE.MeshPhysicalMaterial({
    name: 'zinc', color: new THREE.Color('#b3b6ba'), metalness: 1.0, roughness: 0.42,
    roughnessMap: spun.roughnessMap, normalMap: spun.normalMap, normalScale: new THREE.Vector2(1, 1),
  });
  const steelDark = new THREE.MeshPhysicalMaterial({
    name: 'steelDark', color: new THREE.Color('#55585c'), metalness: 0.9, roughness: 0.5,
    roughnessMap: spun.roughnessMap,
  });
  // Interior of the tray / chute: dark galvanised sheet metal, dimmed env (it is a cavity).
  const cavityMetal = new THREE.MeshPhysicalMaterial({
    name: 'cavityMetal', color: new THREE.Color('#4a4c50'), metalness: 0.75, roughness: 0.55,
    roughnessMap: micro, vertexColors: true, envMapIntensity: 0.55, side: THREE.DoubleSide,
  });
  const rubber = new THREE.MeshPhysicalMaterial({ name: 'rubber', color: new THREE.Color('#141414'), roughness: 0.86, metalness: 0 });
  const rubberMat = new THREE.MeshPhysicalMaterial({
    name: 'rubberMat', color: new THREE.Color('#1c1c1d'), roughness: 0.8, metalness: 0, vertexColors: true, envMapIntensity: 0.6,
  });
  const blackSlot = new THREE.MeshBasicMaterial({ name: 'blackSlot', color: 0x050505 });
  const brass = new THREE.MeshPhysicalMaterial({ name: 'brass', color: new THREE.Color('#d9b56a'), metalness: 1, roughness: 0.22, emissive: new THREE.Color('#ffd27a'), emissiveIntensity: 0 });
  const priceLabel = new THREE.MeshPhysicalMaterial({ name: 'priceLabel', map: priceTex, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.08 });
  const sticker = new THREE.MeshPhysicalMaterial({
    name: 'sticker', map: stickerTex, transparent: true, alphaTest: 0.35, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.25,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  // Invisible but raycastable pick proxies (Raycaster skips visible=false meshes).
  const pickProxy = new THREE.MeshBasicMaterial({ name: 'pickProxy', colorWrite: false, depthWrite: false, transparent: true, opacity: 0 });

  const all = { paint, paintPlain, chrome, chromeSatin, chromeHandle, chromeDoor, chromeCoin, zinc, steelDark, cavityMetal,
    rubber, rubberMat, blackSlot, brass, priceLabel, sticker, pickProxy };
  if (envMap) setEnvMap(all, envMap);
  return { ...all, _textures: textures, micro, glassSmudge };
}

/** Assign an explicit env map to every lit material (optional — scene.environment also works). */
export function setEnvMap(mats, envMap) {
  for (const m of Object.values(mats)) {
    if (m && m.isMeshStandardMaterial) { m.envMap = envMap; m.needsUpdate = true; }
  }
}
