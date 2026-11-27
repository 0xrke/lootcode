// ─────────────────────────────────────────────────────────────────────────────
// Foley-style sound synthesis for the gacha machine — no audio files.
//
// Every sound is built from three ingredients:
//   • modal partials  – sine oscillators with percussive exponential decays tuned to
//                       inharmonic ratios (metal bars, coins, glass, hollow plastic);
//   • filtered noise  – impact transients, scrapes, rumbles, air pops;
//   • stick-slip      – irregular pulse trains through resonant filters (hinge squeak,
//                       plastic twist creak).
//
// A voice is `fn(s, out, t, opts) → durationSeconds`, where `s` is the per-context Synth
// helper below, `out` is the voice's (mono) input node and `t` the start time.
// Voices work with any BaseAudioContext, so the exact same code renders offline for tests.
// ─────────────────────────────────────────────────────────────────────────────

const TAU_PER_T60 = 1 / 6.91; // setTargetAtTime time-constant that reaches −60 dB after `decay` seconds

// Musical note frequencies used by the fanfares (equal temperament, A4 = 440).
const N = {
  F3: 174.61, G3: 196.0, A3: 220.0, Bb3: 233.08, C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0,
  A4: 440.0, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, B5: 987.77,
  C6: 1046.5, D6: 1174.66, E6: 1318.51, F6: 1396.91, G6: 1567.98, A6: 1760.0, C7: 2093.0, D7: 2349.32,
  E7: 2637.02, G7: 3135.96, C3: 130.81,
};

function makeNoiseBuffer(ctx, seconds, color) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  if (color === 'white') {
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  } else if (color === 'pink') {
    // Paul Kellet's refined pink-noise filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    }
  } else { // brown
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  }
  return buf;
}

