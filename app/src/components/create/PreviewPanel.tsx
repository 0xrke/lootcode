"use client";

import { KIND, KIND_NAMES, ODDS, machineEV, type MachineStyle, type OddsMachine } from "@lootcade/sdk";
import { MachineStage, type MachineKind, type PrizeVisual } from "@/components/machines";
import { Icon } from "@/components/ui/icons";
import { machineColor } from "@/components/ui/machineColor";
import { formatUnits, pct } from "@/lib/format";
import { deriveStyle } from "@/lib/style/derive";
import { lookSummary } from "./StepLook";

/** Live studio preview (design `.pv`): the machine on a dark stage with a pool of light in its own colour. */
export function StudioPreview({
  kind,
  style,
  colors,
  prizes,
  name,
  className = "",
}: {
  kind: number;
  style: MachineStyle;
  colors: string[];
  prizes: PrizeVisual[];
  name: string;
  className?: string;
}) {
  const c = machineColor(style);
  // look v4: the stage's CSS pools in the same backdrop tone the 3D glow sweep takes (left key, right rim)
  const tone = deriveStyle(kind === 1 ? 1 : 0, colors).tone;
  return (
    <div className={`relative isolate overflow-hidden rounded-stage bg-stage ${className}`} style={{ ["--c" as string]: c }}>
      {/* key light left, rim light right (the derived look tone), pool under the machine */}
      <span aria-hidden className="pointer-events-none absolute -top-16 -left-24 h-80 w-80 rounded-full opacity-35 blur-2xl" style={{ background: `radial-gradient(closest-side, ${tone.key}, transparent)` }} />
      <span aria-hidden className="pointer-events-none absolute top-10 -right-28 h-80 w-72 rounded-full opacity-30 blur-2xl" style={{ background: `radial-gradient(closest-side, ${tone.rim}, transparent)` }} />
      <span aria-hidden className="pointer-events-none absolute inset-x-10 -bottom-16 h-36 rounded-full opacity-60" style={{ background: `radial-gradient(closest-side, ${c}, transparent)` }} />
      <div className="absolute inset-0">
        <MachineStage
          kind={(kind === 1 ? 1 : 0) as MachineKind}
          style={style}
          title={name.trim() || "Untitled machine"}
          prizes={prizes}
          phase="idle"
          interactive={false}
          showReveals={false}
          className="h-full w-full"
        />
      </div>
      <span className="pointer-events-none absolute top-4 left-4 z-10 flex h-[34px] items-center gap-2 rounded-full bg-bg/80 px-3.5 text-sm font-bold">
        <i aria-hidden className="h-2 w-2 rounded-full" style={{ background: c }} />
        Live preview
      </span>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-stage/95 to-stage/0 px-5 pt-12 pb-[18px]">
        <b className="d block truncate text-[26px] leading-[1.15] font-bold tracking-[-0.015em]">{name.trim() || "Untitled machine"}</b>
        <span className="block truncate text-sm text-tx2">
          {KIND_NAMES[kind] ?? "Gacha"} · {lookSummary(colors)}
        </span>
      </div>
    </div>
  );
}

/** Player value + deposit summary (design `.sum`). Every number is computed from the draft. */
export function DraftSummary({
  machine,
  decimals,
  symbol,
  deposit,
  style,
  hasPrizes,
}: {
  machine: OddsMachine;
  decimals: number | null;
  symbol: string;
  deposit: { main: string; rest: string } | null;
  style: MachineStyle;
  hasPrizes: boolean;
}) {
  const { ev, rtp, winChance } = machineEV(machine, null);
  const ready = hasPrizes && decimals !== null && Number(machine.price) > 0;
  const fixed = machine.oddsMode === ODDS.FIXED;
  const unit = machine.kind === KIND.CLAW ? "play" : "pull";
  const total = machine.prizes.reduce((a, p) => a + p.totalQty, 0);
  // BOX empties: a gacha pull always wins; a claw play wins with the grip chance.
  const playsToEmpty = !fixed && total > 0 && winChance > 0 ? Math.round(total / (machine.kind === KIND.CLAW ? machine.gripBps / 10_000 : 1)) : null;
  const gross = playsToEmpty !== null && decimals !== null ? formatUnits(BigInt(machine.price) * BigInt(playsToEmpty), decimals) : null;

  return (
    <div className="rounded-panel bg-s1 p-6" style={{ ["--c" as string]: machineColor(style) }}>
      <p className="text-sm font-semibold text-tx2">Player value per {unit}</p>
      <div className="mt-1 flex min-w-0 items-baseline gap-2.5">
        <b className="d truncate text-[40px] leading-none font-extrabold tracking-[-0.025em]">{ready ? `${formatUnits(BigInt(Math.round(ev)), decimals!)} ${symbol}` : "—"}</b>
        <span className="text-base font-bold text-tx2">EV</span>
      </div>
      <div className="mt-3.5 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-track">
          <i className="block h-full rounded-full bg-(--c) transition-[width] duration-400" style={{ width: `${ready ? Math.min(100, rtp * 100) : 0}%` }} />
        </div>
        <span className="text-sm font-bold whitespace-nowrap">RTP {ready ? pct(rtp, 0) : "—"}</span>
      </div>
      <ul className="mt-[18px] text-[15px]">
        <Kv k={`Win chance per ${unit}`} v={hasPrizes ? pct(winChance, winChance === 1 ? 0 : 1) : "—"} />
        {!fixed && <Kv k={`${unit === "play" ? "Plays" : "Pulls"} to empty`} v={playsToEmpty !== null ? `${playsToEmpty === total ? "" : "≈"}${playsToEmpty.toLocaleString("en-US")}` : "—"} />}
        {!fixed && <Kv k="Takings if it empties" v={gross !== null ? `${playsToEmpty === total ? "" : "≈ "}${gross} ${symbol}` : "—"} hint="before the protocol fee" />}
        {fixed && <Kv k="Loss per play" v={hasPrizes ? pct(Math.max(0, 1 - winChance), 1) : "—"} />}
      </ul>
      <div className="mt-[18px] rounded-[20px] bg-s2 p-[18px]">
        <p className="text-sm font-semibold text-tx2">Total deposit</p>
        <p className="d mt-1 text-[28px] leading-[1.15] font-extrabold tracking-[-0.02em] break-words">
          {deposit ? deposit.main : "—"}
          {deposit?.rest && <small className="ml-1.5 font-sans text-base font-bold tracking-normal text-tx2">{deposit.rest}</small>}
        </p>
        <p className="mt-2.5 flex gap-2 text-[13px] leading-[1.45] text-tx2">
          <Icon name="shield-check" className="mt-px h-4 w-4 shrink-0 text-cyan" />
          Escrowed in the machine&apos;s vault when you sign at step 6.
        </p>
      </div>
    </div>
  );
}

function Kv({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <li className="flex min-h-10 items-baseline justify-between gap-3 border-line py-2 [&+li]:border-t">
      <span className="text-tx2">
        {k}
        {hint && <span className="block text-xs text-tx3">{hint}</span>}
      </span>
      <b className="text-right font-bold">{v}</b>
    </li>
  );
}
