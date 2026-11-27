"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { KIND, KIND_NAMES, ODDS, STATUS, type MachineAccount, type MachineStateAccount } from "@lootcade/sdk";
import { MachineThumb } from "@/components/explore/MachineThumb";
import { Icon } from "@/components/ui/icons";
import { machineColor } from "@/components/ui/machineColor";
import { ProgressBar, Spinner } from "@/components/ui/primitives";
import { formatUnits } from "@/lib/format";
import { machineStatus } from "@/lib/machineStatus";
import type { MintInfo } from "@/lib/mints";
import { formatPrice } from "@/lib/prizes";

export interface MachineActions {
  onWithdrawRevenue: () => void;
  onEnd: () => void;
  onWithdrawLeftovers: () => void;
  onResumeDraft: () => void;
  onCancelDraft: () => void;
  busy: string | null;
}

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Row facts shared by the row, the list filters/sort and the page totals. */
export function rowFacts(machine: MachineAccount, state: MachineStateAccount | null, nowSec: number) {
  const st = machineStatus(machine, state, nowSec);
  const total = machine.prizes.reduce((a, p) => a + p.totalQty, 0);
  const remaining = state ? state.remaining.slice(0, machine.prizes.length).reduce((a, b) => a + b, 0) : total;
  const pulls = state ? Number(state.totalPulls) : Number(machine.pullsSettled);
  const unsettled = machine.revenueSettled - machine.revenueWithdrawn;
  const draft = machine.status === STATUS.DRAFT;
  const live = machine.status === STATUS.LIVE;
  const stateOnL1 = !!state && !state.delegated;
  const canEnd = live && st.closed && (!state || state.delegated);
  const canWithdrawLeftovers = !draft && st.closed && stateOnL1 && remaining > 0;
  const endPassed = machine.endsAt > 0 && machine.endsAt <= nowSec;
  const canResume = draft && machine.prizes.length > 0 && !endPassed;
  /** live / draft / ended (ended includes sold-out and time's-up machines that still need ending) */
  const group: "live" | "draft" | "ended" = draft ? "draft" : live && !st.closed ? "live" : "ended";
  // "Needs you first": end it → reclaim loot → withdraw → finish draft → live → done.
  const priority = canEnd ? 0 : canWithdrawLeftovers ? 1 : unsettled > BigInt(0) ? 2 : draft ? 3 : group === "live" ? 4 : 5;
  return { st, total, remaining, pulls, unsettled, draft, live, canEnd, canWithdrawLeftovers, endPassed, canResume, group, priority };
}