/** Per-AudioContext synthesis helper (noise buffers are created once per context). */
export class Synth {
  constructor(ctx) {
    this.ctx = ctx;
    this.nyq = ctx.sampleRate / 2;
    this.buf = { white: makeNoiseBuffer(ctx, 2.5, 'white'), pink: makeNoiseBuffer(ctx, 2.5, 'pink'), brown: makeNoiseBuffer(ctx, 2.5, 'brown') };
  }
  rnd(a = 0, b = 1) { return a + (b - a) * Math.random(); }
  /** x · (1 ± amt) */
  vary(x, amt) { return x * (1 + (Math.random() * 2 - 1) * amt); }
  gain(v = 0) { const g = this.ctx.createGain(); g.gain.value = v; return g; }
  filter(type, f, q = 0.707) {
    const b = this.ctx.createBiquadFilter(); b.type = type;
    b.frequency.value = Math.min(f, this.nyq * 0.92); b.Q.value = q; return b;
  }
  /** Percussive envelope: 0 → peak (linear, att) → exponential decay to −60 dB at t+att+decay. */
  perc(param, t, peak, att, decay) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + att);
    param.setTargetAtTime(0, t + att, Math.max(0.0005, decay * TAU_PER_T60));
  }
  /** One modal partial (sine) with a percussive envelope. Silently skips partials above Nyquist. */
  partial(out, t, f, g, decay, { att = 0.0006, type = 'sine', glideTo = 0, glideTime = 0.05, detune = 0 } = {}) {
    if (f >= this.nyq * 0.95 || g <= 0) return;
    const o = this.ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + glideTime);
    if (detune) o.detune.value = detune;
    const a = this.gain(0); this.perc(a.gain, t, g, att, decay);
    o.connect(a); a.connect(out);
    o.start(t); o.stop(t + att + decay * 1.1 + 0.02);
  }
  /** Bank of partials: ratios / gains / decays arrays relative to f0. */
  modes(out, t, f0, g, ratios, gains, decays, opts) {
    for (let i = 0; i < ratios.length; i++) this.partial(out, t, f0 * ratios[i], g * gains[i], decays[i], opts);
  }
  /** Filtered noise burst. `curve` (Float32Array) replaces the percussive envelope when given. */
  noise(out, t, { color = 'white', type = 'bandpass', f = 2000, q = 0.9, g = 0.3, att = 0.0005, decay = 0.02,
    dur = 0, fEnd = 0, fTime = 0, curve = null, type2 = null, f2 = 0, q2 = 0.707 } = {}) {
    const ctx = this.ctx, buf = this.buf[color];
    const length = dur || (att + decay * 1.1 + 0.01);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const flt = this.filter(type, f, q);
    if (fEnd) flt.frequency.exponentialRampToValueAtTime(Math.min(fEnd, this.nyq * 0.92), t + (fTime || length));
    let node = src.connect(flt);
    if (type2) node = node.connect(this.filter(type2, f2, q2));
    const a = this.gain(0);
    if (curve) a.gain.setValueCurveAtTime(curve, t, length);
    else this.perc(a.gain, t, g, att, decay);
    node.connect(a); a.connect(out);
    src.start(t, Math.random() * Math.max(0, buf.duration - length - 0.05)); src.stop(t + length + 0.02);
  }
  /** Low "body" thump: a sine whose pitch drops (how heavy impacts sound through a housing). */
  thump(out, t, { f0 = 150, f1 = 70, g = 0.4, decay = 0.12, glide = 0.06 } = {}) {
    this.partial(out, t, f0, g, decay, { att: 0.002, glideTo: f1, glideTime: glide });
  }
  /** Envelope curve with roughness (for scrapes, rumbles, creaks). Starts and ends at 0. */
  roughCurve(n, peak, attFrac, relFrac, rough, wobbleHz = 0, seconds = 1) {
    const c = new Float32Array(n);
    let r = 1;
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      const env = x < attFrac ? x / attFrac : x > 1 - relFrac ? (1 - x) / relFrac : 1;
      r += (this.rnd(-1, 1) * rough - (r - 1) * 0.35); // mean-reverting random walk
      const wob = wobbleHz ? 0.75 + 0.25 * Math.sin(x * seconds * wobbleHz * Math.PI * 2) : 1;
      c[i] = Math.max(0, peak * env * Math.max(0, r) * wob);
    }
    c[0] = 0; c[n - 1] = 0;
    return c;
  }
  /** Stick-slip pulse train (friction): returns an AudioBuffer of short decaying clicks at irregular intervals. */
  stickSlip(seconds, { rateHz = 90, jitter = 0.35, accel = 0, pulseMs = 1.4 } = {}) {
    const sr = this.ctx.sampleRate, len = Math.ceil(seconds * sr);
    const buf = this.ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    let pos = 0, k = 0;
    while (pos < len) {
      const x = pos / len, rate = rateHz * (1 + accel * x);
      const amp = Math.sin(Math.PI * Math.min(1, x * 1.15)) * this.rnd(0.55, 1);
      const plen = Math.floor((pulseMs / 1000) * sr * this.rnd(0.7, 1.3));
      for (let i = 0; i < plen && pos + i < len; i++) d[pos + i] += amp * (Math.random() * 2 - 1) * Math.exp(-i / (plen * 0.25));
      pos += Math.max(8, Math.floor((sr / rate) * this.rnd(1 - jitter, 1 + jitter)));
      if (++k > 5000) break;
    }
    return buf;
  }
  playBuffer(out, t, buffer, filters) {
    const src = this.ctx.createBufferSource(); src.buffer = buffer;
    let node = src;
    for (const f of filters) node = node.connect(f);
    node.connect(out); src.start(t);
  }
  /** A small mono → stereo panner hanging off `out` (for scattered sparkles). */
  panned(out, pan) {
    const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(out); return p;
  }

  // ── musical building blocks (fanfares) ───────────────────────────────────
  /** Glockenspiel / celesta-like bar: inharmonic partials + mallet click. */
  bell(out, t, f, g, { decay = 1.6, bright = 1 } = {}) {
    this.partial(out, t, f, g, decay, { att: 0.001 });
    this.partial(out, t, f * 1.0021, g * 0.35, decay * 0.85, { att: 0.001 });   // slow beating like a real bar
    this.partial(out, t, f * 2.0, g * 0.16 * bright, decay * 0.35, { att: 0.001 });
    this.partial(out, t, f * 2.76, g * 0.1 * bright, decay * 0.2, { att: 0.001 });
    this.partial(out, t, f * 5.4, g * 0.045 * bright, decay * 0.08, { att: 0.001 });
    this.noise(out, t, { type: 'highpass', f: 5200, g: g * 0.22 * bright, decay: 0.007 });
  }
  /** Warm detuned-saw pad through a swelling low-pass. */
  pad(out, t, freqs, dur, g, { attack = 0.35, release = 0.6, cutoff = 2200, detuneCents = 8 } = {}) {
    const ctx = this.ctx;
    const lp = this.filter('lowpass', 260, 0.6);
    lp.frequency.setValueAtTime(260, t);
    lp.frequency.exponentialRampToValueAtTime(cutoff, t + attack * 1.2);
    lp.frequency.setTargetAtTime(cutoff * 0.55, t + attack * 1.2, dur * 0.4);
    const amp = this.gain(0);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(g, t + attack);
    amp.gain.setValueAtTime(g, t + Math.max(attack, dur - release));
    amp.gain.linearRampToValueAtTime(0, t + dur);
    lp.connect(amp); amp.connect(out);
    for (const f of freqs) for (const dc of [-detuneCents, detuneCents * 0.6]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = dc + this.rnd(-2, 2);
      const og = this.gain(1 / (freqs.length * 2)); o.connect(og); og.connect(lp);
      o.start(t); o.stop(t + dur + 0.05);
    }
  }
  /** Brass-like stab: detuned saws, pitch scoop and a fast-opening filter. */
  brass(out, t, freqs, dur, g, { release = 0.25 } = {}) {
    const ctx = this.ctx;
    const lp = this.filter('lowpass', 350, 1.2);
    lp.frequency.setValueAtTime(350, t);
    lp.frequency.exponentialRampToValueAtTime(3600, t + 0.06);
    lp.frequency.setTargetAtTime(1500, t + 0.06, 0.18);
    const amp = this.gain(0);
    amp.gain.setValueAtTime(0, t);
    amp.gain.linearRampToValueAtTime(g, t + 0.03);
    amp.gain.setTargetAtTime(g * 0.7, t + 0.03, 0.12);
    amp.gain.setValueAtTime(g * 0.7, t + dur);
    amp.gain.linearRampToValueAtTime(0, t + dur + release);
    lp.connect(amp); amp.connect(out);
    for (const f of freqs) for (const dc of [-6, 5]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.985, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
      o.detune.value = dc;
      const og = this.gain(1 / (freqs.length * 2)); o.connect(og); og.connect(lp);
      o.start(t); o.stop(t + dur + release + 0.05);
    }
  }
  /** Scattered high bell grains ("sparkles") across the stereo field. */
  shimmer(out, t, dur, g, density, notes) {
    const n = Math.round(dur * density);
    for (let i = 0; i < n; i++) {
      const tt = t + Math.pow(Math.random(), 1.3) * dur;
      const f = notes[Math.floor(Math.random() * notes.length)] * (Math.random() < 0.3 ? 2 : 1);
      const fade = 1 - (tt - t) / dur * 0.7;
      const p = this.panned(out, this.rnd(-0.85, 0.85));
      this.partial(p, tt, f, g * this.rnd(0.4, 1) * fade, this.rnd(0.25, 0.6), { att: 0.002 });
      this.partial(p, tt, f * 2.76, g * 0.2 * fade, 0.12, { att: 0.001 });
    }
    // airy sparkle bed
    this.noise(out, t, { type: 'bandpass', f: 9000, q: 0.8, dur, g: 0,
      curve: this.roughCurve(64, g * 0.5, 0.15, 0.6, 0.5, 9, dur) });
  }
  riser(out, t, dur, g) {
    this.noise(out, t, { color: 'pink', type: 'bandpass', f: 300, fEnd: 5200, q: 1.6, dur,
      curve: this.roughCurve(48, g, 0.9, 0.04, 0.05) });
  }
  boom(out, t, g) {
    this.partial(out, t, 92, g, 0.9, { att: 0.004, glideTo: 40, glideTime: 0.5 });
    this.noise(out, t, { color: 'brown', type: 'lowpass', f: 260, g: g * 0.7, att: 0.004, decay: 0.45 });
  }
}

