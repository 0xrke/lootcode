import type { CSSProperties } from "react";
import { SYMBOL_BASE, SYMBOL_LID } from "@/components/brand/logoPaths";
import { TIER_COLORS } from "@/components/ui/primitives";
import type { PrizeDisplay } from "@/lib/prizes";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Payment/prize token symbol from a PrizeDisplay ("10 tUSDC" → "tUSDC"). */
export function prizeSymbol(p: PrizeDisplay | undefined): string {
  if (!p || p.isNft) return "";
  const parts = p.label.split(" ");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

/** Coin ring labelled with the token symbol, coloured by `currentColor` (design `.coin`). */
export function Coin({ symbol, size = 30, className = "" }: { symbol: string; size?: number; className?: string }) {
  const s = symbol.replace(/^t(?=USDC$)/, "") || "?";
  return (
    <span
      aria-hidden
      className={cx("flex shrink-0 items-center justify-center rounded-full border-2 border-current font-extrabold tracking-[.02em]", className)}
      style={{ width: size, height: size, fontSize: Math.max(7, Math.round(size * (s.length > 4 ? 0.2 : 0.27))) }}
    >
      {s.slice(0, 5)}
    </span>
  );
}

/** 40 px tier icon tile (design `.t-ico`): NFT image, or a coin ring in the tier colour. */
export function TierIcon({ prize, className = "" }: { prize: PrizeDisplay | undefined; className?: string }) {
  const color = TIER_COLORS[prize?.rarity ?? 0];
  return (
    <span className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-sm bg-s1", className)} style={{ color }}>
      {prize?.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={prize.image} alt="" className="h-[34px] w-[34px] object-contain" />
      ) : (
        <Coin symbol={prizeSymbol(prize)} />
      )}
    </span>
  );
}

/**
 * The popped capsule (logo ball opened at its seam, design `.cap`): cream lid lifted up-right, pink base as the bowl,
 * three seam-flash strokes in the tier colour and the prize (image or coin) standing inside.
 * `prize === null` = an empty capsule (muted colours, no prize).
 */
export function Capsule({
  prize,
  width = 184,
  hop = false,
  className = "",
}: {
  prize: PrizeDisplay | null | undefined;
  width?: number;
  hop?: boolean;
  className?: string;
}) {
  const empty = !prize;
  const tier = prize ? TIER_COLORS[prize.rarity] : "#4A3F63";
  const base = empty ? "#7A3A5C" : "var(--color-capsule)";
  const lid = empty ? "#B8AFC4" : "var(--color-cream)";
  const inside = empty ? "#3A2A4A" : "#7E1747";
  const style: CSSProperties = { width, maxWidth: "100%", aspectRatio: "184 / 132" };
  return (
    <div aria-hidden className={cx("relative shrink-0", className)} style={style}>
      <svg viewBox="0 0 184 132" className="absolute inset-0 h-full w-full">
        <ellipse cx="92" cy="126" rx="34.2" ry="3.5" fill="#000" fillOpacity=".35" />
        <g transform="translate(132 44) rotate(2) scale(0.8261) translate(-50 -50)">
          <path d={SYMBOL_LID} fill={lid} />
        </g>
        <ellipse cx="92" cy="86.3" rx="34.2" ry="7.6" fill={inside} />
        <g fill="none" stroke={tier} strokeWidth="3" strokeLinecap="round">
          <path d="M44.4 72.5L34 69.1" />
          <path d="M56 53.3L48.8 46.3" />
          <path d="M139.6 72.5L150 69.1" />
        </g>
      </svg>
      {prize?.image ? (
        <span
          className={cx("absolute z-[1] bg-contain bg-center bg-no-repeat", hop && "animate-bob motion-reduce:animate-none")}
          style={{ left: "25%", top: "12.9%", width: "50%", height: "69.7%", backgroundImage: `url(${prize.image})` }}
        />
      ) : prize ? (
        <span
          className="absolute top-1/2 left-1/2 z-[1] flex aspect-square -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-current bg-[#241C33] font-extrabold tracking-[.02em]"
          style={{ width: "31%", color: tier, fontSize: Math.max(8, Math.round(width * 0.055)) }}
        >
          {(prizeSymbol(prize).replace(/^t(?=USDC$)/, "") || "?").slice(0, 5)}
        </span>
      ) : null}
      <svg viewBox="0 0 184 132" className="absolute inset-0 z-[2] h-full w-full">
        <g transform="translate(92 84) rotate(-28) scale(0.8261) translate(-50 -50)">
          <path d={SYMBOL_BASE} fill={base} />
        </g>
      </svg>
    </div>
  );
}

/** The closed logo ball (for "rolling" / "up next" slots). */
export function Ball({ size = 72, className = "" }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 100 100" width={size} height={size} className={className}>
      <path d={SYMBOL_BASE} fill="var(--color-capsule)" />
      <path d={SYMBOL_LID} fill="var(--color-cream)" />
    </svg>
  );
}
