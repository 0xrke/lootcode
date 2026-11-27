"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { demoteTier, hasWebGL, isAbortError, mountMachine, pickTier, toEmbedStyle, watchFrameRate, type MachineEmbed, type Tier } from "./embed";
import { useLatestRef } from "./hooks";
import { getRenderer } from "./registry";
import { RARITY_COLORS, RARITY_NAMES } from "./styleUtils";
import type { MachineKind, MachinePhase, MachineStageHandle, MachineStyle, PlayOutcome, PrizeVisual, StageResult } from "./types";

export interface MachineStageProps {
  kind: MachineKind;
  style: MachineStyle;
  prizes: PrizeVisual[];
  /** Host phase: idle (attract) · busy (tx in flight, input locked) · ready (player may act) · playing (informational). */
  phase: MachinePhase;
  /** Marquee / sign text (the machine name). */
  title?: string;
  /** false = cheap display-only preview: slow orbit, 30 fps, no input, no overlays (hero, create wizard). Default true. */
  interactive?: boolean;
  /** Mute SFX. When omitted, the viewer's saved preference is used and a sound toggle is shown (interactive only). */
  muted?: boolean;
  /** CLAW: the player dropped (DROP / Space / timer ran out). Fire the on-chain pull now, then `resolve()`. */
  onDrop?: (info: { auto: boolean }) => void;
  /** GACHA: a single turn started (crank dragged in `ready`, or `turn()`). Fire the pull now, then `resolve()`. */
  onTurnStart?: () => void;
  /** The machine finished presenting a result (also for each capsule of `playMany`, and for aborted rounds). */
  onResult?: (prizeIndex: number | null, info: StageResult) => void;
  /** @deprecated legacy alias: called on drop (claw) / turn start (gacha) when onDrop / onTurnStart are not given. */
  onGrab?: () => void;
  className?: string;
  /** Small result cards over the canvas (default true). */
  showReveals?: boolean;
  /** @deprecated use onResult. Fired when each (non-aborted) result is presented. */
  onReveal?: (resultIndex: number, prize: PrizeVisual | null) => void;
  /** Claw steering time limit in seconds (default 30). Read at mount. */
  roundSeconds?: number;
  /** Load state of the 3D machine: loading → ready, or fallback (no WebGL / load failed: the 2D card stays). */
  onStatusChange?: (status: "loading" | "ready" | "fallback") => void;
  ref?: Ref<MachineStageHandle>;
}

type Status = "loading" | "ready" | "fallback";

interface Reveal {
  key: number;
  prize: PrizeVisual | null;
  missingIndex?: number;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  done: boolean;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  const d: Deferred<T> = { promise, resolve: (v) => ((d.done = true), resolve(v)), done: false };
  return d;
}

const EMBED_WAIT_MS = 25_000;
/** A resolved round always settles: if the machine never reports, the outcome is passed through. */
const RESULT_WAIT_MS = 40_000;
const STEER_PHASES = new Set(["ready", "moving"]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * GACHA passive-preview orbit: ±16° over 18 s peaks at 5.6°/s (vendored default ±24°/16 s = 9.4°/s), slow enough
 * that motion does not expose the remaining aliasing on the big hero canvas. The claw's passive orbit already
 * peaks at 4.1°/s (±0.45 rad, 0.16 rad/s).
 */
const GACHA_ORBIT = { deg: 16, period: 18 };

// ---- viewer sound preference (localStorage, shared by every stage on the page) ----
const SOUND_KEY = "lootcade:sound-off";
const soundSubs = new Set<() => void>();
function readSoundOff(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) === "1";
  } catch {
    return false;
  }
}
function writeSoundOff(off: boolean) {
  try {
    if (off) localStorage.setItem(SOUND_KEY, "1");
    else localStorage.removeItem(SOUND_KEY);
  } catch {
    /* private mode */
  }
  soundSubs.forEach((f) => f());
}
const subscribeSound = (f: () => void) => {
  soundSubs.add(f);
  return () => void soundSubs.delete(f);
};

