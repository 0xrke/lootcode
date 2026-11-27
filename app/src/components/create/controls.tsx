"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon } from "@/components/ui/icons";

/*
 * Create-wizard building blocks (design/screens/create.html): form panels, option pills on s2, swatches,
 * light-fill segmented controls. Owned by the create wizard; built on the global tokens only.
 */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** `.pn` form panel: s1, radius 28, p28 (20 on phones). */
export function FormPanel({
  title,
  meta,
  sub,
  children,
  className = "",
}: {
  title: ReactNode;
  meta?: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("min-w-0 rounded-panel bg-s1 p-5 sm:p-7", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="d text-[22px] leading-[1.2] font-bold tracking-[-0.015em] sm:text-2xl">{title}</h2>
        {meta && <p className="text-sm text-tx2">{meta}</p>}
      </div>
      {sub && <p className="mt-1.5 max-w-[520px] text-[15px] leading-normal text-tx2">{sub}</p>}
      {children}
    </section>
  );
}

/** `.pill` on a panel: s2, h44, 14/700 tx2; selected = light fill. */
export function OptPill({ on, children, className = "", ...rest }: { on?: boolean; children: ReactNode; className?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-pressed={on}
      {...rest}
      className={cx(
        "inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-bold whitespace-nowrap transition-colors duration-150",
        on ? "bg-tx text-on-light" : "bg-s2 text-tx2 hover:bg-s3 hover:text-tx",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** `.seg` inside a panel: s2 track, selected = light fill (radiogroup with arrow keys). */
export function LightSeg<T extends string | number>({
  options,
  value,
  onChange,
  label,
  className = "",
  itemClassName = "",
}: {
  options: readonly { value: T; label: ReactNode; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  className?: string;
  itemClassName?: string;
}) {
  const move = (dir: number) => {
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + dir + options.length) % options.length];
    if (next) onChange(next.value);
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx("inline-flex max-w-full rounded-full bg-s2 p-1", className)}
      onKeyDown={(e) => {
        const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        move(dir);
      }}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cx(
              "flex h-10 min-w-0 items-center justify-center rounded-full px-4 text-sm font-bold whitespace-nowrap transition-colors duration-150",
              on ? "bg-tx text-on-light" : "text-tx2 hover:text-tx",
              itemClassName,
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const sameColor = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** 28 px round swatch. Dark swatches get a hairline so they read on s1. */
export function Swatch({ color, on, label, onClick, className = "" }: { color: string; on?: boolean; label: string; onClick?: () => void; className?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={!!on}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx("relative h-7 w-7 shrink-0 rounded-full transition-shadow duration-150", className)}
      style={{
        background: color,
        boxShadow: on ? "0 0 0 3px var(--color-s1), 0 0 0 5px var(--color-tx)" : isDark(color) ? "inset 0 0 0 1px #4A3F63" : undefined,
      }}
    />
  );
}

/** Dashed "+" swatch that opens the native colour picker. */
export function CustomSwatch({ value, on, label, onChange }: { value: string; on: boolean; label: string; onChange: (hex: string) => void }) {
  return (
    <label
      title={label}
      className="relative flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-tx2 transition-shadow duration-150 focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-tx"
      style={
        on
          ? { background: value, boxShadow: "0 0 0 3px var(--color-s1), 0 0 0 5px var(--color-tx)" }
          : { boxShadow: "inset 0 0 0 2px #4A3F63" }
      }
    >
      {!on && <Icon name="plus" className="h-3.5 w-3.5" />}
      <input type="color" aria-label={label} value={toHex6(value)} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
    </label>
  );
}

export interface NamedColor {
  hex: string;
  name: string;
}

/** Swatch row: curated colours + a custom picker (selected when the value is not one of the curated ones). */
export function SwatchRow({ value, colors, label, onChange }: { value: string; colors: readonly NamedColor[]; label: string; onChange: (hex: string) => void }) {
  const custom = !colors.some((c) => sameColor(c.hex, value));
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-2.5">
      {colors.map((c) => (
        <Swatch key={c.hex} color={c.hex} label={c.name} on={sameColor(c.hex, value)} onClick={() => onChange(c.hex)} />
      ))}
      <CustomSwatch value={value} on={custom} label={`Custom ${label.toLowerCase()} colour`} onChange={onChange} />
    </div>
  );
}

export function colorName(value: string, colors: readonly NamedColor[]): string {
  return colors.find((c) => sameColor(c.hex, value))?.name ?? value.toUpperCase();
}

function toHex6(c: string): string {
  return /^#[0-9a-f]{6}$/i.test(c) ? c : "#ffffff";
}

function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 < 50;
}

/** Labelled pill input with a trailing unit (`.qty` / `.pct`). */
export function UnitInput({
  label,
  unit,
  prefix,
  value,
  onChange,
  disabled,
  inputMode = "decimal",
  className = "",
  inputClassName = "w-16",
}: {
  label: string;
  unit?: ReactNode;
  prefix?: ReactNode;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  inputMode?: "decimal" | "numeric";
  className?: string;
  inputClassName?: string;
}) {
  return (
    <label
      className={cx(
        "flex h-11 min-w-0 items-center gap-1.5 rounded-full bg-s2 px-3.5 transition-colors focus-within:bg-s3 focus-within:outline-1 focus-within:outline-tx2",
        disabled && "opacity-60",
        className,
      )}
    >
      {prefix && <small className="text-sm font-bold text-tx3">{prefix}</small>}
      <input
        aria-label={label}
        className={cx("min-w-0 bg-transparent text-right text-base font-bold text-tx outline-none", inputClassName)}
        inputMode={inputMode}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {unit && <small className="truncate text-sm font-bold text-tx3">{unit}</small>}
    </label>
  );
}

/** Token coin ring (design `.coin`), coloured by tier. */
export function Coin({ symbol, color, size = 28 }: { symbol: string; color: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full border-2 font-extrabold tracking-[.02em]"
      style={{ width: size, height: size, color, borderColor: color, fontSize: size <= 28 ? 8 : 9 }}
    >
      {symbol.slice(0, 4).toUpperCase()}
    </span>
  );
}

/** 40–48 px prize tile: NFT image or a tier-coloured coin. */
export function PrizeTile({ image, symbol, color, size = 40 }: { image?: string; symbol: string; color: string; size?: 40 | 48 }) {
  return (
    <span className={cx("flex shrink-0 items-center justify-center overflow-hidden bg-s2", size === 48 ? "h-12 w-12 rounded-2xl" : "h-10 w-10 rounded-sm")}>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className={size === 48 ? "h-10 w-10 object-contain" : "h-[34px] w-[34px] object-contain"} />
      ) : (
        <Coin symbol={symbol} color={color} size={size === 48 ? 30 : 28} />
      )}
    </span>
  );
}
