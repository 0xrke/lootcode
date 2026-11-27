"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Keypair } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { KIND, LOSE, MAX_CREDITS, MAX_PULLS_PER_REQUEST, type MachineAccount, type SessionAccount } from "@lootcade/sdk";
import type { MachinePhase, MachineStageHandle } from "@/components/machines";
import { loadSessionBurner, saveSessionBurner } from "@/lib/burners";
import { creditsLeft } from "@/lib/session";
import { useLootcade } from "./useLootcade";
import { useErrorToast, useTx } from "./useTx";

interface PullOutcome {
  codes: number[];
  after: SessionAccount;
  sig: string;
  ms: number;
  remainingBefore: number | null;
}

export interface PullRecord {
  codes: number[];
  /** ER `pull` tx. */
  erSig: string;
  at: number;
  /** Session the pull consumed credits from. */
  session: string;
  /** L1 buy tx of that session, when it was bought in this tab. */
  l1Sig: string | null;
  /** Credits the session was bought with (for "You paid …"), when known. */
  credits: number;
  /** Capsules left in the machine right before the pull (live state), when known. */
  remainingBefore: number | null;
  /** Request → VRF callback landed, in ms. */
  ms: number;
  /** Credits of the session still unused after this pull (0 = the session is spent: time for the summary). */
  left: number;
  /** Every result of the session so far, in order (`codes` are the last ones). Drives the end-of-session summary. */
  sessionCodes: number[];
  /** Set on a summary record built from `sessionCodes` (several turns, each rolled in its own request). */
  summary?: boolean;
}

/**
 * What the play flow is doing right now (drives the progress line under the CTA):
 * confirm = wallet popup + L1 buy · delegating = session → Ephemeral Rollup · rolling = ER pull, waiting for the
 * VRF callback · revealing = outcome animation · steering = claw round in progress.
 */
export type PlayStep = "confirm" | "delegating" | "rolling" | "revealing" | "steering" | null;

export interface UsePlayOptions {
  /** Live capsules left (sum of `remaining`), read right before each pull for the proof receipt. */
  remainingNow?: () => number | null;
  /** Fired once a result has been animated and recorded (open the reveal there). */
  onResult?: (r: PullRecord) => void;
}

/**
 * Play state machine for one machine page. Paying only buys credits; the player launches every round. The 3D
 * machine drives the timing:
 * - GACHA: `buy(n)` buys n credits (1 popup) and leaves the machine `ready`. Each turn of the crank (drag, Space /
 *   Enter on the stage, or `turn()` from the "Turn the crank" button) is one capsule: the stage's `onTurnStart` →
 *   `onTurnStart()` fires the ER pull, the VRF result is handed to `stage.resolve()`, and once the capsule is
 *   presented the result is recorded. Credits left over (page closed mid-way) are picked up again on return.
 * - GACHA "Turn all": `turnAll()` pulls the credits left (≤ 10) in one ER request → `stage.playMany(results)` → record.
 * - CLAW: `playRound(n)` buys n credits when none are left and starts a steering round (phase `ready`); the
 *   stage's `onDrop` → `onDrop()` fires the pull, `stage.resolve()` lands the outcome (LOSE → null), and the
 *   result is recorded when the claw has delivered (or come home empty).
 * Results are recorded in `history` only after the machine presented them, so nothing on the page spoils it.
 */
