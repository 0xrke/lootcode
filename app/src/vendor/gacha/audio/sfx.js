// ─────────────────────────────────────────────────────────────────────────────
// Sound effects — synthesised with Web Audio (see voices.js), no audio files.
//
//   const sfx = createSfx({ bus });   // subscribes to bus events, auto-unlocks on first gesture
//   sfx.play('ratchet'); sfx.play('collision', { kind: 'glass', strength: 0.7, position: [x, y, z] });
//
// Signal flow per voice:   voice → trim → StereoPanner ─┬─→ dry ─────────────┐
//                                                       └─→ send → Convolver ─┴→ glue comp → limiter → master → out
// The AudioContext is created lazily inside unlock() (i.e. inside a user gesture) so Chrome never
// logs the "AudioContext was not allowed to start" warning.
// ─────────────────────────────────────────────────────────────────────────────
import { Synth, VOICES, COLLISION_VOICE, SOUND_CASES } from './voices.js';

export { SOUND_CASES };
export const SOUND_NAMES = [...Object.keys(VOICES), 'collision'];

const STORAGE_KEY = 'gacha.sound';
const MAX_VOICES = 48;          // hard cap on simultaneously sounding voices (reverb tails live in the shared convolver)
const MAX_COLLISION_VOICES = 14;
const COLLISION_PER_SEC = 24;   // token-bucket refill rate for physics collision sounds
const COLLISION_BURST = 6;      // bucket capacity → at most 6 clacks in one instant
const COLLISION_MIN_GAP = { capsule: 0.022, glass: 0.03, metal: 0.026, wood: 0.03 };

/** Small room impulse response: pre-delay, a few early reflections, then a damped decaying tail. */
export function makeImpulse(ctx, { seconds = 1.5, decay = 1.25, preDelay = 0.012 } = {}) {
  const sr = ctx.sampleRate, len = Math.floor(sr * seconds);
  const ir = ctx.createBuffer(2, len, sr);
  const early = [[0.007, 0.5], [0.013, 0.36], [0.019, 0.3], [0.029, 0.22], [0.041, 0.16]];
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    const pd = Math.floor(preDelay * sr);
    let lp = 0;
    for (let i = pd; i < len; i++) {
      const tt = (i - pd) / sr;
      const env = Math.exp((-6.91 * tt) / decay);
      // one-pole low-pass that closes over time → high frequencies die first (absorptive shop interior)
      const a = 0.85 * Math.exp(-tt * 3.2) + 0.08;
      lp += a * ((Math.random() * 2 - 1) - lp);
      d[i] = lp * env * Math.min(1, tt / 0.02);
    }
    for (const [tt, g] of early) {
      const i = pd + Math.floor((tt + (ch ? 0.0017 : 0)) * sr);
      if (i < len) d[i] += g * (ch ? -1 : 1);
    }
  }
  return ir;
}

/** Master chain (also used for offline rendering). */
export function buildChain(ctx, { volume = 0.9, wet = 0.85 } = {}) {
  const dry = ctx.createGain();
  const send = ctx.createGain();
  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx);
  const wetGain = ctx.createGain(); wetGain.gain.value = wet;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -18; glue.knee.value = 10; glue.ratio.value = 3; glue.attack.value = 0.004; glue.release.value = 0.22;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.001; limiter.release.value = 0.1;
  const master = ctx.createGain(); master.gain.value = volume;
  dry.connect(glue);
  send.connect(convolver); convolver.connect(wetGain); wetGain.connect(glue);
  glue.connect(limiter); limiter.connect(master); master.connect(ctx.destination);
  return { dry, send, convolver, wetGain, glue, limiter, master };
}

/** Start one voice on `chain`. Returns { node, duration } or null for unknown names. */
function startVoice(ctx, synth, chain, name, opts = {}) {
  if (name === 'collision') name = COLLISION_VOICE[opts.kind] || 'clack';
  const spec = VOICES[name];
  if (!spec) return null;
  const trim = ctx.createGain(); trim.gain.value = spec.gain * (opts.volume ?? 1);
  const pan = ctx.createStereoPanner(); pan.pan.value = clamp(opts.pan ?? panFromPosition(opts.position), -1, 1);
  trim.connect(pan); pan.connect(chain.dry);
  const sendAmt = opts.reverb ?? spec.send;
  let sendGain = null;
  if (sendAmt > 0) { sendGain = ctx.createGain(); sendGain.gain.value = sendAmt; pan.connect(sendGain); sendGain.connect(chain.send); }
  const t = Math.max(ctx.currentTime + 0.004, opts.when ?? 0);
  const duration = spec.fn(synth, trim, t, opts);
  return { duration, disconnect() { pan.disconnect(); sendGain?.disconnect(); } };
}