// ── voices ────────────────────────────────────────────────────────────────────

/** Ratchet pawl dropping into one gear tooth: a lift tick and a brighter drop tick 8–14 ms later. */
function ratchet(s, out, t, o) {
  const p = s.vary(1, 0.04) * (o.pitch || 1);
  const g = s.vary(1, 0.15);
  const tick = (tt, gg, pp) => {
    s.noise(out, tt, { type: 'highpass', f: 4200, g: 0.55 * gg, decay: 0.004 });
    s.noise(out, tt, { type: 'bandpass', f: 3100 * pp, q: 2.5, g: 0.4 * gg, decay: 0.014 });
    s.modes(out, tt, 2950 * pp, gg, [1, 1.65, 2.49, 0.52], [0.16, 0.11, 0.06, 0.08], [0.035, 0.026, 0.018, 0.05]);
    s.thump(out, tt, { f0: 260 * pp, f1: 190 * pp, g: 0.16 * gg, decay: 0.03, glide: 0.02 });
  };
  tick(t, 0.35 * g, p * 1.07);
  tick(t + s.rnd(0.008, 0.014), g, p);
  return 0.12;
}

/** Locked crank hitting its stop: dull clunk + a short rattle in the housing. */
function locked(s, out, t) {
  s.thump(out, t, { f0: 150, f1: 85, g: 0.55, decay: 0.14, glide: 0.05 });
  s.noise(out, t, { color: 'pink', type: 'lowpass', f: 1100, g: 0.5, att: 0.001, decay: 0.05 });
  s.modes(out, t, s.vary(1180, 0.03), 1, [1, 2.43, 3.66], [0.12, 0.07, 0.04], [0.07, 0.05, 0.03]);
  s.noise(out, t, { type: 'bandpass', f: 2600, q: 1.5, g: 0.22, decay: 0.012 });
  for (const [dt, gg] of [[0.042, 0.22], [0.071, 0.11]]) {
    s.noise(out, t + dt, { type: 'bandpass', f: s.vary(3000, 0.1), q: 2, g: gg, decay: 0.008 });
    s.partial(out, t + dt, s.vary(1900, 0.05), gg * 0.4, 0.03);
  }
  return 0.3;
}

