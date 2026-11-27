"use client";

import Link from "next/link";
import type { MachineAccount, SessionAccount } from "@lootcade/sdk";
import { MachineThumb } from "@/components/explore/MachineThumb";
import { Button, LinkButton, TIER_COLORS } from "@/components/ui/primitives";
import { shortAddr, timeAgo } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import { resultLabel } from "@/lib/prizes";
import { creditsLeft, isExpired, sessionPhase, unclaimedWins } from "@/lib/session";

const PHASE = {
  playable: "Credits left",
  pending: "Pull in flight",
  spent: "Ready to collect",
  settle: "Back on L1",
} as const;

/** The player's open sessions on /me: unclaimed prizes, credits, Collect. */
export function MySessions({
  sessions,
  machineOf,
  prizesByMachine,
  onCollect,
  busy,
}: {
  sessions: SessionAccount[];
  machineOf: (machine: string) => MachineAccount | undefined;
  prizesByMachine: (machine: string) => PrizeDisplay[];
  onCollect: (s: SessionAccount) => void;
  busy: string | null;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {sessions.map((s) => {
        const phase = sessionPhase(s);
        const wins = unclaimedWins(s);
        const mk = s.machine.toBase58();
        const m = machineOf(mk);
        const prizes = prizesByMachine(mk);
        const key = s.address.toBase58();
        const left = creditsLeft(s);
        return (
          <li key={key} className="flex flex-wrap items-center gap-4 rounded-card bg-s1 p-3.5 sm:pr-6">
            <Link href={`/m/${mk}`} tabIndex={-1} aria-hidden className="relative block h-16 w-12 shrink-0 overflow-hidden rounded-xl bg-shot">
              {m && <MachineThumb variant="fill" machine={m} />}
            </Link>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link href={`/m/${mk}`} className="d truncate text-xl font-bold tracking-[-0.015em] hover:underline">
                  {m?.name ?? shortAddr(s.machine)}
                </Link>
                <span className="inline-flex h-7 items-center rounded-full bg-s2 px-3 text-[13px] font-bold text-tx2">
                  {PHASE[phase]}
                  {isExpired(s) && " · expired"}
                </span>
              </div>
              <p className="mt-1 text-sm text-tx2">
                {s.used}/{s.credits} pulls used · {left} left · opened {timeAgo(s.createdAt)}
              </p>
              {wins.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Prizes to collect">
                  {wins.map((w, i) => {
                    const p = prizes[w];
                    return (
                      <li key={i} className="inline-flex h-8 items-center gap-2 rounded-full bg-s2 pr-3 pl-2.5 text-[13px] font-bold">
                        <i className="h-2 w-2 rounded-full" style={{ background: TIER_COLORS[p?.rarity ?? 0] }} aria-hidden />
                        {resultLabel(w, prizes)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
              {phase === "playable" && (
                <LinkButton href={`/m/${mk}`} variant="ghost" className="h-11 px-4 text-sm">
                  Keep playing
                </LinkButton>
              )}
              <Button variant="secondary" className="h-11 px-[18px] text-sm" loading={busy === key} disabled={!!busy || phase === "pending"} onClick={() => onCollect(s)}>
                {wins.length ? "Collect prizes" : left > 0 ? "Refund & close" : "Close"}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
