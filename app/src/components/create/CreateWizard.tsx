"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { PublicKey, Transaction } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { KIND, KIND_NAMES, ODDS } from "@lootcade/sdk";
import type { PrizeVisual } from "@/components/machines";
import { LogoSymbol } from "@/components/brand/Logo";
import { Icon } from "@/components/ui/icons";
import { Button, ErrorNote } from "@/components/ui/primitives";
import { useLootcade } from "@/hooks/useLootcade";
import { useMintInfos } from "@/hooks/useMintInfos";
import { useWalletAssets } from "@/hooks/useWalletAssets";
import { useToasts } from "@/components/ui/Toasts";
import { checkDraft, INITIAL_DRAFT, paymentMintOf, withLook, type Draft } from "@/lib/createDraft";
import { lookColors } from "@/lib/style/derive";
import { errorMessage, formatUnits, parseUnits } from "@/lib/format";
import { CreateProgress, type ProgressStep } from "./CreateProgress";
import { OddsPlan, type WizardPrize } from "./OddsPlan";
import { DraftSummary, StudioPreview } from "./PreviewPanel";
import { StepBasics } from "./StepBasics";
import { lookSummary, StepLook } from "./StepLook";
import { StepOdds } from "./StepOdds";
import { StepPrizes } from "./StepPrizes";
import { StepReview } from "./StepReview";
import { StepType } from "./StepType";
import { FormPanel } from "./controls";
import { WizardRail, type RailStep } from "./WizardRail";

/* Step order and names are part of the e2e contract (scripts/ui-e2e.mjs clicks "3. Basics", "4. Odds", "5. Prizes", "6. Review"). */
const STEPS = ["Type", "Look", "Basics", "Odds", "Prizes", "Review"] as const;
const TITLES = ["Pick a machine", "Style it", "Name & price", "Set the odds", "Stock the box", "Review & go live"] as const;
const STEP_ERRORS: Record<number, ("basics" | "odds" | "prizes")[]> = { 2: ["basics"], 3: ["odds"], 4: ["prizes", "odds"] };

/** The unsent draft survives reloads in this tab (sessionStorage); cleared once the machine is live. */
const DRAFT_KEY = "lootcade:create-draft:v1";

function loadDraft(): Draft | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft>;
    if (!d || typeof d !== "object" || !d.style || !Array.isArray(d.prizes)) return null;
    // look v4: a draft saved before the colour picker maps its hand-made style to colours; the style is re-derived
    const kind = typeof d.kind === "number" ? d.kind : INITIAL_DRAFT.kind;
    const colors = Array.isArray(d.colors) && d.colors.length ? d.colors : lookColors(kind === 1 ? 1 : 0, d.style);
    return withLook({ ...INITIAL_DRAFT, ...d, kind, colors } as Draft);
  } catch {
    return null;
  }
}

/**
 * Sticky offset for a column that may be taller than the viewport: 24 px when it fits, otherwise negative so its
 * bottom edge sticks 24 px above the viewport bottom (nothing in it is ever out of reach).
 */
function useStickyTop(ref: RefObject<HTMLElement | null>): number {
  const [top, setTop] = useState(24);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setTop(Math.min(24, window.innerHeight - el.offsetHeight - 24));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [ref]);
  return top;
}

