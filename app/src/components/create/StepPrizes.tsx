"use client";

import Link from "next/link";
import { MAX_PRIZES, ODDS } from "@lootcade/sdk";
import { Icon } from "@/components/ui/icons";
import { Skeleton, TIER_COLORS, TIER_NAMES } from "@/components/ui/primitives";
import type { Draft, DraftPrize } from "@/lib/createDraft";
import { formatUnits } from "@/lib/format";
import type { WalletAsset } from "@/lib/tokens";
import { FormPanel, PrizeTile, UnitInput } from "./controls";

let uidCounter = 0;
const uid = () => `p${Date.now().toString(36)}${(uidCounter++).toString(36)}`;

const TIER_SHORT = ["C", "R", "E", "L"] as const;

export function StepPrizes({
  draft,
  set,
  assets,
  loadingAssets,
  onReloadAssets,
  paymentSymbol,
  paymentMint,
}: {
  draft: Draft;
  set: (p: Partial<Draft>) => void;
  assets: WalletAsset[] | undefined;
  loadingAssets: boolean;
  onReloadAssets: () => void;
  paymentSymbol: string;
  paymentMint: string | null;
}) {
  const update = (id: string, patch: Partial<DraftPrize>) => set({ prizes: draft.prizes.map((p) => (p.uid === id ? { ...p, ...patch } : p)) });
  const remove = (id: string) => set({ prizes: draft.prizes.filter((p) => p.uid !== id) });
  const add = (a: WalletAsset) => {
    const isNft = a.kind === "nft";
    const amount = isNft ? "1" : a.kind === "sol" ? "0.1" : "10";
    set({
      prizes: [
        ...draft.prizes,
        {
          uid: uid(),
          mint: a.mint,
          assetKind: a.kind,
          amount,
          qty: isNft ? "1" : "5",
          rarity: isNft ? 2 : 0,
          oddsPct: "10",
          value: a.mint === paymentMint ? amount : "0",
        },
      ],
    });
  };
  const usedNfts = new Set(draft.prizes.filter((p) => p.assetKind === "nft").map((p) => p.mint));
  const fixed = draft.oddsMode === ODDS.FIXED;
  const totalWins = draft.prizes.reduce((a, p) => a + (Number(p.qty) || 0), 0);
  const nftCount = draft.prizes.filter((p) => p.assetKind === "nft").length;
  const full = draft.prizes.length >= MAX_PRIZES;

  return (
    <>
      <FormPanel
        title="Your prizes"
        meta={
          draft.prizes.length > 0 ? (
            <>
              <b className="text-tx">{totalWins}</b> wins · {draft.prizes.length} {draft.prizes.length === 1 ? "row" : "rows"}
              {nftCount > 0 && ` · ${nftCount} NFT${nftCount === 1 ? "" : "s"}`}
            </>
          ) : undefined
        }
        sub={`Tokens, SOL or NFTs from your wallet. Up to ${MAX_PRIZES} rows. Value is what one win is worth in ${paymentSymbol}; it drives the EV players see.`}
      >
        {draft.prizes.length === 0 ? (
          <div className="mt-5 flex items-center gap-3 rounded-[20px] bg-s2 px-5 py-4 text-[15px] text-tx2">
            <Icon name="gift" className="h-5 w-5 shrink-0 text-tx3" />
            Nothing in the box yet. Pick loot from your wallet below.
          </div>
        ) : (
          <ul className="mt-4">
            {draft.prizes.map((p, i) => {
              const a = assets?.find((x) => x.mint === p.mint);
              const isNft = p.assetKind === "nft";
              const sym = a?.info.symbol ?? p.mint.slice(0, 4);
              const title = isNft ? a?.info.name ?? "NFT" : `${p.amount || "0"} ${sym}`;
              return (
                <li key={p.uid} className="border-line py-3.5 [&+li]:border-t">
                  <div className="grid grid-cols-[48px_1fr_auto] items-center gap-x-3.5 gap-y-3 xl:grid-cols-[48px_minmax(0,1fr)_96px_168px_44px]">
                    <PrizeTile size={48} image={a?.info.image} symbol={sym} color={TIER_COLORS[p.rarity]} />
                    <span className="min-w-0">
                      <b className="flex min-w-0 items-baseline gap-2 text-base font-bold">
                        <span className="truncate">{title}</span>
                        <span className="shrink-0 text-[13px] font-bold" style={{ color: TIER_COLORS[p.rarity] }}>
                          {TIER_NAMES[p.rarity]}
                        </span>
                      </b>
                      <span className="flex min-w-0 items-center text-[13px] font-semibold text-tx3">
                        <span className="mr-1.5 inline-flex h-[22px] shrink-0 items-center rounded-full bg-s3 px-2 text-xs font-extrabold tracking-[.02em] text-tx2">
                          {isNft ? "NFT" : p.assetKind === "sol" ? "SOL" : "SPL"}
                        </span>
                        <span className="truncate">{a ? `${formatUnits(a.amount, a.decimals)} in wallet` : "not in this wallet"}</span>
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove prize ${i + 1}`}
                      title="Remove"
                      onClick={() => remove(p.uid)}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-tx3 transition-colors hover:bg-s2 hover:text-error xl:order-last"
                    >
                      <Icon name="trash" className="h-[18px] w-[18px]" />
                    </button>
                    <div className="col-span-3 flex min-w-0 gap-2 xl:contents">
                      <UnitInput
                        label={`Quantity of prize ${i + 1}`}
                        prefix="×"
                        inputMode="numeric"
                        value={p.qty}
                        disabled={isNft}
                        onChange={(v) => update(p.uid, { qty: v })}
                        className="w-[104px] shrink-0 xl:w-auto"
                        inputClassName="w-full"
                      />
                      <div role="radiogroup" aria-label={`Rarity of prize ${i + 1}`} className="flex min-w-0 flex-1 rounded-full bg-s2 p-[3px] xl:w-auto xl:flex-none">
                        {TIER_SHORT.map((s, t) => {
                          const on = p.rarity === t;
                          return (
                            <button
                              key={s}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              aria-label={TIER_NAMES[t]}
                              title={TIER_NAMES[t]}
                              onClick={() => update(p.uid, { rarity: t as DraftPrize["rarity"] })}
                              className="flex h-[38px] flex-1 items-center justify-center rounded-full text-[13px] font-extrabold transition-colors"
                              style={
                                on
                                  ? { color: TIER_COLORS[t], background: "var(--color-s3)", boxShadow: "inset 0 0 0 1.5px currentColor" }
                                  : { color: "var(--color-tx3)" }
                              }
                            >
                              {s}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 xl:pl-[62px]">
                    {!isNft && (
                      <UnitInput
                        label={`Amount per win of prize ${i + 1}`}
                        prefix="Per win"
                        unit={sym}
                        value={p.amount}
                        onChange={(v) => update(p.uid, { amount: v })}
                        inputClassName="w-20"
                      />
                    )}
                    <UnitInput
                      label={`Value of prize ${i + 1} (${paymentSymbol})`}
                      prefix="Worth"
                      unit={paymentSymbol}
                      value={p.value}
                      onChange={(v) => update(p.uid, { value: v })}
                      inputClassName="w-20"
                    />
                    {fixed && (
                      <UnitInput
                        label={`Odds per pull of prize ${i + 1} (%)`}
                        prefix="Chance"
                        unit="%"
                        value={p.oddsPct}
                        onChange={(v) => update(p.uid, { oddsPct: v })}
                        inputClassName="w-14"
                      />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </FormPanel>

      <section className="min-w-0 rounded-panel bg-s1 p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="d text-[22px] leading-[1.2] font-bold tracking-[-0.015em] sm:text-2xl">Your wallet</h3>
          <button type="button" className="btn-q h-11 px-4" onClick={onReloadAssets} disabled={loadingAssets}>
            <Icon name="refresh" className={`h-[18px] w-[18px] text-tx2 ${loadingAssets ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
        <p className="mt-1.5 text-[15px] text-tx2">
          Tap to add. Loot moves into the machine&apos;s vault only when you sign at the last step.
          {full && <span className="text-error"> The box is full ({MAX_PRIZES} rows).</span>}
        </p>
        {loadingAssets && !assets ? (
          <div className="mt-5 grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((k) => (
              <Skeleton key={k} className="h-16 rounded-[20px]" />
            ))}
          </div>
        ) : !assets?.length ? (
          <p className="mt-5 rounded-[20px] bg-s2 px-5 py-4 text-[15px] text-tx2">No tokens or NFTs found in this wallet.</p>
        ) : (
          <div className="mt-5 grid max-h-[352px] grid-cols-1 gap-2 overflow-y-auto pr-1 min-[480px]:grid-cols-2 lg:grid-cols-3">
            {assets.map((a) => {
              const disabled = full || (a.kind === "nft" && usedNfts.has(a.mint));
              return (
                <button
                  key={a.mint}
                  type="button"
                  disabled={disabled}
                  onClick={() => add(a)}
                  className="group flex min-w-0 items-center gap-3 rounded-[20px] bg-s2 p-2 pr-3 text-left transition-colors hover:bg-s3 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-s2"
                >
                  <PrizeTile size={48} image={a.info.image} symbol={a.info.symbol} color="var(--color-tx2)" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold">{a.kind === "nft" ? a.info.name : a.info.symbol}</span>
                    <span className="block truncate text-[13px] font-semibold text-tx3">{a.kind === "nft" ? "NFT" : formatUnits(a.amount, a.decimals)}</span>
                  </span>
                  <Icon name={disabled && a.kind === "nft" && usedNfts.has(a.mint) ? "check" : "plus"} className="h-[18px] w-[18px] shrink-0 text-tx2 group-hover:text-tx" />
                </button>
              );
            })}
          </div>
        )}
        <p className="mt-4 text-sm text-tx2">
          Need test loot?{" "}
          <Link href="/faucet" className="font-bold text-tx underline decoration-tx3/60 underline-offset-[3px] hover:decoration-tx" target="_blank">
            Mint a starter pack
          </Link>{" "}
          (opens in a new tab), then Refresh.
        </p>
      </section>
    </>
  );
}
