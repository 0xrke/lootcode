"use client";

import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { MachineAccount } from "@lootcade/sdk";
import { MachineCard2D, type MachineKind, type MachineStyle } from "@/components/machines";
import { machineColor } from "@/components/ui/machineColor";
import { useMachineThumb } from "@/lib/thumbs/useMachineThumb";

/*
 * The machine's image tile (3:4 card shot): every Explore card, /me row, session row and activity row renders through it.
 * It shows the 2D studio placeholder at once and cross-fades to a real 3D still of the machine (kind, style, title):
 * a pre-rendered /thumbs/<key>.webp when scripts/gen-thumbs.mjs produced one, otherwise a client render (lib/thumbs).
 */

const hex = /^#[0-9a-f]{6}$/i;
const safe = (c: string | undefined, fb: string) => (c && hex.test(c) ? c : fb);

/** Neon studio: dark seamless stage, pink key light left, cyan rim right, the machine's own colour pooling on the floor. */
export function studioBackground(style: Pick<MachineStyle, "body" | "led"> | null | undefined, intensity = 1): CSSProperties {
  const c = machineColor(style);
  const led = safe(style?.led, c);
  const a = (x: number) => Math.round(Math.min(100, x * intensity));
  return {
    ["--c" as string]: c,
    background: [
      `radial-gradient(60% 34% at 50% 86%, color-mix(in srgb, ${c} ${a(30)}%, transparent), transparent 70%)`,
      `radial-gradient(48% 40% at 50% 36%, color-mix(in srgb, ${led} ${a(16)}%, transparent), transparent 72%)`,
      `radial-gradient(70% 60% at 0% 62%, rgba(255,61,154,${0.34 * intensity}), transparent 64%)`,
      `radial-gradient(60% 55% at 100% 58%, rgba(43,228,255,${0.2 * intensity}), transparent 62%)`,
      "linear-gradient(180deg, #120b1c 0%, #140d20 62%, #0b0712 100%)",
    ].join(","),
  } as CSSProperties;
}

/** Glossy black podium with a pink rim (CSS stand-in for the render's plinth). */
export function Podium({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute left-1/2 -translate-x-1/2 ${className}`} style={style}>
      {/* top face */}
      <div
        className="absolute inset-x-0 top-0 h-[22%] rounded-[50%]"
        style={{
          background: "linear-gradient(180deg,#1c1526,#0d0913)",
          boxShadow: "0 0 0 1.5px rgba(255,108,180,.85), 0 0 22px rgba(255,61,154,.55), inset 0 -6px 14px rgba(0,0,0,.6)",
        }}
      />
      {/* body */}
      <div
        className="absolute inset-x-0 top-[11%] bottom-0 -z-10 rounded-b-[18%]"
        style={{
          background:
            "linear-gradient(90deg, rgba(255,61,154,.28) 0%, rgba(20,14,30,0) 22%, rgba(20,14,30,0) 78%, rgba(43,228,255,.22) 100%), linear-gradient(180deg,#120d1a 0%,#07050b 100%)",
        }}
      />
    </div>
  );
}

type ThumbMachine = Pick<MachineAccount, "kind" | "styleDecoded" | "name">;

/** The 3D still over whatever is underneath; fades in once loaded. Renders nothing until a still exists. */
function Still({ src, onError, className = "" }: { src: string | null; onError: () => void; className?: string }) {
  const [loaded, setLoaded] = useState<string | null>(null);
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      decoding="async"
      loading="lazy"
      data-testid="machine-still"
      onLoad={() => setLoaded(src)}
      onError={onError}
      className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ease-out ${loaded === src ? "opacity-100" : "opacity-0"} ${className}`}
    />
  );
}

export function MachineThumb({
  machine,
  closed = false,
  children,
  className = "",
  variant = "card",
}: {
  machine: ThumbMachine;
  /** sold out / ended: lights off */
  closed?: boolean;
  /** overlays (badge, sold-out text) */
  children?: ReactNode;
  className?: string;
  /** card: 3:4 rounded tile (Explore). fill: fills a sized parent (small row thumbnails), cropped tighter. */
  variant?: "card" | "fill";
}) {
  const kind = (machine.kind === 1 ? 1 : 0) as MachineKind;
  const ref = useRef<HTMLDivElement>(null);
  const { src, onError } = useMachineThumb(kind, machine.styleDecoded, machine.name, ref);

  if (variant === "fill") {
    return (
      <div ref={ref} className={`absolute inset-0 overflow-hidden ${closed ? "brightness-70 grayscale" : ""} ${className}`}>
        <MachineCard2D kind={kind} style={machine.styleDecoded} className="h-full w-full" />
        {/* the still has air around the machine for big cards; crop in for tiny tiles */}
        <Still src={src} onError={onError} className="scale-[1.28] object-[50%_42%]" />
        {children}
      </div>
    );
  }

  return (
    <div ref={ref} className={`relative aspect-[3/4] overflow-hidden rounded-card bg-shot ${className}`}>
      <div className={`absolute inset-0 transition-transform duration-[240ms] ease-out-soft group-hover:scale-[1.03] ${closed ? "brightness-75 grayscale" : ""}`} style={studioBackground(machine.styleDecoded)}>
        <Podium className="bottom-[9%] h-[17%] w-[58%]" />
        <div className="absolute inset-x-0 bottom-[22%] top-[12%] flex items-end justify-center">
          <MachineCard2D kind={kind} style={machine.styleDecoded} className="h-full w-auto max-w-[78%] drop-shadow-[0_18px_30px_rgba(0,0,0,.55)]" />
        </div>
        <Still src={src} onError={onError} />
      </div>
      {closed && <div className="absolute inset-0 bg-[rgba(12,9,20,0.56)]" />}
      {children}
    </div>
  );
}