/** A coin "clink": partials of a small metal disc. */
function coinClink(s, out, t, g, f0, decayMul = 1) {
  s.modes(out, t, f0, g, [1, 1.47, 2.13, 2.86, 3.61], [0.5, 0.36, 0.3, 0.17, 0.1],
    [0.32 * decayMul, 0.24 * decayMul, 0.17 * decayMul, 0.11 * decayMul, 0.07 * decayMul]);
  s.noise(out, t, { type: 'highpass', f: 5200, g: g * 0.6, decay: 0.004 });
  s.noise(out, t, { type: 'bandpass', f: 2400, q: 1.2, g: g * 0.3, decay: 0.008 });
}

/** Coin pushed into the slot (scrape), drops through the mech (clink + bounce), mech accepts (chunk). */
function coinInsert(s, out, t) {
  const slide = 0.15;
  s.noise(out, t, { type: 'bandpass', f: 2600, fEnd: 5200, q: 5, dur: slide,
    curve: s.roughCurve(48, 0.42, 0.18, 0.2, 0.35, 40, slide) });
  s.noise(out, t, { color: 'pink', type: 'bandpass', f: 1200, q: 1.2, dur: slide,
    curve: s.roughCurve(32, 0.15, 0.25, 0.3, 0.3) });
  s.partial(out, t + 0.02, 4300, 0.03, 0.12);
  const f0 = s.vary(3150, 0.03);
  coinClink(s, out, t + 0.17, 0.32, f0);
  coinClink(s, out, t + 0.235, 0.12, f0 * 1.04, 0.6);
  s.thump(out, t + 0.31, { f0: 190, f1: 120, g: 0.3, decay: 0.08, glide: 0.04 });
  s.noise(out, t + 0.31, { color: 'pink', type: 'lowpass', f: 900, g: 0.26, decay: 0.04 });
  s.modes(out, t + 0.31, 1400, 1, [1, 2.2], [0.05, 0.025], [0.05, 0.03]);
  return 0.85;
}

/** Coin rejected: rattles back down and out. */
function coinReject(s, out, t) {
  s.thump(out, t, { f0: 170, f1: 110, g: 0.3, decay: 0.06 });
  const f0 = s.vary(3100, 0.03);
  s.noise(out, t + 0.03, { type: 'bandpass', f: 5000, fEnd: 2400, q: 4, dur: 0.12,
    curve: s.roughCurve(32, 0.28, 0.1, 0.3, 0.4) });
  coinClink(s, out, t + 0.16, 0.26, f0, 0.8);
  coinClink(s, out, t + 0.24, 0.12, f0 * 0.97, 0.6);
  coinClink(s, out, t + 0.29, 0.06, f0 * 1.02, 0.5);
  return 0.7;
}

/** Coin falling into the coin box after a turn: muffled, 3 decaying bounces on other coins. */
function coinDrop(s, out, t) {
  const muffle = s.filter('lowpass', 5200, 0.5); muffle.connect(out);
  const f0 = s.vary(2700, 0.04);
  const hits = [[0, 0.38], [0.105, 0.2], [0.175, 0.1], [0.22, 0.045]];
  for (const [dt, g] of hits) {
    coinClink(s, muffle, t + dt, g, f0 * s.vary(1, 0.03), 0.8);
    // other coins in the box jingle a little
    s.partial(muffle, t + dt + 0.003, s.rnd(3600, 4800), g * 0.15, 0.12);
    s.thump(muffle, t + dt, { f0: 220, f1: 150, g: g * 0.35, decay: 0.05, glide: 0.03 });
  }
  s.noise(muffle, t + 0.24, { type: 'bandpass', f: 3200, q: 1.5, dur: 0.09, curve: s.roughCurve(24, 0.05, 0.2, 0.5, 0.6) });
  return 0.7;
}

/** Hollow plastic capsule hitting another capsule. */
function clack(s, out, t, o) {
  const st = clamp01(o.strength ?? 0.6);
  const g = Math.pow(st, 1.1);
  const p = s.vary(1, 0.08) * (1 + st * 0.06);
  const f0 = 1650 * p;
  s.modes(out, t, f0, g, [1, 1.63, 2.41, 3.37], [0.24, 0.15, 0.09, 0.05], [0.03, 0.02, 0.014, 0.01]);
  s.noise(out, t, { type: 'bandpass', f: 3600 * p, q: 1.3, g: g * 0.55, decay: 0.008 });
  s.partial(out, t, 430 * p, g * 0.12, 0.025);
  return 0.08;
}

