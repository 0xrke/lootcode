"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { LOSE } from "@lootcade/sdk";
import { Capsule } from "@/components/machine/PrizeArt";
import { Icon } from "@/components/ui/icons";
import { Button, TIER_COLORS, TIER_NAMES, TIER_REVEAL, TIER_TEXT } from "@/components/ui/primitives";
import { explorerTx, formatUnits } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import type { PullRecord } from "@/hooks/usePlay";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const NUM = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

export interface RevealAction {
  label: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

export interface RevealModalProps {
  record: PullRecord | null;
  onClose: () => void;
  machineName: string;
  claw: boolean;
  prizes: PrizeDisplay[];
  /** Declared value of one win per prize index, in payment-mint base units. */
  values: bigint[];
  decimals: number;
  symbol: string;
  /** Price of one pull/play in base units. */
  price: bigint;
  /** Keep playing (the one pink button). */
  primary?: RevealAction | null;
  /** Collect (secondary). */
  collect?: RevealAction | null;
  /** Small text next to the actions ("3 credits left"). */
  note?: ReactNode;
}

/**
 * Prize reveal (design/screens/reveal.html): a single result pops the capsule open with the prize hopping out;
 * a multi-pull shows the grid of results with the best pull flagged. Dismissible (✕, Esc, click outside).
 */
export function RevealModal(p: RevealModalProps) {
  const { record, onClose } = p;
  const closeRef = useRef<HTMLButtonElement>(null);
  const open = !!record;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!record) return null;
  const multi = record.codes.length > 1;

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto px-3 py-6 sm:items-center sm:px-6 sm:py-10" data-testid="reveal-modal">
      <div aria-hidden className="fixed inset-0 bg-[rgba(8,6,14,0.68)] backdrop-blur-[4px]" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={multi ? `${record.codes.length} ${p.claw ? "round" : "pull"} results` : p.claw ? "Round result" : "Pull result"}
        className={cx(
          "relative w-full animate-toast-in rounded-stage bg-s1 shadow-[0_40px_120px_rgba(0,0,0,.6),0_0_0_1px_rgba(255,255,255,.06)]",
          multi ? "max-w-[1040px] px-4 pt-7 pb-6 sm:px-10 sm:pt-9 sm:pb-9" : "max-w-[560px] px-5 pt-7 pb-7 text-center sm:px-10 sm:pt-8 sm:pb-9",
        )}
      >
        <button
          ref={closeRef}
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-4 right-4 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-s2 text-tx2 transition-colors hover:bg-s3 hover:text-tx sm:top-5 sm:right-5"
        >
          <Icon name="close" />
        </button>
        {multi ? <Multi {...p} record={record} /> : <Single {...p} record={record} />}
      </section>
    </div>
  );
}

function Actions({ primary, collect, note, center }: Pick<RevealModalProps, "primary" | "collect" | "note"> & { center?: boolean }) {
  return (
    <div className={cx("flex flex-col gap-3", !center && "sm:flex-row sm:items-center sm:gap-4")}>
      {primary && (
        <Button size="xl" arrow className={cx(!center && "sm:w-auto sm:min-w-[340px]")} disabled={primary.disabled} onClick={primary.onClick}>
          {primary.label}
        </Button>
      )}
      {collect && (
        <Button
          variant="secondary"
          className={cx(center ? "h-[52px] w-full" : "h-14 sm:h-16 sm:px-7 sm:text-[17px]")}
          disabled={collect.disabled}
          onClick={collect.onClick}
        >
          {collect.label}
        </Button>
      )}
      {note && <p className={cx("text-sm leading-[1.45] text-tx2", center ? "text-center" : "sm:ml-auto sm:text-right")}>{note}</p>}
    </div>
  );
}

