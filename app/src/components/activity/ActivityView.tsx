"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { LOSE, STATUS, type MachineAccount } from "@lootcade/sdk";
import { MachineThumb } from "@/components/explore/MachineThumb";
import { Avatar, ErrorNote, LinkButton, Pill, Skeleton, TIER_COLORS, TIER_NAMES } from "@/components/ui/primitives";
import { Coin, GhostBall, PoppedCapsule, StateBlock } from "@/components/ui/StateArt";
import { isListed } from "@/components/explore/explore";
import { useMachines } from "@/hooks/useMachines";
import { HIDDEN_CREATORS } from "@/lib/env";
import { useMintInfos } from "@/hooks/useMintInfos";
import { errorMessage, shortAddr, timeAgo } from "@/lib/format";
import { describePrizes, machineMints, type PrizeDisplay } from "@/lib/prizes";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const PAGE = 40;

interface FeedRow {
  key: string;
  machine: MachineAccount;
  player: string;
  ts: number;
  prize: PrizeDisplay | null; // null = no prize
}

/** Prize art: NFT image, else a coin ring with the token symbol; tinted by tier. */
function PrizeTile({ prize, size = 52 }: { prize: PrizeDisplay | null; size?: number }) {
  if (!prize)
    return (
      <span className="flex shrink-0 items-center justify-center rounded-2xl bg-s2" style={{ width: size, height: size }}>
        <GhostBall size={Math.round(size * 0.5)} />
      </span>
    );
  const c = TIER_COLORS[prize.rarity];
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-2xl"
      style={{ width: size, height: size, background: `radial-gradient(circle at 50% 60%, ${c}33, ${c}0d 70%), var(--color-shot)` }}
    >
      {prize.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={prize.image} alt="" className="h-full w-full object-contain p-1" />
      ) : (
        <Coin label={prize.isNft ? "NFT" : (prize.short.split(" ").pop() ?? "?")} size={Math.round(size * 0.66)} style={{ color: c }} />
      )}
    </span>
  );
}

