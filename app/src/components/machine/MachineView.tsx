"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { KIND, ODDS, machineEV, type SessionAccount } from "@lootcade/sdk";
import { MachineStage, type MachineKind, type MachineStageHandle, type PrizeVisual } from "@/components/machines";
import { RevealModal } from "@/components/reveal/RevealModal";
import { Empty, ErrorNote, Heading, LiveDot, ProgressBar, Skeleton } from "@/components/ui/primitives";
import { machineColor, machineVars } from "@/components/ui/machineColor";
import { useMachine } from "@/hooks/useMachines";
import { useMySessions } from "@/hooks/useSessions";
import { useMintInfos } from "@/hooks/useMintInfos";
import { usePlay, type PullRecord } from "@/hooks/usePlay";
import { useErrorToast } from "@/hooks/useTx";
import { useCollect } from "@/hooks/useCollect";
import { errorMessage, shortAddr } from "@/lib/format";
import { machineStatus } from "@/lib/machineStatus";
import { describePrizes, formatPrice, machineMints } from "@/lib/prizes";
import { unclaimedWins } from "@/lib/session";
import { LastPullCard } from "./LastPullCard";
import { ClosedNotice, EndsAt } from "./MachineNotice";
import { isBox, stockNoun, stockOf } from "./machineMath";
import { BoxMap, EvMaths, TierList } from "./OddsTable";
import { PhonePullBar } from "./PhonePullBar";
import { PlayPanel, ctaLabel } from "./PlayPanel";
import { PrizeGrid } from "./PrizeGrid";
import { RecentPulls } from "./RecentPulls";
import { SessionList } from "./SessionList";
import { ProofReceipt } from "./TrustStrip";

const STAGE_BG =
  "radial-gradient(55% 65% at 18% 72%, rgba(255,61,154,.20), rgba(255,61,154,0) 70%)," +
  "radial-gradient(45% 60% at 86% 38%, rgba(43,228,255,.13), rgba(43,228,255,0) 70%)," +
  "radial-gradient(90% 55% at 50% 105%, rgba(142,107,255,.22), rgba(142,107,255,0) 70%)," +
  "#0A0712";

/** How long the "Turn 2 of 5" quick reveal stays on the stage (it stays below the stage on phones). */
const STAGE_POP_MS = 6000;

