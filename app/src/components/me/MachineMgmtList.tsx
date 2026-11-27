"use client";

import { useMemo, useState } from "react";
import type { MachineAccount } from "@lootcade/sdk";
import type { MachineWithState } from "@/hooks/useMachines";
import type { MintInfo } from "@/lib/mints";
import { Pill } from "@/components/ui/primitives";
import { MyMachineRow, rowFacts } from "./MyMachineRow";

type Filter = "all" | "live" | "draft" | "ended";

export function MachineMgmtList({
  items,
  infos,
  busy,
  nowSec,
  onWithdrawRevenue,
  onEnd,
  onWithdrawLeftovers,
  onResumeDraft,
  onCancelDraft,
}: {
  items: MachineWithState[];
  infos: Record<string, MintInfo>;
  busy: string | null;
  nowSec: number;
  onWithdrawRevenue: (m: MachineAccount) => void;
  onEnd: (m: MachineAccount) => void;
  onWithdrawLeftovers: (m: MachineAccount) => void;
  onResumeDraft: (m: MachineAccount) => void;
  onCancelDraft: (m: MachineAccount) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const rows = useMemo(
    () =>
      items
        .map((it) => ({ ...it, f: rowFacts(it.machine, it.state, nowSec) }))
        .sort((a, b) => a.f.priority - b.f.priority || Number(b.machine.createdAt) - Number(a.machine.createdAt)),
    [items, nowSec],
  );
  const counts = useMemo(() => {
    const c = { all: rows.length, live: 0, draft: 0, ended: 0 };
    for (const r of rows) c[r.f.group]++;
    return c;
  }, [rows]);
  const shown = filter === "all" ? rows : rows.filter((r) => r.f.group === filter);
  const FILTERS: [Filter, string][] = [
    ["all", "All"],
    ["live", "Live"],
    ["draft", "Draft"],
    ["ended", "Ended"],
  ];

  return (
    <section aria-label="Machines" className="mt-16 md:mt-16">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="d mr-3 text-[clamp(26px,5vw,32px)] leading-[1.1] font-extrabold">Your arcade</h2>
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          {FILTERS.filter(([k]) => k === "all" || counts[k] > 0).map(([k, label]) => (
            <Pill key={k} on={filter === k} count={counts[k]} onClick={() => setFilter(k)}>
              {label}
            </Pill>
          ))}
        </div>
        <p className="ml-auto hidden text-sm text-tx2 md:block">
          Sorted by <b className="font-semibold text-tx">needs you first</b>
        </p>
      </div>

      <p className="mt-6 hidden grid-cols-[72px_minmax(0,1fr)_150px_104px_164px_124px_290px] gap-4 px-6 pb-2.5 pl-3.5 text-[13px] font-semibold text-tx3 xl:grid">
        <span />
        <span>Machine</span>
        <span>Status</span>
        <span>Price</span>
        <span>Prizes won</span>
        <span>Revenue</span>
        <span className="text-right">Actions</span>
      </p>

      <div className="mt-5 flex flex-col gap-2 xl:mt-0">
        {shown.map(({ machine, state }) => (
          <MyMachineRow
            key={machine.address.toBase58()}
            machine={machine}
            state={state}
            infos={infos}
            nowSec={nowSec}
            actions={{
              busy,
              onWithdrawRevenue: () => onWithdrawRevenue(machine),
              onEnd: () => onEnd(machine),
              onWithdrawLeftovers: () => onWithdrawLeftovers(machine),
              onResumeDraft: () => onResumeDraft(machine),
              onCancelDraft: () => onCancelDraft(machine),
            }}
          />
        ))}
      </div>

      <p className="mt-5 flex items-start gap-2.5 pl-1 text-sm text-tx2">
        <svg viewBox="0 0 24 24" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-cyan" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" />
        </svg>
        End unlocks after a sell-out or the end date. Until then the loot stays in the vault, that&apos;s the deal with players.
      </p>
    </section>
  );
}
