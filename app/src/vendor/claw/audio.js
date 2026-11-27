// Procedural WebAudio for the claw machine. No audio files: every sound is
// synthesised from oscillators, filtered noise and envelopes.
//
// Graph:  voices ─┐
//                 ├─> sfx bus ──┬──────────────> master ─> compressor ─> destination
//   motor / winch ┘             └─> reverb send ─┘   ^
//   music (lookahead scheduler) ─> music bus ─────────┘
//
// Contract (ARCHITECTURE.md): createAudio() -> { unlock, setMuted, isMuted, play,
// setMotor, setWinch, setMusic }. Nothing throws before unlock(); every call is a
// no-op while the context is locked / suspended or muted.
//
// Optional (dev/testing): createAudio({ context }) uses the given AudioContext or
// OfflineAudioContext instead of creating one, and api._scheduleMusic(seconds)
// schedules that much of the music loop directly (for offline rendering).

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? v : 0);
const rand = (a, b) => a + Math.random() * (b - a);

const LEVEL = {
  master: 0.9,
  music: 0.085,
  reverb: 0.14,
  motor: 0.06,
  winch: 0.11,
};

export function createAudio(options = {}) {
  let ctx = null;
  let offline = false;
  let unlocked = false;
  let unlockedAt = 0;
  let muted = false;
  let bus = null; // { master, sfx, music, verbIn, noise, pulse25, pulse12 }
  let motor = null;
  let winch = null;
  let voiceCount = 0;
  let hitWindowStart = 0;
  let hitWindowCount = 0;

  const want = { motor: 0, winch: 0, winchDir: 'down', music: false };

  // ---------------------------------------------------------------- context
  function makeContext() {
    if (options.context) {
      offline = typeof OfflineAudioContext !== 'undefined' && options.context instanceof OfflineAudioContext;
      return options.context;
    }
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try {
      return new AC({ latencyHint: 'interactive' });
    } catch {
      try { return new AC(); } catch { return null; }
    }
  }

  function live() {
    if (!ctx || !unlocked || muted) return false;
    if (offline || ctx.state === 'running') return true;
    // resume() is async: sounds triggered by the very gesture that unlocked the
    // context (first click / coin) are still allowed for a short grace period.
    return ctx.state === 'suspended' && performance.now() - unlockedAt < 600;
  }

  function buildGraph() {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    comp.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = muted ? 0 : LEVEL.master;
    master.connect(comp);

    // Gentle low cut so nothing rumbles laptop speakers.
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 38;
    hp.connect(master);

    const sfx = ctx.createGain();
    sfx.connect(hp);

    const music = ctx.createGain();
    music.gain.value = 0;
    music.connect(hp);

    // Small-room reverb: generated impulse (decaying stereo noise).
    const verb = ctx.createConvolver();
    verb.buffer = makeImpulse(1.3, 3.4);
    const verbIn = ctx.createGain();
    verbIn.gain.value = LEVEL.reverb;
    const verbTone = ctx.createBiquadFilter();
    verbTone.type = 'lowpass';
    verbTone.frequency.value = 5200;
    verbIn.connect(verbTone);
    verbTone.connect(verb);
    verb.connect(hp);
    sfx.connect(verbIn);
    const musicSend = ctx.createGain();
    musicSend.gain.value = 0.7;
    music.connect(musicSend);
    musicSend.connect(verbIn);

    // Feedback echo for the music lead line.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = (60 / BPM) * 0.75;
    const echoFb = ctx.createGain();
    echoFb.gain.value = 0.28;
    const echoTone = ctx.createBiquadFilter();
    echoTone.type = 'lowpass';
    echoTone.frequency.value = 2600;
    echo.connect(echoTone);
    echoTone.connect(echoFb);
    echoFb.connect(echo);
    const echoOut = ctx.createGain();
    echoOut.gain.value = 0.35;
    echoTone.connect(echoOut);
    echoOut.connect(music);

    bus = {
      master,
      sfx,
      music,
      verbIn,
      echo,
      noise: makeNoise(2),
      pulse25: makePulse(0.25),
      pulse12: makePulse(0.125),
    };
    motor = buildMotor();
    winch = buildWinch();
  }

  function makeNoise(seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function makeImpulse(seconds, decay) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const k = i / len;
        // a few discrete early reflections, then a smooth tail
        const early = i < ctx.sampleRate * 0.04 && Math.random() < 0.004 ? 0.6 : 0;
        d[i] = ((Math.random() * 2 - 1) * 0.5 + early) * Math.pow(1 - k, decay);
      }
    }
    return buf;
  }

  function makePulse(duty) {
    const n = 48;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let i = 1; i < n; i++) real[i] = (2 / (i * Math.PI)) * Math.sin(i * Math.PI * duty);
    return ctx.createPeriodicWave(real, imag);
  }

  // ---------------------------------------------------------------- voice helpers
  /** Per-sound output node: gain (volume) -> optional pan -> sfx bus. Auto-cleans. */
  function voice(volume, dur, pan = 0) {
    const g = ctx.createGain();
    g.gain.value = volume;
    let tail = g;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      tail = p;
    }
    tail.connect(bus.sfx);
    voiceCount++;
    const cleanup = () => {
      voiceCount--;
      try { g.disconnect(); if (tail !== g) tail.disconnect(); } catch { /* already gone */ }
    };
    if (offline) voiceCount--; // offline renders never clean up mid-render
    else setTimeout(cleanup, (dur + 0.6) * 1000);
    return g;
  }

  /** Enveloped oscillator. Returns the time the sound has fully decayed. */
  function tone(out, t, o) {
    const osc = ctx.createOscillator();
    if (o.wave) osc.setPeriodicWave(o.wave);
    else osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide ?? o.d ?? 0.2));
    if (o.detune) osc.detune.value = o.detune;
    let src = osc;
    if (o.vib) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = o.vib.rate;
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(0, t);
      lg.gain.linearRampToValueAtTime(o.vib.cents, t + (o.vib.delay ?? 0.1));
      lfo.connect(lg);
      lg.connect(osc.detune);
      lfo.start(t);
      lfo.stop(t + 4);
    }
    if (o.filter) {
      const f = ctx.createBiquadFilter();
      f.type = o.filter.type || 'lowpass';
      f.frequency.setValueAtTime(o.filter.f, t);
      if (o.filter.f1) f.frequency.exponentialRampToValueAtTime(o.filter.f1, t + (o.filter.glide ?? o.d ?? 0.2));
      f.Q.value = o.filter.q ?? 0.7;
      osc.connect(f);
      src = f;
    }
    const g = ctx.createGain();
    const a = o.a ?? 0.003;
    const hold = o.hold ?? 0;
    const d = o.d ?? 0.2;
    const peak = o.peak ?? 1;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (hold) g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.setTargetAtTime(0, t + a + hold, d / 5);
    src.connect(g);
    g.connect(out);
    const end = t + a + hold + d + 0.03;
    osc.start(t);
    osc.stop(end);
    return end;
  }

  /** Enveloped filtered noise burst. */
  function noise(out, t, o) {
    const src = ctx.createBufferSource();
    src.buffer = bus.noise;
    src.loop = true;
    if (o.rate) src.playbackRate.value = o.rate;
    const f = ctx.createBiquadFilter();
    f.type = o.filter || 'bandpass';
    f.frequency.setValueAtTime(o.f, t);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide ?? o.d ?? 0.1));
    f.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    const a = o.a ?? 0.001;
    const hold = o.hold ?? 0;
    const d = o.d ?? 0.05;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.peak ?? 1, t + a);
    if (hold) g.gain.setValueAtTime(o.peak ?? 1, t + a + hold);
    g.gain.setTargetAtTime(0, t + a + hold, d / 5);
    src.connect(f);
    f.connect(g);
    g.connect(out);
    const end = t + a + hold + d + 0.03;
    src.start(t, Math.random() * 1.5);
    src.stop(end);
    return end;
  }

  /** Two-operator FM bell (metallic, inharmonic when ratio is irrational). */
  function fm(out, t, o) {
    const car = ctx.createOscillator();
    car.frequency.value = o.f;
    const mod = ctx.createOscillator();
    mod.frequency.value = o.f * o.ratio;
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(o.f * o.index, t);
    mg.gain.setTargetAtTime(o.f * o.index * 0.08, t, o.d / 4);
    mod.connect(mg);
    mg.connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.peak ?? 1, t + 0.0015);
    g.gain.setTargetAtTime(0, t + 0.0015, o.d / 5);
    car.connect(g);
    g.connect(out);
    const end = t + o.d + 0.04;
    car.start(t); mod.start(t);
    car.stop(end); mod.stop(end);
    return end;
  }

  // ---------------------------------------------------------------- one-shot sounds
  // Each takes (t, volume, pitch) and returns its approximate duration.
  const SOUNDS = {
    button(t, v, p) {
      const out = voice(v * 0.9, 0.2);
      noise(out, t, { f: 3400 * p, q: 1.3, d: 0.012, peak: 0.9 });
      tone(out, t, { type: 'triangle', f: 1500 * p, f1: 620 * p, glide: 0.03, d: 0.045, peak: 0.45 });
      tone(out, t, { f: 320 * p, f1: 210 * p, glide: 0.04, d: 0.05, peak: 0.35 });
      // cap springs back up
      noise(out, t + 0.085, { f: 2600 * p, q: 1.6, d: 0.008, peak: 0.35 });
      tone(out, t + 0.085, { type: 'triangle', f: 1100 * p, d: 0.02, peak: 0.12 });
      return 0.15;
    },

    coin(t, v, p) {
      const out = voice(v * 0.6, 0.8);
      // first strike on the slot lip
      noise(out, t, { filter: 'highpass', f: 6500, d: 0.012, peak: 0.5 });
      fm(out, t, { f: 2380 * p, ratio: 1.414, index: 2.4, d: 0.42, peak: 0.32 });
      tone(out, t, { f: 3960 * p, d: 0.26, peak: 0.12 });
      tone(out, t, { f: 6120 * p, d: 0.12, peak: 0.05 });
      // small bounce
      fm(out, t + 0.088, { f: 2420 * p, ratio: 1.414, index: 1.5, d: 0.22, peak: 0.14 });
      // rolling through the coin mech
      const ticks = [0.16, 0.2, 0.235, 0.262, 0.285];
      ticks.forEach((dt, i) => noise(out, t + dt + rand(-0.006, 0.006), { f: rand(2800, 4600) * p, q: 3, d: 0.008, peak: 0.28 - i * 0.04 }));
      // drop into the cash box
      const tb = t + 0.34;
      tone(out, tb, { f: 170 * p, f1: 70 * p, glide: 0.1, d: 0.14, peak: 0.5 });
      noise(out, tb, { filter: 'lowpass', f: 900, d: 0.07, peak: 0.35 });
      fm(out, tb + 0.004, { f: 1830 * p, ratio: 1.37, index: 0.9, d: 0.16, peak: 0.07 });
      noise(out, tb + 0.05, { f: 3200, q: 2, d: 0.01, peak: 0.12 });
      return 0.7;
    },

    start(t, v, p) {
      const out = voice(v * 0.42, 1.1);
      const notes = [72, 76, 79, 84];
      notes.forEach((n, i) => {
        const tt = t + i * 0.075;
        const last = i === notes.length - 1;
        tone(out, tt, { wave: bus.pulse25, f: midi(n) * p, a: 0.004, hold: last ? 0.16 : 0.04, d: last ? 0.3 : 0.08, peak: 0.42 });
        tone(out, tt, { type: 'triangle', f: midi(n - 12) * p, a: 0.004, hold: last ? 0.16 : 0.04, d: last ? 0.3 : 0.08, peak: 0.4 });
      });
      tone(out, t + 0.3, { f: midi(96) * p, d: 0.25, peak: 0.12, vib: { rate: 7, cents: 15, delay: 0.05 } });
      tone(out, t + 0.36, { f: midi(103) * p, d: 0.2, peak: 0.08 });
      return 0.75;
    },

    drop(t, v, p) {
      const out = voice(v * 0.5, 0.8);
      // solenoid / brake release
      noise(out, t, { f: 1600 * p, q: 1.5, d: 0.02, peak: 0.6 });
      tone(out, t, { f: 240 * p, f1: 150 * p, glide: 0.05, d: 0.06, peak: 0.4 });
      // winch motor spinning up
      tone(out, t + 0.02, { type: 'sawtooth', f: 62 * p, f1: 175 * p, glide: 0.32, a: 0.05, hold: 0.18, d: 0.28, peak: 0.3, filter: { f: 260, f1: 1500, glide: 0.32, q: 2.2 } });
      tone(out, t + 0.02, { type: 'square', f: 125 * p, f1: 352 * p, glide: 0.32, a: 0.05, hold: 0.18, d: 0.28, peak: 0.07, filter: { f: 500, f1: 2200, glide: 0.32, q: 1 } });
      noise(out, t + 0.03, { f: 2400, f1: 4200, glide: 0.3, q: 1.2, a: 0.06, hold: 0.12, d: 0.25, peak: 0.06 });
      return 0.6;
    },

    claw_close(t, v, p) {
      const out = voice(v * 0.5, 0.9);
      const z = 0.42; // zip duration, matched to CLAW.closeTime minus the final clack
      // gear-tooth texture: square LFO amplitude modulation
      const am = ctx.createGain();
      am.gain.value = 0.65;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.setValueAtTime(34, t);
      lfo.frequency.linearRampToValueAtTime(52, t + z);
      const lfoG = ctx.createGain();
      lfoG.gain.value = 0.35;
      lfo.connect(lfoG);
      lfoG.connect(am.gain);
      lfo.start(t);
      lfo.stop(t + z + 0.15);
      am.connect(out);
      tone(am, t, { type: 'sawtooth', f: 250 * p, f1: 640 * p, glide: z, a: 0.02, hold: z - 0.06, d: 0.05, peak: 0.36, filter: { type: 'bandpass', f: 800, f1: 1900, glide: z, q: 3.5 } });
      tone(am, t, { type: 'square', f: 126 * p, f1: 322 * p, glide: z, a: 0.02, hold: z - 0.06, d: 0.05, peak: 0.08, filter: { f: 900, q: 0.8 } });
      // prongs meet: clack
      const tc = t + z + 0.04;
      noise(out, tc, { f: 2300 * p, q: 2.2, d: 0.022, peak: 0.95 });
      tone(out, tc, { type: 'triangle', f: 960 * p, f1: 420 * p, glide: 0.035, d: 0.045, peak: 0.4 });
      tone(out, tc, { f: 190 * p, f1: 95 * p, glide: 0.06, d: 0.08, peak: 0.45 });
      return 0.6;
    },

    claw_open(t, v, p) {
      const out = voice(v * 0.8, 0.8);
      // solenoid releases
      tone(out, t, { f: 150 * p, f1: 75 * p, glide: 0.06, d: 0.09, peak: 0.45 });
      noise(out, t, { filter: 'lowpass', f: 1100, d: 0.04, peak: 0.4 });
      // prongs swing open (servo, falling pitch)
      tone(out, t + 0.03, { type: 'sawtooth', f: 620 * p, f1: 290 * p, glide: 0.34, a: 0.02, hold: 0.26, d: 0.08, peak: 0.2, filter: { type: 'bandpass', f: 1700, f1: 850, glide: 0.34, q: 3 } });
      noise(out, t + 0.4, { f: 2800 * p, q: 2, d: 0.012, peak: 0.4 });
      tone(out, t + 0.4, { type: 'triangle', f: 1250 * p, d: 0.025, peak: 0.15 });
      return 0.55;
    },

    lift_stop(t, v, p) {
      const out = voice(v * 0.6, 0.6);
      tone(out, t, { f: 98 * p, f1: 46 * p, glide: 0.12, d: 0.2, peak: 0.75 });
      noise(out, t, { filter: 'lowpass', f: 760, d: 0.09, peak: 0.5 });
      noise(out, t, { f: 2100, q: 1.4, d: 0.02, peak: 0.35 });
      // the gantry frame rings a little
      tone(out, t + 0.004, { f: 523 * p, d: 0.28, peak: 0.05 });
      tone(out, t + 0.004, { f: 1327 * p, d: 0.2, peak: 0.04 });
      tone(out, t + 0.004, { f: 2211 * p, d: 0.12, peak: 0.03 });
      // cable / chain settle
      [0.04, 0.075, 0.1].forEach((dt, i) => noise(out, t + dt, { f: rand(3000, 4800), q: 3, d: 0.007, peak: 0.18 - i * 0.05 }));
      return 0.45;
    },

    slip(t, v, p) {
      const out = voice(v * 0.42, 0.9);
      tone(out, t, { type: 'triangle', f: 900 * p, f1: 170 * p, glide: 0.5, a: 0.012, hold: 0.32, d: 0.2, peak: 0.42, vib: { rate: 10, cents: 30, delay: 0.08 } });
      tone(out, t, { wave: bus.pulse25, f: 450 * p, f1: 85 * p, glide: 0.5, a: 0.012, hold: 0.32, d: 0.2, peak: 0.08, filter: { f: 1600, f1: 500, glide: 0.5 } });
      return 0.65;
    },

    win(t, v, p) {
      const out = voice(v * 0.42, 2.4);
      const run = [72, 76, 79, 84, 88, 91];
      run.forEach((n, i) => {
        const tt = t + i * 0.068;
        tone(out, tt, { wave: bus.pulse25, f: midi(n) * p, a: 0.003, hold: 0.05, d: 0.14, peak: 0.34 });
        tone(out, tt, { type: 'triangle', f: midi(n - 12) * p, a: 0.003, hold: 0.05, d: 0.14, peak: 0.3 });
      });
      // held major chord with vibrato
      const tc = t + run.length * 0.068 + 0.04;
      [84, 88, 91, 96].forEach((n, i) => {
        tone(out, tc, { wave: i % 2 ? bus.pulse12 : bus.pulse25, f: midi(n) * p, detune: rand(-4, 4), a: 0.01, hold: 0.55, d: 0.55, peak: 0.16, vib: { rate: 6.2, cents: 14, delay: 0.25 } });
      });
      tone(out, tc, { type: 'triangle', f: midi(60) * p, a: 0.01, hold: 0.55, d: 0.5, peak: 0.4 });
      // shimmer swell
      noise(out, tc, { filter: 'highpass', f: 5200, a: 0.25, hold: 0.25, d: 0.5, peak: 0.07 });
      // sparkles
      for (let i = 0; i < 22; i++) {
        const ts = t + 0.28 + Math.random() * 1.35;
        const sv = voice(v * 0.42, 1.8 + 0.3, rand(-0.85, 0.85));
        tone(sv, ts, { f: rand(2100, 6400) * p, d: rand(0.08, 0.22), peak: rand(0.05, 0.11) });
      }
      return 1.9;
    },

    lose(t, v, p) {
      const out = voice(v * 0.3, 1.9);
      const seq = [
        [67, 0.0, 0.2],
        [66, 0.28, 0.2],
        [65, 0.56, 0.2],
        [64, 0.84, 0.62],
      ];
      seq.forEach(([n, dt, hold], i) => {
        const last = i === seq.length - 1;
        const tt = t + dt;
        const opts = {
          f: midi(n) * p,
          a: 0.025,
          hold,
          d: last ? 0.3 : 0.08,
          vib: last ? { rate: 5.5, cents: 28, delay: 0.25 } : undefined,
        };
        // muted-trumpet "wah": filter opens then closes
        tone(out, tt, { ...opts, type: 'sawtooth', peak: 0.34, filter: { f: 380, f1: 1500, glide: 0.12, q: 4 } });
        tone(out, tt, { ...opts, type: 'square', peak: 0.06, detune: 7, filter: { f: 900, q: 0.7 } });
      });
      return 1.5;
    },

    tick(t, v, p) {
      const out = voice(v * 1.0, 0.15);
      tone(out, t, { f: 1760 * p, d: 0.035, peak: 0.42 });
      tone(out, t, { type: 'triangle', f: 2650 * p, d: 0.016, peak: 0.16 });
      noise(out, t, { filter: 'highpass', f: 5200, d: 0.008, peak: 0.25 });
      return 0.08;
    },

    ball_hit(t, v, p) {
      // Cheap: 2-3 nodes. Hollow plastic "tok".
      const f = rand(520, 1150) * p;
      const out = voice(v * 0.95, 0.12, rand(-0.35, 0.35));
      tone(out, t, { f, f1: f * 0.62, glide: 0.03, d: 0.05, peak: 0.5 });
      noise(out, t, { f: f * 3.1, q: 1.6, d: 0.01, peak: 0.3 });
      return 0.06;
    },

    prize_drop(t, v, p) {
      const out = voice(v * 0.6, 1.4);
      // ball hits the ramp at the bottom of the shaft
      tone(out, t, { f: 135 * p, f1: 58 * p, glide: 0.12, d: 0.18, peak: 0.75 });
      noise(out, t, { filter: 'lowpass', f: 600, d: 0.09, peak: 0.45 });
      tone(out, t, { f: 720 * p, f1: 450 * p, glide: 0.03, d: 0.05, peak: 0.25 });
      // rattle while rolling down the ramp: bounces closer and quieter
      let tt = t + 0.12;
      let gap = 0.085;
      for (let i = 0; i < 7; i++) {
        const f = rand(480, 900) * p;
        tone(out, tt, { f, f1: f * 0.65, glide: 0.025, d: 0.04, peak: 0.28 * Math.pow(0.8, i) });
        noise(out, tt, { f: f * 2.8, q: 1.5, d: 0.008, peak: 0.16 * Math.pow(0.8, i) });
        tt += gap;
        gap *= 0.8;
      }
      // rolling rumble
      noise(out, t + 0.1, { filter: 'lowpass', f: 320, a: 0.05, hold: 0.3, d: 0.2, peak: 0.12 });
      // stops against the smoked prize flap
      const tf = t + 0.62;
      noise(out, tf, { f: 480, q: 1.1, d: 0.09, peak: 0.42 });
      tone(out, tf, { f: 230 * p, f1: 150 * p, glide: 0.08, d: 0.11, peak: 0.35 });
      tone(out, tf + 0.11, { f: 300 * p, f1: 210 * p, glide: 0.04, d: 0.06, peak: 0.12 });
      return 1.0;
    },

    buzzer(t, v, p) {
      const out = voice(v * 0.2, 0.8);
      const opts = { a: 0.008, hold: 0.36, d: 0.06, filter: { f: 1500, q: 0.9 } };
      tone(out, t, { ...opts, type: 'square', f: 98 * p, peak: 0.45 });
      tone(out, t, { ...opts, type: 'square', f: 103.5 * p, peak: 0.4 });
      tone(out, t, { ...opts, type: 'sawtooth', f: 196 * p, peak: 0.22 });
      return 0.5;
    },
  };

  // ---------------------------------------------------------------- continuous: motor
  function buildMotor() {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(bus.sfx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 300;
    lp.Q.value = 2.2;
    lp.connect(out);

    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 48;
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = 96.4;
    o2.detune.value = 7;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    const o3 = ctx.createOscillator(); // gearbox whine
    o3.type = 'sine';
    o3.frequency.value = 780;
    const g3 = ctx.createGain();
    g3.gain.value = 0.05;
    o1.connect(lp);
    o2.connect(g2);
    g2.connect(lp);
    o3.connect(g3);
    g3.connect(out);

    // brushes
    const ns = ctx.createBufferSource();
    ns.buffer = bus.noise;
    ns.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 3200;
    nf.Q.value = 0.9;
    const ng = ctx.createGain();
    ng.gain.value = 0.05;
    ns.connect(nf);
    nf.connect(ng);
    ng.connect(out);

    // wobble: filter and pitch drift
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 6.3;
    const lfoF = ctx.createGain();
    lfoF.gain.value = 45;
    lfo.connect(lfoF);
    lfoF.connect(lp.frequency);
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 2.7;
    const lfoP = ctx.createGain();
    lfoP.gain.value = 9;
    lfo2.connect(lfoP);
    lfoP.connect(o1.detune);
    lfoP.connect(o3.detune);

    [o1, o2, o3, ns, lfo, lfo2].forEach((n) => n.start());
    return { out, lp, o1, o2, o3, level: 0 };
  }

  function applyMotor() {
    if (!motor) return;
    const i = clamp01(want.motor);
    const t = ctx.currentTime;
    const tc = i > motor.level ? 0.06 : 0.12;
    motor.out.gain.setTargetAtTime(i * LEVEL.motor, t, tc);
    const f = 44 + 26 * i;
    motor.o1.frequency.setTargetAtTime(f, t, 0.12);
    motor.o2.frequency.setTargetAtTime(f * 2.01, t, 0.12);
    motor.o3.frequency.setTargetAtTime(700 + 320 * i, t, 0.15);
    motor.lp.frequency.setTargetAtTime(240 + 1000 * i, t, 0.1);
    motor.level = i;
  }

  // ---------------------------------------------------------------- continuous: winch
  const WINCH_BASE = { down: 330, up: 255 };
  function buildWinch() {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(bus.sfx);
    // ratchet / cable texture: amplitude modulation
    const am = ctx.createGain();
    am.gain.value = 0.78;
    am.connect(out);
    const rat = ctx.createOscillator();
    rat.type = 'square';
    rat.frequency.value = 18;
    const ratG = ctx.createGain();
    ratG.gain.value = 0.2;
    rat.connect(ratG);
    ratG.connect(am.gain);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 660;
    bp.Q.value = 2.4;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    bp.connect(lp);
    lp.connect(am);

    const o1 = ctx.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = WINCH_BASE.down;
    const o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = WINCH_BASE.down * 0.5;
    o2.detune.value = -6;
    const g2 = ctx.createGain();
    g2.gain.value = 0.55;
    o1.connect(bp);
    o2.connect(g2);
    g2.connect(bp);
    // direct path keeps body below the bandpass
    const body = ctx.createGain();
    body.gain.value = 0.25;
    o1.connect(body);
    body.connect(lp);

    [o1, o2, rat].forEach((n) => n.start());
    return { out, bp, o1, o2, rat, level: 0, dir: 'down' };
  }

  function applyWinch() {
    if (!winch) return;
    const i = clamp01(want.winch);
    const dir = want.winchDir === 'up' ? 'up' : 'down';
    const t = ctx.currentTime;
    const base = WINCH_BASE[dir];
    const target = base * (0.88 + 0.24 * i);
    const starting = winch.level < 0.02 && i > 0.02;
    const stopping = winch.level > 0.02 && i <= 0.02;
    if (starting) {
      // spin-up glide from a lower pitch
      winch.o1.frequency.cancelScheduledValues(t);
      winch.o2.frequency.cancelScheduledValues(t);
      winch.o1.frequency.setValueAtTime(target * 0.55, t);
      winch.o2.frequency.setValueAtTime(target * 0.275, t);
    }
    if (stopping) {
      winch.o1.frequency.setTargetAtTime(base * 0.6, t, 0.12);
      winch.o2.frequency.setTargetAtTime(base * 0.3, t, 0.12);
    } else {
      winch.o1.frequency.setTargetAtTime(target, t, starting ? 0.09 : 0.2);
      winch.o2.frequency.setTargetAtTime(target * 0.5, t, starting ? 0.09 : 0.2);
    }
    winch.bp.frequency.setTargetAtTime(target * 2, t, 0.15);
    winch.rat.frequency.setTargetAtTime(dir === 'up' ? 24 : 17, t, 0.1);
    winch.out.gain.setTargetAtTime(i * LEVEL.winch * (dir === 'up' ? 1.1 : 1), t, i > winch.level ? 0.05 : 0.1);
    winch.level = i;
    winch.dir = dir;
  }

  // ---------------------------------------------------------------- music
  const BPM = 116;
  const STEP = 60 / BPM / 4; // sixteenth note
  const BARS = 8;
  const CHORDS = [
    [60, 64, 67], // C
    [57, 60, 64], // Am
    [53, 57, 60], // F
    [55, 59, 62], // G
  ];
  const ROOTS = [48, 45, 41, 43];
  // [bar, step, midi, lengthInSteps]
  const MELODY = [
    [0, 0, 76, 2], [0, 2, 79, 2], [0, 4, 84, 3], [0, 7, 83, 1], [0, 8, 79, 2], [0, 10, 76, 2], [0, 12, 79, 4],
    [1, 0, 81, 2], [1, 2, 84, 2], [1, 4, 88, 3], [1, 7, 86, 1], [1, 8, 84, 2], [1, 10, 81, 2], [1, 12, 76, 4],
    [2, 0, 77, 2], [2, 2, 81, 2], [2, 4, 84, 2], [2, 6, 81, 2], [2, 8, 77, 2], [2, 10, 81, 2], [2, 12, 84, 2], [2, 14, 86, 2],
    [3, 0, 83, 3], [3, 3, 81, 1], [3, 4, 79, 2], [3, 6, 74, 2], [3, 8, 79, 4], [3, 12, 77, 2], [3, 14, 74, 2],
    [4, 0, 84, 2], [4, 2, 83, 1], [4, 3, 84, 1], [4, 4, 88, 4], [4, 8, 86, 2], [4, 10, 84, 2], [4, 12, 79, 4],
    [5, 0, 76, 2], [5, 2, 81, 2], [5, 4, 84, 2], [5, 6, 88, 2], [5, 8, 86, 3], [5, 11, 84, 1], [5, 12, 83, 2], [5, 14, 81, 2],
    [6, 0, 81, 2], [6, 2, 79, 1], [6, 3, 77, 1], [6, 4, 81, 2], [6, 6, 84, 2], [6, 8, 89, 4], [6, 12, 88, 2], [6, 14, 86, 2],
    [7, 0, 86, 2], [7, 2, 83, 2], [7, 4, 79, 2], [7, 6, 83, 2], [7, 8, 86, 2], [7, 10, 89, 1], [7, 11, 88, 1], [7, 12, 86, 2], [7, 14, 83, 2],
  ];
  const melodyAt = new Map();
  for (const [bar, step, n, len] of MELODY) melodyAt.set(bar * 16 + step, [n, len]);

  let musicTimer = null;
  let musicStopTimer = null;
  let nextNoteTime = 0;
  let stepIndex = 0;

  function musicVoice(t, o) {
    // music notes go straight to the music bus (no voice bookkeeping)
    return tone(bus.music, t, o);
  }

  function playStep(step, t) {
    const bar = Math.floor(step / 16) % BARS;
    const s = step % 16;
    const ci = bar % 4;
    const chord = CHORDS[ci];
    // bass: eighth notes root / octave
    if (s % 2 === 0) {
      const n = ROOTS[ci] + (s % 4 === 2 ? 12 : 0);
      musicVoice(t, { type: 'triangle', f: midi(n), a: 0.004, hold: STEP * 1.2, d: 0.08, peak: 0.55 });
    }
    // arpeggio
    const arp = [0, 1, 2, 1];
    const an = chord[arp[s % 4]] + 12;
    musicVoice(t, { wave: bus.pulse12, f: midi(an), a: 0.002, d: STEP * 1.1, peak: 0.07 });
    // lead (also fed into the echo)
    const m = melodyAt.get(bar * 16 + s);
    if (m) {
      const [n, len] = m;
      const g = ctx.createGain();
      g.gain.value = 1;
      g.connect(bus.music);
      g.connect(bus.echo);
      tone(g, t, { wave: bus.pulse25, f: midi(n), a: 0.006, hold: STEP * len * 0.7, d: 0.09, peak: 0.16, vib: len >= 3 ? { rate: 5.8, cents: 12, delay: STEP * 2 } : undefined });
      if (!offline) setTimeout(() => { try { g.disconnect(); } catch { /* gone */ } }, (t - ctx.currentTime + STEP * len + 1.5) * 1000);
    }
    // drums
    if (s === 0 || s === 8) {
      tone(bus.music, t, { f: 125, f1: 42, glide: 0.09, d: 0.13, peak: 0.55 });
    }
    if (s === 4 || s === 12) {
      noise(bus.music, t, { f: 1900, q: 0.8, d: 0.07, peak: 0.16 });
      tone(bus.music, t, { type: 'triangle', f: 210, f1: 150, glide: 0.04, d: 0.05, peak: 0.12 });
    }
    if (s % 2 === 1) {
      noise(bus.music, t, { filter: 'highpass', f: 7600, d: 0.018, peak: s % 4 === 3 ? 0.08 : 0.05 });
    }
  }

  function scheduler() {
    if (!ctx || !bus) return;
    const now = ctx.currentTime;
    if (nextNoteTime < now - 0.05) nextNoteTime = now + 0.05; // tab was asleep: don't catch up
    while (nextNoteTime < now + 0.14) {
      if (!muted && ctx.state === 'running') playStep(stepIndex, nextNoteTime);
      nextNoteTime += STEP;
      stepIndex = (stepIndex + 1) % (BARS * 16);
    }
  }

  function applyMusic() {
    if (!ctx || !bus) return;
    const t = ctx.currentTime;
    if (want.music) {
      if (musicStopTimer) { clearTimeout(musicStopTimer); musicStopTimer = null; }
      bus.music.gain.cancelScheduledValues(t);
      bus.music.gain.setTargetAtTime(LEVEL.music, t, 0.5);
      if (!musicTimer && !offline) {
        stepIndex = 0;
        nextNoteTime = t + 0.08;
        musicTimer = setInterval(scheduler, 25);
        scheduler();
      }
    } else {
      bus.music.gain.cancelScheduledValues(t);
      bus.music.gain.setTargetAtTime(0, t, 0.25);
      if (musicTimer && !musicStopTimer) {
        musicStopTimer = setTimeout(() => {
          musicStopTimer = null;
          if (!want.music && musicTimer) { clearInterval(musicTimer); musicTimer = null; }
        }, 1500);
      }
    }
  }

  // ---------------------------------------------------------------- lifecycle
  function onVisibility() {
    if (!ctx || offline || !unlocked) return;
    try {
      if (document.hidden) ctx.suspend();
      else ctx.resume();
    } catch { /* ignore */ }
  }

  function unlock() {
    try {
      if (!ctx) {
        ctx = makeContext();
        if (!ctx) return;
        buildGraph();
        if (!offline && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
      }
      if (!offline && ctx.state !== 'running' && ctx.state !== 'closed') {
        // iOS: play a silent buffer inside the gesture
        try {
          const b = ctx.createBufferSource();
          b.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
          b.connect(ctx.destination);
          b.start(0);
        } catch { /* ignore */ }
        unlockedAt = performance.now();
        const pr = ctx.resume();
        if (pr && pr.catch) pr.catch(() => {});
      }
      if (!unlocked) {
        unlocked = true;
        applyMotor();
        applyWinch();
        applyMusic();
      }
    } catch (e) {
      console.warn('[audio] unlock failed', e);
    }
  }

  function setMuted(m) {
    muted = !!m;
    if (!ctx || !bus) return;
    try {
      const t = ctx.currentTime;
      bus.master.gain.cancelScheduledValues(t);
      bus.master.gain.setTargetAtTime(muted ? 0 : LEVEL.master, t, 0.04);
    } catch { /* ignore */ }
  }

  function play(name, { volume = 1, pitch = 1 } = {}) {
    if (!live()) return;
    const fn = SOUNDS[name];
    if (!fn) return;
    try {
      const t = ctx.currentTime + 0.005;
      if (name === 'ball_hit') {
        // many collisions can fire per frame: keep it cheap
        if (t - hitWindowStart > 0.06) { hitWindowStart = t; hitWindowCount = 0; }
        if (++hitWindowCount > 5 || voiceCount > 40) return;
      } else if (voiceCount > 70) {
        return;
      }
      const v = Math.max(0, Math.min(2, Number(volume) || 0));
      const p = Math.max(0.25, Math.min(4, Number(pitch) || 1));
      if (v <= 0.001) return;
      fn(t, v, p);
    } catch (e) {
      console.warn('[audio] play failed', name, e);
    }
  }

  return {
    unlock,
    setMuted,
    isMuted: () => muted,
    play,
    setMotor(intensity) {
      want.motor = clamp01(Number(intensity) || 0);
      if (!ctx || !unlocked) return;
      try { applyMotor(); } catch { /* ignore */ }
    },
    setWinch(intensity, direction = 'down') {
      want.winch = clamp01(Number(intensity) || 0);
      want.winchDir = direction === 'up' ? 'up' : 'down';
      if (!ctx || !unlocked) return;
      try { applyWinch(); } catch { /* ignore */ }
    },
    setMusic(on) {
      want.music = !!on;
      if (!ctx || !unlocked) return;
      try { applyMusic(); } catch { /* ignore */ }
    },
    /** Stop everything and close the context (embed unmount). */
    dispose() {
      try {
        want.motor = 0; want.winch = 0; want.music = false;
        if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
        if (musicStopTimer) { clearTimeout(musicStopTimer); musicStopTimer = null; }
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        if (ctx && !offline && ctx.state !== 'closed') ctx.close().catch(() => {});
      } catch { /* ignore */ }
      ctx = null; bus = null; unlocked = false;
    },
    /** All sound names (handy for tests). */
    names: Object.keys(SOUNDS),
    get context() { return ctx; },
    /** Dev: schedule `seconds` of the music loop directly (OfflineAudioContext rendering). */
    _scheduleMusic(seconds) {
      if (!ctx || !bus) return;
      bus.music.gain.value = LEVEL.music;
      let t = 0.02;
      let s = 0;
      while (t < seconds) { playStep(s, t); t += STEP; s = (s + 1) % (BARS * 16); }
    },
  };
}