/** Capsule hitting the glass globe: a soft plastic tock plus a higher, ringing glass "tink". */
function glass(s, out, t, o) {
  const st = clamp01(o.strength ?? 0.6);
  const g = Math.pow(st, 1.1);
  const p = s.vary(1, 0.07);
  s.noise(out, t, { type: 'bandpass', f: 3000 * p, q: 1.2, g: g * 0.35, decay: 0.006 });
  s.partial(out, t, 1500 * p, g * 0.1, 0.02);
  const ring = g * (0.35 + 0.65 * st);
  s.modes(out, t, 2380 * s.vary(1, 0.05), ring, [1, 2.32, 3.86, 5.1, 6.8], [0.14, 0.09, 0.05, 0.03, 0.015],
    [0.5, 0.32, 0.2, 0.12, 0.08], { att: 0.0004 });
  return 0.55;
}

/** Capsule on metal (wheel, base plate, chute, tray): a duller, short metallic tick. */
function metal(s, out, t, o) {
  const st = clamp01(o.strength ?? 0.6);
  const g = Math.pow(st, 1.1);
  const f0 = s.vary(820, 0.08);
  s.modes(out, t, f0, g, [1, 2.31, 3.62, 5.4], [0.2, 0.12, 0.07, 0.035], [0.08, 0.05, 0.035, 0.02]);
  s.noise(out, t, { type: 'lowpass', f: 2600, g: g * 0.45, decay: 0.006 });
  s.thump(out, t, { f0: 210, f1: 160, g: g * 0.18, decay: 0.035, glide: 0.02 });
  return 0.12;
}

/** Capsule on the wooden counter: a woody thock. */
function wood(s, out, t, o) {
  const st = clamp01(o.strength ?? 0.6);
  const g = Math.pow(st, 1.1);
  const p = s.vary(1, 0.08);
  s.partial(out, t, 380 * p, g * 0.32, 0.045);
  s.partial(out, t, 910 * p, g * 0.14, 0.022);
  s.partial(out, t, 1750 * p, g * 0.06, 0.012);
  s.noise(out, t, { color: 'pink', type: 'lowpass', f: 1800, g: g * 0.4, decay: 0.012 });
  s.noise(out, t, { type: 'bandpass', f: 3200, q: 1.3, g: g * 0.15, decay: 0.004 });
  return 0.1;
}

/** Capsule falling down the metal chute (rumble + knocks) and landing in the tray (thud) ~0.2 s later. */
function chute(s, out, t) {
  const fall = 0.19;
  // hollow tube rumble
  s.noise(out, t, { color: 'pink', type: 'bandpass', f: 420, q: 1.3, dur: fall + 0.03,
    curve: s.roughCurve(40, 0.55, 0.12, 0.25, 0.45, 23, fall) });
  s.noise(out, t, { type: 'bandpass', f: 1250, q: 4, dur: fall + 0.03,
    curve: s.roughCurve(40, 0.14, 0.15, 0.25, 0.5) });
  // knocks against the tube wall
  const knocks = 3 + Math.floor(Math.random() * 2);
  for (let i = 0; i < knocks; i++) {
    const dt = 0.015 + (i / knocks) * (fall - 0.04) + s.rnd(-0.008, 0.008), g = s.rnd(0.12, 0.28);
    s.modes(out, t + dt, s.vary(1050, 0.12), g, [1, 2.4, 3.9], [0.5, 0.25, 0.12], [0.05, 0.03, 0.02]);
    s.noise(out, t + dt, { type: 'bandpass', f: 2800, q: 1.4, g: g * 0.6, decay: 0.006 });
  }
  // landing in the tray: plastic body + sheet-metal floor
  const tl = t + fall;
  s.thump(out, tl, { f0: 165, f1: 78, g: 0.55, decay: 0.16, glide: 0.06 });
  s.modes(out, tl, s.vary(1500, 0.05), 1, [1, 1.63, 2.4], [0.18, 0.1, 0.05], [0.035, 0.022, 0.014]);
  s.modes(out, tl, 860, 1, [1, 2.47, 4.1], [0.07, 0.05, 0.025], [0.2, 0.14, 0.08]);
  s.noise(out, tl, { color: 'pink', type: 'lowpass', f: 1400, g: 0.45, decay: 0.035 });
  // small bounce
  s.modes(out, tl + 0.075, s.vary(1500, 0.05), 1, [1, 1.63], [0.06, 0.03], [0.025, 0.015]);
  s.thump(out, tl + 0.075, { f0: 150, f1: 100, g: 0.14, decay: 0.05 });
  return 0.7;
}

