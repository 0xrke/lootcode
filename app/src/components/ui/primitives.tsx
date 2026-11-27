import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, CSSProperties, ComponentProps, ReactNode } from "react";
import { Icon } from "./icons";

/*
 * lootcade UI primitives (2B Neon Spotlight). Inventory and rules: ./README.md.
 * Hard rules: ONE `primary` (pink) button per view · glow only on the CTA, live dots and the jackpot ·
 * surfaces are tone shifts (s1 on bg), no borders · pills for every control.
 */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---------------------------------------------------------------- buttons

type Variant = "primary" | "secondary" | "ghost" | "danger" | "link";
type Size = "sm" | "md" | "lg" | "xl";

const VARIANTS: Record<Variant, string> = {
  /** Pink CTA with glow. One per view. */
  primary: "btn-p",
  /** Raised pill (design `.btn-q`). */
  secondary: "btn-q",
  /** Transparent pill, tx2 → tx on hover. */
  ghost:
    "inline-flex items-center justify-center gap-2 rounded-full bg-transparent font-semibold text-tx2 whitespace-nowrap transition-colors hover:bg-s2 hover:text-tx disabled:cursor-not-allowed disabled:text-tx3 disabled:hover:bg-transparent",
  /** Destructive: raised pill with error-red label (never pink). */
  danger:
    "inline-flex items-center justify-center gap-2 rounded-full bg-s2 font-bold text-error whitespace-nowrap transition-colors hover:bg-s3 disabled:cursor-not-allowed disabled:text-tx3",
  /** Quiet text link with chevron (design `.lnk`). */
  link: "lnk disabled:cursor-not-allowed disabled:text-tx3",
};

const SIZES: Record<Variant, Record<Size, string>> = {
  primary: { sm: "h-10 px-5 text-sm gap-2", md: "h-12 px-6 text-base", lg: "", xl: "h-16 w-full px-8 text-[19px]" },
  secondary: { sm: "h-9 px-4 text-sm gap-2", md: "", lg: "h-14 px-7 text-base", xl: "h-16 w-full px-8 text-base" },
  ghost: { sm: "h-9 px-3.5 text-sm", md: "h-11 px-[18px] text-[15px]", lg: "h-12 px-6 text-base", xl: "h-14 w-full px-6 text-base" },
  danger: { sm: "h-9 px-4 text-sm", md: "h-12 px-[22px] text-[15px]", lg: "h-14 px-7 text-base", xl: "h-16 w-full px-8 text-base" },
  link: { sm: "min-h-9 text-sm", md: "", lg: "text-lg", xl: "text-lg" },
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  /** sm 36–40 px · md 44–48 (default) · lg 56–60 (hero CTA) · xl 64 full-width (play card). */
  size?: Size;
  loading?: boolean;
  /** Trailing arrow (primary) / chevron (link). Defaults on for `link`. */
  arrow?: boolean;
};

export function buttonClass({ variant = "primary", size = "md", className = "" }: { variant?: Variant; size?: Size; className?: string } = {}) {
  return cx(VARIANTS[variant], SIZES[variant][size], className);
}

export function Button({ variant = "primary", size = "md", loading, arrow, className = "", children, disabled, type = "button", ...rest }: ButtonProps) {
  const showArrow = arrow ?? variant === "link";
  return (
    <button {...rest} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass({ variant, size, className })}>
      {loading && <Spinner />}
      {children}
      {showArrow && !loading && <Icon name={variant === "link" ? "chevron-right" : "arrow-right"} className={variant === "primary" ? "h-[22px] w-[22px]" : "h-[18px] w-[18px]"} />}
    </button>
  );
}

/** A next/link styled as a button (same variants/sizes). */
export function LinkButton({
  variant = "secondary",
  size = "md",
  arrow,
  className = "",
  children,
  ...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size; arrow?: boolean }) {
  const showArrow = arrow ?? variant === "link";
  return (
    <Link {...rest} className={buttonClass({ variant, size, className })}>
      {children}
      {showArrow && <Icon name={variant === "link" ? "chevron-right" : "arrow-right"} className={variant === "primary" ? "h-[22px] w-[22px]" : "h-[18px] w-[18px]"} />}
    </Link>
  );
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <span aria-hidden className={cx("inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent", className)} />;
}

// ---------------------------------------------------------------- surfaces

/** Tone-shift surface, radius 24, no border. */
export function Card({ children, className = "", style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={cx("rounded-card bg-s1", className)} style={style}>
      {children}
    </div>
  );
}

/** Big tone-shift panel, radius 28 (play card) or 32 (`size="stage"`: stage, box map, bands). */
export function Panel({
  children,
  className = "",
  size = "panel",
  as: As = "div",
  style,
}: {
  children: ReactNode;
  className?: string;
  size?: "panel" | "stage";
  as?: "div" | "section" | "aside" | "article";
  style?: CSSProperties;
}) {
  return (
    <As className={cx(size === "stage" ? "rounded-stage" : "rounded-panel", "bg-s1", className)} style={style}>
      {children}
    </As>
  );
}

