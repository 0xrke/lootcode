// Photo pipeline: shared grayscale "imperfection" maps (fingerprints, smears, scratches, dust).
//
//   const maps = await loadImperfectionMaps('/machines/shared/tex/');
//   maps.paint | fingerprints | smear | scratches | ball | desk   (THREE.Texture, linear, repeat-wrapped)
//   maps.dispose()
//
// The six .webp files are pre-baked (gain/bias already applied, see shots/photoreal/materials/_lab-src/bake.py)
// grayscale maps from ambientCG (CC0). Shaders read the RED channel (layerPatch in patch.js), so the maps
// are uploaded as single-channel R8 textures where the browser can (about 6 MB of GPU memory with mipmaps
// instead of ~25 MB as RGBA); on any failure they fall back to a regular RGBA upload.
// Plain ES module: three only.
import * as THREE from 'three';

export const IMPERFECTION_FILES = {
  paint: 'paint-imperf.webp',          // lacquer: dust + micro-scratches (clearcoat / base roughness breakup)
  fingerprints: 'glass-fingerprints.webp', // glass: fingerprint roughness
  smear: 'glass-smear.webp',           // glass: faint smear (opacity)
  scratches: 'chrome-scratches.webp',  // chrome: fine swirl scratches (roughness)
  ball: 'ball-imperf.webp',            // balls / capsules: vinyl roughness breakup
  desk: 'desk-plastic.webp',           // claw desk: textured plastic roughness
};

/** Load one map → ImageBitmap (preferred, decoded off the main thread) or HTMLImageElement. */
async function loadImage(url) {
  if (typeof fetch === 'function' && typeof createImageBitmap === 'function') {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status}`);
      const blob = await res.blob();
      return await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    } catch (e) {
      // fall through to <img> (e.g. createImageBitmap options unsupported)
      void e;
    }
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`[photo] failed to load ${url}`));
    img.src = url;
  });
}

function makeTexture(image, { r8 = true, anisotropy = 8 } = {}) {
  const t = new THREE.Texture(image);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy; // three clamps to the GPU maximum
  t.flipY = false;           // tiling noise: orientation is irrelevant (and ImageBitmap ignores UNPACK_FLIP_Y)
  if (r8) {
    // WebGL2 accepts RED / UNSIGNED_BYTE uploads from DOM image sources; the driver keeps the R channel
    t.format = THREE.RedFormat;
    t.type = THREE.UnsignedByteType;
  }
  t.needsUpdate = true;
  return t;
}

/**
 * @param {string} [base='/machines/shared/tex/'] URL folder holding the six .webp maps
 * @param {{ r8?: boolean, anisotropy?: number }} [opts]
 * @returns {Promise<{paint:THREE.Texture, fingerprints:THREE.Texture, smear:THREE.Texture, scratches:THREE.Texture, ball:THREE.Texture, desk:THREE.Texture, dispose():void}>}
 */
export async function loadImperfectionMaps(base = '/machines/shared/tex/', opts = {}) {
  let b = base || '';
  if (b && !b.endsWith('/')) b += '/';
  const entries = await Promise.all(Object.entries(IMPERFECTION_FILES).map(async ([k, f]) => [k, await loadImage(b + f)]));
  const out = {};
  for (const [k, img] of entries) out[k] = makeTexture(img, opts);
  Object.defineProperty(out, 'dispose', {
    enumerable: false,
    value() {
      for (const k of Object.keys(IMPERFECTION_FILES)) {
        const t = out[k];
        if (!t) continue;
        t.dispose();
        if (t.image && typeof t.image.close === 'function') t.image.close(); // ImageBitmap
      }
    },
  });
  return /** @type {any} */ (out);
}