/** Capsule comes to rest in the tray: a short roll and a soft settle knock. */
function settle(s, out, t) {
  s.noise(out, t, { color: 'pink', type: 'bandpass', f: 900, q: 1.8, dur: 0.14,
    curve: s.roughCurve(24, 0.12, 0.2, 0.5, 0.5, 30, 0.14) });
  s.modes(out, t + 0.12, s.vary(1450, 0.05), 1, [1, 1.63], [0.05, 0.025], [0.02, 0.012]);
  s.thump(out, t + 0.12, { f0: 150, f1: 110, g: 0.1, decay: 0.04 });
  return 0.3;
}

/** Hinge squeak: stick-slip pulses through the resonances of a small steel hinge. */
function squeak(s, out, t, dur, { rate = 640, accel = 0.4, g = 0.3, f1 = 1900, f2 = 3150 } = {}) {
  const buf = s.stickSlip(dur, { rateHz: rate, jitter: 0.12, accel, pulseMs: 0.6 });
  const a = s.gain(0);
  a.gain.setValueCurveAtTime(s.roughCurve(32, g, 0.25, 0.35, 0.25), t, dur);
  const b1 = s.filter('bandpass', f1, 7), b2 = s.filter('bandpass', f2, 9), mix = s.gain(1);
  b1.connect(mix); b2.connect(mix); mix.connect(a); a.connect(out);
  const src = s.ctx.createBufferSource(); src.buffer = buf;
  src.connect(b1); src.connect(b2); src.start(t);
}

function doorOpen(s, out, t) {
  // unlatch tick
  s.modes(out, t, s.vary(2600, 0.05), 1, [1, 1.7], [0.08, 0.04], [0.03, 0.02]);
  s.noise(out, t, { type: 'highpass', f: 3500, g: 0.18, decay: 0.004 });
  squeak(s, out, t + 0.02, 0.32, { rate: s.rnd(560, 700), accel: 0.45, g: 0.5 });
  // flap reaches its stop
  s.modes(out, t + 0.34, s.vary(1340, 0.04), 1, [1, 1.65, 2.72], [0.08, 0.05, 0.03], [0.09, 0.06, 0.04]);
  s.noise(out, t + 0.34, { type: 'bandpass', f: 2400, q: 1.2, g: 0.12, decay: 0.006 });
  return 0.6;
}

/** Sheet-metal flap clapping shut against the frame. */
function flapClap(s, out, t, g) {
  s.modes(out, t, s.vary(520, 0.03), g, [1, 2.58, 4.25, 7.02, 9.85], [0.3, 0.25, 0.16, 0.09, 0.05], [0.18, 0.14, 0.1, 0.07, 0.05]);
  s.noise(out, t, { type: 'bandpass', f: 3400, q: 0.8, g: g * 0.4, decay: 0.008 });
  s.noise(out, t, { color: 'pink', type: 'lowpass', f: 1200, g: g * 0.55, decay: 0.03 });
  s.thump(out, t, { f0: 140, f1: 95, g: g * 0.45, decay: 0.09, glide: 0.04 });
}
function doorClose(s, out, t) {
  squeak(s, out, t, 0.12, { rate: s.rnd(720, 820), accel: -0.3, g: 0.22, f1: 2050, f2: 3300 });
  flapClap(s, out, t + 0.12, 1);
  flapClap(s, out, t + 0.185, 0.25);
  return 0.6;
}

/** One grain of the plastic twist creak; `progress` raises the resonances slightly as the halves tighten. */
function creak(s, out, t, o) {
  const pr = clamp01(o.progress ?? 0.5), speed = clamp01(o.speed ?? 0.6);
  const dur = 0.06 + 0.03 * Math.random();
  const buf = s.stickSlip(dur, { rateHz: 110 + 140 * speed, jitter: 0.4, pulseMs: 1.2 });
  const k = 1 + pr * 0.18;
  const b1 = s.filter('bandpass', 1650 * k, 6), b2 = s.filter('bandpass', 2900 * k, 8), b3 = s.filter('bandpass', 4700 * k, 5);
  const g = s.gain(0.55 + 0.35 * speed), mix = s.gain(1), lp = s.filter('lowpass', 5500, 0.5);
  b1.connect(mix); b2.connect(mix); b3.connect(mix); mix.connect(lp); lp.connect(g); g.connect(out);
  const src = s.ctx.createBufferSource(); src.buffer = buf;
  src.connect(b1); src.connect(b2); src.connect(b3); src.start(t);
  return dur + 0.05;
}

