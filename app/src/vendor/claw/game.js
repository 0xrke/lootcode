// Game state machine: credits, timer, joystick -> gantry, drop / grab / lift / carry /
// release, the seeded win/slip/miss roll, messages, cabinet lights/display, sounds.
//
// Phases (ui.setPhase): attract -> ready -> moving -> dropping -> grabbing -> lifting
//                       -> returning -> releasing -> result -> attract (or ready on START)
import { CLAW, GAME, CHUTE } from './config.js';
import { cradleRest, weakHoldAngle } from './claw.js';

const IDLE_ANGLE = CLAW.closedAngleDeg + 10; // claw hangs loosely closed between games
const PRE_ANGLE = CLAW.weakAngleDeg + 3; // first stage of the close (claw sinks on a slack cable meanwhile)
const PRE_FRAC = 0.55; // share of closeTime spent in the first stage; the outcome is decided after it
// A carry slip only happens while the claw (and the ball under it) is at least this far
// (horizontally) from the chute guard walls: a ball that slips out must fall back onto the
// pile, never be carried over the guard into the hole (that would pay out a lost roll).
const CARRY_SLIP_CLEAR = 0.34; // includes the ~0.1 m the claw travels while the ball tips out
/** Horizontal distance from (x, z) to the chute corner (hole + guard walls). */
function chuteDist(x, z) {
  const dx = Math.max(0, x - (CHUTE.maxX + 0.01));
  const dz = Math.max(0, (CHUTE.minZ - 0.01) - z);
  return Math.hypot(dx, dz);
}
const RESULT_TIME = 2.8;
const RESULT_TIME_WIN = 4.6;
const PLAY_PHASES = new Set(['ready', 'moving']);

const noop = () => {};
const safe = (obj) => new Proxy(obj ?? {}, { get: (t, k) => (typeof t[k] === 'function' ? t[k].bind(t) : t[k] ?? noop) });

/**
 * Effective grab probability. Centring scales the exponent, so the slider means what it says
 * at the ends (0% -> never, 100% -> always) and an off-centre grab only lowers the odds in between.
 */
export function grabChance(winChance, alignment) {
  const w = Math.max(0, Math.min(1, winChance));
  if (w <= 0) return 0;
  if (w >= 1) return 1;
  const k = GAME.alignMin + (1 - GAME.alignMin) * Math.max(0, Math.min(1, alignment));
  return Math.pow(w, 1 / k);
}

/**
 * createGame({ physics, claw, cabinet, ui, audio, camera, rng, winChance })
 * camera: camera rig (optional) with showPrize(holdSeconds) and getView().
 */
/*
 * external (embed mode, optional): the host decides every outcome.
 *   { onDrop({ auto }), onTimer(secondsLeft), onGrab({ ball, outcome }), onResult({ prizeIndex, aborted }) }
 *   - the claw holds its squeeze until resolve({ prizeIndex }) or abort() arrives,
 *   - prizeIndex != null -> the claw always catches a ball (aim assist at the drop + wider search),
 *   - null -> a physical loss (squeeze / tip-out / miss); balls the pile pushes into the chute never count.
 * lang: 'ru' | 'en' (LED display words).
 */