const fmtDate = (sec: number) => new Date(sec * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function inDays(sec: number, nowSec: number): string | null {
  const d = (sec - nowSec) / 86400;
  if (d <= 0 || d > 3) return null;
  if (d < 1) return `in ${Math.max(1, Math.round(d * 24))} h`;
  return `in ${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"}`;
}

function LockIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

const QBTN = "btn-q h-11 px-[18px] text-sm";
const XBTN =
  "inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-bold whitespace-nowrap text-error transition-colors hover:bg-s2 disabled:cursor-not-allowed disabled:text-tx3 disabled:hover:bg-transparent";
const QUIET = "inline-flex h-11 items-center rounded-full px-2.5 text-sm font-bold text-tx2 transition-colors hover:text-tx disabled:cursor-not-allowed disabled:text-tx3";

function StatusPill({ kind, children }: { kind: "live" | "draft" | "up" | "ended"; children: ReactNode }) {
  return (
    <span className={cx("inline-flex h-[30px] items-center gap-2 rounded-full bg-s2 px-3 text-[13px] font-extrabold whitespace-nowrap", kind === "up" ? "text-amber" : kind === "live" ? "text-tx" : "text-tx2")}>
      {kind === "live" ? (
        <span className="live" aria-hidden />
      ) : (
        <i aria-hidden className={cx("h-2 w-2 rounded-full", kind === "up" ? "bg-amber" : kind === "draft" ? "shadow-[inset_0_0_0_2px_var(--color-tx3)]" : "bg-tx3")} />
      )}
      {children}
    </span>
  );
}

export function MyMachineRow({
  machine,
  state,
  infos,
  actions,
  nowSec,
}: {
  machine: MachineAccount;
  state: MachineStateAccount | null;
  infos: Record<string, MintInfo>;
  actions: MachineActions;
  nowSec: number;
}) {
  const f = rowFacts(machine, state, nowSec);
  const price = formatPrice(machine, infos);
  const key = machine.address.toBase58();
  const claw = machine.kind === KIND.CLAW;
  const funded = machine.prizes.reduce((a, p) => a + p.fundedQty, 0);
  const [confirm, setConfirm] = useState<null | "end" | "cancel">(null);
  const busy = actions.busy;
  const fmt = (v: bigint) => `${formatUnits(v, price.decimals)} ${price.symbol}`;
  const won = f.total - f.remaining;
  const gone = f.group === "ended";
  const color = gone ? "#5A4F75" : machineColor(machine.styleDecoded);

  // status pill + small line
  let pill: { kind: "live" | "draft" | "up" | "ended"; label: string };
  let statusNote: string;
  if (f.draft) {
    pill = { kind: "draft", label: "Draft" };
    statusNote = f.endPassed ? "end date passed" : "setup interrupted";
  } else if (f.group === "live") {
    pill = { kind: "live", label: "Live" };
    statusNote = machine.endsAt > 0 ? `ends ${fmtDate(machine.endsAt)}${inDays(machine.endsAt, nowSec) ? ` · ${inDays(machine.endsAt, nowSec)}` : ""}` : "no end date";
  } else if (f.live) {
    // closed but not ended yet: the creator has to end it
    pill = { kind: "up", label: f.st.label === "Sold out" ? "Sold out" : "Time's up" };
    statusNote = f.st.label === "Sold out" ? "all prizes won" : `end date ${fmtDate(machine.endsAt)}`;
  } else {
    pill = { kind: "ended", label: "Ended" };
    statusNote = state?.delegated ? "returning to L1…" : f.remaining === 0 ? "all popped" : machine.endsAt > 0 ? `end date ${fmtDate(machine.endsAt)}` : "closed";
  }

  const sub = [
    KIND_NAMES[machine.kind] ?? "Machine",
    machine.oddsMode === ODDS.FIXED ? "fixed %" : "box",
    claw ? `grip ${Math.round(machine.gripBps / 100)}%` : null,
    machine.liveAt > 0 ? (machine.endsAt > 0 && gone ? `${fmtDate(machine.liveAt)} – ${fmtDate(machine.endsAt)}` : fmtDate(machine.liveAt)) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const loading = (k: string) => busy === `${k}:${key}`;

  let actionsEl: ReactNode;
  if (f.draft) {
    actionsEl = (
      <>
        {!f.canResume && <span className="mr-1 text-right text-[13px] leading-snug font-semibold text-tx3">{f.endPassed ? "End date passed" : "No prizes added"}</span>}
        <button type="button" className={QUIET} disabled={!!busy} onClick={() => setConfirm(confirm === "cancel" ? null : "cancel")} aria-expanded={confirm === "cancel"}>
          {loading("cancel") && <Spinner className="mr-2 h-4 w-4" />}
          Delete draft
        </button>
        {f.canResume && (
          <button type="button" className={QBTN} disabled={!!busy} onClick={actions.onResumeDraft} aria-busy={loading("resume") || undefined}>
            {loading("resume") && <Spinner />}
            Continue setup
          </button>
        )}
      </>
    );
  } else {
    const showWithdraw = machine.status !== STATUS.ENDED || f.unsettled > BigInt(0);
    actionsEl = (
      <>
        {showWithdraw && (
          <button type="button" className={QBTN} disabled={f.unsettled <= BigInt(0) || !!busy} onClick={actions.onWithdrawRevenue} aria-busy={loading("rev") || undefined}>
            {loading("rev") && <Spinner />}
            Withdraw {f.unsettled > BigInt(0) ? fmt(f.unsettled) : "revenue"}
          </button>
        )}
        {f.canEnd ? (
          <button type="button" className={XBTN} disabled={!!busy} onClick={() => setConfirm(confirm === "end" ? null : "end")} aria-expanded={confirm === "end"}>
            {loading("end") ? <Spinner /> : <span aria-hidden className="h-2.5 w-2.5 rounded-[3px] border-2 border-current" />}
            End machine
          </button>
        ) : f.group === "live" ? (
          <span className="inline-flex h-11 cursor-default items-center gap-2 px-3 text-sm font-bold text-tx3" title="Unlocks after a sell-out or the end date" aria-disabled="true">
            <LockIcon />
            End
          </span>
        ) : null}
        {f.canWithdrawLeftovers && (
          <button type="button" className={QBTN} disabled={!!busy} onClick={actions.onWithdrawLeftovers} aria-busy={loading("left") || undefined}>
            {loading("left") ? <Spinner /> : <Icon name="refresh" className="h-4 w-4 text-tx2" />}
            Reclaim remaining loot · {f.remaining}
          </button>
        )}
        {machine.status === STATUS.ENDED && !showWithdraw && !f.canWithdrawLeftovers && (
          <span className="text-right text-[13px] leading-snug font-semibold text-tx3">
            {state?.delegated ? "Loot unlocks once the state is back on L1" : f.remaining === 0 ? "All popped, nothing to reclaim" : "All settled"}
          </span>
        )}
      </>
    );
  }

  const confirmCopy =
    confirm === "end"
      ? {
          title: `End ${machine.name} for good?`,
          body: `No one can play it again. You can then reclaim the ${f.remaining} prize${f.remaining === 1 ? "" : "s"} left. This can't be undone.`,
          yes: "Yes, end it",
          run: actions.onEnd,
        }
      : confirm === "cancel"
        ? {
            title: `Delete the draft ${machine.name}?`,
            body: `Its funded loot (${funded}/${f.total}) and the rent go back to your wallet.`,
            yes: "Yes, delete it",
            run: actions.onCancelDraft,
          }
        : null;

  const unit = claw ? "per play" : "per pull";

  return (
    <div>
      <div
        className={cx(
          "flex flex-wrap items-center gap-4 bg-s1 p-3.5 xl:grid xl:grid-cols-[72px_minmax(0,1fr)_150px_104px_164px_124px_290px] xl:pr-6",
          confirmCopy ? "rounded-t-card pb-4" : "rounded-card",
        )}
      >
        <Link href={`/m/${key}`} tabIndex={-1} aria-hidden className="relative block h-24 w-[72px] shrink-0 overflow-hidden rounded-2xl bg-shot">
          <MachineThumb variant="fill" machine={machine} closed={gone} />
        </Link>

        <div className="min-w-0 flex-1">
          <Link href={`/m/${key}`} className="d block truncate text-[22px] leading-[1.2] font-bold tracking-[-0.015em] hover:underline">
            {machine.name}
          </Link>
          <p className="mt-0.5 truncate text-sm text-tx2">{sub}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 xl:hidden">
            <StatusPill kind={pill.kind}>{pill.label}</StatusPill>
            <small className="text-[13px] font-semibold text-tx3">{statusNote}</small>
          </div>
        </div>

        <div className="hidden flex-col items-start gap-1 xl:flex">
          <StatusPill kind={pill.kind}>{pill.label}</StatusPill>
          <small className="pl-0.5 text-[13px] font-semibold text-tx3">{statusNote}</small>
        </div>

        <div className="grid w-full grid-cols-[1fr_1.4fr_1fr] gap-3 border-t border-line pt-3 xl:contents">
          <p className="min-w-0 text-base font-extrabold whitespace-nowrap">
            {price.amount} {price.symbol}
            <small className="block text-[13px] font-semibold text-tx3">{unit}</small>
          </p>
          <div className="min-w-0">
            <p className="truncate">
              <b className="text-base font-extrabold">{won}</b>{" "}
              <small className="text-[13px] font-semibold text-tx3">
                / {f.total} {f.draft ? `· ${funded} funded` : `won · ${f.pulls} ${claw ? "play" : "pull"}${f.pulls === 1 ? "" : "s"}`}
              </small>
            </p>
            <ProgressBar className="mt-2.5" value={won} max={f.total} color={color} label={`${won} of ${f.total} prizes won`} />
          </div>
          <p className="min-w-0">
            <b className="block text-base font-extrabold whitespace-nowrap">{f.draft ? "—" : fmt(machine.revenueSettled)}</b>
            <small className={cx("block truncate text-[13px] font-semibold", f.unsettled > BigInt(0) ? "text-tx2" : "text-tx3")}>
              {f.draft ? "nothing yet" : f.unsettled > BigInt(0) ? `${formatUnits(f.unsettled, price.decimals)} ready` : machine.revenueSettled > BigInt(0) ? "all withdrawn" : "nothing yet"}
            </small>
            {machine.sessionsOpen > 0 && (
              <small className="block truncate text-xs text-tx3" title="Revenue settles when players collect">
                +{machine.sessionsOpen} open session{machine.sessionsOpen > 1 ? "s" : ""}
              </small>
            )}
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center justify-end gap-1 xl:w-auto">{actionsEl}</div>
      </div>

      {confirmCopy && (
        <div role="alertdialog" aria-label={confirmCopy.title} className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-b-card bg-s2 px-4 py-5 sm:px-6 xl:pl-[106px]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[rgba(255,107,122,0.16)] text-error">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 4l9 16H3z" />
              <path d="M12 10v4.5M12 17.2h.01" />
            </svg>
          </span>
          <p className="min-w-[220px] flex-1 text-[15px] leading-normal text-tx2">
            <b className="block text-[17px] text-tx">{confirmCopy.title}</b>
            {confirmCopy.body}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" className={QUIET} onClick={() => setConfirm(null)}>
              Keep it
            </button>
            <button
              type="button"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[rgba(255,107,122,0.24)] px-[18px] text-sm font-extrabold whitespace-nowrap text-error transition-colors hover:bg-[rgba(255,107,122,0.32)] disabled:opacity-60"
              disabled={!!busy}
              onClick={() => {
                setConfirm(null);
                confirmCopy.run();
              }}
            >
              {confirmCopy.yes}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
