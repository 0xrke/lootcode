"use client";

import Link from "next/link";
import { LOSE, type SessionAccount } from "@lootcade/sdk";
import { Badge, Button, Empty, TIER_COLORS } from "@/components/ui/primitives";
import { shortAddr, timeAgo } from "@/lib/format";
import { creditsLeft, isExpired, sessionPhase, unclaimedWins } from "@/lib/session";
import type { PrizeDisplay } from "@/lib/prizes";
import { resultLabel } from "@/lib/prizes";

const PHASE_BADGE = {
  playable: { label: "Credits left", color: "new" },
  pending: { label: "Pull pending", color: "neutral" },
  spent: { label: "Ready to collect", color: "neutral" },
  settle: { label: "Back on Solana", color: "neutral" },
} as const;

/** Player sessions (credits bought on a machine) with their unclaimed wins and a Collect / Refund action each. */
export function SessionList({
  sessions,
  prizesByMachine,
  onCollect,
  busy,
  showMachine,
  empty = "No sessions.",
}: {
  sessions: SessionAccount[];
  prizesByMachine?: (machine: string) => PrizeDisplay[];
  onCollect: (s: SessionAccount) => void;
  busy: string | null;
  showMachine?: boolean;
  empty?: string;
}) {
  if (!sessions.length) return <Empty>{empty}</Empty>;
  return (
    <ul>
      {sessions.map((s) => {
        const phase = sessionPhase(s);
        const b = PHASE_BADGE[phase];
        const wins = unclaimedWins(s);
        const prizes = prizesByMachine?.(s.machine.toBase58()) ?? [];
        const key = s.address.toBase58();
        const left = creditsLeft(s);
        return (
          <li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 [&+li]:border-t [&+li]:border-line">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge color={b.color}>{b.label}</Badge>
                {isExpired(s) && <Badge color="error">Expired</Badge>}
                <span className="mono text-sm text-tx2" title={key}>
                  {shortAddr(s.address)}
                </span>
                {showMachine && (
                  <Link className="text-sm font-semibold text-tx underline decoration-tx3/50 underline-offset-[3px]" href={`/m/${s.machine.toBase58()}`}>
                    machine {shortAddr(s.machine)}
                  </Link>
                )}
                <span className="text-sm text-tx3">{timeAgo(s.createdAt)}</span>
              </div>
              <p className="mt-1.5 text-sm text-tx2">
                {s.used}/{s.credits} pulls used · {left} left
              </p>
              {wins.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {wins.map((w, i) => (
                    <span key={i} className="inline-flex h-7 items-center rounded-full bg-s2 px-2.5 text-[13px] font-bold" style={{ color: w === LOSE ? undefined : TIER_COLORS[prizes[w]?.rarity ?? 0] }}>
                      {resultLabel(w, prizes)}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-2">
              {showMachine && phase === "playable" && (
                <Link href={`/m/${s.machine.toBase58()}`} className="btn-q">
                  Continue
                </Link>
              )}
              <Button variant="secondary" loading={busy === key} disabled={!!busy || phase === "pending"} onClick={() => onCollect(s)}>
                {wins.length ? "Collect prizes" : left > 0 ? "Refund & close" : "Close"}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