// Machine is ±0.15 m wide — map world x to a gentle stereo position.
const panFromPosition = (p) => (Array.isArray(p) ? clamp(p[0] / 0.2, -1, 1) * 0.65 : 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/**
 * Render one sound offline through the same master chain (for tests / analysis).
 * @returns {Promise<AudioBuffer>}
 */
export async function renderOffline(name, opts = {}, { duration, sampleRate = 48000 } = {}) {
  if (!VOICES[name] && name !== 'collision') throw new Error(`unknown sound "${name}"`);
  const dur = duration ?? 4.6;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * sampleRate), sampleRate);
  const chain = buildChain(ctx);
  startVoice(ctx, new Synth(ctx), chain, name, { ...opts, when: 0.01 });
  return ctx.startRendering();
}

/** Peak / RMS (dBFS) of an AudioBuffer; RMS measured over the audible region (above −60 dBFS). */
export function measure(buffer) {
  let peak = 0, sum = 0, n = 0, first = -1, last = -1;
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  for (const d of chans) for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  const gate = Math.max(peak * 0.001, 1e-6);
  for (const d of chans) for (let i = 0; i < d.length; i++) {
    if (Math.abs(d[i]) > gate) { if (first < 0 || i < first) first = i; if (i > last) last = i; }
  }
  if (first >= 0) for (const d of chans) for (let i = first; i <= last; i++) { sum += d[i] * d[i]; n++; }
  const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
  return {
    peakDb: +db(peak).toFixed(1), rmsDb: +db(Math.sqrt(sum / Math.max(1, n))).toFixed(1),
    audibleSec: first >= 0 ? +((last - first) / buffer.sampleRate).toFixed(2) : 0, clipping: peak >= 1,
  };
}

/**
 * createSfx({ bus }) → { unlock, setEnabled, isEnabled, play, setVolume, context, dispose }
 * Subscribes to the game bus (see EVENT_MAP below). play() is a no-op until unlock() succeeded.
 */
