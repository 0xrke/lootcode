"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { STATUS, statePda, type MachineAccount, type SessionAccount } from "@lootcade/sdk";
import { MachineMgmtList } from "./MachineMgmtList";
import { MySessions } from "./MySessions";
import { rowFacts } from "./MyMachineRow";
import { Icon } from "@/components/ui/icons";
import { Button, ErrorNote, LinkButton, Skeleton } from "@/components/ui/primitives";
import { GhostBall, StateBlock } from "@/components/ui/StateArt";
import { useMachines, type MachineWithState } from "@/hooks/useMachines";
import { useAsync } from "@/hooks/useAsync";
import { useMySessions } from "@/hooks/useSessions";
import { useMintInfos } from "@/hooks/useMintInfos";
import { useCollect } from "@/hooks/useCollect";
import { useLootcade } from "@/hooks/useLootcade";
import { useErrorToast, useTx } from "@/hooks/useTx";
import { utilityBurner } from "@/lib/burners";
import { errorMessage, formatUnits } from "@/lib/format";
import type { MintInfo } from "@/lib/mints";
import { describePrizes, formatPrice, machineMints } from "@/lib/prizes";

/** ER txs need an existing fee-payer account: keep the local utility burner topped up with dust. */
const UTILITY_MIN = 0.001 * LAMPORTS_PER_SOL;
const UTILITY_TOPUP = 0.003 * LAMPORTS_PER_SOL;

interface MintTotal {
  symbol: string;
  decimals: number;
  settled: bigint;
  ready: bigint;
  machines: number;
  readyMachines: number;
}

/** Revenue grouped by payment mint (never mix SOL and tUSDC in one number). */
function totalsByMint(items: MachineWithState[], infos: Record<string, MintInfo>): MintTotal[] {
  const map = new Map<string, MintTotal>();
  for (const { machine } of items) {
    if (machine.status === STATUS.DRAFT) continue;
    const p = formatPrice(machine, infos);
    const k = machine.paymentMint.toBase58();
    const t = map.get(k) ?? { symbol: p.symbol, decimals: p.decimals, settled: BigInt(0), ready: BigInt(0), machines: 0, readyMachines: 0 };
    const ready = machine.revenueSettled - machine.revenueWithdrawn;
    t.settled += machine.revenueSettled;
    t.ready += ready;
    t.machines++;
    if (ready > BigInt(0)) t.readyMachines++;
    map.set(k, t);
  }
  return [...map.values()].sort((a, b) => b.machines - a.machines);
}

