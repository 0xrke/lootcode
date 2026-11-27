import type { CSSProperties, ReactNode } from "react";
import { SYMBOL_BASE, SYMBOL_LID } from "@/components/brand/logoPaths";
import { TIER_COLORS } from "./primitives";

/*
 * State art (design/screens/states.html + faucet.html): the grey "ghost" ball for empty states and the popped
 * capsule (logo ball opened at its seam). Owned by the My machines / Faucet / Activity pages; others may import.
 */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Closed logo ball in muted greys (empty states: "a grey ball, a short line, one way out"). */
export function GhostBall({ size = 120, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={cx("block shrink-0 opacity-90", className)} aria-hidden>
      <path d={SYMBOL_BASE} fill="#3A2440" />
      <path d={SYMBOL_LID} fill="#4A4058" />
    </svg>
  );
}

/**
 * Popped capsule (184×132 art box, scales with width). `tier` tints the flash strokes; "none" = greyed
 * (no prize / empty). `children` sits between the lid and the base (prize image or coin).
 */
export function PoppedCapsule({
  tier = 0,
  className = "",
  style,
  children,
}: {
  tier?: 0 | 1 | 2 | 3 | "none";
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const none = tier === "none";
  const flash = none ? "#4A3F63" : TIER_COLORS[tier];
  const base = none ? "#7A3A5C" : "var(--color-capsule)";
  const lid = none ? "#B8AFC4" : "var(--color-cream)";
  const inner = none ? "#3A2A4A" : "var(--color-capsule-in)";
  return (
    <div className={cx("relative aspect-[184/132] shrink-0", className)} style={style} aria-hidden>
      <svg viewBox="0 0 184 132" className="absolute inset-0 h-full w-full">
        <ellipse cx="92" cy="126" rx="34.2" ry="3.5" fill="#000" fillOpacity=".35" />
        <g transform="translate(132 44) rotate(2) scale(0.8261) translate(-50 -50)">
          <path d={SYMBOL_LID} fill={lid} />
        </g>
        <ellipse cx="92" cy="86.3" rx="34.2" ry="7.6" fill={inner} />
        <g fill="none" stroke={flash} strokeWidth="3" strokeLinecap="round">
          <path d="M44.4 72.5L34 69.1" />
          <path d="M56 53.3L48.8 46.3" />
          <path d="M139.6 72.5L150 69.1" />
        </g>
      </svg>
      {children && <div className="absolute top-[12.9%] left-1/4 z-[1] flex h-[69.7%] w-1/2 items-center justify-center">{children}</div>}
      <svg viewBox="0 0 184 132" className="absolute inset-0 z-[2] h-full w-full">
        <g transform="translate(92 84) rotate(-28) scale(0.8261) translate(-50 -50)">
          <path d={SYMBOL_BASE} fill={base} />
        </g>
      </svg>
    </div>
  );
}

/** Round token "coin" (faucet / prize tiles without an image): ring in currentColor, label inside. */
export function Coin({ label, size = 48, className = "", style }: { label: string; size?: number; className?: string; style?: CSSProperties }) {
  return (
    <span
      aria-hidden
      className={cx("inline-flex shrink-0 items-center justify-center rounded-full border-2 border-current bg-[#241C33] font-extrabold tracking-[0.02em]", className)}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * (label.length > 4 ? 0.17 : 0.21))), ...style }}
    >
      {label.length > 5 ? label.slice(0, 5) : label}
    </span>
  );
}

/** Centered empty/error block (design `.em`): art, Bricolage title, one line, one way out. */
export function StateBlock({
  art,
  title,
  children,
  actions,
  className = "",
  as: H = "h3",
}: {
  art?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  as?: "h1" | "h2" | "h3";
}) {
  return (
    <div className={cx("flex flex-col items-center px-5 pt-12 pb-14 text-center sm:px-10 sm:pt-14 sm:pb-16", className)}>
      {art ?? <GhostBall />}
      <H className="d mt-5 text-[clamp(28px,6vw,34px)] leading-[1.1] font-extrabold tracking-[-0.022em]">{title}</H>
      {children && <div className="mt-2 max-w-[420px] text-base text-tx2">{children}</div>}
      {actions && <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-3">{actions}</div>}
    </div>
  );
}
