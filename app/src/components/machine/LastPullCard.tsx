"use client";

import { useEffect, useState } from "react";
import { LOSE } from "@lootcade/sdk";
import { TIER_NAMES, TIER_REVEAL, TIER_TEXT } from "@/components/ui/primitives";
import { explorerTx, formatUnits } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import type { PullRecord } from "@/hooks/usePlay";
import { Capsule } from "./PrizeArt";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

/** Index (into codes) of the best result: highest tier, then highest declared value. -1 when nothing was won. */
export function bestResult(codes: number[], prizes: PrizeDisplay[], values: bigint[]): number {
  let best = -1;
  codes.forEach((c, i) => {
    if (c === LOSE) return;
    if (best < 0) return void (best = i);
    const b = codes[best];
    const rb = prizes[b]?.rarity ?? 0;
    const rc = prizes[c]?.rarity ?? 0;
    if (rc > rb || (rc === rb && (values[c] ?? BigInt(0)) > (values[b] ?? BigInt(0)))) best = i;
  });
  return best;
}

/** "Your last pull" popped-capsule card on the stage (design `.pop`). Only rendered for a real result. */
export function LastPullCard({
  record,
  prizes,
  values,
  decimals,
  symbol,
  claw,
  className = "",
}: {
  record: PullRecord;
  prizes: PrizeDisplay[];
  values: bigint[];
  decimals: number;
  symbol: string;
  claw: boolean;
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const bi = bestResult(record.codes, prizes, values);
  const code = bi >= 0 ? record.codes[bi] : null;
  const prize = code != null ? (prizes[code] ?? null) : null;
  const r = prize?.rarity ?? 0;
  const n = record.codes.length;
  // one capsule / round of a multi-credit session: "Turn 2 of 5" (the quick reveal between turns)
  const of = n === 1 && record.credits > 1 && record.sessionCodes.length > 0 ? ` ${record.sessionCodes.length} of ${record.credits}` : "";
  const what = claw ? (of ? `Round${of}` : "Your last round") : n > 1 ? `Your last ×${n}${prize ? " · best" : ""}` : of ? `Turn${of}` : "Your last pull";
  return (
    <div
      className={cx("w-[216px] animate-toast-in rounded-card bg-[rgba(29,23,41,.94)] px-[18px] pt-4 pb-[18px] shadow-float", className)}
      data-testid="last-pull"
    >
      <div className="-mx-0.5 -mt-0.5 mb-1.5">
        <Capsule prize={prize} width={184} hop />
      </div>
      <p className="text-[13px] font-semibold text-tx2">
        {what} · {ago(now - record.at)}
      </p>
      <p className={cx("d mt-0.5 text-[24px] leading-[1.1] font-extrabold tracking-[-0.02em] whitespace-nowrap", prize && r === 3 && "text-jackpot")}>
        {prize ? TIER_REVEAL[r] : claw ? "So close!" : "Empty capsule"}
      </p>
      <p className="mt-1 text-[15px] font-semibold">
        {prize ? (
          <>
            {prize.label}
            {prize.isNft && code != null && values[code] !== undefined && (
              <span className={TIER_TEXT[r]}>
                {" "}
                · ≈ {formatUnits(values[code], decimals)} {symbol}
              </span>
            )}
          </>
        ) : (
          <span className="text-tx2">{n > 1 ? `No prizes in ${n} pulls` : claw ? "The claw slipped" : "Better luck next pull"}</span>
        )}
      </p>
      {prize && <p className="sr-only">{TIER_NAMES[r]}</p>}
      <p className="mt-3 flex gap-3.5 text-sm">
        <a
          href={explorerTx(record.erSig, "er")}
          target="_blank"
          rel="noreferrer"
          className="font-bold text-tx underline decoration-tx/35 underline-offset-[3px]"
        >
          Verify
        </a>
        <a href="#proof" className="font-bold text-tx underline decoration-tx/35 underline-offset-[3px]">
          Receipt
        </a>
      </p>
    </div>
  );
}