/** Capsule halves popping apart: latch snap + air "pok" + plastic shell ring. */
function pop(s, out, t) {
  s.noise(out, t, { type: 'highpass', f: 4200, g: 0.35, decay: 0.004 });
  s.partial(out, t, 3900, 0.06, 0.015);
  const tp = t + 0.009;
  s.partial(out, tp, 1150, 0.5, 0.05, { att: 0.001, glideTo: 290, glideTime: 0.035 });
  s.noise(out, tp, { color: 'pink', type: 'bandpass', f: 1300, fEnd: 500, fTime: 0.04, q: 1.1, g: 0.55, att: 0.001, decay: 0.04 });
  s.modes(out, tp, s.vary(1250, 0.04), 1, [1, 2.26, 3.4], [0.12, 0.07, 0.035], [0.06, 0.035, 0.02]);
  s.thump(out, tp, { f0: 200, f1: 110, g: 0.22, decay: 0.05 });
  return 0.25;
}

/** Whoosh — capsule flying from the tray to the camera. */
function whoosh(s, out, t, o) {
  const dur = o.duration ?? 0.5;
  s.noise(out, t, { color: 'pink', type: 'bandpass', f: 450, fEnd: 2400, fTime: dur * 0.6, q: 1.4, dur,
    curve: s.roughCurve(32, 0.4, 0.55, 0.4, 0.06) });
  s.noise(out, t, { type: 'bandpass', f: 3800, q: 0.9, dur, curve: s.roughCurve(32, 0.035, 0.6, 0.4, 0.05) });
  return dur + 0.05;
}

/** Prize collected: soft rising air + two bright bell notes. */
function collect(s, out, t) {
  s.noise(out, t, { color: 'pink', type: 'bandpass', f: 700, fEnd: 3200, q: 1.2, dur: 0.32,
    curve: s.roughCurve(24, 0.22, 0.6, 0.35, 0.05) });
  s.bell(out, t + 0.08, N.G6, 0.12, { decay: 0.9 });
  s.bell(out, t + 0.16, N.D7, 0.1, { decay: 1.0 });
  return 1.2;
}

/** Soft tactile UI click. kind: 'primary' (fuller), 'toggle', default. */
function click(s, out, t, o) {
  const f = o.kind === 'primary' ? 1900 : o.kind === 'toggle' ? 2600 : 2300;
  s.partial(out, t, s.vary(f, 0.02), 0.12, 0.022);
  s.partial(out, t, f * 2.2, 0.04, 0.01);
  s.noise(out, t, { type: 'bandpass', f: 3400, q: 1.1, g: 0.1, decay: 0.005 });
  s.thump(out, t, { f0: o.kind === 'primary' ? 320 : 380, f1: 240, g: 0.1, decay: 0.03, glide: 0.02 });
  return 0.08;
}

// ── rarity fanfares ───────────────────────────────────────────────────────────
function fanfareCommon(s, out, t) {
  s.bell(out, t, N.G5, 0.2, { decay: 1.2 });
  s.bell(out, t + 0.12, N.C6, 0.24, { decay: 1.5 });
  return 1.8;
}
function fanfareRare(s, out, t) {
  const notes = [N.C5, N.E5, N.G5, N.C6, N.E6];
  notes.forEach((f, i) => s.bell(out, t + i * 0.075, f, 0.13 + i * 0.02, { decay: 1.3 + i * 0.12 }));
  s.pad(out, t + 0.05, [N.C4, N.E4, N.G4, N.C5], 1.5, 0.1, { attack: 0.25, release: 0.7, cutoff: 1800 });
  s.shimmer(out, t + 0.35, 0.8, 0.035, 8, [N.C6, N.E6, N.G6, N.C7]);
  return 2.4;
}
function fanfareEpic(s, out, t) {
  s.riser(out, t, 0.3, 0.12);
  s.boom(out, t + 0.28, 0.3);
  s.pad(out, t + 0.22, [N.F3, N.C4, N.E4, N.G4, N.A4], 2.0, 0.17, { attack: 0.35, release: 0.8, cutoff: 2400 });
  [N.A5, N.C6, N.E6, N.G6, N.A6, N.C7].forEach((f, i) => s.bell(out, t + 0.3 + i * 0.065, f, 0.1 + i * 0.012, { decay: 1.5 }));
  [N.F6, N.A6, N.C7].forEach((f) => s.bell(out, t + 0.82, f, 0.07, { decay: 1.8, bright: 0.7 }));
  s.shimmer(out, t + 0.45, 1.5, 0.03, 12, [N.A6, N.C7, N.E7, N.G7]);
  return 3.0;
}
function fanfareLegendary(s, out, t) {
  s.riser(out, t, 0.48, 0.16);
  const hit = t + 0.48;
  s.boom(out, hit, 0.45);
  // crash: bright decaying noise
  s.noise(out, hit, { type: 'highpass', f: 5200, g: 0.1, att: 0.002, decay: 1.6 });
  s.noise(out, hit, { type: 'bandpass', f: 8500, q: 0.7, g: 0.05, att: 0.002, decay: 1.1 });
  s.brass(out, hit, [N.C3, N.G3, N.C4, N.E4, N.G4], 0.22, 0.32);
  s.brass(out, hit + 0.36, [N.Bb3, N.D4, N.F4], 0.16, 0.26);
  s.brass(out, hit + 0.6, [N.C3, N.G3, N.C4, N.E4, N.G4, N.C5], 1.1, 0.34, { release: 0.7 });
  s.pad(out, hit + 0.6, [N.C4, N.G4, N.D5, N.E5], 2.0, 0.09, { attack: 0.5, release: 0.9, cutoff: 2600 });
  [N.C6, N.E6, N.G6, N.C7, N.E7, N.G7].forEach((f, i) => s.bell(out, hit + 0.6 + i * 0.055, f, 0.07 + i * 0.008, { decay: 1.6 }));
  [N.G7, N.E7, N.C7, N.G6].forEach((f, i) => s.bell(out, hit + 1.15 + i * 0.09, f, 0.045, { decay: 1.2, bright: 0.6 }));
  s.shimmer(out, hit + 0.55, 2.3, 0.03, 18, [N.C7, N.D7, N.E7, N.G7, N.A6]);
  return 4.2;
}
function fanfare(s, out, t, o) {
  const r = o.rarity?.id ?? o.rarity ?? o.prize?.rarity ?? 'common';
  return (FANFARES[r] || fanfareCommon)(s, out, t, o);
}
const FANFARES = { common: fanfareCommon, rare: fanfareRare, epic: fanfareEpic, legendary: fanfareLegendary };

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * name → { fn, gain, send }   gain = static trim, send = reverb send amount.
 * Gains were calibrated by rendering every voice offline through the master chain
 * (see dev/ui.js → analyse) so nothing clips and the mix sits together.
 */
