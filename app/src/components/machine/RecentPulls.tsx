"use client";

import { LOSE, type MachineStateAccount } from "@lootcade/sdk";
import type { PublicKey } from "@solana/web3.js";
import { LiveDot, TIER_NAMES, TIER_TEXT } from "@/components/ui/primitives";
import { shortAddr, timeAgo } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** "Just popped." feed (design `.feed`): the machine's on-chain ring buffer of recent pulls, newest first. */
export function RecentPulls({
  state,
  prizes,
  me,
  live = true,
  limit = 5,
  loseLabel = "Empty capsule",
}: {
  state: MachineStateAccount | null;
  prizes: PrizeDisplay[];
  me?: PublicKey | null;
  live?: boolean;
  limit?: number;
  loseLabel?: string;
}) {
  const all = (state?.recent ?? []).filter((r) => r.ts > 0).sort((a, b) => b.ts - a.ts);
  const rows = all.slice(0, limit);
  const total = state ? Number(state.totalPulls) : 0;
  return (
    <div>
      <p className="flex items-center gap-2.5 pb-2 text-[15px] font-semibold text-tx2">
        {live && <LiveDot />}
        {live ? "Live" : "Closed"} · {total.toLocaleString("en-US")} pull{total === 1 ? "" : "s"} so far
      </p>
      {!rows.length ? (
        <p className="py-6 text-[15px] text-tx2">No pulls yet. Be the first to pop one.</p>
      ) : (
        <ul>
          {rows.map((r, i) => {
            const win = r.prize !== LOSE;
            const p = win ? prizes[r.prize] : undefined;
            const mine = !!me && r.player.equals(me);
            const a = r.player.toBase58();
            return (
              <li key={`${r.ts}-${i}`} className="grid h-16 grid-cols-[40px_minmax(0,1fr)_auto_56px] items-center gap-3.5 sm:grid-cols-[40px_minmax(0,1fr)_auto_72px] [&+li]:border-t [&+li]:border-line">
                <span
                  aria-hidden
                  className={cx("flex h-10 w-10 items-center justify-center rounded-full text-[15px] font-extrabold", mine ? "text-white" : "bg-s2 text-tx2")}
                  style={mine ? { background: "radial-gradient(circle at 30% 30%, #E4DAFF, #8E6BFF 45%, #3A2A80)" } : undefined}
                >
                  {mine ? "Y" : a[0]}
                </span>
                <p className="min-w-0">
                  <b className="mono block truncate text-base leading-[1.3]" title={a}>
                    {mine ? "You" : shortAddr(a)}
                  </b>
                  <span className={cx("text-sm", win ? TIER_TEXT[p?.rarity ?? 0] : "text-tx3")}>{win ? TIER_NAMES[p?.rarity ?? 0] : "No prize"}</span>
                </p>
                <span className={cx("max-w-[150px] truncate text-right text-base font-bold", !win && "text-tx3")}>{win ? p?.label ?? `Prize #${r.prize}` : loseLabel}</span>
                <span className="text-right text-sm text-tx3">{timeAgo(r.ts).replace(" ago", "")}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