function ProofLine({ record, multi, claw, className = "" }: { record: PullRecord; multi?: boolean; claw?: boolean; className?: string }) {
  const s = (record.ms / 1000).toFixed(1);
  return (
    <p className={cx("flex flex-wrap items-center gap-2 text-sm text-tx2", className)}>
      <Icon name="shield-check" className="h-[18px] w-[18px] text-cyan" />
      {record.summary
        ? `Every ${claw ? "round" : "pull"} rolled by MagicBlock VRF, the last in ${s} s`
        : multi
          ? `${record.codes.length} pulls rolled by MagicBlock VRF in one request, ${s} s`
          : `Rolled by MagicBlock VRF in ${s} s`}{" "}
      ·{" "}
      <a className="font-bold text-tx underline decoration-tx/35 underline-offset-[3px]" href={explorerTx(record.erSig, "er")} target="_blank" rel="noreferrer">
        Verify
      </a>
    </p>
  );
}

function Single(p: RevealModalProps & { record: PullRecord }) {
  const code = p.record.codes[0];
  const empty = code === undefined;
  const win = !empty && code !== LOSE;
  const prize = win ? (p.prizes[code] ?? null) : null;
  const r = prize?.rarity ?? 0;
  const color = prize ? TIER_COLORS[r] : "#4A3F63";
  const value = win ? p.values[code] : undefined;
  return (
    <>
      <p className="text-sm font-semibold text-tx2">
        {p.machineName} · {p.claw ? "your round" : "your pull"}
      </p>
      <div
        className="relative -mx-5 mt-3 flex h-[220px] items-center justify-center sm:-mx-10 sm:h-[300px]"
        style={{ background: `radial-gradient(closest-side at 50% 62%, ${hexA(color, prize ? 0.2 : 0.12)}, ${hexA(color, 0)})` }}
      >
        <div className="w-[290px] sm:w-[368px]">
          <Capsule prize={prize} width={368} hop />
        </div>
      </div>
      <h2 className={cx("d text-[clamp(38px,9vw,52px)] leading-[1.05] font-extrabold tracking-[-0.026em]", r === 3 && win && "text-jackpot")}>
        {win ? TIER_REVEAL[r] : empty ? "Sold out" : p.claw ? "The claw slipped" : "Empty capsule"}
      </h2>
      <p className="mt-2 text-[19px] font-bold">
        {win ? (
          <>
            {prize?.label ?? `Prize #${code}`} <span className="font-semibold text-tx2">· {prize?.isNft ? "NFT" : "token prize"}</span>
          </>
        ) : (
          <span className="font-semibold text-tx2">
            {empty ? "The box ran out before the roll. Your credit is refunded on collect." : `Better luck next ${p.claw ? "round" : "pull"}.`}
          </span>
        )}
      </p>
      <div className="mt-[18px] flex flex-wrap justify-center gap-2">
        {win && (
          <Tag style={{ color: TIER_COLORS[r] }}>
            <i className="h-2 w-2 rounded-full bg-current" />
            {TIER_NAMES[r]}
          </Tag>
        )}
        {win && prize?.isNft && value !== undefined && (
          <Tag>
            Value{" "}
            <b className="text-tx">
              ≈ {formatUnits(value, p.decimals)} {p.symbol}
            </b>
          </Tag>
        )}
        <Tag>
          You paid{" "}
          <b className="text-tx">
            {formatUnits(p.price, p.decimals)} {p.symbol}
          </b>
        </Tag>
      </div>
      <div className="mt-7">
        <Actions primary={p.primary} collect={p.collect} note={p.note} center />
      </div>
      <ProofLine record={p.record} className="mt-5 justify-center" />
    </>
  );
}

