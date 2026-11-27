"use client";

import { useCallback } from "react";
import { useToasts } from "@/components/ui/Toasts";
import { errorMessage, explorerTx, is429, type Layer } from "@/lib/format";

/** Errors already shown in a toast (so outer catch blocks do not toast them twice). */
const toasted = new WeakSet<object>();

function describe(e: unknown): string {
  return is429(e) ? "The public devnet RPC is rate-limiting (429). Wait a few seconds and retry, or set NEXT_PUBLIC_RPC_URL." : errorMessage(e).slice(0, 300);
}

/** Toasts an error unless a `useTx` step already did. Use in the outer catch of user actions. */
export function useErrorToast() {
  const toasts = useToasts();
  return useCallback(
    (title: string, e: unknown) => {
      if (typeof e === "object" && e !== null && toasted.has(e)) return;
      toasts.push({ kind: "error", title, detail: describe(e) });
    },
    [toasts],
  );
}

/**
 * Runs an async step with a pending → success/error toast. When the step resolves to a tx signature
 * (string), the toast links to the explorer (L1 devnet or the ER custom cluster).
 */
export function useTx() {
  const toasts = useToasts();
  return useCallback(
    async <T,>(title: string, fn: () => Promise<T>, opts: { layer?: Layer; silentSuccess?: boolean } = {}): Promise<T> => {
      const id = toasts.push({ kind: "pending", title: `${title}…` });
      try {
        const r = await fn();
        if (opts.silentSuccess) toasts.dismiss(id);
        else
          toasts.update(id, {
            kind: "success",
            title,
            link: typeof r === "string" && r.length > 60 ? { href: explorerTx(r, opts.layer), label: opts.layer === "er" ? "View ER tx" : "View tx" } : undefined,
          });
        return r;
      } catch (e) {
        toasts.update(id, { kind: "error", title: `${title} failed`, detail: describe(e) });
        if (typeof e === "object" && e !== null) toasted.add(e);
        throw e;
      }
    },
    [toasts],
  );
}
