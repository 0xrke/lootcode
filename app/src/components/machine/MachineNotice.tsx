"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { STATUS, type MachineAccount, type MachineStateAccount } from "@lootcade/sdk";
import { Icon } from "@/components/ui/icons";
import { machineStatus } from "@/lib/machineStatus";

/** Current unix time (s), ticking every `ms`. */
function useNowSec(ms = 1000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** "2d 4h", "3h 12m", "4m 05s". */
export function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(r).padStart(2, "0")}s`;
}

/** End date for the meta line: "ends in 3h 12m" (exact date on hover) or "ended <date>". */
export function EndsAt({ endsAt }: { endsAt: number }) {
  const now = useNowSec();
  if (!endsAt) return null;
  const date = new Date(endsAt * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const left = endsAt - now;
  return (
    <span className={left > 0 && left < 86_400 ? "text-amber" : undefined} title={date} data-testid="machine-ends-at">
      {left > 0 ? (
        <>
          ends in <span className="tabular-nums">{formatCountdown(left)}</span>
        </>
      ) : (
        <>ended {date}</>
      )}
    </span>
  );
}

/**
 * Explains why a LIVE machine no longer takes pulls (sold out / past its end date) and what happens
 * next: players collect (refunds for unused credits), the creator ends the machine and withdraws leftovers.
 */
export function ClosedNotice({ machine, state, isCreator }: { machine: MachineAccount; state: MachineStateAccount | null; isCreator: boolean }) {
  const st = machineStatus(machine, state);
  if (machine.status !== STATUS.LIVE || !st.closed) return null;
  const soldOut = st.label === "Sold out";
  const left = state ? state.remaining.slice(0, machine.prizes.length).reduce((a, b) => a + b, 0) : 0;
  return (
    <div className="flex items-start gap-3 rounded-[20px] bg-s1 px-4 py-3.5 text-[15px] text-tx2" data-testid="machine-closed-notice">
      <Icon name="info" className="mt-0.5 h-[18px] w-[18px] shrink-0" />
      <div className="min-w-0">
        <p className="font-bold text-tx">{soldOut ? "All popped: every prize has been won." : "This machine has reached its end date."}</p>
        <p className="mt-1">
          No more pulls. Players: collect your prizes, unused credits are refunded at the same time.{" "}
          {soldOut
            ? "The creator can now end the machine, which returns its state from the Ephemeral Rollup to Solana and closes it."
            : `The creator can now end the machine and withdraw the ${left} leftover prize${left === 1 ? "" : "s"} still in the vault.`}
        </p>
        {isCreator && (
          <Link href="/me" className="lnk mt-2 text-[15px]">
            End machine{soldOut ? "" : " & withdraw leftovers"} in My machines
            <Icon name="chevron-right" />
          </Link>
        )}
      </div>
    </div>
  );
}