export const VOICES = {
  ratchet:          { fn: ratchet,          gain: 1.4,  send: 0.10 },
  locked:           { fn: locked,           gain: 1.6,  send: 0.10 },
  coinInsert:       { fn: coinInsert,       gain: 0.6,  send: 0.12 },
  coinReject:       { fn: coinReject,       gain: 0.6,  send: 0.12 },
  coinDrop:         { fn: coinDrop,         gain: 0.85, send: 0.10 },
  clack:            { fn: clack,            gain: 2.2,  send: 0.08 },
  glass:            { fn: glass,            gain: 2.2,  send: 0.12 },
  metal:            { fn: metal,            gain: 2.6,  send: 0.08 },
  wood:             { fn: wood,             gain: 2.6,  send: 0.06 },
  chute:            { fn: chute,            gain: 0.5,  send: 0.10 },
  settle:           { fn: settle,           gain: 0.8,  send: 0.08 },
  doorOpen:         { fn: doorOpen,         gain: 1.2,  send: 0.12 },
  doorClose:        { fn: doorClose,        gain: 0.28, send: 0.12 },
  creak:            { fn: creak,            gain: 0.85, send: 0.06 },
  pop:              { fn: pop,              gain: 2.2,  send: 0.14 },
  whoosh:           { fn: whoosh,           gain: 1.0,  send: 0.12 },
  collect:          { fn: collect,          gain: 0.8,  send: 0.25 },
  click:            { fn: click,            gain: 2.1,  send: 0.04 },
  fanfare:          { fn: fanfare,          gain: 0.9,  send: 0.32 },
};
/** Physics collision kind → voice. */
export const COLLISION_VOICE = { capsule: 'clack', glass: 'glass', metal: 'metal', wood: 'wood' };

/** Representative test cases (name + opts) for previews and offline analysis. */
export const SOUND_CASES = [
  ['ratchet', {}], ['locked', {}], ['coinInsert', {}], ['coinReject', {}], ['coinDrop', {}],
  ['collision', { kind: 'capsule', strength: 1 }], ['clack', { strength: 0.3 }], ['glass', { strength: 1 }], ['glass', { strength: 0.3 }],
  ['metal', { strength: 1 }], ['wood', { strength: 1 }],
  ['chute', {}], ['settle', {}], ['doorOpen', {}], ['doorClose', {}],
  ['creak', { progress: 0.5, speed: 1 }], ['pop', {}], ['whoosh', {}], ['collect', {}],
  ['click', {}], ['click', { kind: 'primary' }],
  ['fanfare', { rarity: 'common' }], ['fanfare', { rarity: 'rare' }], ['fanfare', { rarity: 'epic' }], ['fanfare', { rarity: 'legendary' }],
];
