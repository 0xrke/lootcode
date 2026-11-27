import type { MachineAccount, MachineStateAccount } from "@lootcade/sdk";
import { TIER_COLORS, TIER_NAMES, TIER_TEXT } from "@/components/ui/primitives";
import { formatUnits } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import { Coin, prizeSymbol } from "./PrizeArt";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** "What you could pop": token prizes in one card, then one card per NFT prize (design `.prizes`). */
export function PrizeGrid({
  machine,
  state,
  prizes,
  decimals,
  symbol,
}: {
  machine: MachineAccount;
  state: MachineStateAccount | null;
  prizes: PrizeDisplay[];
  decimals: number;
  symbol: string;
}) {
  const leftOf = (i: number) => (state ? state.remaining[i] ?? 0 : machine.prizes[i].totalQty);
  const tokens = prizes.filter((p) => !p.isNft).sort((a, b) => b.rarity - a.rarity);
  const nfts = prizes.filter((p) => p.isNft).sort((a, b) => b.rarity - a.rarity);
  const tokenSyms = [...new Set(tokens.map(prizeSymbol).filter(Boolean))];
  return (
    <ul className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-6 sm:overflow-visible sm:px-0 lg:grid-cols-5">
      {tokens.length > 0 && (
        <li className="w-[240px] shrink-0 snap-start rounded-panel bg-s1 px-5 pt-5 pb-6 sm:w-auto">
          <ul className="flex h-[180px] flex-col justify-center gap-2 rounded-md bg-s2 px-[18px]">
            {tokens.slice(0, 4).map((p) => (
              <li key={p.index} className={cx("flex items-center gap-3 text-[17px] font-extrabold", leftOf(p.index) === 0 && "opacity-45")}>
                <span className="shrink-0" style={{ color: TIER_COLORS[p.rarity] }}>
                  <Coin symbol={prizeSymbol(p)} size={36} />
                </span>
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate">{p.label.split(" ")[0]}</span>
                  <small className={cx("text-[13px] font-bold", TIER_TEXT[p.rarity])}>{TIER_NAMES[p.rarity]}</small>
                </span>
              </li>
            ))}
            {tokens.length > 4 && <li className="text-[13px] font-semibold text-tx3">+{tokens.length - 4} more</li>}
          </ul>
          <h3 className="d mt-[18px] text-[22px] font-bold tracking-[-0.02em]">{tokenSyms.length === 1 ? `${tokenSyms[0]} prizes` : "Token prizes"}</h3>
          <p className="mt-0.5 text-sm text-tx2">Paid straight to your wallet</p>
        </li>
      )}
      {nfts.map((p) => {
        const c = TIER_COLORS[p.rarity];
        const v = machine.prizes[p.index]?.value;
        const left = leftOf(p.index);
        return (
          <li key={p.index} className={cx("w-[240px] shrink-0 snap-start rounded-panel bg-s1 px-5 pt-5 pb-6 sm:w-auto", left === 0 && "opacity-50")}>
            <div
              className="flex h-[180px] items-center justify-center rounded-md bg-s2"
              style={{ background: `radial-gradient(circle at 50% 62%, ${c}38, ${c}00 62%), var(--color-s2)` }}
            >
              {p.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image} alt="" className="h-[150px] w-[150px] object-contain" loading="lazy" />
              ) : (
                <span className="text-sm font-semibold text-tx3">NFT</span>
              )}
            </div>
            <h3 className="d mt-[18px] truncate text-[22px] font-bold tracking-[-0.02em]">{p.label}</h3>
            <p className="mt-0.5 text-sm text-tx2">
              <b className={TIER_TEXT[p.rarity]}>{TIER_NAMES[p.rarity]}</b>
              {v !== undefined && ` · value ≈ ${formatUnits(v, decimals)} ${symbol}`}
              {left === 0 && " · won"}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