export function createGame({ physics, claw, cabinet, ui, audio, camera = null, rng, winChance = GAME.defaultWinChance, external = null, lang = 'ru', timeLimit = GAME.timeLimit }) {
  cabinet = safe(cabinet);
  ui = safe(ui);
  audio = safe(audio);
  const coinHint = () => ui.coinHint() || 'клавиша C';
  const EXT = external;
  const HOLD_MAX = 30; // s the claw waits in its squeeze for the host's outcome before giving up
  const emit = (name, payload) => { try { EXT?.[name]?.(payload); } catch (e) { console.error('[game] host callback', name, e); } };
  const outcomeRng = rng.fork('outcome');
  const slipRng = rng.fork('slip');

  const st = {
    phase: 'attract',
    phaseTime: 0,
    time: 0,
    credits: GAME.startCredits,
    attempts: 0,
    wins: 0,
    timer: null,
    lastSec: null,
    winChance,
    forced: null,
    forcedFail: null,
    outcome: null,
    grab: null, // { ball, h, rel, alignment, p, roll, angle }
    slip: null, // { moment, f, done }
    slipped: false,
    roundActive: false,
    roundWon: false,
    lostShown: false,
    joy: { x: 0, z: 0 },
    autopilot: null,
    sub: '',
    subTime: 0,
    liftStartY: 0,
    carryDist0: 0,
    topSeen: false,
    flash: null, // { text, until }
    prizeCamAt: null,
    timeUp: false,
    pendingWin: false, // a bonus ball reached the pocket mid-grab: celebrate at the result
    // embed mode
    locked: false, // host 'busy': no steering, the timer stands still
    resolution: undefined, // { prizeIndex } once the host has resolved the round
    aborted: false,
    resultSent: false,
    holdTime: 0,
  };
  let displayKey = '';
  let motorLevel = 0;
  let winchLevel = 0;
  let winchDir = 'down';

  // ---------------------------------------------------------------- helpers
  function setPhase(p) {
    st.phase = p;
    st.phaseTime = 0;
    st.sub = '';
    st.subTime = 0;
    ui.setPhase(p);
    refreshDisplay();
  }
  function message(text, kind = 'info', ms = 2200) { ui.showMessage(text, kind, ms); }
  function flash(text, sec = 1.6) { st.flash = { text, until: st.time + sec }; refreshDisplay(); }

  const EN = {
    attract: 'PLAY ME', ready: 'PLAY', busy: 'WAIT', grab: 'GRAB', lift: 'LIFT', deliver: 'DELIVER', release: 'RELEASE',
    prize: 'PRIZE!', miss: 'MISS', close: 'SO CLOSE',
  };
  function displayText() {
    if (st.flash && st.time < st.flash.until) return st.flash.text;
    if (lang === 'en') {
      switch (st.phase) {
        case 'attract': return EN.attract;
        case 'ready':
        case 'moving': return st.locked ? EN.busy : EN.ready;
        case 'dropping':
        case 'grabbing': return EN.grab;
        case 'lifting': return EN.lift;
        case 'returning': return st.roundWon ? EN.prize : EN.deliver;
        case 'releasing': return st.roundWon ? EN.prize : EN.release;
        case 'result': return st.roundWon ? EN.prize : st.outcome === 'miss' ? EN.miss : EN.close;
        default: return '';
      }
    }
    switch (st.phase) {
      case 'attract': return st.credits > 0 ? 'ЖМИ СТАРТ' : 'БРОСЬ МОНЕТУ';
      case 'ready':
      case 'moving': return 'ИГРА';
      case 'dropping':
      case 'grabbing': return 'ХВАТАЮ';
      case 'lifting': return 'ПОДЪЁМ';
      case 'returning': return st.roundWon ? 'ПРИЗ!' : 'ДОСТАВКА';
      case 'releasing': return st.roundWon ? 'ПРИЗ!' : 'ОТПУСКАЮ';
      case 'result': return st.roundWon ? 'ПРИЗ!' : st.outcome === 'miss' ? 'МИМО' : 'ПОЧТИ';
      default: return '';
    }
  }
  function refreshDisplay() {
    const d = {
      credits: EXT ? (st.roundActive ? 1 : 0) : st.credits,
      time: PLAY_PHASES.has(st.phase) && st.timer != null ? Math.max(0, Math.ceil(st.timer)) : null,
      text: displayText(),
    };
    const key = `${d.credits}|${d.time}|${d.text}`;
    if (key === displayKey) return;
    displayKey = key;
    cabinet.setDisplay(d);
  }
  function setTimer(t) {
    st.timer = t;
    const sec = t == null ? null : Math.max(0, Math.ceil(t));
    if (sec !== st.lastSec) {
      st.lastSec = sec;
      ui.setTimer(sec);
      if (sec != null && sec > 0 && sec <= 5 && PLAY_PHASES.has(st.phase)) audio.play('tick', { pitch: sec <= 2 ? 1.25 : 1 });
      if (sec != null && PLAY_PHASES.has(st.phase)) emit('onTimer', sec);
      refreshDisplay();
    }
  }
  function resolveAutopilot(ok) {
    if (!st.autopilot) return;
    const r = st.autopilot.resolve;
    st.autopilot = null;
    r(ok);
  }

  // ---------------------------------------------------------------- actions
  function coin() {
    st.credits += 1;
    audio.play('coin');
    ui.setCredits(st.credits);
    flash('+1 КРЕДИТ', 1.2);
    if (st.phase === 'attract') message('Монета принята, нажмите СТАРТ', 'info', 1800);
    refreshDisplay();
  }

  function start() {
    const canStart = st.phase === 'attract' || (st.phase === 'result' && st.phaseTime > 0.6);
    if (!canStart) return false;
    if (EXT) st.credits = Math.max(st.credits, 1); // the host handles credits
    if (st.credits <= 0) {
      audio.play('buzzer');
      flash('МОНЕТУ!', 1.6);
      message(`Нет кредитов: вставьте монету (${coinHint()})`, 'hint', 2400);
      return false;
    }
    st.credits -= 1;
    st.attempts += 1;
    ui.setCredits(st.credits);
    ui.setStats({ attempts: st.attempts, wins: st.wins });
    Object.assign(st, {
      roundActive: true, roundWon: false, lostShown: false, outcome: null, grab: null, slip: null, slipped: false, squeezeBall: null,
      timeUp: false, prizeCamAt: null, flash: null, pendingWin: false,
      locked: false, resolution: undefined, aborted: false, resultSent: false, holdTime: 0, aimed: false,
    });
    ui.hideWin(); // the last win's overlay must not cover the new round
    if (claw.heldBall) claw.detachBall(0);
    camera?.cancelPrize?.();
    camera?.setAttract?.(false);
    claw.setProngs(IDLE_ANGLE, 0.35);
    claw.stopDrive();
    audio.play('start');
    audio.setMusic(false);
    cabinet.setLightMode('play');
    setPhase('ready');
    // look v2: in embed mode the claw glides from its park spot over the chute to the near edge of the pile as the
    // round starts, so a DROP / Space without steering goes straight down onto balls instead of sliding sideways
    // first (aimTarget's "nothing in reach" move read as "Space moved the claw").
    st.entry = EXT ? entrySpot() : null;
    setTimer(timeLimit);
    message(`Поехали! ${timeLimit} секунд`, 'info', 1500);
    return true;
  }

  function drop(auto = false) {
    if (!PLAY_PHASES.has(st.phase)) {
      if (st.phase === 'attract') message(st.credits > 0 ? 'Сначала нажмите СТАРТ' : 'Вставьте монету и нажмите СТАРТ', 'hint', 1600);
      return false;
    }
    if (st.locked) return false;
    resolveAutopilot(false);
    claw.setDrive(0, 0);
    audio.play('drop');
    emit('onDrop', { auto });
    if (auto) message('Время вышло!', 'info', 1400);
    setTimer(null);
    setPhase('dropping');
    st.sub = 'stopping';
    return true;
  }

  // ---------------------------------------------------------------- outcome
  function findCandidate(radius, loose = false) {
    const hinge = claw.hinge();
    let best = null;
    for (const b of physics.balls) {
      if (b.mode !== 'free') continue;
      const dx = b.curP.x - hinge.x, dz = b.curP.z - hinge.z;
      const h = Math.hypot(dx, dz);
      // the claw may have ridden up a little on the pile while closing (compliant fingers): judge
      // the height against the deepest point the fingers reached
      const rel = b.curP.y - Math.min(hinge.y, claw.lowHingeY ?? hinge.y);
      if (h > radius || (loose ? rel > 0.06 || rel < -0.25 : rel > 0.012 || rel < -(CLAW.prongLength - 0.012))) continue;
      if (behindGuard(b.curP.x, b.curP.z, hinge.x, hinge.z)) continue; // the acrylic is in the way
      const score = h + 0.6 * Math.abs(rel - CLAW.holdOffsetY);
      if (!best || score < best.score) best = { ball: b, h, rel, score };
    }
    return best;
  }

  /** Does the straight path from a ball (bx, bz) to the claw axis (cx, cz) cross a chute guard wall? */
  function behindGuard(bx, bz, cx, cz) {
    const a = CHUTE.maxX, b = CHUTE.minZ;
    // wall A: x = a for z >= b ; wall B: z = b for x <= a
    if ((bx - a) * (cx - a) < 0) { const t = (a - bx) / (cx - bx); if (bz + (cz - bz) * t >= b - 0.01) return true; }
    if ((bz - b) * (cz - b) < 0) { const t = (b - bz) / (cz - bz); if (bx + (cx - bx) * t <= a + 0.01) return true; }
    return false;
  }

  /** Largest share of the way home at which a slipping ball still lands clear of the chute. */
  function carrySlipLimit() {
    const x0 = claw.x, z0 = claw.z;
    let fMax = -1;
    for (let f = 0; f <= 1.0001; f += 0.02) {
      const x = x0 + (CLAW.homeX - x0) * f, z = z0 + (CLAW.homeZ - z0) * f;
      if (chuteDist(x, z) < CARRY_SLIP_CLEAR) break;
      fMax = f;
    }
    return fMax;
  }

  /**
   * Horizontal world direction a lost ball should leave the claw in: away from the chute when the
   * claw is near it (a lost roll must never pay out), otherwise the side the ball already sits
   * off-centre toward (a well-centred ball picks a random side).
   */
  function preferredDir(ball, guard = 0.3) {
    const cd = chuteDist(claw.x, claw.z);
    const px = Math.min(claw.x, CHUTE.maxX + 0.01), pz = Math.max(claw.z, CHUTE.minZ - 0.01);
    let ax = claw.x - px, az = claw.z - pz;
    const al = Math.hypot(ax, az);
    if (al < 1e-3) { ax = 0.7071; az = -0.7071; } else { ax /= al; az /= al; }
    if (cd < 0.3) return { x: ax, z: az };
    const h = claw.hinge();
    let dx = ball.curP.x - h.x, dz = ball.curP.z - h.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.008) { const a = slipRng() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= l; dz /= l; }
    // within `guard` of the chute, bias it away from the hole
    const w = 2.5 * Math.max(0, 1 - cd / guard);
    dx += ax * w; dz += az * w;
    const m = Math.hypot(dx, dz) || 1;
    return { x: dx / m, z: dz / m };
  }
  /** The gap between two fingers whose world direction best matches `pref`. */
  function pickGap(pref) {
    const q = claw.headQuat();
    const gaps = claw.gapDirs();
    let best = 0, bestDot = -Infinity, world = null;
    gaps.forEach((g, k) => {
      const w = g.clone().applyQuaternion(q);
      const l = Math.hypot(w.x, w.z) || 1;
      const d = (w.x * pref.x + w.z * pref.z) / l;
      if (d > bestDot) { bestDot = d; best = k; world = { x: w.x / l, z: w.z / l }; }
    });
    return { k: best, dir: gaps[best], world };
  }
  /** Seat the ball `off` m toward gap `gapDir` at finger angle `angle` (falls back to centred). */
  function perchFor(r, angle, gapDir, off) {
    for (; off > 0.0005; off -= 0.002) {
      const yc = claw.perchRest(r, angle, gapDir, off);
      if (yc != null) return { yc, off };
    }
    return { yc: cradleRest(r, angle).yc, off: 0 };
  }

  /**
   * Embed mode: where the claw must move before it goes down so a host-decided win can catch something.
   * look v2: the claw used to re-centre on "the best" ball within 0.24 m (preferring the top of the pile) after
   * every DROP that was not already within 2.5 cm of a ball centre: right after the player let go it slid up to
   * ~20 cm sideways before it dropped (the "Space moved the claw" report). Now it drops where the player put it
   * whenever a ball lies within reach of the opening fingers: decide() then searches 1.6 x the capture radius for
   * a host-decided outcome (16/16 forced wins at random spots caught a ball within 0.095 m of the axis with no
   * move at all). Only where nothing is in reach (over the chute, behind its guard, an empty corner) does it make
   * the smallest move that brings the nearest ball just inside that reach. Returns null when no move is needed.
   */
  const AIM_REACH = 0.09; // m: a ball centre this close to the claw axis ends up between the closing fingers
  const AIM_KEEP = 0.03; // m: a needed move stops with the ball this far off the axis
  function aimTarget() {
    const cx = claw.x, cz = claw.z;
    let best = null;
    for (const b of physics.balls) {
      if (b.mode !== 'free') continue;
      const p = b.curP;
      const h = Math.hypot(p.x - cx, p.z - cz);
      if (h > 0.3 || chuteDist(p.x, p.z) < 0.005) continue; // in / over the hole
      if (h <= AIM_REACH && !behindGuard(p.x, p.z, cx, cz)) return null; // in reach: drop right here
      if (chuteDist(p.x, p.z) < 0.07) continue; // a needed move goes for a ball clear of the guard
      if (p.x < CLAW.minX || p.x > CLAW.maxX || p.z < CLAW.minZ || p.z > CLAW.maxZ) continue;
      if (!best || h < best.h) best = { p, h };
    }
    if (!best) return null;
    // stop just inside the reach; centre on it when that spot would be over the chute / behind its guard
    const k = Math.max(0, best.h - AIM_KEEP) / best.h;
    let x = cx + (best.p.x - cx) * k, z = cz + (best.p.z - cz) * k;
    if (chuteDist(x, z) < 0.07 || behindGuard(best.p.x, best.p.z, x, z)) { x = best.p.x; z = best.p.z; }
    return { x, z, h: Math.hypot(x - cx, z - cz) };
  }

  /** look v2: a start spot over the pile edge nearest the park spot (a free ball well clear of the chute). */
  function entrySpot() {
    let best = null;
    for (const b of physics.balls) {
      if (b.mode !== 'free') continue;
      const p = b.curP;
      if (chuteDist(p.x, p.z) < 0.1) continue;
      if (p.x < CLAW.minX || p.x > CLAW.maxX || p.z < CLAW.minZ || p.z > CLAW.maxZ) continue;
      const d = Math.hypot(p.x - CLAW.homeX, p.z - CLAW.homeZ);
      if (!best || d < best.d) best = { x: p.x, z: p.z, d };
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  function decide() {
    if (EXT) {
      if (st.aborted) {
        // the host's pull failed: let go of everything, gently, and go home empty
        st.outcome = 'abort';
        st.grab = null;
        claw.setProngs(CLAW.openAngleDeg, CLAW.openTime * 1.6, 'inout');
        return;
      }
      st.forced = st.resolution?.prizeIndex != null ? 'win' : 'slip';
      st.forcedFail = null;
    }
    let cand = findCandidate(GAME.captureRadius);
    const roll = outcomeRng();
    const slipPick = slipRng();
    const slipF = slipRng();
    const failPick = slipRng();
    let outcome;
    let alignment = 0, p = 0;
    if (cand) {
      alignment = Math.max(0, Math.min(1, 1 - cand.h / GAME.captureRadius));
      p = grabChance(st.winChance, alignment);
      outcome = roll < p ? 'win' : 'slip';
    } else outcome = 'miss';
    if (st.forced) {
      outcome = st.forced;
      if (outcome !== 'miss' && !cand) {
        cand = findCandidate(GAME.captureRadius * 1.6);
        // a host-decided win must catch something: take the nearest ball the fingers can reach
        if (!cand && EXT && outcome === 'win') cand = findCandidate(0.2, true);
        if (!cand) outcome = 'miss';
      }
    }
    st.outcome = outcome;
    st.grab = cand ? { ball: cand.ball, index: cand.ball.index, h: +cand.h.toFixed(4), rel: +cand.rel.toFixed(4), alignment: +alignment.toFixed(3), p: +p.toFixed(3), roll: +roll.toFixed(3) } : { roll: +roll.toFixed(3) };

    const rest = CLAW.closeTime * (1 - PRE_FRAC);
    if (outcome === 'win') {
      const angle = CLAW.closedAngleDeg;
      claw.setProngs(angle, rest, 'inout');
      // a poorly centred winner sits a little askew and wobbles - but the firm grip holds it
      let perch = null, yc = cradleRest(cand.ball.radius, angle).yc;
      if (alignment < 0.5) {
        const gap = pickGap(preferredDir(cand.ball));
        const pr = perchFor(cand.ball.radius, angle, gap.dir, 0.005);
        if (pr.off > 0) { yc = pr.yc; perch = { dir: gap.dir, off: pr.off, rock0: 0.0006, rockMax: 0.0016, rockGrow: 0.0004, accelGain: 0.003 }; }
      }
      claw.attachBall(cand.ball, { yc, dur: Math.max(0.35, rest), perch });
    } else if (outcome === 'slip') {
      // A lost roll is never the claw opening up on its own. Either the closing fingers squeeze
      // the round ball out between them (more likely the worse it was centred), or the weak coil
      // only gets the ball seated askew on two finger tips: it rocks there and tips out over
      // them - as it leaves the pile, when the gantry jerks into motion or swinging on the carry.
      const r = cand.ball.radius;
      const pSqueeze = 0.35 + 0.35 * (1 - alignment);
      if (st.forcedFail ? st.forcedFail === 'squeeze' : failPick < pSqueeze) {
        // squeezed out fast along the pile: keep it heading away from the chute
        const gap = pickGap(preferredDir(cand.ball, 0.65));
        claw.setProngs(CLAW.closedAngleDeg, rest * 0.85, 'inout');
        st.squeezeBall = cand.ball;
        st.slip = { mode: 'squeeze', moment: 'close', f: 0, done: false, gap: gap.k, dir: gap.world, at: +(0.01 + 0.04 * slipF).toFixed(3) };
      } else {
        const angle = weakHoldAngle(r);
        claw.setProngs(angle, rest, 'inout');
        // It only tips out when something gives it a reason - a smooth, steady lift never shakes
        // a ball loose by itself:
        //   early - the weight comes onto the weak fingers as it leaves the pile (first few cm),
        //   start - the gantry jerks into motion: the ball lags and rolls out the trailing side,
        //   carry - the swinging carry works it loose until it drops (still over the pile).
        let moment = slipPick < 0.45 ? 'early' : slipPick < 0.75 ? 'start' : 'carry';
        let f = 0;
        if (moment === 'carry') {
          // only while the claw is still over the pile: a ball dropped near the guard could hop in
          const fMax = Math.min(0.8, carrySlipLimit());
          if (fMax < 0.2) moment = 'start'; else f = 0.15 + (fMax - 0.15) * slipF;
        }
        if (moment === 'start') f = 0.1 + 0.15 * slipF; // s after the gantry sets off
        // grabbed close to the chute: let it tip out early, while it is still low over the pile
        // (it is carried ~0.1 m toward the chute before a 'start' tip-out lands)
        const cdGrab = chuteDist(claw.x, claw.z);
        if (moment === 'start' && cdGrab < 0.28) moment = 'early';
        if (moment === 'early') f = 0.005 + 0.03 * slipF; // share of the lift: the first cm or so
        const early = moment === 'early';
        // early: the side it already leans to (kept away from the chute); on the move it is left
        // behind by the claw: the trailing side, i.e. away from home (= away from the chute)
        let pref;
        if (early) pref = preferredDir(cand.ball, 0.45);
        else {
          let tx = claw.x - CLAW.homeX, tz = claw.z - CLAW.homeZ;
          const tl = Math.hypot(tx, tz) || 1;
          pref = { x: tx / tl, z: tz / tl };
        }
        const gap = pickGap(pref);
        // visibly askew from the moment it is picked up: this is the tell
        const pr = perchFor(r, angle, gap.dir, early ? 0.018 + 0.005 * slipF : 0.016 + 0.005 * slipF);
        claw.attachBall(cand.ball, {
          yc: pr.yc, dur: Math.max(0.35, rest),
          perch: early
            ? { dir: gap.dir, off: pr.off, rock0: 0.0012, rockMax: 0.0028, rockGrow: 0.004 }
            : { dir: gap.dir, off: pr.off, rock0: 0.0005, rockMax: 0.0055, rockGrow: 0.0002,
                moveGrow: moment === 'carry' ? 0.014 : 0.004, accelGain: moment === 'start' ? 0.014 : 0.008 },
        });
        st.slip = { mode: 'tumble', moment, f: +f.toFixed(3), done: false, gap: gap.k, off: +pr.off.toFixed(4) };
      }
    } else {
      // nothing in the claw: it still closes all the way, like a real machine
      claw.setProngs(CLAW.closedAngleDeg, rest, 'inout');
    }
    if (EXT) emit('onGrab', { ball: cand?.ball ?? null, outcome });
  }

  function sendResult() {
    if (!EXT || st.resultSent) return;
    st.resultSent = true;
    // the chain decided: a win reports its prize even if the physics misbehaved
    const prizeIndex = st.aborted ? null : st.resolution?.prizeIndex ?? null;
    emit('onResult', st.aborted ? { prizeIndex, aborted: true } : { prizeIndex });
  }

  /** Free balls around the claw when the lift starts (to catch ones riding up on a prong). */
  function snapshotCage() {
    const h = claw.hinge();
    st.cage = [];
    for (const b of physics.balls) {
      if (b.mode !== 'free') continue;
      const dx = b.curP.x - h.x, dz = b.curP.z - h.z, rel = b.curP.y - h.y;
      if (Math.hypot(dx, dz) < 0.12 && rel > -0.21 && rel < 0.05) st.cage.push({ b, y0: b.curP.y });
    }
  }
  /** A ball the roll did not grant rising with the claw gets rolled off the prongs. */
  function shakeOffRiders() {
    if (!st.cage?.length) return;
    const h = claw.hinge();
    st.cage = st.cage.filter(({ b, y0 }) => {
      if (b.mode !== 'free') return false;
      if (b.curP.y - y0 < 0.018) return true;
      let dx = b.curP.x - h.x, dz = b.curP.z - h.z;
      const l = Math.hypot(dx, dz);
      if (l < 1e-3) { dx = 1; dz = 0; } else { dx /= l; dz /= l; }
      physics.ejectFromClaw(b, dx, dz);
      return false;
    });
  }

  /** The closing fingers squeeze the ball out between two of them: it pops out onto the pile. */
  function doSqueeze() {
    const S = st.slip;
    if (!S || S.done) return;
    S.done = true;
    const b = st.squeezeBall;
    st.squeezeBall = null;
    if (b && b.mode === 'free') {
      const sp = 0.46 + 0.16 * slipRng();
      const vy = 0.12 + 0.1 * slipRng();
      physics.ejectFromClaw(b, S.dir.x, S.dir.z, sp, vy);
    }
    // the two fingers it forced its way between bend out and twang back
    claw.bumpProng(S.gap, 110);
    claw.bumpProng((S.gap + 1) % CLAW.prongCount, 110);
    claw.kick(0.06);
    st.slipped = true;
    audio.play('slip');
    if (!st.roundWon) message('Шар выскочил из клешни!', 'lose', 1900);
  }

  /** The badly seated ball tips out over the finger tips (the fingers stay closed). */
  function doSlip() {
    if (!st.slip || st.slip.done) return;
    st.slip.done = true;
    if (!claw.heldBall) return;
    claw.rollOut({ wait: st.slip.moment === 'early' ? 0.08 : st.slip.moment === 'start' ? 0.3 : 0.2 });
    st.slipped = true;
  }

  // ---------------------------------------------------------------- events
  function celebrate() {
    st.pendingWin = false;
    ui.showWin();
    audio.play('win');
    cabinet.setLightMode('win');
    message('ВЫИГРЫШ!', 'win', 3500);
    st.prizeCamAt = st.time + 2.2; // after the big overlay has had its moment
    refreshDisplay();
  }
  physics.on('prize', (ball) => {
    if (!st.roundActive) return;
    if (EXT) {
      // only the ball the claw carried on a host-decided win; pile pushes never count
      if (st.outcome !== 'win' || st.roundWon || !ball || ball !== st.grab?.ball) return;
      st.wins += 1;
      st.roundWon = true;
      celebrate();
      return;
    }
    st.wins += 1;
    st.roundWon = true;
    ui.setStats({ attempts: st.attempts, wins: st.wins });
    // the ball the claw carried (or anything once it has let go): the full celebration now.
    // A ball the pile pushed over the guard while the claw is still at work is a bonus: a short
    // note now, the celebration once the round is over.
    const carried = ball && st.grab?.ball === ball && !claw.heldBall;
    if (carried || st.phase === 'releasing' || st.phase === 'result') celebrate();
    else {
      st.pendingWin = true;
      audio.play('prize_drop');
      message('Бонус! Шар скатился в лоток', 'win', 2400);
      refreshDisplay();
    }
  });
  physics.on('pocket', (ball) => {
    if (EXT && st.roundWon && ball === st.grab?.ball) sendResult();
  });
  claw.on('rolledOut', () => {
    audio.play('slip');
    if (st.roundWon) return;
    const m = st.slip?.moment;
    message(m === 'early' ? 'Не удержала…' : m === 'carry' ? 'Почти! Шар сорвался' : 'Шар вывалился на рывке!', 'lose', 1900);
  });
  claw.on('top', () => {
    audio.play('lift_stop');
    st.topSeen = true;
  });

  // ---------------------------------------------------------------- fixed-step update
  function fixedUpdate(dt) {
    st.time += dt;
    st.phaseTime += dt;
    st.subTime += dt;
    if (st.flash && st.time >= st.flash.until) { st.flash = null; refreshDisplay(); }
    if (st.prizeCamAt != null && st.time >= st.prizeCamAt) {
      st.prizeCamAt = null;
      camera?.showPrize?.(2.3);
    }

    switch (st.phase) {
      case 'attract':
        break;

      case 'ready':
      case 'moving': {
        if (st.locked) { claw.setDrive(0, 0); resolveAutopilot(false); break; }
        setTimer(st.timer - dt);
        const jx = st.joy.x, jz = st.joy.z;
        const active = Math.hypot(jx, jz) > 0.08;
        if (active) st.entry = null; // look v2: the player took over the entry glide
        if (active) {
          resolveAutopilot(false);
          claw.setDrive(jx, jz);
          if (st.phase === 'ready') setPhase('moving');
        } else if (st.autopilot) {
          claw.driveTo(st.autopilot.x, st.autopilot.z);
          if (st.phase === 'ready') setPhase('moving');
          if (claw.atTarget()) resolveAutopilot(true);
        } else if (st.entry) { // look v2: entry glide onto the pile
          claw.driveTo(st.entry.x, st.entry.z);
          if (claw.atTarget(0.004)) st.entry = null;
        } else claw.setDrive(0, 0);
        if (st.timer <= 0) { st.timeUp = true; drop(true); }
        break;
      }

      case 'dropping':
        if (st.sub === 'aiming') {
          // embed: centre on a ball first (a host-decided win must be able to catch one)
          if (claw.atTarget() || st.subTime > 2.5) { claw.setDrive(0, 0); st.sub = 'stopping'; st.subTime = 0; }
        } else if (st.sub === 'stopping') {
          claw.setDrive(0, 0);
          const target = EXT && !st.aimed && claw.speed < 0.003 && st.phaseTime > 0.08 ? (st.aimed = true, aimTarget()) : null;
          if (target && target.h > 0.004) { // look v2: aimTarget() returns null unless a move is needed
            claw.driveTo(target.x, target.z);
            st.sub = 'aiming';
            st.subTime = 0;
          } else if (claw.speed < 0.003 && st.phaseTime > 0.08) {
            claw.stopDrive();
            claw.setProngs(CLAW.openAngleDeg, CLAW.openTime, 'inout');
            audio.play('claw_open');
            st.sub = 'opening';
            st.subTime = 0;
          }
        } else if (st.sub === 'opening') {
          if (st.subTime > 0.12) {
            claw.descend();
            st.sub = 'descending';
            st.subTime = 0;
          }
        } else if (st.sub === 'descending') {
          if (claw.vert === 'idle') setPhase('grabbing');
        }
        break;

      case 'grabbing':
        if (st.sub === '' && st.phaseTime > 0.18 && claw.prongsDone()) {
          // stage 1: snap the prongs in while the claw sinks on the slack cable
          claw.setProngs(PRE_ANGLE, CLAW.closeTime * PRE_FRAC, 'snap');
          claw.settle();
          audio.play('claw_close');
          st.sub = 'closing';
          st.subTime = 0;
        } else if (st.sub === 'closing' && st.subTime >= CLAW.closeTime * PRE_FRAC) {
          if (EXT && st.resolution === undefined && !st.aborted) {
            // embed: hold the squeeze until the host's outcome arrives
            st.holdTime += dt;
            if (st.holdTime > HOLD_MAX) st.aborted = true;
            break;
          }
          // stage 2: decide the outcome, final squeeze
          claw.haltVertical();
          decide();
          st.sub = 'squeeze';
          st.subTime = 0;
        } else if (st.sub === 'squeeze' && st.slip?.mode === 'squeeze' && !st.slip.done && st.subTime >= st.slip.at) {
          doSqueeze();
        } else if (st.sub === 'squeeze' && st.subTime > CLAW.closeTime * (1 - PRE_FRAC) + 0.3) {
          st.liftStartY = claw.hingeY;
          st.topSeen = false;
          snapshotCage();
          claw.lift();
          setPhase('lifting');
        }
        break;

      case 'lifting': {
        const span = Math.max(1e-3, CLAW.hingeTopY - st.liftStartY);
        const prog = (claw.hingeY - st.liftStartY) / span;
        shakeOffRiders();
        if (st.slip?.moment === 'early' && prog >= st.slip.f) doSlip();
        if (st.topSeen) {
          if (st.sub === '') { st.sub = 'top'; st.subTime = 0; }
          if (st.subTime > 0.45) {
            st.carryDist0 = Math.hypot(CLAW.homeX - claw.x, CLAW.homeZ - claw.z);
            claw.driveTo(CLAW.homeX, CLAW.homeZ);
            setPhase('returning');
          }
        }
        break;
      }

      case 'returning': {
        claw.driveTo(CLAW.homeX, CLAW.homeZ);
        const prog = st.carryDist0 > 1e-3 ? 1 - claw.distToTarget() / st.carryDist0 : 1;
        if (st.slip?.moment === 'carry' && prog >= st.slip.f) doSlip();
        if (st.slip?.moment === 'start' && st.phaseTime >= st.slip.f) doSlip();
        if ((st.slip?.moment === 'carry' || st.slip?.moment === 'start') && !st.slip.done && st.carryDist0 < 0.02) doSlip(); // grabbed right at home
        if (claw.atTarget()) {
          if (st.sub === '') { st.sub = 'home'; st.subTime = 0; }
          if (st.subTime > 0.35) {
            claw.stopDrive();
            setPhase('releasing');
          }
        }
        break;
      }

      case 'releasing':
        if (st.sub === '') {
          claw.setProngs(CLAW.openAngleDeg, CLAW.openTime, 'inout');
          audio.play('claw_open');
          st.sub = 'opening';
          // the ball rests on the opening fingers and drops once they spread far enough
          if (claw.heldBall) claw.letGo({ nudge: 0.03 });
        }
        if (st.phaseTime > CLAW.openTime + 0.35 && !claw.heldBall) setPhase('result');
        break;

      case 'result':
        if (EXT && !st.resultSent && (st.outcome !== 'win' || st.phaseTime > 3)) sendResult();
        if (st.pendingWin) celebrate();
        if (!st.roundWon && !st.lostShown && st.phaseTime > 1.4) {
          st.lostShown = true;
          audio.play('lose');
          cabinet.setLightMode('lose');
          if (st.outcome === 'miss') message('Мимо!', 'lose', 2000);
          else if (st.outcome === 'win') message('Почти!', 'lose', 2000);
          else message(st.credits > 0 ? 'Попробуйте ещё раз!' : 'Вставьте монету, чтобы сыграть ещё', 'hint', 2000);
          refreshDisplay();
        }
        if (st.phaseTime > (st.roundWon ? RESULT_TIME_WIN : RESULT_TIME)) {
          st.roundActive = false;
          physics.collectPocket?.(); // the player has taken the prize out of the pocket
          claw.setProngs(IDLE_ANGLE, 0.5);
          cabinet.setLightMode('attract');
          audio.setMusic(true);
          camera?.setAttract?.(true);
          setPhase('attract');
          if (st.credits <= 0) message(`Вставьте монету (${coinHint()})`, 'hint', 2600);
        }
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------- per-frame (visual/audio) update
  function frameUpdate(dt, t) {
    const blink = (hz) => 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * hz);
    const startWanted = st.credits > 0 && (st.phase === 'attract' || (st.phase === 'result' && st.phaseTime > 0.6));
    cabinet.setButtonGlow('start', startWanted ? 0.2 + 0.8 * blink(1.1) : 0.08);
    const dropWanted = PLAY_PHASES.has(st.phase);
    const hurry = st.timer != null && st.timer < 5;
    cabinet.setButtonGlow('drop', dropWanted ? 0.3 + 0.7 * blink(hurry ? 2.6 : 1.3) : 0.08);

    // motor hum follows the gantry speed
    const m = Math.min(1, claw.speed / CLAW.moveSpeed);
    if (Math.abs(m - motorLevel) > 0.02 || (m === 0 && motorLevel !== 0)) {
      motorLevel = m < 0.02 ? 0 : m;
      audio.setMotor(motorLevel);
    }
    // winch whine while lowering / raising
    const vy = claw.verticalSpeed;
    const w = vy < 0 ? Math.min(1, -vy / CLAW.dropSpeed) : vy > 0 ? Math.min(1, vy / CLAW.liftSpeed) : 0;
    const dir = vy < 0 ? 'down' : vy > 0 ? 'up' : winchDir;
    if (Math.abs(w - winchLevel) > 0.03 || dir !== winchDir || (w === 0 && winchLevel !== 0)) {
      winchLevel = w < 0.03 ? 0 : w;
      winchDir = dir;
      audio.setWinch(winchLevel, winchDir);
    }
    void dt;
  }

  // initial UI state
  ui.setCredits(st.credits);
  ui.setStats({ attempts: 0, wins: 0 });
  ui.setTimer(null);
  ui.setPhase('attract');
  cabinet.setLightMode('attract');
  camera?.setAttract?.(true, { instant: true });
  refreshDisplay();

  return {
    fixedUpdate,
    frameUpdate,
    start,
    drop: () => drop(false),
    coin,
    get phase() { return st.phase; },
    setJoystick(x, z) { st.joy.x = x; st.joy.z = z; },
    /** Autopilot the gantry to (x, z) during ready/moving; resolves true when arrived. */
    moveTo(x, z) {
      return new Promise((resolve) => {
        resolveAutopilot(false);
        if (!PLAY_PHASES.has(st.phase)) { resolve(false); return; }
        st.autopilot = { x, z, resolve };
      });
    },
    setWinChance(p) { st.winChance = Math.max(0, Math.min(1, Number(p) || 0)); },
    /** Embed: host 'busy' - steering locked, timer paused, the claw stays where it is. */
    setLocked(on) { st.locked = !!on; if (st.locked) claw.setDrive(0, 0); refreshDisplay(); },
    get locked() { return st.locked; },
    /** Embed: the host's outcome for the current round ({ prizeIndex: number | null }). */
    resolve(res) {
      if (!EXT || !st.roundActive || st.resolution !== undefined || st.aborted) return false;
      st.resolution = { prizeIndex: res?.prizeIndex ?? null };
      return true;
    },
    /** Embed: the host's pull failed - let go gently, go home, no prize. */
    abort() {
      if (!EXT || !st.roundActive) return false;
      st.aborted = true;
      if (PLAY_PHASES.has(st.phase)) {
        resolveAutopilot(false);
        claw.setDrive(0, 0);
        setTimer(null);
        st.outcome = 'abort';
        sendResult();
        st.roundActive = false;
        cabinet.setLightMode('attract');
        setPhase('attract');
        return true;
      }
      if (st.outcome && st.outcome !== 'abort') {
        // already decided: forget the scripted slip, put down whatever is in the claw
        st.outcome = 'abort';
        st.slip = null;
        st.squeezeBall = null;
        if (claw.heldBall) {
          claw.setProngs(CLAW.openAngleDeg, CLAW.openTime * 1.8, 'inout');
          claw.letGo({ nudge: 0.01 });
        }
      }
      return true;
    },
    /** Embed: end any round at once and go back to attract (host 'idle'). */
    toAttract() {
      resolveAutopilot(false);
      claw.setDrive(0, 0);
      setTimer(null);
      st.roundActive = false;
      st.locked = false;
      cabinet.setLightMode('attract');
      setPhase('attract');
    },
    get winChance() { return st.winChance; },
    /** Test hook: force the next outcomes ('win'|'slip'|'miss'; 'squeeze'/'tumble' = a slip of that kind). */
    forceOutcome(o) {
      st.forcedFail = o === 'squeeze' || o === 'tumble' ? o : null;
      if (st.forcedFail) o = 'slip';
      st.forced = o === 'win' || o === 'slip' || o === 'miss' ? o : null;
    },
    // no shuffle during a round: a ball tumbling into the chute would count as a prize
    canResetBalls() { return !st.roundActive && !claw.heldBall; },
    /** Test hook: set the credit count. */
    setCredits(n) { st.credits = Math.max(0, Math.floor(Number(n) || 0)); ui.setCredits(st.credits); refreshDisplay(); },
    /** Test hook: set the remaining play time. */
    setTimeLeft(sec) { if (PLAY_PHASES.has(st.phase)) setTimer(sec); },
    state() {
      return {
        phase: st.phase,
        phaseTime: +st.phaseTime.toFixed(2),
        claw: claw.debugState(),
        held: claw.heldBall ? claw.heldBall.index : null,
        outcome: st.outcome,
        grab: st.grab ? { ...st.grab, ball: undefined } : null,
        slip: st.slip,
        credits: st.credits,
        stats: { attempts: st.attempts, wins: st.wins },
        timer: st.timer == null ? null : +st.timer.toFixed(2),
        winChance: st.winChance,
        forced: st.forced,
        roundActive: st.roundActive,
        roundWon: st.roundWon,
        view: camera?.getView?.() ?? null,
      };
    },
  };
}
