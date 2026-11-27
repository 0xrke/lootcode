"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { explorerTx, type Layer } from "@/lib/format";
import { BALANCE_EVENT } from "@/hooks/useWalletBalance";
import { Icon } from "./icons";
import { TIER_COLORS } from "./primitives";

export type ToastKind = "info" | "pending" | "success" | "error";

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
  link?: { href: string; label: string };
  /** Win toast: prize image shown in a tier-tinted 60 px tile (design `.toast`). */
  art?: string;
  /** 0..3, tints the art tile. */
  rarity?: number;
}

interface ToastApi {
  push(t: Omit<Toast, "id">): number;
  update(id: number, t: Partial<Omit<Toast, "id">>): void;
  dismiss(id: number): void;
  /** Convenience: a success toast with an explorer link for a tx signature. */
  tx(title: string, sig: string, layer?: Layer): number;
}

const Ctx = createContext<ToastApi | null>(null);

/** A confirmed L1 tx usually moved funds: let the header balance refresh (debounced in useWalletBalance). */
function notifyBalance(t: Partial<Omit<Toast, "id">>) {
  if (t.kind !== "success" || !t.link || t.link.href.includes("customUrl") || typeof window === "undefined") return;
  window.dispatchEvent(new Event(BALANCE_EVENT));
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
    const tm = timers.current.get(id);
    if (tm) clearTimeout(tm);
    timers.current.delete(id);
  }, []);

  const schedule = useCallback(
    (id: number, kind: ToastKind) => {
      const old = timers.current.get(id);
      if (old) clearTimeout(old);
      if (kind === "pending") return;
      timers.current.set(id, setTimeout(() => dismiss(id), kind === "error" ? 12000 : 7000));
    },
    [dismiss],
  );

  const push = useCallback(
    (t: Omit<Toast, "id">) => {
      notifyBalance(t);
      const id = nextId.current++;
      setToasts((ts) => [...ts.slice(-5), { ...t, id }]);
      schedule(id, t.kind);
      return id;
    },
    [schedule],
  );

  const update = useCallback(
    (id: number, patch: Partial<Omit<Toast, "id">>) => {
      notifyBalance(patch);
      setToasts((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
      if (patch.kind) schedule(id, patch.kind);
    },
    [schedule],
  );

  const tx = useCallback(
    (title: string, sig: string, layer: Layer = "l1") =>
      push({ kind: "success", title, link: { href: explorerTx(sig, layer), label: layer === "er" ? "View ER tx" : "View tx" } }),
    [push],
  );

  const api = useMemo(() => ({ push, update, dismiss, tx }), [push, update, dismiss, tx]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2 max-md:bottom-[calc(96px+env(safe-area-inset-bottom))]"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className="animate-toast-in pointer-events-auto rounded-toast bg-[rgba(29,23,41,0.94)] p-3 pr-3 text-sm shadow-float backdrop-blur"
            role={t.kind === "error" ? "alert" : "status"}
          >
            <div className="flex items-start gap-3">
              <ToastLead t={t} />
              <div className="min-w-0 flex-1 py-0.5">
                <div className={`text-[15px] leading-snug font-bold ${t.kind === "error" ? "text-error" : "text-tx"}`}>{t.title}</div>
                {t.detail && <div className="mt-0.5 text-[13px] leading-snug break-words text-tx2">{t.detail}</div>}
                {t.link && (
                  <a
                    className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-tx underline decoration-tx3/60 underline-offset-[3px] hover:decoration-tx"
                    href={t.link.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t.link.label}
                    <Icon name="external" className="h-3.5 w-3.5 text-tx2" />
                  </a>
                )}
              </div>
              <button
                className="-mt-0.5 -mr-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-tx3 transition-colors hover:bg-s3 hover:text-tx"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToasts(): ToastApi {
  const v = useContext(Ctx);
  if (!v) throw new Error("useToasts must be used inside <ToastProvider>");
  return v;
}

function ToastLead({ t }: { t: Toast }) {
  if (t.art) {
    const c = TIER_COLORS[Math.max(0, Math.min(3, t.rarity ?? 0))];
    return (
      <span
        aria-hidden
        className="relative h-[60px] w-[60px] shrink-0 rounded-[18px]"
        style={{ background: `radial-gradient(circle at 50% 60%, ${c}57, ${c}0f 70%)` }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={t.art} alt="" className="absolute inset-1 h-[52px] w-[52px] object-contain" />
      </span>
    );
  }
  const base = "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-s3";
  if (t.kind === "pending")
    return (
      <span className={base}>
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-tx2 border-t-transparent" />
      </span>
    );
  if (t.kind === "success")
    return (
      <span className={`${base} text-success`}>
        <Icon name="check" className="h-4 w-4" />
      </span>
    );
  if (t.kind === "error")
    return (
      <span className={`${base} text-error`}>
        <Icon name="alert" className="h-4 w-4" />
      </span>
    );
  return (
    <span className={`${base} text-tx2`}>
      <Icon name="info" className="h-4 w-4" />
    </span>
  );
}
