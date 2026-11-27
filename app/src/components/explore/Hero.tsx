"use client";

import Link from "next/link";
import { useMemo } from "react";
import { KIND } from "@lootcade/sdk";
import { MachineStage, type MachineKind, type PrizeVisual } from "@/components/machines";
import { LogoSymbol } from "@/components/brand/Logo";
import { Icon } from "@/components/ui/icons";
import { LinkButton, LiveDot, Stat, TIER_COLORS, TIER_TEXT } from "@/components/ui/primitives";
import type { MachineWithState } from "@/hooks/useMachines";
import { shortAddr, timeAgo } from "@/lib/format";
import type { MintInfo } from "@/lib/mints";
import { describePrizes, formatPrice } from "@/lib/prizes";
import { isPinnedFeatured, pulls, type HeroStats, type LatestWin } from "./explore";
import { Podium, studioBackground } from "./MachineThumb";

const TIER_WORD = ["Common", "Rare", "Epic", "Legendary"] as const;
const fmt = (n: number) => n.toLocaleString("en-US");

function WinToast({ win, infos }: { win: LatestWin; infos: Record<string, MintInfo> }) {
  const prize = describePrizes(win.machine, infos)[win.prize];
  if (!prize) return null;
  const tier = prize.rarity;
  const rgb = TIER_COLORS[tier];
  return (
    <Link
      href={`/m/${win.machine.address.toBase58()}`}
      aria-label={`Latest win: ${shortAddr(win.player)} got a ${TIER_WORD[tier]} on ${win.machine.name}`}
      className="flex w-max min-w-[244px] max-w-[min(300px,100%)] animate-bob items-center gap-3.5 rounded-toast bg-[rgba(29,23,41,0.94)] py-3 pr-[18px] pl-3 shadow-float motion-reduce:animate-none"
    >
      <span
        aria-hidden
        className="relative grid h-[60px] w-[60px] shrink-0 place-items-center overflow-hidden rounded-[18px]"
        style={{ background: `radial-gradient(circle at 50% 60%, color-mix(in srgb, ${rgb} 34%, transparent), color-mix(in srgb, ${rgb} 6%, transparent) 70%)` }}
      >
        {prize.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={prize.image} alt="" className="absolute inset-1 h-[52px] w-[52px] object-contain" />
        ) : (
          <LogoSymbol size={34} />
        )}
      </span>
      <div className="min-w-0">
        <p className="text-[15px] leading-[1.3] font-bold">
          <span className="mono">{shortAddr(win.player)}</span> got {tier === 2 ? "an" : "a"} <em className={`not-italic ${TIER_TEXT[tier]}`}>{TIER_WORD[tier]}!</em>
        </p>
        <p className="mt-0.5 truncate text-[13px] leading-[1.35] text-tx2">
          {prize.short} · {timeAgo(win.ts)}
        </p>
      </div>
    </Link>
  );
}