/** Panel with a heading row (Bricolage 22) and optional actions on the right. */
export function Section({ title, children, actions, className = "" }: { title: ReactNode; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <Panel className={cx("p-5 sm:p-6", className)}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="d text-[22px] leading-tight font-bold">{title}</h2>
        {actions}
      </div>
      {children}
    </Panel>
  );
}

/** Page / section heading. `level` 1 = machine-size h1 (68 desktop), 2 = section h2 (48), 3 = explore-size (44). */
export function Heading({ children, level = 2, className = "", as }: { children: ReactNode; level?: 1 | 2 | 3; className?: string; as?: "h1" | "h2" | "h3" }) {
  const Tag = as ?? (level === 1 ? "h1" : "h2");
  const size =
    level === 1
      ? "text-[clamp(40px,7vw,68px)] leading-none tracking-[-0.026em]"
      : level === 2
        ? "text-[clamp(32px,5vw,48px)] leading-[1.05] tracking-[-0.024em]"
        : "text-[clamp(30px,4.5vw,44px)] leading-[1.05]";
  return <Tag className={cx("d font-extrabold", size, className)}>{children}</Tag>;
}

// ---------------------------------------------------------------- pills, badges, chips

const BADGE_DOT: Record<string, string> = {
  // legacy keys (kept so existing callers compile)
  gray: "bg-tx3",
  violet: "bg-m2",
  green: "bg-new",
  red: "bg-error",
  amber: "bg-amber",
  sky: "bg-m6",
  // design keys
  neutral: "bg-tx",
  hot: "bg-pink",
  new: "bg-new",
  live: "bg-cyan shadow-live-badge",
  sold: "bg-tx",
  error: "bg-error",
};
export type BadgeColor = keyof typeof BADGE_DOT;

/**
 * Status pill with an 8 px dot. `overlay` = the on-image badge (design `.badge`: h34, rgba(12,9,20,.8), 14/700).
 * Colours: hot (pink) · new (green) · amber (almost gone / ends soon) · live (cyan, glow) · neutral/sold (white) · error.
 */
export function Badge({ children, color = "gray", overlay, className = "" }: { children: ReactNode; color?: BadgeColor; overlay?: boolean; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-2 rounded-full font-bold whitespace-nowrap text-tx",
        overlay ? "h-[34px] bg-[rgba(12,9,20,0.8)] pr-3.5 pl-3 text-sm" : "h-7 bg-s2 pr-3 pl-2.5 text-[13px]",
        className,
      )}
    >
      <i className={cx("h-2 w-2 shrink-0 rounded-full", BADGE_DOT[color] ?? BADGE_DOT.gray)} aria-hidden />
      {children}
    </span>
  );
}

/**
 * Generic pill control (filter chip, toggle). `on` = selected (light fill); `count` renders in tx3.
 * Renders a <button> with aria-pressed; pass `href` for a link.
 */