export function MachineView({ address }: { address: string }) {
  const { connected, publicKey } = useWallet();
  const mq = useMachine(address);
  const sq = useMySessions(address);
  const machine = mq.data?.machine;
  const state = mq.data?.state ?? null;
  const mints = useMemo(() => (machine ? machineMints([machine]) : []), [machine]);
  const infos = useMintInfos(mints);
  const prizes = useMemo(() => (machine ? describePrizes(machine, infos) : []), [machine, infos]);
  const values = useMemo(() => (machine ? machine.prizes.map((p) => BigInt(p.value.toString())) : []), [machine]);
  const visuals: PrizeVisual[] = useMemo(() => prizes.map((p) => ({ index: p.index, label: p.label, rarity: p.rarity, image: p.image })), [prizes]);
  const stageRef = useRef<MachineStageHandle>(null);
  const { reload: reloadSessions } = sq;
  const { reload: reloadMachine } = mq;

  // Live capsules left, read by usePlay right before each pull (for the proof receipt).
  const liveLeft = useRef<number | null>(null);
  useEffect(() => {
    liveLeft.current = machine ? stockOf(machine, state).left : null;
  }, [machine, state]);
  const [reveal, setReveal] = useState<PullRecord | null>(null);
  const [stageStatus, setStageStatus] = useState<"loading" | "ready" | "fallback">("loading");
  // Every capsule / round gets a quick reveal (the "Your last pull" card pops on the stage) and the player launches
  // the next one; the modal opens once the session is spent, as a summary of all its results (or right away when
  // the box ran out before the roll).
  const onResult = useCallback((r: PullRecord) => {
    if (r.left > 0 && r.codes.length > 0) return;
    setReveal(r.sessionCodes.length > r.codes.length ? { ...r, codes: r.sessionCodes, summary: true } : r);
  }, []);
  const play = usePlay(machine, sq.data, stageRef, reloadSessions, {
    remainingNow: () => liveLeft.current,
    onResult,
  });

  // While a pull is in flight or its outcome is animating (or a claw round waits for DROP), keep showing the
  // previous live state / session, so odds, feed and the Collect summary never reveal the result before the machine.
  const spoilerWindow = play.phase === "busy" || play.phase === "playing" || (machine?.kind === KIND.CLAW && play.phase === "ready");
  const [shownState, setShownState] = useState(state);
  if (!spoilerWindow && shownState !== state) setShownState(state);
  const [shownSession, setShownSession] = useState(play.session);
  if (!spoilerWindow && shownSession !== play.session) setShownSession(play.session);

  const [qty, setQty] = useState(1);
  const { collect, busy: collectBusy } = useCollect();
  const reportError = useErrorToast();

  const doCollect = useCallback(
    async (s: SessionAccount) => {
      try {
        await collect(s);
        if (play.session && s.address.equals(play.session.address)) play.clear();
      } catch (e) {
        reportError("Collect failed", e);
      } finally {
        reloadSessions();
        reloadMachine();
      }
    },
    [collect, play, reloadSessions, reloadMachine, reportError],
  );
  const closeReveal = useCallback(() => setReveal(null), []);
  // The quick reveal card over the stage (desktop) pops in for each capsule / round, then gets out of the machine's way.
  const lastSig = play.history[0]?.erSig ?? null;
  const [stagePopGone, setStagePopGone] = useState<string | null>(null);
  useEffect(() => {
    if (!lastSig) return;
    const t = window.setTimeout(() => setStagePopGone(lastSig), STAGE_POP_MS);
    return () => window.clearTimeout(t);
  }, [lastSig]);

  if (mq.invalidAddress)
    return (
      <div className="wrap py-10">
        <ErrorNote>Invalid machine address.</ErrorNote>
      </div>
    );
  if (mq.error && !machine)
    return (
      <div className="wrap py-10">
        {/discriminator|not found|could not find/i.test(errorMessage(mq.error)) ? (
          <Empty title="Machine not found">This address is not a lootcade machine.</Empty>
        ) : (
          <ErrorNote>Could not load the machine: {errorMessage(mq.error)}</ErrorNote>
        )}
      </div>
    );
  if (mq.loading && !machine) return <MachineSkeleton />;
  if (!machine)
    return (
      <div className="wrap py-10">
        <Empty title="Machine not found">This address is not a lootcade machine.</Empty>
      </div>
    );

  // as shown: a pull that sells the machine out must not flip it to "Sold out" before its capsules are on screen
  const st = machineStatus(machine, shownState);
  const price = formatPrice(machine, infos);
  const kind = (machine.kind === 1 ? 1 : 0) as MachineKind;
  const claw = machine.kind === KIND.CLAW;
  const box = isBox(machine);
  const fixed = machine.oddsMode === ODDS.FIXED;
  const stock = stockOf(machine, shownState);
  const noun = stockNoun(machine);
  const { ev, rtp } = machineEV(machine, shownState);
  const grip = claw && box ? machine.gripBps / 10_000 : null;
  const totalPulls = shownState ? Number(shownState.totalPulls) : 0;
  const otherSessions = (sq.data ?? []).filter((s) => !play.session || !s.address.equals(play.session.address));
  const ignore = (p: Promise<unknown>) => void p.catch((e) => reportError("Action failed", e));
  // paying only buys credits: CLAW starts steering round 1, GACHA waits for the player to turn the crank
  const onPlay = (n: number) => ignore(claw ? play.playRound(n) : play.buy(n));
  const onTurn = () => ignore(play.turn());
  const onTurnAll = () => ignore(play.turnAll());
  /** The pink button: GACHA with credits turns the crank, otherwise buy (+ claw round). */
  const primaryAction = () => (!claw && play.creditsLeft > 0 ? onTurn() : onPlay(qty));
  // "Turn 2 of 5" follows the session as shown (pre-result while a capsule animates)
  const progressSession = shownSession && play.session && shownSession.address.equals(play.session.address) ? shownSession : play.session;
  const last = play.history[0] ?? null;
  const steering = claw && play.phase === "ready";
  const showPop = !!last && !spoilerWindow && !reveal;
  const unclaimed = shownSession ? unclaimedWins(shownSession).length : 0;
  const color = machineColor(machine.styleDecoded);
  const collecting = !!play.session && collectBusy === play.session.address.toBase58();
  const live = st.label === "Live";
  const sym = price.symbol;
  const popped = stock.total - stock.left;

  const revealPrimary =
    st.playable && connected
      ? {
          label: ctaLabel({ kind: machine.kind, creditsLeft: play.creditsLeft, qty, price: machine.price, decimals: price.decimals, symbol: sym }),
          onClick: () => {
            setReveal(null);
            primaryAction();
          },
          disabled: !!play.busy,
        }
      : null;
  const revealCollect = play.session
    ? {
        label: `Collect${unclaimed || play.creditsLeft ? ` · ${[unclaimed ? `${unclaimed} prize${unclaimed === 1 ? "" : "s"}` : "", play.creditsLeft ? `${play.creditsLeft} credit${play.creditsLeft === 1 ? "" : "s"} back` : ""].filter(Boolean).join(" + ")}` : ""}`,
        onClick: () => {
          setReveal(null);
          if (play.session) void doCollect(play.session);
        },
        disabled: !!play.busy || collecting,
      }
    : null;

  return (
    <div style={machineVars(machine.styleDecoded)}>
      <div className="wrap pt-2 md:pt-4">
        <ClosedNotice machine={machine} state={shownState} isCreator={!!publicKey && publicKey.equals(machine.creator)} />
        <div className="mt-2 grid gap-6 md:gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(380px,1fr)] xl:grid-cols-[minmax(0,784fr)_minmax(0,464fr)]">
          {/* stage */}
          <section aria-label={`${machine.name}, live 3D view`} className="min-w-0">
            <div
              data-testid="machine-stage"
              data-phase={play.phase}
              className="relative h-[min(100vw,460px)] overflow-hidden rounded-card sm:aspect-[4/3] sm:h-auto md:rounded-stage lg:aspect-auto lg:h-[700px] xl:h-[776px]"
              style={{ background: STAGE_BG }}
            >
              <MachineStage
                ref={stageRef}
                kind={kind}
                style={machine.styleDecoded}
                prizes={visuals}
                phase={!claw && !st.playable && play.phase === "ready" ? "idle" : play.phase}
                title={machine.name}
                onDrop={play.onDrop}
                onTurnStart={play.onTurnStart}
                showReveals={false}
                onStatusChange={setStageStatus}
                className="h-full w-full"
              />
              <span className="chip-img pointer-events-none absolute top-4 left-4 md:top-7 md:left-6">
                {live && <LiveDot />}
                <span>
                  {stageStatus === "fallback" ? (
                    <b>2D preview</b>
                  ) : (
                    <>
                      <b>Live 3D</b>
                      <span className="max-sm:hidden"> · {claw ? "steer with arrows or the stick" : "drag to rotate"}</span>
                    </>
                  )}
                </span>
              </span>
              {showPop && !steering && stagePopGone !== last.erSig && (
                <LastPullCard
                  key={last.erSig}
                  record={last}
                  prizes={prizes}
                  values={values}
                  decimals={price.decimals}
                  symbol={sym}
                  claw={claw}
                  className="absolute top-[252px] left-6 hidden md:block"
                />
              )}
            </div>
            {showPop && (
              <LastPullCard key={last.erSig} record={last} prizes={prizes} values={values} decimals={price.decimals} symbol={sym} claw={claw} className="mt-4 w-full md:hidden" />
            )}
          </section>

          {/* title + play card + tiers */}
          <section aria-label={`Play ${machine.name}`} className="flex min-w-0 flex-col lg:pt-2">
            <p className="text-[15px] font-semibold text-tx2">
              {claw ? "Claw" : "Gacha"} by{" "}
              <b className="mono text-tx" title={machine.creator.toBase58()}>
                {shortAddr(machine.creator)}
              </b>{" "}
              · {live ? "live" : st.label.toLowerCase()}
              {fixed && " · fixed odds"}
              {machine.endsAt > 0 && (
                <>
                  {" "}
                  · <EndsAt endsAt={machine.endsAt} />
                </>
              )}{" "}
              · {totalPulls.toLocaleString("en-US")} {claw ? "play" : "pull"}
              {totalPulls === 1 ? "" : "s"}
            </p>
            <Heading level={1} className="mt-1.5 break-words">
              {machine.name}
            </Heading>
            <div className="mt-[18px] flex items-center gap-3.5">
              <ProgressBar value={stock.left} max={stock.total} size={6} color={color} label={`${stock.left} of ${stock.total} ${noun} left`} className="flex-1" />
              <span className="text-[15px] whitespace-nowrap text-tx2">
                <b className="text-tx">{stock.left}</b> / {stock.total} {noun} left
              </span>
            </div>

            <div className="mt-7" id="play-card">
              <PlayPanel
                kind={machine.kind}
                connected={connected}
                playable={st.playable}
                statusLabel={st.label}
                price={machine.price}
                decimals={price.decimals}
                symbol={sym}
                ev={ev}
                rtp={rtp}
                grip={grip}
                session={play.session}
                shownSession={progressSession}
                creditsLeft={play.creditsLeft}
                inFlight={play.inFlight}
                unclaimed={unclaimed}
                busy={play.busy}
                step={play.step}
                phase={play.phase}
                history={play.history}
                prizes={prizes}
                qty={qty}
                onQty={setQty}
                onPlay={onPlay}
                onTurn={onTurn}
                onTurnAll={onTurnAll}
                onCollect={() => play.session && void doCollect(play.session)}
                collecting={collecting}
              />
            </div>

            <div className="mt-7">
              <TierList machine={machine} state={shownState} prizes={prizes} />
            </div>
          </section>
        </div>
      </div>

      {/* odds & value */}
      <section id="odds" aria-label="Odds and value" className="wrap pt-[72px] md:pt-[120px]">
        <Heading level={2}>{box ? (claw ? "Every ball, counted." : "Every capsule, counted.") : "Odds & value."}</Heading>
        <p className="mt-3 max-w-[640px] text-lg text-tx2">
          {box
            ? claw
              ? `${machine.name} is a claw machine with a box of ${stock.total} balls; ${popped} have been won. When the claw holds, the ball is drawn from what's left, so the odds shift with every win.`
              : `${machine.name} is a box gacha: ${stock.total} capsules went in, ${popped} have popped. Your odds are simply what's left, so they shift with every pull.`
            : `${machine.name} uses fixed odds: each prize keeps its chance while it is in stock. ${stock.left} of ${stock.total} prizes are still in the vault.`}
        </p>
        <div className={box ? "mt-12 grid items-start gap-10 xl:grid-cols-[minmax(0,640px)_minmax(0,1fr)] xl:gap-[72px]" : "mt-12 max-w-[720px]"}>
          {box && <BoxMap machine={machine} state={shownState} prizes={prizes} seed={machine.address.toBase58()} />}
          <EvMaths machine={machine} state={shownState} prizes={prizes} decimals={price.decimals} symbol={sym} priceLabel={`${price.amount} ${sym}`} />
        </div>
      </section>

      {/* proof + recent pulls */}
      <section id="proof" aria-label="Fair play and recent pulls" className="wrap scroll-mt-6 pt-[72px] md:pt-[120px]">
        <div className="grid gap-16 xl:grid-cols-2">
          <div className="min-w-0">
            <Heading level={2}>Proof in every pull.</Heading>
            <div className="mt-7">
              <ProofReceipt
                machine={machine}
                record={spoilerWindow ? null : last}
                prizes={prizes}
                player={publicKey}
                remainingNow={stock.left}
                decimals={price.decimals}
                symbol={sym}
              />
            </div>
          </div>
          <div className="min-w-0">
            <Heading level={2}>Just popped.</Heading>
            <div className="mt-7">
              <RecentPulls state={shownState} prizes={prizes} me={publicKey} live={live} loseLabel={claw ? "Missed" : "Empty capsule"} />
            </div>
          </div>
        </div>
      </section>

      {/* prizes */}
      {prizes.length > 0 && (
        <section aria-label="Prizes" className="wrap pt-[72px] md:pt-[120px]">
          <Heading level={2}>What you could {claw ? "grab" : "pop"}.</Heading>
          <p className="mt-3 max-w-[640px] text-lg text-tx2">{prizeSummary(prizes, machine.prizes.map((p, i) => (shownState ? shownState.remaining[i] ?? 0 : p.totalQty)))}</p>
          <div className="mt-12">
            <PrizeGrid machine={machine} state={shownState} prizes={prizes} decimals={price.decimals} symbol={sym} />
          </div>
        </section>
      )}

      {connected && otherSessions.length > 0 && (
        <section aria-label="Your other sessions" className="wrap pt-[72px] md:pt-[120px]">
          <Heading level={2}>Your other sessions here.</Heading>
          <p className="mt-3 max-w-[640px] text-lg text-tx2">Earlier credits on this machine. Collect sends their prizes to your wallet and refunds what you did not use.</p>
          <div className="mt-8 rounded-panel bg-s1 px-5 py-2 sm:px-6">
            <SessionList sessions={otherSessions} prizesByMachine={() => prizes} onCollect={(s) => void doCollect(s)} busy={collectBusy} empty="Nothing to collect." />
          </div>
        </section>
      )}

      {connected && st.playable && (
        <PhonePullBar
          targetId="play-card"
          label={ctaLabel({ kind: machine.kind, creditsLeft: play.creditsLeft, qty, price: machine.price, decimals: price.decimals, symbol: sym })}
          qty={qty}
          onQty={setQty}
          showQty={play.creditsLeft <= 0}
          onPlay={primaryAction}
          secondary={!claw && play.creditsLeft > 1 ? { label: "Turn all", onClick: onTurnAll } : null}
          busy={!!play.busy || collecting}
          step={play.step}
          hidden={!!reveal || steering}
        />
      )}

      <RevealModal
        record={reveal}
        onClose={closeReveal}
        machineName={machine.name}
        claw={claw}
        prizes={prizes}
        values={values}
        decimals={price.decimals}
        symbol={sym}
        price={machine.price}
        primary={revealPrimary}
        collect={revealCollect}
        note={
          play.session ? (
            <>
              <b className="text-tx">{play.creditsLeft}</b> credit{play.creditsLeft === 1 ? "" : "s"} left
              {unclaimed > 0 && (
                <>
                  {" "}
                  · <b className="text-tx">{unclaimed}</b> prize{unclaimed === 1 ? "" : "s"} waiting
                </>
              )}
              <br />
              Collect claims them on-chain and refunds unused credits
            </>
          ) : null
        }
      />
    </div>
  );
}