export function MachineStage({
  kind,
  style,
  prizes,
  phase,
  title = "",
  interactive = true,
  muted,
  onDrop,
  onTurnStart,
  onResult,
  onGrab,
  className,
  showReveals = true,
  onReveal,
  roundSeconds = 30,
  onStatusChange,
  ref,
}: MachineStageProps) {
  const renderer = getRenderer(kind);
  const Card = renderer.Card2D;
  const isClaw = kind === 1;
  const hostRef = useRef<HTMLDivElement>(null);
  const embedRef = useRef<MachineEmbed | null>(null);
  const readyRef = useRef<Deferred<MachineEmbed | null>>(deferred());
  const waiters = useRef<((r: StageResult) => void)[]>([]);
  const [status, setStatus] = useState<Status>("loading");
  const [embedPhase, setEmbedPhase] = useState("attract");
  const [timer, setTimer] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [multi, setMulti] = useState(false);
  const [reveals, setReveals] = useState<Reveal[]>([]);
  const revealKey = useRef(0);
  const hintTimer = useRef<number | undefined>(undefined);
  // render tier: picked once per stage (pickTier), lowered by the frame-rate governor; a bump of `mountGen`
  // remounts the machine at the new tier (only while nothing is being played, see below)
  const tierRef = useRef<Tier | null>(null);
  const [mountGen, setMountGen] = useState(0);
  const [mountKey, setMountKey] = useState(0);
  // the switch waits until the host is idle (no round / multi-pull on screen); adjusted while rendering
  if (mountKey !== mountGen && phase === "idle" && !multi) setMountKey(mountGen);

  const soundOff = useSyncExternalStore(subscribeSound, readSoundOff, () => true);
  const isMuted = muted ?? (!interactive || soundOff);

  const styleKey = JSON.stringify(toEmbedStyle(style));
  const prizesKey = JSON.stringify(prizes.map((p) => [p.index, p.label, p.rarity, p.image ?? null, p.color ?? null]));
  const latest = useLatestRef({ styleKey, title, prizes, isMuted, roundSeconds, phase, showReveals });
  const cb = useLatestRef({ onDrop, onTurnStart, onResult, onGrab, onReveal });

  /** Presents a finished result to the host (reveal card + callbacks). */
  const present = useCallback(
    (r: StageResult) => {
      if (!r.aborted) {
        const prize = r.prizeIndex == null ? null : latest.current.prizes.find((p) => p.index === r.prizeIndex) ?? null;
        if (latest.current.showReveals)
          setReveals((list) => [...list, { key: ++revealKey.current, prize, missingIndex: prize ? undefined : r.prizeIndex ?? undefined }]);
        cb.current.onReveal?.(r.multiIndex ?? 0, prize);
      }
      cb.current.onResult?.(r.prizeIndex, r);
    },
    [cb, latest],
  );
  const settle = useCallback((r: StageResult) => {
    const list = waiters.current.splice(0);
    list.forEach((f) => f(r));
  }, []);
  const flashHint = useCallback((text: string) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(null), 1800);
  }, []);

  // ---- mount / unmount the vanilla three.js machine (StrictMode-safe: abort + dispose) ----
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    if (readyRef.current.done) readyRef.current = deferred();
    const ready = readyRef.current;
    const ac = new AbortController();
    let embed: MachineEmbed | null = null;

    const fail = (e: unknown) => {
      if (ac.signal.aborted) return;
      if (e) console.warn("[MachineStage] 3D unavailable, showing the 2D card:", e);
      setStatus("fallback");
      ready.resolve(null);
    };
    if (!hasWebGL()) {
      void Promise.resolve().then(() => fail(null));
      return () => ac.abort();
    }

    const onEvent = (name: string, p: Record<string, unknown> = {}) => {
      if (ac.signal.aborted) return;
      switch (name) {
        case "phase": {
          const ph = String(p.phase);
          setEmbedPhase(ph);
          if (ph === "ready") setTimer(latest.current.roundSeconds);
          break;
        }
        case "timer":
          setTimer(Number(p.secondsLeft));
          break;
        case "drop":
          setReveals([]);
          if (cb.current.onDrop) cb.current.onDrop({ auto: !!p.auto });
          else cb.current.onGrab?.();
          break;
        case "turnStart":
          if (!p.multi || p.index === 0) setReveals([]);
          if (p.multi) break;
          if (cb.current.onTurnStart) cb.current.onTurnStart();
          else cb.current.onGrab?.();
          break;
        case "result": {
          const r: StageResult = {
            prizeIndex: typeof p.prizeIndex === "number" ? p.prizeIndex : null,
            ...(p.aborted ? { aborted: true } : {}),
            ...(typeof p.multiIndex === "number" ? { multiIndex: p.multiIndex } : {}),
          };
          present(r);
          if (r.multiIndex === undefined) settle(r);
          break;
        }
        case "aborted":
          settle({ prizeIndex: null, aborted: true });
          break;
        case "crankLocked":
          if (latest.current.phase === "idle") flashHint("Buy a pull to turn the crank");
          else if (latest.current.phase === "busy") flashHint("One moment…");
          break;
      }
    };

    const l = latest.current;
    const tier = (tierRef.current ??= pickTier());
    if (process.env.NODE_ENV !== "production") console.info(`[MachineStage] ${kind === 1 ? "claw" : "gacha"} quality tier: ${tier}`);
    let stopGovernor = () => {};
    mountMachine(kind, el, {
      style: JSON.parse(l.styleKey),
      title: l.title,
      prizes: l.prizes,
      interactive,
      muted: l.isMuted,
      roundSeconds: l.roundSeconds,
      quality: tier,
      // the claw's idle framing is edge to edge: give the marquee and foot some air under the stage chips
      ...(kind === 1 ? { idleMargin: 1.14 } : { orbit: GACHA_ORBIT }),
      onEvent: onEvent as never,
      signal: ac.signal,
    }).then(
      (m) => {
        if (ac.signal.aborted) {
          m.dispose();
          return;
        }
        embed = m;
        embedRef.current = m;
        m.setPhase(latest.current.phase);
        setStatus("ready");
        ready.resolve(m);
        // high may drop to medium (and medium to low) when this device cannot hold ~40 fps; remembered per device
        if (tier !== "low")
          stopGovernor = watchFrameRate(el, (ms) => {
            tierRef.current = demoteTier(tier);
            if (process.env.NODE_ENV !== "production")
              console.info(`[MachineStage] median frame ${ms.toFixed(1)} ms on ${tier}: switching to ${tierRef.current}`);
            setMountGen((g) => g + 1);
          });
      },
      (e) => {
        if (isAbortError(e) || ac.signal.aborted) return;
        fail(e);
      },
    );

    return () => {
      ac.abort();
      stopGovernor();
      if (embed) {
        if (embedRef.current === embed) embedRef.current = null;
        embed.dispose();
        embed = null;
      }
      settle({ prizeIndex: null, aborted: true });
      // a remount (kind / interactive change, StrictMode) starts from a fresh loading state
      setStatus("loading");
      setEmbedPhase("attract");
    };
  }, [kind, interactive, cb, latest, present, settle, flashHint, mountKey]);

  useEffect(() => () => window.clearTimeout(hintTimer.current), []);
  const statusCb = useLatestRef(onStatusChange);
  useEffect(() => statusCb.current?.(status), [status, statusCb]);

  // ---- live updates (no remount) ----
  useEffect(() => {
    if (status === "ready") embedRef.current?.setStyle(JSON.parse(styleKey));
  }, [styleKey, status]);
  useEffect(() => {
    if (status === "ready") embedRef.current?.setTitle(title);
  }, [title, status]);
  useEffect(() => {
    if (status === "ready") embedRef.current?.setPrizes(latest.current.prizes);
  }, [prizesKey, status, latest]);
  useEffect(() => {
    if (status === "ready") embedRef.current?.setMuted(isMuted);
  }, [isMuted, status]);
  useEffect(() => {
    if (status === "ready") embedRef.current?.setPhase(phase);
  }, [phase, status]);

  /** The mounted machine, waiting for a mount in progress; null = 2D fallback. */
  const getEmbed = useCallback(async (): Promise<MachineEmbed | null> => {
    if (embedRef.current) return embedRef.current;
    return Promise.race([readyRef.current.promise, sleep(EMBED_WAIT_MS).then(() => null)]);
  }, []);

  const waitResult = useCallback(
    (fallback: StageResult) =>
      new Promise<StageResult>((resolve) => {
        let done = false;
        const finish = (r: StageResult) => {
          if (done) return;
          done = true;
          window.clearTimeout(t);
          resolve(r);
        };
        const t = window.setTimeout(() => {
          waiters.current = waiters.current.filter((f) => f !== finish);
          finish(fallback);
        }, RESULT_WAIT_MS);
        waiters.current.push(finish);
      }),
    [],
  );

  const handle = useCallback((): MachineStageHandle => {
    const resolve = async (r: { prizeIndex: number | null }): Promise<StageResult> => {
      const res: StageResult = { prizeIndex: r.prizeIndex ?? null };
      const m = embedRef.current;
      if (!m) {
        // 2D fallback (or still loading): present right away
        await sleep(250);
        present(res);
        return res;
      }
      const p = waitResult(res);
      const ok = m.resolve(res);
      if (ok === false) {
        // nothing was running in the scene (e.g. the gacha turn was aborted): pass the outcome through
        settle(res);
        present(res);
      }
      return p;
    };

    const playMany = async (results: { prizeIndex: number | null }[]) => {
      const list = results.slice(0, 10).map((x) => ({ prizeIndex: x.prizeIndex ?? null }));
      const m = await getEmbed();
      if (!m?.playMany) {
        list.forEach((x, i) => present({ ...x, multiIndex: i }));
        return { aborted: false, count: list.length };
      }
      setMulti(true);
      try {
        return await m.playMany(list);
      } finally {
        setMulti(false);
      }
    };

    return {
      resolve,
      playMany,
      abort() {
        const m = embedRef.current;
        if (m) {
          m.abort();
          m.setPhase(latest.current.phase);
        }
        settle({ prizeIndex: null, aborted: true });
      },
      async turn() {
        const m = await getEmbed();
        if (!m?.turn) {
          if (cb.current.onTurnStart) cb.current.onTurnStart();
          else cb.current.onGrab?.();
          return true;
        }
        m.setPhase("ready");
        return m.turn();
      },
      drop() {
        const m = embedRef.current;
        if (!m?.drop) {
          if (status !== "fallback" || !isClaw) return false;
          if (cb.current.onDrop) cb.current.onDrop({ auto: false });
          else cb.current.onGrab?.();
          return true;
        }
        return m.drop();
      },
      async play(outcome: PlayOutcome) {
        setReveals([]);
        const m = await getEmbed();
        if (!isClaw || !m) {
          if (!isClaw) await playMany(outcome.results);
          else for (const r of outcome.results) await resolve(r);
          return;
        }
        for (const r of outcome.results) {
          const st = m.state?.().phase ?? "attract";
          if (!["dropping", "grabbing"].includes(st)) {
            // start a round (if needed) and drop where the claw is
            m.setPhase("ready");
            const t0 = Date.now();
            while (!STEER_PHASES.has(m.state?.().phase ?? "") && Date.now() - t0 < 8000) await sleep(60);
            m.drop?.();
          }
          await resolve(r);
        }
      },
      reset() {
        setReveals([]);
        settle({ prizeIndex: null, aborted: true });
        embedRef.current?.reset();
      },
      async snapshot(size) {
        const m = await getEmbed();
        return m ? m.snapshot(size) : null;
      },
    };
  }, [cb, getEmbed, isClaw, latest, present, settle, status, waitResult]);
  useImperativeHandle(ref, handle, [handle]);

  // ---- overlays ----
  const live = status === "ready";
  const clawControls = interactive && isClaw && phase === "ready" && (status === "fallback" || (live && STEER_PHASES.has(embedPhase)));
  const gachaHint = interactive && !isClaw && live && phase === "ready" && embedPhase === "ready";
  const steer = useCallback((x: number, z: number) => embedRef.current?.steer?.(x, z), []);
  const dropNow = useCallback(() => {
    const m = embedRef.current;
    if (m?.drop) m.drop();
    else if (status === "fallback") {
      if (cb.current.onDrop) cb.current.onDrop({ auto: false });
      else cb.current.onGrab?.();
    }
  }, [cb, status]);

  // GACHA: the player launches every turn. With the stage focused (click / tap it, or Tab), Space or Enter turns the
  // crank in `ready`, like dragging it; otherwise the same hint as a locked crank.
  const gachaKeys = interactive && !isClaw;
  const onGachaKey = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if ((e.key !== " " && e.key !== "Enter") || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target !== e.currentTarget && (e.target as HTMLElement).closest("button, a, input")) return;
      e.preventDefault();
      const ph = latest.current.phase;
      if (ph !== "ready") {
        flashHint(ph === "idle" ? "Buy a pull to turn the crank" : "One moment…");
        return;
      }
      const m = embedRef.current;
      if (m?.turn) void m.turn();
      else if (status === "fallback") {
        if (cb.current.onTurnStart) cb.current.onTurnStart();
        else cb.current.onGrab?.();
      }
    },
    [cb, flashHint, latest, status],
  );

  return (
    <div
      className={`relative h-full w-full select-none overflow-hidden ${gachaKeys ? "outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-tx/60" : ""} ${className ?? ""}`}
      style={{ minHeight: 200 }}
      {...(gachaKeys
        ? {
            tabIndex: 0,
            role: "group",
            "aria-label": "Gacha machine. Space or Enter turns the crank",
            "aria-keyshortcuts": "Space Enter",
            "data-testid": "gacha-stage",
            onKeyDown: onGachaKey,
            onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => e.currentTarget.focus({ preventScroll: true }),
          }
        : {})}
    >
      {/* loading / fallback layer (studio gradient + 2D silhouette) */}
      <div
        aria-hidden={live}
        className={`absolute inset-0 flex items-center justify-center transition-opacity duration-500 ${live ? "pointer-events-none opacity-0" : "opacity-100"}`}
        style={{ background: studioGradient(style) }}
      >
        <Card style={style} className={`h-[66%] max-h-[440px] w-auto ${status === "loading" ? "animate-pulse opacity-40" : "opacity-95"}`} />
        {status === "loading" && (
          <span className="chip-img absolute bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap" role="status" data-testid="stage-loading">
            <span aria-hidden className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-tx2 border-t-transparent" />
            Loading 3D machine…
          </span>
        )}
      </div>

      {/* the embed appends exactly one <canvas> here */}
      <div
        ref={hostRef}
        data-testid="machine-canvas-host"
        data-status={status}
        data-embed-phase={embedPhase}
        className={`absolute inset-0 transition-opacity duration-500 ${live ? "opacity-100" : "opacity-0"}`}
      />

      {interactive && live && muted === undefined && (
        <button
          type="button"
          onClick={() => writeSoundOff(!soundOff)}
          aria-label={soundOff ? "Turn sound on" : "Mute sound"}
          aria-pressed={!soundOff}
          className="absolute top-4 right-4 z-10 grid h-11 w-11 place-items-center rounded-full bg-[rgba(12,9,20,.78)] text-tx2 transition-colors hover:text-tx md:top-7 md:right-6"
        >
          <SoundIcon off={soundOff} />
        </button>
      )}

      {clawControls && (
        <>
          {timer != null && status === "ready" && (
            <span
              className={`chip-img pointer-events-none absolute top-4 z-10 min-w-[64px] justify-center font-extrabold tabular-nums md:top-7 ${muted === undefined ? "right-[68px] md:right-[78px]" : "right-4 md:right-6"} ${timer <= 5 ? "!text-error" : "!text-tx"}`}
              data-testid="claw-timer"
              aria-live="off"
            >
              {timer}s
            </span>
          )}
          {status === "ready" && <Joystick onSteer={steer} />}
          <button
            type="button"
            onClick={dropNow}
            data-testid="claw-drop"
            className="absolute right-3 bottom-3 z-10 grid h-[68px] w-[68px] place-items-center rounded-full bg-tx text-[15px] sm:right-4 sm:bottom-4 sm:h-[84px] sm:w-[84px] sm:text-[17px] font-extrabold tracking-[0.04em] text-on-light shadow-float transition-transform active:scale-95 md:right-6 md:bottom-6"
          >
            DROP
          </button>
        </>
      )}

      {gachaHint && !hint && (
        <span className="chip-img pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap md:bottom-6" data-testid="crank-hint">
          <span aria-hidden className="relative inline-flex h-3 w-3">
            <span className="absolute inset-0 animate-ping-hot rounded-full bg-cyan/60" />
            <span className="relative h-3 w-3 rounded-full border-2 border-cyan" />
          </span>
          <span>
            <b>Turn the crank</b>
            <span className="max-sm:hidden"> · drag the handle or press Space</span>
          </span>
        </span>
      )}
      {hint && (
        <span className="chip-img pointer-events-none absolute bottom-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap md:bottom-6" role="status">
          <b>{hint}</b>
        </span>
      )}
      {multi && (
        <button
          type="button"
          onClick={() => embedRef.current?.skip?.()}
          className="chip-img absolute right-4 bottom-4 z-10 font-bold !text-tx hover:bg-[rgba(29,23,41,.9)] md:right-6 md:bottom-6"
          data-testid="stage-skip"
        >
          Skip
        </button>
      )}

      {showReveals && reveals.length > 0 && (
        <div className="pointer-events-none absolute inset-x-2 top-2 z-10 flex flex-wrap justify-center gap-1.5">
          {reveals.map((r) => (
            <RevealCard key={r.key} reveal={r} compact={reveals.length > 3} dense={reveals.length > 6} />
          ))}
        </div>
      )}
    </div>
  );
}