function Multi(p: RevealModalProps & { record: PullRecord }) {
  const codes = p.record.codes;
  const n = codes.length;
  const wins = codes.filter((c) => c !== LOSE);
  let best = -1;
  codes.forEach((c, i) => {
    if (c === LOSE) return;
    const v = p.values[c] ?? BigInt(0);
    if (best < 0) best = i;
    else {
      const b = codes[best];
      const rb = p.prizes[b]?.rarity ?? 0;
      const rc = p.prizes[c]?.rarity ?? 0;
      if (rc > rb || (rc === rb && v > (p.values[b] ?? BigInt(0)))) best = i;
    }
  });
  const bestR: number = best >= 0 ? (p.prizes[codes[best]]?.rarity ?? 0) : -1;
  const sameTier = bestR >= 0 ? wins.filter((c) => (p.prizes[c]?.rarity ?? 0) === bestR).length : 0;
  const tierWord: string = bestR >= 0 ? TIER_NAMES[bestR as 0 | 1 | 2 | 3] : "";
  const pops = `${NUM[n] ?? n} ${p.claw ? "rounds" : "pops"}`;
  const title =
    bestR < 0 ? `${pops}, no luck` : sameTier === 1 ? `${pops}, ${/^[AEIOU]/.test(tierWord) ? "an" : "a"} ${tierWord}!` : `${pops}, ${sameTier} ${tierWord}s!`;
  const won = wins.reduce((a, c) => a + (p.values[c] ?? BigInt(0)), BigInt(0));
  const spent = p.price * BigInt(n);
  return (
    <>
      <div className="flex flex-col gap-3 pr-12 sm:flex-row sm:items-end sm:justify-between sm:gap-6 sm:pr-16">
        <div>
          <p className="text-sm font-semibold text-tx2">
            {p.machineName} ·{" "}
            {p.record.summary ? `all ${n} ${p.claw ? "rounds" : "pulls"} of your session` : `×${n} done in ${(p.record.ms / 1000).toFixed(1)} s`}
          </p>
          <h2 className="d mt-1.5 text-[clamp(34px,7vw,48px)] leading-[1.05] font-extrabold tracking-[-0.026em]">{title}</h2>
        </div>
        <div className="sm:text-right">
          <b className="d block text-[32px] leading-none font-extrabold tracking-[-0.02em] sm:text-[40px]">
            ≈ {formatUnits(won, p.decimals)} {p.symbol}
          </b>
          <span className="text-sm text-tx2">
            declared value won for{" "}
            <b className="text-tx">
              {formatUnits(spent, p.decimals)} {p.symbol}
            </b>{" "}
            spent
          </span>
        </div>
      </div>
      <ul className="mt-7 grid grid-cols-2 gap-3 min-[560px]:grid-cols-3 md:grid-cols-5">
        {codes.map((c, i) => {
          const win = c !== LOSE;
          const prize = win ? (p.prizes[c] ?? null) : null;
          const r = prize?.rarity ?? 0;
          const isBest = i === best && wins.length > 1;
          return (
            <li
              key={i}
              className={cx("relative flex min-w-0 flex-col items-center rounded-card px-2.5 pt-3.5 pb-4 text-center", isBest ? "bg-[#2A1730]" : "bg-s2")}
              style={isBest ? { boxShadow: `inset 0 0 0 2px ${TIER_COLORS[r]}` } : undefined}
            >
              {isBest && (
                <span
                  className="absolute -top-[13px] left-1/2 h-[26px] -translate-x-1/2 rounded-full px-3 text-xs leading-[26px] font-extrabold whitespace-nowrap text-[#1A0E1C]"
                  style={{ background: TIER_COLORS[r] }}
                >
                  {p.claw ? "Best round" : "Best pull"}
                </span>
              )}
              <Capsule prize={prize} width={140} className="max-w-full" />
              <small className={cx("mt-2.5 text-[13px] leading-[1.2] font-bold", win ? TIER_TEXT[r] : "text-tx3")}>{win ? TIER_NAMES[r] : "No prize"}</small>
              <p className={cx("mt-0.5 w-full truncate text-[15px] leading-[1.3] font-bold", !win && "text-tx2")}>
                {win ? (prize?.label ?? `Prize #${c}`) : p.claw ? "Missed" : "Empty capsule"}
              </p>
            </li>
          );
        })}
      </ul>
      <div className="mt-7">
        <Actions primary={p.primary} collect={p.collect} note={p.note} />
      </div>
      <ProofLine record={p.record} multi claw={p.claw} className="mt-5" />
    </>
  );
}

function Tag({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <span className="inline-flex h-8 items-center gap-2 rounded-full bg-s2 px-3.5 text-[13px] font-bold text-tx2" style={style}>
      {children}
    </span>
  );
}

function hexA(hex: string, a: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(255,255,255,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
