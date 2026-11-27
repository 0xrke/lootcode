import type { ReactNode } from "react";
import { KIND_NAMES, ODDS, machineEV } from "@lootcade/sdk";
import { TIER_COLORS, TIER_NAMES, TIER_TEXT } from "@/components/ui/primitives";
import type { Draft, DraftCheck } from "@/lib/createDraft";
import { pct } from "@/lib/format";
import { FormPanel, PrizeTile } from "./controls";
import type { WizardPrize } from "./OddsPlan";
import { lookSummary } from "./StepLook";

export function StepReview({
  draft,
  check,
  prizes,
  deposit,
  onEdit,
  children,
}: {
  draft: Draft;
  check: DraftCheck;
  prizes: WizardPrize[];
  deposit: string;
  onEdit?: (step: number) => void;
  children: ReactNode;
}) {
  const { rtp } = machineEV(check.oddsMachine, null);
  const fixed = draft.oddsMode === ODDS.FIXED;
  const rows: { k: string; v: ReactNode; step: number }[] = [
    { k: "Machine", v: `${KIND_NAMES[draft.kind] ?? "?"}`, step: 0 },
    {
      k: "Colours",
      v: (
        <span className="inline-flex items-center gap-2">
          <span className="flex -space-x-1">
            {draft.colors.map((c) => (
              <i key={c} className="block h-4 w-4 rounded-full shadow-[0_0_0_2px_var(--color-s1)]" style={{ background: c }} />
            ))}
          </span>
          {lookSummary(draft.colors)}
        </span>
      ),
      step: 1,
    },
    { k: "Name", v: draft.name.trim() || "—", step: 2 },
    { k: "Price", v: `${draft.price || "—"} ${check.paymentSymbol} per ${draft.kind === 1 ? "play" : "pull"}`, step: 2 },
    { k: "Ends", v: draft.endsAt ? new Date(draft.endsAt).toLocaleString() : "When it sells out", step: 2 },
    {
      k: "Odds",
      v: `${fixed ? "Fixed %" : "Box"}${draft.kind === 1 && !fixed ? ` · grip ${draft.gripPct}%` : ""}${check.paymentDecimals !== null && draft.prizes.length ? ` · RTP ${pct(rtp, 0)}` : ""}`,
      step: 3,
    },
    { k: "Into the vault", v: deposit || "—", step: 4 },
  ];
  return (
    <FormPanel title="Lock it in" sub="One last look. Price, odds and prizes can't change once the machine is live; leftover loot unlocks after a sell-out or the end date.">
      <ul className="mt-5">
        {rows.map((r) => (
          <li key={r.k} className="flex min-h-[52px] items-center justify-between gap-4 border-line py-2 text-[15px] [&+li]:border-t">
            <span className="shrink-0 text-tx2">{r.k}</span>
            <span className="flex min-w-0 items-center gap-3">
              <b className="min-w-0 text-right font-bold break-words">{r.v}</b>
              {onEdit && (
                <button type="button" onClick={() => onEdit(r.step)} className="shrink-0 text-sm text-tx2 underline decoration-tx2/40 underline-offset-[3px] hover:text-tx">
                  Edit
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>

      {prizes.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-semibold text-tx2">In the box</h3>
          <ul className="mt-2">
            {draft.prizes.map((p, i) => {
              const d = prizes[i];
              return (
                <li key={p.uid} className="flex min-h-14 items-center gap-3 border-line py-2 [&+li]:border-t">
                  <PrizeTile image={d?.image} symbol={d?.symbol ?? "?"} color={TIER_COLORS[p.rarity]} />
                  <span className="min-w-0 flex-1">
                    <small className={`block text-[13px] leading-tight font-bold ${TIER_TEXT[p.rarity]}`}>{TIER_NAMES[p.rarity]}</small>
                    <b className="block truncate text-[15px] font-bold">{d?.label}</b>
                  </span>
                  <span className="shrink-0 text-right text-[15px] font-bold">
                    ×{p.qty}
                    {fixed && <span className="ml-2 text-tx2">{p.oddsPct}%</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {children}
    </FormPanel>
  );
}