export function ActivityView() {
  const mq = useMachines({ refreshMs: 30_000 });
  const { publicKey } = useWallet();
  const me = publicKey?.toBase58();
  const [winsOnly, setWinsOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  // timeAgo() reads the clock: re-render every 30 s so "12s ago" stays honest between refreshes.
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNowSec(Date.now() / 1000), 30_000);
    return () => clearInterval(t);
  }, []);

  // Same listing rule as Explore: hidden (test) creators are left out, except the viewer's own machines.
  const items = useMemo(() => (mq.data ?? []).filter((x) => isListed(x.machine, HIDDEN_CREATORS, me)), [mq.data, me]);
  const mints = useMemo(() => machineMints(items.map((x) => x.machine)), [items]);
  const infos = useMintInfos(mints);

  const rows = useMemo(() => {
    const out: FeedRow[] = [];
    for (const { machine, state } of items) {
      if (!state) continue;
      const prizes = describePrizes(machine, infos);
      state.recent.forEach((r, i) => {
        if (r.ts <= 0) return;
        out.push({
          key: `${machine.address.toBase58()}:${r.ts}:${i}`,
          machine,
          player: r.player.toBase58(),
          ts: r.ts,
          prize: r.prize === LOSE ? null : (prizes[r.prize] ?? null),
        });
      });
    }
    return out.sort((a, b) => b.ts - a.ts);
  }, [items, infos]);

  const wins = useMemo(() => rows.filter((r) => r.prize), [rows]);
  // Rarest recent wins: highest tier first, then newest.
  const best = useMemo(() => [...wins].sort((a, b) => b.prize!.rarity - a.prize!.rarity || b.ts - a.ts).slice(0, 4), [wins]);
  const totals = useMemo(() => {
    let pulls = 0;
    let won = 0;
    let live = 0;
    for (const { machine, state } of items) {
      if (state) {
        pulls += Number(state.totalPulls);
        won += Number(state.totalWins);
      }
      const left = state ? state.remaining.slice(0, machine.prizes.length).reduce((a, b) => a + b, 0) : 1;
      if (machine.status === STATUS.LIVE && !state?.soldOut && left > 0 && !(machine.endsAt > 0 && nowSec >= machine.endsAt)) live++;
    }
    return { pulls, won, live };
  }, [items, nowSec]);

  const list = winsOnly ? wins : rows;
  const loading = mq.loading && !mq.data;

  return (
    <div className="wrap pb-6">
      <div className="flex flex-wrap items-end justify-between gap-6 pt-6">
        <div>
          <p className="flex items-center gap-2 text-[15px] font-semibold text-tx2">
            <span className="live pulse" aria-hidden />
            Live from the chain · refreshes every 30 s
          </p>
          <h1 className="d mt-4 text-[clamp(44px,9vw,60px)] leading-none font-extrabold tracking-[-0.026em]">Activity</h1>
          <p className="mt-3.5 max-w-[620px] text-lg text-tx2">Every capsule popped across the arcade. Each machine keeps its last 16 pulls on chain; this feed merges them.</p>
        </div>
        {!loading && items.length > 0 && (
          <dl className="flex gap-8 sm:gap-10">
            {[
              [totals.pulls.toLocaleString("en-US"), "pulls, all time"],
              [totals.won.toLocaleString("en-US"), "prizes won"],
              [totals.live.toLocaleString("en-US"), "machines live"],
            ].map(([v, l]) => (
              <div key={l} className="flex flex-col-reverse">
                <dt className="text-sm text-tx2">{l}</dt>
                <dd className="d text-[30px] leading-[1.1] font-bold">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      {mq.error !== undefined && <ErrorNote className="mt-8">Could not load the feed: {errorMessage(mq.error)}. Your loot is safe in its vault; we&apos;ll retry shortly.</ErrorNote>}

      {loading ? (
        <>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[248px] rounded-card" />
            ))}
          </div>
          <div className="mt-16 flex flex-col gap-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-[76px] rounded-card" />
            ))}
          </div>
        </>
      ) : rows.length === 0 ? (
        <div className="mt-12 rounded-stage bg-s1">
          <StateBlock
            art={<PoppedCapsule tier="none" className="w-[230px]" />}
            title="No pulls yet."
            actions={
              <>
                <LinkButton href="/" variant="primary" size="lg" arrow>
                  Find a machine
                </LinkButton>
                <LinkButton href="/faucet" variant="link">
                  Get test USDC
                </LinkButton>
              </>
            }
          >
            Once someone pops a capsule on any machine, it shows up here.
          </StateBlock>
        </div>
      ) : (
        <>
          {best.length > 0 && (
            <section aria-label="Rarest recent wins" className="mt-12 md:mt-16">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="d text-[clamp(26px,5vw,32px)] leading-[1.1] font-extrabold">Rarest recent wins</h2>
                <p className="text-sm text-tx2">Highest tier first, from the pulls below</p>
              </div>
              <ul className="no-scrollbar -mx-4 mt-6 grid auto-cols-[76%] grid-flow-col gap-3 overflow-x-auto px-4 sm:mx-0 sm:auto-cols-auto sm:grid-flow-row sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:px-0 xl:grid-cols-4">
                {best.map((r) => {
                  const p = r.prize!;
                  const c = TIER_COLORS[p.rarity];
                  return (
                    <li key={r.key} className="flex flex-col rounded-card bg-s1 p-4">
                      <div
                        className="flex h-[128px] items-center justify-center rounded-[18px] sm:h-[156px]"
                        style={{ background: `radial-gradient(closest-side at 50% 60%, ${c}40, ${c}00 75%), var(--color-shot)` }}
                      >
                        {p.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.image} alt="" className="h-[132px] w-[132px] object-contain" />
                        ) : (
                          <Coin label={p.isNft ? "NFT" : (p.short.split(" ").pop() ?? "?")} size={88} style={{ color: c }} />
                        )}
                      </div>
                      <p className="mt-4 text-[13px] font-bold" style={{ color: c }}>
                        {TIER_NAMES[p.rarity]}
                      </p>
                      <p className={cx("truncate text-lg leading-snug font-extrabold", p.rarity === 3 && "text-amber")}>{p.label}</p>
                      <p className="mt-1 truncate text-sm text-tx2">
                        <Link href={`/m/${r.machine.address.toBase58()}`} className="font-semibold text-tx hover:underline">
                          {r.machine.name}
                        </Link>{" "}
                        · {r.player === me ? "you" : shortAddr(r.player)} · {timeAgo(r.ts)}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section aria-label="Recent pulls" className="mt-16 md:mt-20">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="d mr-3 text-[clamp(26px,5vw,32px)] leading-[1.1] font-extrabold">Recent pulls</h2>
              <div className="flex gap-2">
                <Pill on={!winsOnly} count={rows.length} onClick={() => setWinsOnly(false)}>
                  All
                </Pill>
                <Pill on={winsOnly} count={wins.length} onClick={() => setWinsOnly(true)}>
                  Wins
                </Pill>
              </div>
            </div>

            <ul className="mt-6 overflow-hidden rounded-card bg-s1">
              {list.slice(0, limit).map((r) => {
                const you = r.player === me;
                return (
                  <li key={r.key} className="flex items-center gap-3 border-line px-3 py-3 sm:gap-4 sm:px-5 [&+&]:border-t">
                    <PrizeTile prize={r.prize} />
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 items-center gap-2 text-[15px]">
                        <Avatar size={20} className={cx("shrink-0", !you && "opacity-80")} />
                        <span className="mono shrink-0">{you ? "You" : shortAddr(r.player)}</span>
                        <span className="hidden shrink-0 text-tx3 sm:inline">{r.prize ? "won" : "popped"}</span>
                        {r.prize ? (
                          <b className="shrink-0 text-[13px] font-bold" style={{ color: TIER_COLORS[r.prize.rarity] }}>
                            {TIER_NAMES[r.prize.rarity]}
                          </b>
                        ) : (
                          <span className="truncate text-tx3"><span className="sm:hidden">no prize</span><span className="hidden sm:inline">an empty one</span></span>
                        )}
                      </p>
                      <p className="mt-0.5 truncate text-sm text-tx2">
                        {r.prize && <b className={cx("font-bold text-tx", r.prize.rarity === 3 && "text-amber")}>{r.prize.label} · </b>}
                        <Link href={`/m/${r.machine.address.toBase58()}`} className="hover:text-tx hover:underline">
                          {r.machine.name}
                        </Link>
                      </p>
                    </div>
                    <Link
                      href={`/m/${r.machine.address.toBase58()}`}
                      tabIndex={-1}
                      aria-hidden
                      className="relative hidden h-12 w-9 shrink-0 overflow-hidden rounded-lg bg-shot sm:block"
                    >
                      <MachineThumb variant="fill" machine={r.machine} />
                    </Link>
                    <time className="w-[60px] shrink-0 text-right text-sm text-tx3" dateTime={new Date(r.ts * 1000).toISOString()}>
                      {timeAgo(r.ts)}
                    </time>
                  </li>
                );
              })}
              {list.length === 0 && <li className="px-5 py-8 text-center text-[15px] text-tx2">No wins in the recent pulls yet.</li>}
            </ul>
            {list.length > limit && (
              <div className="mt-6 flex justify-center">
                <button type="button" className="btn-q" onClick={() => setLimit((l) => l + PAGE)}>
                  Show more · {list.length - limit} left
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