export function Hero({
  featured,
  stats,
  win,
  infos,
  loading,
}: {
  featured: MachineWithState | null;
  stats: HeroStats | null;
  win: LatestWin | null;
  infos: Record<string, MintInfo>;
  loading: boolean;
}) {
  const m = featured?.machine;
  const visuals: PrizeVisual[] = useMemo(
    () => (m ? describePrizes(m, infos).map((p) => ({ index: p.index, label: p.label, rarity: p.rarity, image: p.image })) : []),
    [m, infos],
  );
  const price = m ? formatPrice(m, infos) : null;
  const claw = m?.kind === KIND.CLAW;

  return (
    <section aria-label="Featured machine" className="relative mx-auto max-w-[1440px] lg:min-h-[704px]">
      {/* art: the featured machine on its own neon stage */}
      <div className="relative h-[420px] overflow-hidden sm:h-[520px] lg:absolute lg:top-0 lg:right-0 lg:h-[704px] lg:w-[58.4%]">
        <div className="absolute inset-0" style={studioBackground(m?.styleDecoded, 1.15)} />
        {m ? (
          // the real 3D machine on its own studio stage (display-only: slow orbit, 30 fps, no input)
          <div className="absolute inset-0">
            <MachineStage
              kind={(m.kind === 1 ? 1 : 0) as MachineKind}
              style={m.styleDecoded}
              title={m.name}
              prizes={visuals}
              phase="idle"
              interactive={false}
              showReveals={false}
              className="!h-full"
            />
          </div>
        ) : (
          <Podium className="bottom-[9%] h-[19%] w-[min(420px,64%)] lg:bottom-[13%] lg:h-[24%]" />
        )}
        {/* edge fades into the page (design .hero-art::after) */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(90deg,var(--color-bg) 0,rgba(12,9,20,.8) 50px,rgba(12,9,20,0) 180px),linear-gradient(0deg,var(--color-bg) 0,rgba(12,9,20,0) 110px),linear-gradient(180deg,var(--color-bg) 0,rgba(12,9,20,0) 90px)",
          }}
        />
        {win && (
          <div className="absolute right-3 bottom-4 z-10 origin-bottom-right scale-[.82] sm:scale-100 lg:hidden">
            <WinToast win={win} infos={infos} />
          </div>
        )}
      </div>
      {win && (
        <div className="absolute right-[clamp(16px,5.5vw,80px)] bottom-[150px] z-10 hidden lg:block xl:top-[316px] xl:bottom-auto">
          <WinToast win={win} infos={infos} />
        </div>
      )}

      {/* copy */}
      <div className="wrap relative z-[2] mt-2 lg:mt-0 lg:pt-[104px]">
        <div className="max-w-[600px] lg:w-[46%] xl:w-[600px]">
          <p className="flex min-h-6 items-center gap-3 text-[15px] font-semibold text-tx2">
            {m ? (
              <>
                <LiveDot pulse />
                <span className="min-w-0 truncate">
                  {pulls(featured!.state) > 0 && !isPinnedFeatured(featured!) ? "Most pulled right now" : "Featured"} · <b className="font-bold text-tx">{m.name}</b> by{" "}
                  <span className="mono">{shortAddr(m.creator)}</span>
                </span>
              </>
            ) : loading ? (
              <span className="skeleton h-5 w-64 rounded-lg" />
            ) : null}
          </p>
          <h1 className="d mt-7 text-[clamp(44px,11vw,56px)] leading-[.95] font-extrabold tracking-[-0.024em] md:text-[clamp(56px,6.4vw,92px)]">
            Pop a capsule.
            <br />
            <span className="text-pink-text">Keep the loot.</span>
          </h1>
          <p className="mt-7 max-w-[500px] text-[18px] leading-normal text-tx2 md:text-[20px]">
            Little gacha and claw machines stocked with real tokens and NFTs, locked in an on-chain vault before the first coin drops.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-3">
            {m && price ? (
              <LinkButton href={`/m/${m.address.toBase58()}`} variant="primary" size="lg" arrow className="max-w-full">
                <span className="min-w-0 truncate">
                  {claw ? "Play" : "Pull"} {m.name} · {price.amount} {price.symbol}
                </span>
              </LinkButton>
            ) : loading ? (
              <span className="skeleton h-[60px] w-[300px] max-w-full rounded-full" />
            ) : (
              <LinkButton href="/create" variant="primary" size="lg" arrow>
                Create the first machine
              </LinkButton>
            )}
            <a href="#how-odds-work" className="lnk">
              How odds work
              <Icon name="chevron-right" />
            </a>
          </div>
          <ul className="mt-12 flex flex-wrap gap-x-10 gap-y-4 lg:mt-14">
            {[
              [stats?.live, "machines live"],
              [stats?.pulls, "pulls so far"],
              [stats?.prizesLocked, "prizes in vaults"],
            ].map(([v, label]) => (
              <li key={label as string}>
                <Stat value={v === undefined ? <span className="skeleton inline-block h-7 w-16 rounded-lg align-middle" /> : fmt(v as number)} label={label as string} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