function prizeSummary(prizes: { isNft: boolean; label: string }[], left: number[]): string {
  const tokenTiers = prizes.filter((p) => !p.isNft).length;
  const nftIdx = prizes.map((p, i) => (p.isNft ? i : -1)).filter((i) => i >= 0);
  const nftLeft = nftIdx.reduce((a, i) => a + (left[i] ?? 0), 0);
  const parts: string[] = [];
  if (tokenTiers) parts.push(`${tokenTiers} token prize${tokenTiers === 1 ? "" : "s"}`);
  if (nftIdx.length) parts.push(`${nftIdx.length} NFT${nftIdx.length === 1 ? "" : "s"}`);
  const head = parts.join(" plus ") || "No prizes";
  return nftIdx.length ? `${head}. ${nftLeft} NFT${nftLeft === 1 ? " is" : "s are"} still in the box.` : `${head}, paid straight to your wallet.`;
}

function MachineSkeleton() {
  return (
    <div className="wrap pt-2 md:pt-4" aria-busy>
      <div className="mt-2 grid gap-6 md:gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(380px,1fr)] xl:grid-cols-[minmax(0,784fr)_minmax(0,464fr)]">
        <Skeleton className="h-[min(100vw,460px)] !rounded-stage sm:aspect-[4/3] sm:h-auto lg:aspect-auto lg:h-[700px] xl:h-[776px]" />
        <div className="space-y-4 lg:pt-2">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-16 w-4/5" />
          <Skeleton className="h-2 w-full" />
          <Skeleton className="mt-7 h-[260px] w-full !rounded-panel" />
          <Skeleton className="h-56 w-full" />
        </div>
      </div>
    </div>
  );
}
