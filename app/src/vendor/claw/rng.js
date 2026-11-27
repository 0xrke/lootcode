// Seeded pseudo-random numbers (mulberry32) with small helpers.
// Every random decision that affects the game (ball spawn, grab outcome, slip
// moment) draws from a seeded stream, so `?seed=123` reproduces a session.

/** mulberry32: tiny, fast 32-bit PRNG. Returns () => float in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a hash of any value's string form -> uint32 (used to derive sub-seeds). */
export function hashSeed(value) {
  const s = String(value);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A non-deterministic seed for sessions without ?seed. */
export function randomSeed() {
  return (Math.floor(Math.random() * 4294967296) ^ Date.now()) >>> 0;
}

/**
 * createRng(seed) -> rng function returning [0,1) with helpers:
 *   rng.range(a, b), rng.int(n), rng.pick(arr), rng.chance(p), rng.sign(),
 *   rng.fork(label) -> independent deterministic sub-stream.
 */
export function createRng(seed) {
  const s = seed >>> 0;
  const next = mulberry32(s);
  const rng = () => next();
  rng.seed = s;
  rng.range = (a, b) => a + (b - a) * next();
  rng.int = (n) => Math.floor(next() * n);
  rng.pick = (arr) => arr[Math.floor(next() * arr.length)];
  rng.chance = (p) => next() < p;
  rng.sign = () => (next() < 0.5 ? -1 : 1);
  rng.fork = (label) => createRng(hashSeed(`${s}:${label}`));
  return rng;
}
