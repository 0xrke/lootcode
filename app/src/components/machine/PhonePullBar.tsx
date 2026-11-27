"use client";

import { useEffect, useState } from "react";
import { Button, Spinner } from "@/components/ui/primitives";
import type { PlayStep } from "@/hooks/usePlay";
import { QTY_OPTIONS, STEP_LABEL } from "./PlayPanel";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/**
 * Phones (< 768 px): a sticky bottom Pull bar that appears only while the in-flow play card is out of view, so there is
 * never more than one pink CTA on screen (handoff §5).
 */
export function PhonePullBar({
  targetId,
  label,
  qty,
  onQty,
  showQty,
  onPlay,
  secondary,
  busy,
  step,
  hidden,
}: {
  targetId: string;
  label: string;
  qty: number;
  onQty: (n: number) => void;
  showQty: boolean;
  onPlay: () => void;
  /** GACHA "Turn all" next to the pink button, while credits are left. */
  secondary?: { label: string; onClick: () => void } | null;
  busy: boolean;
  step: PlayStep;
  hidden: boolean;
}) {
  const [cardVisible, setCardVisible] = useState(true);
  useEffect(() => {
    const el = document.getElementById(targetId);
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setCardVisible(e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [targetId]);
  if (cardVisible || hidden) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 bg-[rgba(12,9,20,.92)] px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <div className="flex items-center gap-2">
        {showQty && (
          <div role="radiogroup" aria-label="Number of pulls" className="flex gap-1">
            {QTY_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={qty === n}
                disabled={busy}
                onClick={() => onQty(n)}
                className={cx("h-11 min-w-11 rounded-full px-2.5 text-[15px] font-extrabold", qty === n ? "bg-tx text-on-light" : "bg-s2 text-tx")}
              >
                ×{n}
              </button>
            ))}
          </div>
        )}
        {busy && step ? (
          <Button disabled className="h-14 flex-1 !px-4 !text-[15px] !text-tx2">
            <Spinner />
            {STEP_LABEL[step][0]}
          </Button>
        ) : (
          <>
            {secondary && (
              <Button variant="secondary" onClick={secondary.onClick} disabled={busy} className="h-14 shrink-0 !px-4 !text-[15px]">
                {secondary.label}
              </Button>
            )}
            <Button onClick={onPlay} disabled={busy} className="h-14 min-w-0 flex-1 !px-4 !text-[15px]">
              <span className="truncate">{label}</span>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