export function Pill({
  children,
  on,
  count,
  href,
  className = "",
  ...rest
}: { children: ReactNode; on?: boolean; count?: ReactNode; href?: string; className?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  const inner = (
    <>
      {children}
      {count !== undefined && <span className="count">{count}</span>}
    </>
  );
  if (href)
    return (
      <Link href={href} className={cx("chip", on && "on", className)} aria-current={on ? "page" : undefined}>
        {inner}
      </Link>
    );
  return (
    <button type="button" {...rest} aria-pressed={on} className={cx("chip", className)}>
      {inner}
    </button>
  );
}

/** Segmented control (sort, camera, qty). Radio-group semantics with arrow-key support. */
export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  label,
  className = "",
  itemClassName = "",
}: {
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
  itemClassName?: string;
}) {
  const move = (dir: number) => {
    const enabled = options.filter((o) => !o.disabled);
    const i = enabled.findIndex((o) => o.value === value);
    const next = enabled[(i + dir + enabled.length) % enabled.length];
    if (next) onChange(next.value);
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx("seg", className)}
      onKeyDown={(e) => {
        const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        move(dir);
      }}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cx("disabled:cursor-not-allowed disabled:opacity-50", itemClassName)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 8 px cyan live dot with glow. Cyan means LIVE only. */
export function LiveDot({ pulse = false, className = "" }: { pulse?: boolean; className?: string }) {
  return <span aria-hidden className={cx("live", pulse && "pulse", className)} />;
}

/** Violet identicon (never pink: the logo is the only pink ball). */
export function Avatar({ size = 26, label, className = "" }: { size?: number; label?: string; className?: string }) {
  return (
    <span
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className={cx("inline-block shrink-0 rounded-full", className)}
      style={{ width: size, height: size, background: "radial-gradient(circle at 30% 30%, #E4DAFF, #8E6BFF 45%, #3A2A80)" }}
    />
  );
}

// ---------------------------------------------------------------- tiers

export const TIER_NAMES = ["Common", "Rare", "Epic", "Legendary"] as const;
/** Design tier colours (index = rarity 0..3). Use these, not RARITY_COLORS from the 3D adapter. */
export const TIER_COLORS = ["#D3CBEA", "#3FE0FF", "#FF6EC7", "#FFB547"] as const;
/** Literal class names so Tailwind sees them. */
export const TIER_TEXT = ["text-tier-0", "text-tier-1", "text-tier-2", "text-tier-3"] as const;
export const TIER_BG = ["bg-tier-0", "bg-tier-1", "bg-tier-2", "bg-tier-3"] as const;
/** Playful reveal titles per tier. */
export const TIER_REVEAL = ["Nice, a Common", "Ooh, a Rare!", "Whoa, an Epic!", "JACKPOT!"] as const;

const clampTier = (r: number) => Math.max(0, Math.min(3, Math.trunc(r))) as 0 | 1 | 2 | 3;

/** Tier word in its colour (13/700 by default). */
export function TierLabel({ rarity, children, className = "" }: { rarity: number; children?: ReactNode; className?: string }) {
  const t = clampTier(rarity);
  return <span className={cx("text-[13px] font-bold", TIER_TEXT[t], className)}>{children ?? TIER_NAMES[t]}</span>;
}

/** 8–12 px tier dot; legendary gets the jackpot glow. */
export function TierDot({ rarity, size = 10, className = "" }: { rarity: number; size?: number; className?: string }) {
  const t = clampTier(rarity);
  return (
    <span
      aria-hidden
      className={cx("inline-block shrink-0 rounded-full", TIER_BG[t], t === 3 && "shadow-jackpot", className)}
      style={{ width: size, height: size }}
    />
  );
}

// ---------------------------------------------------------------- numbers

/** Number + label (hero stats: Bricolage 30/700 over 14 tx2). */
export function Stat({ value, label, className = "", size = "md" }: { value: ReactNode; label: ReactNode; className?: string; size?: "sm" | "md" | "lg" }) {
  const v = size === "lg" ? "text-[44px] font-extrabold leading-none" : size === "sm" ? "text-[22px] font-bold leading-tight" : "text-[30px] font-bold leading-[1.1]";
  return (
    <div className={cx("flex min-w-0 flex-col gap-0.5", className)}>
      <b className={cx("d", v)}>{value}</b>
      <span className="text-sm text-tx2">{label}</span>
    </div>
  );
}

/**
 * Stock / progress bar: 4 px (cards) or 6 px (machine page), track #2B2340, fill = `color` (the machine's own colour)
 * or `var(--c)` when set on a parent, else tx.
 */
export function ProgressBar({ value, max, className = "", color, size = 4, label }: { value: number; max: number; className?: string; color?: string; size?: 4 | 6 | 8; label?: string }) {
  const p = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      className={cx("w-full overflow-hidden rounded-full bg-track", className)}
      style={{ height: size }}
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
    >
      <div className="h-full rounded-full transition-[width] duration-400 ease-out" style={{ width: `${p}%`, background: color ?? "var(--c, var(--color-tx))" }} />
    </div>
  );
}

// ---------------------------------------------------------------- states

export function Empty({ children, title, action, className = "" }: { children?: ReactNode; title?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex flex-col items-center rounded-card bg-s1 px-6 py-10 text-center", className)}>
      {title && <p className="d mb-1 text-[22px] font-bold text-tx">{title}</p>}
      {children && <div className="max-w-md text-[15px] text-tx2">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorNote({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div role="alert" className={cx("flex items-start gap-3 rounded-[20px] bg-s1 px-4 py-3 text-[15px] text-error", className)}>
      <Icon name="alert" className="mt-0.5 h-[18px] w-[18px]" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

/** Neutral inline notice (info), same shell as ErrorNote. */
export function Note({ children, className = "", icon = "info" }: { children: ReactNode; className?: string; icon?: "info" | "shield-check" | "clock" }) {
  return (
    <div className={cx("flex items-start gap-3 rounded-[20px] bg-s1 px-4 py-3 text-[15px] text-tx2", className)}>
      <Icon name={icon} className={cx("mt-0.5 h-[18px] w-[18px]", icon === "shield-check" && "text-cyan")} />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={cx("skeleton rounded-lg", className)} />;
}

// ---------------------------------------------------------------- links & forms

/** External link (new tab). Underlined tx text; `icon` adds the ↗ glyph. */
export function ExtLink({
  href,
  children,
  className = "",
  icon = false,
  ...rest
}: { href: string; children: ReactNode; className?: string; icon?: boolean } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "children" | "className">) {
  return (
    <a
      {...rest}
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cx(
        "inline-flex items-center gap-1 font-semibold text-tx underline decoration-tx3/60 underline-offset-[3px] transition-colors hover:decoration-tx",
        className,
      )}
    >
      {children}
      {icon && <Icon name="external" className="h-[0.95em] w-[0.95em] text-tx2" />}
    </a>
  );
}

export function Field({ label, hint, children, className = "" }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-2 block text-sm font-semibold text-tx2">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block px-1 text-[13px] text-tx3">{hint}</span>}
    </label>
  );
}

/** Pill input / select / textarea (design: raised s2, h48). */
export const inputCls = "input";