export function createSfx({ bus, volume = 0.9, autoUnlock = true, storageKey = STORAGE_KEY } = {}) {
  let ctx = null, chain = null, synth = null;
  let enabled = readEnabled(storageKey);
  let active = 0, activeCollisions = 0;
  const offs = [];

  // ── collision rate limiting (token bucket + per-kind minimum gap) ──────────
  let tokens = COLLISION_BURST, lastRefill = 0;
  const lastKind = {};
  function allowCollision(kind, strength) {
    if (!(strength > 0.02)) return false;
    const now = performance.now() / 1000;
    tokens = Math.min(COLLISION_BURST, tokens + (now - lastRefill) * COLLISION_PER_SEC); lastRefill = now;
    const gap = COLLISION_MIN_GAP[kind] ?? 0.025;
    // a much stronger hit may interrupt the per-kind gap
    if (lastKind[kind] && now - lastKind[kind].t < gap && strength < lastKind[kind].s * 1.8) return false;
    if (tokens < 1 || activeCollisions >= MAX_COLLISION_VOICES) return false;
    if (active > MAX_VOICES * 0.6 && strength < 0.35) return false; // under load keep only meaningful hits
    tokens -= 1; lastKind[kind] = { t: now, s: strength };
    return true;
  }

  // ── twist creak: emit a grain whenever the twist progresses ────────────────
  let twistLast = 0, twistT = 0;
  function onTwist({ progress = 0 } = {}) {
    const now = performance.now() / 1000;
    if (progress < twistLast - 0.05) twistLast = progress; // reset / new capsule
    const dp = progress - twistLast, dt = now - twistT;
    if (dp > 0.006 && dt > 0.045) {
      play('creak', { progress, speed: clamp(dp / Math.max(dt, 0.016) / 2.5, 0.2, 1) });
      twistLast = progress; twistT = now;
    }
  }

  function play(name, opts = {}) {
    if (!enabled || !ctx || ctx.state !== 'running') return false;
    if (active >= MAX_VOICES && name !== 'fanfare') return false;
    try {
      const v = startVoice(ctx, synth, chain, name, opts);
      if (!v) { console.warn(`[sfx] unknown sound "${name}"`); return false; }
      const isCollision = name === 'collision';
      active++; if (isCollision) activeCollisions++;
      // Free the voice's nodes once it has finished; its reverb tail continues inside the shared convolver.
      setTimeout(() => { active--; if (isCollision) activeCollisions--; v.disconnect(); }, (v.duration + 0.15) * 1000);
      return true;
    } catch (e) {
      console.error('[sfx] play failed', name, e);
      return false;
    }
  }

  async function unlock() {
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        ctx = new AC({ latencyHint: 'interactive' });
        chain = buildChain(ctx, { volume: enabled ? volume : 0 });
        synth = new Synth(ctx);
      }
      if (ctx.state === 'suspended') await ctx.resume();
      if (ctx.state === 'running') removeGestureListeners();
      return ctx.state === 'running';
    } catch (e) {
      console.warn('[sfx] unlock failed', e);
      return false;
    }
  }

  function setEnabled(on) {
    enabled = !!on;
    try { localStorage.setItem(storageKey, enabled ? '1' : '0'); } catch { /* storage unavailable */ }
    if (chain) {
      const g = chain.master.gain, t = ctx.currentTime;
      g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(enabled ? volume : 0, t + 0.08);
    }
    if (enabled && ctx) unlock(); // never create the context outside a gesture
  }

  function setVolume(v) {
    volume = clamp(v, 0, 1.5);
    if (chain && enabled) chain.master.gain.setTargetAtTime(volume, ctx.currentTime, 0.03);
  }

  // ── auto-unlock on the first user gesture (capture phase, so nothing can swallow it) ──
  const gestureEvents = ['pointerdown', 'keydown', 'touchend'];
  const onGesture = () => { unlock(); };
  function removeGestureListeners() { for (const e of gestureEvents) window.removeEventListener(e, onGesture, true); }
  if (autoUnlock && typeof window !== 'undefined') for (const e of gestureEvents) window.addEventListener(e, onGesture, true);

  // ── bus wiring ─────────────────────────────────────────────────────────────
  if (bus) {
    const EVENT_MAP = {
      'crank:detent': () => play('ratchet'),
      'crank:locked': () => play('locked'),
      'coin:inserted': () => play('coinInsert'),
      'coin:rejected': () => play('coinReject'),
      'crank:turnComplete': () => play('coinDrop', { when: ctx ? ctx.currentTime + 0.05 : 0 }),
      'capsule:dropped': () => play('chute'),
      'capsule:landed': () => play('settle'),
      'capsule:collision': (p = {}) => {
        const kind = p.kind || 'capsule', strength = +p.strength || 0;
        if (allowCollision(kind, strength)) play('collision', { kind, strength, position: p.position });
      },
      'door:open': () => play('doorOpen'),
      'door:close': () => play('doorClose'),
      'capsule:picked': () => play('whoosh'),
      'capsule:twist': onTwist,
      'capsule:opened': () => play('pop'),
      'prize:revealed': (p = {}) => play('fanfare', { rarity: p.prize?.rarity ?? p.rarity }),
      'prize:collected': () => play('collect'),
      'ui:click': (p = {}) => play('click', { kind: p.kind }),
    };
    for (const [evt, fn] of Object.entries(EVENT_MAP)) offs.push(bus.on(evt, fn));
  }

  return {
    unlock,
    setEnabled,
    isEnabled: () => enabled,
    get enabled() { return enabled; },
    play,
    setVolume,
    get context() { return ctx; },
    get activeVoices() { return active; },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      removeGestureListeners();
      try { ctx?.close(); } catch { /* already closed */ }
      ctx = chain = synth = null;
    },
  };
}

function readEnabled(key) {
  try { return localStorage.getItem(key) !== '0'; } catch { return true; }
}