export function CreateWizard() {
  const router = useRouter();
  const { connected } = useWallet();
  const { setVisible } = useWalletModal();
  const client = useLootcade();
  const toasts = useToasts();
  const assets = useWalletAssets();
  const [draft, setDraft] = useState<Draft>(() => loadDraft() ?? INITIAL_DRAFT);
  const [step, setStep] = useState(0);
  const [build, setBuild] = useState<{ machine: PublicKey; txs: Transaction[] } | null>(null);
  const [progress, setProgress] = useState<ProgressStep[]>([]);
  const [running, setRunning] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const launched = useRef(false);
  const topRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const asideTop = useStickyTop(asideRef);

  // look v4: a kind or colour change re-derives the on-chain style (withLook)
  const set = useCallback((p: Partial<Draft>) => setDraft((d) => ("kind" in p || "colors" in p ? withLook({ ...d, ...p }) : { ...d, ...p })), []);

  // persist the draft (per tab) so a reload doesn't lose the work
  useEffect(() => {
    if (launched.current) return;
    const pristine = draft === INITIAL_DRAFT;
    const id = window.setTimeout(() => {
      try {
        if (pristine || launched.current) return;
        window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
        setSaved(true);
      } catch {
        /* storage unavailable: the wizard still works, it just won't survive a reload */
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [draft]);

  const clearSaved = useCallback(() => {
    try {
      window.sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const startOver = () => {
    clearSaved();
    setDraft(INITIAL_DRAFT);
    setSaved(false);
    setStep(0);
    setBuildError(null);
  };

  const payMint = paymentMintOf(draft);
  const lookupMints = useMemo(() => {
    const s = draft.prizes.map((p) => p.mint);
    if (payMint) s.push(payMint.toBase58());
    return s;
  }, [draft.prizes, payMint]);
  const infos = useMintInfos(lookupMints);
  const check = useMemo(() => checkDraft(draft, { assets: assets.data ?? [], infos }), [draft, assets.data, infos]);

  const prizeDisplays: WizardPrize[] = draft.prizes.map((p, i) => {
    const a = assets.data?.find((x) => x.mint === p.mint);
    const symbol = a?.info.symbol ?? infos[p.mint]?.symbol ?? p.mint.slice(0, 4);
    const label = p.assetKind === "nft" ? a?.info.name ?? "NFT" : `${p.amount} ${symbol}`;
    return { index: i, label, short: label, image: a?.info.image, isNft: p.assetKind === "nft", rarity: p.rarity, symbol };
  });
  const visuals: PrizeVisual[] = prizeDisplays.map((p) => ({ index: p.index, label: p.label, rarity: p.rarity, image: p.image }));
  const stepErrors = (STEP_ERRORS[step] ?? []).flatMap((k) => check.errors[k] ?? []);

  /** "5.5 SOL" + "+ 20 tUSDC + 2 NFTs": what moves into the vault, summed per mint. */
  const deposit = useMemo(() => {
    const per = new Map<string, { amount: bigint; decimals: number; symbol: string }>();
    let nfts = 0;
    for (const p of draft.prizes) {
      const qty = Number(p.qty);
      if (!Number.isInteger(qty) || qty < 1) continue;
      if (p.assetKind === "nft") {
        nfts += qty;
        continue;
      }
      const a = assets.data?.find((x) => x.mint === p.mint);
      const decimals = p.assetKind === "sol" ? 9 : a?.decimals ?? infos[p.mint]?.decimals;
      if (decimals === undefined) continue;
      const amt = parseUnits(p.amount, decimals);
      if (amt === null || amt <= BigInt(0)) continue;
      const prev = per.get(p.mint);
      per.set(p.mint, { amount: (prev?.amount ?? BigInt(0)) + amt * BigInt(qty), decimals, symbol: a?.info.symbol ?? infos[p.mint]?.symbol ?? p.mint.slice(0, 4) });
    }
    const parts = [...per.values()].map((v) => `${formatUnits(v.amount, v.decimals)} ${v.symbol}`);
    if (nfts) parts.push(`${nfts} NFT${nfts === 1 ? "" : "s"}`);
    if (!parts.length) return null;
    return { main: parts[0], rest: parts.slice(1).map((s) => `+ ${s}`).join(" ") };
  }, [draft.prizes, assets.data, infos]);

  const runFrom = useCallback(
    async (b: { machine: PublicKey; txs: Transaction[] }, start: number) => {
      setRunning(true);
      try {
        for (let i = start; i < b.txs.length; i++) {
          setProgress((ps) => ps.map((p, j) => (j === i ? { ...p, status: "signing", error: undefined } : p)));
          try {
            const sig = await client.sendL1(b.txs[i]);
            setProgress((ps) => ps.map((p, j) => (j === i ? { ...p, status: "done", sig } : p)));
          } catch (e) {
            setProgress((ps) => ps.map((p, j) => (j === i ? { ...p, status: "failed", error: errorMessage(e).slice(0, 240) } : p)));
            return;
          }
        }
        launched.current = true;
        clearSaved();
        toasts.push({ kind: "success", title: "Your machine is live!" });
        router.push(`/m/${b.machine.toBase58()}`);
      } finally {
        setRunning(false);
      }
    },
    [client, router, toasts, clearSaved],
  );

  /** First attempt: sign every tx in ONE wallet popup, send in order; on a failure fall back to per-step retry. */
  const runAll = useCallback(
    async (b: { machine: PublicKey; txs: Transaction[] }) => {
      setRunning(true);
      setProgress((ps) => ps.map((p) => ({ ...p, status: "signing" })));
      let sent = 0;
      try {
        await client.sendL1All(b.txs, (sig, i) => {
          sent = i + 1;
          setProgress((ps) => ps.map((p, j) => (j === i ? { ...p, status: "done", sig } : p)));
        });
        launched.current = true;
        clearSaved();
        toasts.push({ kind: "success", title: "Your machine is live!" });
        router.push(`/m/${b.machine.toBase58()}`);
      } catch (e) {
        setProgress((ps) =>
          ps.map((p, j) => (j < sent ? p : j === sent ? { ...p, status: "failed", error: errorMessage(e).slice(0, 240) } : { ...p, status: "waiting" })),
        );
      } finally {
        setRunning(false);
      }
    },
    [client, router, toasts, clearSaved],
  );

  const create = async () => {
    if (!check.input) return;
    setBuildError(null);
    try {
      const b = await client.buildCreateMachineTxs(check.input, check.prizeInputs);
      setBuild(b);
      setProgress(
        b.txs.map((_, i) => ({
          label: i === 0 ? "Create machine" : i === b.txs.length - 1 ? "Go live (delegate to the Ephemeral Rollup)" : `Add & fund prizes (${i}/${b.txs.length - 2})`,
          status: "waiting",
        })),
      );
      await runAll(b);
    } catch (e) {
      setBuildError(errorMessage(e));
    }
  };

  const retry = () => {
    if (!build) return;
    const i = progress.findIndex((p) => p.status === "failed");
    if (i >= 0) void runFrom(build, i);
  };

  const go = (i: number) => {
    setStep(i);
    // bring the step's first panel into view on phones (the rail scrolls with the page)
    const el = topRef.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: "start" });
  };

  if (!connected) {
    return (
      <div className="wrap pt-10 pb-6 md:pt-16">
        <div className="mx-auto flex max-w-[640px] flex-col items-center rounded-stage bg-s1 px-6 py-12 text-center sm:px-12 sm:py-16">
          <LogoSymbol size={64} />
          <p className="mt-6 text-[15px] font-bold text-pink-text">Create a machine</p>
          <h1 className="d mt-2 text-[clamp(36px,8vw,52px)] leading-none font-extrabold tracking-[-0.026em]">Fill it with loot. Open the doors.</h1>
          <p className="mt-4 max-w-[460px] text-[17px] leading-normal text-tx2">
            Connect the wallet that holds the tokens or NFTs you want to put in the machine. Nothing goes on-chain until the last step.
          </p>
          <Button size="lg" className="mt-8" arrow onClick={() => setVisible(true)}>
            Connect wallet
          </Button>
        </div>
      </div>
    );
  }

  const locked = !!build;
  const fixed = draft.oddsMode === ODDS.FIXED;
  const totalWins = draft.prizes.reduce((a, p) => a + (Number(p.qty) || 0), 0);
  const tiers = new Set(draft.prizes.map((p) => p.rarity)).size;
  const errs = check.errors;
  // Rail sub-lines must not contain "tUSDC"/"NFT": the e2e picks wallet assets with button:has-text(...).first().
  const rail: RailStep[] = [
    { name: STEPS[0], sub: KIND_NAMES[draft.kind] ?? "Gacha", done: step > 0 },
    { name: STEPS[1], sub: lookSummary(draft.colors), done: step > 1 },
    { name: STEPS[2], sub: draft.name.trim() ? `${draft.name.trim()} · ${draft.price || "?"} a ${draft.kind === KIND.CLAW ? "play" : "pull"}` : "Name, price, end date", done: step > 2 && !errs.basics },
    {
      name: STEPS[3],
      sub: fixed ? "Fixed %" : draft.kind === KIND.CLAW ? `Box · grip ${draft.gripPct}%` : "Box odds",
      done: step > 3 && !errs.odds,
    },
    { name: STEPS[4], sub: draft.prizes.length ? `${totalWins} wins · ${tiers} ${tiers === 1 ? "tier" : "tiers"}` : "From your wallet", done: step > 4 && !errs.prizes },
    { name: STEPS[5], sub: "One wallet approval", done: false },
  ];

  const oddsPct = draft.prizes.map((p) => p.oddsPct);
  const setOddsPct = (i: number, v: string) => set({ prizes: draft.prizes.map((p, j) => (j === i ? { ...p, oddsPct: v } : p)) });
  const oddsPanel = (
    <FormPanel
      title={draft.kind === KIND.CLAW ? "Odds per play" : "Odds per pull"}
      meta={fixed ? "you set these" : "right now, full box"}
    >
      {draft.prizes.length ? (
        <OddsPlan machine={check.oddsMachine} prizes={prizeDisplays} oddsPct={oddsPct} onOddsPct={setOddsPct} />
      ) : (
        <p className="mt-4 rounded-[20px] bg-s2 px-5 py-4 text-[15px] text-tx2">
          Add prizes in step 5 to see the exact odds here{fixed ? " and set a chance for each one" : ""}.
        </p>
      )}
    </FormPanel>
  );

  return (
    <div className="wrap pt-4 pb-6 md:pt-6">
      {/* page head */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px] font-semibold text-tx2">
            <span className="min-w-0 truncate">
              New {draft.kind === KIND.CLAW ? "claw" : "gacha"} machine
              {draft.name.trim() && (
                <>
                  {" · "}
                  <b className="text-tx">{draft.name.trim()}</b>
                </>
              )}
            </span>
            {saved && (
              <span className="inline-flex items-center gap-1.5 text-tx3">
                <Icon name="check" className="h-4 w-4" />
                Draft saved
              </span>
            )}
          </p>
          <h1 className="d mt-2 text-[clamp(40px,9vw,60px)] leading-none font-extrabold tracking-[-0.026em]">{TITLES[step]}</h1>
        </div>
        <div className="flex items-center gap-3 text-[15px] text-tx2">
          <span>
            Step {step + 1} of {STEPS.length}
            <span className="hidden sm:inline"> · nothing is on-chain yet</span>
          </span>
          {saved && !locked && (
            <button type="button" onClick={startOver} className="text-sm font-semibold text-tx2 underline decoration-tx2/40 underline-offset-[3px] hover:text-tx">
              Start over
            </button>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-4 md:mt-10 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-8 xl:grid-cols-[240px_minmax(0,1fr)_360px]">
        <div className="lg:col-span-2 xl:col-span-1">
          <WizardRail steps={rail} current={step} onPick={go} locked={locked} />
        </div>

        <div ref={topRef} className="order-2 flex min-w-0 scroll-mt-4 flex-col gap-4 lg:order-none">
          {step === 0 && <StepType draft={draft} set={set} />}
          {step === 1 && <StepLook kind={draft.kind} colors={draft.colors} onChange={(colors) => set({ colors })} />}
          {step === 2 && <StepBasics draft={draft} set={set} symbol={check.paymentSymbol} />}
          {step === 3 && (
            <StepOdds draft={draft} set={set}>
              {oddsPanel}
            </StepOdds>
          )}
          {step === 4 && (
            <>
              <StepPrizes
                draft={draft}
                set={set}
                assets={assets.data}
                loadingAssets={assets.loading}
                onReloadAssets={assets.reload}
                paymentSymbol={check.paymentSymbol}
                paymentMint={payMint?.toBase58() ?? null}
              />
              {draft.prizes.length > 0 && oddsPanel}
            </>
          )}
          {step === 5 && (
            <StepReview draft={draft} check={check} prizes={prizeDisplays} deposit={deposit ? `${deposit.main} ${deposit.rest}`.trim() : ""} onEdit={locked ? undefined : go}>
              {build ? (
                <CreateProgress steps={progress} onRetry={retry} running={running} />
              ) : (
                <div className="mt-5 space-y-3">
                  {!check.ok && (
                    <ErrorNote className="bg-s2">
                      Fix these first:
                      <ul className="mt-1 ml-4 list-disc">
                        {Object.values(check.errors)
                          .flat()
                          .map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                      </ul>
                    </ErrorNote>
                  )}
                  {buildError && <ErrorNote className="bg-s2">{buildError}</ErrorNote>}
                  <div className="flex flex-col gap-4 rounded-card bg-s2 p-[18px] sm:flex-row sm:items-center sm:justify-between sm:pl-[22px]">
                    <p className="text-sm leading-[1.45] text-tx2">
                      <b className="block text-base text-tx">One wallet approval</b>
                      Creates the machine, moves the loot into its vault, then goes live. Loot stays locked until it sells out
                      {draft.endsAt ? ` or ${new Date(draft.endsAt).toLocaleDateString()}` : ""}.
                    </p>
                    <Button size="lg" arrow className="w-full shrink-0 sm:w-auto" disabled={!check.ok} onClick={() => void create()}>
                      Create, fund &amp; go live
                    </Button>
                  </div>
                </div>
              )}
            </StepReview>
          )}

          {stepErrors.length > 0 && step < 5 && (
            <div className="flex items-start gap-3 rounded-[20px] bg-s1 px-5 py-4 text-sm text-tx2">
              <Icon name="info" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-tx3" />
              <ul className="space-y-0.5">
                {stepErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          {!locked && (
            <div className="mt-2 flex items-center justify-between gap-3 py-2">
              {step > 0 ? (
                <Button variant="secondary" onClick={() => go(step - 1)}>
                  <Icon name="chevron-left" className="h-[18px] w-[18px] text-tx2" />
                  <span>
                    <span className="hidden min-[420px]:inline">Back to </span>
                    {STEPS[step - 1].toLowerCase()}
                  </span>
                </Button>
              ) : (
                <span />
              )}
              {step < STEPS.length - 1 && (
                <Button size="lg" arrow className="h-14 px-7 sm:h-[60px] sm:px-[30px]" onClick={() => go(step + 1)}>
                  Next: {STEPS[step + 1].toLowerCase()}
                </Button>
              )}
            </div>
          )}
        </div>

        <aside ref={asideRef} aria-label="Live preview" className="order-1 flex min-w-0 flex-col gap-4 lg:sticky lg:order-none" style={{ top: asideTop }}>
          <StudioPreview kind={draft.kind} style={draft.style} colors={draft.colors} prizes={visuals} name={draft.name} className="h-[340px] sm:h-[420px] lg:h-[440px] xl:h-[480px]" />
          <div className="hidden lg:block">
            <DraftSummary
              machine={check.oddsMachine}
              decimals={check.paymentDecimals}
              symbol={check.paymentSymbol}
              deposit={deposit}
              style={draft.style}
              hasPrizes={draft.prizes.length > 0}
            />
          </div>
        </aside>

        <div className="order-3 lg:hidden">
          <DraftSummary
            machine={check.oddsMachine}
            decimals={check.paymentDecimals}
            symbol={check.paymentSymbol}
            deposit={deposit}
            style={draft.style}
            hasPrizes={draft.prizes.length > 0}
          />
        </div>
      </div>
    </div>
  );
}
