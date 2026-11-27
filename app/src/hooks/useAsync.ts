"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface State<T> {
  key: string | null;
  data?: T;
  error?: unknown;
}

/** Recent / in-flight loads by key: a mount reuses one started < SHARE_MS ago (React dev double effects,
 * quick back-and-forth navigation, two components on the same key) instead of hitting the RPC again. */
const SHARE_MS = 2_000;
const shared = new Map<string, { at: number; promise: Promise<unknown> }>();
function load<T>(key: string, fn: () => Promise<T>, reuse: boolean): Promise<T> {
  const now = Date.now();
  const hit = shared.get(key);
  if (reuse && hit && now - hit.at < SHARE_MS) return hit.promise as Promise<T>;
  const promise = fn();
  shared.set(key, { at: now, promise });
  promise.catch(() => {
    if (shared.get(key)?.promise === promise) shared.delete(key);
  });
  return promise;
}

/**
 * Minimal async-data hook: re-runs when `key` changes (null = disabled), on `reload()`, and every
 * `refreshMs` when given. Keeps the previous data for the same key while reloading.
 */
export function useAsync<T>(key: string | null, fn: () => Promise<T>, opts: { refreshMs?: number } = {}) {
  const [state, setState] = useState<State<T>>({ key: null });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    // the first load of a mount may share a just-started one; reload() and refresh ticks always fetch
    load(key, () => fnRef.current(), tick === 0).then(
      (data) => {
        if (!cancelled) setState({ key, data });
      },
      (error: unknown) => {
        if (!cancelled) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const refreshMs = opts.refreshMs;
  useEffect(() => {
    if (!refreshMs || key === null) return;
    const t = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") setTick((x) => x + 1);
    }, refreshMs);
    return () => clearInterval(t);
  }, [key, refreshMs]);

  const reload = useCallback(() => setTick((x) => x + 1), []);
  const mutate = useCallback(
    (updater: (prev: T | undefined) => T | undefined) => setState((s) => ({ ...s, data: updater(s.data) })),
    [],
  );

  const fresh = state.key === key;
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : undefined,
    loading: key !== null && (!fresh || (state.data === undefined && state.error === undefined)),
    reload,
    mutate,
  };
}