function Tot({ k, children, sub, className = "" }: { k: string; children: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 rounded-card bg-s1 px-5 py-5 sm:px-7 sm:py-6 ${className}`}>
      <p className="text-sm font-semibold text-tx2">{k}</p>
      <p className="d mt-1.5 truncate text-[clamp(32px,6vw,40px)] leading-[1.05] font-extrabold tracking-[-0.025em] whitespace-nowrap">{children}</p>
      {sub && <p className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-tx2">{sub}</p>}
    </div>
  );
}

const Small = ({ children }: { children: ReactNode }) => <small className="font-sans text-base font-bold tracking-normal text-tx2">{children}</small>;

function PageHead({ cta }: { cta?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6 pt-6">
      <div>
        <h1 className="d text-[clamp(44px,9vw,60px)] leading-none font-extrabold tracking-[-0.026em]">My machines</h1>
        <p className="mt-3.5 max-w-[620px] text-lg text-tx2">Pull your revenue out any time. Loot unlocks when a machine sells out or hits its end date.</p>
      </div>
      {cta}
    </div>
  );
}

export function MeView() {
  const { connection } = useConnection();
  const { publicKey, connected } = useWallet();
  const { setVisible } = useWalletModal();
  const client = useLootcade();
  const tx = useTx();
  const mq = useMachines({ refreshMs: 30_000, creator: publicKey ?? null });
  const sq = useMySessions();
  // Machines referenced by my sessions (for prize names), fetched in one getMultipleAccounts.
  const sessionMachineKeys = useMemo(() => [...new Set((sq.data ?? []).map((s) => s.machine.toBase58()))].sort(), [sq.data]);
  const smq = useAsync(sessionMachineKeys.length ? `session-machines:${sessionMachineKeys.join(",")}` : null, () =>
    client.fetchMachines(sessionMachineKeys.map((k) => new PublicKey(k))),
  );
  const { collect, busy: collectBusy } = useCollect();
  const [busy, setBusy] = useState<string | null>(null);
  const reportError = useErrorToast();
  const [nowSec] = useState(() => Date.now() / 1000);

  const mine = useMemo(() => mq.data ?? [], [mq.data]);
  const allMachines = useMemo(
    () => [...mine.map((x) => x.machine), ...(smq.data ?? []).filter((m): m is MachineAccount => !!m)],
    [mine, smq.data],
  );
  const byAddr = useMemo(() => new Map(allMachines.map((m) => [m.address.toBase58(), m])), [allMachines]);
  const mints = useMemo(() => machineMints(allMachines), [allMachines]);
  const infos = useMintInfos(mints);
  const prizesByMachine = useCallback(
    (m: string) => {
      const mm = byAddr.get(m);
      return mm ? describePrizes(mm, infos) : [];
    },
    [byAddr, infos],
  );
  const machineOf = useCallback((m: string) => byAddr.get(m), [byAddr]);

  const { reload: reloadMachines } = mq;
  const { reload: reloadSessions } = sq;
  const run = useCallback(
    async (key: string, fn: () => Promise<unknown>) => {
      setBusy(key);
      try {
        await fn();
      } catch (e) {
        reportError("Action failed", e);
      } finally {
        setBusy(null);
        reloadMachines();
      }
    },
    [reloadMachines, reportError],
  );

  const withdrawRevenue = (m: MachineAccount) =>
    run(`rev:${m.address.toBase58()}`, async () => {
      const t = await client.buildWithdrawRevenueTx(m.address);
      await tx("Withdraw revenue", () => client.sendL1(t));
    });

  /** "Withdraw all": the same withdraw_revenue tx, once per machine with revenue ready. */
  const withdrawAll = (ms: MachineAccount[]) =>
    run("rev:all", async () => {
      for (let i = 0; i < ms.length; i++) {
        const t = await client.buildWithdrawRevenueTx(ms[i].address);
        await tx(ms.length > 1 ? `Withdraw revenue (${i + 1}/${ms.length})` : "Withdraw revenue", () => client.sendL1(t));
      }
    });

  const endMachine = (m: MachineAccount) =>
    run(`end:${m.address.toBase58()}`, async () => {
      const signer = utilityBurner();
      const bal = await connection.getBalance(signer.publicKey, "confirmed");
      if (bal < UTILITY_MIN) {
        const fund = new Transaction().add(SystemProgram.transfer({ fromPubkey: publicKey!, toPubkey: signer.publicKey, lamports: UTILITY_TOPUP }));
        await tx("Fund local ER signer (0.003 SOL)", () => client.sendL1(fund));
      }
      await tx("End machine (ER)", () => client.endMachine(m.address, signer), { layer: "er" });
      await tx("Returning machine state to L1", () => client.waitForUndelegation(statePda(m.address), 90_000), { silentSuccess: true });
    });

  const withdrawLeftovers = (m: MachineAccount) =>
    run(`left:${m.address.toBase58()}`, async () => {
      const txs = await client.buildWithdrawLeftoverTxs(m.address);
      for (let i = 0; i < txs.length; i++) await tx(`Withdraw leftovers (${i + 1}/${txs.length})`, () => client.sendL1(txs[i]));
    });

  /** Continue an interrupted setup: fund the remaining prizes, then go live (one wallet popup). */
  const resumeDraft = (m: MachineAccount) =>
    run(`resume:${m.address.toBase58()}`, async () => {
      const txs = await client.buildResumeDraftTxs(m.address);
      await tx(`Resume setup: fund prizes & go live (${txs.length} tx)`, () => client.sendL1All(txs).then((s) => s[s.length - 1]));
    });

  /** Return the funded loot (unfund_prize) and close the draft (close_draft): rent + vault back to the creator.
   *  Confirmation happens inline in the row ("Delete the draft …?"). */
  const cancelDraft = (m: MachineAccount) =>
    run(`cancel:${m.address.toBase58()}`, async () => {
      const txs = await client.buildCancelDraftTxs(m.address);
      await tx(`Cancel draft (${txs.length} tx)`, () => client.sendL1All(txs).then((s) => s[s.length - 1]));
    });

  const doCollect = async (s: SessionAccount) => {
    try {
      await collect(s);
    } catch (e) {
      reportError("Collect failed", e);
    } finally {
      reloadSessions();
    }
  };

  // ---------- totals
  const totals = useMemo(() => totalsByMint(mine, infos), [mine, infos]);
  const facts = useMemo(() => mine.map((x) => rowFacts(x.machine, x.state, nowSec)), [mine, nowSec]);
  const pulls = facts.reduce((a, f) => a + f.pulls, 0);
  const wins = mine.reduce((a, x) => a + (x.state ? Number(x.state.totalWins) : 0), 0);
  const nLive = facts.filter((f) => f.group === "live").length;
  const nDraft = facts.filter((f) => f.group === "draft").length;
  const nEnded = facts.filter((f) => f.group === "ended").length;
  const fees = [...new Set(mine.filter((x) => x.machine.status !== STATUS.DRAFT).map((x) => x.machine.feeBps))];
  const withdrawable = mine.filter((x) => x.machine.status !== STATUS.DRAFT && x.machine.revenueSettled > x.machine.revenueWithdrawn).map((x) => x.machine);
  const readyTotals = totals.filter((t) => t.ready > BigInt(0));
  const readyMain = readyTotals[0] ?? totals[0];
  const settledMain = totals[0];
  const fmtT = (t: MintTotal, v: bigint) => formatUnits(v, t.decimals, 2);

  const sessions = sq.data ?? [];

  if (!connected) {
    return (
      <div className="wrap pb-6">
        <PageHead />
        <div className="mt-10 rounded-stage bg-s1">
          <StateBlock
            title="Connect to see your arcade"
            actions={
              <>
                <Button size="lg" onClick={() => setVisible(true)}>
                  <Icon name="wallet" className="h-[22px] w-[22px]" />
                  Connect wallet
                </Button>
                <LinkButton href="/faucet" variant="link">
                  Get test coins
                </LinkButton>
              </>
            }
          >
            Your machines, their revenue and the prizes you still have to collect live here.
          </StateBlock>
        </div>
      </div>
    );
  }

  const loading = mq.loading && !mq.data;
  const empty = !loading && mine.length === 0 && mq.error === undefined;

  return (
    <div className="wrap pb-6">
      <PageHead
        cta={
          !empty && (
            <LinkButton href="/create" variant="primary" size="lg" className="max-sm:w-full">
              Create a machine
              <Icon name="plus" className="h-[22px] w-[22px]" />
            </LinkButton>
          )
        }
      />

      {mq.error !== undefined && <ErrorNote className="mt-8">Could not load your machines: {errorMessage(mq.error)}</ErrorNote>}

      {loading ? (
        <>
          <div className="mt-8 grid grid-cols-2 gap-3 sm:mt-10 sm:gap-4 xl:grid-cols-[1.25fr_1fr_1fr_1fr]">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[134px] rounded-card" />
            ))}
          </div>
          <div className="mt-16 flex flex-col gap-2" aria-label="Loading machines">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[124px] rounded-card" />
            ))}
          </div>
        </>
      ) : empty ? (
        <section className="mt-10 flex flex-col items-center overflow-hidden rounded-stage bg-s1 px-5 pt-14 pb-16 text-center sm:pt-16 sm:pb-[72px]">
          <div className="flex h-[132px] items-end gap-1" aria-hidden>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/critters/sprout-frog.webp" alt="" className="h-[84px] w-[84px] -rotate-8 object-contain sm:h-[104px] sm:w-[104px]" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/critters/mochi-cat.webp" alt="" className="h-[108px] w-[108px] object-contain sm:h-[132px] sm:w-[132px]" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/critters/toast-bunny.webp" alt="" className="h-[84px] w-[84px] rotate-8 object-contain sm:h-[104px] sm:w-[104px]" />
          </div>
          <div aria-hidden className="-mt-1 h-3 w-full max-w-[420px] rounded-[50%] bg-[radial-gradient(closest-side,rgba(142,107,255,.35),rgba(142,107,255,0))]" />
          <h2 className="d mt-6 text-[clamp(32px,7vw,40px)] leading-[1.05] font-extrabold tracking-[-0.024em]">Your arcade is empty</h2>
          <p className="mt-3 max-w-[520px] text-lg text-tx2">These three are waiting for a machine. Stock one with tokens or NFTs, set a price and go live in about three minutes.</p>
          <ol className="mt-7 flex flex-wrap justify-center gap-2.5">
            {["Pick a body", "Add prizes", "Set odds & price"].map((s, i) => (
              <li key={s} className="inline-flex h-10 items-center gap-2 rounded-full bg-s2 pr-4 pl-2 text-sm font-bold text-tx2">
                <b className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-s3 text-[13px] text-tx">{i + 1}</b>
                {s}
              </li>
            ))}
          </ol>
          <div className="mt-9 flex flex-wrap items-center justify-center gap-x-7 gap-y-3">
            <LinkButton href="/create" variant="primary" size="lg">
              Create your first machine
              <Icon name="plus" className="h-[22px] w-[22px]" />
            </LinkButton>
            <LinkButton href="/faucet" variant="link">
              Get test prizes
            </LinkButton>
          </div>
        </section>
      ) : (
        mine.length > 0 && (
          <>
            <section aria-label="Totals" className="mt-8 grid grid-cols-2 gap-3 sm:mt-10 sm:gap-4 xl:grid-cols-[1.25fr_1fr_1fr_1fr]">
              <div className="col-span-2 flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-card bg-s1 px-5 py-5 sm:col-span-1 sm:px-7 sm:py-6">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-tx2">Ready to withdraw</p>
                  <p className="d mt-1.5 truncate text-[clamp(32px,6vw,40px)] leading-[1.05] font-extrabold tracking-[-0.025em] whitespace-nowrap">
                    {readyMain ? (
                      <>
                        {fmtT(readyMain, readyMain.ready)} <Small>{readyMain.symbol}</Small>
                        {readyTotals.slice(1).map((t) => (
                          <Small key={t.symbol}>
                            {" "}
                            + {fmtT(t, t.ready)} {t.symbol}
                          </Small>
                        ))}
                      </>
                    ) : (
                      "0"
                    )}
                  </p>
                  <p className="mt-2 truncate text-sm text-tx2">
                    {withdrawable.length} machine{withdrawable.length === 1 ? "" : "s"}
                    {fees.length === 1 && ` · ${fees[0] / 100}% fee`}
                  </p>
                </div>
                {withdrawable.length > 1 && (
                  <Button variant="secondary" className="h-11 px-[18px] text-sm" disabled={!!busy} loading={busy === "rev:all"} onClick={() => void withdrawAll(withdrawable)}>
                    Withdraw all
                  </Button>
                )}
              </div>
              <Tot
                className="col-span-2 sm:col-span-1"
                k="Revenue, all time"
                sub={
                  totals.length > 1
                    ? totals
                        .slice(1)
                        .map((t) => `+ ${fmtT(t, t.settled)} ${t.symbol}`)
                        .join(" · ")
                    : "settled, after the fee"
                }
              >
                {settledMain ? (
                  <>
                    {fmtT(settledMain, settledMain.settled)} <Small>{settledMain.symbol}</Small>
                  </>
                ) : (
                  "—"
                )}
              </Tot>
              <Tot
                k="Pulls"
                sub={
                  <>
                    <b className="text-tx">{wins.toLocaleString("en-US")}</b> prizes won
                  </>
                }
              >
                {pulls.toLocaleString("en-US")}
              </Tot>
              <Tot
                k="Live machines"
                sub={
                  <>
                    {nLive > 0 && <span className="live" aria-hidden />}
                    {nDraft} draft · {nEnded} ended
                  </>
                }
              >
                {nLive} <Small>of {mine.length}</Small>
              </Tot>
            </section>

            <MachineMgmtList
              items={mine}
              infos={infos}
              busy={busy}
              nowSec={nowSec}
              onWithdrawRevenue={withdrawRevenue}
              onEnd={endMachine}
              onWithdrawLeftovers={withdrawLeftovers}
              onResumeDraft={resumeDraft}
              onCancelDraft={cancelDraft}
            />
          </>
        )
      )}

      <section aria-label="Your pulls" className="mt-20 md:mt-24">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="d text-[clamp(26px,5vw,32px)] leading-[1.1] font-extrabold">Your pulls &amp; prizes</h2>
          <p className="text-sm text-tx2">Open sessions on any machine. Collect to send the prizes to your wallet.</p>
        </div>
        {sq.error !== undefined && <ErrorNote className="mt-5">Could not load sessions: {errorMessage(sq.error)}</ErrorNote>}
        <div className="mt-5">
          {sq.loading && !sq.data ? (
            <Skeleton className="h-[92px] rounded-card" />
          ) : sessions.length === 0 ? (
            <div className="flex flex-wrap items-center gap-5 rounded-card bg-s1 px-6 py-5">
              <GhostBall size={48} />
              <p className="min-w-[200px] flex-1 text-[15px] text-tx2">
                <b className="block text-base text-tx">Nothing to collect.</b>
                Your capsules and prizes land here after you pull on a machine.
              </p>
              <LinkButton href="/" variant="link">
                Find a machine
              </LinkButton>
            </div>
          ) : (
            <MySessions sessions={sessions} machineOf={machineOf} prizesByMachine={prizesByMachine} onCollect={(s) => void doCollect(s)} busy={collectBusy} />
          )}
        </div>
      </section>
    </div>
  );
}