export function usePlay(
  machine: MachineAccount | undefined,
  sessions: SessionAccount[] | undefined,
  stageRef: RefObject<MachineStageHandle | null>,
  onSettled?: () => void,
  opts: UsePlayOptions = {},
) {
  const client = useLootcade();
  const tx = useTx();
  const reportError = useErrorToast();
  const { publicKey } = useWallet();
  const [session, setSession] = useState<SessionAccount | null>(null);
  const [burner, setBurner] = useState<Keypair | null>(null);
  const [phase, setPhase] = useState<MachinePhase>("idle");
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState<PlayStep>(null);
  const [history, setHistory] = useState<PullRecord[]>([]);
  /** Pulls of the round in flight (1 = a single turn / drop, n = "Turn all"), 0 when nothing runs. */
  const [inFlight, setInFlight] = useState(0);
  const [lastL1Sig, setLastL1Sig] = useState<string | null>(null);
  const buySigs = useRef(new Map<string, string>());
  /** A single gacha turn / claw drop whose pull is in flight (guards double triggers). */
  const roundInFlight = useRef(false);
  /** Bumped whenever a stage-driven round starts (tells `turnCrank` whether its turn fired `onTurnStart`). */
  const roundSeq = useRef(0);
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });
  const isClaw = machine?.kind === KIND.CLAW;

  // Pick up a resumable session (delegated, credits left, burner on this device) when none is active.
  const resumable = findResumable(sessions);

  const active = session ?? resumable?.s ?? null;
  const activeBurner = burner ?? resumable?.b ?? null;
  const left = active ? creditsLeft(active) : 0;

  /**
   * Session + burner the next stage-triggered pull uses. Updated on every render and right after a buy, because
   * the stage events (turnStart / drop) can arrive before React re-renders with the new session.
   */
  const live = useRef<{ s: SessionAccount | null; b: Keypair | null }>({ s: null, b: null });
  useEffect(() => {
    if (!roundInFlight.current) live.current = { s: active, b: activeBurner };
  });

  // Reset when the wallet changes.
  const walletKey = publicKey?.toBase58() ?? "";
  useEffect(() => {
    return () => {
      setSession(null);
      setBurner(null);
      setHistory([]);
    };
  }, [walletKey]);

  const idlePhase = useCallback((s: SessionAccount | null): MachinePhase => (!isClaw && s && creditsLeft(s) > 0 ? "ready" : "idle"), [isClaw]);

  /** Buy `credits` (1 popup) and wait until the session is served by the ER. `chain` keeps busy/phase for a follow-up pull. */
  const buyInner = useCallback(
    async (credits: number, chain: boolean): Promise<{ s: SessionAccount; b: Keypair } | null> => {
      if (!machine) return null;
      const n = Math.max(1, Math.min(MAX_CREDITS, credits));
      setBusy("buy");
      setPhase("busy");
      setStep("confirm");
      let ok = false;
      try {
        const built = await client.buildBuyTx(machine.address, n, { machineAccount: machine });
        saveSessionBurner(built.session, built.burner);
        const sig = await tx(`Buy ${n} credit${n > 1 ? "s" : ""}`, () => client.sendL1(built.tx));
        setLastL1Sig(sig);
        buySigs.current.set(built.session.toBase58(), sig);
        setStep("delegating");
        await tx("Delegating session to the Ephemeral Rollup", () => client.waitForDelegation(built.session, 60_000), { silentSuccess: true });
        const s = await client.fetchSession(built.session);
        if (!s) throw new Error("Session not found after buy");
        setSession(s);
        setBurner(built.burner);
        live.current = { s, b: built.burner };
        ok = true;
        return { s, b: built.burner };
      } finally {
        if (!ok || !chain) {
          setBusy(null);
          setStep(null);
          setPhase((p) => (ok ? p : "idle"));
        }
      }
    },
    [client, machine, tx],
  );

  /** GACHA: buy `credits` only (1 popup). The machine is then `ready`: the player turns the crank for each credit. */
  const buy = useCallback(
    async (credits: number) => {
      const r = await buyInner(credits, false);
      setPhase(idlePhase(r?.s ?? null));
      return r;
    },
    [buyInner, idlePhase],
  );

  /**
   * Sends the ER pull and resolves with the new result codes once the VRF callback lands. The result is not
   * added to `history` here: callers record it after the outcome animation, so the panel never spoils it.
   */
  const requestPull = useCallback(
    async (s: SessionAccount, b: Keypair, count: number): Promise<PullOutcome> => {
      const prevRequestId = s.requestId;
      const prevUsed = s.used;
      const remainingBefore = optsRef.current.remainingNow?.() ?? null;
      const t0 = Date.now();
      const sig = await tx(count > 1 ? `Pull ×${count}` : "Pull", () => client.pull(s.address, b, count), { layer: "er", silentSuccess: true });
      const after = await client.waitForResolve(s.address, prevRequestId, 45_000);
      const ms = Date.now() - t0;
      setSession(after);
      live.current = { s: after, b };
      const codes = after.results.slice(prevUsed, after.used);
      return { codes, after, sig, ms, remainingBefore };
    },
    [client, tx],
  );

  const record = useCallback((o: PullOutcome) => {
    const key = o.after.address.toBase58();
    const r: PullRecord = {
      codes: o.codes,
      erSig: o.sig,
      at: Date.now(),
      session: key,
      l1Sig: buySigs.current.get(key) ?? null,
      credits: o.after.credits,
      remainingBefore: o.remainingBefore,
      ms: o.ms,
      left: creditsLeft(o.after),
      sessionCodes: o.after.results.slice(0, o.after.used),
    };
    setHistory((h) => [r, ...h].slice(0, 20));
    optsRef.current.onResult?.(r);
  }, []);

  /**
   * One stage-driven round (gacha turn / claw drop): pull 1 credit, land the VRF outcome in the machine, record
   * it once the machine has presented it. On failure the machine calms down (`abort`) and the error is toasted.
   */
  const runRound = useCallback(async () => {
    if (roundInFlight.current) return;
    const { s, b } = live.current;
    if (!s || !b || creditsLeft(s) <= 0) {
      stageRef.current?.abort();
      setPhase(idlePhase(s));
      return;
    }
    roundInFlight.current = true;
    roundSeq.current++;
    let next: SessionAccount | null = s;
    setBusy(isClaw ? "round" : "pull");
    setPhase("playing");
    setStep("rolling");
    setInFlight(1);
    try {
      const outcome = await requestPull(s, b, 1);
      next = outcome.after;
      setStep("revealing");
      const code = outcome.codes[0];
      const stage = stageRef.current;
      if (stage) await stage.resolve({ prizeIndex: code === undefined || code === LOSE ? null : code });
      record(outcome);
    } catch (e) {
      stageRef.current?.abort();
      reportError(isClaw ? "Round failed" : "Pull failed", e);
    } finally {
      roundInFlight.current = false;
      live.current = { s: next, b };
      setBusy(null);
      setStep(null);
      setInFlight(0);
      setPhase(idlePhase(next));
    }
  }, [isClaw, requestPull, record, reportError, stageRef, idlePhase]);

  /** GACHA stage event: the player started turning the crank (or `stage.turn()` did). */
  const onTurnStart = useCallback(() => {
    if (!isClaw) void runRound();
  }, [isClaw, runRound]);

  /** CLAW stage event: the player dropped (DROP / Space / timer). */
  const onDrop = useCallback(() => {
    if (isClaw) void runRound();
  }, [isClaw, runRound]);

  /** GACHA: turn the crank for the player (the stage fires `onTurnStart` → pull). */
  const turnCrank = useCallback(async () => {
    setPhase("ready");
    const stage = stageRef.current;
    const seq = roundSeq.current;
    const turned = stage ? await stage.turn().catch(() => false) : false;
    // no 3D crank available (or it refused before the turn started): pull without the turn animation. A turn that
    // started and was aborted (failed pull) is not retried.
    if (!turned && roundSeq.current === seq && !roundInFlight.current) await runRound();
  }, [stageRef, runRound]);

  /** GACHA multi-pull: pull `count` (≤ 10) credits of a session in one ER request and play them back to back. */
  const pullMany = useCallback(
    async (s: SessionAccount, b: Keypair, count: number) => {
      const n = Math.max(1, Math.min(count, MAX_PULLS_PER_REQUEST, creditsLeft(s)));
      roundInFlight.current = true;
      setBusy("pull");
      setPhase("busy");
      setStep("rolling");
      setInFlight(n);
      let next: SessionAccount | null = s;
      try {
        const outcome = await requestPull(s, b, n);
        next = outcome.after;
        setPhase("playing");
        setStep("revealing");
        try {
          await stageRef.current?.playMany(outcome.codes.map((c) => ({ prizeIndex: c === LOSE ? null : c })));
        } catch {
          /* animation errors never block the flow */
        }
        record(outcome);
      } finally {
        roundInFlight.current = false;
        live.current = { s: next, b };
        setBusy(null);
        setStep(null);
        setInFlight(0);
        setPhase(idlePhase(next));
      }
    },
    [requestPull, record, idlePhase, stageRef],
  );

  /** GACHA "Turn the crank": one prepaid turn (no popup) = one capsule. No-op without credits or while a round runs. */
  const turn = useCallback(async () => {
    if (!active || !activeBurner || creditsLeft(active) <= 0 || roundInFlight.current || busy) return;
    live.current = { s: active, b: activeBurner };
    await turnCrank();
  }, [active, activeBurner, busy, turnCrank]);

  /** GACHA "Turn all": the credits left (≤ 10 per request) in one ER request, played back to back. */
  const turnAll = useCallback(async () => {
    if (!active || !activeBurner || creditsLeft(active) <= 0 || roundInFlight.current || busy) return;
    await pullMany(active, activeBurner, creditsLeft(active));
  }, [active, activeBurner, busy, pullMany]);

  /** CLAW: start a round. Buys `buyCount` credits when none are left, then lets the player steer; DROP fires the pull. */
  const playRound = useCallback(
    async (buyCount = 1) => {
      let s = active;
      let b = activeBurner;
      if (!s || !b || creditsLeft(s) <= 0) {
        const r = await buyInner(buyCount, true);
        if (!r) return;
        s = r.s;
        b = r.b;
      }
      live.current = { s, b };
      setBusy(null);
      setStep("steering");
      setPhase("ready");
    },
    [active, activeBurner, buyInner],
  );

  /** CLAW "Insert coin": one round, buying a single credit when needed. */
  const insertCoin = useCallback(() => playRound(1), [playRound]);

  const clear = useCallback(() => {
    setSession(null);
    setBurner(null);
    setPhase("idle");
    stageRef.current?.reset();
    onSettled?.();
  }, [stageRef, onSettled]);

  // A resumed prepaid session (no action yet in this tab) makes the gacha crank usable right away.
  const shownPhase: MachinePhase = phase === "idle" && !isClaw && !busy && left > 0 && !!activeBurner ? "ready" : phase;

  return {
    session: active,
    burnerReady: !!activeBurner,
    creditsLeft: left,
    phase: shownPhase,
    busy,
    step,
    history,
    lastL1Sig,
    inFlight,
    buy,
    turn,
    turnAll,
    playRound,
    insertCoin,
    onTurnStart,
    onDrop,
    clear,
  };
}

function findResumable(sessions: SessionAccount[] | undefined): { s: SessionAccount; b: Keypair } | null {
  if (!sessions) return null;
  for (const s of sessions) {
    if (!s.delegated || creditsLeft(s) <= 0) continue;
    const b = loadSessionBurner(s.address, s.pullAuthority);
    if (b) return { s, b };
  }
  return null;
}