function studioGradient(style: MachineStyle): string {
  const s = toEmbedStyle(style);
  return (
    `radial-gradient(48% 42% at 50% 58%, color-mix(in srgb, ${s.body} 26%, transparent), transparent 72%),` +
    `radial-gradient(40% 50% at 15% 30%, color-mix(in srgb, ${s.led} 12%, transparent), transparent 70%),` +
    "radial-gradient(90% 60% at 50% 110%, rgba(142,107,255,.16), transparent 70%), #0b0912"
  );
}

/** Touch / mouse joystick: drag the knob; x right, z towards the viewer (+1 = down on screen). */
function Joystick({ onSteer }: { onSteer: (x: number, z: number) => void }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const base = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = base.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const R = r.width / 3;
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > R) {
      dx = (dx / len) * R;
      dy = (dy / len) * R;
    }
    setKnob({ x: dx, y: dy });
    const dead = (v: number) => (Math.abs(v) < 0.18 ? 0 : v);
    onSteer(dead(dx / R), dead(dy / R));
  };
  const stop = () => {
    setKnob({ x: 0, y: 0 });
    onSteer(0, 0);
  };
  useEffect(() => () => onSteer(0, 0), [onSteer]);
  return (
    <div
      ref={base}
      role="group"
      aria-label="Steer the claw (or use the arrow keys / WASD)"
      data-testid="claw-joystick"
      className="absolute bottom-3 left-3 z-10 grid h-[100px] w-[100px] place-items-center sm:bottom-4 sm:left-4 sm:h-[120px] sm:w-[120px] rounded-full bg-[rgba(12,9,20,.62)] shadow-float backdrop-blur-sm md:bottom-6 md:left-6"
      style={{ touchAction: "none" }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) move(e);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* direction ticks */}
      {[0, 90, 180, 270].map((a) => (
        <i key={a} aria-hidden className="absolute h-full w-full" style={{ transform: `rotate(${a}deg)` }}>
          <b className="absolute top-2 left-1/2 h-0 w-0 -translate-x-1/2 border-x-[5px] border-b-[6px] border-x-transparent border-b-tx3/70" />
        </i>
      ))}
      <span
        aria-hidden
        className="h-11 w-11 rounded-full bg-tx sm:h-[52px] sm:w-[52px] shadow-[0_6px_16px_rgba(0,0,0,.45),inset_0_-4px_0_rgba(0,0,0,.12)]"
        style={{ transform: `translate(${knob.x}px, ${knob.y}px)`, transition: knob.x || knob.y ? "none" : "transform 160ms ease-out" }}
      />
    </div>
  );
}

function SoundIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" />
      {off ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M16 8.8a4.5 4.5 0 010 6.4M18.6 6.2a8.2 8.2 0 010 11.6" />}
    </svg>
  );
}

function RevealCard({ reveal, compact, dense }: { reveal: Reveal; compact: boolean; dense: boolean }) {
  const p = reveal.prize;
  const color = p ? RARITY_COLORS[p.rarity] ?? RARITY_COLORS[0] : "#6b7280";
  const label = p ? p.label : reveal.missingIndex != null ? `Prize #${reveal.missingIndex}` : "Empty";
  return (
    <div
      title={label}
      className={`flex items-center rounded-full bg-[rgba(29,23,41,.94)] text-tx shadow-float ${compact ? "gap-1 px-1.5 py-0.5" : "gap-2 py-1 pr-3 pl-1"}`}
      style={{ animation: "lootcade-pop 260ms cubic-bezier(.2,1.6,.4,1)" }}
    >
      <style>{`@keyframes lootcade-pop{from{transform:scale(.4);opacity:0}to{transform:scale(1);opacity:1}}`}</style>
      {p?.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.image} alt="" className={`${compact ? "h-6 w-6" : "h-9 w-9"} rounded-full object-cover`} />
      ) : (
        <span
          className={`${compact ? "h-5 w-5" : "h-7 w-7"} inline-block rounded-full`}
          style={{ background: p ? `radial-gradient(circle at 35% 30%, #fff, ${color})` : "#3a3050" }}
        />
      )}
      {!compact && (
        <div className="leading-tight">
          <div className="max-w-[9rem] truncate text-sm font-bold">{label}</div>
          <div className="text-[10px] font-semibold tracking-wider uppercase" style={{ color: p ? color : "#a89ec4" }}>
            {p ? RARITY_NAMES[p.rarity] : "No luck"}
          </div>
        </div>
      )}
      {compact && <span className={`${dense ? "hidden sm:inline" : ""} max-w-[4.5rem] truncate text-[11px] font-bold`}>{label}</span>}
    </div>
  );
}
